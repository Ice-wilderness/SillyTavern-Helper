import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

const { loadModule } = createTsModuleLoader({ rootDir, baseDir: __dirname });
const version = loadModule('./version.ts');
const updater = loadModule('./updater.ts');

test('compareScriptVersions 语义版本与后缀比较正确', () => {
  assert.equal(updater.compareScriptVersions('3.2.0', '3.2.0'), 0);
  assert.equal(updater.compareScriptVersions('3.2.10', '3.2.9'), 1);
  assert.equal(updater.compareScriptVersions('3.2.0b', '3.2.0'), 1);
  assert.equal(updater.compareScriptVersions('3.1.9', '3.2.0'), -1);
});

test('sha256HexPure 与 Node crypto.createHash 结果完全一致', async () => {
  const sample = new TextEncoder().encode('同人图鉴·绿灯动态联动 SHA-256 校验测试 payload 🚀');
  const expected = crypto.createHash('sha256').update(sample).digest('hex');
  assert.equal(updater.sha256HexPure(sample), expected);
  assert.equal(await updater.sha256HexAsync(sample), expected);
});

test('normalizeUpdateManifest 过滤非法外链并规范化 package 元信息', () => {
  const validSha = 'a'.repeat(64);
  const m = updater.normalizeUpdateManifest({
    latest: '3.3.0',
    minSafe: '3.2.0',
    url: 'https://evil.example.com/fake',
    notes: ['修复项 A', '优化项 B'],
    notice: '维护公告',
    package: {
      path: 'releases/同人图鉴/同人图鉴-酒馆脚本（一键导入版）.json',
      size: 123456,
      sha256: validSha.toUpperCase(),
    },
  });
  assert.equal(m.latest, '3.3.0');
  assert.equal(m.url, version.FANWORK_UPDATE_CONFIG.releasePageUrl);
  assert.deepEqual(m.notes, ['修复项 A', '优化项 B']);
  assert.equal(m.package.sha256, validSha);
});

test('fetchManifestWithFallback 在 GitHub 不可达时自动降级至 jsDelivr 并择优取最高版本', async () => {
  const makeResp = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });

  const mockFetch = async url => {
    if (url.includes('raw.githubusercontent.com') || url.includes('api.github.com')) {
      throw new TypeError('network down');
    }
    if (url.includes('fastly.jsdelivr.net')) {
      return makeResp(200, { latest: '3.3.1', notes: ['Fastly 最新版'] });
    }
    if (url.includes('cdn.jsdelivr.net')) {
      return makeResp(200, { latest: '3.3.0', notes: ['旧 CDN 缓存'] });
    }
    return makeResp(503, 'unavailable');
  };

  const res = await updater.fetchManifestWithFallback(true, { fetchFn: mockFetch });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'jsDelivr Fastly');
  assert.equal(res.manifest.latest, '3.3.1');
});

test('downloadUpdatePackage + validateUpdatedScriptJson 校验大小、SHA-256、ID、版本号及防降级', async () => {
  const fakeScriptObj = {
    type: 'script',
    enabled: true,
    name: `${version.FANWORK_SCRIPT_BASE_NAME} v3.3.0`,
    id: version.FANWORK_SCRIPT_ID,
    content: `// @fanwork-atlas-version 3.3.0\n// ${'x'.repeat(1200)}\nconst m='__FANWORK_ATLAS_VERSION__:3.3.0__';`,
    info: '新版本说明',
    button: { enabled: true, buttons: [{ name: '图鉴绿灯', visible: true }] },
    data: {},
  };
  const rawText = JSON.stringify(fakeScriptObj, null, 2);
  const rawBytes = new TextEncoder().encode(rawText);
  const sha = crypto.createHash('sha256').update(rawBytes).digest('hex');

  const pkg = {
    path: version.FANWORK_UPDATE_CONFIG.packagePath,
    size: rawBytes.length,
    sha256: sha,
  };

  const mockFetch = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength),
  });

  const dl = await updater.downloadUpdatePackage(pkg, { fetchFn: mockFetch });
  assert.equal(dl.rawText, rawText);

  const validated = updater.validateUpdatedScriptJson(dl.rawText, '3.3.0', '3.2.0');
  assert.equal(validated.version, '3.3.0');

  // 防降级拦截
  assert.throws(() => updater.validateUpdatedScriptJson(dl.rawText, '3.3.0', '3.3.0'), /防降级/);
  // 错误脚本 ID 拦截
  const badIdText = JSON.stringify({ ...fakeScriptObj, id: 'wrong-id' });
  assert.throws(() => updater.validateUpdatedScriptJson(badIdText, '3.3.0', '3.2.0'), /脚本 ID/);
});

test('installUpdatedScriptObject 原地更新保留用户 data 与 button，且保护本地开发监听版', async () => {
  const nextObj = {
    type: 'script',
    enabled: true,
    name: `${version.FANWORK_SCRIPT_BASE_NAME} v3.3.0`,
    id: version.FANWORK_SCRIPT_ID,
    content: '// @fanwork-atlas-version 3.3.0\nconsole.log("ok");',
    info: 'updated info',
    button: { enabled: true, buttons: [{ name: '图鉴绿灯', visible: true }] },
    data: { defaultKey: 1 },
  };

  // 1) 原地无损覆写（包括命中旧版 ID 且保留用户隐藏按钮的设置）
  let savedTrees = [
    {
      type: 'script',
      id: version.FANWORK_LEGACY_SCRIPT_IDS[0],
      name: '旧版同人图鉴',
      content: 'old',
      enabled: true,
      button: { enabled: true, buttons: [{ name: '图鉴绿灯', visible: false }] },
      data: { userPref: 'keep-me' },
    },
  ];
  const mockApi = {
    getId: () => version.FANWORK_LEGACY_SCRIPT_IDS[0],
    getTrees: async ({ type }) => (type === 'global' ? savedTrees : []),
    updateTrees: async (fn, { type }) => {
      if (type === 'global') savedTrees = fn(savedTrees);
      return savedTrees;
    },
  };
  const resInplace = await updater.installUpdatedScriptObject(nextObj, '{}', '3.3.0', {
    api: mockApi,
    downloadFallback: () => {
      throw new Error('不应触发下载回退');
    },
  });
  assert.equal(resInplace.mode, 'inplace');
  assert.equal(resInplace.scope, 'global');
  assert.equal(savedTrees[0].name, nextObj.name);
  assert.equal(savedTrees[0].content, nextObj.content);
  assert.equal(savedTrees[0].button.buttons[0].visible, false, '必须保留用户原有按钮可见性');
  assert.equal(savedTrees[0].data.userPref, 'keep-me', '必须保留用户原有 data');

  // 2) 本地开发实时监听版保护：走下载回退不覆写
  let downloadedVer = '';
  const resDev = await updater.installUpdatedScriptObject(nextObj, '{}', '3.3.0', {
    api: { ...mockApi, getId: () => version.FANWORK_DEV_SCRIPT_ID },
    downloadFallback: (_txt, ver) => {
      downloadedVer = ver;
    },
  });
  assert.equal(resDev.mode, 'download');
  assert.equal(downloadedVer, '3.3.0');
});

test('构建产物与 releases/同人图鉴/update.json 的 SHA-256 完整一致且含版本标记', () => {
  const pkgPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.packagePath);
  const manifestPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.manifestPath);
  const distPath = path.resolve(rootDir, 'dist/同人图鉴/index.js');

  assert.equal(fs.existsSync(distPath), true, 'dist/同人图鉴/index.js 必须存在');
  assert.equal(fs.existsSync(pkgPath), true, '一键导入版 JSON 必须存在');
  assert.equal(fs.existsSync(manifestPath), true, 'update.json 必须存在');

  const distJs = fs.readFileSync(distPath, 'utf8');
  assert.equal(distJs.includes(version.FANWORK_VERSION_MARKER), true, '打包产物必须保留版本标记');

  const pkgBytes = fs.readFileSync(pkgPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const actualSha = crypto.createHash('sha256').update(pkgBytes).digest('hex');

  assert.equal(manifest.latest, version.FANWORK_VERSION);
  assert.equal(manifest.package.size, pkgBytes.length);
  assert.equal(manifest.package.sha256, actualSha);

  const pkgObj = JSON.parse(pkgBytes.toString('utf8'));
  assert.equal(pkgObj.id, version.FANWORK_SCRIPT_ID);
  assert.equal(updater.extractContentVersion(pkgObj.content), version.FANWORK_VERSION);
});

test('一键导入版打包产物在沙盒中可正常启动、挂载 UI 并注册按钮事件与公共 API', async () => {
  const pkgPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.packagePath);
  const pkgObj = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  const noop = () => {};
  const elementsById = new Map();
  const createFakeEl = (tag = 'div') => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      _id: '',
      get id() {
        return this._id;
      },
      set id(val) {
        this._id = String(val || '');
        if (this._id) elementsById.set(this._id, this);
      },
      className: '',
      style: { setProperty: noop, removeProperty: noop },
      dataset: {},
      innerHTML: '',
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      parentNode: null,
      children: [],
      appendChild(child) {
        if (child && typeof child === 'object') {
          child.parentNode = this;
          this.children.push(child);
        }
        return child;
      },
      removeChild(child) {
        if (child && child._id) elementsById.delete(child._id);
        return child;
      },
      remove() {
        if (this._id) elementsById.delete(this._id);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : '';
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      addEventListener: noop,
      removeEventListener: noop,
      closest: () => null,
      focus: noop,
      blur: noop,
      click: noop,
      scrollIntoView: noop,
      querySelector: () => createFakeEl('div'),
      querySelectorAll: () => [],
      classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    };
    return el;
  };

  const fakeDoc = {
    head: createFakeEl('head'),
    body: createFakeEl('body'),
    documentElement: createFakeEl('html'),
    getElementById: id => elementsById.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => createFakeEl(tag),
    createDocumentFragment: () => createFakeEl('fragment'),
    addEventListener: noop,
    removeEventListener: noop,
  };

  let readyCb = null;
  let pagehideCb = null;
  const boundEvents = [];
  const jq = arg => {
    if (typeof arg === 'function') {
      readyCb = arg;
      return;
    }
    return {
      on(ev, fn) {
        if (ev === 'pagehide') pagehideCb = fn;
      },
      off: noop,
    };
  };

  const timers = new Set();
  const intervals = new Set();
  const sandbox = {
    console: { log: noop, info: noop, warn: noop, error: noop },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout: id => {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    clearInterval: id => {
      intervals.delete(id);
      clearInterval(id);
    },
    Promise,
    Map,
    Set,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    Object,
    Array,
    RegExp,
    Date,
    Math,
    JSON,
    Error,
    TypeError,
    Number,
    String,
    Boolean,
    performance: { now: () => 0 },
    document: fakeDoc,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    $: jq,
    eventOn: (ev, fn) => {
      boundEvents.push(ev);
      return { stop: noop, fn };
    },
    tavern_events: {
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      MESSAGE_SENT: 'MESSAGE_SENT',
      MESSAGE_EDITED: 'MESSAGE_EDITED',
      MESSAGE_SWIPED: 'MESSAGE_SWIPED',
      MESSAGE_DELETED: 'MESSAGE_DELETED',
      CHAT_CHANGED: 'CHAT_CHANGED',
    },
    getButtonEvent: name => `button:${name}`,
    toastr: { info: noop, success: noop, warning: noop, error: noop },
    addEventListener: noop,
    removeEventListener: noop,
  };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(pkgObj.content, sandbox, { filename: 'fanwork-atlas.bundle.js' });
    assert.equal(typeof readyCb, 'function', '脚本必须注册 $(() => init()) 启动回调');
    assert.equal(typeof pagehideCb, 'function', '脚本必须注册 pagehide 卸载清理回调');
    assert.ok(sandbox.FanworkAtlasAPI, '脚本必须挂载 FanworkAtlasAPI');
    assert.equal(sandbox.FanworkAtlasAPI.version, `v${version.FANWORK_VERSION}`);
    assert.equal(typeof sandbox.FanworkAtlasAPI.checkForScriptUpdates, 'function');
    assert.equal(typeof sandbox.FanworkAtlasAPI.applyOneClickScriptUpdate, 'function');

    readyCb();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(boundEvents.includes('button:图鉴绿灯'), '启动后必须绑定底部按钮「图鉴绿灯」点击事件');
  } finally {
    if (typeof pagehideCb === 'function') pagehideCb();
    for (const id of timers) clearTimeout(id);
    for (const id of intervals) clearInterval(id);
  }
});

test('按角色卡禁用功能：清空残留中转书、取消智绘姬勾选、隐藏悬浮球、拦截聊天事件并支持切换自动恢复', async () => {
  const pkgPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.packagePath);
  const pkgObj = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  const noop = () => {};
  const elementsById = new Map();
  const createFakeEl = (tag = 'div') => {
    const attrs = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      _id: '',
      get id() {
        return this._id;
      },
      set id(val) {
        this._id = String(val || '');
        if (this._id) elementsById.set(this._id, this);
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(val) {
        classes.clear();
        for (const c of String(val || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      style: { setProperty: noop, removeProperty: noop },
      dataset: {},
      innerHTML: '',
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      parentNode: null,
      children: [],
      appendChild(child) {
        if (child && typeof child === 'object') {
          child.parentNode = this;
          this.children.push(child);
        }
        return child;
      },
      removeChild(child) {
        if (child && child._id) elementsById.delete(child._id);
        return child;
      },
      remove() {
        if (this._id) elementsById.delete(this._id);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : '';
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      addEventListener: noop,
      removeEventListener: noop,
      closest: () => null,
      focus: noop,
      blur: noop,
      click: noop,
      scrollIntoView: noop,
      querySelector: () => createFakeEl('div'),
      querySelectorAll: () => [],
      classList: {
        add(...xs) {
          for (const x of xs) if (x) classes.add(x);
        },
        remove(...xs) {
          for (const x of xs) classes.delete(x);
        },
        toggle(x, force) {
          if (force === undefined) {
            if (classes.has(x)) { classes.delete(x); return false; }
            classes.add(x); return true;
          }
          if (force) classes.add(x);
          else classes.delete(x);
          return Boolean(force);
        },
        contains: x => classes.has(x),
      },
    };
    return el;
  };

  const fakeDoc = {
    head: createFakeEl('head'),
    body: createFakeEl('body'),
    documentElement: createFakeEl('html'),
    getElementById: id => elementsById.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => createFakeEl(tag),
    createDocumentFragment: () => createFakeEl('fragment'),
    addEventListener: noop,
    removeEventListener: noop,
  };

  const storageMap = new Map();
  let readyCb = null;
  let pagehideCb = null;
  const eventHandlers = new Map();
  const jq = arg => {
    if (typeof arg === 'function') {
      readyCb = arg;
      return;
    }
    return {
      on(ev, fn) {
        if (ev === 'pagehide') pagehideCb = fn;
      },
      off: noop,
    };
  };

  const RELAY_BOOK_NAME = '【同人图鉴_动态绿灯】';
  const relayWrites = [];
  let activeCharacterId = 0;
  const characters = [
    { name: '日常原创卡', avatar: 'daily_oc.png' },
    { name: '同人综漫卡', avatar: 'fanwork_mix.png' },
  ];
  const stContext = {
    get characterId() {
      return activeCharacterId;
    },
    characters,
    chat: [{ is_user: false, mes: '普通原创日常剧情' }],
    extensionSettings: {
      'st-chatu8': {
        worldBookConfig: {
          worldBookSelections: [RELAY_BOOK_NAME, '其他世界书'],
          savedSelections: { [RELAY_BOOK_NAME]: true, 其他世界书: true },
          worldEntrySelections: { [RELAY_BOOK_NAME]: { '0': false, '1': true } },
          savedEntrySelections: { [RELAY_BOOK_NAME]: { '0': false, '1': true } },
        },
        knowledgeBaseConfig: {
          enabled: true,
          worldBookSelections: [RELAY_BOOK_NAME],
          savedSelections: { [RELAY_BOOK_NAME]: true },
          worldEntrySelections: { [RELAY_BOOK_NAME]: { '0': false, '1': true } },
          savedEntrySelections: { [RELAY_BOOK_NAME]: { '0': false, '1': true } },
        },
      },
    },
    saveSettingsDebounced: noop,
  };

  const timers = new Set();
  const intervals = new Set();
  const sandbox = {
    console: { log: noop, info: noop, warn: noop, error: noop },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout: id => {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    clearInterval: id => {
      intervals.delete(id);
      clearInterval(id);
    },
    Promise,
    Map,
    Set,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    Object,
    Array,
    RegExp,
    Date,
    Math,
    JSON,
    Error,
    TypeError,
    Number,
    String,
    Boolean,
    performance: { now: () => 0 },
    document: fakeDoc,
    localStorage: {
      getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: k => { storageMap.delete(k); },
    },
    $: jq,
    SillyTavern: { getContext: () => stContext },
    getWorldbookNames: () => [RELAY_BOOK_NAME],
    createOrReplaceWorldbook: async (name, entries) => {
      relayWrites.push({ name, entries });
    },
    eventOn: (ev, fn) => {
      if (!eventHandlers.has(ev)) eventHandlers.set(ev, []);
      eventHandlers.get(ev).push(fn);
      return { stop: noop, fn };
    },
    tavern_events: {
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      MESSAGE_SENT: 'MESSAGE_SENT',
      MESSAGE_EDITED: 'MESSAGE_EDITED',
      MESSAGE_SWIPED: 'MESSAGE_SWIPED',
      MESSAGE_DELETED: 'MESSAGE_DELETED',
      CHAT_CHANGED: 'CHAT_CHANGED',
    },
    getButtonEvent: name => `button:${name}`,
    toastr: { info: noop, success: noop, warning: noop, error: noop },
    addEventListener: noop,
    removeEventListener: noop,
  };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;

  const emitEvent = ev => {
    for (const fn of (eventHandlers.get(ev) || [])) fn();
  };

  try {
    vm.runInNewContext(pkgObj.content, sandbox, { filename: 'fanwork-atlas.bundle.js' });
    readyCb();
    await new Promise(resolve => setTimeout(resolve, 30));

    const api = sandbox.FanworkAtlasAPI;
    const floatBtn = elementsById.get('st_fanwork_greenlight_v1_float');
    assert.ok(floatBtn, '悬浮球必须已挂载');
    assert.equal(api.getActiveCardScope().key, 'char:daily_oc.png');
    assert.equal(api.isCurrentCardDisabled(), false);

    // 1) 在当前非同人角色卡启用「在此角色卡禁用」
    assert.equal(api.setCurrentCardDisabled(true), true);
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(api.isCurrentCardDisabled(), true);
    assert.deepEqual(JSON.parse(JSON.stringify(api.getDisabledCards())), [{ key: 'char:daily_oc.png', label: '日常原创卡' }]);
    assert.equal(floatBtn.classList.contains('mode-hidden'), true, '禁用本卡后应自动隐藏悬浮球');

    assert.ok(relayWrites.length >= 1, '禁用本卡时应立即清空已有中转世界书');
    const lastWrite = relayWrites[relayWrites.length - 1];
    assert.equal(lastWrite.name, RELAY_BOOK_NAME);
    assert.equal(lastWrite.entries.length, 1, '清空后的中转书应仅保留 uid:0 禁用说明条目');
    assert.equal(lastWrite.entries[0].enabled, false);
    assert.match(lastWrite.entries[0].name, /已禁用/);

    const wbc = stContext.extensionSettings['st-chatu8'].worldBookConfig;
    const kbc = stContext.extensionSettings['st-chatu8'].knowledgeBaseConfig;
    assert.equal(wbc.worldBookSelections.includes(RELAY_BOOK_NAME), false, '应取消智绘姬世界书勾选');
    assert.equal(wbc.savedSelections[RELAY_BOOK_NAME], false, '应取消智绘姬 savedSelections 勾选');
    assert.deepEqual(JSON.parse(JSON.stringify(wbc.worldEntrySelections[RELAY_BOOK_NAME])), { '0': false }, '应清空智绘姬条目白名单');
    assert.equal(kbc.worldBookSelections.includes(RELAY_BOOK_NAME), false, '应取消智绘姬知识库勾选');
    assert.deepEqual(JSON.parse(JSON.stringify(kbc.worldEntrySelections[RELAY_BOOK_NAME])), { '0': false }, '应清空智绘姬知识库条目白名单');

    // 校验持久化配置
    const persistedCfg = JSON.parse(storageMap.get('st_fanwork_greenlight_cfg_v1') || '{}');
    assert.equal(persistedCfg.disabledCards['char:daily_oc.png'], '日常原创卡');

    // 2) 本卡禁用期间收到聊天事件：彻底拦截，不触发任何写书
    const writesBeforeMsgs = relayWrites.length;
    emitEvent('MESSAGE_RECEIVED');
    emitEvent('MESSAGE_EDITED');
    await new Promise(resolve => setTimeout(resolve, 320));
    assert.equal(relayWrites.length, writesBeforeMsgs, '本卡禁用期间聊天事件不得触发扫描或写书');

    // 3) 切换至另一张未禁用角色卡：自动恢复悬浮球显示
    activeCharacterId = 1;
    emitEvent('CHAT_CHANGED');
    assert.equal(api.isCurrentCardDisabled(), false);
    assert.equal(floatBtn.classList.contains('mode-hidden'), false, '切回正常角色卡应自动恢复悬浮球');

    // 4) 切回已禁用角色卡：再次自动隐藏悬浮球并保持智绘姬取消勾选
    activeCharacterId = 0;
    emitEvent('CHAT_CHANGED');
    assert.equal(api.isCurrentCardDisabled(), true);
    assert.equal(floatBtn.classList.contains('mode-hidden'), true, '切回已禁用角色卡应再次自动隐藏悬浮球');
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.equal(wbc.worldBookSelections.includes(RELAY_BOOK_NAME), false);

    // 5) 解除当前角色卡禁用：恢复正常状态
    assert.equal(api.setCurrentCardDisabled(false), true);
    assert.equal(api.isCurrentCardDisabled(), false);
    assert.deepEqual(JSON.parse(JSON.stringify(api.getDisabledCards())), []);
    assert.equal(floatBtn.classList.contains('mode-hidden'), false, '解除禁用后悬浮球应立即恢复');

    // 6) 未打开任何角色卡时拒绝按卡禁用
    activeCharacterId = null;
    assert.equal(api.setCurrentCardDisabled(true, { silent: true }), false);
    assert.deepEqual(JSON.parse(JSON.stringify(api.getDisabledCards())), []);
  } finally {
    if (typeof pagehideCb === 'function') pagehideCb();
    for (const id of timers) clearTimeout(id);
    for (const id of intervals) clearInterval(id);
  }
});

test('仓库托管资料库完整有效，旧本地源自动迁移为 Git 仓库源且防误覆盖仅拦截第三方地址', async () => {
  const releaseDir = String(version.FANWORK_UPDATE_CONFIG.manifestPath || '').replace(/\/[^/]+$/, '');
  const dataDir = path.resolve(rootDir, releaseDir, 'data');
  const dataManifestPath = path.resolve(dataDir, 'manifest.json');
  const dataPackPath = path.resolve(dataDir, 'fanwork_custom_pack.json.gz');

  assert.equal(fs.existsSync(dataManifestPath), true, 'releases/同人图鉴/data/manifest.json 必须存在');
  assert.equal(fs.existsSync(dataPackPath), true, 'releases/同人图鉴/data/fanwork_custom_pack.json.gz 必须存在');

  const dataManifest = JSON.parse(fs.readFileSync(dataManifestPath, 'utf8'));
  const packBytes = fs.readFileSync(dataPackPath);
  assert.equal(dataManifest.packFile, 'fanwork_custom_pack.json.gz');
  assert.equal(packBytes.length, dataManifest.packSizeBytes, '数据包体积必须与 manifest.packSizeBytes 一致');

  const packJson = JSON.parse(zlib.gunzipSync(packBytes).toString('utf8'));
  assert.equal(packJson.version, dataManifest.version, '数据包版本必须与 manifest.version 一致');
  assert.equal(packJson.records.length, dataManifest.count, '角色记录数必须与 manifest.count 一致');
  assert.equal(packJson.outfits.length, dataManifest.outfitsCount, '服装记录数必须与 manifest.outfitsCount 一致');

  const pkgPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.packagePath);
  const pkgObj = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const expectedRepoManifestUrl = 'https://raw.githubusercontent.com/Ice-wilderness/SillyTavern-Helper/main/releases/%E5%90%8C%E4%BA%BA%E5%9B%BE%E9%89%B4/data/manifest.json';

  const noop = () => {};
  const elementsById = new Map();
  const getOrCreateById = id => {
    if (!elementsById.has(id)) {
      const el = createFakeEl('div');
      el.id = id;
      elementsById.set(id, el);
    }
    return elementsById.get(id);
  };
  const createFakeEl = (tag = 'div') => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    return {
      tagName: tag.toUpperCase(),
      _id: '',
      get id() { return this._id; },
      set id(val) {
        this._id = String(val || '');
        if (this._id) elementsById.set(this._id, this);
      },
      get className() { return Array.from(classes).join(' '); },
      set className(val) {
        classes.clear();
        for (const c of String(val || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      style: { setProperty: noop, removeProperty: noop },
      dataset: {},
      innerHTML: '',
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      parentNode: null,
      children: [],
      appendChild(child) {
        if (child && typeof child === 'object') {
          child.parentNode = this;
          this.children.push(child);
        }
        return child;
      },
      removeChild(child) {
        if (child && child._id) elementsById.delete(child._id);
        return child;
      },
      remove() {
        if (this._id) elementsById.delete(this._id);
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : ''; },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener: noop,
      closest: () => null,
      focus: noop,
      blur: noop,
      async click() {
        for (const fn of (listeners.get('click') || [])) await fn({ target: this, preventDefault: noop, stopPropagation: noop });
      },
      scrollIntoView: noop,
      querySelector(sel) {
        if (typeof sel === 'string' && sel.startsWith('#') && /^[#A-Za-z0-9_-]+$/.test(sel)) {
          return getOrCreateById(sel.slice(1));
        }
        return createFakeEl('div');
      },
      querySelectorAll: () => [],
      classList: {
        add(...xs) { for (const x of xs) if (x) classes.add(x); },
        remove(...xs) { for (const x of xs) classes.delete(x); },
        toggle(x, force) {
          if (force === undefined) {
            if (classes.has(x)) { classes.delete(x); return false; }
            classes.add(x); return true;
          }
          if (force) classes.add(x);
          else classes.delete(x);
          return Boolean(force);
        },
        contains: x => classes.has(x),
      },
    };
  };

  const fakeDoc = {
    head: createFakeEl('head'),
    body: createFakeEl('body'),
    documentElement: createFakeEl('html'),
    getElementById: id => elementsById.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => createFakeEl(tag),
    createDocumentFragment: () => createFakeEl('fragment'),
    addEventListener: noop,
    removeEventListener: noop,
  };

  const storageMap = new Map([
    ['st_fanwork_greenlight_cfg_v1', JSON.stringify({ manifestUrl: '/fanwork-atlas-local/manifest.json' })],
  ]);
  const confirmCalls = [];
  const fetchUrls = [];
  let readyCb = null;
  let pagehideCb = null;
  const jq = arg => {
    if (typeof arg === 'function') { readyCb = arg; return; }
    return { on(ev, fn) { if (ev === 'pagehide') pagehideCb = fn; }, off: noop };
  };
  const timers = new Set();
  const intervals = new Set();
  const sandbox = {
    console: { log: noop, info: noop, warn: noop, error: noop },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout: id => { timers.delete(id); clearTimeout(id); },
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    clearInterval: id => { intervals.delete(id); clearInterval(id); },
    Promise, Map, Set, URL, TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, ArrayBuffer,
    Object, Array, RegExp, Date, Math, JSON, Error, TypeError, Number, String, Boolean,
    AbortController,
    performance: { now: () => 0 },
    document: fakeDoc,
    localStorage: {
      getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: k => { storageMap.delete(k); },
    },
    confirm: msg => {
      confirmCalls.push(String(msg));
      return false;
    },
    fetch: async url => {
      fetchUrls.push(String(url));
      return new Response('not found', { status: 404 });
    },
    $: jq,
    SillyTavern: { getContext: () => ({ characterId: null, characters: [], chat: [], extensionSettings: {} }) },
    getWorldbookNames: () => [],
    createOrReplaceWorldbook: async () => {},
    eventOn: () => ({ stop: noop }),
    tavern_events: {
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      MESSAGE_SENT: 'MESSAGE_SENT',
      MESSAGE_EDITED: 'MESSAGE_EDITED',
      MESSAGE_SWIPED: 'MESSAGE_SWIPED',
      MESSAGE_DELETED: 'MESSAGE_DELETED',
      CHAT_CHANGED: 'CHAT_CHANGED',
    },
    getButtonEvent: name => `button:${name}`,
    toastr: { info: noop, success: noop, warning: noop, error: noop },
    addEventListener: noop,
    removeEventListener: noop,
  };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;

  try {
    vm.runInNewContext(pkgObj.content, sandbox, { filename: 'fanwork-atlas.bundle.js' });
    readyCb();
    await new Promise(resolve => setTimeout(resolve, 40));

    const urlEl = getOrCreateById('fg_cloud_url');
    const dlBtn = getOrCreateById('fg_cloud_dl');
    assert.equal(urlEl.value, expectedRepoManifestUrl, '旧本地源应自动迁移为本仓库 Git 源');

    // 1) 重载本仓库默认源：不弹第三方防误覆盖提示，并依次尝试 Raw 与 jsDelivr 多线路
    fetchUrls.length = 0;
    await dlBtn.click();
    assert.equal(confirmCalls.length, 0, '本仓库源不应触发第三方外链防误覆盖弹窗');
    assert.equal(fetchUrls.length, 4, '本仓库源 manifest 请求应包含 4 条候选线路');
    assert.match(fetchUrls[0], /^https:\/\/raw\.githubusercontent\.com\/Ice-wilderness\/SillyTavern-Helper\/main\/releases\/%E5%90%8C%E4%BA%BA%E5%9B%BE%E9%89%B4\/data\/manifest\.json\?_t=\d+$/);
    assert.equal(fetchUrls[1], 'https://cdn.jsdelivr.net/gh/Ice-wilderness/SillyTavern-Helper@main/releases/%E5%90%8C%E4%BA%BA%E5%9B%BE%E9%89%B4/data/manifest.json');
    assert.equal(fetchUrls[2], 'https://fastly.jsdelivr.net/gh/Ice-wilderness/SillyTavern-Helper@main/releases/%E5%90%8C%E4%BA%BA%E5%9B%BE%E9%89%B4/data/manifest.json');
    assert.equal(fetchUrls[3], 'https://testingcf.jsdelivr.net/gh/Ice-wilderness/SillyTavern-Helper@main/releases/%E5%90%8C%E4%BA%BA%E5%9B%BE%E9%89%B4/data/manifest.json');

    // 2) 填入第三方地址：必须弹出防误覆盖确认框并阻断下载
    fetchUrls.length = 0;
    urlEl.value = 'https://raw.githubusercontent.com/example-user/example-atlas/main/manifest.json';
    await dlBtn.click();
    assert.equal(confirmCalls.length, 1, '第三方外部地址必须触发防误覆盖确认框');
    assert.equal(fetchUrls.length, 0, '用户取消确认后不得发起第三方下载');

    // 3) 仓库名前缀相似的外部地址也必须拦截
    urlEl.value = 'https://raw.githubusercontent.com/Ice-wilderness/SillyTavern-Helper-evil/main/manifest.json';
    await dlBtn.click();
    assert.equal(confirmCalls.length, 2, '前缀相似的外部仓库地址同样必须拦截');
    assert.equal(fetchUrls.length, 0);
  } finally {
    if (typeof pagehideCb === 'function') pagehideCb();
    for (const id of timers) clearTimeout(id);
    for (const id of intervals) clearInterval(id);
  }
});
