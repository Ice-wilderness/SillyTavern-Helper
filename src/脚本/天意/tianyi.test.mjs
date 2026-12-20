import assert from 'node:assert/strict';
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

// 为加载 store.ts 中的纯顺序辅助函数注入最小占位符
const storeLoader = (() => {
  const cache = new Map();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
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
