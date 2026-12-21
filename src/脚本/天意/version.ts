export const TIANYI_VERSION = '1.1.0';
export const TIANYI_SCRIPT_BASE_NAME = '天意';
export const TIANYI_SCRIPT_NAME = `${TIANYI_SCRIPT_BASE_NAME} v${TIANYI_VERSION}`;
export const TIANYI_SCRIPT_ID = 'b74a2d90-63f1-4c8e-8b15-2f9d0e4c8a32';
export const TIANYI_DEV_SCRIPT_ID = 'e58c9b12-71a4-4d3f-9a28-7c4e1b90f5a1';

/**
 * 嵌入到编译产物中的版本标识字符串（Terser 压缩后仍保持原样，用于更新包完整性校验）
 */
export const TIANYI_VERSION_MARKER = `__TIANYI_VERSION__:${TIANYI_VERSION}__`;

export const TIANYI_UPDATE_CONFIG = Object.freeze({
  owner: 'Ice-wilderness',
  repo: 'SillyTavern-Helper',
  branch: 'main',
  manifestPath: 'releases/天意/update.json',
  packagePath: 'releases/天意/天意-酒馆脚本（一键导入版）.json',
  releasePageUrl: 'https://github.com/Ice-wilderness/SillyTavern-Helper/tree/main/releases/%E5%A4%A9%E6%84%8F',
  expectedScriptId: TIANYI_SCRIPT_ID,
  devScriptId: TIANYI_DEV_SCRIPT_ID,
  checkIntervalMs: 3600 * 1000,
  tickMs: 5 * 60 * 1000,
  firstCheckDelayMs: 6000,
  requestTimeoutMs: 8000,
  announcementTimeoutMs: 8000,
  packageTimeoutMs: 30000,
  maxChars: 64 * 1024,
  maxAnnouncementChars: 4000,
  maxPackageBytes: 16 * 1024 * 1024,
});

/**
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/天意/update.json）
 */
export const TIANYI_RELEASE_NOTES: readonly string[] = [
  '新增自动检查更新与免口令一键原地无损更新（支持 GitHub / jsDelivr 多源自动切换与 SHA-256 校验）',
  '修复取消显示或删除「打开天意面板」脚本按钮后，刷新页面会重新出现的 Bug',
  '天枢设置新增「快捷栏脚本按钮」开关与版本更新管理面板，并加固全局配置的容错读取',
];
