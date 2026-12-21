export interface UpdateSourceTarget {
  source: string;
  url: string;
  githubApi?: boolean;
}

export interface UpdatePackageMeta {
  path: string;
  size: number;
  sha256: string;
}

export interface UpdateManifest {
  latest: string;
  url: string;
  notes: string[];
  minSafe: string;
  notice: string;
  announcementPath: string;
  announcementText: string;
  package: UpdatePackageMeta | null;
}

export interface PendingUpgradeRecord {
  from: string;
  to: string;
  at: number;
  notified?: boolean;
}

export interface UpdateNoticeStore {
  checkedAt?: number;
  okAt?: number;
  source?: string;
  error?: string;
  manifest?: UpdateManifest | null;
  ignoredVersion?: string;
  toastedVersion?: string;
  toastedNoticeHash?: string;
  pendingUpgrade?: PendingUpgradeRecord | null;
}

export interface UpdateInfo {
  store: UpdateNoticeStore;
  manifest: UpdateManifest | null;
  hasNewer: boolean;
  urgent: boolean;
  ignored: boolean;
  announcement: string;
}

export interface CheckUpdateResult {
  ok: boolean;
  skipped?: 'disposed' | 'disabled' | 'throttled';
  source?: string;
  manifest?: UpdateManifest;
  errors?: string[];
}

export interface ValidatedScriptPackage {
  obj: Script;
  version: string;
}

export interface InstallScriptResult {
  mode: 'inplace' | 'download';
  scope?: 'global' | 'preset' | 'character';
  reason?: string;
}

export interface ScriptTreeApiLike {
  getTrees: (option: { type: 'global' | 'preset' | 'character' }) => ScriptTree[] | Promise<ScriptTree[]>;
  updateTrees: (
    updater: (trees: ScriptTree[]) => TypeFest.PartialDeep<ScriptTree>[],
    option: { type: 'global' | 'preset' | 'character' },
  ) => ScriptTree[] | Promise<ScriptTree[]>;
  getId?: () => string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type UpdateBannerKind = 'info' | 'ok' | 'warn' | 'urgent';

export interface UpdateBannerState {
  kind: UpdateBannerKind;
  text: string;
  showAction: boolean;
}

export type UpdateApplyStatusKind = 'info' | 'ok' | 'warn' | 'err';

export interface UpdateApplyStatus {
  kind: UpdateApplyStatusKind;
  text: string;
}

export type ScriptUpdaterToastLevel = 'info' | 'success' | 'warning' | 'error';

export interface ScriptUpdateConfigInput {
  /** 脚本唯一短标识（如 'tianyi-plugin' / 'fanwork-atlas'），用于默认存储键与版本标记 */
  scriptKey: string;
  /** 脚本短展示名（用于报错文案与下载文件名前缀，如 '天意' / '同人图鉴'） */
  displayName: string;
  /** 脚本基础全名（不含版本号，如 '同人图鉴 · 绿灯动态联动'），默认同 displayName */
  scriptBaseName?: string;
  /** 当前脚本语义版本号（如 '1.1.0'） */
  version: string;
  /** 正式版脚本固定 UUID */
  scriptId: string;
  /** 本地开发实时监听版脚本 UUID（命中时保护不覆写，改为导出文件） */
  devScriptId?: string;
  /** 兼容历史旧版/手工导入脚本 ID 列表，原地更新时一并匹配 */
  legacyScriptIds?: readonly string[];
  /** 仓库内发布目录（如 'releases/天意'），自动推导 manifestPath / packagePath / releasePageUrl */
  releaseDir?: string;
  /** 一键导入版 JSON 文件名（配合 releaseDir 推导 packagePath） */
  packageFileName?: string;
  /** GitHub 仓库所有者，默认 'Ice-wilderness' */
  owner?: string;
  /** GitHub 仓库名，默认 'SillyTavern-Helper' */
  repo?: string;
  /** GitHub 分支名，默认 'main' */
  branch?: string;
  /** 显式覆盖 update.json 相对路径 */
  manifestPath?: string;
  /** 显式覆盖一键导入版 JSON 相对路径 */
  packagePath?: string;
  /** 显式覆盖发布页链接（默认按 owner/repo/branch/releaseDir 生成） */
  releasePageUrl?: string;
  /** 显式覆盖 localStorage 键名（默认 `${scriptKey}:update-notice:v1`） */
  storageKey?: string;
  /** 文件头版本注释标签，不含 @（默认 `${scriptKey}-version`，如 'tianyi-version'） */
  versionTag?: string;
  /** 编译产物内嵌版本标记前缀（默认 `__${SCRIPT_KEY}_VERSION__`） */
  versionMarkerPrefix?: string;
  /** 显式指定完整内嵌版本标记字面量 */
  versionMarker?: string;
  /** 兼容旧版源码中版本号常量名（如 'TIANYI_VERSION'） */
  versionConstName?: string;
  /** 降级导出文件名前缀（默认 `${displayName}-酒馆脚本`） */
  downloadFilePrefix?: string;
  /** 当前版本发布说明（可供打包脚本同步写入 update.json） */
  releaseNotes?: readonly string[];
  /** 自动检查节流间隔（毫秒），默认 1 小时 */
  checkIntervalMs?: number;
  /** 后台轮询周期（毫秒），默认 5 分钟 */
  tickMs?: number;
  /** 启动后首次检查延迟（毫秒），默认 6 秒 */
  firstCheckDelayMs?: number;
  /** 清单拉取超时（毫秒），默认 8 秒 */
  requestTimeoutMs?: number;
  /** 远程公告拉取超时（毫秒），默认 8 秒 */
  announcementTimeoutMs?: number;
  /** 更新包下载超时（毫秒），默认 30 秒 */
  packageTimeoutMs?: number;
  /** 清单/公告最大字符数，默认 64 KB */
  maxChars?: number;
  /** 公告展示最大字符数，默认 4000 */
  maxAnnouncementChars?: number;
  /** 更新包最大字节数，默认 16 MB */
  maxPackageBytes?: number;
}

export interface ScriptUpdateConfig {
  readonly scriptKey: string;
  readonly displayName: string;
  readonly scriptBaseName: string;
  readonly scriptName: string;
  readonly version: string;
  readonly expectedScriptId: string;
  readonly devScriptId: string;
  readonly legacyScriptIds: readonly string[];
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  readonly manifestPath: string;
  readonly packagePath: string;
  readonly releasePageUrl: string;
  readonly storageKey: string;
  readonly versionTag: string;
  readonly versionMarkerPrefix: string;
  readonly versionMarker: string;
  readonly versionConstName: string;
  readonly downloadFilePrefix: string;
  readonly releaseNotes: readonly string[];
  readonly checkIntervalMs: number;
  readonly tickMs: number;
  readonly firstCheckDelayMs: number;
  readonly requestTimeoutMs: number;
  readonly announcementTimeoutMs: number;
  readonly packageTimeoutMs: number;
  readonly maxChars: number;
  readonly maxAnnouncementChars: number;
  readonly maxPackageBytes: number;
}

export interface ScriptUpdaterEngine {
  readonly config: ScriptUpdateConfig;
  sanitizeReleaseUrl: (raw: unknown) => string;
  normalizeUpdatePackage: (raw: unknown) => UpdatePackageMeta | null;
  normalizeUpdateManifest: (data: unknown) => UpdateManifest;
  computeUpdateInfo: (store: UpdateNoticeStore, currentVersion?: string) => UpdateInfo;
  buildRepoFileSourceUrls: (
    relPath: string,
    manual: boolean,
    options?: { includeGithubApi?: boolean; nowMs?: number },
  ) => [UpdateSourceTarget[], UpdateSourceTarget[]];
  fetchRemoteAnnouncementText: (relPath: string, manual: boolean, fetchFn?: FetchLike) => Promise<string | null>;
  fetchUpdateTier: (
    targets: UpdateSourceTarget[],
    manual: boolean,
    errors: string[],
    fetchFn?: FetchLike,
  ) => Promise<{ target: UpdateSourceTarget; manifest: UpdateManifest } | null>;
  fetchManifestWithFallback: (
    manual: boolean,
    options?: { fetchFn?: FetchLike; prevManifest?: UpdateManifest | null },
  ) => Promise<CheckUpdateResult>;
  downloadUpdatePackage: (
    pkg: UpdatePackageMeta,
    options?: {
      onProgress?: (msg: string) => void;
      fetchFn?: FetchLike;
      isDisposed?: () => boolean;
    },
  ) => Promise<{ rawText: string; source: string }>;
  extractContentVersion: (content: string) => string;
  validateUpdatedScriptJson: (
    rawText: string,
    expectedVersion: string,
    currentVersion?: string,
  ) => ValidatedScriptPackage;
  downloadUpdatedScriptFallback: (rawText: string, version: string) => void;
  installUpdatedScriptObject: (
    nextObj: Script,
    rawText: string,
    version: string,
    options?: {
      api?: ScriptTreeApiLike | null;
      downloadFallback?: (text: string, ver: string) => void;
    },
  ) => Promise<InstallScriptResult>;
  readUpdateNoticeStore: () => UpdateNoticeStore;
  writeUpdateNoticeStore: (patch: Partial<UpdateNoticeStore>) => UpdateNoticeStore;
}

export interface ScriptUpdaterState {
  store: UpdateNoticeStore;
  info: UpdateInfo;
  badgeLevel: 0 | 1 | 2;
  checking: boolean;
  applying: boolean;
  applyStatus: UpdateApplyStatus | null;
  manualBanner: UpdateBannerState | null;
  manualNoticeActive: boolean;
  disposed: boolean;
}

export interface ScriptUpdaterMessages {
  logPrefix?: string;
  toastTitle?: string;
  announcementToastTitle?: string;
  checkingBannerText?: string;
  validatingText?: (source: string, latest: string) => string;
  inplaceSuccessText?: (version: string) => string;
  reloadedSuccessText?: (version: string, fromVersion: string) => string;
  downloadFallbackText?: (version: string, reason: string) => string;
  applyErrorPrefix?: string;
  autoCheckEnabledToast?: string;
  autoCheckDisabledToast?: string;
}

export interface ScriptUpdaterControllerOptions {
  /** 返回当前是否启用自动检查更新（默认 () => true） */
  isAutoCheckEnabled?: () => boolean;
  /** 点击更新/公告 Toast 时的跳转回调 */
  onOpenUpdatePanel?: () => void;
  /** 状态变更监听（原生 DOM 脚本可在此直接触发重渲染） */
  onStateChange?: (state: ScriptUpdaterState) => void;
  /** 手动检查时是否也弹出未读公告 Toast（默认 true） */
  toastAnnouncementOnManual?: boolean;
  /** 自定义普通消息通知（默认调用 toastr） */
  notify?: (level: ScriptUpdaterToastLevel, message: string, title?: string) => void;
  /** 自定义可点击更新通知（默认调用 toastr 带 onclick） */
  notifyClickable?: (level: 'info' | 'warning', message: string, title: string, onClick: () => void) => void;
  /** 文案微调 */
  messages?: ScriptUpdaterMessages;
  /** 测试或自定义环境注入 */
  fetchFn?: FetchLike;
  scriptTreeApi?: ScriptTreeApiLike | null;
  storage?: Storage | null;
  downloadFallback?: (rawText: string, version: string) => void;
}

export interface ScriptUpdaterController {
  readonly config: ScriptUpdateConfig;
  readonly engine: ScriptUpdaterEngine;
  getState: () => ScriptUpdaterState;
  subscribe: (listener: (state: ScriptUpdaterState) => void) => () => void;
  refresh: () => ScriptUpdaterState;
  clearManualBanner: () => void;
  setManualBanner: (
    kind: UpdateBannerKind,
    text: string,
    options?: { showAction?: boolean; autoHideMs?: number },
  ) => void;
  checkForUpdates: (options?: { manual?: boolean; silent?: boolean }) => Promise<CheckUpdateResult>;
  applyOneClickUpdate: () => Promise<void>;
  ignoreCurrentUpdate: () => boolean;
  onAutoCheckChanged: (enabled: boolean, options?: { silent?: boolean; checkIfEnabled?: boolean }) => void;
  startSchedule: () => void;
  stopSchedule: () => void;
  dispose: () => void;
}
