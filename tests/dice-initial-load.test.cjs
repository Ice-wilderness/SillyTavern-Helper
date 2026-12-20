const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// 从生产入口提取真实函数，隔离酒馆 UI 与发送消息等副作用。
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

function fixture() {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  const state = { data: {}, chatId: 'chat-a', renders: 0, saves: [], errors: [] };
  const context = vm.createContext({
    console: { info() {}, warn() {}, error() {} },
    window: { toastr: {} },
    errorTableTemplateIssue: message => state.errors.push(message),
    withTableTemplateCheckHint: message => message,
    getStandardAttrs: () => ['力量', '魅力'],
    AttributePresetManager: { getActivePreset: () => ({ specialAttributes: [] }) },
    saveRowInstantly: async (sheetKey, rowIndex, row) => {
      state.saves.push({ sheetKey, rowIndex, row: [...row] });
      state.data[sheetKey].content[rowIndex + 1] = [...row];
    },
    Date: { now: () => now },
    setTimeout: (callback, delay) => {
      const id = ++nextId;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    getTableData: () => structuredClone(state.data),
    getCurrentContextFingerprint: () => state.chatId,
    renderInterface: () => state.renders++,
    isSaving: false,
    isEditingOrder: false,
    isUserCharacterName: name => name === '<user>',
    characterNamesMatch: (left, right) => left === right,
    resolveQuickSelectTarget: () => 'attribute',
    rollComplexDiceExpression: () => ({ total: 25 }),
    evaluateCheckSuggestionOutcome: () => ({ outcome: { condition: '$attr' } }),
    getAdvancedPresetDisplayOutcome: result => result.outcome,
    evaluateCondition: (_expression, values) => ({ success: true, value: values.$attr }),
    evaluateFormula: (expression, values) => (expression === '$attr' ? values.$attr : Number(expression)),
    parseCheckSuggestionModifierValue: Number,
  });
  const names = [
    'cachedRawData',
    'hasUnsavedChanges',
    'chatDataSyncTimer',
    'createSheetDataFingerprint',
    'isSameSheetData',
    'stopChatDataSync',
    'startChatDataSync',
    'getAttributeTableData',
    'CHARACTER_NAME_COLUMN_KEYS',
    'ATTRIBUTE_TABLE_NAME_COLUMN_KEYS',
    'findNameColumnIndex',
    'findExplicitAttributeTableNameColumnIndex',
    'isPlayerTableName',
    'isNpcTableName',
    'isNpcLikeTableName',
    'findAttributeColumnIndices',
    'findPrimaryAttributeColumns',
    'pickFallbackAttributeColumn',
    'findCharacterAttributeRow',
    'getMissingAttributeColumnMessage',
    'parseAttributeString',
    'getFullAttributesForCharacter',
    'normalizeAttributeName',
    'resolveAttributeAliasName',
    'getAttributeEntryForCharacter',
    'getAttributeValue',
    'clearPresetAttributesForCharacter',
    'writeAttributesToCharacter',
    'updateSingleAttribute',
    'resolveCheckSuggestionDefaultValue',
    'resolveCheckSuggestionNumberParam',
    'getCheckSuggestionMappedTarget',
    'replaceCheckSuggestionConditionVars',
    'buildCheckSuggestionPresetSide',
  ];
  const code = names
    .map(name => {
      assert.ok(declarations.has(name), `生产代码中缺少 ${name}`);
      return `let ${declarations.get(name)};`;
    })
    .join('\n');
  vm.runInContext(
    ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
    context,
  );
  return {
    state,
    timers,
    run: code => vm.runInContext(code, context),
    advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
      }
      now = end;
    },
  };
}

const table = (value, name = '主角信息', character = '玩家') => ({
  sheet_actor: {
    name,
    content: [
      ['姓名', '基础属性'],
      [character, `力量:${value}`],
    ],
  },
});
const check = (characterName = '<user>', params = {}) => `buildCheckSuggestionPresetSide(
  { attribute: { defaultValue: 50 }, dc: { defaultValue: '$attr' } },
  { characterName: ${JSON.stringify(characterName)}, attributeName: '力量', params: ${JSON.stringify(params)} }
)`;

test('首次空缓存后数据库静默恢复，点击检定直接使用真实属性而不是 50', () => {
  const f = fixture();
  f.run('cachedRawData = getTableData()');
  f.state.data = table(83);
  const result = f.run(check());
  assert.equal(result.attrValue, 83);
  assert.equal(result.dc, 83);
});

test('NPC、零值和显式检定参数保持正确', () => {
  const f = fixture();
  f.run('cachedRawData = {}');
  f.state.data = table(0, '重要角色表', '守卫');
  assert.equal(f.run(check('守卫')).attrValue, 0);
  assert.equal(f.run(check('守卫', { attr: 72 })).attrValue, 72);
  assert.equal(f.run(check('守卫', { attr: '力量' })).attrValue, 0);
});

test('没有更新回调时，延迟和分阶段加载均自动刷新，重复数据不重绘', () => {
  const f = fixture();
  f.run('cachedRawData = {}; startChatDataSync()');
  f.advance(1500);
  assert.equal(f.state.renders, 0);
  f.state.data = table(50);
  f.advance(500);
  f.state.data = table(83);
  f.advance(1500);
  assert.equal(f.state.renders, 2);
  assert.equal(f.run("getAttributeValue('<user>', '力量')"), 83);
});

test('加载检查和检定保留未保存编辑，事务指定数据优先', () => {
  const f = fixture();
  f.state.data = table(37);
  f.run('cachedRawData = getTableData(); hasUnsavedChanges = true; startChatDataSync()');
  f.state.data = table(83);
  f.advance(1000);
  assert.equal(f.state.renders, 0);
  assert.equal(f.run(check()).attrValue, 37);
  assert.equal(f.run(`getFullAttributesForCharacter('<user>', ${JSON.stringify(table(19))})[0].value`), 19);
  f.run('hasUnsavedChanges = false');
  f.advance(500);
  assert.equal(f.run(check()).attrValue, 83);
});

test('快速切换聊天取消旧检查任务，新聊天使用自己的属性', () => {
  const f = fixture();
  f.run('startChatDataSync()');
  f.state.chatId = 'chat-b';
  f.state.data = table(29);
  f.advance(500);
  assert.equal(f.state.renders, 0);
  assert.equal(f.timers.size, 0);
  f.run('cachedRawData = null; startChatDataSync(); startChatDataSync()');
  assert.equal(f.timers.size, 1);
  f.advance(500);
  assert.equal(f.run(check()).attrValue, 29);
});

test('保存和调整顺序期间不覆盖缓存', () => {
  const f = fixture();
  f.run('cachedRawData = {}; isSaving = true; startChatDataSync()');
  f.state.data = table(83);
  f.advance(500);
  f.run('isSaving = false; isEditingOrder = true');
  f.advance(500);
  assert.equal(f.state.renders, 0);
  f.run('isEditingOrder = false');
  f.advance(500);
  assert.equal(f.state.renders, 1);
});

test('检查窗口有界，窗口结束后检定仍获取最新值，卸载可取消任务', () => {
  const f = fixture();
  f.run('startChatDataSync()');
  f.advance(60_000);
  assert.equal(f.timers.size, 0);
  f.state.data = table(91);
  assert.equal(f.run(check()).attrValue, 91);
  f.run('startChatDataSync(); stopChatDataSync()');
  assert.equal(f.timers.size, 0);
});

const screenshotData = () => ({
  sheet_actor: {
    name: '主角信息',
    content: [
      ['row_id', '姓名', '基础属性', '特有属性'],
      [1, '艾斯', '力量:52; 敏捷:55; 体质:50; 智力:60; 感知:65; 魅力:75;', '催眠魔术:45; 危险直觉:55'],
    ],
  },
});

test('写属性不使用缺列的旧缓存，保留实际数据库的其他属性', async () => {
  const f = fixture();
  f.run("cachedRawData = { sheet_actor: { name: '主角信息', content: [['姓名'], ['艾斯']] } }");
  f.state.data = screenshotData();
  const result = await f.run("writeAttributesToCharacter('<user>', { 力量:60, 魅力:76 })");
  assert.equal(result.success, true);
  assert.equal(f.state.errors.length, 0);
  assert.match(f.state.data.sheet_actor.content[1][2], /魅力:76/);
  assert.match(f.state.data.sheet_actor.content[1][2], /敏捷:55/);
  assert.equal(f.state.data.sheet_actor.content[1][3], '催眠魔术:45; 危险直觉:55');
});

test('单属性更新和清空也读取最新属性列，而非旧缓存', async () => {
  for (const operation of ['update', 'clear']) {
    const f = fixture();
    f.run("cachedRawData = { sheet_actor: { name: '主角信息', content: [['姓名'], ['艾斯']] } }");
    f.state.data = screenshotData();
    const result = await f.run(
      operation === 'update'
        ? "updateSingleAttribute('<user>', '魅力', 'add', 1)"
        : "clearPresetAttributesForCharacter('<user>')",
    );
    assert.equal(result.success, true, operation);
    assert.equal(f.state.saves.length, 1);
  }
});

test('先出现的无属性主角表不能遮挡后面的主角属性表', () => {
  const f = fixture();
  f.state.data = {
    sheet_overview: {
      name: '主角状态',
      content: [
        ['姓名', '所在地点'],
        ['艾斯', '教室'],
      ],
    },
    ...screenshotData(),
  };
  assert.equal(f.run("getAttributeValue('<user>', '魅力')"), 75);
  assert.equal(f.run("findCharacterAttributeRow('<user>', getTableData()).sheetKey"), 'sheet_actor');
});

test('确实缺列时不写入，并给出实际匹配表和表头', async () => {
  const f = fixture();
  f.state.data = {
    sheet_actor: {
      name: '主角信息',
      content: [
        ['姓名', '所在地点'],
        ['艾斯', '教室'],
      ],
    },
  };
  const result = await f.run("writeAttributesToCharacter('<user>', { 力量:60 })");
  assert.equal(result.success, false);
  assert.equal(f.state.saves.length, 0);
  assert.match(f.state.errors[0], /主角信息/);
  assert.match(f.state.errors[0], /实际表头：姓名、所在地点/);
});
