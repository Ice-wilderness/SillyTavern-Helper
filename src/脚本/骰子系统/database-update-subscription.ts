type DatabaseCallback = (...args: unknown[]) => void;
type DatabaseCallbackApi = {
  registerTableUpdateCallback: (callback: DatabaseCallback) => void;
  unregisterTableUpdateCallback?: (callback: DatabaseCallback) => void;
  registerTableFillStartCallback?: (callback: DatabaseCallback) => void;
  unregisterTableFillStartCallback?: (callback: DatabaseCallback) => void;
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
    onUpdate: DatabaseCallback;
    onFillStart: DatabaseCallback;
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
  // 稳定的订阅函数转发到最新处理器，允许属性生成期间临时暂停刷新。
  function handleUpdate(...args: unknown[]) {
    invoke('table_update', handlers.onUpdate, args);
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
      // naiv1.2.9 没有公开取消填表开始回调的接口，disposed 同样使其失效。
      for (const [unsubscribe, callback] of [
        [api.unregisterTableUpdateCallback, handleUpdate],
        [api.unregisterTableFillStartCallback, handleFillStart],
      ] as const) {
        try {
          unsubscribe?.call(api, callback);
        } catch (error) {
          handlers.onError(error, 'unsubscribe');
        }
      }
    },
  };
}
