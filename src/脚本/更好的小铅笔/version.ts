import { defineScriptUpdateConfig } from '@util/script-updater';

export const BETTER_PENCIL_VERSION = '2.0.0';
export const BETTER_PENCIL_SCRIPT_BASE_NAME = '更好的小铅笔';
export const BETTER_PENCIL_SCRIPT_NAME = `${BETTER_PENCIL_SCRIPT_BASE_NAME} v${BETTER_PENCIL_VERSION}`;
export const BETTER_PENCIL_SCRIPT_ID = '9d4e2a17-8b5c-4f31-a6e9-3c7b1f82d405';
export const BETTER_PENCIL_DEV_SCRIPT_ID = '4a7c9f23-1d6e-48b2-95c1-8e2a6b30f914';

/**
 * 嵌入到编译产物中的版本标识字符串（保持字面量形式，确保 Terser 压缩后原样保留用于更新包完整性校验）
 */
export const BETTER_PENCIL_VERSION_MARKER = '__BETTER_PENCIL_VERSION__:2.0.0__';

/**
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/更好的小铅笔/update.json）
 */
export const BETTER_PENCIL_RELEASE_NOTES: readonly string[] = [
  '新增 DOM 选区上下文快照与全候选打分消歧，框选单字或高频短词可精准定位至对应位置',
  '新增基于 RegExp hasIndices (d 标志) 的前向正则 Source Map，支持多层美化边框、标签包裹与文字替换型正则的精准反查定位',
  '新增思维链（.mes_reasoning）框选直达对应编辑框、同源 iframe 选区识别及局部语境兜底对齐',
  '悬浮球改用酒馆原生 CSS 变量与 PointerEvents，零样式监听开销并兼容触屏拖动',
  '接入在线自动检查更新与免口令一键原地无损升级（GitHub / jsDelivr 多源回退 + SHA-256 校验）',
];

export const BETTER_PENCIL_UPDATE_CONFIG = defineScriptUpdateConfig({
  scriptKey: 'better-pencil',
  displayName: BETTER_PENCIL_SCRIPT_BASE_NAME,
  version: BETTER_PENCIL_VERSION,
  scriptId: BETTER_PENCIL_SCRIPT_ID,
  devScriptId: BETTER_PENCIL_DEV_SCRIPT_ID,
  releaseDir: 'releases/更好的小铅笔',
  packageFileName: '更好的小铅笔-酒馆脚本（一键导入版）.json',
  versionTag: 'better-pencil-version',
  versionMarkerPrefix: '__BETTER_PENCIL_VERSION__',
  versionMarker: BETTER_PENCIL_VERSION_MARKER,
  versionConstName: 'BETTER_PENCIL_VERSION',
  releaseNotes: BETTER_PENCIL_RELEASE_NOTES,
});
