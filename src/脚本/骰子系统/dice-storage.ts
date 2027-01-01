type LegacyStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>;
type Options = {
  indexedDB: IDBFactory;
  legacyStorage: LegacyStorage;
  ownsKey: (key: string) => boolean;
  onError: (error: unknown, phase: string) => void;
  onMigrated?: (count: number) => void;
};
type StoredValue = { value: string | null };

/** 保留原始字符串语义，统一承接 JSON、布尔开关和按聊天隔离的存档。 */
export function createDiceStorage(options: Options) {
  const cache = new Map<string, string>();
  let cachedKeys: string[] | null = null;
  let database: IDBDatabase | null = null;
  let initialization: Promise<void> | null = null;
  let queue: Promise<void> = Promise.resolve();
  let failure: unknown;
  let failed = false;
  let initialized = false;
  let closing = false;
  let pending = new Map<string, string | null>();
  let scheduled = false;
  const invalidateKeysCache = () => {
    cachedKeys = null;
  };
  const setCacheEntry = (key: string, value: string) => {
    const isNewKey = !cache.has(key);
    cache.set(key, value);
    if (isNewKey) invalidateKeysCache();
  };
  const deleteCacheEntry = (key: string) => {
    if (cache.delete(key)) invalidateKeysCache();
  };
  const clearCacheEntries = () => {
    if (cache.size > 0) {
      cache.clear();
      invalidateKeysCache();
    }
  };
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const request = options.indexedDB.open('acu_dice_storage', 1);
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error('骰子存储打开超时，请关闭旧页面后重试')), 5000);
      request.onblocked = () => fail(new Error('骰子存储升级被其他页面阻塞'));
      request.onerror = () => fail(request.error);
      request.onupgradeneeded = () => request.result.createObjectStore('values');
      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        database = request.result;
        database.onversionchange = () => {
          closing = true;
          database?.close();
        };
        resolve(database);
      };
    });
  const transaction = <T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore, result: (value: T) => void, abort: (error: unknown) => void) => void,
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      if (!database) {
        reject(new Error('骰子存储尚未打开'));
        return;
      }
      const tx = database.transaction('values', mode);
      let value: T;
      const abort = (error: unknown) => {
        try {
          tx.abort();
        } catch {
          /* 事务可能已因其他请求失败而中止。 */
        }
        reject(error);
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error || new Error('骰子存储事务已中止'));
      tx.onerror = () => reject(tx.error || new Error('骰子存储事务失败'));
      try {
        action(
          tx.objectStore('values'),
          result => {
            value = result;
          },
          abort,
        );
      } catch (error) {
        abort(error);
      }
    });
  const ready = (): Promise<void> => {
    if (initialization) return initialization;
    initialization = (async () => {
      const legacy = new Map<string, string>();
      for (let i = 0; i < options.legacyStorage.length; i++) {
        const key = options.legacyStorage.key(i);
        if (!key || !options.ownsKey(key)) continue;
        const value = options.legacyStorage.getItem(key);
        if (value !== null) legacy.set(key, value);
      }
      await open();
      if (legacy.size > 0) {
        // 整批复制提交前不删除任何旧键；断电或中止后可以安全重试。
        await transaction('readwrite', (store, _result, abort) => {
          legacy.forEach((value, key) => {
            const request = store.get(key);
            request.onsuccess = () => {
              try {
                // 包括删除标记：残留的旧值不能覆盖新版本设置或使已删数据复活。
                if (request.result === undefined) store.put({ value } satisfies StoredValue, key);
              } catch (error) {
                abort(error);
              }
            };
          });
        });
      }
      await transaction('readonly', (store, result) => {
        if (typeof store.getAllKeys === 'function' && typeof store.getAll === 'function') {
          let keys: IDBValidKey[] | null = null;
          let values: StoredValue[] | null = null;
          const finishIfReady = () => {
            if (!keys || !values) return;
            const count = Math.min(keys.length, values.length);
            for (let i = 0; i < count; i++) {
              const key = String(keys[i]);
              const record = values[i] as StoredValue | null;
              if (record && typeof record.value === 'string' && options.ownsKey(key)) {
                setCacheEntry(key, record.value);
              }
            }
            result(undefined);
          };
          const keysRequest = store.getAllKeys();
          const valuesRequest = store.getAll();
          keysRequest.onsuccess = () => {
            keys = keysRequest.result || [];
            finishIfReady();
          };
          valuesRequest.onsuccess = () => {
            values = (valuesRequest.result || []) as StoredValue[];
            finishIfReady();
          };
          return;
        }
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            result(undefined);
            return;
          }
          const record = cursor.value as StoredValue | null;
          if (record && typeof record.value === 'string' && options.ownsKey(String(cursor.key)))
            setCacheEntry(String(cursor.key), record.value);
          cursor.continue();
        };
      });
      let removed = 0;
      for (const [key, value] of legacy) {
        try {
          if (options.legacyStorage.getItem(key) === value) {
            options.legacyStorage.removeItem(key);
            removed++;
          }
        } catch (error) {
          options.onError(error, 'legacy_cleanup');
        }
      }
      initialized = true;
      if (removed > 0) options.onMigrated?.(removed);
    })().catch(error => {
      clearCacheEntries();
      database?.close();
      database = null;
      options.onError(error, 'initialize');
      throw error;
    });
    return initialization;
  };
  const check = (key?: string) => {
    if (!initialized || closing) throw new Error('骰子存储未就绪或正在关闭');
    if (key !== undefined && !options.ownsKey(key)) throw new Error(`拒绝操作非骰子存储键：${key}`);
  };
  const schedulePersist = () => {
    if (scheduled) return;
    scheduled = true;
    queue = queue
      .then(async () => {
        const batch = pending;
        pending = new Map();
        scheduled = false;
        await transaction<void>('readwrite', store => {
          batch.forEach((value, key) => store.put({ value } satisfies StoredValue, key));
        });
      })
      .catch(error => {
        failure = error;
        failed = true;
        options.onError(error, 'save');
      });
  };
  const persistOne = (key: string, value: string | null) => {
    pending.set(key, value);
    schedulePersist();
  };
  const persist = (changes: ReadonlyMap<string, string | null>) => {
    changes.forEach((value, key) => pending.set(key, value));
    schedulePersist();
  };
  return {
    ready,
    get length() {
      check();
      return cache.size;
    },
    key(index: number): string | null {
      check();
      if (!Number.isInteger(index) || index < 0 || index >= cache.size) return null;
      if (cachedKeys === null) cachedKeys = [...cache.keys()];
      return cachedKeys[index] ?? null;
    },
    getItem(key: string): string | null {
      check(key);
      return cache.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      check(key);
      const text = String(value);
      setCacheEntry(key, text);
      persistOne(key, text);
    },
    removeItem(key: string) {
      check(key);
      deleteCacheEntry(key);
      persistOne(key, null);
    },
    clear() {
      check();
      const changes = new Map([...cache.keys()].map(key => [key, null] as const));
      clearCacheEntries();
      if (changes.size > 0) persist(changes);
    },
    async flush() {
      await queue;
      // 不能把内存更新误报为已保存；出现过写入错误时需重载并检查数据。
      if (failed) throw failure;
    },
    async close() {
      closing = true;
      try {
        if (initialization) await initialization;
        await queue;
      } finally {
        database?.close();
        database = null;
      }
    },
  };
}
