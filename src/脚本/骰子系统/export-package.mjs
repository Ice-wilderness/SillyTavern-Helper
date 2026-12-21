import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportScriptPackage } from '../../../scripts/lib/export-script-package.mjs';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const distJsPath = path.resolve(rootDir, 'dist/骰子系统/index.js');
const outputDir = path.resolve(rootDir, 'releases/骰子系统');

const { loadModule } = createTsModuleLoader({ rootDir, baseDir: __dirname });
const version = loadModule('./version.ts');
const licenseText = fs.readFileSync(path.resolve(__dirname, 'LICENSE'), 'utf8').trim();

const SCRIPT_INFO_TEXT = [
  `【${version.DICE_SCRIPT_BASE_NAME} v${version.DICE_VERSION}】`,
  '- 需配合并启用「神·数据库脚本」运行；若此前安装过旧版骰子脚本，请先关闭旧版再启用本脚本。',
  '- 基于 jerryzmtz/my-tavern-scripts 维护，包含本地修复、IndexedDB 统一存储、发送后自动成长与完整列名显示修复。',
  '- 支持自动检查版本与免口令一键原地无损更新（GitHub / jsDelivr 多源切换 + SHA-256 完整性校验），升级完整保留本地预设、配置、检定历史与商城存档。',
  '',
  licenseText,
].join('\n');

exportScriptPackage({
  logPrefix: '[骰子系统打包]',
  distJsPath,
  outputDir,
  version: version.DICE_VERSION,
  versionTag: version.DICE_UPDATE_CONFIG.versionTag,
  versionMarker: version.DICE_VERSION_MARKER,
  scriptId: version.DICE_SCRIPT_ID,
  devScriptId: version.DICE_DEV_SCRIPT_ID,
  scriptName: version.DICE_SCRIPT_NAME,
  devScriptName: '骰子系统（本地开发实时监听）',
  devImportUrl: 'http://localhost:5500/dist/骰子系统/index.js',
  infoText: SCRIPT_INFO_TEXT,
  button: {
    enabled: false,
    buttons: [],
  },
  exportWith: {
    data: false,
    button: false,
  },
  devFileName: '骰子系统-酒馆脚本（本地开发实时监听）.json',
  packageFileName: '骰子系统-酒馆脚本（一键导入版）.json',
  packageRepoPath: version.DICE_UPDATE_CONFIG.packagePath,
  releasePageUrl: version.DICE_UPDATE_CONFIG.releasePageUrl,
  releaseNotes: version.DICE_RELEASE_NOTES,
});
