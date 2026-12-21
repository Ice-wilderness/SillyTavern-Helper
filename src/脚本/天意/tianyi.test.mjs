import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

/**
 * 在隔离上下文中转译并加载本目录的 TypeScript 模块（注入全局 z）
 */
function createTsLoader() {
  const cache = new Map();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Set,
    Map,
    Promise,
    Error,
    Boolean,
    String,
    Number,
    RegExp,
    URL,
    Uint8Array,
    Uint32Array,
    DataView,
    TextEncoder,
    TextDecoder,
    AbortController,
    atob,
    btoa,
    encodeURIComponent,
    decodeURIComponent,
    z,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  function loadModule(relPath) {
    const resolved = path.resolve(
      __dirname,
      relPath.endsWith('.ts') ? relPath : `${relPath}.ts`,
    );
    if (cache.has(resolved)) {
      return cache.get(resolved).exports;
    }

    const code = fs.readFileSync(resolved, 'utf8');
    const transpiled = ts.transpileModule(code, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
      fileName: resolved,
    }).outputText;

    const mod = { exports: {} };
    cache.set(resolved, mod);

    const localRequire = id => {
      if (id.startsWith('./') || id.startsWith('../')) {
        return loadModule(path.resolve(path.dirname(resolved), id));
      }
      return nodeRequire(id);
    };

    const wrapper = vm.runInContext(
      `(function (exports, require, module, __filename, __dirname) {\n${transpiled}\n})`,
      ctx,
      { filename: resolved },
    );
    wrapper(mod.exports, localRequire, mod, resolved, path.dirname(resolved));
    return mod.exports;
  }

  return { loadModule };
}

const { loadModule } = createTsLoader();
const schemaMod = loadModule('./schema.ts');
const tplMod = loadModule('./worldbook-template.ts');
const syncMod = loadModule('./sync-engine.ts');
const versionMod = loadModule('./version.ts');
const updaterMod = loadModule('./updater.ts');
const scriptBtnMod = loadModule('./script-button.ts');

// 为加载 store.ts 中的纯顺序辅助函数注入最小占位符
const storeLoader = (() => {
  const cache = new Map();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Set,
    Map,
    Promise,
    Error,
    Boolean,
    String,
    Number,
    RegExp,
    URL,
    Uint8Array,
    Uint32Array,
    DataView,
    TextEncoder,
    TextDecoder,
    AbortController,
    atob,
    btoa,
    encodeURIComponent,
    decodeURIComponent,
    z,
    defineStore: (_id, setup) => setup,
    ref: v => ({ value: v }),
    computed: fn => ({ get value() { return fn(); } }),
    klona: v => structuredClone(v),
    toastr: { info: () => {}, success: () => {}, warning: () => {}, error: () => {} },
    SillyTavern: { getCurrentChatId: () => 'chat_1' },
    getVariables: () => ({}),
    insertOrAssignVariables: v => v,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  function load(relPath) {
    const resolved = path.resolve(__dirname, relPath.endsWith('.ts') ? relPath : `${relPath}.ts`);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const transpiled = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    cache.set(resolved, mod);
    const localReq = id =>
      id.startsWith('./') || id.startsWith('../') ? load(path.resolve(path.dirname(resolved), id)) : nodeRequire(id);
    vm.runInContext(`(function (exports, require, module) {\n${transpiled}\n})`, ctx)(mod.exports, localReq, mod);
    return mod.exports;
  }
  return load('./store.ts');
})();

/**
 * 构建用于测试角色次要世界书绑定/解绑的内存酒馆适配器
 */
function createMockTavernAdapter(initial = {}) {
  const worldbooks = new Map(Object.entries(initial.worldbooks ?? {}));
  let globalBooks = [...(initial.globalBooks ?? [])];
  let currentChar =
    initial.currentChar === undefined ? { name: '测试角色', avatar: 'test.png' } : initial.currentChar;
  const charWorldbooks = {
    primary: initial.charPrimary ?? '原卡主要世界书',
    additional: [...(initial.charAdditional ?? ['其他既有次要世界书'])],
  };
  const callLogs = [];

  const adapter = {
    getWorldbookNames: () => [...worldbooks.keys()],
    getWorldbook: async name => {
      if (!worldbooks.has(name)) throw new Error(`世界书不存在: ${name}`);
      return worldbooks.get(name);
    },
    createOrReplaceWorldbook: async (name, entries = []) => {
      const created = !worldbooks.has(name);
      worldbooks.set(name, structuredClone(entries));
      callLogs.push({ op: 'createOrReplaceWorldbook', name });
      return created;
    },
    updateWorldbookWith: async (name, updater) => {
      if (!worldbooks.has(name)) throw new Error(`世界书不存在: ${name}`);
      const next = updater(structuredClone(worldbooks.get(name)));
      worldbooks.set(name, structuredClone(next));
      callLogs.push({ op: 'updateWorldbookWith', name });
      return next;
    },
    deleteWorldbook: async name => {
      callLogs.push({ op: 'deleteWorldbook', name });
      return worldbooks.delete(name);
    },
    getCharData: () => currentChar,
    getCharWorldbookNames: () => structuredClone(charWorldbooks),
    rebindCharWorldbooks: async (_target, nextBooks) => {
      charWorldbooks.primary = nextBooks.primary;
      charWorldbooks.additional = [...nextBooks.additional];
      callLogs.push({ op: 'rebindCharWorldbooks', books: structuredClone(charWorldbooks) });
    },
    getGlobalWorldbookNames: () => [...globalBooks],
    rebindGlobalWorldbooks: async names => {
      globalBooks = [...names];
      callLogs.push({ op: 'rebindGlobalWorldbooks', names: [...globalBooks] });
    },
  };

  return {
    adapter,
    worldbooks,
    getGlobalBooks: () => [...globalBooks],
    getCharBooks: () => structuredClone(charWorldbooks),
    setCurrentChar: char => {
      currentChar = char;
    },
    callLogs,
  };
}

test('黄金三条目结构：三明治标签严密闭合、零破折号、零思维链字样、零双花括号 user 宏', () => {
  const sampleDecrees = [
    ...schemaMod.DEFAULT_TIANYI_PRESETS,
    {
      id: 'd_custom',
      title: '测试条目',
      content: '所有人出门必须佩戴青铜面具，违者受罚。',
      enabled: true,
      pacing: 'rapid',
      createdAt: 1,
    },
  ];

  for (const awarenessMode of ['known', 'unknown']) {
    for (const enableConfirmBlock of [true, false]) {
      const entries = tplMod.buildTianyiWorldbookEntries({
        enabled: true,
        awarenessMode,
        decrees: sampleDecrees,
        enableConfirmBlock,
      });

      assert.equal(entries.length, 3, '应生成黄金三条目');

      const [coreEntry, triggerEntry, guideEntry] = entries;
      assert.equal(coreEntry.position.type, 'before_character_definition');
      assert.equal(coreEntry.position.order, -2);
      assert.equal(triggerEntry.position.type, 'at_depth');
      assert.equal(triggerEntry.position.depth, 0);
      assert.equal(triggerEntry.position.role, 'system');
      assert.equal(guideEntry.position.type, 'after_character_definition');
      assert.equal(guideEntry.position.order, 99999);

      assert.ok(coreEntry.content.endsWith('<Secondary_info>'), '前置条目末尾须开启 <Secondary_info>');
      assert.ok(guideEntry.content.startsWith('</Secondary_info>'), '后置条目开头须闭合 </Secondary_info>');

      const combinedText = entries.map(e => `${e.name}\n${e.content}`).join('\n');

      // 1. 严禁任何思维链字样（防 API 反蒸馏风控）
      assert.doesNotMatch(
        combinedText,
        /<thinking>|<\/thinking>|思维链|思考链|\bCoT\b/i,
        '不得包含任何思维链诱导或标签',
      );

      // 2. 严禁破折号 —— 与双花括号 {{user}} / {{char}}
      assert.doesNotMatch(combinedText, /——/, '不得包含破折号 ——');
      assert.doesNotMatch(combinedText, /\{\{user\}\}|\{\{char\}\}/i, '不得使用双花括号宏');

      // 3. 验证 <confirm> 开关
      if (enableConfirmBlock) {
        assert.match(triggerEntry.content, /<confirm>[\s\S]+<\/confirm>/);
      } else {
        assert.doesNotMatch(triggerEntry.content, /<confirm>/);
      }

      // 4. 验证可知与不可知模式不混杂
      if (awarenessMode === 'known') {
        assert.match(coreEntry.content, /user可知模式/);
        assert.doesNotMatch(coreEntry.content, /user不可知模式/);
      } else {
        assert.match(coreEntry.content, /user不可知模式/);
        assert.doesNotMatch(coreEntry.content, /user可知模式/);
      }
    }
  }
});

test('演化力度与空状态：三档力度指令准确映射，无启用条目时自动禁用全部条目', () => {
  const activeEntries = tplMod.buildTianyiWorldbookEntries({
    enabled: true,
    awarenessMode: 'unknown',
    enableConfirmBlock: true,
    decrees: [
      { id: '1', title: '', content: '条目A', enabled: true, pacing: 'gradual', createdAt: 1 },
      { id: '2', title: '', content: '条目B', enabled: true, pacing: 'rapid', createdAt: 2 },
      { id: '3', title: '', content: '条目C', enabled: true, pacing: 'established', createdAt: 3 },
      { id: '4', title: '', content: '已暂停条目D', enabled: false, pacing: 'rapid', createdAt: 4 },
    ],
  });

  assert.ok(activeEntries.every(e => e.enabled === true));
  const coreText = activeEntries[0].content;
  assert.match(coreText, /【顺水推舟】/);
  assert.match(coreText, /【天命速成】/);
  assert.match(coreText, /【既成天道】/);
  assert.doesNotMatch(coreText, /已暂停条目D/);

  // 空状态或全部暂停时应全部置为 enabled: false
  const dormantEntries = tplMod.buildTianyiWorldbookEntries({
    enabled: true,
    awarenessMode: 'unknown',
    enableConfirmBlock: true,
    decrees: [{ id: '4', title: '', content: '已暂停条目D', enabled: false, pacing: 'rapid', createdAt: 4 }],
  });
  assert.ok(dormantEntries.every(e => e.enabled === false), '无激活条目时所有世界书条目必须禁用');
});

test('角色次要世界书托管：自动创建并绑定至 additional，保留 primary 与既有次要世界书，休眠时干净解绑', async () => {
  const mock = createMockTavernAdapter({
    charPrimary: '三国原卡主世界书',
    charAdditional: ['人物补充设定书'],
    globalBooks: ['通用文风世界书'],
  });

  const wbName = '天意（外挂用）';

  // 1. 启用一条天意：应自动创建世界书并追加进角色次要世界书 additional
  const status1 = await syncMod.executeWorldbookSync(
    {
      hasActiveChat: true,
      chatState: {
        enabled: true,
        awarenessMode: 'unknown',
        decrees: [
          {
            id: 'ty_1',
            title: '',
            content: '所有人都是裸体',
            enabled: true,
            pacing: 'rapid',
            createdAt: 1,
          },
        ],
      },
      globalConfig: {
        worldbookName: wbName,
        bindTarget: 'character_additional',
        enableConfirmBlock: true,
      },
    },
    mock.adapter,
  );

  assert.equal(status1.exists, true);
  assert.equal(status1.boundToCharAdditional, true);
  assert.equal(status1.boundToGlobal, false);
  assert.equal(status1.effectiveLocation, 'character_additional');
  assert.equal(mock.getCharBooks().primary, '三国原卡主世界书', '绝不可覆盖原卡主要世界书');
  assert.deepEqual(mock.getCharBooks().additional, ['人物补充设定书', wbName]);
  assert.deepEqual(mock.getGlobalBooks(), ['通用文风世界书'], '不应污染全局世界书');

  // 2. 用户在该世界书中手动添加了一条自定义条目，更新天意时应予以保留
  const currentEntries = await mock.adapter.getWorldbook(wbName);
  currentEntries.push({
    uid: 99,
    name: '用户手写备注条目',
    enabled: true,
    content: '自定义补充',
  });
  await mock.adapter.createOrReplaceWorldbook(wbName, currentEntries);

  await syncMod.executeWorldbookSync(
    {
      hasActiveChat: true,
      chatState: {
        enabled: true,
        awarenessMode: 'known',
        decrees: [
          {
            id: 'ty_1',
            title: '',
            content: '<user>与曹操一见如故',
            enabled: true,
            pacing: 'gradual',
            createdAt: 1,
          },
        ],
      },
      globalConfig: {
        worldbookName: wbName,
        bindTarget: 'character_additional',
        enableConfirmBlock: true,
      },
    },
    mock.adapter,
  );

  const mergedEntries = await mock.adapter.getWorldbook(wbName);
  assert.equal(mergedEntries.length, 4, '应保留 3 条托管条目 + 1 条用户自定义条目');
  assert.match(mergedEntries[0].content, /user可知模式/);
  assert.match(mergedEntries[0].content, /<user>与曹操一见如故/);

  // 3. 关闭本局天意（或切换到无天意的聊天存档）：应自动禁用托管条目并从角色 additional 解绑
  const statusDormant = await syncMod.executeWorldbookSync(
    {
      hasActiveChat: true,
      chatState: {
        enabled: false,
        awarenessMode: 'known',
        decrees: [],
      },
      globalConfig: {
        worldbookName: wbName,
        bindTarget: 'character_additional',
        enableConfirmBlock: true,
      },
    },
    mock.adapter,
  );

  assert.equal(statusDormant.boundToCharAdditional, false);
  assert.equal(statusDormant.effectiveLocation, 'dormant');
  assert.equal(mock.getCharBooks().primary, '三国原卡主世界书');
  assert.deepEqual(
    mock.getCharBooks().additional,
    ['人物补充设定书'],
    '休眠后必须从角色 additional 解绑天意世界书，同时保留其他既有次要世界书',
  );

  const dormantWb = await mock.adapter.getWorldbook(wbName);
  const managedInDormant = dormantWb.filter(e => syncMod.isManagedTianyiEntry(e));
  assert.ok(managedInDormant.every(e => e.enabled === false), '休眠后托管条目应全部禁用');
});

test('群聊无单一当前角色时自动回退至全局世界书挂载，离开后自动解绑', async () => {
  const mock = createMockTavernAdapter({
    currentChar: null,
    globalBooks: ['基础全局书'],
  });
  const wbName = '天意（外挂用）';

  const statusActive = await syncMod.executeWorldbookSync(
    {
      hasActiveChat: true,
      chatState: {
        enabled: true,
        awarenessMode: 'unknown',
        decrees: [{ id: '1', title: '', content: '群聊测试天意', enabled: true, pacing: 'gradual', createdAt: 1 }],
      },
      globalConfig: {
        worldbookName: wbName,
        bindTarget: 'character_additional',
        enableConfirmBlock: true,
      },
    },
    mock.adapter,
  );

  assert.equal(statusActive.effectiveLocation, 'global');
  assert.deepEqual(mock.getGlobalBooks(), ['基础全局书', wbName]);

  const statusOff = await syncMod.executeWorldbookSync(
    {
      hasActiveChat: false,
      chatState: { enabled: true, awarenessMode: 'unknown', decrees: [] },
      globalConfig: {
        worldbookName: wbName,
        bindTarget: 'character_additional',
        enableConfirmBlock: true,
      },
    },
    mock.adapter,
  );

  assert.equal(statusOff.effectiveLocation, 'dormant');
  assert.deepEqual(mock.getGlobalBooks(), ['基础全局书']);
});

test('条目添加顺序与排序调整：最早添加为条目 1、新添加排在末尾，支持上移/下移与任意拖拽重排并同步世界书顺序', () => {
  const list = [];
  storeLoader.appendItemChronologically(list, {
    id: 'a',
    title: '',
    content: '第一条天意',
    enabled: true,
    pacing: 'gradual',
    createdAt: 1,
  });
  storeLoader.appendItemChronologically(list, {
    id: 'b',
    title: '',
    content: '第二条天意',
    enabled: true,
    pacing: 'rapid',
    createdAt: 2,
  });
  storeLoader.appendItemChronologically(list, {
    id: 'c',
    title: '',
    content: '第三条天意',
    enabled: true,
    pacing: 'established',
    createdAt: 3,
  });

  // 1. 验证添加先后顺序：最早添加在首位（条目1），最新添加在末尾（条目3）
  assert.deepEqual(
    list.map(x => x.id),
    ['a', 'b', 'c'],
  );

  // 2. 验证边界保护与上移/下移
  assert.equal(storeLoader.moveItemByOffset(list, 0, -1), false, '首项不可继续上移');
  assert.equal(storeLoader.moveItemByOffset(list, 2, 1), false, '末项不可继续下移');
  assert.equal(storeLoader.moveItemByOffset(list, 2, -1), true, '第三项上移至第二位');
  assert.deepEqual(
    list.map(x => x.id),
    ['a', 'c', 'b'],
  );

  // 3. 验证跨位置拖拽重排（将末尾的 b 拖到首位 0）
  assert.equal(storeLoader.reorderItemByIndex(list, 2, 0), true);
  assert.deepEqual(
    list.map(x => x.id),
    ['b', 'a', 'c'],
  );

  // 4. 验证重排后生成的世界书提示词编号严格对应最新顺序
  const entries = tplMod.buildTianyiWorldbookEntries({
    enabled: true,
    awarenessMode: 'unknown',
    decrees: list,
    enableConfirmBlock: true,
  });
  const coreText = entries[0].content;
  assert.match(coreText, /天意 1：第二条天意[\s\S]*天意 2：第一条天意[\s\S]*天意 3：第三条天意/);
});

test('脚本按钮刷新防复原：保留已取消显示的 visible=false、不重新添加被删除按钮、手动开关精准同步', () => {
  // 1. 首次安装且按钮不存在时，仅添加一次并标记已初始化
  let buttons = [{ name: '其他脚本按钮', visible: true }];
  let replaceCount = 0;
  let appendCount = 0;
  const api = {
    getScriptButtons: () => buttons,
    replaceScriptButtons: next => {
      replaceCount += 1;
      buttons = structuredClone(next);
    },
    appendInexistentScriptButtons: toAdd => {
      appendCount += 1;
      for (const b of toAdd) {
        if (!buttons.some(x => x.name === b.name)) {
          buttons.push(structuredClone(b));
        }
      }
    },
  };

  const firstRun = scriptBtnMod.syncScriptButtonOnStartup(false, api);
  assert.equal(firstRun.visible, true);
  assert.equal(firstRun.shouldMarkInitialized, true);
  assert.equal(appendCount, 1);
  assert.equal(replaceCount, 0);

  // 2. 用户在酒馆助手中取消了「打开天意面板」的显示（visible: false），模拟刷新重启
  buttons = [
    { name: '其他脚本按钮', visible: true },
    { name: scriptBtnMod.SCRIPT_BUTTON_OPEN, visible: false },
  ];
  const afterHideReload = scriptBtnMod.syncScriptButtonOnStartup(true, api);
  assert.equal(afterHideReload.visible, false);
  assert.equal(afterHideReload.shouldMarkInitialized, false);
  assert.equal(replaceCount, 0, '刷新页面时绝不可覆盖用户取消显示的按钮');
  assert.equal(buttons[1].visible, false, '按钮必须保持隐藏状态');

  // 3. 用户在酒馆助手中彻底删除了「打开天意面板」按钮，模拟刷新重启
  buttons = [{ name: '其他脚本按钮', visible: true }];
  const afterDeleteReload = scriptBtnMod.syncScriptButtonOnStartup(true, api);
  assert.equal(afterDeleteReload.visible, false);
  assert.equal(appendCount, 1, '已初始化后若用户删除了按钮，刷新不可强行重新添加');
  assert.equal(buttons.length, 1);

  // 4. 用户在天枢设置中主动重新打开开关：仅补回目标按钮并保留其他按钮
  const reEnabled = scriptBtnMod.setScriptButtonVisibleInTavern(true, api);
  assert.equal(reEnabled, true);
  assert.equal(replaceCount, 1);
  assert.deepEqual(buttons, [
    { name: '其他脚本按钮', visible: true },
    { name: scriptBtnMod.SCRIPT_BUTTON_OPEN, visible: true },
  ]);

  // 5. 用户在天枢设置中关闭开关：将 visible 置为 false 且保留其他按钮
  const disabled = scriptBtnMod.setScriptButtonVisibleInTavern(false, api);
  assert.equal(disabled, false);
  assert.deepEqual(buttons, [
    { name: '其他脚本按钮', visible: true },
    { name: scriptBtnMod.SCRIPT_BUTTON_OPEN, visible: false },
  ]);
});

test('自动更新核心工具：版本号比较、纯 JS SHA-256 一致性、路径与 URL 安全过滤', () => {
  assert.equal(updaterMod.compareScriptVersions('1.1.0', '1.1.0'), 0);
  assert.equal(updaterMod.compareScriptVersions('1.2.0', '1.1.9'), 1);
  assert.equal(updaterMod.compareScriptVersions('1.10.0', '1.2.0'), 1);
  assert.equal(updaterMod.compareScriptVersions('1.1.0b', '1.1.0'), 1);
  assert.equal(updaterMod.compareScriptVersions('1.1.0a', '1.1.0b'), -1);

  // 校验纯 JS SHA-256（覆盖空输入、短输入与跨 64 字节块中文长输入）
  for (const sample of ['', 'tianyi-updater', '司天监·因果敕令自动更新完整性校验测试'.repeat(20)]) {
    const bytes = new TextEncoder().encode(sample);
    const actual = updaterMod.sha256HexPure(bytes);
    const expected = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(actual, expected);
  }

  // 路径校验：允许合法中文路径，拒绝路径穿越与非法字符
  assert.equal(
    updaterMod.sanitizeUpdateRelPath('releases/天意/天意-酒馆脚本（一键导入版）.json', /\.json$/i),
    'releases/天意/天意-酒馆脚本（一键导入版）.json',
  );
  assert.equal(updaterMod.sanitizeUpdateRelPath('../secret.json', /\.json$/i), '');
  assert.equal(updaterMod.sanitizeUpdateRelPath('/etc/passwd.json', /\.json$/i), '');
  assert.equal(updaterMod.sanitizeUpdateRelPath('releases/天意/update.txt', /\.json$/i), '');
  assert.match(
    updaterMod.encodeRepoRelPath('releases/天意/update.json'),
    /^releases\/%E5%A4%A9%E6%84%8F\/update\.json$/,
  );

  // URL 白名单仅放行 github.com
  assert.equal(
    updaterMod.sanitizeReleaseUrl('https://github.com/Ice-wilderness/SillyTavern-Helper/releases'),
    'https://github.com/Ice-wilderness/SillyTavern-Helper/releases',
  );
  assert.equal(
    updaterMod.sanitizeReleaseUrl('https://evil.example.com/phishing'),
    versionMod.TIANYI_UPDATE_CONFIG.releasePageUrl,
  );
});

test('自动更新多源检查：Tier 1 优先 GitHub API，失败自动降级 jsDelivr 镜像', async () => {
  // 1. Tier 1 中 GitHub Raw 与 GitHub API 同版本时优先采用 GitHub API
  const apiManifest = {
    latest: '1.2.0',
    notes: ['来自 GitHub API 最新清单'],
    package: {
      path: 'releases/天意/天意-酒馆脚本（一键导入版）.json',
      size: 2048,
      sha256: 'a'.repeat(64),
    },
  };
  const rawManifest = {
    latest: '1.2.0',
    notes: ['来自 GitHub Raw 旧缓存'],
  };

  const tier1Res = await updaterMod.fetchManifestWithFallback(true, {
    fetchFn: async url => {
      if (url.includes('api.github.com')) {
        const b64 = Buffer.from(JSON.stringify(apiManifest), 'utf8').toString('base64');
        return { ok: true, status: 200, text: async () => JSON.stringify({ encoding: 'base64', content: b64 }) };
      }
      if (url.includes('raw.githubusercontent.com')) {
        return { ok: true, status: 200, text: async () => JSON.stringify(rawManifest) };
      }
      throw new TypeError('unexpected tier2');
    },
  });

  assert.equal(tier1Res.ok, true);
  assert.equal(tier1Res.source, 'GitHub API');
  assert.equal(tier1Res.manifest.latest, '1.2.0');
  assert.deepEqual(tier1Res.manifest.notes, ['来自 GitHub API 最新清单']);

  // 2. Tier 1 全部连不上时，自动降级至 Tier 2 jsDelivr
  const tier2Res = await updaterMod.fetchManifestWithFallback(false, {
    fetchFn: async url => {
      if (url.includes('github')) throw new TypeError('network down');
      if (url.includes('cdn.jsdelivr.net')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ latest: '1.2.1', notes: ['镜像返回'] }) };
      }
      return { ok: false, status: 503, text: async () => '' };
    },
  });

  assert.equal(tier2Res.ok, true);
  assert.equal(tier2Res.source, 'jsDelivr');
  assert.equal(tier2Res.manifest.latest, '1.2.1');
});

test('免口令一键更新校验与原地无损覆写：防篡改防降级、保留按钮隐藏状态与开发版保护', async () => {
  const nextVer = '9.9.0';
  const validScriptObj = {
    type: 'script',
    enabled: true,
    name: `天意 v${nextVer}`,
    id: versionMod.TIANYI_SCRIPT_ID,
    content: `// @tianyi-version ${nextVer}\n${'console.info("tianyi");\n'.repeat(80)}`,
    info: '新版说明',
    button: {
      enabled: true,
      buttons: [{ name: '打开天意面板', visible: true }],
    },
    data: { newDefault: 1 },
    export_with: { data: false, button: true },
  };
  const validRawText = JSON.stringify(validScriptObj);
  const validBytes = new TextEncoder().encode(validRawText);
  const validSha = crypto.createHash('sha256').update(validBytes).digest('hex');

  // 1. 下载与 SHA-256 校验通过
  const downloaded = await updaterMod.downloadUpdatePackage(
    { path: 'releases/天意/天意-酒馆脚本（一键导入版）.json', size: validBytes.length, sha256: validSha },
    {
      fetchFn: async () => ({
        ok: true,
        status: 200,
        arrayBuffer: async () => validBytes.buffer.slice(validBytes.byteOffset, validBytes.byteOffset + validBytes.byteLength),
      }),
    },
  );
  assert.equal(downloaded.rawText, validRawText);

  // 2. SHA-256 篡改会被拒绝
  await assert.rejects(
    () =>
      updaterMod.downloadUpdatePackage(
        { path: 'releases/天意/天意-酒馆脚本（一键导入版）.json', size: validBytes.length, sha256: 'f'.repeat(64) },
        {
          fetchFn: async () => ({
            ok: true,
            status: 200,
            arrayBuffer: async () => validBytes.buffer.slice(validBytes.byteOffset, validBytes.byteOffset + validBytes.byteLength),
          }),
        },
      ),
    /SHA-256/,
  );

  // 3. 合法更新包校验通过；防降级拦截
  const validated = updaterMod.validateUpdatedScriptJson(validRawText, nextVer, '1.1.0');
  assert.equal(validated.version, nextVer);

  assert.throws(
    () => updaterMod.validateUpdatedScriptJson(validRawText, nextVer, '9.9.0'),
    /防降级/,
  );

  // 4. 原地无损覆写（支持嵌套文件夹，保留用户原有的 data 与已隐藏的 button）
  let globalTrees = [
    {
      type: 'folder',
      enabled: true,
      name: '常用插件',
      id: 'folder_1',
      icon: '',
      color: '',
      scripts: [
        {
          type: 'script',
          enabled: true,
          name: '天意 v1.1.0',
          id: versionMod.TIANYI_SCRIPT_ID,
          content: 'old content',
          info: 'old info',
          button: {
            enabled: true,
            buttons: [{ name: '打开天意面板', visible: false }],
          },
          data: { userCustom: 'keep-me' },
          export_with: { data: false, button: true },
        },
      ],
    },
  ];

  const mockTreeApi = {
    getId: () => versionMod.TIANYI_SCRIPT_ID,
    getTrees: ({ type }) => (type === 'global' ? globalTrees : []),
    updateTrees: (updater, { type }) => {
      if (type === 'global') {
        globalTrees = updater(structuredClone(globalTrees));
      }
      return globalTrees;
    },
  };

  const installRes = await updaterMod.installUpdatedScriptObject(validated.obj, validRawText, nextVer, {
    api: mockTreeApi,
    downloadFallback: () => {
      throw new Error('不应触发下载降级');
    },
  });

  assert.equal(installRes.mode, 'inplace');
  assert.equal(installRes.scope, 'global');
  const updatedNode = globalTrees[0].scripts[0];
  assert.equal(updatedNode.name, `天意 v${nextVer}`);
  assert.equal(updatedNode.content, validScriptObj.content);
  assert.deepEqual(structuredClone(updatedNode.data), { newDefault: 1, userCustom: 'keep-me' });
  assert.equal(
    updatedNode.button.buttons[0].visible,
    false,
    '原地更新必须保留用户此前取消显示的脚本按钮状态',
  );

  // 5. 本地开发实时监听版防误覆写：改为导出文件
  let fallbackTriggered = false;
  const devInstallRes = await updaterMod.installUpdatedScriptObject(validated.obj, validRawText, nextVer, {
    api: { ...mockTreeApi, getId: () => versionMod.TIANYI_DEV_SCRIPT_ID },
    downloadFallback: () => {
      fallbackTriggered = true;
    },
  });
  assert.equal(devInstallRes.mode, 'download');
  assert.equal(fallbackTriggered, true);
});
