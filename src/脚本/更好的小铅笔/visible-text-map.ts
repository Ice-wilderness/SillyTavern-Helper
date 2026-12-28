export interface VisibleTextMap {
  /** 从正则后 HTML/Markdown 文本提取出的可见纯文本 */
  text: string;
  /** starts[i] 表示 text[i] 在输入字符串中的起始偏移 */
  starts: number[];
  /** ends[i] 表示 text[i] 在输入字符串中的结束偏移（开区间） */
  ends: number[];
}

const SKIP_BLOCK_TAGS = new Set(['style', 'custom-style', 'script', 'noscript', 'template', 'svg']);

const BLOCK_BREAK_TAGS = new Set([
  'br',
  'p',
  'div',
  'li',
  'ul',
  'ol',
  'tr',
  'td',
  'th',
  'table',
  'thead',
  'tbody',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'hr',
  'section',
  'article',
  'header',
  'footer',
  'aside',
  'pre',
  'summary',
  'details',
  'figure',
  'figcaption',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
};

function decodeHtmlEntityAt(input: string, pos: number): { decoded: string; end: number } | null {
  if (input[pos] !== '&') return null;
  const semi = input.indexOf(';', pos + 1);
  if (semi === -1 || semi - pos > 12) return null;

  const body = input.slice(pos + 1, semi);
  if (!body) return null;

  if (body[0] === '#') {
    const isHex = body[1] === 'x' || body[1] === 'X';
    const numStr = isHex ? body.slice(2) : body.slice(1);
    if (!numStr || (isHex ? !/^[0-9a-f]+$/i.test(numStr) : !/^\d+$/.test(numStr))) {
      return null;
    }
    const codePoint = parseInt(numStr, isHex ? 16 : 10);
    if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return null;
    try {
      return { decoded: String.fromCodePoint(codePoint), end: semi + 1 };
    } catch {
      return null;
    }
  }

  const lower = body.toLowerCase();
  if (lower in NAMED_ENTITIES) {
    return { decoded: NAMED_ENTITIES[lower], end: semi + 1 };
  }
  return null;
}

/**
 * 在 pos 处尝试匹配 HTML 注释、忽略块（<style>/<script>/<svg> 等）或 HTML 标签。
 */
function matchHtmlConstructAt(
  input: string,
  pos: number,
): { end: number; insertNewline: boolean } | null {
  if (input[pos] !== '<') return null;

  // HTML 注释 <!-- ... -->
  if (input.startsWith('<!--', pos)) {
    const closeIdx = input.indexOf('-->', pos + 4);
    return {
      end: closeIdx === -1 ? input.length : closeIdx + 3,
      insertNewline: false,
    };
  }

  // 匹配合法标签头：<tag ...> 或 </tag>
  const slice = input.slice(pos, Math.min(input.length, pos + 4096));
  const tagMatch = slice.match(/^<(\/?)([a-zA-Z][\w:-]*)(?:\s[^<>]*?)?\/?>/);
  if (!tagMatch) return null;

  const isClosing = tagMatch[1] === '/';
  const tagName = tagMatch[2].toLowerCase();
  const tagEnd = pos + tagMatch[0].length;

  // 整块跳过的非可见标签（如正则注入的 <style> / <custom-style> / <script> / <svg>）
  if (!isClosing && SKIP_BLOCK_TAGS.has(tagName) && !tagMatch[0].endsWith('/>')) {
    const closeRe = new RegExp(`<\\/${tagName}\\s*>`, 'i');
    const rest = input.slice(tagEnd);
    const closeMatch = closeRe.exec(rest);
    return {
      end: closeMatch ? tagEnd + closeMatch.index + closeMatch[0].length : input.length,
      insertNewline: false,
    };
  }

  const insertNewline = BLOCK_BREAK_TAGS.has(tagName);
  return { end: tagEnd, insertNewline };
}

/**
 * 尝试在 pos 处匹配 Markdown 链接/图片：`[label](url)` 或 `![alt](url)`
 * 仅保留 label/alt 文本的字符映射，跳过括号和 URL。
 */
function matchMarkdownLinkAt(
  input: string,
  pos: number,
): { labelStart: number; labelEnd: number; end: number } | null {
  const isImage = input[pos] === '!' && input[pos + 1] === '[';
  const openBracket = isImage ? pos + 1 : pos;
  if (input[openBracket] !== '[') return null;

  // 不跨行匹配，避免误伤大段括号文本
  const lineEnd = input.indexOf('\n', openBracket + 1);
  const searchLimit = lineEnd === -1 ? Math.min(input.length, openBracket + 500) : Math.min(lineEnd, openBracket + 500);

  const closeBracket = input.indexOf(']', openBracket + 1);
  if (closeBracket === -1 || closeBracket >= searchLimit) return null;
  if (input[closeBracket + 1] !== '(') return null;

  const closeParen = input.indexOf(')', closeBracket + 2);
  if (closeParen === -1 || closeParen > searchLimit + 500) return null;
  const urlInner = input.slice(closeBracket + 2, closeParen);
  if (urlInner.includes('\n')) return null;

  return {
    labelStart: openBracket + 1,
    labelEnd: closeBracket,
    end: closeParen + 1,
  };
}

/**
 * 将经过酒馆显示正则处理的中间文本（含 HTML、CSS、实体与常见 Markdown 结构）
 * 转换为可见纯文本，并保留每个字符在输入串中的精确 [start, end) 坐标表。
 */
export function buildVisibleTextMap(input: string): VisibleTextMap {
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];

  const pushChar = (ch: string, start: number, end: number) => {
    chars.push(ch);
    starts.push(start);
    ends.push(end);
  };

  const pushSoftNewline = (boundaryPos: number) => {
    if (chars.length === 0 || chars[chars.length - 1] === '\n') return;
    pushChar('\n', boundaryPos, boundaryPos);
  };

  let i = 0;
  let atLineStart = true;
  let inFencedCode = false;
  let fenceChar = '';

  while (i < input.length) {
    // 1. 行首 Markdown 块级前缀（围栏代码块 / 标题 # / 引用 >）
    if (atLineStart) {
      let wsEnd = i;
      while (wsEnd < input.length && (input[wsEnd] === ' ' || input[wsEnd] === '\t')) {
        wsEnd += 1;
      }

      // 围栏代码块 ``` 或 ~~~
      const fenceMatch = input.slice(wsEnd, wsEnd + 64).match(/^(`{3,}|~{3,})[^\n]*/);
      if (fenceMatch && (!inFencedCode || fenceMatch[1][0] === fenceChar)) {
        if (!inFencedCode) {
          inFencedCode = true;
          fenceChar = fenceMatch[1][0];
        } else {
          inFencedCode = false;
          fenceChar = '';
        }
        i = wsEnd + fenceMatch[0].length;
        if (input[i] === '\r') i += 1;
        if (input[i] === '\n') {
          pushSoftNewline(i);
          i += 1;
        }
        atLineStart = true;
        continue;
      }

      if (!inFencedCode) {
        // Markdown 标题：### 标题
        const headingMatch = input.slice(wsEnd, wsEnd + 16).match(/^#{1,6}[ \t]+/);
        if (headingMatch) {
          i = wsEnd + headingMatch[0].length;
          atLineStart = false;
          continue;
        }
        // Markdown 引用：> > 文本
        const quoteMatch = input.slice(wsEnd, wsEnd + 16).match(/^(?:>[ \t]*)+/);
        if (quoteMatch) {
          i = wsEnd + quoteMatch[0].length;
          atLineStart = false;
          continue;
        }
      }

      atLineStart = false;
    }

    const ch = input[i];

    // 2. HTML 标签 / 注释 / <style> / <script>（非代码块内）
    if (!inFencedCode && ch === '<') {
      const htmlHit = matchHtmlConstructAt(input, i);
      if (htmlHit) {
        if (htmlHit.insertNewline) {
          pushSoftNewline(i);
        }
        i = htmlHit.end;
        continue;
      }
    }

    // 3. HTML 实体解码
    if (!inFencedCode && ch === '&') {
      const entity = decodeHtmlEntityAt(input, i);
      if (entity) {
        for (const decodedCh of entity.decoded) {
          pushChar(decodedCh, i, entity.end);
        }
        i = entity.end;
        continue;
      }
    }

    // 4. Markdown 链接 / 图片：[label](url) -> 仅保留 label 及原坐标
    if (!inFencedCode && (ch === '[' || (ch === '!' && input[i + 1] === '['))) {
      const link = matchMarkdownLinkAt(input, i);
      if (link) {
        for (let k = link.labelStart; k < link.labelEnd; k += 1) {
          const innerCh = input[k];
          if (innerCh === '&') {
            const entity = decodeHtmlEntityAt(input, k);
            if (entity && entity.end <= link.labelEnd) {
              for (const decodedCh of entity.decoded) {
                pushChar(decodedCh, k, entity.end);
              }
              k = entity.end - 1;
              continue;
            }
          }
          pushChar(innerCh, k, k + 1);
        }
        i = link.end;
        continue;
      }
    }

    // 5. 普通字符与换行
    if (ch === '\r') {
      if (input[i + 1] === '\n') {
        pushChar('\n', i, i + 2);
        i += 2;
      } else {
        pushChar('\n', i, i + 1);
        i += 1;
      }
      atLineStart = true;
      continue;
    }

    if (ch === '\n') {
      pushChar('\n', i, i + 1);
      i += 1;
      atLineStart = true;
      continue;
    }

    pushChar(ch, i, i + 1);
    i += 1;
  }

  return {
    text: chars.join(''),
    starts,
    ends,
  };
}
