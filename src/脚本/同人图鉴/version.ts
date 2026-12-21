export const FANWORK_VERSION = '3.2.0';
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
export const FANWORK_VERSION_MARKER = '__FANWORK_ATLAS_VERSION__:3.2.0__';

export const FANWORK_UPDATE_CONFIG = Object.freeze({
  owner: 'Ice-wilderness',
  repo: 'SillyTavern-Helper',
  branch: 'main',
  manifestPath: 'releases/同人图鉴/update.json',
  packagePath: 'releases/同人图鉴/同人图鉴-酒馆脚本（一键导入版）.json',
  releasePageUrl:
    'https://github.com/Ice-wilderness/SillyTavern-Helper/tree/main/releases/%E5%90%8C%E4%BA%BA%E5%9B%BE%E9%89%B4',
  expectedScriptId: FANWORK_SCRIPT_ID,
  devScriptId: FANWORK_DEV_SCRIPT_ID,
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
 * 当前版本的发布说明（export-package.mjs 打包时会自动同步到 releases/同人图鉴/update.json）
 */
export const FANWORK_RELEASE_NOTES: readonly string[] = [
  '新增脚本内自动检查更新与免口令一键原地无损更新（GitHub Raw/API + jsDelivr 多源自动切换与 SHA-256 完整性校验）',
  '优化排除与筛选性能：毫秒级乐观界面刷新 + 550ms 合并后台写书 + 智绘姬白名单脏检查跳过无谓配置序列化',
  '支持按角色卡独立保存限定扫描作品与排除名单、绿灯角色按作品分组展示、点击角色展开所属作品与中文外貌特征，并全面升级高对比度防污染主题',
];
