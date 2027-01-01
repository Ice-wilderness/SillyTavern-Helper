const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const {
  createBuiltinTableTemplateRequirementPreset,
  inspectTableTemplateWithPreset,
  buildTableTemplateAppendRepairPlan,
} = require('../src/脚本/骰子系统/table-template-requirements.ts');

const V43_PATH = path.join(__dirname, '../src/脚本/骰子系统/骰子表格SQL_v4.3.json');
const V43_RAW = fs.readFileSync(V43_PATH, 'utf8');
const V43_TEMPLATE = JSON.parse(V43_RAW);
const BUILTIN_PRESET = createBuiltinTableTemplateRequirementPreset(V43_RAW);

test('骰子表格SQL_v4.3.json 具备 preserve_text 配置且满足新版模板结构校验（uid===key、首列 row_id）', () => {
  assert.equal(V43_TEMPLATE.mate?.sqliteTextHydrationMode, 'preserve_text');
  const sheetKeys = Object.keys(V43_TEMPLATE).filter(k => k.startsWith('sheet_'));
  assert.ok(sheetKeys.length > 0);
  for (const key of sheetKeys) {
    const sheet = V43_TEMPLATE[key];
    assert.equal(sheet.uid, key, `sheet ${key} 的 uid 必须等于 key`);
    assert.equal(sheet.content?.[0]?.[0], 'row_id', `sheet ${key} 的首列必须是 row_id`);
  }
  const inspection = inspectTableTemplateWithPreset(V43_TEMPLATE, BUILTIN_PRESET);
  assert.equal(inspection.issues.length, 0);
});

test('追加缺失表时同步写入 uid === sheetKey 并补齐首列 row_id（兼容内置预设与 key 冲突重分配）', () => {
  // 模拟一个缺少装备表、且 sheet_equipment 槽位被非法占位污染的模板
  const brokenTemplate = JSON.parse(JSON.stringify(V43_TEMPLATE));
  delete brokenTemplate.sheet_equipment;
  brokenTemplate.sheet_equipment = null; // 迫使 uniqueSheetKey 分配 sheet_equipment_2

  const plan = buildTableTemplateAppendRepairPlan(brokenTemplate, BUILTIN_PRESET);
  assert.equal(plan.changed, true);
  assert.ok(plan.repairedTemplate);

  const addedSheet = plan.repairedTemplate.sheet_equipment_2;
  assert.ok(addedSheet, '冲突时应分配 sheet_equipment_2');
  assert.equal(addedSheet.uid, 'sheet_equipment_2', '新增表 uid 必须与最终分配的 key 一致');
  assert.equal(addedSheet.content[0][0], 'row_id', '新增表首列必须为 row_id');
  assert.equal(addedSheet.content.length, 1, '新增表仅包含表头行');
});

test('自定义检验预设省略 row_id 或把 row_id 放错位置时，追加修复会规范化为首列 row_id 且不重复', () => {
  const customPreset = {
    id: 'custom_test',
    name: '自定义测试预设',
    template: {
      sheet_custom_bag: {
        uid: 'sheet_wrong_uid',
        name: '自定义背包',
        orderNo: 1,
        content: [
          ['物品名称', '行号', '数量'],
          ['示例药水', '1', '3'],
        ],
        sourceData: { note: '测试说明' },
      },
    },
  };

  const plan = buildTableTemplateAppendRepairPlan({ mate: { type: 'chatSheets', version: 2 } }, customPreset);
  assert.equal(plan.changed, true);
  const added = plan.repairedTemplate.sheet_custom_bag;
  assert.equal(added.uid, 'sheet_custom_bag');
  assert.deepEqual(added.content, [['row_id', '物品名称', '数量']]);
});

test('兼容新版数据库 sourceData.tableAliases 与 sourceData.columnAliases，避免切模板后误报缺失或重复追表', () => {
  const reconciledTemplate = {
    mate: { type: 'chatSheets', version: 2, sqliteTextHydrationMode: 'preserve_text' },
    sheet_hero_rebound: {
      uid: 'sheet_hero_rebound',
      name: '冒险者档案',
      orderNo: 0,
      content: [['row_id', '角色称呼', '驻地', '能力值', '专长属性']],
      sourceData: {
        note: '【表格模板校验关注列】冒险者档案: 列1=姓名；列2=所在地点；列3=基础属性；列4=特有属性',
        tableAliases: ['sheet_protagonist', '主角信息'],
        columnAliases: {
          name: ['姓名'],
          location_name: ['所在地点'],
          base_attributes: ['基础属性'],
          special_attributes: ['特有属性'],
        },
        ddl: [
          'CREATE TABLE hero_rebound ( -- 冒险者档案',
          '  row_id INTEGER PRIMARY KEY, -- 行号',
          '  name TEXT, -- 角色称呼',
          '  location_name TEXT, -- 驻地',
          '  base_attributes TEXT, -- 能力值',
          '  special_attributes TEXT -- 专长属性',
          ');',
        ].join('\n'),
      },
    },
  };

  const singleSheetPreset = {
    id: 'alias_test',
    name: '别名测试预设',
    template: {
      sheet_protagonist: {
        name: '主角信息',
        orderNo: 0,
        content: [['姓名', '所在地点', '基础属性', '特有属性']],
        sourceData: {
          note: '主角信息说明',
        },
      },
    },
  };

  const inspection = inspectTableTemplateWithPreset(reconciledTemplate, singleSheetPreset);
  const missingSheetOrHeader = inspection.issues.filter(
    issue => issue.title.includes('缺少') && (issue.title.includes('表') || issue.title.includes('必要列')),
  );
  assert.deepEqual(missingSheetOrHeader, []);

  const plan = buildTableTemplateAppendRepairPlan(reconciledTemplate, singleSheetPreset);
  assert.equal(plan.repairedTemplate.sheet_protagonist, undefined, '通过 tableAliases 命中后不应重复追加表');
  assert.deepEqual(
    plan.repairedTemplate.sheet_hero_rebound.content[0],
    ['row_id', '角色称呼', '驻地', '能力值', '专长属性'],
    '通过 columnAliases 命中后不应重复追加列',
  );
});

test('已清理废弃的 database-ui-override.ts 死代码文件', () => {
  const legacyPath = path.join(__dirname, '../src/脚本/骰子系统/database-ui-override.ts');
  assert.equal(fs.existsSync(legacyPath), false);
});
