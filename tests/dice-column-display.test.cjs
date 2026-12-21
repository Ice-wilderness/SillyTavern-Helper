const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { resolveColumnDisplayName, stripColumnHeaderBrackets } = require('../src/脚本/骰子系统/column-display.ts');

test('默认不移除列名括号，带括号的区分列可完整显示', () => {
  const rules = {
    stripBracketContent: false,
    aliases: {
      一句话介绍: '介绍',
      外貌特征: '外貌',
    },
  };
  const headers = ['姓名', '伤痕状态', '对主角的了解(已知)', '对主角的了解(未知)', '进度（%）', '外貌特征'];

  assert.equal(resolveColumnDisplayName('对主角的了解(已知)', rules, headers), '对主角的了解(已知)');
  assert.equal(resolveColumnDisplayName('对主角的了解(未知)', rules, headers), '对主角的了解(未知)');
  assert.equal(resolveColumnDisplayName('进度（%）', rules, headers), '进度（%）');
  assert.equal(resolveColumnDisplayName('外貌特征', rules, headers), '外貌');
});

test('显式配置原始列名别名时优先命中精确别名', () => {
  const rules = {
    stripBracketContent: true,
    aliases: {
      '对主角的了解(已知)': '已知情报',
      '对主角的了解': '了解',
    },
  };
  assert.equal(
    resolveColumnDisplayName('对主角的了解(已知)', rules, ['对主角的了解(已知)', '对主角的了解(未知)']),
    '已知情报',
  );
});

test('开启 stripBracketContent 时，同表去括号后重名的列自动保留原列名', () => {
  const rules = {
    stripBracketContent: true,
    aliases: {
      一句话介绍: '介绍',
    },
  };
  const headers = [
    '姓名',
    '对主角的了解(已知)',
    '对主角的了解(未知)',
    '关系（表面）',
    '关系（真实）',
    '一句话介绍（给AI看）',
    '(纯括号列)',
  ];

  assert.equal(resolveColumnDisplayName('对主角的了解(已知)', rules, headers), '对主角的了解(已知)');
  assert.equal(resolveColumnDisplayName('对主角的了解(未知)', rules, headers), '对主角的了解(未知)');
  assert.equal(resolveColumnDisplayName('关系（表面）', rules, headers), '关系（表面）');
  assert.equal(resolveColumnDisplayName('关系（真实）', rules, headers), '关系（真实）');
  // 非冲突的说明性括号列仍可正常剥离并命中别名
  assert.equal(resolveColumnDisplayName('一句话介绍（给AI看）', rules, headers), '介绍');
  // 去括号后为空的列自动回退保留原列名
  assert.equal(resolveColumnDisplayName('(纯括号列)', rules, headers), '(纯括号列)');
  assert.equal(stripColumnHeaderBrackets('进度（%）'), '进度');
});

test('骰子系统默认渲染预设已关闭 stripBracketContent 并在所有卡片渲染处透传同表表头', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/脚本/骰子系统/index.ts'), 'utf8');
  assert.match(source, /columnDisplay:\s*\{\s*stripBracketContent:\s*false,/);
  const siblingPassMatches = source.match(/siblingHeaders:\s*(?:headers|fav\.header)/g) || [];
  assert.equal(siblingPassMatches.length, 3, '收藏夹、主表格与预览卡片三处均应传入 siblingHeaders');
});
