const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

// 运行生产代码的行匹配、高亮、计数与快照接受函数，不操作酒馆。
const sourcePath = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
const source = ts.createSourceFile(sourcePath, fs.readFileSync(sourcePath, 'utf8'), ts.ScriptTarget.Latest, true);
const names = new Set([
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
  'getDiffDataRow',
  'setDiffDataRow',
  'setDiffDataCell',
  'DIFF_ID_HEADER_KEYWORDS',
  'getDiffPreferredColumns',
  'getDiffRowIdentityKeys',
  'createDiffRowMatcher',
  'takeDiffRowMatch',
  'findDiffSnapshotRow',
  'acceptDiffSnapshotRow',
  'generateDiffMap',
  'countRuntimeDataChanges',
]);
const parts = [];
function collect(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && names.has(node.name.text))
    parts.push(`const ${node.getText(source)};`);
  ts.forEachChild(node, collect);
}
collect(source);
assert.equal(parts.length, names.size);
const code = ts.transpileModule(parts.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const sheet = (rows, name = '总结表', uid = 'summary', headers = ['row_id', '编码索引', '摘要']) => ({
  name,
  uid,
  content: [headers, ...rows],
});
const baseRows = [
  [1, 'AM0001', '第一段'],
  [2, 'AM0002', '第二段'],
];
function fixture(before, after) {
  const context = vm.createContext({ before: structuredClone(before), after: structuredClone(after) });
  context.loadSnapshot = () => context.before;
  vm.runInContext(code, context);
  return {
    context,
    run: expression => vm.runInContext(expression, context),
    diff: () => JSON.parse(JSON.stringify(vm.runInContext('[...generateDiffMap(after)]', context))),
    count: () => vm.runInContext('countRuntimeDataChanges(before, after)', context),
  };
}

test('历史记录只排序并重新编号，不产生修改', () => {
  const f = fixture(
    { sheet_1: sheet(baseRows) },
    {
      sheet_1: sheet([
        [1, 'AM0002', '第二段'],
        [2, 'AM0001', '第一段'],
      ]),
    },
  );
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 0);
});

test('开头插入只标新行，不标后面的历史记录', () => {
  const f = fixture(
    { sheet_1: sheet(baseRows) },
    {
      sheet_1: sheet([
        [1, 'AM0003', '新段'],
        [2, 'AM0001', '第一段'],
        [3, 'AM0002', '第二段'],
      ]),
    },
  );
  assert.deepEqual(f.diff(), ['总结表-row-0']);
  assert.equal(f.count(), 1);
});

test('删除第一条后重新编号，只报告删除一行', () => {
  const f = fixture({ sheet_1: sheet(baseRows) }, { sheet_1: sheet([[1, 'AM0002', '第二段']]) });
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 1);
});

test('重排且一条内容真实修改，只高亮对应单元格', () => {
  const f = fixture(
    { sheet_1: sheet(baseRows) },
    {
      sheet_1: sheet([
        [1, 'AM0002', '第二段修改'],
        [2, 'AM0001', '第一段'],
      ]),
    },
  );
  assert.deepEqual(f.diff(), ['总结表-0-2']);
  assert.equal(f.count(), 1);
  assert.equal(f.run('findDiffSnapshotRow(before.sheet_1, after.sheet_1, 0).index'), 1);
});

test('相同地点/名字不能抢占不同编码的历史记录', () => {
  const headers = ['row_id', '地点', '编码索引', '摘要'];
  const before = sheet([[1, '学校', 'A', '旧记录']], '总结表', 'summary', headers);
  const after = sheet(
    [
      [1, '学校', 'B', '新记录'],
      [2, '学校', 'A', '旧记录修改'],
    ],
    '总结表',
    'summary',
    headers,
  );
  const f = fixture({ sheet_1: before }, { sheet_1: after });
  assert.deepEqual(f.diff(), ['总结表-row-0', '总结表-1-3']);
  assert.equal(f.count(), 2);
});

test('没有编码的重复名称先匹配未改内容，不受行顺序影响', () => {
  const headers = ['row_id', '姓名', '描述'];
  const f = fixture(
    {
      sheet_1: sheet(
        [
          [1, '路人', '甲'],
          [2, '路人', '乙'],
        ],
        '人物表',
        'people',
        headers,
      ),
    },
    {
      sheet_1: sheet(
        [
          [1, '路人', '乙'],
          [2, '路人', '甲'],
        ],
        '人物表',
        'people',
        headers,
      ),
    },
  );
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 0);
});

test('换行编码、数字与字符串、空值表示差异不制造高亮', () => {
  const f = fixture(
    {
      sheet_1: sheet([
        [1, 'A', '第一行\r\n第二行'],
        [2, 'B', 50],
        [3, 'C', null],
      ]),
    },
    {
      sheet_1: sheet([
        [1, 'A', '第一行\n第二行'],
        [2, 'B', '50'],
        [3, 'C', ''],
      ]),
    },
  );
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 0);
});

test('同名记录中仅一条修改时，先排除未改记录再匹配剩余行', () => {
  const headers = ['row_id', '姓名', '描述'];
  const f = fixture(
    {
      sheet_1: sheet(
        [
          [1, '路人', '甲'],
          [2, '路人', '乙'],
        ],
        '人物表',
        'people',
        headers,
      ),
    },
    {
      sheet_1: sheet(
        [
          [1, '路人', '乙修改'],
          [2, '路人', '甲'],
        ],
        '人物表',
        'people',
        headers,
      ),
    },
  );
  assert.deepEqual(f.diff(), ['人物表-0-2']);
  assert.equal(f.count(), 1);
});

test('真实数值、正文缩进、尾部单元格清空仍报告变化', () => {
  const f = fixture(
    {
      sheet_1: sheet([
        [1, 'A', 50],
        [2, 'B', '正文'],
        [3, 'C', '旧内容'],
      ]),
    },
    {
      sheet_1: sheet([
        [1, 'A', 51],
        [2, 'B', '  正文'],
        [3, 'C'],
      ]),
    },
  );
  assert.deepEqual(f.diff(), ['总结表-0-2', '总结表-1-2', '总结表-2-2']);
  assert.equal(f.count(), 3);
});

test('sheet键重新分配时按UID匹配，不比较其他表', () => {
  const a = sheet(baseRows);
  const b = sheet([[1, 'B', '大纲']], '大纲表', 'outline');
  const f = fixture({ sheet_1: a, sheet_2: b }, { sheet_1: b, sheet_2: a });
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 0);
});

test('表名可作为UID缺失/重建时的匹配依据', () => {
  const f = fixture({ sheet_old: sheet(baseRows, '总结表', 'old') }, { sheet_new: sheet(baseRows, '总结表', 'new') });
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 0);
});

test('同一个sheet键复用为不同表不能误匹配', () => {
  const f = fixture({ sheet_1: sheet(baseRows) }, { sheet_1: sheet([[1, 'X', '新内容']], '任务表', 'tasks') });
  assert.equal(f.run("findDiffSnapshotEntry(before, 'sheet_1', after.sheet_1)"), null);
  assert.deepEqual(f.diff(), ['任务表-row-0']);
  assert.equal(f.count(), 2);
});

test('接受新增行追加基线，不覆盖已有历史记录', () => {
  const f = fixture(
    { sheet_1: sheet(baseRows) },
    {
      sheet_1: sheet([
        [1, 'AM0003', '新段'],
        [2, 'AM0001', '第一段'],
        [3, 'AM0002', '第二段'],
      ]),
    },
  );
  assert.equal(f.run('acceptDiffSnapshotRow(before.sheet_1, after.sheet_1, 0, after.sheet_1.content[1])'), true);
  assert.deepEqual(f.diff(), []);
  assert.equal(f.count(), 0);
  assert.equal(f.context.before.sheet_1.content[1][1], 'AM0001');
  assert.equal(f.context.before.sheet_1.content[2][1], 'AM0002');
});

test('接受重排后的单元格只更新对应旧行，保留其他未审核差异', () => {
  const f = fixture(
    { sheet_1: sheet(baseRows) },
    {
      sheet_1: sheet([
        [1, 'AM0002', '第二段修改'],
        [2, 'AM0001', '第一段修改'],
      ]),
    },
  );
  assert.equal(f.run('acceptDiffSnapshotRow(before.sheet_1, after.sheet_1, 0, after.sheet_1.content[1], 2)'), true);
  assert.equal(f.context.before.sheet_1.content[1][2], '第一段');
  assert.equal(f.context.before.sheet_1.content[2][2], '第二段修改');
  assert.deepEqual(f.diff(), ['总结表-1-2']);
  assert.equal(f.count(), 1);
});

test('整行接受和撤销都使用匹配的快照行', () => {
  const f = fixture(
    { sheet_1: sheet(baseRows) },
    {
      sheet_1: sheet([
        [1, 'AM0002', '第二段修改'],
        [2, 'AM0001', '第一段'],
      ]),
    },
  );
  assert.equal(f.run('findDiffSnapshotRow(before.sheet_1, after.sheet_1, 0).row[2]'), '第二段');
  f.run('acceptDiffSnapshotRow(before.sheet_1, after.sheet_1, 0, after.sheet_1.content[1])');
  assert.deepEqual(f.diff(), []);
});

test('多组插入、删除和重排组合不误标保留的记录', () => {
  const original = Array.from({ length: 25 }, (_, i) => [i + 1, `AM${i}`, `记录${i}`]);
  for (let shift = 0; shift < 25; shift++) {
    const retained = original.filter((_row, i) => i % 5 !== 0);
    const reordered = [
      ...retained.slice(shift % retained.length),
      ...retained.slice(0, shift % retained.length),
    ].reverse();
    reordered.splice(shift % reordered.length, 0, [0, 'NEW', '新增记录']);
    const current = reordered.map((row, i) => [i + 1, ...row.slice(1)]);
    const f = fixture({ sheet_1: sheet(original) }, { sheet_1: sheet(current) });
    assert.equal(f.diff().length, 1);
    assert.equal(f.count(), 6);
  }
});
