import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const nodeRequire = createRequire(import.meta.url);

function loadTsModules() {
  const cache = new Map();
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Set,
    Map,
    Boolean,
    String,
    Number,
    RegExp,
    URL,
    Uint8Array,
    Uint32Array,
    DataView,
    TextDecoder,
    TextEncoder,
    AbortController,
    setTimeout,
    clearTimeout,
    atob,
    btoa,
    crypto: globalThis.crypto,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  function loadTs(relPath) {
    const resolved = path.resolve(__dirname, relPath.endsWith('.ts') ? relPath : `${relPath}.ts`);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const transpiled = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    cache.set(resolved, mod);
    const localRequire = id =>
      id.startsWith('./') || id.startsWith('../')
        ? loadTs(path.resolve(path.dirname(resolved), id))
        : nodeRequire(id);
    vm.runInContext(`(function (exports, require, module) {\n${transpiled}\n})`, ctx)(
      mod.exports,
      localRequire,
      mod,
    );
    return mod.exports;
  }

  return {
    version: loadTs('./version.ts'),
    updater: loadTs('./updater.ts'),
  };
}

const { version, updater } = loadTsModules();

test('compareScriptVersions 语义版本与后缀比较正确', () => {
  assert.equal(updater.compareScriptVersions('3.2.0', '3.2.0'), 0);
  assert.equal(updater.compareScriptVersions('3.2.10', '3.2.9'), 1);
  assert.equal(updater.compareScriptVersions('3.2.0b', '3.2.0'), 1);
  assert.equal(updater.compareScriptVersions('3.1.9', '3.2.0'), -1);
});

test('sha256HexPure 与 Node crypto.createHash 结果完全一致', async () => {
  const sample = new TextEncoder().encode('同人图鉴·绿灯动态联动 SHA-256 校验测试 payload 🚀');
  const expected = crypto.createHash('sha256').update(sample).digest('hex');
  assert.equal(updater.sha256HexPure(sample), expected);
  assert.equal(await updater.sha256HexAsync(sample), expected);
});

test('normalizeUpdateManifest 过滤非法外链并规范化 package 元信息', () => {
  const validSha = 'a'.repeat(64);
  const m = updater.normalizeUpdateManifest({
    latest: '3.3.0',
    minSafe: '3.2.0',
    url: 'https://evil.example.com/fake',
    notes: ['修复项 A', '优化项 B'],
    notice: '维护公告',
    package: {
      path: 'releases/同人图鉴/同人图鉴-酒馆脚本（一键导入版）.json',
      size: 123456,
      sha256: validSha.toUpperCase(),
    },
  });
  assert.equal(m.latest, '3.3.0');
  assert.equal(m.url, version.FANWORK_UPDATE_CONFIG.releasePageUrl);
  assert.deepEqual(m.notes, ['修复项 A', '优化项 B']);
  assert.equal(m.package.sha256, validSha);
});

test('fetchManifestWithFallback 在 GitHub 不可达时自动降级至 jsDelivr 并择优取最高版本', async () => {
  const makeResp = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });

  const mockFetch = async url => {
    if (url.includes('raw.githubusercontent.com') || url.includes('api.github.com')) {
      throw new TypeError('network down');
    }
    if (url.includes('fastly.jsdelivr.net')) {
      return makeResp(200, { latest: '3.3.1', notes: ['Fastly 最新版'] });
    }
    if (url.includes('cdn.jsdelivr.net')) {
      return makeResp(200, { latest: '3.3.0', notes: ['旧 CDN 缓存'] });
    }
    return makeResp(503, 'unavailable');
  };

  const res = await updater.fetchManifestWithFallback(true, { fetchFn: mockFetch });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'jsDelivr Fastly');
  assert.equal(res.manifest.latest, '3.3.1');
});

test('downloadUpdatePackage + validateUpdatedScriptJson 校验大小、SHA-256、ID、版本号及防降级', async () => {
  const fakeScriptObj = {
    type: 'script',
    enabled: true,
    name: `${version.FANWORK_SCRIPT_BASE_NAME} v3.3.0`,
    id: version.FANWORK_SCRIPT_ID,
    content: `// @fanwork-atlas-version 3.3.0\n// ${'x'.repeat(1200)}\nconst m='__FANWORK_ATLAS_VERSION__:3.3.0__';`,
    info: '新版本说明',
    button: { enabled: true, buttons: [{ name: '图鉴绿灯', visible: true }] },
    data: {},
  };
  const rawText = JSON.stringify(fakeScriptObj, null, 2);
  const rawBytes = new TextEncoder().encode(rawText);
  const sha = crypto.createHash('sha256').update(rawBytes).digest('hex');

  const pkg = {
    path: version.FANWORK_UPDATE_CONFIG.packagePath,
    size: rawBytes.length,
    sha256: sha,
  };

  const mockFetch = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength),
  });

  const dl = await updater.downloadUpdatePackage(pkg, { fetchFn: mockFetch });
  assert.equal(dl.rawText, rawText);

  const validated = updater.validateUpdatedScriptJson(dl.rawText, '3.3.0', '3.2.0');
  assert.equal(validated.version, '3.3.0');

  // 防降级拦截
  assert.throws(() => updater.validateUpdatedScriptJson(dl.rawText, '3.3.0', '3.3.0'), /防降级/);
  // 错误脚本 ID 拦截
  const badIdText = JSON.stringify({ ...fakeScriptObj, id: 'wrong-id' });
  assert.throws(() => updater.validateUpdatedScriptJson(badIdText, '3.3.0', '3.2.0'), /脚本 ID/);
});

test('installUpdatedScriptObject 原地更新保留用户 data 与 button，且保护本地开发监听版', async () => {
  const nextObj = {
    type: 'script',
    enabled: true,
    name: `${version.FANWORK_SCRIPT_BASE_NAME} v3.3.0`,
    id: version.FANWORK_SCRIPT_ID,
    content: '// @fanwork-atlas-version 3.3.0\nconsole.log("ok");',
    info: 'updated info',
    button: { enabled: true, buttons: [{ name: '图鉴绿灯', visible: true }] },
    data: { defaultKey: 1 },
  };

  // 1) 原地无损覆写（包括命中旧版 ID 且保留用户隐藏按钮的设置）
  let savedTrees = [
    {
      type: 'script',
      id: version.FANWORK_LEGACY_SCRIPT_IDS[0],
      name: '旧版同人图鉴',
      content: 'old',
      enabled: true,
      button: { enabled: true, buttons: [{ name: '图鉴绿灯', visible: false }] },
      data: { userPref: 'keep-me' },
    },
  ];
  const mockApi = {
    getId: () => version.FANWORK_LEGACY_SCRIPT_IDS[0],
    getTrees: async ({ type }) => (type === 'global' ? savedTrees : []),
    updateTrees: async (fn, { type }) => {
      if (type === 'global') savedTrees = fn(savedTrees);
      return savedTrees;
    },
  };
  const resInplace = await updater.installUpdatedScriptObject(nextObj, '{}', '3.3.0', {
    api: mockApi,
    downloadFallback: () => {
      throw new Error('不应触发下载回退');
    },
  });
  assert.equal(resInplace.mode, 'inplace');
  assert.equal(resInplace.scope, 'global');
  assert.equal(savedTrees[0].name, nextObj.name);
  assert.equal(savedTrees[0].content, nextObj.content);
  assert.equal(savedTrees[0].button.buttons[0].visible, false, '必须保留用户原有按钮可见性');
  assert.equal(savedTrees[0].data.userPref, 'keep-me', '必须保留用户原有 data');

  // 2) 本地开发实时监听版保护：走下载回退不覆写
  let downloadedVer = '';
  const resDev = await updater.installUpdatedScriptObject(nextObj, '{}', '3.3.0', {
    api: { ...mockApi, getId: () => version.FANWORK_DEV_SCRIPT_ID },
    downloadFallback: (_txt, ver) => {
      downloadedVer = ver;
    },
  });
  assert.equal(resDev.mode, 'download');
  assert.equal(downloadedVer, '3.3.0');
});

test('构建产物与 releases/同人图鉴/update.json 的 SHA-256 完整一致且含版本标记', () => {
  const pkgPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.packagePath);
  const manifestPath = path.resolve(rootDir, version.FANWORK_UPDATE_CONFIG.manifestPath);
  const distPath = path.resolve(rootDir, 'dist/同人图鉴/index.js');

  assert.equal(fs.existsSync(distPath), true, 'dist/同人图鉴/index.js 必须存在');
  assert.equal(fs.existsSync(pkgPath), true, '一键导入版 JSON 必须存在');
  assert.equal(fs.existsSync(manifestPath), true, 'update.json 必须存在');

  const distJs = fs.readFileSync(distPath, 'utf8');
  assert.equal(distJs.includes(version.FANWORK_VERSION_MARKER), true, '打包产物必须保留版本标记');

  const pkgBytes = fs.readFileSync(pkgPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const actualSha = crypto.createHash('sha256').update(pkgBytes).digest('hex');

  assert.equal(manifest.latest, version.FANWORK_VERSION);
  assert.equal(manifest.package.size, pkgBytes.length);
  assert.equal(manifest.package.sha256, actualSha);

  const pkgObj = JSON.parse(pkgBytes.toString('utf8'));
  assert.equal(pkgObj.id, version.FANWORK_SCRIPT_ID);
  assert.equal(updater.extractContentVersion(pkgObj.content), version.FANWORK_VERSION);
});
