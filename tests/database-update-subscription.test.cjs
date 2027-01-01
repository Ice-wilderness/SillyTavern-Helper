const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const {
  subscribeDatabaseUpdates,
  describeDatabaseCallbackError,
} = require('../src/脚本/骰子系统/database-update-subscription.ts');
const contract = require('./fixtures/shujuku-naiv1.2.9-callback-contract.json');

// 使用从指定 CDN 产物提取的真实回调实现；不执行整个数据库，不访问用户聊天。
function fixture() {
  const errors = [];
  const state = { tableUpdateCallbacks: [], tableFillStartCallbacks: [] };
  const data = {
    mate: { type: 'chatSheets', version: 1 },
    sheet_player: {
      name: '主角信息',
      content: [
        ['姓名', '基础属性'],
        ['艾斯', '力量:52'],
      ],
    },
  };
  const sandbox = vm.createContext({
    state,
    Kd: data,
    logDebug_ACU() {},
    logError_ACU: (...args) => errors.push(args),
  });
  vm.runInContext(
    'let SB=false,bB=false,vB=false;\n' +
      Object.entries(contract.functions)
        .map(([name, body]) => `const ${name}=(${body});`)
        .join('\n') +
      '\nglobalThis.api=createCallbackApi(state);',
    sandbox,
  );
  return { api: sandbox.api, state, data, errors };
}

test('naiv1.2.9 的真实回调传递表格和 persisted 元数据，订阅兼容旧版单参数回调', () => {
  const f = fixture();
  const received = [];
  subscribeDatabaseUpdates(f.api, {
    onUpdate: (...args) => received.push(args),
    onFillStart() {},
    onError: assert.fail,
  });
  f.api._notifyTableUpdate({ persisted: false });
  f.api._notifyTableUpdate();
  assert.equal(received.length, 2);
  assert.equal(received[0][0], f.data);
  assert.equal(received[0][1].persisted, false);
  assert.equal(received[1][1].persisted, true);
  assert.equal(f.errors.length, 0);
});

test('数据库保留旧函数引用时，旧脚本异常会产生用户所见的空 error 日志', () => {
  const f = fixture();
  const controller = {
    handleUpdate() {
      throw new TypeError('旧 iframe 已卸载');
    },
  };
  f.api.registerTableUpdateCallback(controller.handleUpdate);
  controller.handleUpdate = () => {};
  f.api._notifyTableUpdate();
  const captured = JSON.parse(JSON.stringify(f.errors[0][1]));
  assert.equal(captured.callbackName, 'handleUpdate');
  assert.deepEqual(captured.error, {});
});

test('稳定转发函数遵守当前处理器，临时暂停属性生成期间的刷新', () => {
  const f = fixture();
  let updates = 0;
  const controller = { handleUpdate: () => updates++ };
  subscribeDatabaseUpdates(f.api, {
    onUpdate: () => controller.handleUpdate(),
    onFillStart() {},
    onError: assert.fail,
  });
  const original = controller.handleUpdate;
  controller.handleUpdate = () => {};
  f.api._notifyTableUpdate();
  assert.equal(updates, 0);
  controller.handleUpdate = original;
  f.api._notifyTableUpdate();
  assert.equal(updates, 1);
});

test('卸载注销更新回调，并使无注销接口的填表回调失效；重载只执行新脚本', () => {
  const f = fixture();
  const calls = [];
  const old = subscribeDatabaseUpdates(f.api, {
    onUpdate: () => calls.push('old-update'),
    onFillStart: () => calls.push('old-fill'),
    onError: assert.fail,
  });
  const inFlight = f.state.tableUpdateCallbacks[0];
  old.dispose();
  old.dispose();
  assert.equal(f.state.tableUpdateCallbacks.length, 0);
  subscribeDatabaseUpdates(f.api, {
    onUpdate: () => calls.push('new-update'),
    onFillStart: () => calls.push('new-fill'),
    onError: assert.fail,
  });
  inFlight(); // 数据库已复制出的通知队列也必须失效。
  f.api._notifyTableUpdate();
  f.api._notifyTableFillStart();
  assert.deepEqual(calls, ['new-update', 'new-fill']);
  assert.equal(f.errors.length, 0);
});

test('回调异常保留跨 iframe 的 message 和 stack，且后续回调及下一轮通知正常执行', () => {
  const f = fixture();
  const errors = [];
  const foreignError = vm.runInNewContext('new TypeError("滚动状态读取失败")');
  let shouldThrow = true;
  let updates = 0;
  subscribeDatabaseUpdates(f.api, {
    onUpdate() {
      if (shouldThrow) throw foreignError;
      updates++;
    },
    onFillStart() {
      throw new Error('基线读取失败');
    },
    onError: (error, phase) => errors.push({ phase, ...describeDatabaseCallbackError(error) }),
  });
  let other = 0;
  f.api.registerTableUpdateCallback(() => other++);
  f.api._notifyTableUpdate();
  shouldThrow = false;
  f.api._notifyTableUpdate();
  f.api._notifyTableFillStart();
  assert.equal(errors[0].phase, 'table_update');
  assert.equal(errors[0].name, 'TypeError');
  assert.equal(errors[0].message, '滚动状态读取失败');
  assert.match(errors[0].stack, /TypeError/);
  assert.equal(errors[1].phase, 'table_fill_start');
  assert.equal(updates, 1);
  assert.equal(other, 2);
  assert.equal(f.errors.length, 0);
});

test('数据库合并重入通知时保留 persisted:false，订阅不触发递归调用', () => {
  const f = fixture();
  const received = [];
  subscribeDatabaseUpdates(f.api, {
    onUpdate(_data, meta) {
      received.push(meta.persisted);
      if (received.length === 1) f.api._notifyTableUpdate({ persisted: false });
    },
    onFillStart() {},
    onError: assert.fail,
  });
  f.api._notifyTableUpdate();
  assert.deepEqual(received, [true, false]);
});

test('取消订阅接口异常时，已经复制的回调依旧失效并保留诊断', () => {
  const f = fixture();
  const errors = [];
  f.api.unregisterTableUpdateCallback = () => {
    throw new Error('取消订阅失败');
  };
  const subscription = subscribeDatabaseUpdates(f.api, {
    onUpdate: assert.fail,
    onFillStart: assert.fail,
    onError: (error, phase) => errors.push({ error, phase }),
  });
  subscription.dispose();
  f.api._notifyTableUpdate();
  f.api._notifyTableFillStart();
  assert.equal(errors[0].phase, 'unsubscribe');
  assert.equal(f.errors.length, 0);
});

test('真实防抖渲染函数记录异步异常，下一次更新仍能渲染', () => {
  const filename = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
  const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
  let render;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'renderInterface')
      render = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  const errors = [];
  let timer;
  let shouldThrow = true;
  let renders = 0;
  const sandbox = vm.createContext({
    isSettingsOpen: false,
    prepareReviewSnapshotForRender: () => true,
    renderInterfacePending: false,
    renderInterfaceTimer: null,
    saveCurrentTabState() {},
    clearTimeout() {},
    setTimeout: callback => {
      timer = callback;
      return 1;
    },
    _renderInterfaceImpl() {
      if (shouldThrow) throw new Error('卡片渲染失败');
      renders++;
    },
    describeDatabaseCallbackError,
    getCurrentContextFingerprint: () => 'chat-a',
    console: { info() {}, error: (...args) => errors.push(args) },
  });
  vm.runInContext(
    ts.transpileModule(`const ${render}; globalThis.render = renderInterface;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    sandbox,
  );
  sandbox.render();
  timer();
  assert.equal(errors[0][1].phase, 'render');
  assert.equal(errors[0][1].message, '卡片渲染失败');
  shouldThrow = false;
  sandbox.render();
  timer();
  assert.equal(renders, 1);
});

test('新版数据库 3.1.0 提供 unregisterTableFillStartCallback 时，dispose 会真正注销填表开始回调并透传 persisted 元信息', () => {
  const f = fixture();
  let fillStartUnregistered = 0;
  f.api.unregisterTableFillStartCallback = callback => {
    const index = f.state.tableFillStartCallbacks.indexOf(callback);
    if (index > -1) {
      f.state.tableFillStartCallbacks.splice(index, 1);
      fillStartUnregistered++;
    }
  };

  const events = [];
  const sub = subscribeDatabaseUpdates(f.api, {
    onUpdate: (tableData, meta) => events.push({ kind: 'update', hasData: Boolean(tableData), persisted: meta?.persisted }),
    onFillStart: () => events.push({ kind: 'fill_start' }),
    onError: assert.fail,
  });

  f.api._notifyTableFillStart();
  f.api._notifyTableUpdate({ persisted: false });
  f.api._notifyTableUpdate({ persisted: true });
  assert.equal(f.state.tableUpdateCallbacks.length, 1);
  assert.equal(f.state.tableFillStartCallbacks.length, 1);

  sub.dispose();
  assert.equal(fillStartUnregistered, 1);
  assert.equal(f.state.tableUpdateCallbacks.length, 0);
  assert.equal(f.state.tableFillStartCallbacks.length, 0);

  f.api._notifyTableFillStart();
  f.api._notifyTableUpdate();
  assert.deepEqual(events, [
    { kind: 'fill_start' },
    { kind: 'update', hasData: true, persisted: false },
    { kind: 'update', hasData: true, persisted: true },
  ]);
});

test('unregisterTableFillStartCallback 抛出异常时记录 unsubscribe 错误，但仍彻底阻断后续触发', () => {
  const f = fixture();
  const errors = [];
  f.api.unregisterTableFillStartCallback = () => {
    throw new Error('取消填表开始回调失败');
  };
  const sub = subscribeDatabaseUpdates(f.api, {
    onUpdate: assert.fail,
    onFillStart: assert.fail,
    onError: (error, phase) => errors.push({ phase, ...describeDatabaseCallbackError(error) }),
  });
  sub.dispose();
  f.api._notifyTableFillStart();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].phase, 'unsubscribe');
  assert.equal(errors[0].message, '取消填表开始回调失败');
});
