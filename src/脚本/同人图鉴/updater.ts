import { createScriptUpdaterEngine } from '@util/script-updater';
import { FANWORK_UPDATE_CONFIG } from './version';

export {
  bytesToHex,
  compareScriptVersions,
  decodeBase64Utf8Text,
  encodeRepoRelPath,
  escapeHtmlText,
  formatAnnouncementSnippet,
  formatUpdateTime,
  getEffectiveAnnouncement,
  getUpdateBadgeLevel,
  resolveScriptTreeApi,
  sanitizeUpdateRelPath,
  sanitizeUpdateText,
  scriptTreeContainsId,
  sha256BytesPure,
  sha256HexAsync,
  sha256HexPure,
} from '@util/script-updater';
export type {
  CheckUpdateResult,
  FetchLike,
  InstallScriptResult,
  ScriptTreeApiLike,
  UpdateInfo,
  UpdateManifest,
  UpdateNoticeStore,
  UpdatePackageMeta,
  UpdateSourceTarget,
  ValidatedScriptPackage,
} from '@util/script-updater';

export const UPDATE_NOTICE_STORAGE_KEY = FANWORK_UPDATE_CONFIG.storageKey;

export const fanworkUpdaterEngine = createScriptUpdaterEngine(FANWORK_UPDATE_CONFIG);

export const {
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
} = fanworkUpdaterEngine;
