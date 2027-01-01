export type DatabaseTableUpdateMeta = {
  persisted?: boolean;
};

export type DatabaseTableUpdateCallback = (
  tableData?: unknown,
  meta?: DatabaseTableUpdateMeta,
  ...rest: unknown[]
) => void;

export type DatabaseFillStartCallback = (...args: unknown[]) => void;

type DatabaseCallback = (...args: unknown[]) => void;

export type DatabaseCallbackApi = {
  registerTableUpdateCallback: (callback: DatabaseTableUpdateCallback) => void;
  unregisterTableUpdateCallback?: (callback: DatabaseTableUpdateCallback) => void;
  registerTableFillStartCallback?: (callback: DatabaseFillStartCallback) => void;
  unregisterTableFillStartCallback?: (callback: DatabaseFillStartCallback) => void;
};

export const describeDatabaseCallbackError = (error: unknown): Record<string, string> => {
  // 回调可能跨 iframe 执行，不能只用 instanceof Error 判断。
  if (error && typeof error === 'object' && 'message' in error) {
    const value = error as { name?: unknown; message: unknown; stack?: unknown };
    return {
      name: String(value.name || 'Error'),
      message: String(value.message),
      ...(typeof value.stack === 'string' ? { stack: value.stack } : {}),
    };
  }
  return { message: String(error) };
};

export function subscribeDatabaseUpdates(
  api: DatabaseCallbackApi,
  handlers: {
    onUpdate: DatabaseTableUpdateCallback;
    onFillStart: DatabaseFillStartCallback;
    onError: (error: unknown, phase: 'table_update' | 'table_fill_start' | 'unsubscribe') => void;
  },
): { dispose: () => void } {
  let disposed = false;
  const invoke = (phase: 'table_update' | 'table_fill_start', callback: DatabaseCallback, args: unknown[]) => {
    if (disposed) return;
    try {
      callback(...args);
    } catch (error) {
      handlers.onError(error, phase);
    }
  };
  // 稳定的订阅函数转发到最新处理器，允许属性生成期间临时暂停刷新，
  // 同时完整透传新版数据库的 (tableData, { persisted }) 等参数。
  function handleUpdate(tableData?: unknown, meta?: DatabaseTableUpdateMeta, ...rest: unknown[]) {
    const args: unknown[] =
      rest.length > 0
        ? [tableData, meta, ...rest]
        : meta !== undefined
          ? [tableData, meta]
          : tableData !== undefined
            ? [tableData]
            : [];
    invoke('table_update', handlers.onUpdate as DatabaseCallback, args);
  }
  function handleFillStart(...args: unknown[]) {
    invoke('table_fill_start', handlers.onFillStart, args);
  }
  api.registerTableUpdateCallback(handleUpdate);
  api.registerTableFillStartCallback?.(handleFillStart);
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      // 新版数据库（3.1.0+）已公开 unregisterTableFillStartCallback；旧版（如 naiv1.2.9）缺失时仍由 disposed 阻断执行。
      const unsubscribes: Array<[((callback: DatabaseCallback) => void) | undefined, DatabaseCallback]> = [
        [api.unregisterTableUpdateCallback as ((callback: DatabaseCallback) => void) | undefined, handleUpdate as DatabaseCallback],
        [api.unregisterTableFillStartCallback, handleFillStart],
      ];
      for (const [unsubscribe, callback] of unsubscribes) {
        try {
          unsubscribe?.call(api, callback);
        } catch (error) {
          handlers.onError(error, 'unsubscribe');
        }
      }
    },
  };
}
