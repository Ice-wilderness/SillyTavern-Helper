import {
  compareScriptVersions,
  createScriptUpdaterEngine,
  escapeHtmlText,
  formatAnnouncementSnippet,
  getUpdateBadgeLevel,
  sha256HexPure,
} from './core';
import type {
  CheckUpdateResult,
  ScriptUpdateConfig,
  ScriptUpdaterController,
  ScriptUpdaterControllerOptions,
  ScriptUpdaterState,
  ScriptUpdaterToastLevel,
  UpdateApplyStatus,
  UpdateBannerKind,
  UpdateBannerState,
  UpdateInfo,
  UpdateNoticeStore,
} from './types';

type ToastrLike = typeof toastr;

function resolveGlobalToastr(): ToastrLike | null {
  try {
    const hostWin = (typeof window !== 'undefined' ? window.parent || window : null) as
      | (Window & { toastr?: ToastrLike })
      | null;
    if (hostWin?.toastr) return hostWin.toastr;
  } catch {
    // 忽略跨上下文访问异常
  }
  if (typeof toastr !== 'undefined') return toastr;
  return null;
}

function defaultNotify(level: ScriptUpdaterToastLevel, message: string, title?: string): void {
  const t = resolveGlobalToastr();
  if (!t || typeof t[level] !== 'function') return;
  try {
    if (title) {
      t[level](message, title);
    } else {
      t[level](message);
    }
  } catch {
    // 忽略通知异常
  }
}

function defaultNotifyClickable(
  level: 'info' | 'warning',
  message: string,
  title: string,
  onClick: () => void,
): void {
  const t = resolveGlobalToastr();
  if (!t || typeof t[level] !== 'function') return;
  try {
    t[level](escapeHtmlText(message), escapeHtmlText(title), {
      escapeHtml: false,
      closeButton: true,
      timeOut: 15000,
      extendedTimeOut: 5000,
      onclick: () => {
        onClick();
      },
    });
  } catch {
    try {
      t[level](message, title);
    } catch {
      // 忽略通知异常
    }
  }
}

/**
 * 框架无关的脚本自动更新控制器：
 * 统一封装定时轮询、跨标签页节流、多源清单检查、公告/新版/基线 Toast 去重与免口令一键原地无损更新。
 */
export function createScriptUpdaterController(
  config: ScriptUpdateConfig,
  options: ScriptUpdaterControllerOptions = {},
): ScriptUpdaterController {
  const engine = createScriptUpdaterEngine(
    config,
    'storage' in options ? { storage: options.storage } : undefined,
  );
  const messages = options.messages || {};
  const logPrefix = messages.logPrefix || `[${config.displayName}]`;
  const toastTitle = messages.toastTitle || config.scriptName;
  const announcementToastTitle = messages.announcementToastTitle || `${config.scriptName} · 更新公告`;
  const toastAnnouncementOnManual = options.toastAnnouncementOnManual !== false;

  const isAutoCheckEnabled = () => (options.isAutoCheckEnabled ? Boolean(options.isAutoCheckEnabled()) : true);
  const notify = (level: ScriptUpdaterToastLevel, message: string, title?: string) => {
    if (options.notify) {
      options.notify(level, message, title);
      return;
    }
    defaultNotify(level, message, title);
  };
  const notifyClickable = (level: 'info' | 'warning', message: string, title: string) => {
    const onClick = () => {
      options.onOpenUpdatePanel?.();
    };
    if (options.notifyClickable) {
      options.notifyClickable(level, message, title, onClick);
      return;
    }
    defaultNotifyClickable(level, message, title, onClick);
  };

  let storeSnap: UpdateNoticeStore = engine.readUpdateNoticeStore();
  let checking = false;
  let applying = false;
  let applyStatus: UpdateApplyStatus | null = null;
  let manualBanner: UpdateBannerState | null = null;
  let manualNoticeActive = false;
  let disposed = false;
  let urgentToasted = false;

  let firstTimer: ReturnType<typeof setTimeout> | null = null;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;
  let manualBannerTimer: ReturnType<typeof setTimeout> | null = null;
  let inflightCheckPromise: Promise<CheckUpdateResult> | null = null;

  const listeners = new Set<(state: ScriptUpdaterState) => void>();

  function buildState(): ScriptUpdaterState {
    const info = engine.computeUpdateInfo(storeSnap, config.version);
    const badgeLevel = getUpdateBadgeLevel(info, isAutoCheckEnabled(), manualNoticeActive);
    return {
      store: storeSnap,
      info,
      badgeLevel,
      checking,
      applying,
      applyStatus,
      manualBanner,
      manualNoticeActive,
      disposed,
    };
  }

  function emit(): ScriptUpdaterState {
    const state = buildState();
    options.onStateChange?.(state);
    for (const listener of listeners) {
      try {
        listener(state);
      } catch (err) {
        console.warn(`${logPrefix} 更新状态监听回调异常:`, err);
      }
    }
    return state;
  }

  function refresh(): ScriptUpdaterState {
    storeSnap = engine.readUpdateNoticeStore();
    return emit();
  }

  function clearManualBanner(): void {
    if (manualBannerTimer !== null) {
      clearTimeout(manualBannerTimer);
      manualBannerTimer = null;
    }
    manualBanner = null;
    emit();
  }

  function setManualBanner(
    kind: UpdateBannerKind,
    text: string,
    bannerOptions?: { showAction?: boolean; autoHideMs?: number },
  ): void {
    if (manualBannerTimer !== null) {
      clearTimeout(manualBannerTimer);
      manualBannerTimer = null;
    }
    const cleanText = String(text || '');
    manualBanner = cleanText
      ? {
          kind,
          text: cleanText,
          showAction: Boolean(bannerOptions?.showAction),
        }
      : null;
    emit();

    const autoHideMs = bannerOptions?.autoHideMs ?? 0;
    if (cleanText && autoHideMs > 0 && !disposed) {
      manualBannerTimer = setTimeout(() => {
        manualBannerTimer = null;
        if (!disposed) clearManualBanner();
      }, autoHideMs);
    }
  }

  function maybeToastUpdate(info: UpdateInfo, manual: boolean): void {
    const m = info.manifest;
    if (!m) return;

    const ann = info.announcement;
    if (ann && (!manual || toastAnnouncementOnManual)) {
      const annDigest = sha256HexPure(new TextEncoder().encode(ann)).slice(0, 16);
      if (info.store.toastedNoticeHash !== annDigest) {
        storeSnap = engine.writeUpdateNoticeStore({ toastedNoticeHash: annDigest });
        emit();
        notifyClickable('info', formatAnnouncementSnippet(ann), announcementToastTitle);
      }
    }

    if (!info.hasNewer) return;

    if (info.urgent) {
      if (!manual && urgentToasted) return;
      urgentToasted = true;
      notifyClickable(
        'warning',
        `当前 v${config.version} 低于安全基线，建议尽快更新到 v${m.latest}（点此一键更新）`,
        toastTitle,
      );
      return;
    }

    if (!manual) {
      if (info.ignored) return;
      if (info.store.toastedVersion && compareScriptVersions(info.store.toastedVersion, m.latest) >= 0) {
        return;
      }
    }

    storeSnap = engine.writeUpdateNoticeStore({ toastedVersion: m.latest });
    emit();
    notifyClickable(
      'info',
      `发现新版本 v${m.latest}（当前 v${config.version}），点此查看更新内容并一键更新`,
      toastTitle,
    );
  }

  function afterUpdateInfoChanged(manual: boolean, result: CheckUpdateResult | null): void {
    if (disposed) return;
    storeSnap = engine.readUpdateNoticeStore();
    const info = engine.computeUpdateInfo(storeSnap, config.version);
    if (manual) {
      manualNoticeActive = Boolean(result?.ok && info.hasNewer && (!info.ignored || info.urgent));
    }

    if (manual && result) {
      if (!result.ok) {
        const why = (result.errors || []).slice(0, 5).join('；');
        const msg = `检查更新失败：GitHub / jsDelivr 均无法连接${why ? `（${why}）` : ''}`;
        setManualBanner('warn', msg, { showAction: false, autoHideMs: 8000 });
        notify('warning', msg);
      } else if (!info.hasNewer) {
        const cdnTip = /jsDelivr/.test(result.source || '') ? '；GitHub 直连失败，镜像缓存可能存在延迟' : '';
        const msg = `当前 v${config.version} 已是最新版本（来源：${result.source || '-'}${cdnTip}）`;
        setManualBanner('ok', msg, { showAction: false, autoHideMs: 6500 });
        notify('success', msg);
      } else if (info.manifest) {
        const msg = info.urgent
          ? `当前 v${config.version} 低于安全基线，建议尽快更新到 v${info.manifest.latest}`
          : `发现新版本 v${info.manifest.latest}（当前 v${config.version}）${info.ignored ? '（已忽略，仍可更新）' : ''}`;
        setManualBanner(info.urgent ? 'urgent' : 'ok', msg, { showAction: true, autoHideMs: 0 });
      }
    } else {
      emit();
    }

    maybeToastUpdate(info, manual);
  }

  async function checkForUpdates(checkOptions?: { manual?: boolean; silent?: boolean }): Promise<CheckUpdateResult> {
    const manual = checkOptions?.manual === true;
    const silent = checkOptions?.silent === true;

    if (disposed) return { ok: false, skipped: 'disposed' };
    if (!manual && !isAutoCheckEnabled()) return { ok: false, skipped: 'disabled' };

    if (!manual) {
      const last = Number(engine.readUpdateNoticeStore().checkedAt || 0);
      const now = Date.now();
      if (last > 0 && now >= last && now - last < config.checkIntervalMs) {
        afterUpdateInfoChanged(false, null);
        return { ok: false, skipped: 'throttled' };
      }
    }

    if (!inflightCheckPromise) {
      inflightCheckPromise = (async () => {
        // 先写时间戳占位，避免多个标签页同时发起重复检查
        storeSnap = engine.writeUpdateNoticeStore({ checkedAt: Date.now() });
        checking = true;
        if (manual && !silent) {
          setManualBanner('info', messages.checkingBannerText || '正在检查最新版本与公告…', {
            showAction: false,
            autoHideMs: 0,
          });
        } else {
          emit();
        }
        try {
          const prevManifest = engine.readUpdateNoticeStore().manifest ?? null;
          const res = await engine.fetchManifestWithFallback(manual, {
            prevManifest,
            ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
          });
          if (disposed) return { ok: false, skipped: 'disposed' };

          if (res.ok && res.manifest) {
            const now = Date.now();
            storeSnap = engine.writeUpdateNoticeStore({
              checkedAt: now,
              okAt: now,
              source: res.source || '',
              error: '',
              manifest: res.manifest,
            });
            if (res.errors && res.errors.length > 0) {
              console.info(`${logPrefix} 检查更新：部分源不可用（已改用 ${res.source}）`, res.errors);
            }
            return res;
          }

          storeSnap = engine.writeUpdateNoticeStore({
            checkedAt: Date.now(),
            error: (res.errors || []).join('；'),
          });
          console.info(`${logPrefix} 检查更新失败:`, res.errors);
          return res;
        } finally {
          checking = false;
          inflightCheckPromise = null;
        }
      })();
    }

    const result = await inflightCheckPromise;
    if (silent) {
      refresh();
    } else {
      afterUpdateInfoChanged(manual, result);
    }
    return result;
  }

  async function applyOneClickUpdate(): Promise<void> {
    if (disposed || applying) return;
    applying = true;
    applyStatus = { kind: 'info', text: '正在同步最新版本信息…' };
    emit();

    try {
      if (inflightCheckPromise) {
        try {
          await inflightCheckPromise;
        } catch {
          // 忽略在途检查异常，下方重新强制检查
        }
      }

      const checkRes = await checkForUpdates({ manual: true, silent: true });
      const info = engine.computeUpdateInfo(storeSnap, config.version);
      const m = info.manifest;

      if (!checkRes.ok && (!m || !info.hasNewer || !m.package)) {
        const why = (checkRes.errors || []).slice(0, 4).join('；');
        throw new Error(`同步最新版本信息失败：GitHub / jsDelivr 均无法连接${why ? `（${why}）` : ''}`);
      }

      if (!m || !info.hasNewer) {
        const latestLabel = m?.latest ? `（线上最新 v${m.latest}）` : '';
        const okMsg = `当前 v${config.version} 已是最新版本${latestLabel}，无需更新`;
        applyStatus = { kind: 'ok', text: okMsg };
        notify('info', okMsg);
        return;
      }

      if (!m.package) {
        const warnMsg = `已检测到新版本 v${m.latest}，但清单未提供自动更新包，请点击「前往发布页」手动下载导入`;
        applyStatus = { kind: 'warn', text: warnMsg };
        notify('warning', warnMsg);
        return;
      }

      const cacheTip = !checkRes.ok ? '（实时同步失败，改用本地缓存清单）' : '';
      const { rawText, source } = await engine.downloadUpdatePackage(m.package, {
        isDisposed: () => disposed,
        ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
        onProgress: msg => {
          applyStatus = { kind: 'info', text: `${msg}${cacheTip}` };
          emit();
        },
      });

      applyStatus = {
        kind: 'info',
        text: messages.validatingText
          ? messages.validatingText(source, m.latest)
          : `已从 ${source} 获取 v${m.latest} 更新包，正在校验完整性…`,
      };
      emit();

      const { obj, version } = engine.validateUpdatedScriptJson(rawText, m.latest, config.version);

      storeSnap = engine.writeUpdateNoticeStore({
        ignoredVersion: '',
        pendingUpgrade: {
          from: config.version,
          to: version,
          at: Date.now(),
          notified: false,
        },
      });
      applyStatus = { kind: 'info', text: `校验通过，正在原地无损写入 v${version}…` };
      emit();

      const installOptions: {
        api?: ScriptUpdaterControllerOptions['scriptTreeApi'];
        downloadFallback?: (text: string, ver: string) => void;
      } = {};
      if ('scriptTreeApi' in options) installOptions.api = options.scriptTreeApi;
      if (options.downloadFallback) installOptions.downloadFallback = options.downloadFallback;

      const installRes = await engine.installUpdatedScriptObject(obj, rawText, version, installOptions);
      if (installRes.mode === 'inplace') {
        storeSnap = engine.writeUpdateNoticeStore({
          pendingUpgrade: {
            from: config.version,
            to: version,
            at: Date.now(),
            notified: true,
          },
        });
        const okMsg = messages.inplaceSuccessText
          ? messages.inplaceSuccessText(version)
          : `已无损升级到 v${version}！酒馆助手将自动重载（若几秒后版本号未刷新，请手动刷新页面）`;
        applyStatus = { kind: 'ok', text: okMsg };
        notify('success', okMsg, toastTitle);
      } else {
        storeSnap = engine.writeUpdateNoticeStore({ pendingUpgrade: null });
        const reason = installRes.reason || '当前环境不支持原地覆写';
        const dlMsg = messages.downloadFallbackText
          ? messages.downloadFallbackText(version, reason)
          : `校验通过，但${reason}：已为您导出 v${version} 脚本文件，在酒馆助手中覆盖导入即可（配置不会丢失）`;
        applyStatus = { kind: 'warn', text: dlMsg };
        notify('info', dlMsg, toastTitle);
      }
    } catch (err: unknown) {
      storeSnap = engine.writeUpdateNoticeStore({ pendingUpgrade: null });
      const rawMsg = (err as Error)?.message || String(err);
      const prefix = messages.applyErrorPrefix || '';
      const msg = `${prefix}${rawMsg}`;
      applyStatus = { kind: 'err', text: msg };
      notify('warning', msg, toastTitle);
    } finally {
      applying = false;
      storeSnap = engine.readUpdateNoticeStore();
      emit();
    }
  }

  function ignoreCurrentUpdate(): boolean {
    const info = engine.computeUpdateInfo(storeSnap, config.version);
    if (!info.hasNewer || info.urgent || !info.manifest) return false;
    manualNoticeActive = false;
    if (manualBannerTimer !== null) {
      clearTimeout(manualBannerTimer);
      manualBannerTimer = null;
    }
    manualBanner = null;
    storeSnap = engine.writeUpdateNoticeStore({
      ignoredVersion: info.manifest.latest,
      toastedVersion: info.manifest.latest,
    });
    emit();
    notify('info', `已忽略 v${info.manifest.latest}，发布更新版本时再提醒`);
    return true;
  }

  function onAutoCheckChanged(
    enabled: boolean,
    changeOptions?: { silent?: boolean; checkIfEnabled?: boolean },
  ): void {
    const next = Boolean(enabled);
    if (!next) {
      manualNoticeActive = false;
    }
    emit();
    if (!changeOptions?.silent) {
      notify(
        'info',
        next
          ? messages.autoCheckEnabledToast ||
              '已开启自动检查更新（每小时检查一次版本号与公告，点击更新后才会下载）'
          : messages.autoCheckDisabledToast || '已关闭自动检查更新（仍可随时手动点击「立即检查」）',
      );
    }
    if (next && changeOptions?.checkIfEnabled !== false) {
      void checkForUpdates();
    }
  }

  function consumePendingUpgradeNotice(): void {
    const store = engine.readUpdateNoticeStore();
    const pending = store.pendingUpgrade;
    if (!pending || typeof pending !== 'object') return;
    const now = Date.now();
    const ageMs = now - Number(pending.at || 0);
    const isFresh = ageMs >= 0 && ageMs <= 5 * 60 * 1000;
    if (!isFresh) {
      storeSnap = engine.writeUpdateNoticeStore({ pendingUpgrade: null });
      return;
    }
    if (pending.to && compareScriptVersions(config.version, pending.to) >= 0) {
      storeSnap = engine.writeUpdateNoticeStore({ pendingUpgrade: null });
      if (!pending.notified) {
        const fromLabel = pending.from ? `（原 v${pending.from}）` : '';
        const msg = messages.reloadedSuccessText
          ? messages.reloadedSuccessText(config.version, pending.from || '')
          : `已无损升级至 v${config.version}${fromLabel}，新版脚本已加载生效！`;
        notify('success', msg, toastTitle);
      }
    }
  }

  function startSchedule(): void {
    if (intervalTimer !== null || disposed) return;
    consumePendingUpgradeNotice();
    const tick = () => {
      if (disposed) return;
      checkForUpdates().catch(err => console.info(`${logPrefix} 自动检查更新出错:`, err));
    };
    firstTimer = setTimeout(() => {
      firstTimer = null;
      tick();
    }, config.firstCheckDelayMs);
    intervalTimer = setInterval(tick, config.tickMs);
  }

  function stopSchedule(): void {
    if (firstTimer !== null) {
      clearTimeout(firstTimer);
      firstTimer = null;
    }
    if (intervalTimer !== null) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }
    if (manualBannerTimer !== null) {
      clearTimeout(manualBannerTimer);
      manualBannerTimer = null;
    }
  }

  function dispose(): void {
    disposed = true;
    stopSchedule();
    listeners.clear();
  }

  function subscribe(listener: (state: ScriptUpdaterState) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    config,
    engine,
    getState: buildState,
    subscribe,
    refresh,
    clearManualBanner,
    setManualBanner,
    checkForUpdates,
    applyOneClickUpdate,
    ignoreCurrentUpdate,
    onAutoCheckChanged,
    startSchedule,
    stopSchedule,
    dispose,
  };
}
