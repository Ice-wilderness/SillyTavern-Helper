import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportScriptPackage } from '../../../scripts/lib/export-script-package.mjs';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const distJsPath = path.resolve(rootDir, 'dist/同人图鉴/index.js');
const outputDir = path.resolve(rootDir, 'releases/同人图鉴');

const { loadModule } = createTsModuleLoader({ rootDir, baseDir: __dirname });
const version = loadModule('./version.ts');

const SCRIPT_INFO_TEXT = [
  `【${version.FANWORK_SCRIPT_BASE_NAME} v${version.FANWORK_VERSION}】`,
  '- Git 仓库托管精修双通道词库联动：零死标角色库、<=8 人无条件直触、/.../ 正则防串扰、外貌特征守护与独立服装区，支持 GitHub Raw / jsDelivr 多线路自动切换。',
  '- 四维智能相关度排序 + 绿灯按作品分组 + 点击角色展开所属作品与中文外貌速览。',
  '- 按角色卡/群聊独立保存限定扫描作品、排除名单与「在此角色卡禁用」状态，防非同人卡干扰，支持毫秒级乐观刷新与合并后台写书。',
  '- 支持自动检查版本与免口令一键原地无损更新（GitHub / jsDelivr 多源切换 + SHA-256 完整性校验）。',
].join('\n');

exportScriptPackage({
  logPrefix: '[同人图鉴打包]',
  distJsPath,
  outputDir,
  version: version.FANWORK_VERSION,
  versionTag: version.FANWORK_UPDATE_CONFIG.versionTag,
  versionMarker: version.FANWORK_VERSION_MARKER,
  scriptId: version.FANWORK_SCRIPT_ID,
  devScriptId: version.FANWORK_DEV_SCRIPT_ID,
  scriptName: version.FANWORK_SCRIPT_NAME,
  devScriptName: '同人图鉴（本地开发实时监听）',
  devImportUrl: 'http://localhost:5500/dist/同人图鉴/index.js',
  infoText: SCRIPT_INFO_TEXT,
  button: {
    enabled: true,
    buttons: [{ name: '图鉴绿灯', visible: true }],
  },
  exportWith: {
    data: false,
    button: true,
  },
  devFileName: '同人图鉴-酒馆脚本（本地开发实时监听）.json',
  packageFileName: '同人图鉴-酒馆脚本（一键导入版）.json',
  packageRepoPath: version.FANWORK_UPDATE_CONFIG.packagePath,
  releasePageUrl: version.FANWORK_UPDATE_CONFIG.releasePageUrl,
  releaseNotes: version.FANWORK_RELEASE_NOTES,
});
