export interface ColumnDisplayRules {
  stripBracketContent: boolean;
  aliases: Record<string, string>;
}

const COLUMN_BRACKET_RX = /[\(（\[【][^)）\]】]*[\)）\]】]/g;

/**
 * 移除列名中的中英文圆括号与方括号片段。
 */
export function stripColumnHeaderBrackets(headerName: string): string {
  return String(headerName || '')
    .trim()
    .replace(COLUMN_BRACKET_RX, '')
    .trim();
}

/**
 * 解析数据卡片中列的显示名：
 * 1. 若配置了原始列名的精确别名，优先返回该别名；
 * 2. 默认关闭 stripBracketContent 时完整保留原始列名（如“对主角的了解(已知)”“对主角的了解(未知)”）；
 * 3. 若显式开启 stripBracketContent，但去括号后为空或与同表其他列发生重名冲突，自动回退保留原始列名，避免丢失括号内的区分信息。
 */
export function resolveColumnDisplayName(
  headerName: string,
  rules: ColumnDisplayRules,
  siblingHeaders?: readonly string[],
): string {
  const rawHeader = String(headerName || '').trim();
  if (!rawHeader) return '';

  const aliases = rules?.aliases || {};
  if (Object.prototype.hasOwnProperty.call(aliases, rawHeader) && aliases[rawHeader]) {
    return aliases[rawHeader];
  }

  if (!rules?.stripBracketContent) {
    return rawHeader;
  }

  const stripped = stripColumnHeaderBrackets(rawHeader);
  if (!stripped) {
    return rawHeader;
  }

  if (Array.isArray(siblingHeaders) && siblingHeaders.length > 1) {
    const hasCollision = siblingHeaders.some(other => {
      const otherRaw = String(other || '').trim();
      if (!otherRaw || otherRaw === rawHeader) return false;
      return stripColumnHeaderBrackets(otherRaw) === stripped;
    });
    if (hasCollision) {
      return rawHeader;
    }
  }

  return aliases[stripped] || stripped;
}
