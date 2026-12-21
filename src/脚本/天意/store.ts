import type {
  AwarenessMode,
  BindTarget,
  ChatTianyiState,
  ConfirmDisplayMode,
  DecreePacing,
  GlobalTianyiStore,
  TianyiDecree,
} from './schema';
import {
  CHAT_VAR_KEY,
  ChatTianyiStateSchema,
  DECREE_PACING_LIST,
  DEFAULT_TIANYI_PRESETS,
  GLOBAL_LOCAL_STORAGE_KEY,
  GLOBAL_VAR_KEY,
  GlobalTianyiStoreSchema,
  TianyiDecreeSchema,
} from './schema';
import {
  readScriptButtonVisible,
  setScriptButtonVisibleInTavern,
  syncScriptButtonOnStartup,
} from './script-button';
import type { WorldbookRuntimeStatus } from './sync-engine';
import {
  inspectWorldbookStatus,
  purgeManagedWorldbook,
  TianyiSyncScheduler,
} from './sync-engine';
import { useScriptUpdater } from '@util/script-updater/vue';
import { TIANYI_UPDATE_CONFIG } from './version';

export function appendItemChronologically<T>(list: T[], item: T): T[] {
  list.push(item);
  return list;
}

export function reorderItemByIndex<T>(list: T[], fromIndex: number, toIndex: number): boolean {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return false;
  }
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return true;
}

export function moveItemByOffset<T>(list: T[], fromIndex: number, offset: -1 | 1): boolean {
  return reorderItemByIndex(list, fromIndex, fromIndex + offset);
}

function generateId(prefix = 'ty'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function checkHasActiveChat(): boolean {
  try {
    const chatId = SillyTavern?.getCurrentChatId?.();
    return typeof chatId === 'string' && chatId.trim().length > 0;
  } catch {
    return false;
  }
}

function getHostLocalStorage(): Storage | null {
  try {
    const hostWin = (typeof window !== 'undefined' ? window.parent || window : null) as Window | null;
    return hostWin?.localStorage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  } catch {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  }
}

function readGlobalStoreMirror(): GlobalTianyiStore | null {
  try {
    const raw = getHostLocalStorage()?.getItem(GLOBAL_LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsedJson = JSON.parse(raw) as unknown;
    const parsed = GlobalTianyiStoreSchema.safeParse(parsedJson);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeGlobalStoreMirror(store: GlobalTianyiStore): void {
  try {
    getHostLocalStorage()?.setItem(GLOBAL_LOCAL_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 忽略浏览器隐私模式或配额异常
  }
}

function readGlobalStoreFromTavern(): GlobalTianyiStore {
  const mirrorStore = readGlobalStoreMirror();
  let tavernStore: GlobalTianyiStore | null = null;
  let hasTavernRecord = false;

  try {
    const rawVars = getVariables({ type: 'global' });
    if (rawVars && typeof rawVars[GLOBAL_VAR_KEY] === 'object' && rawVars[GLOBAL_VAR_KEY] !== null) {
      hasTavernRecord = true;
      const parsed = GlobalTianyiStoreSchema.safeParse(rawVars[GLOBAL_VAR_KEY]);
      if (parsed.success) {
        tavernStore = parsed.data;
      }
    }
  } catch (err) {
    console.warn('[天意] 读取全局配置异常，尝试回退本地缓存:', err);
  }

  let resolved: GlobalTianyiStore;
  let needSyncBackToTavern = false;

  if (tavernStore && mirrorStore) {
    // 防止用户修改设置后立刻刷新页面（酒馆 saveSettingsDebounced 尚未落盘）导致按钮/开关复原
    if (mirrorStore.updatedAt > tavernStore.updatedAt) {
      resolved = mirrorStore;
      needSyncBackToTavern = true;
    } else {
      resolved = tavernStore;
      writeGlobalStoreMirror(resolved);
    }
  } else if (tavernStore) {
    resolved = tavernStore;
    writeGlobalStoreMirror(resolved);
  } else if (mirrorStore) {
    resolved = mirrorStore;
    needSyncBackToTavern = true;
  } else {
    resolved = GlobalTianyiStoreSchema.parse({});
  }

  if (!resolved.presetsInitialized) {
    resolved.presets = klona(DEFAULT_TIANYI_PRESETS);
    resolved.presetsInitialized = true;
    resolved.updatedAt = Math.max(resolved.updatedAt, Date.now());
    needSyncBackToTavern = true;
  }

  if (needSyncBackToTavern || !hasTavernRecord) {
    writeGlobalStoreMirror(resolved);
    try {
      insertOrAssignVariables({ [GLOBAL_VAR_KEY]: klona(resolved) }, { type: 'global' });
    } catch {
      // 忽略初始化写回异常
    }
  }

  return resolved;
}

function readChatStateFromTavern(hasChat: boolean): ChatTianyiState {
  if (!hasChat) {
    return ChatTianyiStateSchema.parse({});
  }
  try {
    const rawVars = getVariables({ type: 'chat' });
    const parsed = ChatTianyiStateSchema.safeParse(rawVars?.[CHAT_VAR_KEY]);
    return parsed.success ? parsed.data : ChatTianyiStateSchema.parse({});
  } catch (err) {
    console.warn('[天意] 读取聊天配置异常，使用默认值:', err);
    return ChatTianyiStateSchema.parse({});
  }
}

export const useTianyiStore = defineStore('tianyi', () => {
  const hasActiveChat = ref<boolean>(checkHasActiveChat());
  const globalStore = ref<GlobalTianyiStore>(readGlobalStoreFromTavern());
  const chatState = ref<ChatTianyiState>(readChatStateFromTavern(hasActiveChat.value));
  const isModalOpen = ref<boolean>(false);
  const activeTab = ref<'chat' | 'presets' | 'settings'>('chat');
  const isSyncing = ref<boolean>(false);
  const isScriptButtonVisible = ref<boolean>(readScriptButtonVisible());

  // ===== 自动更新状态（由公共更新模块驱动） =====
  function openUpdateSection(): void {
    activeTab.value = 'settings';
    isModalOpen.value = true;
  }

  const updater = useScriptUpdater(TIANYI_UPDATE_CONFIG, {
    isAutoCheckEnabled: () => globalStore.value.autoCheckUpdate,
    onOpenUpdatePanel: openUpdateSection,
  });
  const {
    updateInfo,
    updateBadgeLevel,
    updateChecking,
    updateApplying,
    updateApplyStatus,
    manualUpdateBanner,
    clearManualUpdateBanner,
    checkForUpdates,
    applyOneClickUpdate,
    ignoreCurrentUpdate,
    startUpdateSchedule,
    stopUpdateSchedule,
    disposeUpdater,
  } = updater;

  const activeDecrees = computed(() =>
    hasActiveChat.value && chatState.value.enabled
      ? chatState.value.decrees.filter(d => d.enabled && d.content.trim().length > 0)
      : [],
  );

  const activeDecreeCount = computed(() => activeDecrees.value.length);

  const wbStatus = ref<WorldbookRuntimeStatus>(
    inspectWorldbookStatus(globalStore.value.worldbookName, activeDecreeCount.value),
  );

  const scheduler = new TianyiSyncScheduler({
    debounceMs: 160,
    onStatusUpdated: status => {
      wbStatus.value = status;
      isSyncing.value = false;
    },
  });

  function saveGlobalStore(): void {
    globalStore.value.updatedAt = Date.now();
    const snapshot = klona(globalStore.value);
    writeGlobalStoreMirror(snapshot);
    try {
      insertOrAssignVariables({ [GLOBAL_VAR_KEY]: snapshot }, { type: 'global' });
    } catch (err) {
      console.error('[天意] 保存全局配置失败:', err);
    }
  }

  function saveChatState(): void {
    if (!hasActiveChat.value) return;
    try {
      insertOrAssignVariables({ [CHAT_VAR_KEY]: klona(chatState.value) }, { type: 'chat' });
    } catch (err) {
      console.error('[天意] 保存聊天天意失败:', err);
    }
  }

  function triggerWorldbookSync(immediate = false): void {
    isSyncing.value = true;
    scheduler.schedule(
      {
        hasActiveChat: hasActiveChat.value,
        chatState: klona(chatState.value),
        globalConfig: {
          worldbookName: globalStore.value.worldbookName,
          bindTarget: globalStore.value.bindTarget,
          enableConfirmBlock: globalStore.value.enableConfirmBlock,
        },
      },
      immediate,
    );
  }

  async function flushWorldbookSync(): Promise<void> {
    await scheduler.flush();
    isSyncing.value = false;
  }

  function reloadForChatChange(): void {
    hasActiveChat.value = checkHasActiveChat();
    chatState.value = readChatStateFromTavern(hasActiveChat.value);
    triggerWorldbookSync(true);
  }

  function refreshWorldbookInspection(): void {
    wbStatus.value = inspectWorldbookStatus(globalStore.value.worldbookName, activeDecreeCount.value);
  }

  // ===== 本局天意管理 Actions =====

  function setChatEnabled(val: boolean): void {
    if (!hasActiveChat.value) return;
    chatState.value.enabled = val;
    saveChatState();
    triggerWorldbookSync(true);
  }

  function setAwarenessMode(mode: AwarenessMode): void {
    if (!hasActiveChat.value) return;
    chatState.value.awarenessMode = mode;
    saveChatState();
    triggerWorldbookSync();
  }

  function addDecree(content: string, pacing: DecreePacing = 'gradual', title = ''): boolean {
    const trimmed = content.trim();
    if (!trimmed) {
      toastr.warning('请输入天意敕令内容');
      return false;
    }
    if (!hasActiveChat.value) {
      toastr.warning('请先打开一张角色卡进入聊天，或切换至「天机阁」添加全局预设');
      return false;
    }

    const newDecree: TianyiDecree = {
      id: generateId('decree'),
      title: title.trim(),
      content: trimmed,
      enabled: true,
      pacing,
      createdAt: Date.now(),
    };

    appendItemChronologically(chatState.value.decrees, newDecree);
    if (!chatState.value.enabled) {
      chatState.value.enabled = true;
    }
    saveChatState();
    triggerWorldbookSync(true);
    return true;
  }

  function toggleDecree(id: string): void {
    const item = chatState.value.decrees.find(d => d.id === id);
    if (!item) return;
    item.enabled = !item.enabled;
    saveChatState();
    triggerWorldbookSync();
  }

  function cycleDecreePacing(id: string): void {
    const item = chatState.value.decrees.find(d => d.id === id);
    if (!item) return;
    const idx = DECREE_PACING_LIST.indexOf(item.pacing);
    item.pacing = DECREE_PACING_LIST[(idx + 1) % DECREE_PACING_LIST.length];
    saveChatState();
    triggerWorldbookSync();
  }

  function setDecreePacing(id: string, pacing: DecreePacing): void {
    const item = chatState.value.decrees.find(d => d.id === id);
    if (!item) return;
    item.pacing = pacing;
    saveChatState();
    triggerWorldbookSync();
  }

  function updateDecreeContent(id: string, content: string, title?: string): boolean {
    const trimmed = content.trim();
    if (!trimmed) {
      toastr.warning('天意内容不能为空');
      return false;
    }
    const item = chatState.value.decrees.find(d => d.id === id);
    if (!item) return false;
    item.content = trimmed;
    if (title !== undefined) {
      item.title = title.trim();
    }
    saveChatState();
    triggerWorldbookSync();
    return true;
  }

  function removeDecree(id: string): void {
    const idx = chatState.value.decrees.findIndex(d => d.id === id);
    if (idx === -1) return;
    chatState.value.decrees.splice(idx, 1);
    saveChatState();
    triggerWorldbookSync();
  }

  function moveDecree(id: string, direction: 'up' | 'down'): boolean {
    const idx = chatState.value.decrees.findIndex(d => d.id === id);
    if (idx === -1) return false;
    const moved = moveItemByOffset(chatState.value.decrees, idx, direction === 'up' ? -1 : 1);
    if (moved) {
      saveChatState();
      triggerWorldbookSync();
    }
    return moved;
  }

  function reorderDecree(fromIndex: number, toIndex: number): boolean {
    const moved = reorderItemByIndex(chatState.value.decrees, fromIndex, toIndex);
    if (moved) {
      saveChatState();
      triggerWorldbookSync();
    }
    return moved;
  }

  function setAllDecreesEnabled(enabled: boolean): void {
    if (chatState.value.decrees.length === 0) return;
    chatState.value.decrees.forEach(d => {
      d.enabled = enabled;
    });
    saveChatState();
    triggerWorldbookSync(true);
  }

  function clearChatDecrees(): void {
    chatState.value.decrees = [];
    saveChatState();
    triggerWorldbookSync(true);
  }

  // ===== 天机阁（全局预设库）Actions =====

  function saveDecreeToPresets(decree: Pick<TianyiDecree, 'content' | 'pacing' | 'title'>): boolean {
    const trimmed = decree.content.trim();
    if (!trimmed) return false;
    const duplicate = globalStore.value.presets.some(p => p.content.trim() === trimmed);
    if (duplicate) {
      toastr.info('天机阁中已收藏过相同内容的天意');
      return false;
    }

    appendItemChronologically(globalStore.value.presets, {
      id: generateId('preset'),
      title: (decree.title || '').trim(),
      content: trimmed,
      enabled: true,
      pacing: decree.pacing,
      createdAt: Date.now(),
    });
    saveGlobalStore();
    toastr.success('已收入「天机阁」全局预设库');
    return true;
  }

  function applyPresetToChat(preset: TianyiDecree): boolean {
    if (!hasActiveChat.value) {
      toastr.warning('请先进入一个角色卡聊天存档后再降下此天意');
      return false;
    }
    const existing = chatState.value.decrees.find(d => d.content.trim() === preset.content.trim());
    if (existing) {
      existing.enabled = true;
      existing.pacing = preset.pacing;
      saveChatState();
      triggerWorldbookSync(true);
      toastr.info('本局已有该条天意，已为你重新激活');
      return true;
    }

    const ok = addDecree(preset.content, preset.pacing, preset.title);
    if (ok) {
      toastr.success('已将天意降入当前聊天');
    }
    return ok;
  }

  function updatePreset(id: string, content: string, pacing: DecreePacing, title = ''): boolean {
    const trimmed = content.trim();
    if (!trimmed) {
      toastr.warning('预设内容不能为空');
      return false;
    }
    const item = globalStore.value.presets.find(p => p.id === id);
    if (!item) return false;
    item.content = trimmed;
    item.pacing = pacing;
    item.title = title.trim();
    saveGlobalStore();
    return true;
  }

  function removePreset(id: string): void {
    const idx = globalStore.value.presets.findIndex(p => p.id === id);
    if (idx === -1) return;
    globalStore.value.presets.splice(idx, 1);
    saveGlobalStore();
  }

  function movePreset(id: string, direction: 'up' | 'down'): boolean {
    const idx = globalStore.value.presets.findIndex(p => p.id === id);
    if (idx === -1) return false;
    const moved = moveItemByOffset(globalStore.value.presets, idx, direction === 'up' ? -1 : 1);
    if (moved) {
      saveGlobalStore();
    }
    return moved;
  }

  function reorderPreset(fromIndex: number, toIndex: number): boolean {
    const moved = reorderItemByIndex(globalStore.value.presets, fromIndex, toIndex);
    if (moved) {
      saveGlobalStore();
    }
    return moved;
  }

  function restoreDefaultPresets(): void {
    const existingTexts = new Set(globalStore.value.presets.map(p => p.content.trim()));
    let added = 0;
    for (const item of DEFAULT_TIANYI_PRESETS) {
      if (!existingTexts.has(item.content.trim())) {
        globalStore.value.presets.push(klona(item));
        added++;
      }
    }
    saveGlobalStore();
    toastr.success(added > 0 ? `已补齐 ${added} 条天机阁经典预设` : '经典预设均已存在');
  }

  function exportPresetsJson(): string {
    return JSON.stringify(
      {
        type: 'tianyi_presets_v1',
        exportedAt: new Date().toISOString(),
        presets: klona(globalStore.value.presets),
      },
      null,
      2,
    );
  }

  function importPresetsJson(rawJson: string): number {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawJson);
    } catch {
      toastr.error('JSON 格式解析失败，请检查文件内容');
      return 0;
    }

    const rawList = Array.isArray(parsedJson)
      ? parsedJson
      : typeof parsedJson === 'object' && parsedJson !== null && 'presets' in parsedJson
        ? (parsedJson as { presets: unknown }).presets
        : null;

    if (!Array.isArray(rawList)) {
      toastr.error('未识别到有效的天意预设数组');
      return 0;
    }

    const existingTexts = new Set(globalStore.value.presets.map(p => p.content.trim()));
    let importedCount = 0;

    for (const rawItem of rawList) {
      const candidate = TianyiDecreeSchema.safeParse({
        ...(typeof rawItem === 'object' && rawItem !== null ? rawItem : {}),
        id: generateId('preset'),
      });
      if (candidate.success) {
        const text = candidate.data.content.trim();
        if (text && !existingTexts.has(text)) {
          globalStore.value.presets.push(candidate.data);
          existingTexts.add(text);
          importedCount++;
        }
      }
    }

    if (importedCount > 0) {
      saveGlobalStore();
      toastr.success(`成功导入 ${importedCount} 条天意预设`);
    } else {
      toastr.info('没有发现新的天意预设条目');
    }
    return importedCount;
  }

  // ===== 全局设置与维护 Actions =====

  function setShowFloatingSeal(visible: boolean): void {
    globalStore.value.showFloatingSeal = visible;
    saveGlobalStore();
  }

  function initScriptButtonOnStartup(): void {
    const res = syncScriptButtonOnStartup(globalStore.value.scriptButtonInitialized);
    isScriptButtonVisible.value = res.visible;
    if (res.shouldMarkInitialized) {
      globalStore.value.scriptButtonInitialized = true;
      saveGlobalStore();
    }
  }

  function syncScriptButtonStateFromTavern(): void {
    isScriptButtonVisible.value = readScriptButtonVisible();
  }

  function setScriptButtonVisible(visible: boolean): void {
    const next = setScriptButtonVisibleInTavern(visible);
    isScriptButtonVisible.value = next;
    if (!globalStore.value.scriptButtonInitialized) {
      globalStore.value.scriptButtonInitialized = true;
      saveGlobalStore();
    }
  }

  // ===== 版本检查与免口令自动更新 Actions =====

  function setAutoCheckUpdate(enabled: boolean): void {
    const next = Boolean(enabled);
    globalStore.value.autoCheckUpdate = next;
    saveGlobalStore();
    updater.onAutoCheckChanged(next);
  }

  function updateSealPosition(x: number, y: number): void {
    globalStore.value.sealPosition = { x: Math.round(x), y: Math.round(y) };
    saveGlobalStore();
  }

  function resetSealPosition(): void {
    globalStore.value.sealPosition = { x: -1, y: 140 };
    globalStore.value.showFloatingSeal = true;
    saveGlobalStore();
    toastr.success('已重置悬浮天命印章位置');
  }

  function setBindTarget(target: BindTarget): void {
    globalStore.value.bindTarget = target;
    saveGlobalStore();
    triggerWorldbookSync(true);
  }

  function setEnableConfirmBlock(val: boolean): void {
    globalStore.value.enableConfirmBlock = val;
    saveGlobalStore();
    triggerWorldbookSync(true);
  }

  function setConfirmDisplayMode(mode: ConfirmDisplayMode): void {
    globalStore.value.confirmDisplayMode = mode;
    saveGlobalStore();
  }

  async function manualForceSync(): Promise<void> {
    triggerWorldbookSync(true);
    await flushWorldbookSync();
    toastr.success('《天意》世界书状态已强制同步完成');
  }

  async function cleanAndRemoveWorldbook(): Promise<void> {
    await scheduler.flush();
    const removed = await purgeManagedWorldbook(globalStore.value.worldbookName);
    refreshWorldbookInspection();
    if (removed) {
      toastr.success(`已解绑并移除世界书「${globalStore.value.worldbookName}」`);
    } else {
      toastr.info('当前酒馆中未找到该世界书或已清理完毕');
    }
  }

  function disposeStore(): void {
    disposeUpdater();
    scheduler.dispose();
  }

  return {
    hasActiveChat,
    globalStore,
    chatState,
    isModalOpen,
    activeTab,
    isSyncing,
    isScriptButtonVisible,
    activeDecrees,
    activeDecreeCount,
    wbStatus,
    updateInfo,
    updateBadgeLevel,
    updateChecking,
    updateApplying,
    updateApplyStatus,
    manualUpdateBanner,
    reloadForChatChange,
    refreshWorldbookInspection,
    flushWorldbookSync,
    setChatEnabled,
    setAwarenessMode,
    addDecree,
    toggleDecree,
    cycleDecreePacing,
    setDecreePacing,
    updateDecreeContent,
    removeDecree,
    moveDecree,
    reorderDecree,
    setAllDecreesEnabled,
    clearChatDecrees,
    saveDecreeToPresets,
    applyPresetToChat,
    updatePreset,
    removePreset,
    movePreset,
    reorderPreset,
    restoreDefaultPresets,
    exportPresetsJson,
    importPresetsJson,
    setShowFloatingSeal,
    initScriptButtonOnStartup,
    syncScriptButtonStateFromTavern,
    setScriptButtonVisible,
    updateSealPosition,
    resetSealPosition,
    setBindTarget,
    setEnableConfirmBlock,
    setConfirmDisplayMode,
    manualForceSync,
    cleanAndRemoveWorldbook,
    openUpdateSection,
    clearManualUpdateBanner,
    checkForUpdates,
    applyOneClickUpdate,
    setAutoCheckUpdate,
    ignoreCurrentUpdate,
    startUpdateSchedule,
    stopUpdateSchedule,
    disposeStore,
  };
});
