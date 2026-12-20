import type { BindTarget, ChatTianyiState, GlobalTianyiStore } from './schema';
import {
  buildTianyiWorldbookEntries,
  TIANYI_ENTRY_KEYS,
  TIANYI_ENTRY_TAG,
} from './worldbook-template';

export interface WorldbookApiAdapter {
  getWorldbookNames: () => string[];
  getWorldbook: (name: string) => Promise<WorldbookEntry[]>;
  createOrReplaceWorldbook: (
    name: string,
    entries?: TypeFest.PartialDeep<WorldbookEntry>[],
    options?: { render?: 'debounced' | 'immediate' },
  ) => Promise<boolean>;
  updateWorldbookWith: (
    name: string,
    updater: (entries: WorldbookEntry[]) => TypeFest.PartialDeep<WorldbookEntry>[],
    options?: { render?: 'debounced' | 'immediate' },
  ) => Promise<WorldbookEntry[]>;
  deleteWorldbook: (name: string) => Promise<boolean>;
  getCharData: (name: 'current' | string) => SillyTavern.v1CharData | null;
  getCharWorldbookNames: (name: 'current' | string) => { primary: string | null; additional: string[] };
  rebindCharWorldbooks: (
    name: 'current' | string,
    books: { primary: string | null; additional: string[] },
  ) => Promise<void>;
  getGlobalWorldbookNames: () => string[];
  rebindGlobalWorldbooks: (names: string[]) => Promise<void>;
}

export interface WorldbookRuntimeStatus {
  exists: boolean;
  boundToCharAdditional: boolean;
  boundToGlobal: boolean;
  activeDecreeCount: number;
  effectiveLocation: 'character_additional' | 'global' | 'dormant';
  hasCurrentCharacter: boolean;
}

const MANAGED_ENTRY_NAMES = new Set<string>([
  '天意·核心夺权法则',
  '天意·正文前确认触发',
  '天意·后置闭合与白描指导',
]);

const MANAGED_ENTRY_KEY_SET = new Set<string>(Object.values(TIANYI_ENTRY_KEYS));

export function createDefaultWorldbookAdapter(): WorldbookApiAdapter {
  return {
    getWorldbookNames: () => getWorldbookNames(),
    getWorldbook: name => getWorldbook(name),
    createOrReplaceWorldbook: (name, entries, options) => createOrReplaceWorldbook(name, entries, options),
    updateWorldbookWith: (name, updater, options) => updateWorldbookWith(name, updater, options),
    deleteWorldbook: name => deleteWorldbook(name),
    getCharData: name => getCharData(name),
    getCharWorldbookNames: name => getCharWorldbookNames(name),
    rebindCharWorldbooks: (name, books) => rebindCharWorldbooks(name, books),
    getGlobalWorldbookNames: () => getGlobalWorldbookNames(),
    rebindGlobalWorldbooks: names => rebindGlobalWorldbooks(names),
  };
}

export function isManagedTianyiEntry(entry: TypeFest.PartialDeep<WorldbookEntry>): boolean {
  const tagVal = entry.extra?.[TIANYI_ENTRY_TAG];
  if (typeof tagVal === 'string' && MANAGED_ENTRY_KEY_SET.has(tagVal)) {
    return true;
  }
  if (typeof entry.name === 'string' && MANAGED_ENTRY_NAMES.has(entry.name)) {
    return true;
  }
  return false;
}

export function mergeTianyiEntries(
  existingEntries: WorldbookEntry[],
  generatedEntries: TypeFest.PartialDeep<WorldbookEntry>[],
): TypeFest.PartialDeep<WorldbookEntry>[] {
  const customEntries = existingEntries.filter(entry => !isManagedTianyiEntry(entry));
  const usedUids = new Set<number>(
    customEntries.map(e => e.uid).filter((uid): uid is number => typeof uid === 'number'),
  );

  let nextUid = 0;
  const normalizedGenerated = generatedEntries.map((entry, idx) => {
    const preferredUid = typeof entry.uid === 'number' ? entry.uid : idx;
    let assignedUid = preferredUid;
    while (usedUids.has(assignedUid)) {
      assignedUid = nextUid++;
    }
    usedUids.add(assignedUid);
    return {
      ...entry,
      uid: assignedUid,
    };
  });

  return [...normalizedGenerated, ...customEntries];
}

export function inspectWorldbookStatus(
  worldbookName: string,
  activeDecreeCount: number,
  adapter: WorldbookApiAdapter = createDefaultWorldbookAdapter(),
): WorldbookRuntimeStatus {
  const allNames = adapter.getWorldbookNames();
  const exists = allNames.includes(worldbookName);
  const currentChar = adapter.getCharData('current');
  const hasCurrentCharacter = currentChar !== null;

  let boundToCharAdditional = false;
  if (hasCurrentCharacter) {
    try {
      const charBooks = adapter.getCharWorldbookNames('current');
      boundToCharAdditional =
        charBooks.additional.includes(worldbookName) || charBooks.primary === worldbookName;
    } catch {
      boundToCharAdditional = false;
    }
  }

  let boundToGlobal: boolean;
  try {
    boundToGlobal = adapter.getGlobalWorldbookNames().includes(worldbookName);
  } catch {
    boundToGlobal = false;
  }

  let effectiveLocation: WorldbookRuntimeStatus['effectiveLocation'] = 'dormant';
  if (exists && activeDecreeCount > 0) {
    if (boundToCharAdditional) {
      effectiveLocation = 'character_additional';
    } else if (boundToGlobal) {
      effectiveLocation = 'global';
    }
  }

  return {
    exists,
    boundToCharAdditional,
    boundToGlobal,
    activeDecreeCount,
    effectiveLocation,
    hasCurrentCharacter,
  };
}

export interface SyncWorldbookPayload {
  hasActiveChat: boolean;
  chatState: ChatTianyiState;
  globalConfig: Pick<GlobalTianyiStore, 'worldbookName' | 'bindTarget' | 'enableConfirmBlock'>;
}

/**
 * 执行一次完整的世界书内容更新与角色次要世界书绑定/解绑同步
 */
export async function executeWorldbookSync(
  payload: SyncWorldbookPayload,
  adapter: WorldbookApiAdapter = createDefaultWorldbookAdapter(),
): Promise<WorldbookRuntimeStatus> {
  const worldbookName = payload.globalConfig.worldbookName.trim() || '天意（外挂用）';
  const bindTarget: BindTarget = payload.globalConfig.bindTarget;

  const activeDecrees =
    payload.hasActiveChat && payload.chatState.enabled
      ? payload.chatState.decrees.filter(d => d.enabled && d.content.trim().length > 0)
      : [];
  const isActive = activeDecrees.length > 0;

  const generatedEntries = buildTianyiWorldbookEntries({
    enabled: isActive,
    awarenessMode: payload.chatState.awarenessMode,
    decrees: isActive ? activeDecrees : [],
    enableConfirmBlock: payload.globalConfig.enableConfirmBlock,
  });

  const existingWorldbooks = adapter.getWorldbookNames();
  const exists = existingWorldbooks.includes(worldbookName);

  if (isActive) {
    if (!exists) {
      await adapter.createOrReplaceWorldbook(worldbookName, generatedEntries, { render: 'debounced' });
    } else {
      await adapter.updateWorldbookWith(
        worldbookName,
        entries => mergeTianyiEntries(entries, generatedEntries),
        { render: 'debounced' },
      );
    }

    const hasChar = adapter.getCharData('current') !== null;

    if (bindTarget === 'character_additional' && hasChar) {
      const charBooks = adapter.getCharWorldbookNames('current');
      if (charBooks.primary !== worldbookName && !charBooks.additional.includes(worldbookName)) {
        await adapter.rebindCharWorldbooks('current', {
          primary: charBooks.primary,
          additional: [...charBooks.additional, worldbookName],
        });
      }
      // 若曾残留在全局世界书中，将其移出以免影响未开启天意的其他角色卡
      const globals = adapter.getGlobalWorldbookNames();
      if (globals.includes(worldbookName)) {
        await adapter.rebindGlobalWorldbooks(globals.filter(name => name !== worldbookName));
      }
    } else {
      // 群聊（无单一当前角色）或用户显式选择全局挂载
      const globals = adapter.getGlobalWorldbookNames();
      if (!globals.includes(worldbookName)) {
        await adapter.rebindGlobalWorldbooks([...globals, worldbookName]);
      }
    }
  } else {
    // 当前聊天无启用天意：将已有世界书条目休眠并从当前角色附加世界书/全局世界书解绑
    if (exists) {
      await adapter.updateWorldbookWith(
        worldbookName,
        entries => mergeTianyiEntries(entries, generatedEntries),
        { render: 'debounced' },
      );
    }

    if (adapter.getCharData('current') !== null) {
      const charBooks = adapter.getCharWorldbookNames('current');
      if (charBooks.additional.includes(worldbookName)) {
        await adapter.rebindCharWorldbooks('current', {
          primary: charBooks.primary,
          additional: charBooks.additional.filter(name => name !== worldbookName),
        });
      }
    }

    const globals = adapter.getGlobalWorldbookNames();
    if (globals.includes(worldbookName)) {
      await adapter.rebindGlobalWorldbooks(globals.filter(name => name !== worldbookName));
    }
  }

  return inspectWorldbookStatus(worldbookName, activeDecrees.length, adapter);
}

/**
 * 彻底解绑并移除天意自动托管的世界书
 */
export async function purgeManagedWorldbook(
  worldbookName: string,
  adapter: WorldbookApiAdapter = createDefaultWorldbookAdapter(),
): Promise<boolean> {
  const target = worldbookName.trim() || '天意（外挂用）';
  if (adapter.getCharData('current') !== null) {
    const charBooks = adapter.getCharWorldbookNames('current');
    if (charBooks.additional.includes(target)) {
      await adapter.rebindCharWorldbooks('current', {
        primary: charBooks.primary,
        additional: charBooks.additional.filter(name => name !== target),
      });
    }
  }

  const globals = adapter.getGlobalWorldbookNames();
  if (globals.includes(target)) {
    await adapter.rebindGlobalWorldbooks(globals.filter(name => name !== target));
  }

  if (adapter.getWorldbookNames().includes(target)) {
    return await adapter.deleteWorldbook(target);
  }
  return false;
}

/**
 * 带防抖与最新快照串行队列的同步调度器，杜绝快速操作时的异步竞态
 */
export class TianyiSyncScheduler {
  private pendingPayload: SyncWorldbookPayload | null = null;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private runningPromise: Promise<WorldbookRuntimeStatus | null> | null = null;
  private readonly adapter: WorldbookApiAdapter;
  private readonly debounceMs: number;
  private readonly onStatusUpdated?: (status: WorldbookRuntimeStatus) => void;

  constructor(options?: {
    adapter?: WorldbookApiAdapter;
    debounceMs?: number;
    onStatusUpdated?: (status: WorldbookRuntimeStatus) => void;
  }) {
    this.adapter = options?.adapter ?? createDefaultWorldbookAdapter();
    this.debounceMs = options?.debounceMs ?? 180;
    this.onStatusUpdated = options?.onStatusUpdated;
  }

  schedule(payload: SyncWorldbookPayload, immediate = false): void {
    this.pendingPayload = payload;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }

    if (immediate) {
      void this.drain();
    } else {
      this.timerId = setTimeout(() => {
        this.timerId = null;
        void this.drain();
      }, this.debounceMs);
    }
  }

  async flush(): Promise<WorldbookRuntimeStatus | null> {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    return await this.drain();
  }

  dispose(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.pendingPayload = null;
  }

  private async drain(): Promise<WorldbookRuntimeStatus | null> {
    if (this.runningPromise) {
      await this.runningPromise;
      if (this.pendingPayload) {
        return await this.drain();
      }
      return null;
    }

    if (!this.pendingPayload) {
      return null;
    }

    const task = async () => {
      let lastStatus: WorldbookRuntimeStatus | null = null;
      while (this.pendingPayload) {
        const snapshot = this.pendingPayload;
        this.pendingPayload = null;
        try {
          lastStatus = await executeWorldbookSync(snapshot, this.adapter);
          this.onStatusUpdated?.(lastStatus);
        } catch (err) {
          console.error('[天意] 同步世界书失败:', err);
        }
      }
      return lastStatus;
    };

    this.runningPromise = task();
    try {
      return await this.runningPromise;
    } finally {
      this.runningPromise = null;
    }
  }
}
