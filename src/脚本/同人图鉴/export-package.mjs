import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const distJsPath = path.resolve(rootDir, 'dist/同人图鉴/index.js');
const outputDir = path.resolve(rootDir, 'releases/同人图鉴');
const nodeRequire = createRequire(import.meta.url);

function loadVersionModule() {
  const resolved = path.resolve(__dirname, 'version.ts');
  const transpiled = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const sandbox = { console, Object, Array, String, Number, Boolean };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const mod = { exports: {} };
  vm.runInContext(`(function (exports, require, module) {\n${transpiled}\n})`, ctx)(
    mod.exports,
    nodeRequire,
    mod,
  );
  return mod.exports;
}

fs.mkdirSync(outputDir, { recursive: true });
const version = loadVersionModule();

const SCRIPT_INFO_TEXT = [
  `【${version.FANWORK_SCRIPT_BASE_NAME} v${version.FANWORK_VERSION}】`,
  '- 本地精修双通道词库联动：零死标角色库、<=8 人无条件直触、/.../ 正则防串扰、外貌特征守护与独立服装区。',
  '- 四维智能相关度排序 + 绿灯按作品分组 + 点击角色展开所属作品与中文外貌速览。',
  '- 按角色卡/群聊独立保存限定扫描作品与排除名单，支持毫秒级乐观刷新与合并后台写书。',
  '- 支持自动检查版本与免口令一键原地无损更新（GitHub / jsDelivr 多源切换 + SHA-256 完整性校验）。',
].join('\n');

// 1. 生成本地开发实时监听版酒馆脚本 JSON
const devScriptJson = {
  type: 'script',
  enabled: true,
  name: '同人图鉴（本地开发实时监听）',
  id: version.FANWORK_DEV_SCRIPT_ID,
  content: "import 'http://localhost:5500/dist/同人图鉴/index.js';",
  info: SCRIPT_INFO_TEXT,
  button: {
    enabled: true,
    buttons: [{ name: '图鉴绿灯', visible: true }],
  },
  data: {},
  export_with: {
    data: false,
    button: true,
  },
};
const devScriptPath = path.join(outputDir, '同人图鉴-酒馆脚本（本地开发实时监听）.json');
fs.writeFileSync(devScriptPath, JSON.stringify(devScriptJson, null, 2) + '\n', 'utf8');
console.info(`[同人图鉴打包] 已生成开发监听脚本: ${devScriptPath}`);

// 2. 读取 webpack 打包后的 dist/同人图鉴/index.js 生成单文件一键导入版酒馆脚本 JSON
if (!fs.existsSync(distJsPath)) {
  console.error(`[同人图鉴打包] 未找到编译产物 ${distJsPath}，请先执行 pnpm build`);
  process.exit(1);
}

const bundledJs = fs.readFileSync(distJsPath, 'utf8');
if (!bundledJs.includes(version.FANWORK_VERSION_MARKER)) {
  console.error(`[同人图鉴打包] 编译产物中未找到版本标记 ${version.FANWORK_VERSION_MARKER}，已中止导出`);
  process.exit(1);
}

const versionedContent = `// @fanwork-atlas-version ${version.FANWORK_VERSION}\n${bundledJs}`;
const standaloneScriptJson = {
  type: 'script',
  enabled: true,
  name: version.FANWORK_SCRIPT_NAME,
  id: version.FANWORK_SCRIPT_ID,
  content: versionedContent,
  info: SCRIPT_INFO_TEXT,
  button: {
    enabled: true,
    buttons: [{ name: '图鉴绿灯', visible: true }],
  },
  data: {},
  export_with: {
    data: false,
    button: true,
  },
};
const standaloneScriptPath = path.join(outputDir, '同人图鉴-酒馆脚本（一键导入版）.json');
const standaloneSerialized = JSON.stringify(standaloneScriptJson, null, 2) + '\n';
fs.writeFileSync(standaloneScriptPath, standaloneSerialized, 'utf8');

const packageBytes = Buffer.from(standaloneSerialized, 'utf8');
const packageSha256 = crypto.createHash('sha256').update(packageBytes).digest('hex');
console.info(
  `[同人图鉴打包] 已生成单文件一键导入脚本: ${standaloneScriptPath} (${packageBytes.length} 字节, sha256=${packageSha256.slice(0, 12)}...)`,
);

// 3. 生成/更新自动更新清单 releases/同人图鉴/update.json
const updateManifestPath = path.join(outputDir, 'update.json');
let existingManifest = {};
if (fs.existsSync(updateManifestPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(updateManifestPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      existingManifest = parsed;
    }
  } catch {
    existingManifest = {};
  }
}

const updateManifest = {
  latest: version.FANWORK_VERSION,
  minSafe: typeof existingManifest.minSafe === 'string' ? existingManifest.minSafe : '',
  url: version.FANWORK_UPDATE_CONFIG.releasePageUrl,
  notes: [...version.FANWORK_RELEASE_NOTES],
  notice: typeof existingManifest.notice === 'string' ? existingManifest.notice : '',
  announcementPath: typeof existingManifest.announcementPath === 'string' ? existingManifest.announcementPath : '',
  package: {
    path: version.FANWORK_UPDATE_CONFIG.packagePath,
    size: packageBytes.length,
    sha256: packageSha256,
  },
};

fs.writeFileSync(updateManifestPath, JSON.stringify(updateManifest, null, 2) + '\n', 'utf8');
console.info(`[同人图鉴打包] 已生成自动更新清单: ${updateManifestPath} (latest=v${updateManifest.latest})`);
