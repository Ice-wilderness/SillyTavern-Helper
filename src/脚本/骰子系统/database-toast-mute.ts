const DB_TOAST_MUTE_STYLE_ID = 'dice-db-toast-mute';

type DatabaseFeaturesApi = {
  keys?: () => unknown;
  getAll?: () => Record<string, unknown> | null | undefined;
  set?: (key: string, value: boolean) => unknown;
};

type DatabaseHostWindow = Window & {
  AutoCardUpdaterAPI?: {
    features?: DatabaseFeaturesApi;
  };
};

const collectDatabaseToastWindows = (): DatabaseHostWindow[] => {
  const windows: DatabaseHostWindow[] = [];
  const tryAddWindow = (targetWindow: Window | null | undefined) => {
    try {
      if (!targetWindow) return;
      // 触发同源检查，跨域窗口在此捕获跳过。
      void targetWindow.document;
      if (!windows.includes(targetWindow as DatabaseHostWindow)) {
        windows.push(targetWindow as DatabaseHostWindow);
      }
    } catch {
      return;
    }
  };

  tryAddWindow(window);
  try {
    let cursor: Window = window;
    while (cursor.parent && cursor.parent !== cursor) {
      tryAddWindow(cursor.parent);
      cursor = cursor.parent;
    }
  } catch {
    // 忽略跨域父窗口
  }
  tryAddWindow(window.top);
  return windows;
};

const collectDatabaseToastDocuments = (windows: readonly DatabaseHostWindow[]): Document[] => {
  const docs: Document[] = [];
  for (const targetWindow of windows) {
    try {
      const doc = targetWindow.document;
      if (doc && !docs.includes(doc)) docs.push(doc);
    } catch {
      continue;
    }
  }
  return docs;
};

const syncDatabaseSilentModeViaApi = (windows: readonly DatabaseHostWindow[], enabled: boolean): boolean => {
  const desired = Boolean(enabled);
  let synced = false;
  const visitedApis = new Set<DatabaseFeaturesApi>();

  for (const targetWindow of windows) {
    try {
      const features = targetWindow.AutoCardUpdaterAPI?.features;
      if (!features || typeof features.set !== 'function' || visitedApis.has(features)) continue;
      visitedApis.add(features);

      if (typeof features.keys === 'function') {
        const keys = features.keys();
        if (Array.isArray(keys) && !keys.includes('silentModeEnabled')) continue;
      }

      if (typeof features.getAll === 'function') {
        const current = features.getAll();
        if (current && typeof current === 'object' && current.silentModeEnabled === desired) {
          synced = true;
          continue;
        }
      }

      features.set('silentModeEnabled', desired);
      synced = true;
    } catch {
      // 新版数据库命名空间 API 在设置未就绪或写盘失败时可能抛错，静默降级到 CSS 兜底。
      continue;
    }
  }

  return synced;
};

export function setDatabaseToastMute(enabled: boolean) {
  try {
    const muteEnabled = Boolean(enabled);
    const windows = collectDatabaseToastWindows();
    // 优先同步新版数据库（3.1.0+）官方静默开关：AutoCardUpdaterAPI.features.set('silentModeEnabled', enabled)
    syncDatabaseSilentModeViaApi(windows, muteEnabled);

    // 同时保留并升级 CSS 兜底：兼容旧版宿主 .acu-toast 与新版 Vue 浮动气泡 .acu-notice-bubble
    // 注意：不对 .acu-notice-bubble 执行 DOM remove()，避免破坏 Vue 3 虚拟 DOM 卸载链。
    const css = `
#toast-container .acu-toast,
.toast.acu-toast,
.acu-toast.toast,
#acu-app-v2 .acu-notice-bubble,
.acu-v2-app .acu-notice-bubble,
.acu-notice-bubble {
  display: none !important;
}
`;
    const docs = collectDatabaseToastDocuments(windows);
    for (const doc of docs) {
      const existing = doc.getElementById(DB_TOAST_MUTE_STYLE_ID);
      if (muteEnabled) {
        if (!existing) {
          const style = doc.createElement('style');
          style.id = DB_TOAST_MUTE_STYLE_ID;
          style.textContent = css;
          (doc.head || doc.documentElement).appendChild(style);
        } else if (existing.textContent !== css) {
          existing.textContent = css;
        }
        doc.querySelectorAll('.acu-toast').forEach(node => node.remove());
      } else if (existing) {
        existing.remove();
      }
    }
  } catch {
    return;
  }
}
