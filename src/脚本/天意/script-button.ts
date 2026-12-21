export const SCRIPT_BUTTON_OPEN = '打开天意面板';

export interface ScriptButtonApiLike {
  getScriptButtons: () => ScriptButton[];
  replaceScriptButtons: (buttons: ScriptButton[]) => void;
  appendInexistentScriptButtons: (buttons: ScriptButton[]) => void;
}

export function createDefaultScriptButtonApi(): ScriptButtonApiLike | null {
  if (
    typeof getScriptButtons === 'function' &&
    typeof replaceScriptButtons === 'function' &&
    typeof appendInexistentScriptButtons === 'function'
  ) {
    return {
      getScriptButtons: () => getScriptButtons(),
      replaceScriptButtons: buttons => replaceScriptButtons(buttons),
      appendInexistentScriptButtons: buttons => appendInexistentScriptButtons(buttons),
    };
  }
  return null;
}

/**
 * 读取当前酒馆助手中「打开天意面板」脚本按钮是否处于显示状态
 */
export function readScriptButtonVisible(
  api: ScriptButtonApiLike | null = createDefaultScriptButtonApi(),
): boolean {
  if (!api) return false;
  try {
    const buttons = api.getScriptButtons();
    if (!Array.isArray(buttons)) return false;
    const found = buttons.find(btn => btn && btn.name === SCRIPT_BUTTON_OPEN);
    return Boolean(found?.visible);
  } catch {
    return false;
  }
}

/**
 * 启动时安全初始化脚本按钮：
 * - 若按钮已存在（无论用户设置为显示还是取消隐藏），严格保留当前 visible 状态，绝不覆盖；
 * - 若按钮不存在且尚未初始化过（首次安装），仅调用一次 appendInexistentScriptButtons 创建；
 * - 若已初始化过但按钮已被用户手动删除，尊重用户选择，不再自动重新添加。
 */
export function syncScriptButtonOnStartup(
  alreadyInitialized: boolean,
  api: ScriptButtonApiLike | null = createDefaultScriptButtonApi(),
): { visible: boolean; shouldMarkInitialized: boolean } {
  if (!api) {
    return { visible: false, shouldMarkInitialized: false };
  }
  try {
    const buttons = api.getScriptButtons();
    const existing = Array.isArray(buttons)
      ? buttons.find(btn => btn && btn.name === SCRIPT_BUTTON_OPEN)
      : undefined;

    if (existing) {
      return {
        visible: Boolean(existing.visible),
        shouldMarkInitialized: !alreadyInitialized,
      };
    }

    if (!alreadyInitialized) {
      api.appendInexistentScriptButtons([{ name: SCRIPT_BUTTON_OPEN, visible: true }]);
      return {
        visible: true,
        shouldMarkInitialized: true,
      };
    }

    return {
      visible: false,
      shouldMarkInitialized: false,
    };
  } catch (err) {
    console.warn('[天意] 读取或初始化脚本按钮失败:', err);
    return { visible: false, shouldMarkInitialized: false };
  }
}

/**
 * 仅在用户主动切换设置开关时调用：更新「打开天意面板」按钮的可见性，保留其他按钮不变
 */
export function setScriptButtonVisibleInTavern(
  visible: boolean,
  api: ScriptButtonApiLike | null = createDefaultScriptButtonApi(),
): boolean {
  const wantVisible = Boolean(visible);
  if (!api) return false;
  try {
    const current = api.getScriptButtons();
    const list = Array.isArray(current) ? current : [];
    let found = false;
    let changed = false;

    const next = list.map(btn => {
      if (btn && btn.name === SCRIPT_BUTTON_OPEN) {
        found = true;
        if (Boolean(btn.visible) !== wantVisible) {
          changed = true;
          return { ...btn, visible: wantVisible };
        }
      }
      return btn;
    });

    if (!found && wantVisible) {
      next.push({ name: SCRIPT_BUTTON_OPEN, visible: true });
      changed = true;
    }

    if (changed) {
      api.replaceScriptButtons(next);
    }
    return wantVisible;
  } catch (err) {
    console.warn('[天意] 更新脚本按钮可见性失败:', err);
    return readScriptButtonVisible(api);
  }
}
