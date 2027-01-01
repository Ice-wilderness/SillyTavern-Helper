export type GrowthHistoryResult = {
  attributeName: string;
  sourceAttributeName?: string;
  status: string;
  oldValue?: number;
  newValue?: number;
  roll?: number | null;
  gainRoll?: number | null;
  guaranteed?: boolean;
  messageId?: number;
  error?: string;
};

export function formatGrowthHistoryResult(result: GrowthHistoryResult): string {
  const prefix = `${result.attributeName}：`;
  const reason = result.guaranteed ? '大成功，必定成长' : `成长骰 ${result.roll ?? '未掷'}`;
  switch (result.status) {
    case 'grown':
      return `${prefix}成长成功，${reason}，增加骰 ${result.gainRoll}，${result.oldValue} → ${result.newValue}（+${Number(result.newValue) - Number(result.oldValue)}）`;
    case 'failed':
      return `${prefix}成长失败，${reason}，属性保持 ${result.oldValue}`;
    case 'capped':
      return `${prefix}已达上限，属性保持 ${result.oldValue}`;
    case 'error':
      return `${prefix}成长出错：${result.error || '未知错误'}${result.gainRoll != null ? `（增加骰 ${result.gainRoll}，尚未确认写入）` : ''}`;
    case 'processing':
      return `${prefix}成长结算中`;
    case 'pending':
      return `${prefix}未结算（待发送或已被覆盖）`;
    case 'check_failed':
      return `${prefix}未触发成长（检定失败）`;
    case 'npc':
      return `${prefix}未触发成长（非主角）`;
    default:
      return `${prefix}未结算（结果未保留在输入框中）`;
  }
}

export function getGrowthHistoryLines(item: Record<string, unknown>): string[] {
  return Array.isArray(item.automaticGrowthResults)
    ? item.automaticGrowthResults.map(result => formatGrowthHistoryResult(result as GrowthHistoryResult))
    : [];
}

export function mergeGrowthHistoryResult(
  item: Record<string, unknown>,
  result: GrowthHistoryResult,
): GrowthHistoryResult[] {
  const results = Array.isArray(item.automaticGrowthResults)
    ? (item.automaticGrowthResults as GrowthHistoryResult[]).filter(
        previous =>
          previous.attributeName !== result.attributeName &&
          (previous.sourceAttributeName || previous.attributeName) !==
            (result.sourceAttributeName || result.attributeName),
      )
    : [];
  return [...results, { ...result }];
}

export type StoredDiceHistoryRecord = {
  id?: number;
  eventType: 'check' | 'contest';
  timestamp: number;
  chatId: string;
  characterId: string;
  success: boolean;
  attrName: string;
  formula: string;
  total: number;
  target: number;
  outcomeText: string;
  detailId?: string;
  details?: Record<string, unknown>;
};

/** 旧数据库只存统计摘要；显示真实保存的字段，并明确标识缺失的详情。 */
export function restoreDiceHistoryRecord(record: StoredDiceHistoryRecord): Record<string, unknown> {
  const fallback: Record<string, unknown> = {
    success: record.success,
    attrName: record.attrName,
    formula: record.formula,
    total: record.total,
    target: record.target,
    outcomeText: record.outcomeText,
    detailId: record.detailId || `legacy-history-${record.id}`,
    detailLines: [
      '旧版记录：未保存完整检定详情及成长结果。',
      `属性: ${record.attrName}`,
      `公式: ${record.formula}`,
      `数值: ${record.total} / ${record.target}`,
      `结果: ${record.outcomeText}`,
    ],
  };
  if (record.eventType === 'contest') {
    Object.assign(fallback, {
      message: record.outcomeText,
      left: { name: record.attrName, roll: record.total, target: record.target },
      right: { name: '对抗方（旧版未保存）' },
    });
  }
  return {
    ...fallback,
    ...record.details,
    historyType: record.eventType,
    timestamp: record.timestamp,
    chatId: record.chatId,
    characterId: record.characterId,
  };
}

export type DiceHistoryScope = 'chat' | 'character' | 'global';
export type DiceHistoryContext = { chatId: string; characterId: string };
export type DiceHistoryQueryStrategy =
  | 'empty'
  | 'index:chatCharacter'
  | 'index:chatId'
  | 'index:characterId'
  | 'full_scan';

export type DiceHistoryIndexQueryPlan = {
  strategy: DiceHistoryQueryStrategy;
  indexName?: 'chatCharacter' | 'chatId' | 'characterId';
  key?: IDBValidKey;
};

export function filterDiceHistoryByScope<T extends { chatId: string; characterId: string }>(
  records: T[],
  scope: DiceHistoryScope,
  context: DiceHistoryContext,
): T[] {
  if (scope === 'global') return records;
  if (scope === 'character') {
    return context.characterId === 'unknown_character'
      ? []
      : records.filter(item => item.characterId === context.characterId);
  }
  if (context.chatId === 'unknown_chat') return [];
  return records.filter(
    item =>
      item.chatId === context.chatId &&
      (context.characterId === 'unknown_character' || item.characterId === context.characterId),
  );
}

/** 根据查询范围和当前对象存储实际存在的索引选择最优 IndexedDB 读取策略；旧库缺索引时自动回退全表扫描。 */
export function selectDiceHistoryIndexQuery(
  store: Pick<IDBObjectStore, 'indexNames'>,
  scope: DiceHistoryScope,
  context: DiceHistoryContext,
): DiceHistoryIndexQueryPlan {
  if (scope === 'global') return { strategy: 'full_scan' };
  const hasIndex = (name: string): boolean => {
    const names = store.indexNames;
    if (!names) return false;
    if (typeof names.contains === 'function') return names.contains(name);
    return Array.from(names).includes(name);
  };
  if (scope === 'character') {
    if (context.characterId === 'unknown_character') return { strategy: 'empty' };
    if (hasIndex('characterId')) {
      return { strategy: 'index:characterId', indexName: 'characterId', key: context.characterId };
    }
    return { strategy: 'full_scan' };
  }
  if (context.chatId === 'unknown_chat') return { strategy: 'empty' };
  if (context.characterId !== 'unknown_character' && hasIndex('chatCharacter')) {
    return {
      strategy: 'index:chatCharacter',
      indexName: 'chatCharacter',
      key: [context.chatId, context.characterId],
    };
  }
  if (context.characterId === 'unknown_character' && hasIndex('chatId')) {
    return { strategy: 'index:chatId', indexName: 'chatId', key: context.chatId };
  }
  return { strategy: 'full_scan' };
}

/** 优先通过已建 IndexedDB 索引按范围读取历史记录；仅在全局查询或旧库缺少对应索引时回退全表扫描。 */
export function queryDiceHistoryByScope<T extends { chatId: string; characterId: string } = StoredDiceHistoryRecord>(
  store: IDBObjectStore,
  scope: DiceHistoryScope,
  context: DiceHistoryContext,
  keyRange?: Pick<typeof IDBKeyRange, 'only'>,
): Promise<T[]> {
  const plan = selectDiceHistoryIndexQuery(store, scope, context);
  if (plan.strategy === 'empty') return Promise.resolve([]);
  return new Promise<T[]>((resolve, reject) => {
    let request: IDBRequest<T[]>;
    if (plan.indexName && plan.key !== undefined) {
      const rangeCtor = keyRange ?? (typeof IDBKeyRange !== 'undefined' ? IDBKeyRange : undefined);
      const query = rangeCtor && typeof rangeCtor.only === 'function' ? rangeCtor.only(plan.key) : plan.key;
      request = store.index(plan.indexName).getAll(query) as IDBRequest<T[]>;
    } else {
      request = store.getAll() as IDBRequest<T[]>;
    }
    request.onsuccess = () => {
      const records = (request.result || []) as T[];
      resolve(plan.strategy === 'full_scan' ? filterDiceHistoryByScope(records, scope, context) : records);
    };
    request.onerror = () => reject(request.error || new Error('读取掷骰历史记录失败'));
  });
}
