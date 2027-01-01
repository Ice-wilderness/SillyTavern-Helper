export type ReviewSnapshot = Record<string, unknown>;
type CacheEntry = { value: ReviewSnapshot | null; ready: boolean; revision: number; loading?: Promise<boolean> };
type SnapshotStoreOptions = {
  indexedDB: IDBFactory;
  legacyStorage: Pick<Storage, 'getItem' | 'removeItem'>;
  legacyKey: string;
  onError: (error: unknown, phase: string) => void;
  onMigrated?: () => void;
};

const DB_NAME = 'acu_dice_review_snapshots';
const STORE_NAME = 'snapshots';
const clone = <T>(value: T): T => structuredClone(value);
const isSnapshot = (value: unknown): value is ReviewSnapshot =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** 同步内存读取、串行持久化；旧 localStorage 快照只在事务提交后移除。 */
export function createReviewSnapshotStore(options: SnapshotStoreOptions) {
  const cache = new Map<string, CacheEntry>();
  let database: IDBDatabase | null = null;
  let opening: Promise<IDBDatabase> | null = null;
  let initialization: Promise<void> | null = null;
  let queue: Promise<boolean> = Promise.resolve(true);
  let closed = false;
  let pendingSaves = new Map<string, ReviewSnapshot>();
  let saveScheduled = false;
  const entryFor = (contextId: string) => {
    let entry = cache.get(contextId);
    if (!entry) {
      entry = { value: null, ready: false, revision: 0 };
      cache.set(contextId, entry);
      // 大快照最多保留两个聊天的内存副本，其余仍在 IndexedDB。
      if (cache.size > 2) cache.delete(cache.keys().next().value!);
    }
    return entry;
  };
  const open = (): Promise<IDBDatabase> => {
    if (database) return Promise.resolve(database);
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = options.indexedDB.open(DB_NAME, 1);
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error);
      };
      const timeout = setTimeout(() => fail(new Error('审核快照数据库打开超时')), 5000);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      };
      request.onerror = () => fail(request.error);
      request.onblocked = () => fail(new Error('审核快照数据库升级被其他页面阻塞'));
      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        settled = true;
        clearTimeout(timeout);
        database = request.result;
        database.onversionchange = () => {
          database?.close();
          database = null;
          opening = null;
        };
        resolve(database);
      };
    });
    return opening;
  };
  const transact = async <T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore, result: (value: T) => void) => void,
  ): Promise<T> => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      let value: T;
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(transaction.error || new Error('审核快照事务已中止'));
      transaction.onerror = () => reject(transaction.error || new Error('审核快照事务失败'));
      try {
        action(transaction.objectStore(STORE_NAME), result => {
          value = result;
        });
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  };
  const initialize = (fallbackContext: string): Promise<void> => {
    if (initialization) return initialization;
    initialization = (async () => {
      const raw = options.legacyStorage.getItem(options.legacyKey);
      if (raw !== null) {
        let legacy: unknown;
        try {
          legacy = JSON.parse(raw);
        } catch {
          /* 无法解析的旧缓存不能用于审核。 */
        }
        if (isSnapshot(legacy)) {
          const contextId = String(legacy._contextId ?? fallbackContext);
          const snapshot = clone({ ...legacy, _contextId: contextId });
          const entry = entryFor(contextId);
          if (entry.revision === 0) entry.value = snapshot;
          await transact('readwrite', store => {
            const request = store.get(contextId);
            request.onsuccess = () => {
              // 若上次已提交、但尚未来得及清理 localStorage，以 IndexedDB 为准。
              if (request.result === undefined) store.put(snapshot, contextId);
            };
          });
        } else {
          await open();
        }
        // 避免删掉其他页面在迁移期间重新写入的不同快照。
        try {
          if (options.legacyStorage.getItem(options.legacyKey) === raw) {
            options.legacyStorage.removeItem(options.legacyKey);
            options.onMigrated?.();
          }
        } catch (error) {
          // 持久化已成功：清理失败不能阻止后续写入，下次启动再清理。
          options.onError(error, 'legacy_cleanup');
        }
      } else {
        await open();
      }
    })();
    return initialization;
  };
  const enqueue = (phase: string, action: () => Promise<void>): Promise<boolean> => {
    const result = queue.then(async () => {
      try {
        await action();
        return true;
      } catch (error) {
        options.onError(error, phase);
        return false;
      }
    });
    queue = result;
    return result;
  };
  const scheduleSave = () => {
    if (saveScheduled) return;
    saveScheduled = true;
    void enqueue('save', async () => {
      const batch = pendingSaves;
      pendingSaves = new Map();
      saveScheduled = false;
      if (batch.size === 0) return;
      const firstContextId = batch.keys().next().value!;
      await initialize(firstContextId);
      await transact('readwrite', store => {
        batch.forEach((snapshot, contextId) => {
          store.put(snapshot, contextId);
        });
      });
    });
  };
  return {
    isReady: (contextId: string) => cache.get(contextId)?.ready === true,
    prepare(contextId: string): Promise<boolean> {
      if (closed) return Promise.resolve(false);
      const entry = entryFor(contextId);
      if (entry.ready) return Promise.resolve(true);
      if (entry.loading) return entry.loading;
      const revision = entry.revision;
      entry.loading = enqueue('load', async () => {
        try {
          await initialize(contextId);
          const snapshot = await transact<unknown>('readonly', (store, result) => {
            const request = store.get(contextId);
            request.onsuccess = () => result(request.result);
          });
          // 读取过程中可能收到新基线，旧的异步结果不能覆盖它。
          if (entry.revision === revision) entry.value = isSnapshot(snapshot) ? snapshot : null;
        } finally {
          entry.ready = true;
          entry.loading = undefined;
        }
      });
      return entry.loading;
    },
    /** 只读无克隆访问内存基线，供只读 Diff/校验场景避免整库 structuredClone。调用方禁止原地修改返回对象。 */
    peek(contextId: string): Readonly<ReviewSnapshot> | null {
      const entry = cache.get(contextId);
      return entry?.ready && entry.value ? entry.value : null;
    },
    get(contextId: string): ReviewSnapshot | null {
      const entry = cache.get(contextId);
      return entry?.ready && entry.value ? clone(entry.value) : null;
    },
    set(contextId: string, value: ReviewSnapshot): boolean {
      if (closed) return false;
      const entry = entryFor(contextId);
      // 传入与当前已缓存基线完全相同的只读对象引用且上下文一致时，跳过冗余深拷贝与重复写盘。
      if (entry.ready && entry.value === value && entry.value._contextId === contextId) {
        return true;
      }
      try {
        const snapshot =
          value._contextId === contextId ? clone(value) : clone({ ...value, _contextId: contextId });
        entry.value = snapshot;
        entry.ready = true;
        entry.revision++;
        pendingSaves.set(contextId, snapshot);
        scheduleSave();
        return true;
      } catch (error) {
        options.onError(error, 'clone');
        return false;
      }
    },
    flush: () => queue,
    clear(): Promise<boolean> {
      if (closed) return Promise.resolve(false);
      cache.clear();
      pendingSaves.clear();
      return enqueue('clear', async () => {
        await transact('readwrite', store => {
          store.clear();
        });
        options.legacyStorage.removeItem(options.legacyKey);
        initialization = Promise.resolve();
      });
    },
    async close() {
      closed = true;
      await queue;
      database?.close();
      database = null;
    },
  };
}
