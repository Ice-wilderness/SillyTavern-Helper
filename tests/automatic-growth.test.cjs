const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { createSentGrowthTracker, rollAttributeGrowth } = require('../src/脚本/骰子系统/automatic-growth.ts');
const { mergeGrowthHistoryResult } = require('../src/脚本/骰子系统/dice-history.ts');
const { getAdvancedOutcomeResultType } = require('../src/脚本/骰子系统/dice-outcome.ts');

const block = text => `<meta:检定结果>\n${text}\n</meta:检定结果>`;
const candidate = (attributeName = '力量', success = true, characterName = '<user>') => ({
  characterName,
  attributeName,
  success,
});
const makeTracker = () =>
  createSentGrowthTracker({
    normalizeText: text => text,
    attributeKey: name => name,
    isPlayer: name => name === '<user>',
  });
const check = (id, text, candidates = [candidate()]) => ({ id, resultText: block(text), candidates });

test('成长骰严格大于属性或达到96，增量为1D10且封顶100', () => {
  for (const [value, dice, status, expected] of [
    [0, [1, 10], 'grown', 10],
    [50, [50], 'failed', 50],
    [50, [51, 7], 'grown', 57],
    [99, [95], 'failed', 99],
    [99, [96, 10], 'grown', 100],
    [100, [], 'capped', 100],
    [110, [], 'capped', 110],
  ]) {
    const values = [...dice];
    const result = rollAttributeGrowth(value, () => values.shift());
    assert.equal(result.status, status);
    assert.equal(result.newValue, expected);
    assert.equal(values.length, 0);
  }
  assert.throws(() => rollAttributeGrowth(NaN, () => 1));
  assert.throws(() => rollAttributeGrowth(50, () => 101));
});

test('反复重投只保留发送的最终结果，未发送的成功不累计', () => {
  const tracker = makeTracker();
  for (let i = 0; i < 20; i++) tracker.stage('a', check(`roll-${i}`, `力量成功${i}`), block(`力量成功${i}`));
  assert.equal(tracker.take('a', block('力量成功19')).length, 1);
  assert.equal(tracker.take('a', block('力量成功19')).length, 0);
});

test('删掉的、被篡改的和其他聊天的检定不成长', () => {
  for (const [context, text] of [
    ['a', '普通行动'],
    ['a', block('篡改结果')],
    ['b', block('力量成功')],
  ]) {
    const tracker = makeTracker();
    tracker.stage('a', check('1', '力量成功'), block('力量成功'));
    assert.equal(tracker.take(context, text).length, 0);
  }
});

test('追加多个同属性检定时，按发送文本中最后一次结果结算一次', () => {
  const tracker = makeTracker();
  const first = check('1', '力量成功');
  const last = check('2', '力量失败', [candidate('力量', false)]);
  tracker.stage('a', first, first.resultText);
  tracker.stage('a', last, first.resultText + last.resultText);
  assert.equal(tracker.take('a', first.resultText + last.resultText).length, 0);
  tracker.stage('a', first, first.resultText);
  tracker.stage('a', last, last.resultText + first.resultText);
  assert.equal(tracker.take('a', last.resultText + first.resultText).length, 1);
});

test('同层不同属性独立处理，对抗失败和NPC不成长', () => {
  const tracker = makeTracker();
  const roll = check('1', '对抗结果', [
    candidate('力量'),
    candidate('敏捷'),
    candidate('力量'),
    candidate('智力', false),
    candidate('力量', true, '守卫'),
  ]);
  tracker.stage('a', roll, roll.resultText);
  assert.deepEqual(
    tracker.take('a', roll.resultText).map(item => item.attributeName),
    ['力量', '敏捷'],
  );
});

// 执行真实入口中的结算函数；替换外部酒馆接口，禁止测试发送消息或操作用户数据库。
const sourcePath = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
const source = ts.createSourceFile(sourcePath, fs.readFileSync(sourcePath, 'utf8'), ts.ScriptTarget.Latest, true);
const declarations = new Map();
function collect(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && !declarations.has(node.name.text))
    declarations.set(node.name.text, node.getText(source));
  ts.forEachChild(node, collect);
}
collect(source);

function fixture() {
  const state = {
    enabled: true,
    context: 'chat-a',
    composer: '',
    value: 50,
    saves: 0,
    dice: [90, 6],
    messages: new Map(),
    variables: new Map(),
    errors: [],
    logs: [],
    history: [],
    savedHistory: new Map(),
  };
  const context = vm.createContext({
    createSentGrowthTracker,
    rollAttributeGrowth,
    mergeGrowthHistoryResult,
    getAdvancedOutcomeResultType,
    checkHistory: state.history,
    contestHistory: [],
    DiceHistoryStatsDB: {
      updateDetails: async (id, updater) => {
        const previous = state.savedHistory.get(id) || {};
        state.savedHistory.set(id, { ...previous, ...updater(previous) });
      },
    },
    emitEvent() {},
    console: {
      info: (...args) => state.logs.push(args.join(' ')),
      warn: (...args) => state.logs.push(args.join(' ')),
      error() {},
    },
    getDiceConfig: () => ({ automaticGrowth: state.enabled }),
    getCurrentContextFingerprint: () => state.context,
    getResolvedComposerText: () => state.composer,
    normalizeTrackedText: text => text,
    replaceUserPlaceholders: text => text,
    normalizeAttributeName: text => text,
    resolveAttributeAliasName: (_actor, name) => ({ name }),
    isUserCharacterName: name => name === '<user>',
    findCharacterAttributeRow: () => null,
    getTableData: () => (state.value === null ? null : { value: state.value }),
    getFullAttributesForCharacter: (_name, data) => [{ name: '力量', value: data.value }],
    getChatMessages: id => {
      if (typeof id === 'string' && id.includes('-')) {
        const [start, end] = id.split('-').map(Number);
        return [...state.messages.values()].filter(
          message => message.role === 'user' && message.message_id >= start && message.message_id <= end,
        );
      }
      const message = state.messages.get(id);
      return message?.role === 'user' ? [message] : [];
    },
    getVariables: option => state.variables.get(option.message_id) || {},
    updateVariablesWith: async (updater, option) => {
      state.variables.set(option.message_id, structuredClone(updater(state.variables.get(option.message_id) || {})));
    },
    klona: structuredClone,
    rollComplexDiceExpression: () => ({ total: state.dice.shift() }),
    updateSingleAttribute: async (_actor, _attribute, _operation, value, options) => {
      options.dataOverride.value = value;
      return { success: true, modifiedSheetKey: 'sheet_actor' };
    },
    performSaveDataOnly: async data => {
      state.value = data.value;
      state.saves++;
    },
    getRuntimeErrorMessage: error => String(error.message || error),
    getRuntimeErrorLogPayload: error => error,
    renderInterface() {},
    escapeHtml: text => text,
    window: { toastr: { info() {}, error: text => state.errors.push(text) } },
    hasUnsavedChanges: false,
    isEditingOrder: false,
  });
  const names = [
    'saveQueue',
    'runInSaveQueue',
    'automaticGrowthEpoch',
    'automaticGrowthTracker',
    'automaticGrowthTrackerIsPlayer',
    'getCheckSuggestionOutcomeResultType',
    'recordAutomaticGrowthEvent',
    'updateAutomaticGrowthHistory',
    'settleAutomaticGrowthForMessage',
  ];
  const code = names
    .map(name => {
      assert.ok(declarations.has(name), `生产入口缺少 ${name}`);
      return `let ${declarations.get(name)};`;
    })
    .join('\n');
  vm.runInContext(
    ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
    context,
  );
  const run = code => vm.runInContext(code, context);
  return {
    state,
    run,
    stage(id = 'check-1', text = '力量检定成功', extra = {}) {
      const payload = {
        detailId: id,
        initiatorName: '<user>',
        attrName: '力量',
        success: true,
        growthResultText: block(text),
        ...extra,
      };
      state.composer = payload.growthResultText;
      state.history.push(payload);
      context.payload = payload;
      run("recordAutomaticGrowthEvent('check', payload)");
      return payload.growthResultText;
    },
    send(id, text, role = 'user') {
      state.messages.set(id, { message_id: id, message: text, role });
      return run(`settleAutomaticGrowthForMessage(${id})`);
    },
  };
}

test('暂存不掷成长骰、不写库，发送真实用户楼层后才写入', async () => {
  const f = fixture();
  const text = f.stage();
  assert.equal(f.state.saves, 0);
  assert.deepEqual(f.state.dice, [90, 6]);
  await f.send(2, text);
  assert.equal(f.state.value, 56);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.variables.get(2).acu_automatic_growth_v1.status, 'settled');
});

test('截图中的 6/60 极难成功必须先投成长骰，不能因 priority=10 必定成长', async () => {
  for (const [dice, expectedStatus, expectedValue, expectedSaves] of [
    [[60], 'failed', 60, 0],
    [[61, 10], 'grown', 70, 1],
  ]) {
    const f = fixture();
    f.state.value = 60;
    f.state.dice = [...dice];
    const criticalSuccess = f.run(
      "getCheckSuggestionOutcomeResultType({ id: 'extreme_success', name: '极难成功', priority: 10 }) === 'critSuccess'",
    );
    assert.equal(criticalSuccess, false);
    const text = f.stage('extreme', '感知 6/60 极难成功', { criticalSuccess });
    await f.send(2, text);
    assert.equal(f.state.value, expectedValue);
    assert.equal(f.state.saves, expectedSaves);
    const result = f.state.savedHistory.get('extreme').automaticGrowthResults[0];
    assert.equal(result.status, expectedStatus);
    assert.equal(result.guaranteed, false);
    assert.equal(result.roll, dice[0]);
    assert.deepEqual(f.state.dice, []);
  }
});

test('调整真正大成功分支的优先级后，仍必定成长并只投增加骰', async () => {
  const f = fixture();
  f.state.value = 60;
  f.state.dice = [10];
  const criticalSuccess = f.run(
    "getCheckSuggestionOutcomeResultType({ id: 'crit_success', name: '大成功', priority: 30 }) === 'critSuccess'",
  );
  assert.equal(criticalSuccess, true);
  await f.send(2, f.stage('critical-moved', '感知 大成功', { criticalSuccess }));
  assert.equal(f.state.value, 70);
  const result = f.state.savedHistory.get('critical-moved').automaticGrowthResults[0];
  assert.equal(result.guaranteed, true);
  assert.equal(result.roll, null);
  assert.equal(result.gainRoll, 10);
});

test('大成功直接掷1D10增长，仍须发送、封顶100且同层不重复', async () => {
  const f = fixture();
  f.state.value = 95;
  f.state.dice = [9];
  const text = f.stage('critical', '大成功', { criticalSuccess: true });
  assert.equal(f.state.value, 95);
  assert.deepEqual(f.state.dice, [9]);
  await f.send(2, text);
  f.stage('critical', '大成功', { criticalSuccess: true });
  await f.send(2, text);
  assert.equal(f.state.value, 100);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.dice.length, 0);
  const growth = f.state.savedHistory.get('critical').automaticGrowthResults[0];
  assert.equal(growth.status, 'grown');
  assert.equal(growth.guaranteed, true);
  assert.equal(growth.roll, null);
  assert.equal(growth.gainRoll, 9);
  assert.equal(growth.oldValue, 95);
  assert.equal(growth.newValue, 100);
});

test('普通成长失败、封顶和保存错误均补入对应检定历史', async () => {
  for (const expected of ['failed', 'capped', 'error']) {
    const f = fixture();
    if (expected === 'failed') f.state.dice = [50];
    if (expected === 'capped') {
      f.state.value = 100;
      f.state.dice = [];
    }
    if (expected === 'error') f.run("performSaveDataOnly = async () => { throw Error('保存错误'); }");
    await f.send(2, f.stage('history-case', '成功'));
    assert.equal(f.state.savedHistory.get('history-case').automaticGrowthResults[0].status, expected);
    assert.equal(f.state.history[0].automaticGrowthResults[0].status, expected);
  }
});

test('重复楼层事件和重新暂存相同结果仍不重复成长', async () => {
  const f = fixture();
  const text = f.stage();
  await Promise.all([f.send(2, text), f.send(2, text)]);
  f.stage();
  await f.send(2, text);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.value, 56);
});

test('开关关闭、NPC、失败、手动成长预设及AI楼层均不写库', async () => {
  for (const variation of ['disabled', 'npc', 'failed', 'manual', 'assistant']) {
    const f = fixture();
    if (variation === 'disabled') f.state.enabled = false;
    const text = f.stage('1', '检定结果', {
      ...(variation === 'npc' ? { initiatorName: '守卫' } : {}),
      ...(variation === 'failed' ? { success: false } : {}),
      ...(variation === 'manual' ? { growthPresetId: 'coc7_growth_check' } : {}),
    });
    await f.send(2, text, variation === 'assistant' ? 'assistant' : 'user');
    assert.equal(f.state.saves, 0, variation);
  }
});

test('连续两层排队后按最新值成长，不丢失上一次增量', async () => {
  const f = fixture();
  f.state.dice = [90, 6, 90, 8];
  const first = f.send(2, f.stage('1', '第一次成功'));
  const second = f.send(3, f.stage('2', '第二次成功'));
  await Promise.all([first, second]);
  assert.equal(f.state.value, 64);
  assert.equal(f.state.saves, 2);
});

test('新楼层复制上一层成长记录时，仍独立结算且重复事件不重掷', async () => {
  const f = fixture();
  f.state.dice = [50, 90, 8];
  await f.send(2, f.stage('first', '第一次成功'));
  assert.equal(f.state.saves, 0); // 第一次成长失败仍会留下记录。
  f.state.variables.set(4, structuredClone(f.state.variables.get(2)));
  const text = f.stage('second', '第二次成功');
  await f.send(4, text);
  f.stage('second', '第二次成功');
  await f.send(4, text);
  assert.equal(f.state.value, 58);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.dice.length, 0);
  assert.equal(f.state.variables.get(4).acu_automatic_growth_v1.messageId, 4);
});

test('旧版无归属的记录被后续楼层复制时，可结算新的成功检定', async () => {
  const f = fixture();
  const oldLedger = { status: 'settled', results: [{ attributeName: '力量', status: 'failed', roll: 50 }] };
  f.state.messages.set(2, { message_id: 2, message: block('旧成功'), role: 'user' });
  f.state.variables.set(2, { acu_automatic_growth_v1: structuredClone(oldLedger), other: 123 });
  f.state.variables.set(4, structuredClone(f.state.variables.get(2)));
  await f.send(4, f.stage('new', '新成功'));
  assert.equal(f.state.value, 56);
  assert.equal(f.state.saves, 1);
  assert.deepEqual(f.state.variables.get(2).acu_automatic_growth_v1, oldLedger);
  assert.equal(f.state.variables.get(4).other, 123);
});

test('旧版记录的原始楼层仍受保护，不补发历史成长', async () => {
  const f = fixture();
  f.state.variables.set(2, { acu_automatic_growth_v1: { status: 'settled', results: [] } });
  await f.send(2, f.stage('old', '旧成功'));
  assert.equal(f.state.saves, 0);
  assert.deepEqual(f.state.dice, [90, 6]);
});

test('已结算检定随楼层移动后仍不重复成长', async () => {
  const f = fixture();
  await f.send(2, f.stage('same', '力量成功'));
  f.state.variables.set(4, structuredClone(f.state.variables.get(2)));
  await f.send(4, f.stage('same', '力量成功'));
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.dice.length, 0);
});

test('另一聊天复制来的带归属记录不阻止新检定', async () => {
  const f = fixture();
  await f.send(2, f.stage('first', '力量成功'));
  f.state.context = 'chat-b';
  f.state.dice = [90, 2];
  await f.send(2, f.stage('next', '力量再次成功'));
  assert.equal(f.state.saves, 2);
  assert.equal(f.state.value, 58);
  assert.equal(f.state.variables.get(2).acu_automatic_growth_v1.contextId, 'chat-b');
});

test('发送文本无法匹配时留下诊断，不掷骰或写入', async () => {
  const f = fixture();
  f.stage();
  await f.send(2, block('被改写的结果'));
  assert.equal(f.state.saves, 0);
  assert.equal(f.state.dice.length, 2);
  assert.ok(f.state.logs.some(line => line.includes('发送匹配')));
});

test('排队时切换聊天或关闭功能会取消写入', async () => {
  for (const variation of ['chat', 'disabled', 'epoch']) {
    const f = fixture();
    const pending = f.send(2, f.stage());
    if (variation === 'chat') f.state.context = 'chat-b';
    if (variation === 'disabled') f.state.enabled = false;
    if (variation === 'epoch') f.run('automaticGrowthEpoch++');
    await pending;
    assert.equal(f.state.saves, 0);
  }
});

test('未保存编辑和数据库未就绪不被默认值覆盖，并记录失败', async () => {
  for (const variation of ['editing', 'unavailable']) {
    const f = fixture();
    const text = f.stage();
    if (variation === 'editing') f.run('hasUnsavedChanges = true');
    else f.state.value = null;
    await f.send(2, text);
    assert.equal(f.state.saves, 0);
    assert.equal(f.state.variables.get(2).acu_automatic_growth_v1.results[0].status, 'error');
    assert.equal(f.state.errors.length, 1);
  }
});

test('数据库保存失败不宣称成长成功，也不重掷同一楼层', async () => {
  const f = fixture();
  f.run("performSaveDataOnly = async () => { throw new Error('保存失败'); }");
  const text = f.stage();
  await f.send(2, text);
  f.stage();
  await f.send(2, text);
  assert.equal(f.state.value, 50);
  assert.equal(f.state.errors.length, 1);
  assert.equal(f.state.variables.get(2).acu_automatic_growth_v1.results[0].status, 'error');
});
