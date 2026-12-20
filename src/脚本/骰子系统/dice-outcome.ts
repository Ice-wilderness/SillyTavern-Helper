export type DiceOutcomeResultType =
  'critSuccess' | 'extremeSuccess' | 'success' | 'warning' | 'failure' | 'critFailure';

type OutcomeIdentity = { id?: string; name?: string; priority: number };

const RESULT_IDS: Record<string, DiceOutcomeResultType> = {
  crit_success: 'critSuccess',
  critical_success: 'critSuccess',
  succeed_with_style: 'critSuccess',
  extreme_success: 'extremeSuccess',
  hard_success: 'extremeSuccess',
  success: 'success',
  growth_success: 'success',
  strong_hit: 'success',
  weak_hit: 'success',
  triple_success: 'success',
  tie: 'warning',
  failure: 'failure',
  growth_failure: 'failure',
  unmet: 'failure',
  miss: 'failure',
  crit_failure: 'critFailure',
  critical_failure: 'critFailure',
};

const RESULT_NAMES: Record<string, DiceOutcomeResultType> = {
  大成功: 'critSuccess',
  'critical success': 'critSuccess',
  极难成功: 'extremeSuccess',
  困难成功: 'extremeSuccess',
  普通成功: 'success',
  成功: 'success',
  大失败: 'critFailure',
  'critical failure': 'critFailure',
  失败: 'failure',
  平手: 'warning',
};

export function getAdvancedOutcomeResultType(outcome: OutcomeIdentity): DiceOutcomeResultType {
  // priority 只控制分支匹配顺序：极难成功和大失败也可以具有很高优先级。
  const id = String(outcome.id || '')
    .trim()
    .toLowerCase();
  if (Object.hasOwn(RESULT_IDS, id)) return RESULT_IDS[id];
  const name = String(outcome.name || '')
    .trim()
    .replace(/[!！]+$/u, '')
    .trim()
    .toLowerCase();
  if (Object.hasOwn(RESULT_NAMES, name)) return RESULT_NAMES[name];
  // 未明确标识的自定义分支保留成功/失败推断，但绝不能凭优先级发放必定成长。
  if (outcome.priority <= 30) return 'extremeSuccess';
  if (outcome.priority < 50) return 'success';
  if (outcome.priority === 50) return 'warning';
  if (outcome.priority < 90) return 'failure';
  return 'critFailure';
}
