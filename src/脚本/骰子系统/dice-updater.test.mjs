import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

const { loadModule } = createTsModuleLoader({ rootDir, baseDir: __dirname });
const versionMod = loadModule('./version.ts');
const updaterMod = loadModule('./updater.ts');

test('骰子系统在线更新配置与版本标记一致', () => {
  assert.equal(versionMod.DICE_SCRIPT_ID, '8b2f5500-1e58-49b7-a7b0-cbcc1b0c768a');
  assert.notEqual(versionMod.DICE_DEV_SCRIPT_ID, versionMod.DICE_SCRIPT_ID);
  assert.equal(versionMod.DICE_VERSION_MARKER, `__DICE_SYSTEM_VERSION__:${versionMod.DICE_VERSION}__`);
  assert.equal(versionMod.DICE_UPDATE_CONFIG.manifestPath, 'releases/骰子系统/update.json');
  assert.equal(
    versionMod.DICE_UPDATE_CONFIG.packagePath,
    'releases/骰子系统/骰子系统-酒馆脚本（一键导入版）.json',
  );
  assert.equal(versionMod.DICE_UPDATE_CONFIG.storageKey, 'acu_dice_update_notice_v1');
  assert.ok(versionMod.DICE_RELEASE_NOTES.length > 0, '发布说明不能为空');
});

test('validateUpdatedScriptJson 严格校验脚本 ID、版本号与防降级', () => {
  const validPkg = JSON.stringify({
    type: 'script',
    enabled: true,
    name: `${versionMod.DICE_SCRIPT_BASE_NAME} v9.9.9`,
    id: versionMod.DICE_SCRIPT_ID,
    content: `// @dice-system-version 9.9.9\n${'x'.repeat(1200)}\n"__DICE_SYSTEM_VERSION__:9.9.9__"`,
  });

  const validated = updaterMod.validateUpdatedScriptJson(validPkg, '9.9.9', versionMod.DICE_VERSION);
  assert.equal(validated.version, '9.9.9');
  assert.equal(validated.obj.id, versionMod.DICE_SCRIPT_ID);

  // 同版本或降级应被拦截
  const samePkg = JSON.stringify({
    type: 'script',
    enabled: true,
    name: versionMod.DICE_SCRIPT_NAME,
    id: versionMod.DICE_SCRIPT_ID,
    content: `// @dice-system-version ${versionMod.DICE_VERSION}\n${'x'.repeat(1200)}`,
  });
  assert.throws(
    () => updaterMod.validateUpdatedScriptJson(samePkg, versionMod.DICE_VERSION, versionMod.DICE_VERSION),
    /防降级/,
  );

  // 错误脚本 ID 应被拦截
  const wrongIdPkg = JSON.stringify({
    type: 'script',
    enabled: true,
    name: `${versionMod.DICE_SCRIPT_BASE_NAME} v9.9.9`,
    id: '00000000-0000-4000-8000-000000000000',
    content: `// @dice-system-version 9.9.9\n${'x'.repeat(1200)}`,
  });
  assert.throws(() => updaterMod.validateUpdatedScriptJson(wrongIdPkg, '9.9.9', versionMod.DICE_VERSION), /ID 校验失败/);
});

test('installUpdatedScriptObject 支持原地无损覆写并保护本地开发监听版', async () => {
  const nextObj = {
    type: 'script',
    enabled: true,
    name: `${versionMod.DICE_SCRIPT_BASE_NAME} v9.9.9`,
    id: versionMod.DICE_SCRIPT_ID,
    content: `// @dice-system-version 9.9.9\n${'x'.repeat(1200)}`,
    info: 'new info',
    button: { enabled: false, buttons: [] },
    data: {},
  };

  // 1. 正式版命中全球脚本树，原地无损覆写并保留原 data
  let storedTrees = [
    {
      type: 'script',
      enabled: true,
      name: '骰子系统·本地修复版',
      id: versionMod.DICE_SCRIPT_ID,
      content: 'old content',
      info: 'old info',
      button: { enabled: false, buttons: [] },
      data: { userPref: 'keep-me' },
    },
  ];
  const inplaceRes = await updaterMod.installUpdatedScriptObject(nextObj, JSON.stringify(nextObj), '9.9.9', {
    api: {
      getId: () => versionMod.DICE_SCRIPT_ID,
      getTrees: async ({ type }) => (type === 'global' ? structuredClone(storedTrees) : []),
      updateTrees: async updater => {
        storedTrees = updater(structuredClone(storedTrees));
        return storedTrees;
      },
    },
    downloadFallback: () => assert.fail('原地更新成功时不应触发下载回退'),
  });
  assert.equal(inplaceRes.mode, 'inplace');
  assert.equal(inplaceRes.scope, 'global');
  assert.equal(storedTrees[0].name, `${versionMod.DICE_SCRIPT_BASE_NAME} v9.9.9`);
  assert.deepEqual(storedTrees[0].data, { userPref: 'keep-me' });

  // 2. 本地开发监听版禁止原地覆写，自动改为下载文件
  let fallbackVersion = '';
  const devRes = await updaterMod.installUpdatedScriptObject(nextObj, JSON.stringify(nextObj), '9.9.9', {
    api: {
      getId: () => versionMod.DICE_DEV_SCRIPT_ID,
      getTrees: async () => [],
      updateTrees: async () => assert.fail('开发监听版不得被原地覆写'),
    },
    downloadFallback: (_text, ver) => {
      fallbackVersion = ver;
    },
  });
  assert.equal(devRes.mode, 'download');
  assert.equal(fallbackVersion, '9.9.9');
});

test('构建产物、一键导入包与 update.json 的版本标记、体积与 SHA-256 完全一致', () => {
  const distJsPath = path.resolve(rootDir, 'dist/骰子系统/index.js');
  const releaseDir = path.resolve(rootDir, 'releases/骰子系统');
  const manifestPath = path.join(releaseDir, 'update.json');
  const standalonePath = path.join(releaseDir, '骰子系统-酒馆脚本（一键导入版）.json');
  const devPath = path.join(releaseDir, '骰子系统-酒馆脚本（本地开发实时监听）.json');

  assert.equal(fs.existsSync(distJsPath), true, '缺少 dist/骰子系统/index.js');
  assert.equal(fs.existsSync(manifestPath), true, '缺少 releases/骰子系统/update.json');
  assert.equal(fs.existsSync(standalonePath), true, '缺少一键导入版 JSON');
  assert.equal(fs.existsSync(devPath), true, '缺少本地开发实时监听版 JSON');

  const distJs = fs.readFileSync(distJsPath, 'utf8');
  assert.equal(distJs.includes(versionMod.DICE_VERSION_MARKER), true, '编译产物应包含完整版本标记');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const rawStandalone = fs.readFileSync(standalonePath);
  const standaloneObj = JSON.parse(rawStandalone.toString('utf8'));
  const devObj = JSON.parse(fs.readFileSync(devPath, 'utf8'));

  const actualSha256 = crypto.createHash('sha256').update(rawStandalone).digest('hex');

  assert.equal(manifest.latest, versionMod.DICE_VERSION);
  assert.equal(manifest.package.path, versionMod.DICE_UPDATE_CONFIG.packagePath);
  assert.equal(manifest.package.size, rawStandalone.length);
  assert.equal(manifest.package.sha256, actualSha256);

  assert.equal(standaloneObj.id, versionMod.DICE_SCRIPT_ID);
  assert.equal(standaloneObj.name, versionMod.DICE_SCRIPT_NAME);
  assert.equal(updaterMod.extractContentVersion(standaloneObj.content), versionMod.DICE_VERSION);
  assert.equal(standaloneObj.content.includes(versionMod.DICE_VERSION_MARKER), true);

  assert.equal(devObj.id, versionMod.DICE_DEV_SCRIPT_ID);
  assert.match(devObj.content, /http:\/\/localhost:5500\/dist\/骰子系统\/index\.js/);
});
