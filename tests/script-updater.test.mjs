import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { exportScriptPackage } from '../scripts/lib/export-script-package.mjs';
import { createTsModuleLoader } from '../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const { loadModule } = createTsModuleLoader({ rootDir, baseDir: rootDir });
const updaterMod = loadModule('@util/script-updater');

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('defineScriptUpdateConfig 按最少参数自动推导路径、存储键与版本标记', () => {
  const cfg = updaterMod.defineScriptUpdateConfig({
    scriptKey: 'demo-plugin',
    displayName: '示例脚本',
    version: '1.0.0',
    scriptId: '11111111-2222-4333-8444-555555555555',
    devScriptId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    releaseDir: 'releases/示例脚本',
    packageFileName: '示例脚本-酒馆脚本（一键导入版）.json',
  });

  assert.equal(cfg.owner, 'Ice-wilderness');
  assert.equal(cfg.repo, 'SillyTavern-Helper');
  assert.equal(cfg.branch, 'main');
  assert.equal(cfg.scriptName, '示例脚本 v1.0.0');
  assert.equal(cfg.manifestPath, 'releases/示例脚本/update.json');
  assert.equal(cfg.packagePath, 'releases/示例脚本/示例脚本-酒馆脚本（一键导入版）.json');
  assert.equal(
    cfg.releasePageUrl,
    'https://github.com/Ice-wilderness/SillyTavern-Helper/tree/main/releases/%E7%A4%BA%E4%BE%8B%E8%84%9A%E6%9C%AC',
  );
  assert.equal(cfg.storageKey, 'demo-plugin:update-notice:v1');
  assert.equal(cfg.versionTag, 'demo-plugin-version');
  assert.equal(cfg.versionMarker, '__DEMO_PLUGIN_VERSION__:1.0.0__');
  assert.equal(cfg.downloadFilePrefix, '示例脚本-酒馆脚本');

  const engine = updaterMod.createScriptUpdaterEngine(cfg);
  assert.equal(engine.extractContentVersion('// @demo-plugin-version 1.2.3\nconsole.log(1);'), '1.2.3');
  assert.equal(engine.extractContentVersion('// @script-version 1.2.4\nconsole.log(1);'), '1.2.4');
  assert.equal(engine.extractContentVersion('const x = "__DEMO_PLUGIN_VERSION__:1.2.5__";'), '1.2.5');
  assert.equal(engine.extractContentVersion('const x = "__SCRIPT_VERSION__:1.2.6__";'), '1.2.6');
});

test('createScriptUpdaterController 完整生命周期：自动检查节流、Toast 去重、忽略、一键原地升级与卸载保护', async () => {
  const storage = createMemoryStorage();
  const cfg = updaterMod.defineScriptUpdateConfig({
    scriptKey: 'demo-ctrl',
    displayName: '测试脚本',
    version: '1.0.0',
    scriptId: '11111111-2222-4333-8444-555555555555',
    devScriptId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    releaseDir: 'releases/测试脚本',
    packageFileName: '测试脚本-酒馆脚本（一键导入版）.json',
  });

  const nextVer = '1.2.0';
  const nextScriptObj = {
    type: 'script',
    enabled: true,
    name: `测试脚本 v${nextVer}`,
    id: cfg.expectedScriptId,
    content: `// @demo-ctrl-version ${nextVer}\n${'console.log("demo");\n'.repeat(80)}`,
    info: '测试脚本新版说明',
    button: { enabled: true, buttons: [{ name: '测试按钮', visible: true }] },
    data: { addedDefault: true },
  };
  const nextRawText = JSON.stringify(nextScriptObj);
  const nextBytes = new TextEncoder().encode(nextRawText);
  const nextSha = crypto.createHash('sha256').update(nextBytes).digest('hex');

  const manifestPayload = {
    latest: nextVer,
    minSafe: '',
    notes: ['新增功能 A', '修复缺陷 B'],
    notice: '欢迎升级到 1.2.0',
    package: {
      path: cfg.packagePath,
      size: nextBytes.length,
      sha256: nextSha,
    },
  };

  let manifestFetchCount = 0;
  let autoCheckEnabled = false;
  const normalToasts = [];
  const clickableToasts = [];
  let openedPanelCount = 0;
  let stateTransitions = 0;

  let globalTrees = [
    {
      type: 'script',
      enabled: true,
      name: '测试脚本 v1.0.0',
      id: cfg.expectedScriptId,
      content: 'old content',
      info: 'old info',
      button: { enabled: true, buttons: [{ name: '测试按钮', visible: false }] },
      data: { userSetting: 42 },
    },
  ];

  const controller = updaterMod.createScriptUpdaterController(cfg, {
    storage,
    isAutoCheckEnabled: () => autoCheckEnabled,
    onOpenUpdatePanel: () => {
      openedPanelCount += 1;
    },
    onStateChange: () => {
      stateTransitions += 1;
    },
    notify: (level, message) => {
      normalToasts.push({ level, message });
    },
    notifyClickable: (level, message, title, onClick) => {
      clickableToasts.push({ level, message, title, onClick });
    },
    scriptTreeApi: {
      getId: () => cfg.expectedScriptId,
      getTrees: async ({ type }) => (type === 'global' ? globalTrees : []),
      updateTrees: async (updater, { type }) => {
        if (type === 'global') globalTrees = updater(structuredClone(globalTrees));
        return globalTrees;
      },
    },
    fetchFn: async url => {
      if (url.includes('update.json')) {
        manifestFetchCount += 1;
        if (url.includes('raw.githubusercontent.com')) {
          return { ok: true, status: 200, text: async () => JSON.stringify(manifestPayload) };
        }
        return { ok: false, status: 503, text: async () => '' };
      }
      if (url.includes(encodeURIComponent('测试脚本-酒馆脚本（一键导入版）.json'))) {
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () =>
            nextBytes.buffer.slice(nextBytes.byteOffset, nextBytes.byteOffset + nextBytes.byteLength),
        };
      }
      throw new TypeError(`unexpected url: ${url}`);
    },
  });

  // 1. 关闭自动检查时，非手动检查会被跳过
  const disabledRes = await controller.checkForUpdates();
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.skipped, 'disabled');
  assert.equal(manifestFetchCount, 0);

  // 2. 手动检查拉取清单，弹出公告 + 新版可点击 Toast，且点击能回调打开面板
  const manualRes = await controller.checkForUpdates({ manual: true });
  assert.equal(manualRes.ok, true);
  assert.equal(controller.getState().info.hasNewer, true);
  assert.equal(controller.getState().badgeLevel, 1);
  assert.equal(clickableToasts.length, 2);
  clickableToasts[1].onClick();
  assert.equal(openedPanelCount, 1);
  assert.ok(stateTransitions > 0);

  // 3. 开启自动检查后，间隔内再次自动检查会被节流，且不会重复弹出同版本/同公告 Toast
  autoCheckEnabled = true;
  const throttledRes = await controller.checkForUpdates();
  assert.equal(throttledRes.skipped, 'throttled');
  assert.equal(clickableToasts.length, 2);

  // 4. 忽略当前版本后，角标清零且横幅关闭
  assert.equal(controller.ignoreCurrentUpdate(), true);
  assert.equal(controller.getState().info.ignored, true);
  assert.equal(controller.getState().badgeLevel, 0);
  assert.equal(controller.getState().manualBanner, null);

  // 5. 执行免口令一键原地无损更新，校验写入结果并保留用户 button 与 data
  await controller.applyOneClickUpdate();
  assert.equal(controller.getState().applying, false);
  assert.equal(controller.getState().applyStatus?.kind, 'ok');
  assert.equal(globalTrees[0].name, nextScriptObj.name);
  assert.equal(globalTrees[0].content, nextScriptObj.content);
  assert.equal(globalTrees[0].button.buttons[0].visible, false);
  assert.deepEqual(structuredClone(globalTrees[0].data), { addedDefault: true, userSetting: 42 });
  assert.equal(normalToasts.some(t => t.level === 'success' && t.message.includes(`v${nextVer}`)), true);

  // 6. dispose 后不再执行检查
  controller.dispose();
  const afterDispose = await controller.checkForUpdates({ manual: true });
  assert.equal(afterDispose.skipped, 'disposed');
});

test('createScriptUpdaterController 跨重载补发升级成功提示，且旧版已提示时不重复弹窗', () => {
  const storage = createMemoryStorage();
  const cfgV2 = updaterMod.defineScriptUpdateConfig({
    scriptKey: 'demo-reload',
    displayName: '重载测试脚本',
    version: '2.0.0',
    scriptId: '11111111-2222-4333-8444-555555555555',
    releaseDir: 'releases/测试脚本',
    packageFileName: '测试脚本-酒馆脚本（一键导入版）.json',
  });

  // 场景 A：旧实例在 updateScriptTreesWith 期间被立刻销毁，notified 仍为 false -> 新实例启动后必须补发成功提示
  storage.setItem(
    cfgV2.storageKey,
    JSON.stringify({
      pendingUpgrade: { from: '1.0.0', to: '2.0.0', at: Date.now(), notified: false },
    }),
  );
  const toastsA = [];
  const ctrlA = updaterMod.createScriptUpdaterController(cfgV2, {
    storage,
    isAutoCheckEnabled: () => false,
    notify: (level, message, title) => toastsA.push({ level, message, title }),
  });
  ctrlA.startSchedule();
  assert.equal(toastsA.length, 1);
  assert.equal(toastsA[0].level, 'success');
  assert.match(toastsA[0].message, /v2\.0\.0/);
  assert.match(toastsA[0].message, /v1\.0\.0/);
  assert.equal(JSON.parse(storage.getItem(cfgV2.storageKey)).pendingUpgrade, null);
  ctrlA.dispose();

  // 场景 B：旧实例已成功弹出提示（notified: true）-> 新实例启动后只清理标记，不重复弹窗
  storage.setItem(
    cfgV2.storageKey,
    JSON.stringify({
      pendingUpgrade: { from: '1.0.0', to: '2.0.0', at: Date.now(), notified: true },
    }),
  );
  const toastsB = [];
  const ctrlB = updaterMod.createScriptUpdaterController(cfgV2, {
    storage,
    isAutoCheckEnabled: () => false,
    notify: (level, message, title) => toastsB.push({ level, message, title }),
  });
  ctrlB.startSchedule();
  assert.equal(toastsB.length, 0);
  assert.equal(JSON.parse(storage.getItem(cfgV2.storageKey)).pendingUpgrade, null);
  ctrlB.dispose();
});

test('exportScriptPackage 生成开发版、一键导入版与 update.json 并保留已有公告配置', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-updater-export-'));
  try {
    const distJsPath = path.join(tmpDir, 'index.js');
    const outputDir = path.join(tmpDir, 'out');
    const marker = '__DEMO_EXPORT_VERSION__:2.0.0__';
    fs.writeFileSync(distJsPath, `console.info("${marker}");\n${'// pad\n'.repeat(200)}`, 'utf8');
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(
      path.join(outputDir, 'update.json'),
      JSON.stringify({ minSafe: '1.5.0', notice: '手工维护公告', announcementPath: 'releases/demo/notice.md' }),
      'utf8',
    );

    const res = exportScriptPackage({
      logPrefix: '[测试打包]',
      distJsPath,
      outputDir,
      version: '2.0.0',
      versionTag: 'demo-export-version',
      versionMarker: marker,
      scriptId: '11111111-2222-4333-8444-555555555555',
      devScriptId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      scriptName: '演示脚本 v2.0.0',
      devScriptName: '演示脚本（本地开发实时监听）',
      devImportUrl: 'http://localhost:5500/dist/演示脚本/index.js',
      infoText: '脚本简介',
      button: { enabled: true, buttons: [{ name: '打开', visible: true }] },
      devFileName: '演示脚本-开发版.json',
      packageFileName: '演示脚本-一键导入版.json',
      packageRepoPath: 'releases/演示脚本/演示脚本-一键导入版.json',
      releasePageUrl: 'https://github.com/Ice-wilderness/SillyTavern-Helper',
      releaseNotes: ['更新点 1'],
    });

    const devObj = JSON.parse(fs.readFileSync(res.devScriptPath, 'utf8'));
    const pkgBytes = fs.readFileSync(res.standaloneScriptPath);
    const pkgObj = JSON.parse(pkgBytes.toString('utf8'));
    const manifestObj = JSON.parse(fs.readFileSync(res.updateManifestPath, 'utf8'));

    assert.equal(devObj.id, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    assert.equal(pkgObj.id, '11111111-2222-4333-8444-555555555555');
    assert.ok(pkgObj.content.startsWith('// @demo-export-version 2.0.0\n'));
    assert.equal(manifestObj.latest, '2.0.0');
    assert.equal(manifestObj.minSafe, '1.5.0');
    assert.equal(manifestObj.notice, '手工维护公告');
    assert.equal(manifestObj.announcementPath, 'releases/demo/notice.md');
    assert.equal(manifestObj.package.size, pkgBytes.length);
    assert.equal(
      manifestObj.package.sha256,
      crypto.createHash('sha256').update(pkgBytes).digest('hex'),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
