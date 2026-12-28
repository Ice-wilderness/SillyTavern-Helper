import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

const { loadModule } = createTsModuleLoader({
  rootDir,
  baseDir: __dirname,
});

const regexMapMod = loadModule('./regex-sourcemap.ts');
const visibleMapMod = loadModule('./visible-text-map.ts');
const matcherMod = loadModule('./matcher.ts');
const versionMod = loadModule('./version.ts');
const updaterMod = loadModule('./updater.ts');

/**
 * 辅助：从渲染后的纯文本中构造真实的选区快照（模拟 selection-snapshot.ts 的输出）
 */
function makeSnapshotFromRendered(renderedText, start, end, extra = {}) {
  const selectedText = renderedText.slice(start, end);
  const needleLower = selectedText.trim().toLowerCase();
  const fullLower = renderedText.toLowerCase();
  let total = 0;
  let occIdx = -1;
  let bestDist = Infinity;
  let from = 0;

  while (needleLower && from <= fullLower.length - needleLower.length) {
    const pos = fullLower.indexOf(needleLower, from);
    if (pos === -1) break;
    if (Math.abs(pos - start) < bestDist) {
      bestDist = Math.abs(pos - start);
      occIdx = total;
    }
    total += 1;
    from = pos + 1;
  }

  return {
    selectedText,
    prefixContext: renderedText.slice(Math.max(0, start - 90), start),
    suffixContext: renderedText.slice(end, Math.min(renderedText.length, end + 90)),
    domStart: start,
    domEnd: end,
    domLength: renderedText.length,
    relativePos: renderedText.length > 0 ? start / renderedText.length : 0,
    occurrenceIndex: occIdx,
    totalOccurrences: total,
    targetScope: 'message',
    ...extra,
  };
}

test('痛点 1：高频单字与短词在多处出现时，凭借前后文语境与位置精准定位，绝不跳到最早出现处', () => {
  const raw = [
    '清晨的雾气还没散去，她推开窗看了一眼院子里的梅花。',
    '街角传来卖豆浆的吆喝声，她端起热茶抿了一口，神色平静。',
    '午后阳光洒满书桌，她翻开旧笔记本，指尖停在泛黄的书签上。',
    '夜幕降临后，走廊尽头站着一个人，她慢慢转过头来，手里握着一把铜钥匙。',
  ].join('\n');

  // 选中第 4 次出现的单字「她」
  const targetStart = raw.lastIndexOf('她');
  const targetEnd = targetStart + 1;
  const snapshot = makeSnapshotFromRendered(raw, targetStart, targetEnd);

  const hit = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot,
  });

  assert.ok(hit, '应当成功定位单字');
  assert.equal(hit.start, targetStart);
  assert.equal(hit.end, targetEnd);
  assert.equal(raw.slice(hit.start, hit.end), '她');
  assert.ok(raw.slice(hit.start - 5, hit.end + 6).includes('她慢慢转过头'), '必须定位到最后一段的「她」');

  // 完全相同的重复短句，依靠相对位置与出现序位消歧
  const repeated = '不要。\n第一段中间隔着许多描述文字。\n不要。\n第二段也有许多铺垫。\n不要。';
  const midStart = repeated.indexOf('不要。', 5);
  const midEnd = midStart + 3;
  const midSnap = makeSnapshotFromRendered(repeated, midStart, midEnd);
  const midHit = matcherMod.locateSelectionInEditor({
    editorText: repeated,
    rawMessageText: repeated,
    snapshot: midSnap,
  });
  assert.ok(midHit);
  assert.equal(midHit.start, midStart, '重复句应精确命中第 2 次出现而非第 1 次');
  assert.equal(midHit.end, midEnd);
});

test('痛点 2a：美化边框/HTML 卡片/带装饰前缀与 <style> 的显示正则，精准定位框内词句', () => {
  const raw = '前文叙述。\n【今天天气真好，我们去河边散步吧】\n后文叙述，今天天气也不错。';
  const beautifyRegex = {
    scriptName: '边框美化',
    findRegex: '/【([^】]+)】/g',
    replaceString:
      '<style>.fancy-box{border:1px solid #fff;padding:8px;}</style><div class="fancy-box"><span class="badge">✦ 提示：</span>$1</div>',
    placement: [regexMapMod.REGEX_PLACEMENT.AI_OUTPUT],
    markdownOnly: true,
    disabled: false,
  };

  const sm = regexMapMod.buildRegexSourceMap(raw, [beautifyRegex], {
    placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT,
  });
  const vis = visibleMapMod.buildVisibleTextMap(sm.output);

  // <style> 中的 CSS 不应混入可见文本
  assert.doesNotMatch(vis.text, /fancy-box|padding/);
  assert.match(vis.text, /✦ 提示：今天天气真好，我们去河边散步吧/);

  // 1. 仅框选边框卡片内的「今天天气」（注意后文也有「今天天气」，必须命中卡片里的那一处）
  const cardTextStart = vis.text.indexOf('今天天气');
  const cardSnap = makeSnapshotFromRendered(vis.text, cardTextStart, cardTextStart + 4);
  const hit1 = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: cardSnap,
    displayRegexes: [beautifyRegex],
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hit1);
  assert.equal(raw.slice(hit1.start, hit1.end), '今天天气');
  assert.equal(hit1.start, raw.indexOf('今天天气'), '应定位到括号内的今天天气');

  // 2. 拖选时不小心带到了正则插入的装饰前缀「提示：今天天气」，仍应收敛至原文的「今天天气」而不把整张大卡片框进去
  const dragStart = vis.text.indexOf('提示：今天天气');
  const dragSnap = makeSnapshotFromRendered(vis.text, dragStart, dragStart + '提示：今天天气'.length);
  const hit2 = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: dragSnap,
    displayRegexes: [beautifyRegex],
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hit2);
  assert.equal(raw.slice(hit2.start, hit2.end), '今天天气');
});

test('痛点 2b：文字替换型正则、带捕获组混合替换、命名捕获组、trimStrings 与多层嵌套正则', () => {
  const raw = '角色状态：\nHP: 80/100\nMP: 45\n<note>### 秘密情报：星门坐标</note>\n状态词：foo 与 bar。';
  const regexes = [
    // 1. 带捕获组的混合文字替换
    {
      scriptName: '血量中文化',
      findRegex: '/HP:\\s*(\\d+)\\/(\\d+)/g',
      replaceString: '生命值：$1 点 / 上限 $2 点',
      placement: [regexMapMod.REGEX_PLACEMENT.AI_OUTPUT],
      markdownOnly: true,
      disabled: false,
    },
    // 2. 纯文字替换（无捕获组）
    {
      scriptName: '词条替换',
      findRegex: '/\\bfoo\\b/g',
      replaceString: '星辰核心',
      placement: [regexMapMod.REGEX_PLACEMENT.AI_OUTPUT],
      markdownOnly: true,
      disabled: false,
    },
    // 3. 命名捕获组 + trimStrings + 外层美化
    {
      scriptName: '情报卡片',
      findRegex: '/<note>(?<bodyStr>[\\s\\S]*?)<\\/note>/g',
      replaceString: '<section class="note-card"><b>【机密】</b>$<bodyStr></section>',
      trimStrings: ['### '],
      placement: [regexMapMod.REGEX_PLACEMENT.AI_OUTPUT],
      markdownOnly: true,
      disabled: false,
    },
    // 4. 第二层嵌套正则：再给「生命值：...」包一层高亮标签
    {
      scriptName: '二次高亮包裹',
      findRegex: '/(生命值：[^\\n]+)/g',
      replaceString: '<span class="hp-pill">$1</span>',
      placement: [regexMapMod.REGEX_PLACEMENT.AI_OUTPUT],
      markdownOnly: true,
      disabled: false,
    },
  ];

  const sm = regexMapMod.buildRegexSourceMap(raw, regexes, {
    placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT,
  });
  const vis = visibleMapMod.buildVisibleTextMap(sm.output);

  // 场景 A：框选二次嵌套高亮里的数字「80」 -> 精准命中原文里的「80」
  const numStart = vis.text.indexOf('80');
  const hitNum = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: makeSnapshotFromRendered(vis.text, numStart, numStart + 2),
    displayRegexes: regexes,
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hitNum);
  assert.equal(raw.slice(hitNum.start, hitNum.end), '80');

  // 场景 B：框选被替换出来的中文词「生命值」 -> 反查定位到原文中的「HP: 」
  const labelStart = vis.text.indexOf('生命值');
  const hitLabel = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: makeSnapshotFromRendered(vis.text, labelStart, labelStart + 3),
    displayRegexes: regexes,
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hitLabel);
  assert.equal(raw.slice(hitLabel.start, hitLabel.end).trim(), 'HP:');

  // 场景 C：框选「生命值：80」 -> 合并相邻前缀与捕获组，精准定位到原文的「HP: 80」
  const comboText = '生命值：80';
  const comboStart = vis.text.indexOf(comboText);
  const hitCombo = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: makeSnapshotFromRendered(vis.text, comboStart, comboStart + comboText.length),
    displayRegexes: regexes,
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hitCombo);
  assert.equal(raw.slice(hitCombo.start, hitCombo.end), 'HP: 80');

  // 场景 D：框选完全替换词「星辰核心」 -> 反查定位到原文的「foo」
  const replStart = vis.text.indexOf('星辰核心');
  const hitRepl = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: makeSnapshotFromRendered(vis.text, replStart, replStart + 4),
    displayRegexes: regexes,
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hitRepl);
  assert.equal(raw.slice(hitRepl.start, hitRepl.end), 'foo');

  // 场景 E：框选经过命名捕获组与 trimStrings 裁剪后的「星门坐标」 -> 精准命中原文中的「星门坐标」
  const noteStart = vis.text.indexOf('星门坐标');
  const hitNote = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: makeSnapshotFromRendered(vis.text, noteStart, noteStart + 4),
    displayRegexes: regexes,
    regexOptions: { placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT },
  });
  assert.ok(hitNote);
  assert.equal(raw.slice(hitNote.start, hitNote.end), '星门坐标');
});

test('Markdown 样式、HTML 实体与 messageEdit trimSpaces 前导空白补偿', () => {
  const rawWithLeading = '\n\n   ### 章节一\n她低声道：**“请点击 [星图档案](https://example.com/map) 查看 A &amp; B。”**';
  const editorText = rawWithLeading.trim();

  // 模拟浏览器渲染后的纯文本
  const rendered = '章节一\n她低声道：“请点击 星图档案 查看 A & B。”';
  const target = '星图档案 查看 A & B';
  const start = rendered.indexOf(target);
  const snap = makeSnapshotFromRendered(rendered, start, start + target.length);

  const hit = matcherMod.locateSelectionInEditor({
    editorText,
    rawMessageText: rawWithLeading,
    snapshot: snap,
  });

  assert.ok(hit, '应能穿透 Markdown 粗体、链接与 HTML 实体完成定位');
  const selectedInEditor = editorText.slice(hit.start, hit.end);
  assert.ok(selectedInEditor.includes('星图档案'), `实际选中: ${selectedInEditor}`);
  assert.ok(selectedInEditor.includes('A &amp; B'), `应保留实体对应的原文区间，实际选中: ${selectedInEditor}`);
});

test('深度过滤与语境三明治兜底：不受未生效正则干扰，且未知改写不会跨全文乱选', () => {
  const raw = '开场铺垫一段话。中间有一段原词【秘密代号XYZ】藏在句子里。结尾还有很长的后文描述。';
  // 模拟未启用/深度不匹配的正则不应被执行
  const skippedRegex = {
    scriptName: '仅深度0生效',
    findRegex: '/秘密代号XYZ/g',
    replaceString: '已替换文本',
    placement: [regexMapMod.REGEX_PLACEMENT.AI_OUTPUT],
    markdownOnly: true,
    disabled: false,
    minDepth: 0,
    maxDepth: 0,
  };
  const smDepth2 = regexMapMod.buildRegexSourceMap(raw, [skippedRegex], {
    placement: regexMapMod.REGEX_PLACEMENT.AI_OUTPUT,
    depth: 2,
  });
  assert.equal(smDepth2.appliedCount, 0);
  assert.equal(smDepth2.output, raw);

  // 模拟未知第三方插件直接把 DOM 中的「【秘密代号XYZ】」改成了「<<<完全未知的渲染文案>>>」
  const mutatedRendered = '开场铺垫一段话。中间有一段原词<<<完全未知的渲染文案>>>藏在句子里。结尾还有很长的后文描述。';
  const mStart = mutatedRendered.indexOf('<<<完全未知的渲染文案>>>');
  const mEnd = mStart + '<<<完全未知的渲染文案>>>'.length;
  const snap = makeSnapshotFromRendered(mutatedRendered, mStart, mEnd);

  const hit = matcherMod.locateSelectionInEditor({
    editorText: raw,
    rawMessageText: raw,
    snapshot: snap,
  });
  assert.ok(hit, '语境三明治兜底应当能用左右上下文反夹出原文对应区间');
  assert.equal(raw.slice(hit.start, hit.end), '【秘密代号XYZ】');
});

test('在线更新核心机制：版本比较、纯 JS SHA-256、多源降级、防篡改防降级与原地无损覆写', async () => {
  assert.equal(updaterMod.compareScriptVersions('2.0.0', '2.0.0'), 0);
  assert.equal(updaterMod.compareScriptVersions('2.1.0', '2.0.9'), 1);
  assert.equal(updaterMod.compareScriptVersions('2.10.0', '2.2.0'), 1);

  for (const sample of ['', 'better-pencil', '更好的小铅笔在线更新SHA256校验测试'.repeat(15)]) {
    const bytes = new TextEncoder().encode(sample);
    assert.equal(updaterMod.sha256HexPure(bytes), crypto.createHash('sha256').update(bytes).digest('hex'));
  }

  // 多源降级：GitHub 失败时自动回退 jsDelivr
  const fallbackRes = await updaterMod.fetchManifestWithFallback(false, {
    fetchFn: async url => {
      if (url.includes('github')) throw new TypeError('network down');
      if (url.includes('cdn.jsdelivr.net')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ latest: '2.1.0', notes: ['镜像返回更新'] }),
        };
      }
      return { ok: false, status: 503, text: async () => '' };
    },
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.source, 'jsDelivr');
  assert.equal(fallbackRes.manifest.latest, '2.1.0');

  // 校验、防篡改、防降级与原地无损升级
  const nextVer = '9.9.0';
  const validObj = {
    type: 'script',
    enabled: true,
    name: `更好的小铅笔 v${nextVer}`,
    id: versionMod.BETTER_PENCIL_SCRIPT_ID,
    content: `// @better-pencil-version ${nextVer}\n${'console.info("better-pencil");\n'.repeat(80)}`,
    info: '新版说明',
    button: { enabled: false, buttons: [] },
    data: {},
    export_with: { data: false, button: false },
  };
  const rawText = JSON.stringify(validObj);
  const rawBytes = new TextEncoder().encode(rawText);
  const sha = crypto.createHash('sha256').update(rawBytes).digest('hex');

  // SHA-256 篡改拒绝
  await assert.rejects(
    () =>
      updaterMod.downloadUpdatePackage(
        { path: versionMod.BETTER_PENCIL_UPDATE_CONFIG.packagePath, size: rawBytes.length, sha256: '0'.repeat(64) },
        {
          fetchFn: async () => ({
            ok: true,
            status: 200,
            arrayBuffer: async () => rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength),
          }),
        },
      ),
    /SHA-256/,
  );

  // 防降级拦截
  const validated = updaterMod.validateUpdatedScriptJson(rawText, nextVer, '2.0.0');
  assert.equal(validated.version, nextVer);
  assert.throws(() => updaterMod.validateUpdatedScriptJson(rawText, nextVer, '9.9.0'), /防降级/);

  // 原地无损覆写（保留用户的悬浮球位置和开关）
  let globalTrees = [
    {
      type: 'script',
      enabled: true,
      name: '更好的小铅笔 v2.0.0',
      id: versionMod.BETTER_PENCIL_SCRIPT_ID,
      content: 'old',
      info: 'old',
      button: { enabled: false, buttons: [] },
      data: { showButton: true, buttonPosition: { x: 120, y: 340 } },
      export_with: { data: false, button: false },
    },
  ];
  const mockApi = {
    getId: () => versionMod.BETTER_PENCIL_SCRIPT_ID,
    getTrees: ({ type }) => (type === 'global' ? globalTrees : []),
    updateTrees: (updater, { type }) => {
      if (type === 'global') globalTrees = updater(structuredClone(globalTrees));
      return globalTrees;
    },
  };

  const inplaceRes = await updaterMod.installUpdatedScriptObject(validated.obj, rawText, nextVer, {
    api: mockApi,
    downloadFallback: () => {
      throw new Error('不应触发下载降级');
    },
  });
  assert.equal(inplaceRes.mode, 'inplace');
  assert.equal(globalTrees[0].name, `更好的小铅笔 v${nextVer}`);
  assert.deepEqual(globalTrees[0].data.buttonPosition, { x: 120, y: 340 }, '原地升级必须保留用户悬浮球坐标');

  // 本地开发监听版防误覆写
  let devFallback = false;
  const devRes = await updaterMod.installUpdatedScriptObject(validated.obj, rawText, nextVer, {
    api: { ...mockApi, getId: () => versionMod.BETTER_PENCIL_DEV_SCRIPT_ID },
    downloadFallback: () => {
      devFallback = true;
    },
  });
  assert.equal(devRes.mode, 'download');
  assert.equal(devFallback, true);
});

test('构建产物与 releases/更好的小铅笔/update.json 的版本标记、体积与 SHA-256 严格一致', () => {
  const pkgPath = path.resolve(rootDir, versionMod.BETTER_PENCIL_UPDATE_CONFIG.packagePath);
  const manifestPath = path.resolve(rootDir, versionMod.BETTER_PENCIL_UPDATE_CONFIG.manifestPath);
  const distPath = path.resolve(rootDir, 'dist/更好的小铅笔/index.js');

  assert.equal(fs.existsSync(distPath), true, 'dist/更好的小铅笔/index.js 必须存在');
  assert.equal(fs.existsSync(pkgPath), true, '一键导入版 JSON 必须存在');
  assert.equal(fs.existsSync(manifestPath), true, 'update.json 必须存在');

  const distJs = fs.readFileSync(distPath, 'utf8');
  assert.equal(distJs.includes(versionMod.BETTER_PENCIL_VERSION_MARKER), true, '编译产物必须包含版本标记');

  const pkgBytes = fs.readFileSync(pkgPath);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const actualSha = crypto.createHash('sha256').update(pkgBytes).digest('hex');

  assert.equal(manifest.latest, versionMod.BETTER_PENCIL_VERSION);
  assert.equal(manifest.package.size, pkgBytes.length);
  assert.equal(manifest.package.sha256, actualSha);

  const pkgObj = JSON.parse(pkgBytes.toString('utf8'));
  assert.equal(pkgObj.id, versionMod.BETTER_PENCIL_SCRIPT_ID);
  assert.equal(updaterMod.extractContentVersion(pkgObj.content), versionMod.BETTER_PENCIL_VERSION);
  assert.equal(pkgObj.content.includes('pendingUpgrade'), true, '一键导入包必须包含跨重载提示机制');
});
