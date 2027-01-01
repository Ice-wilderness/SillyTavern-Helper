export type GrowthCandidate = {
  characterName: string;
  attributeName: string;
  success: boolean;
  criticalSuccess?: boolean;
  /** 本次检定的来源 ID，用于区分复制的楼层变量。 */
  checkId?: string;
};

export type PendingGrowthCheck = {
  id: string;
  resultText: string;
  candidates: GrowthCandidate[];
};

export type GrowthRoll = {
  oldValue: number;
  newValue: number;
  roll: number | null;
  gainRoll: number | null;
  status: 'grown' | 'failed' | 'capped';
};

export function rollAttributeGrowth(value: number, rollDie: (sides: number) => number, guaranteed = false): GrowthRoll {
  if (!Number.isFinite(value) || value < 0) throw new Error('成长属性必须是非负数值');
  const result: GrowthRoll = { oldValue: value, newValue: value, roll: null, gainRoll: null, status: 'capped' };
  if (value >= 100) return result;
  const roll = (sides: number) => {
    const rolled = rollDie(sides);
    if (!Number.isInteger(rolled) || rolled < 1 || rolled > sides) throw new Error(`无效的 1D${sides} 成长骰结果`);
    return rolled;
  };
  result.roll = guaranteed ? null : roll(100);
  result.status = 'failed';
  if (guaranteed || (result.roll !== null && (result.roll > value || result.roll >= 96))) {
    result.gainRoll = roll(10);
    result.newValue = Math.min(100, value + result.gainRoll);
    result.status = 'grown';
  }
  return result;
}

const CHECK_RESULT_BLOCK_PATTERN = /<meta:检定结果>[\s\S]*?<\/meta:检定结果>/gi;
const WHITESPACE_COLLAPSE_PATTERN = /\s+/g;

type StagedGrowthCheck = PendingGrowthCheck & {
  parsedBlocks: readonly string[];
};

/** 只暂存本脚本生成的检定；用户楼层实际保留的最后一次同属性检定才可结算。 */
export function createSentGrowthTracker(options: {
  normalizeText: (text: string) => string;
  attributeKey: (name: string) => string;
  isPlayer: (name: string) => boolean;
  diagnose?: (message: string, details: Record<string, unknown>) => void;
}) {
  let context: string | null = null;
  let pending: StagedGrowthCheck[] = [];
  const blocks = (text: string): string[] =>
    (options.normalizeText(text).match(CHECK_RESULT_BLOCK_PATTERN) || []).map(block =>
      block.replace(WHITESPACE_COLLAPSE_PATTERN, ' ').trim(),
    );

  return {
    clear() {
      context = null;
      pending = [];
    },
    stage(contextId: string, check: PendingGrowthCheck, composerText: string) {
      if (context !== contextId) {
        context = contextId;
        pending = [];
      }
      const visibleBlocks = new Set(blocks(composerText));
      // 被重投覆盖或从输入框删除的结果不能留到后续楼层结算。
      pending = pending.filter(item => item.parsedBlocks.every(block => visibleBlocks.has(block)));
      if (!check.id || pending.some(item => item.id === check.id)) return false;
      const resultBlocks = blocks(check.resultText);
      if (resultBlocks.length === 0 || !resultBlocks.every(block => visibleBlocks.has(block))) {
        options.diagnose?.('未暂存：输入框没有保留完整检定结果', { checkId: check.id });
        return false;
      }
      pending.push({
        ...check,
        candidates: check.candidates.map(candidate => ({ ...candidate })),
        parsedBlocks: resultBlocks,
      });
      if (pending.length > 200) pending.shift();
      options.diagnose?.('已暂存，等待实际发送', { checkId: check.id, pending: pending.length });
      return true;
    },
    take(contextId: string, sentText: string): GrowthCandidate[] {
      const checks = context === contextId ? pending : [];
      pending = [];
      const sentBlocks = blocks(sentText);
      const sentBlockSet = new Set(sentBlocks);
      const retained = checks.filter(item => item.parsedBlocks.every(block => sentBlockSet.has(block)));
      // 同一块对应多次暂存时取后一次；按 O(1) 映射替代每块反向遍历与重复正则解析。
      const latestCheckByBlock = new Map<string, StagedGrowthCheck>();
      for (const item of retained) {
        for (const block of item.parsedBlocks) {
          latestCheckByBlock.set(block, item);
        }
      }
      const selected = new Map<string, GrowthCandidate>();
      // 按最终楼层中的顺序覆盖；同属性最后一次是失败时，不奖励此前的成功。
      for (const block of sentBlocks) {
        const check = latestCheckByBlock.get(block);
        if (!check) continue;
        for (const candidate of check.candidates) {
          if (!options.isPlayer(candidate.characterName) || !candidate.attributeName.trim()) continue;
          selected.set(options.attributeKey(candidate.attributeName), { ...candidate, checkId: check.id });
        }
      }
      const candidates = [...selected.values()].filter(candidate => candidate.success);
      options.diagnose?.('发送匹配', {
        staged: checks.length,
        sentBlocks: sentBlocks.length,
        matched: retained.length,
        playerAttributes: selected.size,
        successfulAttributes: candidates.length,
      });
      return candidates;
    },
  };
}
