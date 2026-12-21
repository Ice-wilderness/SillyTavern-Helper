import type {
  CheckUpdateResult,
  FetchLike,
  InstallScriptResult,
  ScriptTreeApiLike,
  ScriptUpdateConfig,
  ScriptUpdateConfigInput,
  ScriptUpdaterEngine,
  UpdateInfo,
  UpdateManifest,
  UpdateNoticeStore,
  UpdatePackageMeta,
  UpdateSourceTarget,
  ValidatedScriptPackage,
} from './types';

export const DEFAULT_SCRIPT_UPDATE_REPO = Object.freeze({
  owner: 'Ice-wilderness',
  repo: 'SillyTavern-Helper',
  branch: 'main',
});

export const DEFAULT_SCRIPT_UPDATE_LIMITS = Object.freeze({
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

const VERSION_BODY_PATTERN = '\\d{1,4}(?:\\.\\d{1,4}){1,3}[A-Za-z]?';
const UPDATE_VERSION_RX = new RegExp(`^${VERSION_BODY_PATTERN}$`);
const UPDATE_SHA256_RX = /^[a-f0-9]{64}$/i;

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeRepoDir(dir: string): string {
  return String(dir || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

/**
 * 构造标准化的脚本在线更新配置，自动补齐仓库、超时、体量上限与路径默认值。
 */
export function defineScriptUpdateConfig(input: ScriptUpdateConfigInput): ScriptUpdateConfig {
  const owner = (input.owner || DEFAULT_SCRIPT_UPDATE_REPO.owner).trim();
  const repo = (input.repo || DEFAULT_SCRIPT_UPDATE_REPO.repo).trim();
  const branch = (input.branch || DEFAULT_SCRIPT_UPDATE_REPO.branch).trim();
  const releaseDir = normalizeRepoDir(input.releaseDir || '');
  const scriptBaseName = input.scriptBaseName || input.displayName;

  const manifestPath =
    input.manifestPath || (releaseDir ? `${releaseDir}/update.json` : '');
  const packagePath =
    input.packagePath ||
    (releaseDir && input.packageFileName ? `${releaseDir}/${input.packageFileName}` : '');
  const releasePageUrl =
    input.releasePageUrl ||
    (releaseDir
      ? `https://github.com/${owner}/${repo}/tree/${branch}/${encodeRepoRelPath(releaseDir)}`
      : `https://github.com/${owner}/${repo}`);

  const versionTag = input.versionTag || `${input.scriptKey}-version`;
  const normalizedKeyUpper = input.scriptKey.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const versionMarkerPrefix = input.versionMarkerPrefix || `__${normalizedKeyUpper}_VERSION__`;
  const versionMarker = input.versionMarker || `${versionMarkerPrefix}:${input.version}__`;

  return Object.freeze({
    scriptKey: input.scriptKey,
    displayName: input.displayName,
    scriptBaseName,
    scriptName: `${scriptBaseName} v${input.version}`,
    version: input.version,
    expectedScriptId: input.scriptId,
    devScriptId: input.devScriptId || '',
    legacyScriptIds: Object.freeze([...(input.legacyScriptIds || [])]),
    owner,
    repo,
    branch,
    manifestPath,
    packagePath,
    releasePageUrl,
    storageKey: input.storageKey || `${input.scriptKey}:update-notice:v1`,
    versionTag,
    versionMarkerPrefix,
    versionMarker,
    versionConstName: input.versionConstName || '',
    downloadFilePrefix: input.downloadFilePrefix || `${input.displayName}-酒馆脚本`,
    releaseNotes: Object.freeze([...(input.releaseNotes || [])]),
    checkIntervalMs: input.checkIntervalMs ?? DEFAULT_SCRIPT_UPDATE_LIMITS.checkIntervalMs,
    tickMs: input.tickMs ?? DEFAULT_SCRIPT_UPDATE_LIMITS.tickMs,
    firstCheckDelayMs: input.firstCheckDelayMs ?? DEFAULT_SCRIPT_UPDATE_LIMITS.firstCheckDelayMs,
    requestTimeoutMs: input.requestTimeoutMs ?? DEFAULT_SCRIPT_UPDATE_LIMITS.requestTimeoutMs,
    announcementTimeoutMs: input.announcementTimeoutMs ?? DEFAULT_SCRIPT_UPDATE_LIMITS.announcementTimeoutMs,
    packageTimeoutMs: input.packageTimeoutMs ?? DEFAULT_SCRIPT_UPDATE_LIMITS.packageTimeoutMs,
    maxChars: input.maxChars ?? DEFAULT_SCRIPT_UPDATE_LIMITS.maxChars,
    maxAnnouncementChars: input.maxAnnouncementChars ?? DEFAULT_SCRIPT_UPDATE_LIMITS.maxAnnouncementChars,
    maxPackageBytes: input.maxPackageBytes ?? DEFAULT_SCRIPT_UPDATE_LIMITS.maxPackageBytes,
  });
}

// ==================== 版本比较 ====================

/**
 * 比较语义版本号（支持 '1.2.9' vs '1.2.10' 及尾缀字母如 '1.1.0' < '1.1.0b'）
 * 返回 1 (a > b) / 0 (a === b) / -1 (a < b)
 */
export function compareScriptVersions(a: string, b: string): -1 | 0 | 1 {
  const parseVer = (v: string) => {
    const s = String(v ?? '').trim();
    const nums = s
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map(Number);
    const suffixM = s.match(/[0-9]([a-zA-Z]+)$/);
    return { nums, suffix: suffixM ? suffixM[1].toLowerCase() : '' };
  };
  const pa = parseVer(a);
  const pb = parseVer(b);
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa.nums[i] || 0;
    const y = pb.nums[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  if (pa.suffix !== pb.suffix) {
    if (!pa.suffix) return -1;
    if (!pb.suffix) return 1;
    return pa.suffix > pb.suffix ? 1 : -1;
  }
  return 0;
}

// ==================== SHA-256（WebCrypto 优先 + 纯 JS 局域网 HTTP 兜底） ====================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function sha256Compress(state: Uint32Array, block: Uint8Array, offset: number, w: Uint32Array): void {
  for (let i = 0; i < 16; i += 1) {
    const j = offset + i * 4;
    w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
  }
  for (let i = 16; i < 64; i += 1) {
    const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
    const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }
  let a = state[0];
  let b = state[1];
  let c = state[2];
  let d = state[3];
  let e = state[4];
  let f = state[5];
  let g = state[6];
  let h = state[7];

  for (let i = 0; i < 64; i += 1) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

export function sha256BytesPure(bytes: Uint8Array): Uint8Array {
  const state = new Uint32Array(SHA256_H0);
  const w = new Uint32Array(64);
  const len = bytes.length;
  let off = 0;
  while (off + 64 <= len) {
    sha256Compress(state, bytes, off, w);
    off += 64;
  }
  const rem = len - off;
  const padLen = rem < 56 ? 64 : 128;
  const tail = new Uint8Array(padLen);
  if (rem > 0) tail.set(bytes.subarray(off), 0);
  tail[rem] = 0x80;
  const bitHi = Math.floor(len / 0x20000000);
  const bitLo = (len << 3) >>> 0;
  const dv = new DataView(tail.buffer);
  dv.setUint32(padLen - 8, bitHi, false);
  dv.setUint32(padLen - 4, bitLo, false);
  sha256Compress(state, tail, 0, w);
  if (padLen === 128) sha256Compress(state, tail, 64, w);
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) odv.setUint32(i * 4, state[i], false);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function sha256HexPure(bytes: Uint8Array): string {
  return bytesToHex(sha256BytesPure(bytes));
}

export async function sha256HexAsync(bytes: Uint8Array): Promise<string> {
  const subtle =
    typeof globalThis !== 'undefined' &&
    (globalThis as { isSecureContext?: boolean }).isSecureContext !== false &&
    globalThis.crypto?.subtle
      ? globalThis.crypto.subtle
      : null;
  if (subtle) {
    try {
      const digest = await subtle.digest('SHA-256', bytes as BufferSource);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      // 局域网非安全上下文下回退至纯 JS 实现
    }
  }
  return sha256HexPure(bytes);
}

// ==================== 文本、路径与通用展示工具 ====================

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    const isAllowedControl = code === 0x09 || code === 0x0a || code === 0x0d;
    const isForbiddenControl = (code <= 0x1f && !isAllowedControl) || code === 0x7f;
    if (!isForbiddenControl) {
      out += input[i];
    }
  }
  return out;
}

function hasControlChar(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function sanitizeUpdateText(value: unknown, max: number): string {
  return stripControlChars(String(value ?? '').replace(/\r\n?/g, '\n'))
    .trim()
    .slice(0, max);
}

export function sanitizeUpdateRelPath(raw: unknown, extRx?: RegExp): string {
  const s = String(raw || '')
    .trim()
    .replace(/\\/g, '/');
  if (!s || s.length > 200 || s.startsWith('/') || s.includes('..') || s.includes('//')) {
    return '';
  }
  if (hasControlChar(s) || /[?#%<>:"|*]/.test(s)) {
    return '';
  }
  if (extRx && !extRx.test(s)) {
    return '';
  }
  return s;
}

export function encodeRepoRelPath(relPath: string): string {
  return relPath
    .replace(/^\/+/, '')
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

export function decodeBase64Utf8Text(b64: string): string {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export function getEffectiveAnnouncement(manifest: UpdateManifest | null): string {
  if (!manifest) return '';
  const a = String(manifest.notice || '').trim();
  const b = String(manifest.announcementText || '').trim();
  if (a && b) {
    if (a === b || b.includes(a)) return b;
    if (a.includes(b)) return a;
    return `${a}\n\n${b}`;
  }
  return a || b;
}

/**
 * 0 = 无标记，1 = 有新版，2 = 当前版本低于 minSafe（红点紧急提醒）
 */
export function getUpdateBadgeLevel(
  info: UpdateInfo,
  autoCheckEnabled: boolean,
  manualNoticeActive = false,
): 0 | 1 | 2 {
  const allowShow = autoCheckEnabled || manualNoticeActive;
  if (!allowShow) return 0;
  if (info.urgent) return 2;
  return info.hasNewer && !info.ignored ? 1 : 0;
}

export function scriptTreeContainsId(trees: ScriptTree[] | null | undefined, idSet: Set<string>): boolean {
  if (!Array.isArray(trees)) return false;
  for (const item of trees) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'script' && idSet.has(item.id)) return true;
    if (item.type === 'folder' && Array.isArray(item.scripts) && scriptTreeContainsId(item.scripts, idSet)) {
      return true;
    }
  }
  return false;
}

export function resolveScriptTreeApi(): ScriptTreeApiLike | null {
  const bindHost = (host: Record<string, unknown> | null | undefined): ScriptTreeApiLike | null => {
    if (!host) return null;
    if (typeof host.getScriptTrees !== 'function' || typeof host.updateScriptTreesWith !== 'function') {
      return null;
    }
    const getTrees = (host.getScriptTrees as ScriptTreeApiLike['getTrees']).bind(host);
    const updateTrees = (host.updateScriptTreesWith as ScriptTreeApiLike['updateTrees']).bind(host);
    const getId =
      typeof host.getScriptId === 'function'
        ? () => String((host.getScriptId as () => string).call(host) || '')
        : undefined;
    return { getTrees, updateTrees, getId };
  };

  if (typeof getScriptTrees === 'function' && typeof updateScriptTreesWith === 'function') {
    return {
      getTrees: opt => getScriptTrees(opt),
      updateTrees: (updater, opt) => updateScriptTreesWith(updater, opt),
      getId: typeof getScriptId === 'function' ? () => getScriptId() : undefined,
    };
  }

  if (typeof TavernHelper !== 'undefined') {
    const localPair = bindHost(TavernHelper as unknown as Record<string, unknown>);
    if (localPair) return localPair;
  }

  if (typeof window !== 'undefined') {
    const candidates: Array<Window | null> = [];
    for (const w of [window.parent, window.top, window]) {
      try {
        if (w && !candidates.includes(w)) candidates.push(w);
      } catch {
        // 忽略跨源访问异常
      }
    }
    for (const win of candidates) {
      try {
        const wRec = win as unknown as Record<string, unknown> & { TavernHelper?: Record<string, unknown> };
        const pair = bindHost(wRec?.TavernHelper) || bindHost(wRec);
        if (pair) return pair;
      } catch {
        // 忽略跨上下文访问异常
      }
    }
  }

  return null;
}

export function formatUpdateTime(ts?: number): string {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatAnnouncementSnippet(text: string): string {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const firstLine =
    clean
      .split('\n')
      .map(s => s.trim())
      .find(Boolean) || clean;
  const isLong = clean.includes('\n') || firstLine.length > 120;
  const head = firstLine.slice(0, 120);
  return isLong ? `${head}…（点击查看完整公告）` : head;
}

export function escapeHtmlText(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==================== 内部网络与存储辅助 ====================

function getDefaultFetchFn(): FetchLike {
  if (typeof fetch === 'function') {
    return (input, init) => fetch(input, init);
  }
  throw new Error('当前环境缺少 fetch');
}

async function fetchRawWithTimeout(
  target: UpdateSourceTarget,
  manual: boolean,
  timeoutMs: number,
  fetchFn: FetchLike,
): Promise<{ res: Response; cleanup: () => void; ctrl: AbortController | null }> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl
    ? setTimeout(() => {
        try {
          ctrl.abort();
        } catch {
          // 忽略取消异常
        }
      }, timeoutMs)
    : null;

  try {
    const res = await fetchFn(target.url, {
      method: 'GET',
      cache: manual ? 'no-store' : 'no-cache',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    if (!res || !res.ok) {
      const code = res?.status || 'ERR';
      throw new Error(code === 403 || code === 429 ? `HTTP ${code}（请求太频繁）` : `HTTP ${code}`);
    }
    return {
      res,
      cleanup: () => {
        if (timer !== null) clearTimeout(timer);
      },
      ctrl,
    };
  } catch (err: unknown) {
    if (timer !== null) clearTimeout(timer);
    const e = err as { name?: string; message?: string };
    if (ctrl?.signal?.aborted || e?.name === 'AbortError') throw new Error('超时', { cause: err });
    if (e?.name === 'TypeError') throw new Error('连不上', { cause: err });
    throw err;
  }
}

function getDefaultStorage(): Storage | null {
  try {
    const win = (typeof window !== 'undefined' ? window.parent || window : null) as Window | null;
    return win?.localStorage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  } catch {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  }
}

// ==================== 配置绑定的更新引擎工厂 ====================

export function createScriptUpdaterEngine(
  config: ScriptUpdateConfig,
  runtime?: { storage?: Storage | null },
): ScriptUpdaterEngine {
  const customHeaderRx = config.versionTag
    ? new RegExp(`@${escapeRegExp(config.versionTag)}\\s+(${VERSION_BODY_PATTERN})`, 'i')
    : null;
  const genericHeaderRx = new RegExp(`@script-version\\s+(${VERSION_BODY_PATTERN})`, 'i');
  const customMarkerRx = config.versionMarkerPrefix
    ? new RegExp(`${escapeRegExp(config.versionMarkerPrefix)}:(${VERSION_BODY_PATTERN})__`)
    : null;
  const genericMarkerRx = new RegExp(`__SCRIPT_VERSION__:(${VERSION_BODY_PATTERN})__`);
  const customConstRx = config.versionConstName
    ? new RegExp(`${escapeRegExp(config.versionConstName)}\\s*=\\s*['"]([^'"]+)['"]`)
    : null;

  const getStorage = (): Storage | null =>
    runtime && 'storage' in runtime ? (runtime.storage ?? null) : getDefaultStorage();

  /**
   * 跳转发布页仅信任 github.com，避免清单异常时跳转到不明站点
   */
  function sanitizeReleaseUrl(raw: unknown): string {
    try {
      const u = new URL(String(raw || '').trim());
      const host = u.hostname.toLowerCase();
      if (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        (host === 'github.com' || host.endsWith('.github.com'))
      ) {
        return u.href;
      }
    } catch {
      // 回退至默认发布页地址
    }
    return config.releasePageUrl;
  }

  function normalizeUpdatePackage(raw: unknown): UpdatePackageMeta | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rec = raw as Record<string, unknown>;
    const relPath = sanitizeUpdateRelPath(rec.path, /\.json$/i);
    const size = Number(rec.size);
    const sha256 = String(rec.sha256 || '')
      .trim()
      .toLowerCase();
    if (!relPath) return null;
    if (!Number.isInteger(size) || size < 100 || size > config.maxPackageBytes) return null;
    if (!UPDATE_SHA256_RX.test(sha256)) return null;
    return { path: relPath, size, sha256 };
  }

  function normalizeUpdateManifest(data: unknown): UpdateManifest {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('update.json 格式无效');
    }
    const rec = data as Record<string, unknown>;
    const latest = sanitizeUpdateText(rec.latest, 20);
    if (!UPDATE_VERSION_RX.test(latest)) {
      throw new Error('update.json 缺少合法的 latest 版本号');
    }
    const minSafe = sanitizeUpdateText(rec.minSafe, 20);
    const notesSrc = Array.isArray(rec.notes)
      ? rec.notes
      : typeof rec.notes === 'string'
        ? [rec.notes]
        : [];
    const announcementPath = sanitizeUpdateRelPath(rec.announcementPath, /\.(?:txt|md)$/i);
    const announcementText =
      typeof rec.announcementText === 'string'
        ? sanitizeUpdateText(rec.announcementText, config.maxAnnouncementChars)
        : '';

    return {
      latest,
      url: sanitizeReleaseUrl(rec.url),
      notes: notesSrc
        .map(n => (typeof n === 'string' ? sanitizeUpdateText(n, 400) : ''))
        .filter(Boolean)
        .slice(0, 30),
      minSafe: UPDATE_VERSION_RX.test(minSafe) ? minSafe : '',
      notice:
        typeof rec.notice === 'string'
          ? sanitizeUpdateText(rec.notice, config.maxAnnouncementChars)
          : '',
      announcementPath,
      announcementText,
      package: normalizeUpdatePackage(rec.package),
    };
  }

  function computeUpdateInfo(
    store: UpdateNoticeStore,
    currentVersion: string = config.version,
  ): UpdateInfo {
    let manifest: UpdateManifest | null = null;
    try {
      if (store.manifest) {
        manifest = normalizeUpdateManifest(store.manifest);
      }
    } catch {
      manifest = null;
    }
    const hasNewer = Boolean(manifest && compareScriptVersions(manifest.latest, currentVersion) > 0);
    const urgent = Boolean(
      hasNewer && manifest?.minSafe && compareScriptVersions(currentVersion, manifest.minSafe) < 0,
    );
    const ignored = Boolean(
      hasNewer &&
        !urgent &&
        store.ignoredVersion &&
        manifest &&
        compareScriptVersions(store.ignoredVersion, manifest.latest) >= 0,
    );
    const announcement = getEffectiveAnnouncement(manifest);
    return { store, manifest, hasNewer, urgent, ignored, announcement };
  }

  function buildRepoFileSourceUrls(
    relPath: string,
    manual: boolean,
    options?: { includeGithubApi?: boolean; nowMs?: number },
  ): [UpdateSourceTarget[], UpdateSourceTarget[]] {
    const gh = `${config.owner}/${config.repo}`;
    const encodedPath = encodeRepoRelPath(relPath);
    const now = options?.nowMs ?? Date.now();
    const stamp = manual ? now : Math.floor(now / config.checkIntervalMs);
    const includeGithubApi = options?.includeGithubApi !== false;

    const tier1: UpdateSourceTarget[] = [
      {
        source: 'GitHub Raw',
        url: `https://raw.githubusercontent.com/${gh}/${config.branch}/${encodedPath}?t=${stamp}`,
      },
    ];
    if (includeGithubApi) {
      tier1.push({
        source: 'GitHub API',
        url: `https://api.github.com/repos/${gh}/contents/${encodedPath}?ref=${config.branch}&t=${stamp}`,
        githubApi: true,
      });
    }

    const tier2: UpdateSourceTarget[] = [
      { source: 'jsDelivr', url: `https://cdn.jsdelivr.net/gh/${gh}@${config.branch}/${encodedPath}` },
      { source: 'jsDelivr Fastly', url: `https://fastly.jsdelivr.net/gh/${gh}@${config.branch}/${encodedPath}` },
      { source: 'jsDelivr TestingCF', url: `https://testingcf.jsdelivr.net/gh/${gh}@${config.branch}/${encodedPath}` },
    ];

    return [tier1, tier2];
  }

  async function fetchManifestFromTarget(
    target: UpdateSourceTarget,
    manual: boolean,
    fetchFn: FetchLike,
  ): Promise<UpdateManifest> {
    const { res, cleanup, ctrl } = await fetchRawWithTimeout(
      target,
      manual,
      config.requestTimeoutMs,
      fetchFn,
    );
    try {
      const text = await res.text();
      if (text.length > config.maxChars) throw new Error('文件过大');
      let data = JSON.parse(text) as Record<string, unknown>;
      if (target.githubApi && data && typeof data.content === 'string' && data.encoding === 'base64') {
        data = JSON.parse(decodeBase64Utf8Text(data.content)) as Record<string, unknown>;
      }
      return normalizeUpdateManifest(data);
    } catch (err: unknown) {
      const e = err as { name?: string };
      if (ctrl?.signal?.aborted || e?.name === 'AbortError') throw new Error('超时', { cause: err });
      if (e?.name === 'TypeError') throw new Error('连不上', { cause: err });
      throw err;
    } finally {
      cleanup();
    }
  }

  async function fetchRemoteTextFromTarget(
    target: UpdateSourceTarget,
    manual: boolean,
    fetchFn: FetchLike,
  ): Promise<string> {
    const { res, cleanup, ctrl } = await fetchRawWithTimeout(
      target,
      manual,
      config.announcementTimeoutMs,
      fetchFn,
    );
    try {
      const text = await res.text();
      if (text.length > config.maxChars) throw new Error('公告文件过大');
      if (target.githubApi) {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed && typeof parsed.content === 'string' && parsed.encoding === 'base64') {
          return decodeBase64Utf8Text(parsed.content);
        }
        throw new Error('GitHub API 返回异常');
      }
      return text;
    } catch (err: unknown) {
      const e = err as { name?: string };
      if (ctrl?.signal?.aborted || e?.name === 'AbortError') throw new Error('超时', { cause: err });
      if (e?.name === 'TypeError') throw new Error('连不上', { cause: err });
      throw err;
    } finally {
      cleanup();
    }
  }

  async function fetchRemoteAnnouncementText(
    relPath: string,
    manual: boolean,
    fetchFn: FetchLike = getDefaultFetchFn(),
  ): Promise<string | null> {
    const cleanPath = sanitizeUpdateRelPath(relPath, /\.(?:txt|md)$/i);
    if (!cleanPath) return '';
    const tiers = buildRepoFileSourceUrls(cleanPath, manual, { includeGithubApi: true });
    for (const tier of tiers) {
      const settled = await Promise.all(
        tier.map(target =>
          fetchRemoteTextFromTarget(target, manual, fetchFn)
            .then(text => ({ ok: true, text: sanitizeUpdateText(text, config.maxAnnouncementChars) }))
            .catch(() => null),
        ),
      );
      for (const item of settled) {
        if (item?.ok) return item.text;
      }
    }
    return null;
  }

  /**
   * 同一批次并发请求，返回版本号最高的结果（同版本号优先 GitHub API，避开 CDN 缓存延迟）
   */
  async function fetchUpdateTier(
    targets: UpdateSourceTarget[],
    manual: boolean,
    errors: string[],
    fetchFn: FetchLike = getDefaultFetchFn(),
  ): Promise<{ target: UpdateSourceTarget; manifest: UpdateManifest } | null> {
    const settled = await Promise.all(
      targets.map(target =>
        fetchManifestFromTarget(target, manual, fetchFn)
          .then(manifest => ({ target, manifest }))
          .catch(err => {
            errors.push(`${target.source}：${(err as Error)?.message || String(err)}`);
            return null;
          }),
      ),
    );

    let best: { target: UpdateSourceTarget; manifest: UpdateManifest } | null = null;
    for (const item of settled) {
      if (!item) continue;
      if (!best) {
        best = item;
        continue;
      }
      const cmp = compareScriptVersions(item.manifest.latest, best.manifest.latest);
      if (cmp > 0 || (cmp === 0 && item.target.githubApi && !best.target.githubApi)) {
        best = item;
      }
    }
    return best;
  }

  async function fetchManifestWithFallback(
    manual: boolean,
    options?: { fetchFn?: FetchLike; prevManifest?: UpdateManifest | null },
  ): Promise<CheckUpdateResult> {
    const fetchFn = options?.fetchFn ?? getDefaultFetchFn();
    const errors: string[] = [];
    const tiers = buildRepoFileSourceUrls(config.manifestPath, manual, {
      includeGithubApi: true,
    });

    for (const tier of tiers) {
      const best = await fetchUpdateTier(tier, manual, errors, fetchFn);
      if (!best) continue;
      const manifest: UpdateManifest = { ...best.manifest };
      if (manifest.announcementPath) {
        const remoteAnn = await fetchRemoteAnnouncementText(manifest.announcementPath, manual, fetchFn);
        if (typeof remoteAnn === 'string') {
          manifest.announcementText = remoteAnn;
        } else if (
          options?.prevManifest &&
          options.prevManifest.announcementPath === manifest.announcementPath &&
          typeof options.prevManifest.announcementText === 'string'
        ) {
          manifest.announcementText = sanitizeUpdateText(
            options.prevManifest.announcementText,
            config.maxAnnouncementChars,
          );
        }
      }
      return { ok: true, source: best.target.source, manifest, errors };
    }

    return { ok: false, errors };
  }

  async function downloadUpdatePackage(
    pkg: UpdatePackageMeta,
    options?: {
      onProgress?: (msg: string) => void;
      fetchFn?: FetchLike;
      isDisposed?: () => boolean;
    },
  ): Promise<{ rawText: string; source: string }> {
    const fetchFn = options?.fetchFn ?? getDefaultFetchFn();
    const tiers = buildRepoFileSourceUrls(pkg.path, true, { includeGithubApi: false });
    const errors: string[] = [];

    for (const tier of tiers) {
      for (const target of tier) {
        if (options?.isDisposed?.()) throw new Error('脚本已卸载');
        options?.onProgress?.(`正在从 ${target.source} 下载更新包…`);
        try {
          const { res, cleanup, ctrl } = await fetchRawWithTimeout(
            target,
            true,
            config.packageTimeoutMs,
            fetchFn,
          );
          try {
            const ab = await res.arrayBuffer();
            const bytes = new Uint8Array(ab);
            if (bytes.length !== pkg.size) {
              throw new Error(`文件大小不匹配（期望 ${pkg.size}，实际 ${bytes.length}）`);
            }
            const hash = await sha256HexAsync(bytes);
            if (hash !== pkg.sha256) {
              throw new Error('SHA-256 完整性校验失败');
            }
            const rawText = new TextDecoder('utf-8').decode(bytes);
            return { rawText, source: target.source };
          } catch (err: unknown) {
            const e = err as { name?: string };
            if (ctrl?.signal?.aborted || e?.name === 'AbortError') throw new Error('下载超时', { cause: err });
            throw err;
          } finally {
            cleanup();
          }
        } catch (err: unknown) {
          errors.push(`${target.source}：${(err as Error)?.message || String(err)}`);
        }
      }
    }

    throw new Error(`更新包下载失败（${errors.slice(0, 4).join('；')}）`);
  }

  function extractContentVersion(content: string): string {
    const headerMatch = customHeaderRx?.exec(content) ?? genericHeaderRx.exec(content);
    if (headerMatch?.[1]) return headerMatch[1];
    const markerMatch = customMarkerRx?.exec(content) ?? genericMarkerRx.exec(content);
    if (markerMatch?.[1]) return markerMatch[1];
    const constMatch = customConstRx?.exec(content);
    if (constMatch?.[1]) return constMatch[1];
    return '';
  }

  function validateUpdatedScriptJson(
    rawText: string,
    expectedVersion: string,
    currentVersion: string = config.version,
  ): ValidatedScriptPackage {
    let obj: unknown;
    try {
      obj = JSON.parse(rawText);
    } catch (err) {
      throw new Error('更新包内容不是合法 JSON', { cause: err });
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('更新包脚本结构无效');
    }
    const rec = obj as Partial<Script>;
    if (rec.type !== 'script') {
      throw new Error(`脚本类型不匹配（期望 script，实际 ${String(rec.type || '')}）`);
    }
    if (rec.id !== config.expectedScriptId) {
      throw new Error(`脚本 ID 校验失败（不是${config.displayName}正式版更新包）`);
    }
    if (typeof rec.content !== 'string' || rec.content.length < 1000) {
      throw new Error('脚本正文异常为空或过短');
    }

    const nameVer = String(rec.name || '').match(new RegExp(`v(${VERSION_BODY_PATTERN})`, 'i'))?.[1] || '';
    const contentVer = extractContentVersion(rec.content);
    if (!nameVer || !contentVer || nameVer !== contentVer) {
      throw new Error('更新包内的脚本版本号不一致');
    }
    if (expectedVersion && compareScriptVersions(contentVer, expectedVersion) !== 0) {
      throw new Error(`更新包版本（v${contentVer}）与清单声明（v${expectedVersion}）不一致`);
    }
    if (compareScriptVersions(contentVer, currentVersion) <= 0) {
      throw new Error(`更新包版本（v${contentVer}）不高于当前版本（v${currentVersion}），已拦截防降级`);
    }

    return { obj: rec as Script, version: contentVer };
  }

  function downloadUpdatedScriptFallback(rawText: string, version: string): void {
    const hostDoc = (window.parent?.document || document) as Document;
    const blob = new Blob([rawText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = hostDoc.createElement('a');
    a.href = url;
    a.download = `${config.downloadFilePrefix}_v${version}.json`;
    a.style.display = 'none';
    (hostDoc.body || hostDoc.documentElement).appendChild(a);
    try {
      a.click();
    } finally {
      setTimeout(() => {
        try {
          a.remove();
        } catch {
          // 忽略清理异常
        }
        try {
          URL.revokeObjectURL(url);
        } catch {
          // 忽略释放异常
        }
      }, 3000);
    }
  }

  /**
   * 原地无损覆写当前脚本节点（保留用户 data 与 button 可见性设置）；
   * 若当前是本地开发监听版或缺少覆写 API，则安全回退为导出新版 JSON 文件。
   */
  async function installUpdatedScriptObject(
    nextObj: Script,
    rawText: string,
    version: string,
    options?: {
      api?: ScriptTreeApiLike | null;
      downloadFallback?: (text: string, ver: string) => void;
    },
  ): Promise<InstallScriptResult> {
    const api = options && 'api' in options ? options.api : resolveScriptTreeApi();
    const fallback = options?.downloadFallback ?? downloadUpdatedScriptFallback;

    let runtimeId = '';
    if (api?.getId) {
      try {
        runtimeId = String(api.getId() || '').trim();
      } catch {
        runtimeId = '';
      }
    }

    // 保护本地开发实时监听脚本不被生产包覆盖
    if (config.devScriptId && runtimeId === config.devScriptId) {
      fallback(rawText, version);
      return { mode: 'download', reason: '当前运行的是本地开发实时监听版，为避免覆盖开发配置已改为导出文件' };
    }

    const targetIds = new Set<string>([config.expectedScriptId, ...config.legacyScriptIds]);
    if (runtimeId) targetIds.add(runtimeId);

    if (api) {
      const scopes: Array<'global' | 'preset' | 'character'> = ['global', 'preset', 'character'];
      for (const scope of scopes) {
        let trees: ScriptTree[];
        try {
          trees = await api.getTrees({ type: scope });
        } catch {
          continue;
        }
        if (!scriptTreeContainsId(trees, targetIds)) continue;

        await api.updateTrees(
          currentTrees => {
            let replaced = false;
            const walk = (list: ScriptTree[]): ScriptTree[] => {
              if (!Array.isArray(list)) return list;
              return list.map(item => {
                if (!item || typeof item !== 'object') return item;
                if (item.type === 'folder' && Array.isArray(item.scripts)) {
                  return { ...item, scripts: walk(item.scripts) as Script[] };
                }
                if (item.type === 'script' && targetIds.has(item.id)) {
                  replaced = true;
                  const prevData =
                    item.data && typeof item.data === 'object' && !Array.isArray(item.data) ? item.data : {};
                  const nextData =
                    nextObj.data && typeof nextObj.data === 'object' && !Array.isArray(nextObj.data)
                      ? nextObj.data
                      : {};
                  const mergedData = Object.keys(nextData).length > 0 ? { ...nextData, ...prevData } : prevData;

                  // 完整保留用户原有的 button 开关与按钮可见性设置，防止升级后恢复用户隐藏的按钮
                  const preservedButton =
                    item.button && typeof item.button === 'object' ? item.button : nextObj.button;

                  return {
                    ...item,
                    name: nextObj.name,
                    content: nextObj.content,
                    info: typeof nextObj.info === 'string' ? nextObj.info : item.info || '',
                    ...(preservedButton ? { button: preservedButton } : {}),
                    data: mergedData,
                  };
                }
                return item;
              });
            };

            const updated = walk(currentTrees);
            if (!replaced) throw new Error(`未能在脚本列表中定位${config.displayName}脚本节点`);
            return updated;
          },
          { type: scope },
        );

        return { mode: 'inplace', scope };
      }
    }

    fallback(rawText, version);
    return {
      mode: 'download',
      reason: api ? '未在全局/预设/角色卡脚本中找到自身节点' : '当前酒馆助手版本未提供自动覆写接口',
    };
  }

  function readUpdateNoticeStore(): UpdateNoticeStore {
    try {
      const raw = getStorage()?.getItem(config.storageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as UpdateNoticeStore)
        : {};
    } catch {
      return {};
    }
  }

  function writeUpdateNoticeStore(patch: Partial<UpdateNoticeStore>): UpdateNoticeStore {
    const next: UpdateNoticeStore = { ...readUpdateNoticeStore(), ...patch };
    try {
      getStorage()?.setItem(config.storageKey, JSON.stringify(next));
    } catch {
      // 忽略隐私模式或配额异常
    }
    return next;
  }

  return {
    config,
    sanitizeReleaseUrl,
    normalizeUpdatePackage,
    normalizeUpdateManifest,
    computeUpdateInfo,
    buildRepoFileSourceUrls,
    fetchRemoteAnnouncementText,
    fetchUpdateTier,
    fetchManifestWithFallback,
    downloadUpdatePackage,
    extractContentVersion,
    validateUpdatedScriptJson,
    downloadUpdatedScriptFallback,
    installUpdatedScriptObject,
    readUpdateNoticeStore,
    writeUpdateNoticeStore,
  };
}
