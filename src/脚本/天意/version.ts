import { defineScriptUpdateConfig } from '@util/script-updater';

export const TIANYI_VERSION = '1.1.2';
export const TIANYI_SCRIPT_BASE_NAME = '天意';
export const TIANYI_SCRIPT_NAME = `${TIANYI_SCRIPT_BASE_NAME} v${TIANYI_VERSION}`;
export const TIANYI_SCRIPT_ID = 'b74a2d90-63f1-4c8e-8b15-2f9d0e4c8a32';
export const TIANYI_DEV_SCRIPT_ID = 'e58c9b12-71a4-4d3f-9a28-7c4e1b90f5a1';

/**
 * 嵌入到编译产物中的版本标识字符串（保持字面量形式，确保 Terser 压缩后原样保留用于更新包完整性校验）
 */
export const TIANYI_VERSION_MARKER = '__TIANYI_VERSION__:1.1.2__';

/**
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/天意/update.json）
 */
export const TIANYI_RELEASE_NOTES: readonly string[] = [
  '移除酒馆扩展设置栏折叠面板，仅保留悬浮「天」字印章与「打开天意面板」快捷栏脚本按钮作为入口',
  '同步更新天枢设置中的印章隐藏提示文案，补充按钮隐藏后的找回说明与控制台唤出方式',
];

export const TIANYI_UPDATE_CONFIG = defineScriptUpdateConfig({
  scriptKey: 'tianyi-plugin',
  displayName: TIANYI_SCRIPT_BASE_NAME,
  version: TIANYI_VERSION,
  scriptId: TIANYI_SCRIPT_ID,
  devScriptId: TIANYI_DEV_SCRIPT_ID,
  releaseDir: 'releases/天意',
  packageFileName: '天意-酒馆脚本（一键导入版）.json',
  versionTag: 'tianyi-version',
  versionMarkerPrefix: '__TIANYI_VERSION__',
  versionMarker: TIANYI_VERSION_MARKER,
  versionConstName: 'TIANYI_VERSION',
  releaseNotes: TIANYI_RELEASE_NOTES,
});
