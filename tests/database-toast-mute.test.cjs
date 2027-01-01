const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const MODULE_PATH = path.join(__dirname, '../src/脚本/骰子系统/database-toast-mute.ts');
const MODULE_JS = ts.transpileModule(fs.readFileSync(MODULE_PATH, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function createFakeDocument(initialNodes = []) {
  const stylesById = new Map();
  const nodes = initialNodes.map(node => ({ ...node, removed: false, remove() { this.removed = true; } }));
  const head = {
    appendChild(el) {
      if (el.id) stylesById.set(el.id, el);
      return el;
    },
  };
  return {
    head,
    documentElement: head,
    nodes,
    stylesById,
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        id: '',
        textContent: '',
        remove() {
          if (el.id) stylesById.delete(el.id);
        },
      };
      return el;
    },
    getElementById(id) {
      return stylesById.get(id) || null;
    },
    querySelectorAll(selector) {
      if (selector === '.acu-toast') {
        return nodes.filter(node => !node.removed && node.className.split(/\s+/).includes('acu-toast'));
      }
      return [];
    },
  };
}

function loadMuteModule(windowObj) {
  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  const sandbox = vm.createContext({
    window: windowObj,
    exports: exportsObj,
    module: moduleObj,
  });
  vm.runInContext(MODULE_JS, sandbox);
  return moduleObj.exports;
}

test('优先调用新版 AutoCardUpdaterAPI.features.set("silentModeEnabled", enabled) 并注入兼容 .acu-notice-bubble 的 CSS', () => {
  const calls = [];
  let silentModeEnabled = false;
  const hostDoc = createFakeDocument([
    { className: 'toast acu-toast' },
    { className: 'acu-notice-bubble' },
  ]);
  const childDoc = createFakeDocument([]);
  const topWin = {
    document: hostDoc,
    AutoCardUpdaterAPI: {
      features: {
        keys: () => ['autoUpdateEnabled', 'silentModeEnabled', 'desktopPetEnabled'],
        getAll: () => ({ silentModeEnabled }),
        set: (key, value) => {
          calls.push([key, value]);
          if (key === 'silentModeEnabled') silentModeEnabled = value;
          return { silentModeEnabled };
        },
      },
    },
  };
  topWin.parent = topWin;
  topWin.top = topWin;
  const childWin = { document: childDoc, parent: topWin, top: topWin };

  const { setDatabaseToastMute } = loadMuteModule(childWin);

  setDatabaseToastMute(true);
  assert.deepEqual(calls, [['silentModeEnabled', true]]);

  // CSS 同时隐藏旧 .acu-toast 与新版 Vue 气泡 .acu-notice-bubble
  const hostStyle = hostDoc.getElementById('dice-db-toast-mute');
  assert.ok(hostStyle);
  assert.match(hostStyle.textContent, /#toast-container \.acu-toast/);
  assert.match(hostStyle.textContent, /\.acu-notice-bubble/);
  assert.ok(childDoc.getElementById('dice-db-toast-mute'));

  // 旧版 jQuery .acu-toast 移除，但 Vue 管理的 .acu-notice-bubble 不被 DOM remove()
  assert.equal(hostDoc.nodes[0].removed, true);
  assert.equal(hostDoc.nodes[1].removed, false);

  // 幂等再开启时因 getAll().silentModeEnabled 已为 true，不重复写盘
  setDatabaseToastMute(true);
  assert.deepEqual(calls, [['silentModeEnabled', true]]);

  // 关闭静音：同步关掉 silentModeEnabled 并移除注入样式
  setDatabaseToastMute(false);
  assert.deepEqual(calls, [
    ['silentModeEnabled', true],
    ['silentModeEnabled', false],
  ]);
  assert.equal(hostDoc.getElementById('dice-db-toast-mute'), null);
  assert.equal(childDoc.getElementById('dice-db-toast-mute'), null);
});

test('旧版数据库缺少 features.set 或抛错时安全降级为 CSS 兜底，不向外抛异常', () => {
  const doc = createFakeDocument([{ className: 'acu-toast' }]);
  const win = {
    document: doc,
    AutoCardUpdaterAPI: {
      features: {
        set: () => {
          throw new Error('设置尚未加载完成');
        },
      },
    },
  };
  win.parent = win;
  win.top = win;

  const { setDatabaseToastMute } = loadMuteModule(win);
  assert.doesNotThrow(() => setDatabaseToastMute(true));
  assert.ok(doc.getElementById('dice-db-toast-mute'));
  assert.equal(doc.nodes[0].removed, true);

  // 无 AutoCardUpdaterAPI 的老环境同样正常
  win.AutoCardUpdaterAPI = undefined;
  assert.doesNotThrow(() => setDatabaseToastMute(false));
  assert.equal(doc.getElementById('dice-db-toast-mute'), null);
});
