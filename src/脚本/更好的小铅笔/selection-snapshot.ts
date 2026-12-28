import type { SelectionSnapshot } from './matcher';

const IGNORED_TAG_NAMES = new Set([
  'STYLE',
  'CUSTOM-STYLE',
  'SCRIPT',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'TEXTAREA',
  'INPUT',
  'SELECT',
]);

const BLOCK_TAG_NAMES = new Set([
  'P',
  'DIV',
  'BR',
  'LI',
  'TR',
  'TD',
  'TH',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'DETAILS',
  'SUMMARY',
  'HR',
]);

const SNAPSHOT_CONTEXT_LEN = 90;

function isElementHiddenOrIgnored(el: Element | null, container: Element, view: Window | null): boolean {
  let cur: Element | null = el;
  while (cur && cur !== container) {
    if (IGNORED_TAG_NAMES.has(cur.tagName.toUpperCase())) return true;
    if (cur.classList?.contains('mes_buttons') || cur.classList?.contains('mes_edit_buttons')) return true;
    if (cur.getAttribute?.('aria-hidden') === 'true') return true;
    if (view) {
      try {
        const style = view.getComputedStyle(cur);
        if (style.display === 'none' || style.visibility === 'hidden') return true;
      } catch {
        // 忽略跨上下文样式读取异常
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

function getBoundaryElement(container: Node): Element | null {
  return container.nodeType === Node.ELEMENT_NODE ? (container as Element) : container.parentElement;
}

/**
 * 将 Range 端点（可能是 Text 节点或 Element 节点）换算为给定节点遍历中的字符偏移。
 */
function resolveDomRangeOffsets(
  container: Element,
  range: Range,
  doc: Document,
  view: Window | null,
): { fullText: string; start: number; end: number } {
  const parts: string[] = [];
  let totalLen = 0;
  let startOffset = -1;
  let endOffset = -1;
  let prevBlock: Element | null = null;

  const findNearestBlock = (el: Element | null): Element | null => {
    let cur = el;
    while (cur && cur !== container) {
      if (BLOCK_TAG_NAMES.has(cur.tagName.toUpperCase())) return cur;
      cur = cur.parentElement;
    }
    return container;
  };

  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
  let node = walker.nextNode();

  while (node) {
    const parentEl = node.parentElement;
    if (parentEl && !isElementHiddenOrIgnored(parentEl, container, view)) {
      const block = findNearestBlock(parentEl);
      if (prevBlock && block !== prevBlock && parts.length > 0) {
        const lastPart = parts[parts.length - 1];
        if (!lastPart.endsWith('\n')) {
          parts.push('\n');
          totalLen += 1;
        }
      }
      prevBlock = block;

      const text = node.textContent || '';
      const nodeStart = totalLen;

      if (startOffset === -1) {
        if (node === range.startContainer) {
          startOffset = nodeStart + Math.max(0, Math.min(range.startOffset, text.length));
        } else {
          try {
            const cmp = range.comparePoint(node, 0);
            if (cmp >= 0) startOffset = nodeStart;
          } catch {
            // 忽略 comparePoint 异常
          }
        }
      }

      if (endOffset === -1) {
        if (node === range.endContainer) {
          endOffset = nodeStart + Math.max(0, Math.min(range.endOffset, text.length));
        } else {
          try {
            const cmp = range.comparePoint(node, text.length);
            if (cmp > 0) endOffset = nodeStart;
          } catch {
            // 忽略 comparePoint 异常
          }
        }
      }

      parts.push(text);
      totalLen += text.length;
    }
    node = walker.nextNode();
  }

  const fullText = parts.join('');
  if (startOffset === -1) startOffset = 0;
  if (endOffset === -1) endOffset = totalLen;
  if (endOffset < startOffset) {
    const tmp = startOffset;
    startOffset = endOffset;
    endOffset = tmp;
  }

  return { fullText, start: startOffset, end: endOffset };
}

function countOccurrences(fullText: string, needle: string, targetStart: number): { index: number; total: number } {
  const trimmed = needle.trim();
  if (!trimmed) return { index: -1, total: 0 };

  const lowerFull = fullText.toLowerCase();
  const lowerNeedle = trimmed.toLowerCase();
  let from = 0;
  let total = 0;
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;

  while (from <= lowerFull.length - lowerNeedle.length) {
    const pos = lowerFull.indexOf(lowerNeedle, from);
    if (pos === -1) break;
    const dist = Math.abs(pos - targetStart);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = total;
    }
    total += 1;
    from = pos + 1;
    if (total >= 2000) break;
  }

  return { index: bestIdx, total };
}

/**
 * 从当前选区（父窗口或消息内同源 iframe）采集包含精确 DOM 偏移与前后文语境的快照。
 */
export function captureSelectionSnapshot(parentDoc: Document, parentWin: Window): {
  messageEl: Element | null;
  snapshot: SelectionSnapshot | null;
} {
  // 1. 优先检查父窗口选区
  const parentSel = parentWin.getSelection?.();
  if (parentSel && !parentSel.isCollapsed && parentSel.rangeCount > 0) {
    const selectedRaw = parentSel.toString();
    if (selectedRaw.trim().length > 0) {
      const range = parentSel.getRangeAt(0);
      const anchorEl = getBoundaryElement(range.commonAncestorContainer);
      const messageEl = anchorEl?.closest('.mes') ?? null;

      if (messageEl) {
        const reasoningEl = anchorEl?.closest('.mes_reasoning_content, .mes_reasoning') ?? null;
        const targetScope: 'message' | 'reasoning' = reasoningEl ? 'reasoning' : 'message';
        const container =
          targetScope === 'reasoning'
            ? messageEl.querySelector('.mes_reasoning_content') || reasoningEl || messageEl
            : messageEl.querySelector('.mes_text') || messageEl;

        const { fullText, start, end } = resolveDomRangeOffsets(container, range, parentDoc, parentWin);
        const domLength = fullText.length;
        const prefixContext = fullText.slice(Math.max(0, start - SNAPSHOT_CONTEXT_LEN), start);
        const suffixContext = fullText.slice(end, Math.min(domLength, end + SNAPSHOT_CONTEXT_LEN));
        const occ = countOccurrences(fullText, selectedRaw, start);

        return {
          messageEl,
          snapshot: {
            selectedText: selectedRaw,
            prefixContext,
            suffixContext,
            domStart: start,
            domEnd: end,
            domLength,
            relativePos: domLength > 0 ? start / domLength : 0,
            occurrenceIndex: occ.index,
            totalOccurrences: occ.total,
            targetScope,
            fromIframe: false,
          },
        };
      }
    }
  }

  // 2. 回退：检查消息楼层内的同源 iframe（如酒馆助手前端界面状态栏等）
  const iframes = parentDoc.querySelectorAll('.mes .mes_text iframe');
  for (const iframe of Array.from(iframes) as HTMLIFrameElement[]) {
    try {
      const iWin = iframe.contentWindow;
      const iDoc = iframe.contentDocument;
      if (!iWin || !iDoc) continue;
      const iSel = iWin.getSelection?.();
      if (!iSel || iSel.isCollapsed || iSel.rangeCount === 0) continue;

      const selectedRaw = iSel.toString();
      if (!selectedRaw.trim()) continue;

      const messageEl = iframe.closest('.mes');
      if (!messageEl) continue;

      const range = iSel.getRangeAt(0);
      const container = iDoc.body || iDoc.documentElement;
      const { fullText, start, end } = resolveDomRangeOffsets(container, range, iDoc, iWin);
      const domLength = fullText.length;
      const prefixContext = fullText.slice(Math.max(0, start - SNAPSHOT_CONTEXT_LEN), start);
      const suffixContext = fullText.slice(end, Math.min(domLength, end + SNAPSHOT_CONTEXT_LEN));
      const occ = countOccurrences(fullText, selectedRaw, start);

      return {
        messageEl,
        snapshot: {
          selectedText: selectedRaw,
          prefixContext,
          suffixContext,
          domStart: start,
          domEnd: end,
          domLength,
          relativePos: domLength > 0 ? start / domLength : 0,
          occurrenceIndex: occ.index,
          totalOccurrences: occ.total,
          targetScope: 'message',
          fromIframe: true,
        },
      };
    } catch {
      // 跨域 iframe 跳过
    }
  }

  return { messageEl: null, snapshot: null };
}
