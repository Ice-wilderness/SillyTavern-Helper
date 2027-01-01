const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const { createReviewSnapshotStore } = require('../src/脚本/骰子系统/review-snapshot-store.ts');
const { createDiceStorage } = require('../src/脚本/骰子系统/dice-storage.ts');
const { isDiceStorageKey } = require('../src/脚本/骰子系统/dice-storage-keys.ts');
const { selectDiceHistoryIndexQuery, queryDiceHistoryByScope } = require('../src/脚本/骰子系统/dice-history.ts');
const dialogueIndentMod = require('../src/脚本/骰子系统/dialogue-indent.ts');
const { createDialogueSpeakerIndex, parseDialogueIndentSegments } = dialogueIndentMod;
const { createSentGrowthTracker } = require('../src/脚本/骰子系统/automatic-growth.ts');

const loadDialogueIndentRenderer = () => {
  const filePath = path.join(__dirname, '../src/脚本/骰子系统/dialogue-indent-renderer.ts');
  const transpiled = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const moduleObj = { exports: {} };
  const sandbox = vm.createContext({
    exports: moduleObj.exports,
    module: moduleObj,
    require: id => {
      if (id === './dialogue-indent') return dialogueIndentMod;
      return require(id);
    },
    window: { setTimeout, clearTimeout },
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(transpiled, sandbox, { filename: filePath });
  return moduleObj.exports.createDialogueIndentRenderer;
};
const createDialogueIndentRenderer = loadDialogueIndentRenderer();

const makeLegacyStorage = (entries = []) => {
  const map = new Map(entries);
  return {
    get length() {
      return map.size;
    },
    key: index => [...map.keys()][index] ?? null,
    getItem: key => map.get(key) ?? null,
    removeItem: key => {
      map.delete(key);
    },
  };
};

// ============================================================
// 1. review-snapshot-store.ts
// ============================================================
test('review-snapshot-store: peek 无克隆返回缓存引用，连续 set 合并为单次 IDB 事务，同引用 set 跳过冗余写入', async () => {
  const indexedDB = new IDBFactory();
  const dbProbe = await new Promise((resolve, reject) => {
    const req = indexedDB.open('acu_dice_review_snapshots', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('snapshots');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const proto = dbProbe.constructor.prototype;
  const origTx = proto.transaction;
  let readwriteTxCount = 0;
  proto.transaction = function (...args) {
    if (args[1] === 'readwrite') readwriteTxCount += 1;
    return origTx.apply(this, args);
  };

  const store = createReviewSnapshotStore({
    indexedDB,
    legacyStorage: makeLegacyStorage(),
    legacyKey: 'acu_data_snapshot_v19',
    onError: assert.fail,
  });

  try {
    assert.equal(store.peek('chat-a'), null);
    await store.prepare('chat-a');
    assert.equal(store.peek('chat-a'), null);

    // 同一 tick 连续 3 次 set 应合并为 1 次 readwrite 事务且落盘最后一次值
    store.set('chat-a', { _contextId: 'chat-a', ver: 1 });
    store.set('chat-a', { _contextId: 'chat-a', ver: 2 });
    store.set('chat-a', { _contextId: 'chat-a', ver: 3 });
    assert.equal(await store.flush(), true);
    assert.equal(readwriteTxCount, 1);

    const peeked1 = store.peek('chat-a');
    const peeked2 = store.peek('chat-a');
    const cloned = store.get('chat-a');
    assert.ok(peeked1);
    assert.equal(peeked1, peeked2);
    assert.notEqual(cloned, peeked1);
    assert.equal(peeked1.ver, 3);

    // 传入与已缓存基线完全相同的只读对象引用应跳过克隆与写盘
    assert.equal(store.set('chat-a', peeked1), true);
    assert.equal(await store.flush(), true);
    assert.equal(readwriteTxCount, 1);
  } finally {
    proto.transaction = origTx;
    dbProbe.close();
    await store.close();
  }

  // 重新打开确认落盘的是最新值 ver=3
  const reloaded = createReviewSnapshotStore({
    indexedDB,
    legacyStorage: makeLegacyStorage(),
    legacyKey: 'acu_data_snapshot_v19',
    onError: assert.fail,
  });
  await reloaded.prepare('chat-a');
  assert.equal(reloaded.peek('chat-a')?.ver, 3);
  await reloaded.close();
});

// ============================================================
// 2. dice-storage.ts
// ============================================================
test('dice-storage: ready 优先使用 getAllKeys+getAll 批量预热，缺方法时回退 openCursor，key(index) 缓存正确失效', async () => {
  const indexedDB = new IDBFactory();
  const initial = createDiceStorage({
    indexedDB,
    legacyStorage: makeLegacyStorage([
      ['acu_dice_config_v1', '{"a":1}'],
      ['acu_dice_last_preset', 'coc7'],
    ]),
    ownsKey: isDiceStorageKey,
    onError: assert.fail,
  });
  await initial.ready();
  assert.equal(initial.length, 2);
  const k0 = initial.key(0);
  const k1 = initial.key(1);
  assert.deepEqual([k0, k1].sort(), ['acu_dice_config_v1', 'acu_dice_last_preset']);
  assert.equal(initial.key(-1), null);
  assert.equal(initial.key(2), null);
  assert.equal(initial.key(0.5), null);

  // 更新已有键不破坏顺序；新增/删除键正确刷新缓存
  initial.setItem('acu_dice_config_v1', '{"a":2}');
  assert.equal(initial.key(0), k0);
  initial.setItem('acu_mvu_numeric_mode', 'true');
  assert.equal(initial.length, 3);
  assert.equal(initial.key(2), 'acu_mvu_numeric_mode');
  initial.removeItem('acu_dice_last_preset');
  assert.equal(initial.length, 2);
  assert.deepEqual([initial.key(0), initial.key(1)].sort(), ['acu_dice_config_v1', 'acu_mvu_numeric_mode']);
  await initial.close();

  // 验证重启预热走 getAllKeys + getAll 而不是 openCursor
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('acu_dice_storage', 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const storeProto = db.transaction('values', 'readonly').objectStore('values').constructor.prototype;
  const origOpenCursor = storeProto.openCursor;
  const origGetAllKeys = storeProto.getAllKeys;
  const origGetAll = storeProto.getAll;
  let cursorCalls = 0;
  let batchCalls = 0;
  storeProto.openCursor = function (...args) {
    cursorCalls += 1;
    return origOpenCursor.apply(this, args);
  };
  storeProto.getAllKeys = function (...args) {
    batchCalls += 1;
    return origGetAllKeys.apply(this, args);
  };
  storeProto.getAll = function (...args) {
    batchCalls += 1;
    return origGetAll.apply(this, args);
  };
  try {
    const fast = createDiceStorage({
      indexedDB,
      legacyStorage: makeLegacyStorage(),
      ownsKey: isDiceStorageKey,
      onError: assert.fail,
    });
    await fast.ready();
    assert.equal(fast.getItem('acu_dice_config_v1'), '{"a":2}');
    assert.equal(fast.getItem('acu_mvu_numeric_mode'), 'true');
    assert.equal(fast.getItem('acu_dice_last_preset'), null);
    assert.equal(batchCalls, 2);
    assert.equal(cursorCalls, 0);
    await fast.close();

    // 模拟极端环境缺失 getAllKeys，验证安全回退 openCursor
    storeProto.getAllKeys = undefined;
    const fallback = createDiceStorage({
      indexedDB,
      legacyStorage: makeLegacyStorage(),
      ownsKey: isDiceStorageKey,
      onError: assert.fail,
    });
    await fallback.ready();
    assert.equal(fallback.getItem('acu_dice_config_v1'), '{"a":2}');
    assert.equal(fallback.getItem('acu_mvu_numeric_mode'), 'true');
    assert.ok(cursorCalls >= 1);
    await fallback.close();
  } finally {
    storeProto.openCursor = origOpenCursor;
    storeProto.getAllKeys = origGetAllKeys;
    storeProto.getAll = origGetAll;
    db.close();
  }
});

// ============================================================
// 3. dice-history.ts
// ============================================================
test('dice-history: 有索引时按 chatCharacter/chatId/characterId 走 IndexedDB 索引，无索引旧库自动回退全表扫描', async () => {
  const sampleRecords = [
    { eventType: 'check', timestamp: 1, chatId: 'c1', characterId: 'k1', success: true, attrName: '力量', formula: '1d100', total: 10, target: 50, outcomeText: '成功' },
    { eventType: 'check', timestamp: 2, chatId: 'c1', characterId: 'k2', success: false, attrName: '敏捷', formula: '1d100', total: 90, target: 50, outcomeText: '失败' },
    { eventType: 'check', timestamp: 3, chatId: 'c2', characterId: 'k1', success: true, attrName: '感知', formula: '1d100', total: 20, target: 60, outcomeText: '成功' },
  ];

  // (A) 完整索引库
  const idbIndexed = new IDBFactory();
  const dbIndexed = await new Promise((resolve, reject) => {
    const req = idbIndexed.open('history_indexed', 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('records', { keyPath: 'id', autoIncrement: true });
      store.createIndex('chatId', 'chatId', { unique: false });
      store.createIndex('characterId', 'characterId', { unique: false });
      store.createIndex('chatCharacter', ['chatId', 'characterId'], { unique: false });
      for (const rec of sampleRecords) store.add(rec);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  try {
    const runQuery = async (scope, ctx, expectFullScan) => {
      const tx = dbIndexed.transaction('records', 'readonly');
      const store = tx.objectStore('records');
      const plan = selectDiceHistoryIndexQuery(store, scope, ctx);
      let fullScanCalled = false;
      const origGetAll = store.getAll.bind(store);
      store.getAll = (...args) => {
        fullScanCalled = true;
        return origGetAll(...args);
      };
      const rows = await queryDiceHistoryByScope(store, scope, ctx, IDBKeyRange);
      assert.equal(fullScanCalled, expectFullScan, `scope=${scope}`);
      return { rows, plan };
    };

    const chatRes = await runQuery('chat', { chatId: 'c1', characterId: 'k1' }, false);
    assert.equal(chatRes.plan.strategy, 'index:chatCharacter');
    assert.equal(chatRes.rows.length, 1);
    assert.equal(chatRes.rows[0].attrName, '力量');

    const chatUnknownChar = await runQuery('chat', { chatId: 'c1', characterId: 'unknown_character' }, false);
    assert.equal(chatUnknownChar.plan.strategy, 'index:chatId');
    assert.equal(chatUnknownChar.rows.length, 2);

    const charRes = await runQuery('character', { chatId: 'c2', characterId: 'k1' }, false);
    assert.equal(charRes.plan.strategy, 'index:characterId');
    assert.equal(charRes.rows.length, 2);

    const emptyChat = await runQuery('chat', { chatId: 'unknown_chat', characterId: 'k1' }, false);
    assert.equal(emptyChat.plan.strategy, 'empty');
    assert.equal(emptyChat.rows.length, 0);

    const emptyChar = await runQuery('character', { chatId: 'c1', characterId: 'unknown_character' }, false);
    assert.equal(emptyChar.plan.strategy, 'empty');
    assert.equal(emptyChar.rows.length, 0);

    const globalRes = await runQuery('global', { chatId: 'c1', characterId: 'k1' }, true);
    assert.equal(globalRes.plan.strategy, 'full_scan');
    assert.equal(globalRes.rows.length, 3);
  } finally {
    dbIndexed.close();
  }

  // (B) 模拟 v1 升级无索引旧库，验证自动回退全表扫描且过滤结果一致
  const idbLegacy = new IDBFactory();
  const dbLegacy = await new Promise((resolve, reject) => {
    const req = idbLegacy.open('history_legacy', 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('records', { keyPath: 'id', autoIncrement: true });
      for (const rec of sampleRecords) store.add(rec);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  try {
    const tx = dbLegacy.transaction('records', 'readonly');
    const store = tx.objectStore('records');
    assert.equal(selectDiceHistoryIndexQuery(store, 'chat', { chatId: 'c1', characterId: 'k1' }).strategy, 'full_scan');
    const rows = await queryDiceHistoryByScope(store, 'chat', { chatId: 'c1', characterId: 'k1' }, IDBKeyRange);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].attrName, '力量');
  } finally {
    dbLegacy.close();
  }
});

// ============================================================
// 4. dialogue-indent.ts
// ============================================================
test('dialogue-indent: 双指针跳过多个系统检定块并准确解析保守/平衡/激进策略与说话人继承', () => {
  const index = createDialogueSpeakerIndex([
    { primaryName: '艾斯', displayName: '艾斯', aliases: ['小艾'] },
    { primaryName: '莉娜', displayName: '莉娜', aliases: [] },
  ]);
  const text = [
    '<meta:检定结果>艾斯说道「块内引号不应解析」</meta:检定结果>',
    '艾斯说道：「第一句对话。」',
    '<meta:检定结果>第二块「也不解析」</meta:检定结果>',
    '「第二句应继承艾斯。」',
    '「第三句后置说话人。」莉娜笑道。',
  ].join('\n');

  const balanced = parseDialogueIndentSegments(text, index, 'balanced');
  const dialogues = balanced.filter(seg => seg.type === 'dialogue');
  assert.equal(dialogues.length, 3);
  assert.equal(dialogues[0].speakerPrimaryName, '艾斯');
  assert.equal(dialogues[0].quote, '第一句对话。');
  assert.equal(dialogues[1].speakerPrimaryName, '艾斯');
  assert.equal(dialogues[1].quote, '第二句应继承艾斯。');
  assert.equal(dialogues[2].speakerPrimaryName, '莉娜');
  assert.equal(dialogues[2].quote, '第三句后置说话人。');

  // 兼容外部未携带 primaryAliases 字段的 DialogueSpeakerIndex 对象
  const plainIndex = { aliases: index.aliases, conflictAliasKeys: index.conflictAliasKeys };
  const balancedPlain = parseDialogueIndentSegments(text, plainIndex, 'balanced');
  assert.equal(balancedPlain.filter(seg => seg.type === 'dialogue').length, 3);
});

// ============================================================
// 5. dialogue-indent-renderer.ts
// ============================================================
test('dialogue-indent-renderer: 紧凑哈希不塞入原文、头像按唯一说话人并发去重预加载、processJsonData 仅调用一次', async () => {
  let processJsonDataCalls = 0;
  let inFlightAvatars = 0;
  let maxInFlightAvatars = 0;
  const avatarCalls = [];

  // 轻量 jQuery-like DOM 桩（满足 renderer 读写 attr/data/html/empty/append/find/is）
  const makeNode = (tag = 'div') => {
    const attrs = new Map();
    const dataMap = new Map();
    const classes = new Set();
    let htmlContent = '';
    const children = [];
    const node = {
      tag,
      length: 1,
      first: () => node,
      get: idx => (idx === 0 ? node : undefined),
      attr(name, value) {
        if (arguments.length === 1) return attrs.get(name);
        attrs.set(name, String(value));
        return node;
      },
      removeAttr(names) {
        for (const n of String(names).split(/\s+/)) attrs.delete(n);
        return node;
      },
      data(key, value) {
        if (arguments.length === 1) return dataMap.get(key);
        dataMap.set(key, value);
        return node;
      },
      removeData(key) {
        dataMap.delete(key);
        return node;
      },
      addClass(cls) {
        for (const c of String(cls).split(/\s+/)) if (c) classes.add(c);
        return node;
      },
      html(val) {
        if (arguments.length === 0) return htmlContent;
        htmlContent = String(val);
        return node;
      },
      empty() {
        htmlContent = '';
        children.length = 0;
        return node;
      },
      append(item) {
        children.push(item);
        return node;
      },
      find() {
        return {
          length: 0,
          first: () => ({ length: 0 }),
          each: () => {},
        };
      },
      _children: children,
      _attrs: attrs,
    };
    return node;
  };

  const $mesText = makeNode('div');
  $mesText.html('<p>原始内容</p>');
  const $message = {
    length: 1,
    first: () => $message,
    find: selector => (selector === '.mes_text' ? $mesText : { length: 0, first: () => ({ length: 0 }) }),
  };

  const $ = input => {
    if (input === '<div>') return makeNode('div');
    if (input === fakeDoc) {
      return {
        find: () => ({
          length: 0,
          each: () => {},
        }),
      };
    }
    return input;
  };
  const fakeDoc = {};

  const longFiller = '背景叙述文本。'.repeat(2500);
  let currentMessage = [
    longFiller,
    '艾斯说道：「第一句。」',
    '莉娜说道：「第二句。」',
    '艾斯说道：「第三句。」',
    '莉娜说道：「第四句。」',
    '艾斯说道：「第五句。」',
  ].join('\n');
  let currentTheme = 'aurora';

  const renderer = createDialogueIndentRenderer({
    getConfig: () => ({ theme: currentTheme, dialogueIndentEnabled: true, dialogueIndentStrategy: 'conservative' }),
    getDefaultTheme: () => 'aurora',
    getCachedRawData: () => ({ sheet_1: { name: '重要人物表', content: [['row_id', '姓名'], [1, '艾斯'], [2, '莉娜']] } }),
    getTableData: () => null,
    processJsonData: raw => {
      processJsonDataCalls += 1;
      return {
        重要人物表: { headers: raw.sheet_1.content[0], rows: raw.sheet_1.content.slice(1) },
      };
    },
    rebuildNameAliases: () => {},
    getNameAliases: () => [],
    resolveNameAlias: name => name,
    getAvatarLookupNames: name => [String(name)],
    getAvatarAll: () => ({ 艾斯: { aliases: [] }, 莉娜: { aliases: [] } }),
    getAvatarPrimaryName: name => name,
    getAvatarAsync: async name => {
      avatarCalls.push(name);
      inFlightAvatars += 1;
      maxInFlightAvatars = Math.max(maxInFlightAvatars, inFlightAvatars);
      await new Promise(resolve => setTimeout(resolve, 15));
      inFlightAvatars -= 1;
      return `https://example.com/${encodeURIComponent(name)}.png`;
    },
    getAvatarOffsetX: () => 50,
    getAvatarOffsetY: () => 50,
    getAvatarScale: () => 100,
    getAvatarImageColor: () => '#fff',
    getLocalAvatarNames: async () => [],
    getTagFilter: () => ({ whitelist: [], blacklist: [] }),
    isCharacterTable: name => name === '重要人物表',
    findNameColumnIndex: () => 1,
    getCharacterNameCandidates: name => [String(name)],
    getDisplayName: name => name,
    replaceUserPlaceholders: text => text,
    escapeHtml: text => String(text),
    formatMessageBeforeDialogueIndent: text => text,
    formatRegexedMessageFragment: text => text,
    getHostDocument: () => fakeDoc,
    getJQuery: () => $,
    retrieveDisplayedMessage: () => $message,
    getLatestAssistantMessage: () => ({ message_id: 1, message: currentMessage }),
    warn: (msg, err) => assert.fail(`${msg}: ${err}`),
  });

  // 触发首次渲染并等待异步完成
  renderer.refreshNow();
  await new Promise(resolve => setTimeout(resolve, 60));

  assert.equal(processJsonDataCalls, 1, 'buildDialogueIndentSpeakers 应仅调用一次 processJsonData');
  assert.equal(avatarCalls.length, 2, '5 句对话涉及 2 名说话人，应去重只拉取 2 次头像');
  assert.equal(maxInFlightAvatars, 2, '2 名说话人头像应通过 Promise.all 并发拉取');

  const hash1 = $mesText.attr('data-acu-dialogue-indent-hash');
  assert.ok(hash1 && hash1.length < 64, `renderHash 应为紧凑指纹而非整段正文，实际长度=${hash1?.length}`);
  assert.ok(!hash1.includes('背景叙述文本'));

  // 相同内容再次刷新应命中哈希短路，不再触发 processJsonData 或头像查询
  renderer.refreshNow();
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(processJsonDataCalls, 1);
  assert.equal(avatarCalls.length, 2);

  // 修改主题后哈希应变化并重新渲染
  currentTheme = 'dark';
  renderer.refreshNow();
  await new Promise(resolve => setTimeout(resolve, 60));
  const hash2 = $mesText.attr('data-acu-dialogue-indent-hash');
  assert.notEqual(hash2, hash1);
  assert.equal(processJsonDataCalls, 2);
});

// ============================================================
// 6. automatic-growth.ts
// ============================================================
test('automatic-growth: 缓存已暂存检定的正则块解析结果，避免 stage/take 内重复解析', () => {
  const normalizeCounts = new Map();
  const tracker = createSentGrowthTracker({
    normalizeText: text => {
      normalizeCounts.set(text, (normalizeCounts.get(text) || 0) + 1);
      return text;
    },
    attributeKey: name => name,
    isPlayer: name => name === '<user>',
  });

  const b1 = '<meta:检定结果>力量成功1</meta:检定结果>';
  const b2 = '<meta:检定结果>敏捷成功2</meta:检定结果>';
  const b3 = '<meta:检定结果>力量失败3</meta:检定结果>';

  tracker.stage('ctx', { id: 'c1', resultText: b1, candidates: [{ characterName: '<user>', attributeName: '力量', success: true }] }, b1);
  tracker.stage('ctx', { id: 'c2', resultText: b2, candidates: [{ characterName: '<user>', attributeName: '敏捷', success: true }] }, `${b1}\n${b2}`);
  tracker.stage('ctx', { id: 'c3', resultText: b3, candidates: [{ characterName: '<user>', attributeName: '力量', success: false }] }, `${b1}\n${b2}\n${b3}`);

  const results = tracker.take('ctx', `${b1}\n${b2}\n${b3}`);
  assert.deepEqual(results.map(r => r.attributeName), ['敏捷']);

  // b1 作为首次 composerText 传过 1 次 + 作为 c1.resultText 解析 1 次 = 共 2 次；
  // 后续 c2/c3 stage 过滤以及 take 匹配均复用缓存，不再重复解析 b1/b2/b3！
  assert.equal(normalizeCounts.get(b1), 2);
  assert.equal(normalizeCounts.get(b2), 1);
  assert.equal(normalizeCounts.get(b3), 1);
});
