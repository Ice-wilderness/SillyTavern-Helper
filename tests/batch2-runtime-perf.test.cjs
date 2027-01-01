const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const {
  filterDiceHistoryByScope,
  queryDiceHistoryByScope,
  restoreDiceHistoryRecord,
  mergeGrowthHistoryResult,
} = require('../src/脚本/骰子系统/dice-history.ts');
const { createSentGrowthTracker, rollAttributeGrowth } = require('../src/脚本/骰子系统/automatic-growth.ts');

const sourcePath = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
const source = ts.createSourceFile(sourcePath, fs.readFileSync(sourcePath, 'utf8'), ts.ScriptTarget.Latest, true);
const declarations = new Map();
function collect(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && !declarations.has(node.name.text)) {
    declarations.set(node.name.text, node.getText(source));
  }
  ts.forEachChild(node, collect);
}
collect(source);

const runDecl = (names, sandbox, extraTail = '') => {
  const code =
    names
      .map(name => {
        assert.ok(declarations.has(name), `index.ts 缺少声明 ${name}`);
        return `let ${declarations.get(name)};`;
      })
      .join('\n') +
    '\n' +
    extraTail;
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, sandbox);
  return sandbox;
};

test('Store: 解析缓存避免热路径重复 JSON.parse，同时隔离可变对象防脏写并在底层改写时自动失效', () => {
  const backing = new Map([
    ['k_bool', 'true'],
    ['k_obj', '{"theme":"aurora","nested":{"a":1}}'],
  ]);
  let parseCount = 0;
  const origParse = JSON.parse;
  const trackedJSON = {
    parse: text => {
      parseCount += 1;
      return origParse(text);
    },
    stringify: JSON.stringify,
  };
  const diceStorage = {
    getItem: key => backing.get(key) ?? null,
    setItem: (key, val) => backing.set(key, String(val)),
  };
  const sandbox = vm.createContext({ diceStorage, JSON: trackedJSON, structuredClone, console });
  runDecl(['Store'], sandbox, 'globalThis.Store = Store;');

  // 原始类型命中缓存：连续读取 5 次仅解析 1 次
  for (let i = 0; i < 5; i++) assert.equal(sandbox.Store.get('k_bool', false), true);
  assert.equal(parseCount, 1);

  // getReadonly 读取对象：连续读取 5 次仅解析 1 次且引用复用
  const ro1 = sandbox.Store.getReadonly('k_obj');
  const ro2 = sandbox.Store.getReadonly('k_obj');
  assert.equal(ro1, ro2);
  assert.equal(parseCount, 2);

  // Store.get 返回独立副本，原地修改不得污染缓存
  const copy = sandbox.Store.get('k_obj');
  copy.theme = 'mutated';
  copy.nested.a = 999;
  assert.equal(sandbox.Store.getReadonly('k_obj').theme, 'aurora');
  assert.equal(sandbox.Store.getReadonly('k_obj').nested.a, 1);
  assert.equal(parseCount, 2);

  // 绕过 Store 直接修改底层 diceStorage 应通过原始串比对自动失效
  backing.set('k_obj', '{"theme":"dark","nested":{"a":2}}');
  assert.equal(sandbox.Store.getReadonly('k_obj').theme, 'dark');
  assert.equal(parseCount, 3);
});

test('DiceHistoryStatsDB.getHistory: 接入 queryDiceHistoryByScope 后优先走索引不调用 getAll', async () => {
  const indexedDB = new IDBFactory();
  let getAllCalled = 0;
  const sandbox = vm.createContext({
    indexedDB,
    IDBKeyRange,
    console,
    filterDiceHistoryByScope,
    queryDiceHistoryByScope,
    restoreDiceHistoryRecord,
    getDiceStatsContext: () => ({ chatId: 'chat-1', characterId: 'char-1' }),
  });
  runDecl(['DiceHistoryStatsDB'], sandbox, 'globalThis.DB = DiceHistoryStatsDB;');

  await sandbox.DB.recordEvent('check', {
    detailId: 'd1',
    timestamp: 100,
    success: true,
    attrName: '力量',
    formula: '1d100',
    total: 20,
    target: 60,
    outcomeText: '成功',
  });
  await sandbox.DB.recordEvent('check', {
    detailId: 'd2',
    timestamp: 200,
    success: false,
    attrName: '敏捷',
    formula: '1d100',
    total: 80,
    target: 50,
    outcomeText: '失败',
  });

  const origGetAll = sandbox.DB.getAll.bind(sandbox.DB);
  sandbox.DB.getAll = async (...args) => {
    getAllCalled += 1;
    return origGetAll(...args);
  };

  const rows = await sandbox.DB.getHistory('chat');
  assert.equal(getAllCalled, 0, '有索引时不应回退全表 DB.getAll()');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].detailId, 'd2');
  assert.equal(rows[1].detailId, 'd1');
  sandbox.DB._db.close();
});

test('startChatDataSync: 有效数据连续稳定 2 次立即提前终止，空表采用指数退避并于 15 秒上限停止', () => {
  let now = 0;
  let nextId = 0;
  let cloneCalls = 0;
  const timers = new Map();
  const delays = [];
  const liveData = { sheet_1: { name: '主角信息', content: [['row_id', '姓名'], [1, '艾斯']] } };
  const sandbox = vm.createContext({
    liveData,
    console: { info() {}, warn() {}, error() {} },
    Date: { now: () => now },
    setTimeout: (cb, delay) => {
      delays.push(delay);
      const id = ++nextId;
      timers.set(id, { cb, at: now + delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    getCurrentContextFingerprint: () => 'chat-1',
    renderInterface() {},
    getCore: () => ({ getDB: () => ({ exportTableAsJson: () => liveData }) }),
    readRuntimeTableDataReference: api => api.exportTableAsJson(),
    cloneRuntimeDataValue: value => {
      cloneCalls += 1;
      return structuredClone(value);
    },
    getTableData: () => structuredClone(liveData),
    isSaving: false,
    isEditingOrder: false,
  });
  runDecl(
    [
      'cachedRawData',
      'hasUnsavedChanges',
      'chatDataSyncTimer',
      'createSheetDataFingerprint',
      'isSameSheetData',
      'stopChatDataSync',
      'startChatDataSync',
    ],
    sandbox,
    'cachedRawData = cloneRuntimeDataValue(liveData); globalThis.start = startChatDataSync;',
  );
  cloneCalls = 0;
  sandbox.start();
  const advance = ms => {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].cb();
    }
    now = end;
  };
  advance(5000);
  // 2 次 500ms 稳定后即提前终止，且未变化期间零深拷贝
  assert.equal(timers.size, 0);
  assert.equal(delays.length, 2);
  assert.equal(cloneCalls, 0);

  // 空数据场景：验证指数退避且总时长不超过 15 秒
  delays.length = 0;
  now = 0;
  sandbox.cachedRawData = {};
  delete liveData.sheet_1;
  sandbox.start();
  advance(20_000);
  assert.equal(timers.size, 0);
  assert.ok(delays.includes(1000) && delays.includes(2000) && delays.includes(4000));
  assert.ok(delays.length <= 12, `期望退避后 <=12 次轮询，实际 ${delays.length}`);
});

test('computeDiffSummary: 单趟产出与 generateDiffMap + countRuntimeDataChanges 完全一致', () => {
  const before = {
    sheet_1: {
      name: '任务表',
      uid: 'tasks',
      content: [
        ['row_id', '名称', '状态'],
        [1, '任务A', '进行中'],
        [2, '任务B', '进行中'],
      ],
    },
  };
  const after = {
    sheet_1: {
      name: '任务表',
      uid: 'tasks',
      content: [
        ['row_id', '名称', '状态'],
        [1, '任务A', '已完成'],
        [2, '任务C', '新增'],
      ],
    },
  };
  const sandbox = vm.createContext({ loadSnapshot: () => before });
  runDecl(
    [
      'asDiffRecord',
      'isDiffSheet',
      'normalizeDiffText',
      'normalizeDiffHeader',
      'normalizeDiffCell',
      'areDiffCellsEqual',
      'getDiffSheetIdentity',
      'findDiffSnapshotEntry',
      'normalizeDiffRow',
      'getDiffSheetContent',
      'getDiffHeaders',
      'getDiffRows',
      'DIFF_ID_HEADER_KEYWORDS',
      'getDiffPreferredColumns',
      'getDiffRowIdentityKeys',
      'createDiffRowMatcher',
      'takeDiffRowMatch',
      'countRuntimeDataChanges',
      'computeDiffSummary',
      'generateDiffMap',
    ],
    sandbox,
    'globalThis.api = { countRuntimeDataChanges, computeDiffSummary, generateDiffMap };',
  );
  const summary = sandbox.api.computeDiffSummary(before, after);
  const diff = sandbox.api.generateDiffMap(after, before);
  const count = sandbox.api.countRuntimeDataChanges(before, after);
  assert.deepEqual([...summary.diffSet].sort(), [...diff].sort());
  assert.equal(summary.changesCount, count);
});

test('applyConfigStyles: 按需加载单路外部字体 link，默认字体 0 外部请求且无 @import 炸弹', () => {
  const headChildren = [];
  const makeEl = tag => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      rel: '',
      href: '',
      textContent: '',
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
      remove: () => {
        const idx = headChildren.indexOf(el);
        if (idx >= 0) headChildren.splice(idx, 1);
      },
    };
    return el;
  };
  const fakeDoc = {
    head: { appendChild: el => headChildren.push(el) },
    getElementById: id => headChildren.find(el => el.id === id) || null,
    createElement: tag => makeEl(tag),
  };
  const sandbox = vm.createContext({
    document: fakeDoc,
    DICE_ROOT_SELECTOR: '.acu-wrapper.acu-dice-ui-root',
    getTavernHostDocument: () => fakeDoc,
    getNavigationFontMetrics: () => ({ buttonSize: 32, fontSize: 13, iconSize: 14, paddingX: 12 }),
    collectHostAndLocalNodes: () => [],
  });
  runDecl(['FONTS', 'applyConfigStyles'], sandbox, 'globalThis.apply = applyConfigStyles;');

  // 默认字体：0 外部字体 <link>，style 中无 @import
  sandbox.apply({ fontFamily: 'default', theme: 'aurora', cardWidth: 300, fontSize: 13, navFontSize: 13, gridColumns: 3 });
  assert.equal(fakeDoc.getElementById('acu-dynamic-font-link'), null);
  assert.ok(!fakeDoc.getElementById('acu-dynamic-font').textContent.includes('@import'));

  // 切换至霞鹜文楷：只加载 1 个外部 link (292)
  sandbox.apply({ fontFamily: 'wenkai', theme: 'aurora', cardWidth: 300, fontSize: 13, navFontSize: 13, gridColumns: 3 });
  const link = fakeDoc.getElementById('acu-dynamic-font-link');
  assert.ok(link);
  assert.equal(link.href, 'https://fontsapi.zeoseven.com/292/main/result.css');
  assert.equal(headChildren.filter(el => el.tagName === 'LINK').length, 1);

  // 切回默认字体：移除外部 link
  sandbox.apply({ fontFamily: 'default', theme: 'aurora', cardWidth: 300, fontSize: 13, navFontSize: 13, gridColumns: 3 });
  assert.equal(fakeDoc.getElementById('acu-dynamic-font-link'), null);
});

test('RegexTransformationEngine.applyToTable: 每条规则仅预编译与评分 1 次，不随单元格数量线性重复', () => {
  const sandbox = vm.createContext({ console });
  runDecl(['RegexTransformationEngine'], sandbox, 'globalThis.Engine = RegexTransformationEngine;');

  let extractCalls = 0;
  let scoreCalls = 0;
  const origExtract = sandbox.Engine._extractFlags.bind(sandbox.Engine);
  const origScore = sandbox.Engine._scoreRegexComplexity.bind(sandbox.Engine);
  sandbox.Engine._extractFlags = (...args) => {
    extractCalls += 1;
    return origExtract(...args);
  };
  sandbox.Engine._scoreRegexComplexity = (...args) => {
    scoreCalls += 1;
    return origScore(...args);
  };

  const rows = Array.from({ length: 50 }, (_, i) => [String(i + 1), `foo_${i}`, `bar_foo_${i}`, `baz_${i}`]);
  const res = sandbox.Engine.applyToTable(
    { sheet_1: { name: '测试表', content: [['row_id', '列1', '列2', '列3'], ...rows] } },
    [
      {
        id: 'r1',
        name: '替换foo',
        enabled: true,
        operation: 'replace',
        pattern: 'foo',
        replacement: 'FOO',
        flags: { global: true },
        scope: { type: 'global' },
      },
    ],
  );
  assert.equal(res.totalApplied, 100);
  assert.equal(extractCalls, 1, '200 个单元格仅应执行 1 次 _extractFlags');
  assert.equal(scoreCalls, 1, '200 个单元格仅应执行 1 次 _scoreRegexComplexity');
});

test('settleAutomaticGrowthForMessage: 单楼层多属性同时成长合并为 1 次写库与 2 次楼层变量持久化', async () => {
  const state = {
    attrs: { 力量: 50, 敏捷: 40 },
    dice: [90, 5, 90, 4],
    saves: 0,
    varWrites: 0,
    variables: new Map(),
    history: [],
    savedHistory: new Map(),
  };
  const msgText = '<meta:检定结果>双属性对抗成功</meta:检定结果>';
  const sandbox = vm.createContext({
    createSentGrowthTracker,
    rollAttributeGrowth,
    mergeGrowthHistoryResult,
    checkHistory: state.history,
    contestHistory: [],
    DiceHistoryStatsDB: {
      updateDetails: async (id, updater) => {
        const prev = state.savedHistory.get(id) || {};
        state.savedHistory.set(id, { ...prev, ...updater(prev) });
      },
    },
    emitEvent() {},
    console: { info() {}, warn() {}, error() {} },
    getDiceConfig: () => ({ automaticGrowth: true }),
    getCurrentContextFingerprint: () => 'chat-multi',
    getResolvedComposerText: () => msgText,
    normalizeTrackedText: t => t,
    replaceUserPlaceholders: t => t,
    normalizeAttributeName: t => t,
    resolveAttributeAliasName: (_a, name) => ({ name }),
    isUserCharacterName: name => name === '<user>',
    findCharacterAttributeRow: () => null,
    getTableData: () => ({ attrs: { ...state.attrs } }),
    getFullAttributesForCharacter: (_name, data) =>
      Object.entries(data.attrs).map(([name, value]) => ({ name, value })),
    getChatMessages: () => [{ message_id: 5, message: msgText, role: 'user' }],
    getVariables: opt => state.variables.get(opt.message_id) || {},
    updateVariablesWith: async (updater, opt) => {
      state.varWrites += 1;
      state.variables.set(opt.message_id, structuredClone(updater(state.variables.get(opt.message_id) || {})));
    },
    klona: structuredClone,
    rollComplexDiceExpression: () => ({ total: state.dice.shift() }),
    updateSingleAttribute: async (_actor, attr, _op, val, opts) => {
      opts.dataOverride.attrs[attr] = val;
      return { success: true, modifiedSheetKey: 'sheet_actor' };
    },
    performSaveDataOnly: async data => {
      state.attrs = { ...data.attrs };
      state.saves += 1;
    },
    getRuntimeErrorMessage: err => String(err.message || err),
    getRuntimeErrorLogPayload: err => err,
    renderInterface() {},
    escapeHtml: t => t,
    window: { toastr: { info() {}, error() {} } },
    hasUnsavedChanges: false,
    isEditingOrder: false,
  });
  runDecl(
    [
      'saveQueue',
      'runInSaveQueue',
      'automaticGrowthEpoch',
      'automaticGrowthTracker',
      'automaticGrowthTrackerIsPlayer',
      'recordAutomaticGrowthEvent',
      'updateAutomaticGrowthHistory',
      'settleAutomaticGrowthForMessage',
    ],
    sandbox,
    `globalThis.stageAndSend = async () => {
      const payload = {
        detailId: 'multi-1',
        growthResultText: ${JSON.stringify(msgText)},
        growthCandidates: [
          { characterName: '<user>', attributeName: '力量', success: true },
          { characterName: '<user>', attributeName: '敏捷', success: true },
        ],
      };
      recordAutomaticGrowthEvent('contest', payload);
      await settleAutomaticGrowthForMessage(5);
    };`,
  );

  await sandbox.stageAndSend();
  assert.equal(state.saves, 1, '2 个属性成长应合并为 1 次 performSaveDataOnly 写库');
  assert.equal(state.varWrites, 2, '楼层变量应仅写 2 次（处理锁 + 结算态）');
  assert.deepEqual(state.attrs, { 力量: 55, 敏捷: 44 });
  assert.equal(state.variables.get(5).acu_automatic_growth_v1.status, 'settled');
});

test('flushGachaHeartbeatProgress: 隐藏态暂停、未达发奖与 30s 阈值前不落盘、发奖/强制刷盘才持久化', () => {
  let now = 10_000;
  let storeSetCalls = 0;
  let removeLegacyCalls = 0;
  let domUpdates = 0;
  const backing = new Map([['acu_gacha_state_v1', '{}']]);
  const docStub = { visibilityState: 'visible' };

  const makeDefaultState = () => ({
    wallet: { fortune: 0, shards: {} },
    activePoolTag: 'default',
    pity: { rare: 0, legend: 0 },
    totalDraws: 0,
    recentRewards: [],
    inputStats: {
      totalTypedMessages: 0,
      totalTypedChars: 0,
      pendingCharCarry: 0,
      totalActiveMinutes: 0,
      pendingActiveMs: 0,
      lastActiveAt: now,
      lastHeartbeatAt: now,
      lastFortuneGain: 0,
      lastFortuneReason: '',
      lastFortuneDetail: '',
      lastFortuneAt: 0,
      lastSettledMessageId: '',
    },
  });

  const sandbox = vm.createContext({
    document: docStub,
    Date: { now: () => now },
    console: { error() {}, warn() {} },
    STORAGE_KEY_GACHA_STATE: 'acu_gacha_state_v1',
    GACHA_ACTIVE_SECONDS_PER_FORTUNE: 10,
    getGachaStateStorageKey: () => 'acu_gacha_state_v1_chatA',
    getGachaState: () => makeDefaultState(),
    lastHumanInputActivityAt: 0,
    recordGachaFortuneGain: () => {},
    getGachaShopProgressContainers: () => ({ length: 0 }),
    updateGachaFortuneProgressDom: () => {
      domUpdates += 1;
    },
    Store: {
      set: (_k, _v) => {
        storeSetCalls += 1;
        return true;
      },
    },
    diceStorage: {
      getItem: k => backing.get(k) ?? null,
      removeItem: k => {
        removeLegacyCalls += 1;
        backing.delete(k);
      },
    },
  });
  runDecl(
    [
      'cloneGachaState',
      'GACHA_HEARTBEAT_PERSIST_INTERVAL_MS',
      'gachaLegacyKeyCleanedInSession',
      'gachaStateMemoryCache',
      'gachaVisibilityListener',
      'invalidateGachaStateMemoryCache',
      'saveStoredGachaStateSnapshot',
      'flushGachaHeartbeatProgress',
    ],
    sandbox,
    'globalThis.flush = flushGachaHeartbeatProgress; globalThis.invalidateGachaStateMemoryCache = invalidateGachaStateMemoryCache;',
  );

  // 先建立可见态基线（首次初始化内存缓存，无变更不写盘）
  sandbox.flush(false);
  assert.equal(storeSetCalls, 0);

  // 页面隐藏且非强制刷盘：暂停累计且不写盘
  docStub.visibilityState = 'hidden';
  now += 5000;
  sandbox.flush(false);
  assert.equal(storeSetCalls, 0);
  assert.equal(domUpdates, 0);

  // 页面可见，连续 9 秒心跳未达 10 秒发奖阈值且未满 30 秒：0 次写盘，0 次无意义 DOM 更新
  docStub.visibilityState = 'visible';
  for (let i = 0; i < 9; i++) {
    now += 1000;
    sandbox.flush(false);
  }
  assert.equal(storeSetCalls, 0);
  assert.equal(domUpdates, 0);

  // 第 10 秒触发发奖：持久化 1 次，清理旧键仅 1 次
  now += 1000;
  sandbox.flush(false);
  assert.equal(storeSetCalls, 1);
  assert.equal(removeLegacyCalls, 1);
  assert.equal(domUpdates, 1);

  // 再经过 5 秒（未达下次发奖）并在卸载/隐藏时强制刷盘：触发 1 次落盘，旧键不再重复清理
  now += 5000;
  sandbox.flush(true);
  assert.equal(storeSetCalls, 2);
  assert.equal(removeLegacyCalls, 1);

  // 清空/恢复/回滚使缓存失效后，再触发强制刷盘不得把旧内存状态写回覆盖新数据
  sandbox.invalidateGachaStateMemoryCache();
  sandbox.flush(true);
  assert.equal(storeSetCalls, 2, '失效后未产生新的活跃脏数据时不应写回旧内存快照');
});

test('startChatDataSync: 同引用原地变异可被检出，切聊天旧指纹不误判早停直至新聊天数据落地', () => {
  let now = 0;
  let nextId = 0;
  let renders = 0;
  const timers = new Map();
  const liveData = { sheet_1: { name: '主角信息', content: [['row_id', '姓名'], [1, '旧聊天角色']] } };
  const sandbox = vm.createContext({
    liveData,
    console: { info() {}, warn() {}, error() {} },
    Date: { now: () => now },
    setTimeout: (cb, delay) => {
      const id = ++nextId;
      timers.set(id, { cb, at: now + delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    getCurrentContextFingerprint: () => 'chat-2',
    renderInterface: () => {
      renders += 1;
    },
    getCore: () => ({ getDB: () => ({ exportTableAsJson: () => liveData }) }),
    readRuntimeTableDataReference: api => api.exportTableAsJson(),
    cloneRuntimeDataValue: value => structuredClone(value),
    getTableData: () => structuredClone(liveData),
    isSaving: false,
    isEditingOrder: false,
  });
  runDecl(
    [
      'cachedRawData',
      'hasUnsavedChanges',
      'chatDataSyncTimer',
      'createSheetDataFingerprint',
      'isSameSheetData',
      'stopChatDataSync',
      'startChatDataSync',
    ],
    sandbox,
    'globalThis.api = { startChatDataSync, createSheetDataFingerprint };',
  );
  const advance = ms => {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].cb();
    }
    now = end;
  };

  // (1) 切聊天时传入旧聊天指纹：前 3 秒后端仍返回旧聊天数据，绝不能 1.5s 误判早停
  const previousFingerprint = sandbox.api.createSheetDataFingerprint(liveData);
  sandbox.cachedRawData = null;
  sandbox.api.startChatDataSync({ previousFingerprint });
  advance(3000);
  assert.ok(timers.size > 0, '旧聊天数据持续期间不应过早停止轮询');

  // (2) t=3s 后后端原地修改同一 liveData 对象的 content（顶层引用不变！）为新聊天数据
  liveData.sheet_1.content[1][1] = '新聊天角色';
  const rendersBeforeNewChat = renders;
  advance(2000);
  assert.equal(renders, rendersBeforeNewChat + 1, '同引用原地变异的新聊天数据应被准确检出并触发渲染');

  // (3) 新聊天数据再稳定 2 拍后立即提前终止
  advance(2000);
  assert.equal(timers.size, 0, '新聊天数据连续稳定 2 拍后应提前停止');
});

