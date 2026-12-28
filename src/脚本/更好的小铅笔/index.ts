import { locateSelectionInEditor, type SelectionSnapshot } from './matcher';
import {
  collectDisplayRegexScriptsFromContext,
  REGEX_PLACEMENT,
  type RegexScriptLike,
  type RegexSourceMapOptions,
} from './regex-sourcemap';
import { captureSelectionSnapshot } from './selection-snapshot';
import {
  createScriptUpdaterController,
  escapeHtmlText,
  formatAnnouncementSnippet,
  formatUpdateTime,
  type ScriptUpdaterController,
  type ScriptUpdaterState,
} from './updater';
import {
  BETTER_PENCIL_SCRIPT_BASE_NAME,
  BETTER_PENCIL_UPDATE_CONFIG,
  BETTER_PENCIL_VERSION,
  BETTER_PENCIL_VERSION_MARKER,
} from './version';

const CONFIG = {
  BUTTON_SIZE: 38,
  Z_INDEX: 1020,
  DEFAULT_POSITION: { right: '20px', bottom: '120px' },
  ANIMATION_DURATION: 200,
  RE_ENTRY_GUARD_DELAY: 100,
  OBSERVER_TIMEOUT: 1000,
  EDITOR_APPEAR_TIMEOUT: 5000,
  SCROLL_INTO_VIEW_OFFSET: 120,
  EDITOR_SCROLL_ALIGNMENT_RATIO: 0.3,
  SELECTORS: {
    MESSAGE: '.mes',
    EDIT_BUTTONS: ['.mes_edit', '.fa-edit', '.fa-pencil'],
    DONE_BUTTON: '.mes_edit_done',
    EDITOR: 'textarea:visible, [contenteditable="true"]:visible',
    ST_EDITOR_TEXTAREA: '#curEditTextarea',
    REASONING_TEXTAREA: '.reasoning_edit_textarea',
    SCROLL_CONTAINERS: ['.simplebar-content-wrapper', '#chat'],
  },
  ATTRIBUTES: {
    SCRIPT_ID: 'script_id',
    TEMP_TARGET: 'data-convenient-edit-target',
  },
  CLASSES: {
    BUTTON: 'convenient-edit-floating-button',
    SETTINGS: 'convenient-edit-extension-settings',
  },
} as const;

interface BetterPencilSettings {
  showButton: boolean;
  autoCheckUpdates: boolean;
  buttonPosition?: { x: number; y: number };
}

interface PendingEditContext {
  snapshot: SelectionSnapshot | null;
  rawMessageText?: string;
  hasCustomDisplayText: boolean;
  displayRegexes: RegexScriptLike[];
  regexOptions: RegexSourceMapOptions;
}

const SCRIPT_ID = safeCall(() => getScriptId(), 'convenient-edit') || 'convenient-edit';
const SCRIPT_VARIABLES_OPTIONS = { type: 'script' as const, script_id: SCRIPT_ID };

const settings: BetterPencilSettings = normalizeSettings(readScriptVariables());
let floatingButton: HTMLDivElement | null = null;
let floatingButtonStyle: HTMLStyleElement | null = null;
let settingsRoot: HTMLDivElement | null = null;
let settingsStyle: HTMLStyleElement | null = null;
let settingsRenderRetryTimer: ReturnType<typeof setTimeout> | null = null;
let settingsHostObserver: MutationObserver | null = null;
let isHandlingEdit = false;
let savedScrollTop: number | null = null;
let scrollContainer: JQuery<HTMLElement> | null = null;
let measurementDiv: HTMLDivElement | null = null;
let intersectionObserver: IntersectionObserver | null = null;
let currentVisibleMessage: Element | null = null;
let updaterController: ScriptUpdaterController | null = null;

function safeCall<T>(fn: () => T, fallback?: T): T {
  try {
    return fn();
  } catch {
    return fallback as T;
  }
}

function getParentWindow(): Window {
  return safeCall(() => window.parent, window) || window;
}

function getParentDocument(): Document {
  return safeCall(() => window.parent.document, document) || document;
}

function getJQuery(): JQueryStatic | undefined {
  return (window as any).$ || (window.parent as any)?.$;
}

function getToastr(): typeof toastr | undefined {
  return (window.parent as any)?.toastr || (window as any).toastr;
}

function getSillyTavernContext(): any {
  return (
    safeCall(() => (window.parent as any)?.SillyTavern?.getContext?.(), null) ||
    safeCall(() => (typeof SillyTavern !== 'undefined' ? SillyTavern : null), null)
  );
}

function readScriptVariables(): Record<string, any> {
  return safeCall(() => getVariables(SCRIPT_VARIABLES_OPTIONS), {}) || {};
}

function writeScriptVariables(patch: Record<string, any>): void {
  safeCall(() => insertOrAssignVariables(patch, SCRIPT_VARIABLES_OPTIONS));
}

function normalizeSettings(raw: Record<string, any>): BetterPencilSettings {
  const normalized: BetterPencilSettings = {
    showButton: typeof raw?.showButton === 'boolean' ? raw.showButton : true,
    autoCheckUpdates: typeof raw?.autoCheckUpdates === 'boolean' ? raw.autoCheckUpdates : true,
    buttonPosition: undefined,
  };

  if (
    raw?.buttonPosition &&
    Number.isFinite(Number(raw.buttonPosition.x)) &&
    Number.isFinite(Number(raw.buttonPosition.y))
  ) {
    normalized.buttonPosition = {
      x: Number(raw.buttonPosition.x),
      y: Number(raw.buttonPosition.y),
    };
  }

  return normalized;
}

function persistDefaultSettingsIfNeeded(): void {
  const raw = readScriptVariables();
  const patch: Record<string, any> = {};
  if (raw.showButton === undefined) patch.showButton = settings.showButton;
  if (raw.autoCheckUpdates === undefined) patch.autoCheckUpdates = settings.autoCheckUpdates;
  if (Object.keys(patch).length > 0) {
    writeScriptVariables(patch);
  }
}

function setShowButton(value: boolean): void {
  const nextValue = Boolean(value);
  if (settings.showButton === nextValue) return;

  settings.showButton = nextValue;
  writeScriptVariables({ showButton: nextValue });

  if (nextValue) {
    createFloatingButton();
  } else {
    destroyFloatingButton();
  }
}

function setAutoCheckUpdates(value: boolean): void {
  const nextValue = Boolean(value);
  if (settings.autoCheckUpdates === nextValue) return;

  settings.autoCheckUpdates = nextValue;
  writeScriptVariables({ autoCheckUpdates: nextValue });
  updaterController?.onAutoCheckChanged(nextValue);
}

function setButtonPosition(position: { x: number; y: number }): void {
  settings.buttonPosition = {
    x: Math.round(position.x),
    y: Math.round(position.y),
  };
  writeScriptVariables({ buttonPosition: { ...settings.buttonPosition } });
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// ==================== 悬浮按钮（原生酒馆 CSS 变量 + PointerEvents） ====================

function injectFloatingButtonStyle(): void {
  if (floatingButtonStyle && floatingButtonStyle.isConnected) return;
  const parentDocument = getParentDocument();
  const host = parentDocument.head || parentDocument.documentElement;
  if (!host) return;

  floatingButtonStyle = parentDocument.createElement('style');
  floatingButtonStyle.setAttribute(CONFIG.ATTRIBUTES.SCRIPT_ID, SCRIPT_ID);
  floatingButtonStyle.textContent = `
    .${CONFIG.CLASSES.BUTTON} {
      position: fixed;
      z-index: ${CONFIG.Z_INDEX};
      width: ${CONFIG.BUTTON_SIZE}px;
      height: ${CONFIG.BUTTON_SIZE}px;
      cursor: pointer;
      user-select: none;
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .${CONFIG.CLASSES.BUTTON} .ball-inner {
      position: relative;
      width: ${CONFIG.BUTTON_SIZE - 4}px;
      height: ${CONFIG.BUTTON_SIZE - 4}px;
      background: linear-gradient(
        145deg,
        var(--SmartThemeChatTintColor, var(--SmartThemeBlurTintColor, rgba(45, 55, 72, 0.92))),
        var(--SmartThemeBlurTintColor, rgba(30, 30, 40, 0.95))
      );
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--SmartThemeBorderColor, rgba(113, 128, 150, 0.8));
      box-shadow: 0 4px 15px rgba(0, 0, 0, 0.3), 0 2px 4px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.12);
      transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.25s ease, border-color 0.25s ease;
      z-index: 2;
    }
    .${CONFIG.CLASSES.BUTTON} .ball-inner i {
      font-size: 14px;
      color: var(--SmartThemeBodyColor, #e2e8f0);
      transition: transform 0.25s ease, color 0.25s ease;
      filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.3));
    }
    .${CONFIG.CLASSES.BUTTON} .ball-ring {
      position: absolute;
      width: ${CONFIG.BUTTON_SIZE}px;
      height: ${CONFIG.BUTTON_SIZE}px;
      border-radius: 50%;
      border: 2px solid var(--SmartThemeBorderColor, rgba(113, 128, 150, 0.8));
      opacity: 0.42;
      transition: transform 0.25s ease, opacity 0.25s ease, border-color 0.25s ease;
      z-index: 1;
      pointer-events: none;
    }
    .${CONFIG.CLASSES.BUTTON}:hover .ball-inner {
      transform: scale(1.08);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.38), 0 3px 6px rgba(0, 0, 0, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.18);
      border-color: var(--SmartThemeQuoteColor, #9ca3af);
    }
    .${CONFIG.CLASSES.BUTTON}:hover .ball-ring {
      opacity: 0.72;
      transform: scale(1.1);
      border-color: var(--SmartThemeQuoteColor, #9ca3af);
    }
    .${CONFIG.CLASSES.BUTTON}:hover .ball-inner i {
      transform: scale(1.1);
      color: var(--SmartThemeQuoteColor, #9ca3af);
    }
    .${CONFIG.CLASSES.BUTTON} .ball-update-dot {
      position: absolute;
      top: 0;
      right: 0;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      z-index: 3;
      border: 1.5px solid var(--SmartThemeBlurTintColor, #1e1e28);
      display: none;
      pointer-events: none;
    }
    .${CONFIG.CLASSES.BUTTON}[data-update-level="1"] .ball-update-dot {
      display: block;
      background: #38bdf8;
      box-shadow: 0 0 6px rgba(56, 189, 248, 0.8);
    }
    .${CONFIG.CLASSES.BUTTON}[data-update-level="2"] .ball-update-dot {
      display: block;
      background: #f59e0b;
      box-shadow: 0 0 7px rgba(245, 158, 11, 0.9);
    }
  `;
  host.appendChild(floatingButtonStyle);
}

function createFloatingButton(): void {
  if (floatingButton && floatingButton.isConnected) return;

  const parentDocument = getParentDocument();
  injectFloatingButtonStyle();

  const savedPosition = settings.buttonPosition || readScriptVariables().buttonPosition;
  const hasSavedPosition = savedPosition && (Number(savedPosition.x) > 0 || Number(savedPosition.y) > 0);

  floatingButton = parentDocument.createElement('div');
  floatingButton.setAttribute(CONFIG.ATTRIBUTES.SCRIPT_ID, SCRIPT_ID);
  floatingButton.className = CONFIG.CLASSES.BUTTON;
  floatingButton.title = `${BETTER_PENCIL_SCRIPT_BASE_NAME} v${BETTER_PENCIL_VERSION}（选词后点击或按 F8 定位编辑）`;

  if (hasSavedPosition) {
    floatingButton.style.left = `${Number(savedPosition.x)}px`;
    floatingButton.style.top = `${Number(savedPosition.y)}px`;
  } else {
    floatingButton.style.right = CONFIG.DEFAULT_POSITION.right;
    floatingButton.style.bottom = CONFIG.DEFAULT_POSITION.bottom;
  }

  floatingButton.innerHTML = `
    <div class="ball-inner">
      <i class="fa-solid fa-pencil"></i>
    </div>
    <div class="ball-ring"></div>
    <span class="ball-update-dot" aria-hidden="true"></span>
  `;

  installFloatingButtonDragHandlers(floatingButton);
  parentDocument.body.appendChild(floatingButton);

  if (updaterController) {
    syncFloatingButtonBadge(updaterController.getState());
  }
}

function syncFloatingButtonBadge(state: ScriptUpdaterState): void {
  if (!floatingButton) return;
  floatingButton.setAttribute('data-update-level', String(state.badgeLevel));
  if (state.badgeLevel > 0 && state.info.manifest?.latest) {
    floatingButton.title = `${BETTER_PENCIL_SCRIPT_BASE_NAME} v${BETTER_PENCIL_VERSION}（发现新版本 v${state.info.manifest.latest}，可在扩展设置中一键更新）`;
  } else {
    floatingButton.title = `${BETTER_PENCIL_SCRIPT_BASE_NAME} v${BETTER_PENCIL_VERSION}（选词后点击或按 F8 定位编辑）`;
  }
}

function installFloatingButtonDragHandlers(button: HTMLDivElement): void {
  const parentWindow = getParentWindow();
  let dragState: {
    pointerId: number;
    moved: boolean;
    startX: number;
    startY: number;
    startLeft: number;
    startTop: number;
    width: number;
    height: number;
  } | null = null;

  // 防止鼠标按下时清掉当前网页选区
  button.addEventListener('mousedown', event => {
    if (event.button === 0) {
      event.preventDefault();
    }
  });

  button.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();

    const rect = button.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
      startLeft: rect.left,
      startTop: rect.top,
      width: rect.width,
      height: rect.height,
    };

    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持 pointer capture 的环境
    }
  });

  button.addEventListener('pointermove', event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;

    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragState.moved = true;
    }
    if (!dragState.moved) return;

    const left = clamp(dragState.startLeft + dx, 0, Math.max(0, parentWindow.innerWidth - dragState.width));
    const top = clamp(dragState.startTop + dy, 0, Math.max(0, parentWindow.innerHeight - dragState.height));

    button.style.left = `${left}px`;
    button.style.top = `${top}px`;
    button.style.right = 'auto';
    button.style.bottom = 'auto';
  });

  const finishDrag = (event: PointerEvent, cancelled: boolean) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const wasDragged = dragState.moved;
    const rect = button.getBoundingClientRect();
    dragState = null;

    try {
      if (button.hasPointerCapture(event.pointerId)) {
        button.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 忽略释放异常
    }

    if (cancelled) return;
    if (wasDragged) {
      setButtonPosition({ x: rect.left, y: rect.top });
    } else {
      handleEditAction();
    }
  };

  button.addEventListener('pointerup', event => finishDrag(event, false));
  button.addEventListener('pointercancel', event => finishDrag(event, true));
}

function destroyFloatingButton(): void {
  try {
    floatingButton?.remove();
    floatingButtonStyle?.remove();
  } catch {
    // 忽略清理异常
  }
  floatingButton = null;
  floatingButtonStyle = null;
}

// ==================== 定位上下文构建与消息编辑流程 ====================

function buildPendingEditContext(targetMessage: JQuery<HTMLElement>, snapshot: SelectionSnapshot | null): PendingEditContext {
  const empty: PendingEditContext = {
    snapshot,
    rawMessageText: undefined,
    hasCustomDisplayText: false,
    displayRegexes: [],
    regexOptions: {},
  };

  if (!snapshot) return empty;

  const stContext = getSillyTavernContext();
  const mesIdAttr = targetMessage.attr('mesid');
  const mesId = mesIdAttr !== undefined ? Number(mesIdAttr) : Number.NaN;
  const chatArr: any[] | undefined = Array.isArray(stContext?.chat) ? stContext.chat : undefined;
  const chatMsg = Number.isInteger(mesId) && mesId >= 0 ? chatArr?.[mesId] : undefined;

  const isReasoning = snapshot.targetScope === 'reasoning';
  let rawMessageText: string | undefined;
  let hasCustomDisplayText = false;

  if (chatMsg) {
    if (isReasoning) {
      rawMessageText = typeof chatMsg.extra?.reasoning === 'string' ? chatMsg.extra.reasoning : undefined;
    } else {
      rawMessageText = typeof chatMsg.mes === 'string' ? chatMsg.mes : undefined;
      if (typeof chatMsg.extra?.display_text === 'string' && chatMsg.extra.display_text !== chatMsg.mes) {
        hasCustomDisplayText = true;
      }
    }
  }

  // 计算酒馆 messageFormatting 相同的 placement 与 depth
  let placement: number = REGEX_PLACEMENT.AI_OUTPUT;
  if (isReasoning) {
    placement = REGEX_PLACEMENT.REASONING;
  } else if (chatMsg?.is_user) {
    placement = REGEX_PLACEMENT.USER_INPUT;
  } else if (chatMsg?.extra?.type === 'narrator') {
    placement = REGEX_PLACEMENT.SLASH_COMMAND;
  }

  let depth: number | undefined;
  if (Array.isArray(chatArr) && Number.isInteger(mesId) && mesId >= 0) {
    const usable = chatArr
      .map((message, index) => ({ message, index }))
      .filter(item => item.message && !item.message.is_system);
    const indexOf = usable.findIndex(item => item.index === mesId);
    if (indexOf !== -1) {
      depth = usable.length - indexOf - 1;
    }
  }

  // 如果该消息是 system 消息（且非普通评论），酒馆 messageFormatting 跳过正则
  const skipRegex = Boolean(chatMsg?.is_system && !chatMsg?.is_user && chatMsg?.name === 'System');
  const displayRegexes = skipRegex ? [] : collectDisplayRegexScriptsFromContext(stContext);

  const characterName = typeof chatMsg?.name === 'string' ? chatMsg.name : stContext?.name2;
  const substituteParamsFn =
    typeof stContext?.substituteParams === 'function'
      ? (text: string, chName?: string) => {
          try {
            const res = stContext.substituteParams(text, undefined, chName);
            return typeof res === 'string' ? res : text;
          } catch {
            return text;
          }
        }
      : undefined;

  const substituteParamsExtendedFn =
    typeof stContext?.substituteParamsExtended === 'function'
      ? (text: string, postProcess?: (s: string) => string) => {
          try {
            const res = stContext.substituteParamsExtended(text, {}, postProcess);
            return typeof res === 'string' ? res : text;
          } catch {
            return text;
          }
        }
      : undefined;

  return {
    snapshot,
    rawMessageText,
    hasCustomDisplayText,
    displayRegexes,
    regexOptions: {
      placement,
      depth,
      characterName,
      substituteParams: substituteParamsFn,
      substituteParamsExtended: substituteParamsExtendedFn,
    },
  };
}

function handleEditAction(): void {
  if (isHandlingEdit) return;
  isHandlingEdit = true;

  try {
    const { target, snapshot } = getTargetMessageAndSnapshot();
    if (!target || !target.length) return;

    if (isMessageEditing(target)) {
      saveCurrentEdit(target);
      return;
    }

    const scroll = getScrollContainer();
    if (scroll) savedScrollTop = scroll[0].scrollTop;

    // 关键：必须在点击 .mes_edit 销毁渲染 DOM 之前采集上下文与正则配置
    const editContext = buildPendingEditContext(target, snapshot);

    target.attr(CONFIG.ATTRIBUTES.TEMP_TARGET, 'true');

    if (!clickEditButton(target)) {
      target.removeAttr(CONFIG.ATTRIBUTES.TEMP_TARGET);
      savedScrollTop = null;
      return;
    }

    waitForEditor(`[${CONFIG.ATTRIBUTES.TEMP_TARGET}="true"]`, editContext);
  } finally {
    setTimeout(() => {
      isHandlingEdit = false;
    }, CONFIG.RE_ENTRY_GUARD_DELAY);
  }
}

function getTargetMessageAndSnapshot(): {
  target: JQuery<HTMLElement> | null;
  snapshot: SelectionSnapshot | null;
} {
  const $ = getJQuery();
  if (!$) return { target: null, snapshot: null };

  const parentDocument = getParentDocument();
  const parentWindow = getParentWindow();

  const currentEditor = $(parentDocument).find(CONFIG.SELECTORS.ST_EDITOR_TEXTAREA);
  if (currentEditor.length > 0) {
    return {
      target: currentEditor.closest(CONFIG.SELECTORS.MESSAGE) as JQuery<HTMLElement>,
      snapshot: null,
    };
  }

  const captured = captureSelectionSnapshot(parentDocument, parentWindow);
  if (captured.messageEl && captured.snapshot) {
    return {
      target: $(captured.messageEl) as JQuery<HTMLElement>,
      snapshot: captured.snapshot,
    };
  }

  return {
    target: currentVisibleMessage ? ($(currentVisibleMessage) as JQuery<HTMLElement>) : null,
    snapshot: null,
  };
}

function clickEditButton(message: JQuery<HTMLElement>): boolean {
  for (const selector of CONFIG.SELECTORS.EDIT_BUTTONS) {
    const button = message.find(selector).filter(':visible').first();
    if (button.length > 0) {
      button.trigger('click');
      return true;
    }
  }
  return false;
}

function waitForEditor(targetSelector: string, editContext: PendingEditContext): void {
  const $ = getJQuery();
  if (!$) return;

  const parentDocument = getParentDocument();
  const target = $(parentDocument).find(targetSelector) as JQuery<HTMLElement>;
  if (!target.length) return;

  let timeout: ReturnType<typeof setTimeout> | null = null;
  let observer: MutationObserver | null = null;

  const cleanupObserver = () => {
    observer?.disconnect();
    if (timeout !== null) clearTimeout(timeout);
    target.removeAttr(CONFIG.ATTRIBUTES.TEMP_TARGET);
  };

  const findEditor = (): HTMLElement | null => {
    if (editContext.snapshot?.targetScope === 'reasoning') {
      const reasoningEditor = target.find(CONFIG.SELECTORS.REASONING_TEXTAREA).filter(':visible').first();
      if (reasoningEditor.length > 0) return reasoningEditor[0];
    }

    const currentEditor = $(parentDocument).find(CONFIG.SELECTORS.ST_EDITOR_TEXTAREA);
    if (currentEditor.length > 0 && currentEditor.is(':visible')) return currentEditor[0];

    const messageText = target.find('.mes_text');
    if (messageText.length > 0) {
      const nestedEditor = messageText.find('textarea:visible, [contenteditable="true"]:visible').first();
      if (nestedEditor.length > 0) return nestedEditor[0];
    }

    const editor = target.find(CONFIG.SELECTORS.EDITOR).first();
    return editor.length > 0 ? editor[0] : null;
  };

  const handleEditor = (editor: HTMLElement) => {
    scrollEditorIntoView(editor);

    requestAnimationFrame(() => {
      const snapshot = editContext.snapshot;
      if (snapshot && snapshot.selectedText.trim().length > 0) {
        const matched = selectMatchingText(editor, editContext);
        if (!matched) {
          editor.focus();
          editor.scrollTop = 0;
          safeCall(() => getToastr()?.warning('无法定位到选中文本，光标已置于开头'));
        }
      } else {
        editor.focus();
        editor.scrollTop = 0;
      }
    });
  };

  observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
        const editor = findEditor();
        if (editor) {
          cleanupObserver();
          handleEditor(editor);
          return;
        }
      }
    }
  });

  timeout = setTimeout(() => {
    const editor = findEditor();
    if (editor) handleEditor(editor);
    cleanupObserver();
  }, CONFIG.EDITOR_APPEAR_TIMEOUT);

  observer.observe(target[0], { childList: true, subtree: true });

  const editor = findEditor();
  if (editor) {
    cleanupObserver();
    handleEditor(editor);
  }
}

function scrollEditorIntoView(editor: HTMLElement): void {
  const $ = getJQuery();
  const scroll = getScrollContainer();
  if (!$ || !editor || !scroll) return;

  const scrollElement = scroll[0];
  const editorTop = $(editor).offset()?.top || 0;
  const scrollTop = scroll.offset()?.top || 0;
  const distance = editorTop - scrollTop;
  const nextScrollTop = scrollElement.scrollTop + distance - CONFIG.SCROLL_INTO_VIEW_OFFSET;

  scroll.stop(true).scrollTop(nextScrollTop);
}

function selectMatchingText(editor: HTMLElement, editContext: PendingEditContext): boolean {
  const snapshot = editContext.snapshot;
  if (!snapshot) return false;

  const isTextarea = editor.tagName === 'TEXTAREA';
  const editorText = isTextarea ? (editor as HTMLTextAreaElement).value : editor.textContent || '';

  const location = locateSelectionInEditor({
    editorText,
    rawMessageText: editContext.rawMessageText,
    snapshot,
    displayRegexes: editContext.displayRegexes,
    regexOptions: editContext.regexOptions,
    hasCustomDisplayText: editContext.hasCustomDisplayText,
  });

  if (!location) return false;

  const { start, end } = location;

  if (isTextarea) {
    const textarea = editor as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(start, end);
    scrollTextareaToSelection(textarea);
    return true;
  }

  const parentDocument = getParentDocument();
  const parentWindow = getParentWindow();
  const range = parentDocument.createRange();
  const [startNode, startOffset] = getTextNodeAtOffset(editor, start);
  const [endNode, endOffset] = getTextNodeAtOffset(editor, end);

  if (!startNode || !endNode) return false;

  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);

  const selection = parentWindow.getSelection?.();
  if (selection) {
    selection.removeAllRanges();
    selection.addRange(range);
  }

  editor.focus();
  scrollContentEditableToRange(editor, range);
  return true;
}

function scrollTextareaToSelection(textarea: HTMLTextAreaElement): void {
  try {
    const parentDocument = getParentDocument();
    const parentWindow = getParentWindow();
    const style = parentWindow.getComputedStyle(textarea);
    const mirror = measurementDiv || createMeasurementDiv(parentDocument);

    mirror.style.width = `${textarea.clientWidth}px`;
    mirror.style.padding = `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`;
    mirror.style.font = style.font;
    mirror.style.fontSize = style.fontSize;
    mirror.style.fontFamily = style.fontFamily;
    mirror.style.fontWeight = style.fontWeight;
    mirror.style.lineHeight = style.lineHeight;
    mirror.style.letterSpacing = style.letterSpacing;
    mirror.style.whiteSpace = style.whiteSpace || 'pre-wrap';
    mirror.style.wordWrap = style.wordWrap || 'break-word';
    mirror.style.wordBreak = style.wordBreak || 'break-word';
    mirror.style.overflowWrap = style.overflowWrap || 'break-word';
    mirror.textContent = textarea.value.substring(0, textarea.selectionStart);

    const heightBeforeSelection = mirror.offsetHeight;
    const lineHeight = parseFloat(style.lineHeight) || 20;
    let scrollTop =
      heightBeforeSelection + lineHeight / 2 - textarea.clientHeight * CONFIG.EDITOR_SCROLL_ALIGNMENT_RATIO;
    scrollTop = Math.max(0, scrollTop);
    scrollTop = Math.min(Math.max(0, textarea.scrollHeight - textarea.clientHeight), scrollTop);

    const $ = getJQuery();
    if ($) {
      $(textarea).stop(true).animate({ scrollTop }, CONFIG.ANIMATION_DURATION);
    } else {
      textarea.scrollTop = scrollTop;
    }
  } catch (error) {
    console.error('[更好的小铅笔] 滚动编辑框失败:', error);
  }
}

function createMeasurementDiv(parentDocument: Document): HTMLDivElement {
  measurementDiv = parentDocument.createElement('div');
  measurementDiv.style.cssText = `
    position: absolute;
    visibility: hidden;
    pointer-events: none;
    box-sizing: border-box;
    left: -9999px;
    top: -9999px;
  `;
  parentDocument.body.appendChild(measurementDiv);
  return measurementDiv;
}

function scrollContentEditableToRange(editor: HTMLElement, range: Range): void {
  try {
    const rangeRect = range.getBoundingClientRect();
    const editorRect = editor.getBoundingClientRect();
    const rangeCenter = rangeRect.top + rangeRect.height / 2;
    const editorTop = editorRect.top;

    let scrollTop = rangeCenter - editorTop - editor.clientHeight * CONFIG.EDITOR_SCROLL_ALIGNMENT_RATIO;
    scrollTop = Math.max(0, scrollTop);
    scrollTop = Math.min(Math.max(0, editor.scrollHeight - editor.clientHeight), scrollTop);

    const $ = getJQuery();
    if ($) {
      $(editor).stop(true).animate({ scrollTop }, CONFIG.ANIMATION_DURATION);
    } else {
      editor.scrollTop = scrollTop;
    }
  } catch (error) {
    console.error('[更好的小铅笔] 滚动可编辑区域失败:', error);
  }
}

function getTextNodeAtOffset(root: HTMLElement, offset: number): [Text | null, number] {
  let currentOffset = 0;
  const walker = getParentDocument().createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  let node = walker.nextNode() as Text | null;

  while (node) {
    const length = node.textContent?.length || 0;
    if (currentOffset + length >= offset) {
      return [node, Math.max(0, offset - currentOffset)];
    }
    currentOffset += length;
    node = walker.nextNode() as Text | null;
  }

  return [null, 0];
}

function handleShortcut(event: KeyboardEvent): void {
  if (event.key === 'F8') {
    event.preventDefault();
    setTimeout(handleEditAction, 0);
  }
}

function handleParentMouseDown(event: MouseEvent): void {
  const $ = getJQuery();
  if (!$) return;
  const parentDocument = getParentDocument();
  const activeEditor = $(parentDocument).find(CONFIG.SELECTORS.ST_EDITOR_TEXTAREA);
  if (!activeEditor.length) return;

  const target = event.target as Node | null;
  if (!target) return;

  const targetElement = $(target as HTMLElement);
  const activeMessage = activeEditor.closest(CONFIG.SELECTORS.MESSAGE) as JQuery<HTMLElement>;

  const clickedDoneButton = targetElement.hasClass(CONFIG.SELECTORS.DONE_BUTTON.slice(1));
  const clickedInsideActiveMessage = activeMessage.length > 0 && activeMessage[0].contains(target);
  const clickedInsideFloatingButton = Boolean(floatingButton && floatingButton.contains(target));

  if (!clickedDoneButton && !clickedInsideActiveMessage && !clickedInsideFloatingButton) {
    saveCurrentEdit(activeMessage);
  }
}

function saveCurrentEdit(message: JQuery<HTMLElement>): void {
  const doneButton = message.find(CONFIG.SELECTORS.DONE_BUTTON);

  if (!doneButton.length) {
    savedScrollTop = null;
    return;
  }

  setTimeout(() => {
    doneButton.trigger('click');

    if (savedScrollTop === null) return;
    const scrollTopToRestore = savedScrollTop;
    savedScrollTop = null;

    const scroll = getScrollContainer();
    if (!scroll) return;

    let timeout: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver((_, currentObserver) => {
      if (!isMessageEditing(message)) {
        scroll.stop(true).animate({ scrollTop: scrollTopToRestore }, CONFIG.ANIMATION_DURATION);
        currentObserver.disconnect();
        if (timeout !== null) clearTimeout(timeout);
      }
    });

    timeout = setTimeout(() => {
      observer.disconnect();
      if (!isMessageEditing(message)) {
        scroll.stop(true).animate({ scrollTop: scrollTopToRestore }, CONFIG.ANIMATION_DURATION);
      }
    }, CONFIG.OBSERVER_TIMEOUT);

    observer.observe(message[0], { childList: true, subtree: true });
  }, 10);
}

function isMessageEditing(message: JQuery<HTMLElement>): boolean {
  return message.find(CONFIG.SELECTORS.EDITOR).length > 0;
}

function getScrollContainer(): JQuery<HTMLElement> | null {
  const $ = getJQuery();
  if (!$) return null;
  const parentDocument = getParentDocument();

  if (scrollContainer && scrollContainer.closest('body').length) return scrollContainer;

  for (const selector of CONFIG.SELECTORS.SCROLL_CONTAINERS) {
    const candidate = $(parentDocument).find(selector) as JQuery<HTMLElement>;
    if (candidate.length > 0) {
      scrollContainer = candidate.first();
      return scrollContainer;
    }
  }

  const fallback = $(parentDocument)
    .find('div')
    .filter((_, element) => {
      const overflowY = $(element).css('overflow-y');
      return (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight &&
        $(element).find(CONFIG.SELECTORS.MESSAGE).length > 0
      );
    })
    .first() as JQuery<HTMLElement>;

  if (fallback.length > 0) {
    scrollContainer = fallback;
    return scrollContainer;
  }

  return null;
}

function observeVisibleMessages(): void {
  const $ = getJQuery();
  if (!$) return;
  const parentDocument = getParentDocument();
  const parentWindow = getParentWindow();
  const scroll = getScrollContainer();

  if (!scroll) {
    setTimeout(observeVisibleMessages, 500);
    return;
  }

  const IntersectionObserverCtor = (parentWindow as Window & typeof globalThis).IntersectionObserver;
  if (!IntersectionObserverCtor) {
    currentVisibleMessage = $(parentDocument).find(CONFIG.SELECTORS.MESSAGE).last()[0] || null;
    return;
  }

  const visibleEntries = new Map<Element, number>();
  intersectionObserver = new IntersectionObserverCtor(
    (entries: IntersectionObserverEntry[]) => {
      entries.forEach((entry: IntersectionObserverEntry) => {
        if (entry.isIntersecting) {
          visibleEntries.set(entry.target, entry.intersectionRatio);
        } else {
          visibleEntries.delete(entry.target);
        }
      });

      let highestRatio = 0;
      currentVisibleMessage = null;
      for (const [element, ratio] of visibleEntries.entries()) {
        if (ratio > highestRatio) {
          highestRatio = ratio;
          currentVisibleMessage = element;
        }
      }
    },
    {
      root: scroll[0],
      rootMargin: '0px',
      threshold: [0, 0.25, 0.5, 0.75, 1],
    },
  );

  const refreshObservedMessages = () => {
    const messages = $(parentDocument).find(CONFIG.SELECTORS.MESSAGE);
    intersectionObserver?.disconnect();
    visibleEntries.clear();
    messages.each((_, element) => intersectionObserver?.observe(element));
  };

  refreshObservedMessages();
  bindTavernEvent('CHAT_CHANGED', () => setTimeout(refreshObservedMessages, 200));
  bindTavernEvent('MESSAGE_RECEIVED', () => setTimeout(refreshObservedMessages, 200));
  bindTavernEvent('MESSAGE_DELETED', () => setTimeout(refreshObservedMessages, 200));
}

function bindTavernEvent(eventName: keyof typeof tavern_events, handler: () => void): void {
  safeCall(() => {
    const event = tavern_events?.[eventName];
    if (event && typeof eventOn === 'function') eventOn(event, handler);
  });
}

// ==================== 扩展设置面板 & 在线更新 UI ====================

function getSettingsHost(): Element | null {
  const $ = getJQuery();
  const parentDocument = getParentDocument();

  return (
    safeCall(() => document.querySelector('#extensions_settings2'), null) ||
    safeCall(() => parentDocument.querySelector('#extensions_settings2'), null) ||
    safeCall(() => ($ ? $('#extensions_settings2')[0] : null), null) ||
    safeCall(() => ($ ? $(parentDocument).find('#extensions_settings2')[0] : null), null)
  );
}

function getSettingsDocument(): Document {
  const host = getSettingsHost();
  return host?.ownerDocument || getParentDocument() || document;
}

function openSettingsDrawer(): void {
  const parentDocument = getParentDocument();
  // 如果扩展侧栏未展开，点击顶部扩展按钮展开
  const extButton = parentDocument.querySelector('#extensions-settings-button .drawer-toggle') as HTMLElement | null;
  const extContent = parentDocument.querySelector('#extensions-settings-button .drawer-content');
  if (extButton && extContent && !extContent.classList.contains('openDrawer')) {
    extButton.click();
  }

  renderSettingsPanel();
  if (!settingsRoot) return;

  const drawerToggle = settingsRoot.querySelector('.inline-drawer-toggle') as HTMLElement | null;
  const drawerContent = settingsRoot.querySelector('.inline-drawer-content') as HTMLElement | null;
  if (drawerToggle && drawerContent && drawerContent.style.display === 'none') {
    drawerToggle.click();
  } else if (drawerToggle && drawerContent && !drawerContent.offsetParent) {
    drawerToggle.click();
  }
  settingsRoot.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function injectSettingsStyle(): void {
  if (settingsStyle && settingsStyle.isConnected) return;

  const uiDocument = getSettingsDocument();
  const styleHost = uiDocument.head || uiDocument.documentElement;
  if (!styleHost) return;

  settingsStyle = uiDocument.createElement('style');
  settingsStyle.setAttribute(CONFIG.ATTRIBUTES.SCRIPT_ID, SCRIPT_ID);
  settingsStyle.textContent = `
    .${CONFIG.CLASSES.SETTINGS} .hint {
      opacity: 0.72;
      font-size: 12px;
      line-height: 1.5;
    }
    .${CONFIG.CLASSES.SETTINGS} .flex-container {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-header-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-ver-pill {
      font-size: 11px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid var(--SmartThemeBorderColor, rgba(148, 163, 184, 0.4));
      opacity: 0.9;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-header-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: none;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-header-dot[data-level="1"] {
      display: inline-block;
      background: #38bdf8;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-header-dot[data-level="2"] {
      display: inline-block;
      background: #f59e0b;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-update-box {
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--SmartThemeBorderColor, rgba(148, 163, 184, 0.35));
      background: rgba(0, 0, 0, 0.14);
      font-size: 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-update-meta {
      opacity: 0.8;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-update-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-btn {
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid var(--SmartThemeBorderColor, rgba(148, 163, 184, 0.45));
      background: rgba(255, 255, 255, 0.06);
      color: inherit;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.14);
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-btn-primary {
      border-color: rgba(56, 189, 248, 0.75);
      background: rgba(56, 189, 248, 0.18);
      font-weight: 600;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-banner {
      padding: 6px 8px;
      border-radius: 6px;
      line-height: 1.45;
      border: 1px solid rgba(148, 163, 184, 0.35);
      background: rgba(148, 163, 184, 0.12);
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-banner[data-kind="ok"] {
      border-color: rgba(34, 197, 94, 0.55);
      background: rgba(34, 197, 94, 0.14);
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-banner[data-kind="warn"],
    .${CONFIG.CLASSES.SETTINGS} .bp-banner[data-kind="urgent"] {
      border-color: rgba(245, 158, 11, 0.65);
      background: rgba(245, 158, 11, 0.16);
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-banner[data-kind="err"] {
      border-color: rgba(239, 68, 68, 0.65);
      background: rgba(239, 68, 68, 0.16);
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-notes {
      margin: 2px 0 0;
      padding-left: 16px;
      line-height: 1.5;
      opacity: 0.9;
    }
    .${CONFIG.CLASSES.SETTINGS} .bp-announcement {
      padding: 6px 8px;
      border-radius: 6px;
      border-left: 3px solid var(--SmartThemeQuoteColor, #38bdf8);
      background: rgba(255, 255, 255, 0.05);
      line-height: 1.45;
      white-space: pre-wrap;
    }
  `;
  styleHost.appendChild(settingsStyle);
}

function renderUpdaterSection(state: ScriptUpdaterState): void {
  if (!settingsRoot) return;

  const headerDot = settingsRoot.querySelector('.bp-header-dot') as HTMLElement | null;
  if (headerDot) {
    headerDot.setAttribute('data-level', String(state.badgeLevel));
  }

  const container = settingsRoot.querySelector('.bp-update-box') as HTMLElement | null;
  if (!container) return;

  const { info, store, checking, applying, applyStatus, manualBanner } = state;
  const manifest = info.manifest;
  const latestLabel = manifest?.latest ? `线上 v${escapeHtmlText(manifest.latest)}` : '尚未检查';
  const checkedAtLabel = store.okAt ? `上次同步：${escapeHtmlText(formatUpdateTime(store.okAt))}` : '尚未同步';
  const releaseUrl = manifest?.url || BETTER_PENCIL_UPDATE_CONFIG.releasePageUrl;

  const parts: string[] = [];

  parts.push(`
    <div class="bp-update-meta">
      <span>当前 v${escapeHtmlText(BETTER_PENCIL_VERSION)} · ${latestLabel}</span>
      <span>${checkedAtLabel}</span>
    </div>
  `);

  if (applyStatus) {
    parts.push(
      `<div class="bp-banner" data-kind="${escapeHtmlText(applyStatus.kind)}">${escapeHtmlText(applyStatus.text)}</div>`,
    );
  } else if (manualBanner) {
    parts.push(
      `<div class="bp-banner" data-kind="${escapeHtmlText(manualBanner.kind)}">${escapeHtmlText(manualBanner.text)}</div>`,
    );
  } else if (info.hasNewer && manifest) {
    const noticeText = info.urgent
      ? `当前版本低于安全基线，建议立即升级至 v${manifest.latest}`
      : `发现新版本 v${manifest.latest}${info.ignored ? '（已忽略，仍可一键更新）' : ''}`;
    parts.push(`<div class="bp-banner" data-kind="${info.urgent ? 'urgent' : 'ok'}">${escapeHtmlText(noticeText)}</div>`);
  }

  if (info.announcement) {
    parts.push(`<div class="bp-announcement">📢 ${escapeHtmlText(formatAnnouncementSnippet(info.announcement))}</div>`);
  }

  if (info.hasNewer && manifest && manifest.notes.length > 0) {
    const items = manifest.notes
      .slice(0, 6)
      .map(note => `<li>${escapeHtmlText(note)}</li>`)
      .join('');
    parts.push(`<ul class="bp-notes">${items}</ul>`);
  }

  parts.push(`
    <div class="bp-update-actions">
      <button type="button" class="bp-btn" data-bp-action="check" ${checking || applying ? 'disabled' : ''}>
        ${checking ? '检查中…' : '立即检查更新'}
      </button>
      ${
        info.hasNewer
          ? `<button type="button" class="bp-btn bp-btn-primary" data-bp-action="apply" ${applying ? 'disabled' : ''}>
              ${applying ? '正在无损升级…' : `一键无损更新至 v${escapeHtmlText(manifest?.latest || '')}`}
            </button>`
          : ''
      }
      ${
        info.hasNewer && !info.urgent && !info.ignored
          ? `<button type="button" class="bp-btn" data-bp-action="ignore" ${applying ? 'disabled' : ''}>忽略此版本</button>`
          : ''
      }
      <a class="bp-btn" href="${escapeHtmlText(releaseUrl)}" target="_blank" rel="noopener noreferrer">发布页</a>
    </div>
  `);

  container.innerHTML = parts.join('');
}

function renderSettingsPanel(): void {
  const host = getSettingsHost();

  if (!host) {
    scheduleSettingsRenderRetry();
    return;
  }

  if (settingsRoot && settingsRoot.isConnected) return;

  if (settingsRenderRetryTimer !== null) {
    clearTimeout(settingsRenderRetryTimer);
    settingsRenderRetryTimer = null;
  }
  settingsHostObserver?.disconnect();
  settingsHostObserver = null;

  injectSettingsStyle();

  const uiDocument = host.ownerDocument || getSettingsDocument();
  settingsRoot = uiDocument.createElement('div');
  settingsRoot.setAttribute(CONFIG.ATTRIBUTES.SCRIPT_ID, SCRIPT_ID);
  settingsRoot.className = CONFIG.CLASSES.SETTINGS;

  const safeScriptId = String(SCRIPT_ID).replace(/[^\w-]/g, '-');
  const showBtnCheckboxId = `show-button-checkbox-${safeScriptId}`;
  const autoUpdateCheckboxId = `auto-update-checkbox-${safeScriptId}`;

  settingsRoot.innerHTML = `
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b class="bp-header-title">
          <span>✏️ ${escapeHtmlText(BETTER_PENCIL_SCRIPT_BASE_NAME)}</span>
          <span class="bp-ver-pill">v${escapeHtmlText(BETTER_PENCIL_VERSION)}</span>
          <span class="bp-header-dot" data-level="0" aria-hidden="true"></span>
        </b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="convenient-edit-extension_block flex-container">
          <input type="checkbox" id="${showBtnCheckboxId}" ${settings.showButton ? 'checked' : ''} />
          <label for="${showBtnCheckboxId}">显示悬浮编辑按钮</label>
        </div>
        <div class="flex-container">
          <input type="checkbox" id="${autoUpdateCheckboxId}" ${settings.autoCheckUpdates ? 'checked' : ''} />
          <label for="${autoUpdateCheckboxId}">自动检查脚本更新（每小时检查版本号与公告）</label>
        </div>
        <div class="bp-update-box"></div>
        <hr class="sysHR" />
        <div class="hint">
          <span>提示：框选正文、正则美化/替换后文本或思维链，点击悬浮铅笔或按 F8 即可精准定位编辑；再次点击按钮或空白处自动保存。</span>
        </div>
      </div>
    </div>
  `;

  const showBtnCheckbox = settingsRoot.querySelector(`#${showBtnCheckboxId}`) as HTMLInputElement | null;
  showBtnCheckbox?.addEventListener('change', event => {
    setShowButton((event.target as HTMLInputElement).checked);
  });

  const autoUpdateCheckbox = settingsRoot.querySelector(`#${autoUpdateCheckboxId}`) as HTMLInputElement | null;
  autoUpdateCheckbox?.addEventListener('change', event => {
    setAutoCheckUpdates((event.target as HTMLInputElement).checked);
  });

  settingsRoot.addEventListener('click', event => {
    const target = (event.target as HTMLElement | null)?.closest?.('[data-bp-action]') as HTMLElement | null;
    if (!target) return;
    const action = target.getAttribute('data-bp-action');
    if (action === 'check') {
      void updaterController?.checkForUpdates({ manual: true });
    } else if (action === 'apply') {
      void updaterController?.applyOneClickUpdate();
    } else if (action === 'ignore') {
      updaterController?.ignoreCurrentUpdate();
    }
  });

  host.appendChild(settingsRoot);

  if (updaterController) {
    renderUpdaterSection(updaterController.getState());
  }
}

function scheduleSettingsRenderRetry(): void {
  if (settingsRenderRetryTimer !== null) return;

  settingsRenderRetryTimer = setTimeout(() => {
    settingsRenderRetryTimer = null;
    renderSettingsPanel();
  }, 500);

  if (settingsHostObserver) return;

  const observeDocument = getParentDocument();
  const observeTarget = observeDocument?.body || observeDocument?.documentElement;
  if (!observeTarget) return;

  settingsHostObserver = new MutationObserver(() => {
    if (getSettingsHost()) renderSettingsPanel();
  });

  settingsHostObserver.observe(observeTarget, {
    childList: true,
    subtree: true,
  });
}

// ==================== 生命周期管理 ====================

function initializeUpdater(): void {
  updaterController = createScriptUpdaterController(BETTER_PENCIL_UPDATE_CONFIG, {
    isAutoCheckEnabled: () => settings.autoCheckUpdates,
    onOpenUpdatePanel: openSettingsDrawer,
    onStateChange: state => {
      syncFloatingButtonBadge(state);
      renderUpdaterSection(state);
    },
    messages: {
      logPrefix: `[${BETTER_PENCIL_SCRIPT_BASE_NAME}]`,
      toastTitle: `${BETTER_PENCIL_SCRIPT_BASE_NAME} v${BETTER_PENCIL_VERSION}`,
    },
  });

  updaterController.startSchedule();
}

function cleanup(): void {
  safeCall(() => {
    updaterController?.dispose();
    updaterController = null;

    measurementDiv?.remove();
    measurementDiv = null;

    intersectionObserver?.disconnect();
    intersectionObserver = null;
    currentVisibleMessage = null;

    destroyFloatingButton();

    const parentDocument = getParentDocument();
    parentDocument.removeEventListener('mousedown', handleParentMouseDown);
    parentDocument.removeEventListener('keydown', handleShortcut);

    if (settingsRenderRetryTimer !== null) {
      clearTimeout(settingsRenderRetryTimer);
      settingsRenderRetryTimer = null;
    }

    settingsHostObserver?.disconnect();
    settingsHostObserver = null;

    settingsRoot?.remove();
    settingsRoot = null;

    settingsStyle?.remove();
    settingsStyle = null;
  });
}

function boot(): void {
  const $ = getJQuery();
  if (!$) {
    console.error(`[${BETTER_PENCIL_SCRIPT_BASE_NAME}] 未找到 jQuery，脚本无法初始化。`);
    return;
  }

  // 在运行时保留版本标记字面量，防止 Terser 裁剪并便于排查当前运行版本
  (window as any).__BETTER_PENCIL_META__ = {
    version: BETTER_PENCIL_VERSION,
    marker: BETTER_PENCIL_VERSION_MARKER,
  };
  console.info(`[${BETTER_PENCIL_SCRIPT_BASE_NAME}] 已加载 v${BETTER_PENCIL_VERSION} (${BETTER_PENCIL_VERSION_MARKER})`);

  persistDefaultSettingsIfNeeded();
  initializeUpdater();
  renderSettingsPanel();

  if (settings.showButton) {
    createFloatingButton();
  }

  const parentDocument = getParentDocument();
  parentDocument.addEventListener('mousedown', handleParentMouseDown);
  parentDocument.addEventListener('keydown', handleShortcut);

  observeVisibleMessages();
  $(window).on('pagehide', cleanup);
}

$(() => {
  errorCatched(boot)();
});
