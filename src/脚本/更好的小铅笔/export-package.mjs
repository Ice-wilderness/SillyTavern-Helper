import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportScriptPackage } from '../../../scripts/lib/export-script-package.mjs';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const distJsPath = path.resolve(rootDir, 'dist/更好的小铅笔/index.js');
const outputDir = path.resolve(rootDir, 'releases/更好的小铅笔');

const { loadModule } = createTsModuleLoader({ rootDir, baseDir: __dirname });
const version = loadModule('./version.ts');

const SCRIPT_INFO_TEXT = [
  `【${version.BETTER_PENCIL_SCRIPT_BASE_NAME} v${version.BETTER_PENCIL_VERSION}】`,
  '- 框选聊天消息中的任意词句后，点击悬浮铅笔按钮或按 F8 即可自动进入编辑并精准定位、高亮及滚动到对应原文。',
  '- 支持单字/高频短词的上下文语境消歧，不再误选更早出现的相同词。',
  '- 内置基于 RegExp hasIndices (d 标志) 的前向正则 Source Map，支持酒馆美化边框、HTML 标签包裹、多条嵌套正则及文字替换型正则的精准定位，同时支持思维链与同源 iframe 选区。',
  '- 再次点击悬浮球、按 F8 或点击消息外空白处即可自动保存并还原滚动位置。',
  '- 支持自动检查版本与免口令一键原地无损更新（GitHub / jsDelivr 多源切换 + SHA-256 完整性校验）。',
].join('\n');

exportScriptPackage({
  logPrefix: '[更好的小铅笔打包]',
  distJsPath,
  outputDir,
  version: version.BETTER_PENCIL_VERSION,
  versionTag: version.BETTER_PENCIL_UPDATE_CONFIG.versionTag,
  versionMarker: version.BETTER_PENCIL_VERSION_MARKER,
  scriptId: version.BETTER_PENCIL_SCRIPT_ID,
  devScriptId: version.BETTER_PENCIL_DEV_SCRIPT_ID,
  scriptName: version.BETTER_PENCIL_SCRIPT_NAME,
  devScriptName: '更好的小铅笔（本地开发实时监听）',
  devImportUrl: 'http://localhost:5500/dist/更好的小铅笔/index.js',
  infoText: SCRIPT_INFO_TEXT,
  button: {
    enabled: false,
    buttons: [],
  },
  exportWith: {
    data: false,
    button: false,
  },
  devFileName: '更好的小铅笔-酒馆脚本（本地开发实时监听）.json',
  packageFileName: '更好的小铅笔-酒馆脚本（一键导入版）.json',
  packageRepoPath: version.BETTER_PENCIL_UPDATE_CONFIG.packagePath,
  releasePageUrl: version.BETTER_PENCIL_UPDATE_CONFIG.releasePageUrl,
  releaseNotes: version.BETTER_PENCIL_RELEASE_NOTES,
});
