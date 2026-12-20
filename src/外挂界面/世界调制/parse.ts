export const EMPTY_TEXT = '✨ 世界纯净如初，暂无法则加持 ✨';
// 标签被正文或思考段提及时，不允许从该位置跨过真正区块的起始标签。
export const RULE_PATTERN = /<\s*(当前世界法则|世界规则栏)\s*>(?:(?!<\s*(?:当前世界法则|世界规则栏)\s*>)[\s\S])*?<\s*\/\s*\1\s*>|✨\s*世界纯净如初[，,]\s*暂无法则加持\s*✨/g;
export const RECEIPT_PATTERN = /<世界调制记录\s*>(?:(?!<世界调制记录\s*>)[\s\S])*?<\/世界调制记录\s*>/g;

function withoutThinking(message: string): string {
  return message.replace(/<(thinking|think|analysis)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '\n');
}

export function decodeText(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity: string, key: string) => {
    key = key.toLowerCase();
    if (key[0] !== '#') return named[key];
    const point = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point)
      : entity;
  });
}

export function findRuleSource(message: string): string {
  return (withoutThinking(message).match(RULE_PATTERN) ?? []).join('\n');
}

export function findReceiptSource(message: string): string {
  return (withoutThinking(message).match(RECEIPT_PATTERN) ?? []).join('\n');
}

export type WorldRule = { number: number; title: string; desc: string };

export function parseRules(raw: string) {
  const wrapper = raw.match(/^\s*<\s*(当前世界法则|世界规则栏)\s*>([\s\S]*?)<\s*\/\s*\1\s*>\s*$/);
  const content = (wrapper ? wrapper[2] : raw).trim();
  const isEmptyText = /^✨\s*世界纯净如初[，,]\s*暂无法则加持\s*✨$/.test(content);
  const starts = Array.from(content.matchAll(/<编号\s*>/g), match => match.index!);
  const rules: WorldRule[] = [];
  const issues: string[] = [];
  let invalid = 0;
  starts.forEach((start, index) => {
    const block = content.slice(start, starts[index + 1] ?? content.length);
    const match = block.match(/^<编号\s*>\s*(\d+)\s*<\/编号\s*>\s*<规则\s*>([\s\S]*?)<\/规则\s*>\s*<详细内容\s*>([\s\S]*?)<\/详细内容\s*>\s*$/);
    if (!match || !match[2].trim() || !match[3].trim()) { invalid++; return; }
    rules.push({ number: Number(match[1]), title: decodeText(match[2].trim()), desc: decodeText(match[3].trim()) });
  });
  if (!wrapper && !isEmptyText) issues.push('区块标签缺失或未闭合');
  if (invalid) issues.push(`${invalid}条规则字段不完整`);
  if (starts.length ? content.slice(0, starts[0]).trim().length > 0 : !isEmptyText) issues.push('存在无法识别的内容');
  if (rules.some((rule, index) => !Number.isSafeInteger(rule.number) || rule.number !== index + 1)) issues.push('编号不连续或重复，请按原文核对');
  return { rules, issues, empty: isEmptyText && issues.length === 0 };
}

export const RECEIPT_FIELDS = ['目标', '指令', '范围', '状态', '概览'] as const;
export function parseReceipt(raw: string) {
  const wrapper = raw.match(/^\s*<世界调制记录\s*>([\s\S]*?)<\/世界调制记录\s*>\s*$/);
  let rest = (wrapper ? wrapper[1] : raw).trim();
  const fields = {} as Record<(typeof RECEIPT_FIELDS)[number], string>;
  let valid = Boolean(wrapper);
  for (const name of RECEIPT_FIELDS) {
    const match = rest.match(new RegExp(`^<${name}\\s*>([\\s\\S]*?)<\\/${name}\\s*>\\s*`));
    fields[name] = match ? decodeText(match[1].trim()) : '';
    if (match) rest = rest.slice(match[0].length);
    if (!fields[name]) valid = false;
  }
  return { fields, valid: valid && rest.length === 0 };
}
