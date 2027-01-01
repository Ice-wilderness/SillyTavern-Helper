import { defineScriptUpdateConfig } from '@util/script-updater';

export const DICE_VERSION = '6.34.0';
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
export const DICE_VERSION_MARKER = '__DICE_SYSTEM_VERSION__:6.34.0__';

/**
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/骰子系统/update.json）
 */
export const DICE_RELEASE_NOTES: readonly string[] = [
  '整体编辑保存链路大幅提速：多列编辑改用单次 updateRow 提交并优化批量刷新等待，消除保存卡顿；补充弹窗提交锁防重复点击，修复数字 0 被清空及换行伪变更问题',
  '全面适配新版数据库（3.1.0）：静音接入 features.set("silentModeEnabled") 并兼容 .acu-notice-bubble 气泡；修复 V2 主界面 open() 入口与优先调用无头 manualUpdate()；补齐列锁识别、零层接管降级、模板 uid/row_id/别名/preserve_text 校验兼容，移除旧 V1 字段直写与废弃 UI 覆写文件',
  '全运行态性能优化：消除表格渲染逐卡全库深拷贝，优化扭蛋心跳、首次加载同步与全局 MutationObserver，升级 IndexedDB 批量预热/索引查询/只读快照复用、对话缩进正则/头像并发渲染与按需字体加载',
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
