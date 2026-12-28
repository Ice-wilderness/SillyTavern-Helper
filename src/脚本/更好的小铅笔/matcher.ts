import {
  buildRegexSourceMap,
  mapOutputRangeToRaw,
  type RegexScriptLike,
  type RegexSourceMapOptions,
} from './regex-sourcemap';
import { buildVisibleTextMap } from './visible-text-map';

export interface SelectionSnapshot {
  selectedText: string;
  prefixContext: string;
  suffixContext: string;
  domStart: number;
  domEnd: number;
  domLength: number;
  relativePos: number;
  occurrenceIndex: number;
  totalOccurrences: number;
  targetScope: 'message' | 'reasoning';
  fromIframe?: boolean;
}

export interface MatchLocation {
  start: number;
  end: number;
  strategy:
    | 'sourcemap-exact'
    | 'sourcemap-markdown'
    | 'sourcemap-sandwich'
    | 'sourcemap-local-fuzzy'
    | 'raw-exact'
    | 'raw-markdown'
    | 'raw-sandwich'
    | 'raw-local-fuzzy';
}

interface NormalizedTextWithMap {
  text: string;
  origStarts: number[];
  origEnds: number[];
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/;
const MARKDOWN_INLINE_RE = /[*_~`]/;
const WHITESPACE_RE = /\s/;
const CONTEXT_WINDOW_LEN = 80;

/**
 * 线性 O(N) 文本标准化：折叠连续空白、统一小写、可选剔除行内 Markdown 符号，
 * 并维护每个标准化字符回溯到原字符串的精确 [start, end) 下标，避免复杂正则回溯。
 */
export function normalizeWithOffsetMap(input: string, stripMarkdown: boolean): NormalizedTextWithMap {
  const chars: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  let i = 0;
  while (i < input.length) {
    const ch = input[i];

    if (ZERO_WIDTH_RE.test(ch)) {
      i += 1;
      continue;
    }

    if (stripMarkdown && MARKDOWN_INLINE_RE.test(ch)) {
      i += 1;
      continue;
    }

    if (WHITESPACE_RE.test(ch)) {
      const wsStart = i;
      while (i < input.length && WHITESPACE_RE.test(input[i])) {
        i += 1;
      }
      if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
        chars.push(' ');
        origStarts.push(wsStart);
        origEnds.push(i);
      }
      continue;
    }

    chars.push(ch.toLowerCase());
    origStarts.push(i);
    origEnds.push(i + 1);
    i += 1;
  }

  // 去掉尾部残留空白
  while (chars.length > 0 && chars[chars.length - 1] === ' ') {
    chars.pop();
    origStarts.pop();
    origEnds.pop();
  }

  return {
    text: chars.join(''),
    origStarts,
    origEnds,
  };
}

function normalizePlain(text: string, stripMarkdown: boolean): string {
  return normalizeWithOffsetMap(text, stripMarkdown).text;
}

function commonSuffixLength(a: string, b: string): number {
  let i = a.length - 1;
  let j = b.length - 1;
  let count = 0;
  while (i >= 0 && j >= 0 && a[i] === b[j]) {
    count += 1;
    i -= 1;
    j -= 1;
  }
  return count;
}

function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let count = 0;
  while (count < limit && a[count] === b[count]) {
    count += 1;
  }
  return count;
}

/**
 * 轻量 bigram 重合度（0..1），在边界存在 1~2 个标点/装饰差异时仍能稳定区分上下文
 */
function bigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;

  const map = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }

  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const cnt = map.get(bg) || 0;
    if (cnt > 0) {
      overlap += 1;
      map.set(bg, cnt - 1);
    }
  }

  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function enumerateNormalizedMatches(
  haystackMap: NormalizedTextWithMap,
  normNeedle: string,
): Array<{ normStart: number; normEnd: number; origStart: number; origEnd: number }> {
  if (!normNeedle || !haystackMap.text) return [];
  const results: Array<{ normStart: number; normEnd: number; origStart: number; origEnd: number }> = [];
  let from = 0;

  while (from <= haystackMap.text.length - normNeedle.length) {
    const idx = haystackMap.text.indexOf(normNeedle, from);
    if (idx === -1) break;
    const endIdx = idx + normNeedle.length;
    results.push({
      normStart: idx,
      normEnd: endIdx,
      origStart: haystackMap.origStarts[idx],
      origEnd: haystackMap.origEnds[endIdx - 1],
    });
    from = idx + 1;
    if (results.length >= 2000) break;
  }

  return results;
}

function pickBestCandidate(
  haystackMap: NormalizedTextWithMap,
  candidates: ReadonlyArray<{ normStart: number; normEnd: number; origStart: number; origEnd: number }>,
  snapshot: SelectionSnapshot,
  stripMarkdown: boolean,
): { start: number; end: number } | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) {
    return { start: candidates[0].origStart, end: candidates[0].origEnd };
  }

  const normPrefix = normalizePlain(snapshot.prefixContext, stripMarkdown).slice(-CONTEXT_WINDOW_LEN);
  const normSuffix = normalizePlain(snapshot.suffixContext, stripMarkdown).slice(0, CONTEXT_WINDOW_LEN);
  const totalNormLen = Math.max(1, haystackMap.text.length);
  const targetRelPos = Number.isFinite(snapshot.relativePos) ? Math.max(0, Math.min(1, snapshot.relativePos)) : 0;

  let bestScore = Number.NEGATIVE_INFINITY;
  let bestCandidate = candidates[0];

  for (let rank = 0; rank < candidates.length; rank += 1) {
    const cand = candidates[rank];
    const candLeft = haystackMap.text.slice(Math.max(0, cand.normStart - CONTEXT_WINDOW_LEN), cand.normStart);
    const candRight = haystackMap.text.slice(cand.normEnd, Math.min(haystackMap.text.length, cand.normEnd + CONTEXT_WINDOW_LEN));

    let score = 0;

    // 1. 紧邻前后文精确重合（最高权重：哪怕单字也能唯一锁定）
    if (normPrefix) {
      const exactPrefix = commonSuffixLength(candLeft, normPrefix);
      score += exactPrefix * 5;
      // 边界容差：比较紧邻 24 字的 bigram 相似度
      const tailA = candLeft.slice(-24);
      const tailB = normPrefix.slice(-24);
      score += bigramSimilarity(tailA, tailB) * 24;
    }

    if (normSuffix) {
      const exactSuffix = commonPrefixLength(candRight, normSuffix);
      score += exactSuffix * 5;
      const headA = candRight.slice(0, 24);
      const headB = normSuffix.slice(0, 24);
      score += bigramSimilarity(headA, headB) * 24;
    }

    // 2. 相对位置贴近度（处理完全相同段落/句子的重复）
    const candRelPos = cand.normStart / totalNormLen;
    score += (1 - Math.abs(candRelPos - targetRelPos)) * 16;

    // 3. 出现序位加分
    if (snapshot.occurrenceIndex >= 0) {
      if (snapshot.totalOccurrences === candidates.length && rank === snapshot.occurrenceIndex) {
        score += 12;
      } else {
        const expectedRank =
          snapshot.totalOccurrences > 1
            ? (snapshot.occurrenceIndex / (snapshot.totalOccurrences - 1)) * Math.max(1, candidates.length - 1)
            : snapshot.occurrenceIndex;
        const rankDist = Math.abs(rank - expectedRank) / Math.max(1, candidates.length);
        score += (1 - rankDist) * 6;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = cand;
    }
  }

  return { start: bestCandidate.origStart, end: bestCandidate.origEnd };
}

/**
 * 语境三明治定位：当被选文本本身被未知逻辑改写，但左右上下文仍在文本中时，
 * 通过左锚点末尾与右锚点开头反夹出被选区间。
 */
function findByContextSandwich(
  haystackMap: NormalizedTextWithMap,
  snapshot: SelectionSnapshot,
  stripMarkdown: boolean,
): { start: number; end: number } | null {
  const fullPrefix = normalizePlain(snapshot.prefixContext, stripMarkdown);
  const fullSuffix = normalizePlain(snapshot.suffixContext, stripMarkdown);
  if (fullPrefix.length < 4 || fullSuffix.length < 4) return null;

  const anchorLens = [24, 16, 10, 6, 4];
  let prefixMatches: Array<{ normStart: number; normEnd: number; origStart: number; origEnd: number }> = [];
  for (const len of anchorLens) {
    if (fullPrefix.length < len) continue;
    const sub = fullPrefix.slice(-len);
    const hits = enumerateNormalizedMatches(haystackMap, sub);
    if (hits.length > 0) {
      prefixMatches = hits;
      break;
    }
  }

  let suffixMatches: Array<{ normStart: number; normEnd: number; origStart: number; origEnd: number }> = [];
  for (const len of anchorLens) {
    if (fullSuffix.length < len) continue;
    const sub = fullSuffix.slice(0, len);
    const hits = enumerateNormalizedMatches(haystackMap, sub);
    if (hits.length > 0) {
      suffixMatches = hits;
      break;
    }
  }

  if (prefixMatches.length === 0 || suffixMatches.length === 0) return null;

  const expectedLen = Math.max(1, normalizePlain(snapshot.selectedText, stripMarkdown).length);
  const maxAllowedSpan = Math.max(120, expectedLen * 4);
  const totalNormLen = Math.max(1, haystackMap.text.length);
  const targetRelPos = Number.isFinite(snapshot.relativePos) ? snapshot.relativePos : 0;

  let bestPair: { start: number; end: number; score: number } | null = null;

  for (const p of prefixMatches) {
    for (const s of suffixMatches) {
      const normGap = s.normStart - p.normEnd;
      if (normGap < 0 || normGap > maxAllowedSpan) continue;
      const origStart = p.origEnd;
      const origEnd = s.origStart;
      if (origEnd < origStart) continue;

      const relDist = Math.abs(p.normEnd / totalNormLen - targetRelPos);
      const lenRatioPenalty = Math.abs(normGap - expectedLen) / Math.max(10, expectedLen);
      const score = 100 - relDist * 40 - lenRatioPenalty * 15;

      if (!bestPair || score > bestPair.score) {
        bestPair = { start: origStart, end: origEnd, score };
      }
    }
  }

  return bestPair && bestPair.end > bestPair.start ? { start: bestPair.start, end: bestPair.end } : null;
}

/**
 * 局部窗口模糊匹配兜底：以 relativePos 为中心在限定窗口内滑窗寻找最相似片段，
 * 绝不跨全文拉扯选区（修复原版全局 LCS 会误选几千字的缺陷）。
 */
function findByLocalFuzzyWindow(
  haystackMap: NormalizedTextWithMap,
  snapshot: SelectionSnapshot,
  stripMarkdown: boolean,
): { start: number; end: number } | null {
  const normNeedle = normalizePlain(snapshot.selectedText, stripMarkdown);
  if (normNeedle.length < 4 || normNeedle.length > 300 || !haystackMap.text) return null;

  const totalLen = haystackMap.text.length;
  const center = Math.round((Number.isFinite(snapshot.relativePos) ? snapshot.relativePos : 0) * totalLen);
  const radii = [600, 2200, totalLen];
  const minWindow = Math.max(2, Math.floor(normNeedle.length * 0.75));
  const maxWindow = Math.min(totalLen, Math.ceil(normNeedle.length * 1.35) + 8);
  const step = Math.max(1, Math.floor(normNeedle.length / 8));

  for (const radius of radii) {
    const winStart = Math.max(0, center - radius);
    const winEnd = Math.min(totalLen, center + radius);
    if (winEnd - winStart < minWindow) continue;

    let bestSim = 0;
    let bestStart = -1;
    let bestEnd = -1;

    for (let pos = winStart; pos <= winEnd - minWindow; pos += step) {
      const candidateEnd = Math.min(winEnd, pos + normNeedle.length);
      const slice = haystackMap.text.slice(pos, candidateEnd);
      const sim = bigramSimilarity(normNeedle, slice);
      if (sim > bestSim) {
        bestSim = sim;
        bestStart = pos;
        bestEnd = candidateEnd;
      }
    }

    if (bestSim >= 0.55 && bestStart >= 0) {
      // 在最佳起点附近精调起止边界（±step），防止粗糙步长截断首尾字符
      let refinedSim = bestSim;
      let refinedStart = bestStart;
      let refinedEnd = bestEnd;

      const sFrom = Math.max(winStart, bestStart - step);
      const sTo = Math.min(winEnd - minWindow, bestStart + step);
      for (let s = sFrom; s <= sTo; s += 1) {
        const eFrom = Math.max(s + minWindow, s + Math.floor(normNeedle.length * 0.85));
        const eTo = Math.min(winEnd, s + maxWindow);
        for (let e = eFrom; e <= eTo; e += Math.max(1, Math.floor(step / 2))) {
          const sim = bigramSimilarity(normNeedle, haystackMap.text.slice(s, e));
          if (sim > refinedSim) {
            refinedSim = sim;
            refinedStart = s;
            refinedEnd = e;
          }
        }
      }

      if (refinedSim >= 0.6) {
        return {
          start: haystackMap.origStarts[refinedStart],
          end: haystackMap.origEnds[refinedEnd - 1],
        };
      }
    }

    if (radius >= totalLen) break;
  }

  return null;
}

/**
 * 在单个目标文本中执行多级候选消歧匹配
 */
export function findBestMatchInText(
  haystack: string,
  snapshot: SelectionSnapshot,
  modePrefix: 'sourcemap' | 'raw',
): MatchLocation | null {
  if (!haystack || !snapshot.selectedText.trim()) return null;

  // 1. 精确字符 + 空白折叠
  const exactMap = normalizeWithOffsetMap(haystack, false);
  const exactNeedle = normalizePlain(snapshot.selectedText, false);
  if (exactNeedle) {
    const exactCandidates = enumerateNormalizedMatches(exactMap, exactNeedle);
    const hit = pickBestCandidate(exactMap, exactCandidates, snapshot, false);
    if (hit) {
      return { start: hit.start, end: hit.end, strategy: `${modePrefix}-exact` };
    }
  }

  // 2. 忽略行内 Markdown 包装符 (* _ ~ `) + 空白折叠
  const mdMap = normalizeWithOffsetMap(haystack, true);
  const mdNeedle = normalizePlain(snapshot.selectedText, true);
  if (mdNeedle) {
    const mdCandidates = enumerateNormalizedMatches(mdMap, mdNeedle);
    const hit = pickBestCandidate(mdMap, mdCandidates, snapshot, true);
    if (hit) {
      return { start: hit.start, end: hit.end, strategy: `${modePrefix}-markdown` };
    }
  }

  // 3. 语境三明治定位（左右上下文夹逼）
  const sandwichHit = findByContextSandwich(mdMap, snapshot, true);
  if (sandwichHit) {
    return { start: sandwichHit.start, end: sandwichHit.end, strategy: `${modePrefix}-sandwich` };
  }

  // 4. 局部窗口模糊匹配
  const fuzzyHit = findByLocalFuzzyWindow(mdMap, snapshot, true);
  if (fuzzyHit) {
    return { start: fuzzyHit.start, end: fuzzyHit.end, strategy: `${modePrefix}-local-fuzzy` };
  }

  return null;
}

/**
 * 计算 rawText 到 editorText 的前导空白裁剪偏移（酒馆 messageEdit 会执行 trimSpaces）
 */
function computeEditorLeadingOffset(rawText: string, editorText: string): number {
  if (rawText === editorText) return 0;
  if (!rawText || !editorText) return 0;
  const trimmedStart = rawText.trimStart();
  const leading = rawText.length - trimmedStart.length;
  if (trimmedStart.startsWith(editorText)) {
    return leading;
  }
  const directIdx = rawText.indexOf(editorText);
  return directIdx >= 0 ? directIdx : 0;
}

export interface LocateSelectionInput {
  /** 编辑器内正在编辑的文本（#curEditTextarea.value 或 .reasoning_edit_textarea.value） */
  editorText: string;
  /** 酒馆聊天记录中的原始消息文本（未经过 messageEdit trimSpaces 前） */
  rawMessageText?: string;
  /** 从渲染 DOM 采集的选区快照 */
  snapshot: SelectionSnapshot;
  /** 当前环境收集到的酒馆正则列表 */
  displayRegexes?: readonly RegexScriptLike[];
  /** 正则运行元数据（placement / depth / characterName / substituteParams 等） */
  regexOptions?: RegexSourceMapOptions;
  /** 若该楼层被 extra.display_text 覆写且与原消息不同，可显式告知以跳过错误的前向正则重放 */
  hasCustomDisplayText?: boolean;
}

/**
 * 综合定位主入口：
 * 1. 优先执行「前向正则 Source Map + 可见文本映射」两段式精确反查；
 * 2. 将命中区间对齐到编辑框文本坐标系（补偿 trimSpaces）；
 * 3. 若未启用正则或存在未知 DOM 改写，则优雅回退至原文多候选上下文消歧与语境兜底。
 */
export function locateSelectionInEditor(input: LocateSelectionInput): MatchLocation | null {
  const { editorText, snapshot, displayRegexes = [], regexOptions = {}, hasCustomDisplayText = false } = input;
  if (!editorText || !snapshot.selectedText.trim()) return null;

  const baseRaw =
    typeof input.rawMessageText === 'string' && input.rawMessageText.length > 0 ? input.rawMessageText : editorText;
  const leadingOffset = computeEditorLeadingOffset(baseRaw, editorText);

  if (!hasCustomDisplayText) {
    const sourceMap = buildRegexSourceMap(baseRaw, displayRegexes, regexOptions);
    const visibleMap = buildVisibleTextMap(sourceMap.output);
    const visHit = findBestMatchInText(visibleMap.text, snapshot, 'sourcemap');

    if (visHit && visibleMap.starts.length > 0) {
      let visStart = Math.max(0, Math.min(visHit.start, visibleMap.starts.length - 1));
      let visEndIdx = Math.max(visStart, Math.min(visHit.end - 1, visibleMap.ends.length - 1));
      // 跳过语境夹逼首尾可能包含的零宽块级合成换行符（starts[i] === ends[i]）
      while (visStart < visEndIdx && visibleMap.starts[visStart] === visibleMap.ends[visStart]) {
        visStart += 1;
      }
      while (visEndIdx > visStart && visibleMap.starts[visEndIdx] === visibleMap.ends[visEndIdx]) {
        visEndIdx -= 1;
      }
      const regexedStart = visibleMap.starts[visStart];
      const regexedEnd = visibleMap.ends[visEndIdx];

      const rawRange = mapOutputRangeToRaw(sourceMap.segments, regexedStart, regexedEnd);
      if (rawRange) {
        const adjStart = Math.max(0, Math.min(editorText.length, rawRange.start - leadingOffset));
        const adjEnd = Math.max(adjStart, Math.min(editorText.length, rawRange.end - leadingOffset));
        if (adjEnd > adjStart) {
          return {
            start: adjStart,
            end: adjEnd,
            strategy: visHit.strategy,
          };
        }
      }
    }
  }

  // 回退：直接在编辑框文本上执行上下文消歧 + 语境三明治 + 局部模糊匹配
  return findBestMatchInText(editorText, snapshot, 'raw');
}
