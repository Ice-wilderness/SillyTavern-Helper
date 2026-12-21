import { defineScriptUpdateConfig } from '@util/script-updater';

export const DICE_VERSION = '6.33.0';
export const DICE_SCRIPT_BASE_NAME = '骰子系统';
export const DICE_SCRIPT_NAME = `${DICE_SCRIPT_BASE_NAME} v${DICE_VERSION}`;
/**
 * 复用原本地导入包的固定脚本 ID，确保已安装用户可直接原地无损升级
 */
export const DICE_SCRIPT_ID = '8b2f5500-1e58-49b7-a7b0-cbcc1b0c768a';
export const DICE_DEV_SCRIPT_ID = 'e2d4c6a8-9b3f-4e71-8c2a-5f1d3b9e6a40';

/**
 * 骰子系统在线更新状态持久化键名（由 diceStorage 统一托管至 IndexedDB）
 */
export const DICE_UPDATE_STORAGE_KEY = 'acu_dice_update_notice_v1';

/**
 * 嵌入到编译产物中的版本标识字符串（必须为字面量，确保 Terser 压缩后保持原样用于更新包完整性校验）
 */
export const DICE_VERSION_MARKER = '__DICE_SYSTEM_VERSION__:6.33.0__';

/**
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/骰子系统/update.json）
 */
export const DICE_RELEASE_NOTES: readonly string[] = [
  '接入脚本在线自动更新系统：支持 GitHub / jsDelivr 多源定时检查更新、远程公告展示与免口令一键原地无损更新（体积 + SHA-256 完整性校验）',
  '修复带括号列名（如「对主角的了解(已知)」「对主角的了解(未知)」）默认被截断无法显示全的问题，并在手动开启去括号模式时自动保护同名冲突列',
];

export const DICE_UPDATE_CONFIG = defineScriptUpdateConfig({
  scriptKey: 'dice-system',
  displayName: DICE_SCRIPT_BASE_NAME,
  scriptBaseName: DICE_SCRIPT_BASE_NAME,
  version: DICE_VERSION,
  scriptId: DICE_SCRIPT_ID,
  devScriptId: DICE_DEV_SCRIPT_ID,
  releaseDir: 'releases/骰子系统',
  packageFileName: '骰子系统-酒馆脚本（一键导入版）.json',
  storageKey: DICE_UPDATE_STORAGE_KEY,
  versionTag: 'dice-system-version',
  versionMarkerPrefix: '__DICE_SYSTEM_VERSION__',
  versionMarker: DICE_VERSION_MARKER,
  versionConstName: 'DICE_VERSION',
  releaseNotes: DICE_RELEASE_NOTES,
});
