const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const {
  filterDiceHistoryByScope,
  restoreDiceHistoryRecord,
  getGrowthHistoryLines,
  mergeGrowthHistoryResult,
} = require('../src/脚本/骰子系统/dice-history.ts');

const path = require('node:path');
const filename = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
let dbDeclaration;
const renderDeclarations = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'DiceHistoryStatsDB')
    dbDeclaration = node.getText(source);
  if (
    ts.isVariableDeclaration(node) &&
    ['renderHistoryItems', 'renderDiceHistoryItems'].includes(node.name.getText(source))
  ) {
    renderDeclarations.set(node.name.getText(source), node.getText(source));
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(dbDeclaration);

function createStore(indexedDB = new IDBFactory(), context = { chatId: 'chat-a', characterId: 'card-a' }) {
  const sandbox = vm.createContext({
    indexedDB,
    IDBKeyRange,
    console,
    filterDiceHistoryByScope,
    restoreDiceHistoryRecord,
    getDiceStatsContext: () => ({ ...context }),
  });
  vm.runInContext(
    ts.transpileModule(`const ${dbDeclaration}; globalThis.store = DiceHistoryStatsDB;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    sandbox,
  );
  return { store: sandbox.store, indexedDB, context };
}
const payload = (id = 'check-1') => ({
  detailId: id,
  timestamp: 123,
  success: true,
  attrName: '力量',
  formula: '1d100',
  total: 15,
  target: 50,
  initiatorName: '<user>',
  outcomeText: '困难成功',
  detailLines: ['掷骰: 15', '目标: 50'],
});

test('刷新后重新打开同一 IndexedDB，检定详情、姓名和成长结果仍可读取', async () => {
  const f = createStore();
  const input = payload();
  const recording = f.store.recordEvent('check', input);
  input.detailLines.push('不应改变已提交快照');
  const growth = { attributeName: '力量', status: 'grown', oldValue: 50, newValue: 57, roll: 90, gainRoll: 7 };
  await f.store.updateDetails('check-1', details => ({
    automaticGrowthResults: mergeGrowthHistoryResult(details, growth),
  }));
  await recording;
  f.store._db.close();
  const reloaded = createStore(f.indexedDB);
  const items = await reloaded.store.getHistory('chat');
  assert.equal(items.length, 1);
  assert.equal(items[0].initiatorName, '<user>');
  assert.deepEqual(Array.from(items[0].detailLines), ['掷骰: 15', '目标: 50']);
  assert.match(getGrowthHistoryLines(items[0])[0], /50 → 57（\+7）/);
  assert.equal((await reloaded.store.getDashboardStats()).chat.total, items.length);
  reloaded.store._db.close();
});

test('数据库从旧版升级后保留历史摘要，明确标出无法恢复的旧详情', async () => {
  const indexedDB = new IDBFactory();
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('acu_dice_history_stats', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('records', { keyPath: 'id', autoIncrement: true }).add({
        eventType: 'check',
        timestamp: 1,
        chatId: 'chat-a',
        characterId: 'card-a',
        success: true,
        attrName: '魅力',
        formula: '1d100',
        total: 9,
        target: 75,
        outcomeText: '极难成功',
      });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const f = createStore(indexedDB);
  const items = await f.store.getHistory('chat');
  assert.equal(items.length, 1);
  assert.equal(items[0].attrName, '魅力');
  assert.equal(items[0].total, 9);
  assert.match(items[0].detailLines[0], /旧版记录/);
  assert.deepEqual(getGrowthHistoryLines(items[0]), []);
  await f.store.recordEvent('check', payload('new'));
  assert.equal((await f.store.getHistory('chat')).length, 2);
  f.store._db.close();
});

test('本聊天、角色卡、全局列表与统计使用相同范围，切换聊天不串历史', async () => {
  const f = createStore();
  await f.store.recordEvent('check', payload('a'));
  f.context.chatId = 'chat-b';
  await f.store.recordEvent('check', payload('b'));
  f.context.characterId = 'card-b';
  // 两个角色卡恰好使用相同聊天名时也必须隔离。
  await f.store.recordEvent('check', payload('c'));
  for (const [scope, count] of [
    ['chat', 1],
    ['character', 1],
    ['global', 3],
  ]) {
    assert.equal((await f.store.getHistory(scope)).length, count);
    assert.equal((await f.store.getDashboardStats())[scope].total, count);
  }
  f.store._db.close();
});

test('对抗检定完整恢复双方详情，同一记录多属性成长互不覆盖', async () => {
  const f = createStore();
  await f.store.recordEvent('contest', {
    ...payload('contest-1'),
    winner: 'left',
    message: '艾斯获胜',
    left: { name: '艾斯', attribute: '力量', roll: 10, target: 50 },
    right: { name: '守卫', attribute: '力量', roll: 80, target: 70 },
  });
  for (const attributeName of ['力量', '敏捷']) {
    await f.store.updateDetails('contest-1', details => ({
      automaticGrowthResults: mergeGrowthHistoryResult(details, {
        attributeName,
        status: 'failed',
        oldValue: 50,
        roll: 20,
      }),
    }));
  }
  await f.store.updateDetails('contest-1', { effectStatus: 'committed', effectTrace: ['效果完成'] });
  const item = (await f.store.getHistory('chat'))[0];
  assert.equal(item.left.name, '艾斯');
  assert.equal(item.right.name, '守卫');
  assert.equal(item.automaticGrowthResults.length, 2);
  assert.equal(item.effectStatus, 'committed');
  assert.match(getGrowthHistoryLines(item)[0], /成长失败/);
  f.store._db.close();
});

test('清理历史排在未完成的保存后执行，不被旧写入复活', async () => {
  const f = createStore();
  const recording = f.store.recordEvent('check', payload());
  const updating = f.store.updateDetails('check-1', { effectStatus: 'committed' });
  await f.store.clear();
  await Promise.all([recording, updating]);
  assert.equal((await f.store.getHistory('global')).length, 0);
  f.store._db.close();
});

test('成长历史展示必定成长、失败、封顶、错误和未发送状态', () => {
  const records = [
    { attributeName: '力量', status: 'grown', guaranteed: true, gainRoll: 9, oldValue: 95, newValue: 100 },
    { attributeName: '力量', status: 'failed', roll: 50, oldValue: 50 },
    { attributeName: '力量', status: 'capped', oldValue: 100 },
    { attributeName: '力量', status: 'error', error: '保存失败', gainRoll: 9 },
    { attributeName: '力量', status: 'pending' },
  ];
  const lines = getGrowthHistoryLines({ automaticGrowthResults: records });
  for (const [index, expected] of [
    [0, /必定成长.*\+5/],
    [1, /成长失败/],
    [2, /上限/],
    [3, /保存失败.*尚未确认写入/],
    [4, /未结算/],
  ]) {
    assert.match(lines[index], expected);
  }
});

test('属性别名解析为正式名称后，结算结果替换原来的待发送状态', () => {
  const results = mergeGrowthHistoryResult(
    { automaticGrowthResults: [{ attributeName: 'STR', status: 'pending' }] },
    {
      attributeName: '力量',
      sourceAttributeName: 'STR',
      status: 'grown',
      oldValue: 50,
      newValue: 57,
    },
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'grown');
});

test('两个历史入口均显示恢复的成长记录，展开与复制包含成长详情且转义文本', () => {
  const item = {
    ...payload(),
    historyType: 'check',
    automaticGrowthResults: [{ attributeName: '力量', status: 'error', error: '<script>保存错误</script>' }],
  };
  for (const name of ['renderHistoryItems', 'renderDiceHistoryItems']) {
    const copies = new Map();
    const sandbox = vm.createContext({
      globalHistoryItems: [item],
      panelHistoryItems: [item],
      globalHistoryFilterStatus: 'all',
      historyFilterStatus: 'all',
      globalHistoryKeyword: '',
      historyKeyword: '',
      detailCopyTextMap: copies,
      globalExpandedHistoryIds: new Set(['check-1']),
      expandedTraceRunIds: new Set(['check-1']),
      getGrowthHistoryLines,
      escapeHtml: text =>
        String(text).replace(
          /[&<>"']/g,
          char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
        ),
    });
    const declaration = renderDeclarations.get(name);
    assert.ok(declaration, name);
    vm.runInContext(
      ts.transpileModule(`const ${declaration}; globalThis.html = ${name}();`, {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
      }).outputText,
      sandbox,
    );
    assert.match(sandbox.html, /成长出错/);
    assert.match(sandbox.html, /&lt;script&gt;/);
    assert.ok(!sandbox.html.includes('<script>'));
    assert.ok(!sandbox.html.includes('暂无检定历史'));
    if (name === 'renderHistoryItems') assert.match(copies.get('check-1'), /成长: 力量：成长出错/);
  }
});
