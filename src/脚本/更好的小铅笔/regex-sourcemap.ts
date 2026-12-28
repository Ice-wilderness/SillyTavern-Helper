export const REGEX_PLACEMENT = {
  MD_DISPLAY: 0,
  USER_INPUT: 1,
  AI_OUTPUT: 2,
  SLASH_COMMAND: 3,
  WORLD_INFO: 5,
  REASONING: 6,
} as const;

export type RegexPlacement = (typeof REGEX_PLACEMENT)[keyof typeof REGEX_PLACEMENT];

export const SUBSTITUTE_FIND_REGEX = {
  NONE: 0,
  RAW: 1,
  ESCAPED: 2,
} as const;

export interface RegexScriptLike {
  id?: string;
  scriptName?: string;
  findRegex: string;
  replaceString: string;
  trimStrings?: string[];
  placement?: number[];
  disabled?: boolean;
  markdownOnly?: boolean;
  promptOnly?: boolean;
  runOnEdit?: boolean;
  substituteRegex?: number;
  minDepth?: number | null;
  maxDepth?: number | null;
}

export interface SourceSegment {
  outStart: number;
  outEnd: number;
  rawStart: number;
  rawEnd: number;
  /**
   * true 表示字符级 1:1 映射（原文透传或捕获组透传，保证 outEnd - outStart === rawEnd - rawStart）；
   * false 表示正则静态注入或整体替换文本，整段归属到原文的 [rawStart, rawEnd) 区间。
   */
  direct: boolean;
}

export interface RegexSourceMapResult {
  output: string;
  segments: SourceSegment[];
  appliedCount: number;
}

export interface RegexSourceMapOptions {
  placement?: number;
  depth?: number;
  characterName?: string;
  substituteParams?: (text: string, characterName?: string) => string;
  substituteParamsExtended?: (text: string, postProcess?: (s: string) => string) => string;
}

type ReplaceToken =
  | { type: 'literal'; text: string }
  | { type: 'group'; index?: number; name?: string };

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

/**
 * 与酒馆 scripts/extensions/regex/engine.js 中的 sanitizeRegexMacro 保持一致
 */
export function sanitizeRegexMacro(x: string): string {
  if (!x || typeof x !== 'string') return x;
  return x.replaceAll(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/gs, s => {
    switch (s) {
      case '\n':
        return '\\n';
      case '\r':
        return '\\r';
      case '\t':
        return '\\t';
      case '\v':
        return '\\v';
      case '\f':
        return '\\f';
      case '\0':
        return '\\0';
      default:
        return `\\${s}`;
    }
  });
}

/**
 * 与酒馆 scripts/utils.js 中的 regexFromString 保持一致
 */
export function parseRegexFromString(input: string): RegExp | null {
  if (!input || typeof input !== 'string') return null;
  try {
    const m = input.match(/(\/?)(.+)\1([a-z]*)/i);
    if (!m) return new RegExp(input);
    if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJd]+$/.test(m[3])) {
      return new RegExp(input);
    }
    return new RegExp(m[2], m[3]);
  } catch {
    return null;
  }
}

function withIndicesFlag(regex: RegExp): RegExp {
  const baseFlags = regex.flags.replace(/y/g, '');
  if (!baseFlags.includes('d')) {
    try {
      return new RegExp(regex.source, `${baseFlags}d`);
    } catch {
      // 运行环境不支持 d 标志时退化为普通正则
    }
  }
  return new RegExp(regex.source, baseFlags);
}

/**
 * 筛选当前消息在「显示阶段 (isMarkdown: true)」实际生效的酒馆正则
 */
export function filterActiveDisplayRegexes(
  scripts: readonly RegexScriptLike[],
  options: { placement?: number; depth?: number } = {},
): RegexScriptLike[] {
  const { placement = REGEX_PLACEMENT.AI_OUTPUT, depth } = options;
  const active: RegexScriptLike[] = [];

  for (const script of scripts) {
    if (!script || script.disabled || !script.findRegex) continue;
    // 酒馆 messageFormatting 固定传入 isMarkdown: true，仅 markdownOnly 正则会在显示渲染阶段执行
    if (!script.markdownOnly) continue;

    if (typeof depth === 'number' && Number.isFinite(depth)) {
      const minDepth = script.minDepth;
      if (minDepth !== undefined && minDepth !== null && !Number.isNaN(minDepth) && minDepth >= -1 && depth < minDepth) {
        continue;
      }
      const maxDepth = script.maxDepth;
      if (maxDepth !== undefined && maxDepth !== null && !Number.isNaN(maxDepth) && maxDepth >= 0 && depth > maxDepth) {
        continue;
      }
    }

    if (Array.isArray(script.placement) && !script.placement.includes(placement)) {
      continue;
    }

    active.push(script);
  }

  return active;
}

/**
 * 将一段连续映射区间按相邻可合并规则压缩，减少数组碎片
 */
function appendSegment(target: SourceSegment[], seg: SourceSegment): void {
  if (seg.outEnd <= seg.outStart) return;
  const prev = target[target.length - 1];
  if (prev && prev.outEnd === seg.outStart) {
    if (prev.direct && seg.direct && prev.rawEnd === seg.rawStart) {
      prev.outEnd = seg.outEnd;
      prev.rawEnd = seg.rawEnd;
      return;
    }
    if (!prev.direct && !seg.direct && prev.rawStart === seg.rawStart && prev.rawEnd === seg.rawEnd) {
      prev.outEnd = seg.outEnd;
      return;
    }
  }
  target.push(seg);
}

function findFirstOverlappingIndex(segments: readonly SourceSegment[], pos: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  let ans = segments.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].outEnd > pos) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

/**
 * 将前一步输出字符串中的 [start, end) 精确投影为当前步输出偏移 outBase 起的新区间列表
 */
function projectSegments(
  prevSegments: readonly SourceSegment[],
  start: number,
  end: number,
  outBase: number,
  target: SourceSegment[],
): void {
  if (end <= start) return;
  let cursor = start;
  let idx = findFirstOverlappingIndex(prevSegments, start);

  while (idx < prevSegments.length && cursor < end) {
    const seg = prevSegments[idx];
    if (seg.outStart >= end) break;

    const overlapStart = Math.max(cursor, seg.outStart);
    const overlapEnd = Math.min(end, seg.outEnd);
    if (overlapEnd > overlapStart) {
      const len = overlapEnd - overlapStart;
      const outStart = outBase + (overlapStart - start);
      const outEnd = outStart + len;
      if (seg.direct && seg.rawEnd - seg.rawStart === seg.outEnd - seg.outStart) {
        const delta = overlapStart - seg.outStart;
        appendSegment(target, {
          outStart,
          outEnd,
          rawStart: seg.rawStart + delta,
          rawEnd: seg.rawStart + delta + len,
          direct: true,
        });
      } else {
        appendSegment(target, {
          outStart,
          outEnd,
          rawStart: seg.rawStart,
          rawEnd: seg.rawEnd,
          direct: false,
        });
      }
      cursor = overlapEnd;
    }
    idx += 1;
  }
}

/**
 * 计算前一步字符串 [start, end) 在最原始文本中覆盖的 [rawStart, rawEnd) 包络
 */
function resolveRawEnvelope(
  prevSegments: readonly SourceSegment[],
  start: number,
  end: number,
  fallbackRawLength: number,
): [number, number] {
  if (prevSegments.length === 0) return [0, fallbackRawLength];
  if (end <= start) {
    // 空区间：定位到相邻分段边界
    const idx = findFirstOverlappingIndex(prevSegments, Math.max(0, start - 1));
    const seg = prevSegments[Math.min(idx, prevSegments.length - 1)];
    if (!seg) return [0, 0];
    if (seg.direct) {
      const clamped = Math.max(seg.outStart, Math.min(start, seg.outEnd));
      const pos = seg.rawStart + (clamped - seg.outStart);
      return [pos, pos];
    }
    return [seg.rawStart, seg.rawEnd];
  }

  let rawMin = Number.POSITIVE_INFINITY;
  let rawMax = -1;
  let idx = findFirstOverlappingIndex(prevSegments, start);

  while (idx < prevSegments.length) {
    const seg = prevSegments[idx];
    if (seg.outStart >= end) break;
    const overlapStart = Math.max(start, seg.outStart);
    const overlapEnd = Math.min(end, seg.outEnd);
    if (overlapEnd > overlapStart) {
      if (seg.direct && seg.rawEnd - seg.rawStart === seg.outEnd - seg.outStart) {
        const rs = seg.rawStart + (overlapStart - seg.outStart);
        const re = seg.rawStart + (overlapEnd - seg.outStart);
        if (rs < rawMin) rawMin = rs;
        if (re > rawMax) rawMax = re;
      } else {
        if (seg.rawStart < rawMin) rawMin = seg.rawStart;
        if (seg.rawEnd > rawMax) rawMax = seg.rawEnd;
      }
    }
    idx += 1;
  }

  if (rawMin === Number.POSITIVE_INFINITY || rawMax < 0) {
    return [0, fallbackRawLength];
  }
  return [rawMin, rawMax];
}

function tokenizeReplaceString(replaceString: string): ReplaceToken[] {
  const normalized = String(replaceString ?? '').replace(/{{match}}/gi, '$0');
  const tokens: ReplaceToken[] = [];
  const tokenRe = /\$(\d+)|\$<([^>]+)>/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(normalized)) !== null) {
    if (m.index > lastIndex) {
      tokens.push({ type: 'literal', text: normalized.slice(lastIndex, m.index) });
    }
    if (m[1] !== undefined) {
      tokens.push({ type: 'group', index: Number(m[1]) });
    } else if (m[2] !== undefined) {
      tokens.push({ type: 'group', name: m[2] });
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < normalized.length) {
    tokens.push({ type: 'literal', text: normalized.slice(lastIndex) });
  }

  return tokens;
}

/**
 * 模拟 trimStrings.replaceAll(trimStr, '') 并保留幸存子串在原字符串中的精确切片
 */
function applyTrimStringsWithSlices(
  text: string,
  baseOffset: number,
  trimStrings: readonly string[],
  substituteFn?: (s: string) => string,
): Array<{ text: string; start: number; end: number }> {
  let slices: Array<{ text: string; start: number; end: number }> = [
    { text, start: baseOffset, end: baseOffset + text.length },
  ];

  for (const rawTrim of trimStrings) {
    const subTrim = substituteFn ? substituteFn(rawTrim) : rawTrim;
    if (!subTrim) continue;

    // 拼接当前文本查找所有命中位置，再将幸存字符切分回原偏移
    const joined = slices.map(s => s.text).join('');
    if (!joined.includes(subTrim)) continue;

    // 构建字符到原偏移的轻量映射（仅在确实命中 trimString 时分配）
    const charOffsets: number[] = [];
    for (const s of slices) {
      for (let k = 0; k < s.text.length; k += 1) {
        charOffsets.push(s.start + k);
      }
    }

    const nextSlices: Array<{ text: string; start: number; end: number }> = [];
    let pos = 0;
    while (pos < joined.length) {
      const hit = joined.indexOf(subTrim, pos);
      const keepEnd = hit === -1 ? joined.length : hit;
      // 将 [pos, keepEnd) 按连续偏移聚合成切片
      for (let i = pos; i < keepEnd; i += 1) {
        const orig = charOffsets[i];
        const last = nextSlices[nextSlices.length - 1];
        if (last && last.end === orig) {
          last.text += joined[i];
          last.end = orig + 1;
        } else {
          nextSlices.push({ text: joined[i], start: orig, end: orig + 1 });
        }
      }
      if (hit === -1) break;
      pos = hit + subTrim.length;
    }

    slices = nextSlices;
    if (slices.length === 0) break;
  }

  return slices;
}

/**
 * 单条正则脚本前向执行并更新 Source Map
 */
function applySingleRegexWithMap(
  input: string,
  prevSegments: readonly SourceSegment[],
  script: RegexScriptLike,
  rawLength: number,
  options: RegexSourceMapOptions,
): { output: string; segments: SourceSegment[]; changed: boolean } {
  let findRegexStr = script.findRegex;
  const subMode = Number(script.substituteRegex ?? SUBSTITUTE_FIND_REGEX.NONE);
  if (subMode === SUBSTITUTE_FIND_REGEX.RAW && options.substituteParamsExtended) {
    findRegexStr = options.substituteParamsExtended(findRegexStr);
  } else if (subMode === SUBSTITUTE_FIND_REGEX.ESCAPED && options.substituteParamsExtended) {
    findRegexStr = options.substituteParamsExtended(findRegexStr, sanitizeRegexMacro);
  }

  const parsed = parseRegexFromString(findRegexStr);
  if (!parsed) {
    return { output: input, segments: [...prevSegments], changed: false };
  }

  const regex = withIndicesFlag(parsed);
  const isGlobal = regex.global;
  const tokens = tokenizeReplaceString(script.replaceString);
  const trimStrings = Array.isArray(script.trimStrings) ? script.trimStrings : [];
  const subParam = options.substituteParams
    ? (s: string) => options.substituteParams!(s, options.characterName)
    : undefined;

  const outParts: string[] = [];
  const nextSegments: SourceSegment[] = [];
  let outLen = 0;
  let lastIndex = 0;
  let changed = false;

  regex.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    changed = true;
    const matchStart = match.index;
    const matchText = match[0];
    const matchEnd = matchStart + matchText.length;

    // 1. 输出匹配前的未改动区间
    if (matchStart > lastIndex) {
      const unchanged = input.slice(lastIndex, matchStart);
      projectSegments(prevSegments, lastIndex, matchStart, outLen, nextSegments);
      outParts.push(unchanged);
      outLen += unchanged.length;
    }

    // 2. 预解析本次匹配中每个 token 对应的捕获组区间（供静态字面量精确归属）
    const tokenGroupSpans: Array<[number, number] | null> = tokens.map(token => {
      if (token.type !== 'group') return null;
      if (token.index !== undefined) {
        if (token.index === 0) return [matchStart, matchEnd];
        const idxSpan = match!.indices?.[token.index];
        if (idxSpan) return [idxSpan[0], idxSpan[1]];
        const val = match![token.index];
        if (typeof val === 'string' && val.length > 0) {
          const rel = matchText.indexOf(val);
          if (rel !== -1) return [matchStart + rel, matchStart + rel + val.length];
        }
        return null;
      }
      if (token.name !== undefined) {
        const namedSpan = match!.indices?.groups?.[token.name];
        if (namedSpan) return [namedSpan[0], namedSpan[1]];
        const val = match!.groups?.[token.name];
        if (typeof val === 'string' && val.length > 0) {
          const rel = matchText.indexOf(val);
          if (rel !== -1) return [matchStart + rel, matchStart + rel + val.length];
        }
        return null;
      }
      return null;
    });

    // 3. 逐 token 产出替换结果并记录坐标映射
    for (let ti = 0; ti < tokens.length; ti += 1) {
      const token = tokens[ti];
      if (token.type === 'literal') {
        const literalOut = subParam ? subParam(token.text) : token.text;
        if (!literalOut) continue;

        // 寻找紧邻的非 $0 捕获组以尝试做更精细的间隙归属（例如 `HP: (\d+)` -> `生命值：$1` 中 `生命值：` 归属 `HP: `）
        let prevSpan: [number, number] | null = null;
        for (let p = ti - 1; p >= 0; p -= 1) {
          const t = tokens[p];
          if (t.type === 'group' && t.index !== 0 && tokenGroupSpans[p]) {
            prevSpan = tokenGroupSpans[p];
            break;
          }
        }
        let nextSpan: [number, number] | null = null;
        for (let n = ti + 1; n < tokens.length; n += 1) {
          const t = tokens[n];
          if (t.type === 'group' && t.index !== 0 && tokenGroupSpans[n]) {
            nextSpan = tokenGroupSpans[n];
            break;
          }
        }

        let attrStart = matchStart;
        let attrEnd = matchEnd;
        let gapStart = -1;
        let gapEnd = -1;
        if (!prevSpan && nextSpan && nextSpan[0] > matchStart) {
          gapStart = matchStart;
          gapEnd = nextSpan[0];
        } else if (prevSpan && nextSpan && nextSpan[0] > prevSpan[1]) {
          gapStart = prevSpan[1];
          gapEnd = nextSpan[0];
        } else if (prevSpan && !nextSpan && matchEnd > prevSpan[1]) {
          gapStart = prevSpan[1];
          gapEnd = matchEnd;
        }

        if (gapStart >= 0 && gapEnd > gapStart && WORD_CHAR_RE.test(input.slice(gapStart, gapEnd))) {
          attrStart = gapStart;
          attrEnd = gapEnd;
        }

        const [rawStart, rawEnd] = resolveRawEnvelope(prevSegments, attrStart, attrEnd, rawLength);
        appendSegment(nextSegments, {
          outStart: outLen,
          outEnd: outLen + literalOut.length,
          rawStart,
          rawEnd,
          direct: false,
        });
        outParts.push(literalOut);
        outLen += literalOut.length;
        continue;
      }

      // 捕获组 token
      let groupVal: string | undefined;
      if (token.index !== undefined) {
        groupVal = match[token.index];
      } else if (token.name !== undefined) {
        groupVal = match.groups?.[token.name];
      }
      if (!groupVal) continue;

      const span = tokenGroupSpans[ti];
      if (!span) {
        const filtered = trimStrings.reduce(
          (acc, rawTrim) => {
            const subTrim = subParam ? subParam(rawTrim) : rawTrim;
            return subTrim ? acc.replaceAll(subTrim, '') : acc;
          },
          groupVal,
        );
        const finalGroup = subParam ? subParam(filtered) : filtered;
        if (!finalGroup) continue;
        const [rawStart, rawEnd] = resolveRawEnvelope(prevSegments, matchStart, matchEnd, rawLength);
        appendSegment(nextSegments, {
          outStart: outLen,
          outEnd: outLen + finalGroup.length,
          rawStart,
          rawEnd,
          direct: false,
        });
        outParts.push(finalGroup);
        outLen += finalGroup.length;
        continue;
      }

      const slices =
        trimStrings.length > 0
          ? applyTrimStringsWithSlices(groupVal, span[0], trimStrings, subParam)
          : [{ text: groupVal, start: span[0], end: span[1] }];

      for (const slice of slices) {
        if (!slice.text) continue;
        const finalSlice = subParam ? subParam(slice.text) : slice.text;
        if (!finalSlice) continue;
        if (finalSlice === slice.text) {
          projectSegments(prevSegments, slice.start, slice.end, outLen, nextSegments);
        } else {
          const [rawStart, rawEnd] = resolveRawEnvelope(prevSegments, slice.start, slice.end, rawLength);
          appendSegment(nextSegments, {
            outStart: outLen,
            outEnd: outLen + finalSlice.length,
            rawStart,
            rawEnd,
            direct: false,
          });
        }
        outParts.push(finalSlice);
        outLen += finalSlice.length;
      }
    }

    lastIndex = matchEnd;

    if (!isGlobal) break;
    if (matchText.length === 0) {
      if (regex.lastIndex >= input.length) break;
      regex.lastIndex += 1;
    }
  }

  if (!changed) {
    return { output: input, segments: [...prevSegments], changed: false };
  }

  if (lastIndex < input.length) {
    const tail = input.slice(lastIndex);
    projectSegments(prevSegments, lastIndex, input.length, outLen, nextSegments);
    outParts.push(tail);
  }

  return {
    output: outParts.join(''),
    segments: nextSegments,
    changed: true,
  };
}

/**
 * 针对给定原文与生效显示正则列表，前向运行并产出精确的字符/区间 Source Map
 */
export function buildRegexSourceMap(
  rawText: string,
  scripts: readonly RegexScriptLike[],
  options: RegexSourceMapOptions = {},
): RegexSourceMapResult {
  const activeScripts = filterActiveDisplayRegexes(scripts, {
    placement: options.placement,
    depth: options.depth,
  });

  let currentOutput = rawText;
  let currentSegments: SourceSegment[] =
    rawText.length > 0
      ? [{ outStart: 0, outEnd: rawText.length, rawStart: 0, rawEnd: rawText.length, direct: true }]
      : [];
  let appliedCount = 0;

  for (const script of activeScripts) {
    const step = applySingleRegexWithMap(currentOutput, currentSegments, script, rawText.length, options);
    if (step.changed) {
      currentOutput = step.output;
      currentSegments = step.segments;
      appliedCount += 1;
    }
  }

  return {
    output: currentOutput,
    segments: currentSegments,
    appliedCount,
  };
}

/**
 * 将正则后字符串中的 [outStart, outEnd) 反查回最原始文本中的精确区间 [rawStart, rawEnd)
 */
export function mapOutputRangeToRaw(
  segments: readonly SourceSegment[],
  outStart: number,
  outEnd: number,
): { start: number; end: number; hasDirect: boolean } | null {
  if (segments.length === 0) return null;

  const safeStart = Math.max(0, Math.min(outStart, outEnd));
  const safeEnd = Math.max(safeStart, outEnd);

  if (safeEnd === safeStart) {
    const idx = findFirstOverlappingIndex(segments, Math.max(0, safeStart - 1));
    const seg = segments[Math.min(idx, segments.length - 1)];
    if (!seg) return null;
    if (seg.direct) {
      const clamped = Math.max(seg.outStart, Math.min(safeStart, seg.outEnd));
      const pos = seg.rawStart + (clamped - seg.outStart);
      return { start: pos, end: pos, hasDirect: true };
    }
    return { start: seg.rawStart, end: seg.rawEnd, hasDirect: false };
  }

  let directMin = Number.POSITIVE_INFINITY;
  let directMax = -1;
  const syntheticRanges: Array<[number, number]> = [];

  let idx = findFirstOverlappingIndex(segments, safeStart);
  while (idx < segments.length) {
    const seg = segments[idx];
    if (seg.outStart >= safeEnd) break;

    const overlapStart = Math.max(safeStart, seg.outStart);
    const overlapEnd = Math.min(safeEnd, seg.outEnd);
    if (overlapEnd > overlapStart) {
      if (seg.direct && seg.rawEnd - seg.rawStart === seg.outEnd - seg.outStart) {
        const rs = seg.rawStart + (overlapStart - seg.outStart);
        const re = seg.rawStart + (overlapEnd - seg.outStart);
        if (rs < directMin) directMin = rs;
        if (re > directMax) directMax = re;
      } else {
        syntheticRanges.push([seg.rawStart, seg.rawEnd]);
      }
    }
    idx += 1;
  }

  const hasDirect = directMin !== Number.POSITIVE_INFINITY && directMax >= directMin;
  if (hasDirect) {
    let finalMin = directMin;
    let finalMax = directMax;
    const directSpanLen = directMax - directMin;

    for (const [sStart, sEnd] of syntheticRanges) {
      const synSpanLen = sEnd - sStart;
      // 如果合成片段是包裹整个外层大块的装饰标签/边框前缀（完全包含 direct 且显著大于 direct），不让它把小选区撑大成整块
      const isEnclosingWrapper = sStart <= directMin && sEnd >= directMax && synSpanLen > directSpanLen + 12;
      const isHugeSynthetic = synSpanLen > Math.max(40, directSpanLen * 3);
      if (isEnclosingWrapper || isHugeSynthetic) continue;

      if (sStart < finalMin) finalMin = sStart;
      if (sEnd > finalMax) finalMax = sEnd;
    }

    return { start: finalMin, end: finalMax, hasDirect: true };
  }

  if (syntheticRanges.length > 0) {
    let synMin = Number.POSITIVE_INFINITY;
    let synMax = -1;
    for (const [sStart, sEnd] of syntheticRanges) {
      if (sStart < synMin) synMin = sStart;
      if (sEnd > synMax) synMax = sEnd;
    }
    if (synMin !== Number.POSITIVE_INFINITY && synMax >= synMin) {
      return { start: synMin, end: synMax, hasDirect: false };
    }
  }

  return null;
}

/**
 * 从酒馆上下文收集当前允许执行的全部显示正则（按酒馆精确顺序：GLOBAL -> PRESET -> SCOPED）
 */
export function collectDisplayRegexScriptsFromContext(stContext: any): RegexScriptLike[] {
  if (!stContext || typeof stContext !== 'object') return [];

  const extSettings = stContext.extensionSettings;
  if (Array.isArray(extSettings?.disabledExtensions) && extSettings.disabledExtensions.includes('regex')) {
    return [];
  }

  const result: RegexScriptLike[] = [];

  // 1. GLOBAL
  if (Array.isArray(extSettings?.regex)) {
    result.push(...extSettings.regex);
  }

  // 2. PRESET (allowedOnly: true)
  try {
    const presetManager = typeof stContext.getPresetManager === 'function' ? stContext.getPresetManager() : null;
    const apiId = presetManager?.apiId;
    const presetName =
      typeof presetManager?.getSelectedPresetName === 'function' ? presetManager.getSelectedPresetName() : null;
    const presetAllowed =
      Boolean(apiId && presetName) &&
      Array.isArray(extSettings?.preset_allowed_regex?.[apiId]) &&
      extSettings.preset_allowed_regex[apiId].includes(presetName);

    if (presetAllowed && typeof presetManager?.readPresetExtensionField === 'function') {
      const presetScripts = presetManager.readPresetExtensionField({ path: 'regex_scripts' });
      if (Array.isArray(presetScripts)) {
        result.push(...presetScripts);
      }
    }
  } catch {
    // 忽略预设正则读取异常
  }

  // 3. SCOPED (character, allowedOnly: true)
  try {
    const charId = stContext.characterId;
    const currentChar = charId !== undefined && charId !== null ? stContext.characters?.[charId] : null;
    const avatar = currentChar?.avatar;
    const scopedAllowed =
      Boolean(avatar) &&
      Array.isArray(extSettings?.character_allowed_regex) &&
      extSettings.character_allowed_regex.includes(avatar);

    if (scopedAllowed) {
      const scopedScripts = currentChar?.data?.extensions?.regex_scripts;
      if (Array.isArray(scopedScripts)) {
        result.push(...scopedScripts);
      }
    }
  } catch {
    // 忽略角色局部正则读取异常
  }

  return result;
}
