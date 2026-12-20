const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const source = ts.createSourceFile(
  'index.ts',
  fs.readFileSync(path.join(__dirname, '../src/脚本/骰子系统/index.ts'), 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);
const declarations = [];
function collect(node) {
  if (
    ts.isVariableDeclaration(node) &&
    ['DICE_ROOT_CLASS', 'detectVisualizerConflict'].includes(node.name.getText(source))
  ) {
    declarations.push(`const ${node.getText(source)};`);
  }
  ts.forEachChild(node, collect);
}
collect(source);
assert.equal(declarations.length, 2);
const code = ts.transpileModule(declarations.join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

function detect(wrappers, { inline = '', legacyConfig = null } = {}) {
  let scriptReads = 0;
  let configReads = 0;
  const collection = elements => ({
    length: elements.length,
    toArray: () => elements,
    hasClass: name => elements.some(element => element.classes?.includes(name)),
    attr: name => (name === 'class' ? (elements[0]?.classes || []).join(' ') : ''),
    find: selector => ({
      length: elements.filter(element => {
        if (selector === '.acu-nav-container') return element.nav;
        if (selector === '.acu-data-display') return element.data;
        if (selector === '[id*="dice"], [class*="dice"]') return element.dice;
        return false;
      }).length,
    }),
  });
  const $ = target => collection(target === '.acu-wrapper' ? wrappers : typeof target === 'object' ? [target] : []);
  const context = vm.createContext({
    getCore: () => ({ $ }),
    console: { warn() {} },
    document: {
      querySelectorAll: () => {
        scriptReads++;
        return [{ textContent: inline }];
      },
    },
    localStorage: {
      getItem: key => {
        configReads++;
        return key === 'acu_ui_config_v18' ? legacyConfig : null;
      },
      removeItem: () => {
        throw new Error('冲突检测不得删除用户配置');
      },
    },
  });
  vm.runInContext(code, context);
  const result = vm.runInContext('detectVisualizerConflict()', context);
  return { result, scriptReads, configReads };
}

test('完整代码内嵌含检测字符串时，不把自身判为可视化前端', () => {
  const state = detect([], {
    inline: "content.includes('acu_visualizer_ui_v20_pagination') && content.includes('acu_ui_config_v18')",
  });
  assert.equal(state.result, false);
  assert.equal(state.scriptReads, 0);
});

test('仅有旧版配置残留不判冲突，也不读取或删除配置', () => {
  const state = detect([], { legacyConfig: '{"theme":"dark"}' });
  assert.equal(state.result, false);
  assert.equal(state.configReads, 0);
});

test('骰子系统自身的界面即使尚未显示骰子按钮也不判冲突', () => {
  assert.equal(
    detect([{ classes: ['acu-wrapper', 'acu-dice-ui-root'], nav: true, data: true, dice: false }]).result,
    false,
  );
});

test('带骰子特征的旧版骰子界面不误判为可视化前端', () => {
  assert.equal(detect([{ nav: true, data: true, dice: true }]).result, false);
});

test('实际存在可视化前端时仍然阻止初始化', () => {
  assert.equal(detect([{ nav: true, data: true, dice: false }]).result, true);
});

test('不同容器分别含导航和内容时，不能拼成一个冲突界面', () => {
  assert.equal(detect([{ nav: true }, { data: true }]).result, false);
});

test('骰子界面和真实可视化前端同时存在时仍能识别后者', () => {
  assert.equal(
    detect([
      { classes: ['acu-dice-ui-root'], nav: true, data: true, dice: true },
      { nav: true, data: true, dice: false },
    ]).result,
    true,
  );
});
