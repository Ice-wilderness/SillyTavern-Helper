const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { getAdvancedOutcomeResultType } = require('../src/脚本/骰子系统/dice-outcome.ts');

const filename = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
const declarations = new Map();
const presets = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node)) {
    declarations.set(node.name.getText(source), node.getText(source));
    if (node.name.getText(source) === 'BUILTIN_ADVANCED_PRESETS') {
      for (const preset of node.initializer.elements) {
        const properties = new Map(
          preset.properties.filter(ts.isPropertyAssignment).map(p => [p.name.getText(source), p.initializer]),
        );
        presets.set(properties.get('id').text, properties.get('outcomes').getText(source));
      }
    }
  }
  ts.forEachChild(node, visit);
}
visit(source);

const sandbox = vm.createContext({
  console,
  getAdvancedOutcomeResultType,
  evaluateCondition: (expression, context) => ({ success: true, value: vm.runInNewContext(expression, context) }),
});
vm.runInContext(
  ts.transpileModule(`const ${declarations.get('evaluateOutcomes')}; globalThis.evaluate=evaluateOutcomes;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText,
  sandbox,
);
const coc = vm.runInContext(`(${presets.get('coc7_check')})`, sandbox);

test('使用实际 CoC7 分支和判定函数，6/60、困难成功及大失败均不判为大成功', () => {
  for (const [roll, id, type] of [
    [1, 'crit_success', 'critSuccess'],
    [6, 'extreme_success', 'extremeSuccess'],
    [12, 'extreme_success', 'extremeSuccess'],
    [13, 'hard_success', 'extremeSuccess'],
    [30, 'hard_success', 'extremeSuccess'],
    [31, 'success', 'success'],
    [60, 'success', 'success'],
    [61, 'failure', 'failure'],
    [100, 'crit_failure', 'critFailure'],
  ]) {
    const outcome = sandbox.evaluate(coc, { $roll: { total: roll }, $attr: 60 });
    assert.equal(outcome.id, id);
    assert.equal(getAdvancedOutcomeResultType(outcome), type);
  }
});

test('1–5 大成功的自定义 CoC7 仍按命中的分支判断，6 恢复为极难成功', () => {
  const outcomes = coc.map(outcome =>
    outcome.id === 'crit_success' ? { ...outcome, condition: '$roll.total <= 5' } : outcome,
  );
  for (const roll of [1, 5, 6]) {
    const outcome = sandbox.evaluate(outcomes, { $roll: { total: roll }, $attr: 60 });
    assert.equal(getAdvancedOutcomeResultType(outcome), roll <= 5 ? 'critSuccess' : 'extremeSuccess');
  }
});

test('优先级只影响匹配顺序；提高极难成功或大失败优先级不能成为必定成长', () => {
  for (const priority of [-1, 1, 5, 10, 30, 99]) {
    assert.equal(getAdvancedOutcomeResultType({ id: 'extreme_success', name: '极难成功', priority }), 'extremeSuccess');
    assert.equal(getAdvancedOutcomeResultType({ id: 'crit_failure', name: '大失败', priority }), 'critFailure');
    assert.equal(getAdvancedOutcomeResultType({ id: 'crit_success', name: '大成功', priority }), 'critSuccess');
  }
});

test('其他规则的普通成功和完全成功不冒充大成功，自定义明确名称仍可识别', () => {
  for (const [id, outcomeId, expected] of [
    ['fate', 'success', 'success'],
    ['fate', 'succeed_with_style', 'critSuccess'],
    ['dnd5e_check', 'crit_failure', 'critFailure'],
    ['pbta_move', 'strong_hit', 'success'],
  ]) {
    assert.ok(presets.has(id), `找不到内置预设 ${id}`);
    const outcomes = vm.runInContext(`(${presets.get(id)})`, sandbox);
    const outcome = outcomes.find(o => o.id === outcomeId);
    assert.ok(outcome);
    assert.equal(getAdvancedOutcomeResultType(outcome), expected);
  }
  assert.equal(getAdvancedOutcomeResultType({ id: 'custom', name: '大成功！', priority: 30 }), 'critSuccess');
  assert.notEqual(getAdvancedOutcomeResultType({ id: 'custom', name: '完全成功', priority: 1 }), 'critSuccess');
  assert.notEqual(getAdvancedOutcomeResultType({ id: 'custom', name: '不是大成功', priority: 1 }), 'critSuccess');
});

test('检定建议与对抗等级的真实生产函数采用同一语义分类', () => {
  vm.runInContext(
    ts.transpileModule(
      `const ${declarations.get('getCheckSuggestionOutcomeResultType')}; const ${declarations.get('getOutcomeLevel')}; globalThis.classify=getCheckSuggestionOutcomeResultType; globalThis.level=getOutcomeLevel;`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    sandbox,
  );
  const extreme = coc.find(o => o.id === 'extreme_success');
  const critical = coc.find(o => o.id === 'crit_success');
  const failure = coc.find(o => o.id === 'crit_failure');
  assert.equal(sandbox.classify(extreme), 'extremeSuccess');
  assert.equal(sandbox.level(extreme), 2);
  assert.equal(sandbox.level(critical), 3);
  assert.equal(sandbox.level(failure), -1);
});
