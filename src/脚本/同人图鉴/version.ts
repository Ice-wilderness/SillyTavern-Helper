import { defineScriptUpdateConfig } from '@util/script-updater';

export const FANWORK_VERSION = '3.3.0';
export const FANWORK_SCRIPT_BASE_NAME = '同人图鉴 · 绿灯动态联动';
export const FANWORK_SCRIPT_NAME = `${FANWORK_SCRIPT_BASE_NAME} v${FANWORK_VERSION}`;
export const FANWORK_SCRIPT_ID = '6a27a0d6-1a46-4517-96b2-6b2cd734e97a';
export const FANWORK_DEV_SCRIPT_ID = 'f3a9e812-4c1b-4d77-9e20-8a5c3b1f7d90';

/**
 * 兼容旧版或手工导入产生的脚本 ID，确保原地更新可准确命中用户现有脚本节点
 */
export const FANWORK_LEGACY_SCRIPT_IDS: readonly string[] = [
  'st-fanwork-greenlight-chatu8-v1',
  '72ec6a25-1ba6-4204-8ed5-1abd647b4919',
];

/**
 * 嵌入到编译产物中的版本标识字符串（必须为字面量，确保 Terser 压缩后保持原样用于更新包完整性校验）
 */
export const FANWORK_VERSION_MARKER = '__FANWORK_ATLAS_VERSION__:3.3.0__';

/**
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/同人图鉴/update.json）
 */
export const FANWORK_RELEASE_NOTES: readonly string[] = [
  '绿灯区批量管理新增「排整作」按钮，区分单角色排除与整部作品排除，支持勾选后一键整部屏蔽并可撤销',
  '绿灯按作品分组的单人零散区新增「排零散作品」快捷按钮，全作品目录页新增「批量排除」模式（支持全选本页批量排除与恢复）',
  '排除名单的搜索筛选、全选当前筛选与批量恢复同步支持整部作品排除胶囊',
];

export const FANWORK_UPDATE_CONFIG = defineScriptUpdateConfig({
  scriptKey: 'fanwork-atlas',
  displayName: '同人图鉴',
  scriptBaseName: FANWORK_SCRIPT_BASE_NAME,
  version: FANWORK_VERSION,
  scriptId: FANWORK_SCRIPT_ID,
  devScriptId: FANWORK_DEV_SCRIPT_ID,
  legacyScriptIds: FANWORK_LEGACY_SCRIPT_IDS,
  releaseDir: 'releases/同人图鉴',
  packageFileName: '同人图鉴-酒馆脚本（一键导入版）.json',
  versionTag: 'fanwork-atlas-version',
  versionMarkerPrefix: '__FANWORK_ATLAS_VERSION__',
  versionMarker: FANWORK_VERSION_MARKER,
  versionConstName: 'FANWORK_VERSION',
  releaseNotes: FANWORK_RELEASE_NOTES,
});
