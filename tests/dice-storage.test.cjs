const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { IDBFactory } = require('fake-indexeddb');
const { createDiceStorage } = require('../src/脚本/骰子系统/dice-storage.ts');
const { isDiceStorageKey, DICE_STORAGE_KEYS } = require('../src/脚本/骰子系统/dice-storage-keys.ts');
const { createReviewSnapshotStore } = require('../src/脚本/骰子系统/review-snapshot-store.ts');

const CONFIG = 'acu_dice_config_v1';
const PRESET = 'acu_dice_last_preset';
const wallet = amount =>
  JSON.stringify({
    wallet: { fortune: amount, shards: { 稀有: 12 } },
    pity: { rare: 3 },
    totalDraws: 8,
    recentRewards: [{ name: '旧物品' }],
    inputStats: { totalTypedChars: 100 },
  });
function legacyStorage(entries = []) {
  const values = new Map(entries);
  const removed = [];
  return {
    values,
    removed,
    get length() {
      return values.size;
    },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    removeItem(key) {
      removed.push(key);
      values.delete(key);
    },
    setItem() {
      assert.fail('任何新值都不得写回原生 localStorage');
    },
  };
}
function fixture(legacy = legacyStorage(), indexedDB = new IDBFactory()) {
  const errors = [];
  let migrated = 0;
  const store = createDiceStorage({
    indexedDB,
    legacyStorage: legacy,
    ownsKey: isDiceStorageKey,
    onError: (error, phase) => errors.push({ error, phase }),
    onMigrated: count => (migrated += count),
  });
  return {
    store,
    legacy,
    indexedDB,
    errors,
    get migrated() {
      return migrated;
    },
  };
}
const rawDatabase = indexedDB =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open('acu_dice_storage', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('values');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

test('全部已声明配置与动态存档迁移后才清理，其他插件及未知 acu_ 键不受影响', async () => {
  const entries = [...DICE_STORAGE_KEYS].map(key => [key, JSON.stringify({ original: key })]);
  for (const [key, value] of [
    ['acu_gacha_state_v1_聊天一', wallet(54534)],
    ['acu_gacha_state_v1_聊天二 - Branch #1', wallet(12)],
    ['acu_bookmarks_v1_聊天一', '{"纪要表":{"row_id=3":true}}'],
    ['acu-relation-graph-layout-cache-艾斯,士郎', '{"艾斯":{"x":1,"y":2}}'],
    ['Reroll_Cache_聊天一', '其他插件正文'],
    ['acu_unrelated_plugin_setting', '其他插件设置'],
  ])
    entries.push([key, value]);
  const f = fixture(legacyStorage(entries));
  const db = await rawDatabase(f.indexedDB);
  const prototype = db.constructor.prototype;
  const original = prototype.transaction;
  let committed = false;
  prototype.transaction = function (...args) {
    const tx = original.apply(this, args);
    if (args[1] === 'readwrite')
      tx.addEventListener('complete', () => {
        committed = true;
      });
    return tx;
  };
  const remove = f.legacy.removeItem;
  f.legacy.removeItem = key => {
    assert.equal(committed, true);
    remove(key);
  };
  try {
    await f.store.ready();
  } finally {
    prototype.transaction = original;
    db.close();
  }
  for (const [key, value] of entries) {
    if (isDiceStorageKey(key)) {
      assert.equal(f.store.getItem(key), value);
      assert.equal(f.legacy.getItem(key), null);
    } else assert.equal(f.legacy.getItem(key), value);
  }
  assert.equal(f.store.length, entries.length - 2);
  assert.equal(f.migrated, entries.length - 2);
  assert.throws(() => f.store.getItem('Reroll_Cache_聊天一'), /非骰子/);
  await f.store.close();
});

test('迁移保留空字符串、布尔、原始字符串和 JSON，刷新后同一格式恢复', async () => {
  const f = fixture(
    legacyStorage([
      [PRESET, 'coc7_custom'],
      ['acu_console_capture_enabled', 'false'],
      ['acu_mvu_numeric_mode', 'true'],
      [CONFIG, ''],
      ['acu_scroll_v19_fixed', '{"表格":{"top":9}}'],
    ]),
  );
  const expected = [...f.legacy.values];
  await f.store.ready();
  f.store.setItem('acu_gacha_state_v1_聊天一', wallet(123));
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.ready();
  for (const [key, value] of expected) assert.equal(reloaded.store.getItem(key), value);
  assert.equal(reloaded.store.getItem('acu_gacha_state_v1_聊天一'), wallet(123));
  assert.equal(reloaded.store.key(-1), null);
  assert.equal(reloaded.store.key(999), null);
  await reloaded.store.close();
});

test('整批迁移中止时所有旧值保留，存储不允许以空配置继续运行', async () => {
  const f = fixture(
    legacyStorage([
      [CONFIG, '{"automaticGrowth":true}'],
      [PRESET, 'coc7'],
    ]),
  );
  const db = await rawDatabase(f.indexedDB);
  const prototype = db.constructor.prototype;
  const original = prototype.transaction;
  prototype.transaction = function (...args) {
    const tx = original.apply(this, args);
    if (args[1] === 'readwrite') queueMicrotask(() => tx.abort());
    return tx;
  };
  try {
    await assert.rejects(f.store.ready());
    assert.equal(f.legacy.getItem(CONFIG), '{"automaticGrowth":true}');
    assert.equal(f.legacy.getItem(PRESET), 'coc7');
    assert.deepEqual(f.legacy.removed, []);
    assert.throws(() => f.store.setItem(CONFIG, '{}'), /未就绪/);
    assert.equal(f.errors[0].phase, 'initialize');
  } finally {
    prototype.transaction = original;
    db.close();
    await f.store.close().catch(() => {});
  }
  const retry = fixture(f.legacy, f.indexedDB);
  await retry.store.ready();
  assert.equal(retry.store.getItem(PRESET), 'coc7');
  await retry.store.close();
});

test('清理失败的旧副本在下次启动补清理，不能覆盖新版设置或复活已删除值', async () => {
  const legacy = legacyStorage([
    [CONFIG, '{"old":true}'],
    [PRESET, 'old'],
  ]);
  const remove = legacy.removeItem;
  legacy.removeItem = () => {
    throw new Error('暂时不能删除旧键');
  };
  const f = fixture(legacy);
  await f.store.ready();
  f.store.setItem(CONFIG, '{"new":true}');
  f.store.removeItem(PRESET);
  await f.store.close();
  legacy.removeItem = remove;
  const reloaded = fixture(legacy, f.indexedDB);
  await reloaded.store.ready();
  assert.equal(reloaded.store.getItem(CONFIG), '{"new":true}');
  assert.equal(reloaded.store.getItem(PRESET), null);
  assert.equal(legacy.length, 0);
  await reloaded.store.close();
});

test('其他页面在迁移期间修改的旧值不被误删', async () => {
  const legacy = legacyStorage([[PRESET, 'old']]);
  const get = legacy.getItem;
  let reads = 0;
  legacy.getItem = key => {
    if (key === PRESET && ++reads === 2) legacy.values.set(key, '另一个页面的新值');
    return get(key);
  };
  const f = fixture(legacy);
  await f.store.ready();
  assert.equal(f.store.getItem(PRESET), 'old');
  assert.equal(legacy.getItem(PRESET), '另一个页面的新值');
  assert.deepEqual(legacy.removed, []);
  await f.store.close();
});

test('同一批设置更新或回滚原子提交，错误不会被 flush 误报成功', async () => {
  const f = fixture(
    legacyStorage([
      [CONFIG, 'old-config'],
      [PRESET, 'old-preset'],
    ]),
  );
  await f.store.ready();
  const db = await rawDatabase(f.indexedDB);
  const prototype = db.constructor.prototype;
  const original = prototype.transaction;
  prototype.transaction = function (...args) {
    const tx = original.apply(this, args);
    if (args[1] === 'readwrite') queueMicrotask(() => tx.abort());
    return tx;
  };
  try {
    f.store.setItem(CONFIG, 'new-config');
    f.store.setItem(PRESET, 'new-preset');
    await assert.rejects(f.store.flush());
    assert.equal(f.errors[0].phase, 'save');
  } finally {
    prototype.transaction = original;
    db.close();
    await f.store.close();
  }
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.ready();
  assert.equal(reloaded.store.getItem(CONFIG), 'old-config');
  assert.equal(reloaded.store.getItem(PRESET), 'old-preset');
  await reloaded.store.close();
});

test('清空仅影响骰子存储，旧残留和未完成写入都不能使数据复活', async () => {
  const legacy = legacyStorage([
    [PRESET, 'old'],
    ['Reroll_Cache_x', '保留'],
  ]);
  const remove = legacy.removeItem;
  legacy.removeItem = () => {
    throw new Error('清理稍后重试');
  };
  const f = fixture(legacy);
  await f.store.ready();
  f.store.setItem(CONFIG, '{}');
  f.store.setItem('acu-relation-graph-layout-cache-艾斯', '{}');
  f.store.clear();
  await f.store.close();
  legacy.removeItem = remove;
  const reloaded = fixture(legacy, f.indexedDB);
  await reloaded.store.ready();
  assert.equal(reloaded.store.length, 0);
  assert.equal(legacy.getItem('Reroll_Cache_x'), '保留');
  assert.equal(legacy.getItem(PRESET), null);
  await reloaded.store.close();
});

test('各聊天的商城余额、书签和分支独立，关闭时等待最后的滚动位置和奖励写入', async () => {
  const f = fixture();
  await f.store.ready();
  for (const [id, amount] of [
    ['聊天一', 54534],
    ['聊天一 - Branch #1', 7],
    ['聊天二', 8],
  ]) {
    f.store.setItem(`acu_gacha_state_v1_${id}`, wallet(amount));
    f.store.setItem(`acu_bookmarks_v1_${id}`, JSON.stringify({ row: id }));
  }
  f.store.setItem('acu_scroll_v19_fixed', '{"纪要表":{"top":123}}');
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.ready();
  assert.equal(JSON.parse(reloaded.store.getItem('acu_gacha_state_v1_聊天一')).wallet.fortune, 54534);
  assert.equal(JSON.parse(reloaded.store.getItem('acu_gacha_state_v1_聊天一 - Branch #1')).wallet.fortune, 7);
  assert.equal(reloaded.store.getItem('acu_scroll_v19_fixed'), '{"纪要表":{"top":123}}');
  await reloaded.store.close();
});

test('上次审核快照迁移与本次全量迁移衔接，原生旧键和中间副本都能清理', async () => {
  const snapshot = { _contextId: 'chat-a', sheet_1: { name: '纪要表', content: [['纪要'], ['之前的审核基线']] } };
  const f = fixture(
    legacyStorage([
      ['acu_data_snapshot_v19', JSON.stringify(snapshot)],
      [CONFIG, '{}'],
    ]),
  );
  await f.store.ready();
  const review = createReviewSnapshotStore({
    indexedDB: f.indexedDB,
    legacyStorage: f.store,
    legacyKey: 'acu_data_snapshot_v19',
    onError: assert.fail,
  });
  await review.prepare('chat-a');
  await f.store.flush();
  assert.deepEqual(review.get('chat-a'), snapshot);
  assert.equal(f.store.getItem('acu_data_snapshot_v19'), null);
  assert.equal(f.legacy.getItem('acu_data_snapshot_v19'), null);
  await review.close();
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.ready();
  const review2 = createReviewSnapshotStore({
    indexedDB: f.indexedDB,
    legacyStorage: reloaded.store,
    legacyKey: 'acu_data_snapshot_v19',
    onError: assert.fail,
  });
  await review2.prepare('chat-a');
  assert.deepEqual(review2.get('chat-a'), snapshot);
  assert.equal(reloaded.store.getItem('acu_data_snapshot_v19'), null);
  await review2.close();
  await reloaded.store.close();
});

const filename = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
const declarations = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name))
    declarations.set(node.name.text, node.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
test('旧聊天书签超过 20 份时全部保留，修改一份不会自动删除其他聊天', async () => {
  const entries = Array.from({ length: 30 }, (_, i) => [
    `acu_bookmarks_v1_聊天${i}`,
    JSON.stringify({ 纪要表: { [`row${i}`]: true } }),
  ]);
  const f = fixture(legacyStorage(entries));
  await f.store.ready();
  const sandbox = vm.createContext({ diceStorage: f.store, getCurrentContextFingerprint: () => '聊天29', console });
  vm.runInContext(
    ts.transpileModule(`const ${declarations.get('BookmarkManager')}; globalThis.bookmarks=BookmarkManager;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    sandbox,
  );
  sandbox.bookmarks.toggleBookmark('纪要表', '新增书签');
  await f.store.flush();
  assert.equal(f.store.length, 30);
  assert.equal(JSON.parse(f.store.getItem('acu_bookmarks_v1_聊天0')).纪要表.row0, true);
  assert.equal(JSON.parse(f.store.getItem('acu_bookmarks_v1_聊天29')).纪要表.新增书签, true);
  await f.store.close();
});

test('静态检查覆盖所有实际存储键，运行路径仅在迁移入口接触原生 localStorage', () => {
  const nativeRefs = [];
  function check(node) {
    if (ts.isIdentifier(node) && node.text === 'localStorage') nativeRefs.push(node.parent.getText(source));
    if (
      ts.isVariableDeclaration(node) &&
      /STORAGE_KEY/.test(node.name.getText(source)) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer)
    )
      assert.equal(isDiceStorageKey(node.initializer.text), true, node.initializer.text);
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ['Store', 'diceStorage'].includes(node.expression.expression.getText(source)) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    )
      assert.equal(isDiceStorageKey(node.arguments[0].text), true, node.arguments[0].text);
    ts.forEachChild(node, check);
  }
  check(source);
  assert.deepEqual(nativeRefs, ['window.localStorage']);
  assert.equal(isDiceStorageKey('Reroll_Cache_聊天'), false);
  assert.equal(isDiceStorageKey('acu_other_plugin'), false);
});

test('实际 Store、备份快照和商城回滚函数通过新存储恢复原始值', async () => {
  const f = fixture(
    legacyStorage([
      [PRESET, 'old-preset'],
      [CONFIG, '{"automaticGrowth":true}'],
    ]),
  );
  await f.store.ready();
  const sandbox = vm.createContext({
    diceStorage: f.store,
    console,
    getRuntimeErrorMessage: error => error.message || String(error),
  });
  const names = ['Store', 'collectGachaStorageSnapshot', 'restoreGachaStorageSnapshot'];
  vm.runInContext(
    ts.transpileModule(
      names.map(name => `const ${declarations.get(name)};`).join('\n') +
        '\nglobalThis.api={Store,collectGachaStorageSnapshot,restoreGachaStorageSnapshot};',
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    sandbox,
  );
  const saved = sandbox.api.collectGachaStorageSnapshot([PRESET, CONFIG, 'acu_mvu_numeric_mode']);
  sandbox.api.Store.set(CONFIG, { automaticGrowth: false });
  f.store.setItem(PRESET, 'new-preset');
  f.store.setItem('acu_mvu_numeric_mode', 'true');
  assert.deepEqual(Array.from(await sandbox.api.restoreGachaStorageSnapshot(saved)), []);
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.ready();
  assert.equal(reloaded.store.getItem(PRESET), 'old-preset');
  assert.equal(reloaded.store.getItem(CONFIG), '{"automaticGrowth":true}');
  assert.equal(reloaded.store.getItem('acu_mvu_numeric_mode'), null);
  await reloaded.store.close();
});

test('实际商城断言保存会等待事务，并将异步保存失败传回调用者', async () => {
  let complete;
  let saved = false;
  const sandbox = vm.createContext({
    saveStoredGachaStateSnapshot: () => true,
    diceStorage: {
      flush: () =>
        new Promise(resolve => {
          complete = resolve;
        }),
    },
  });
  vm.runInContext(
    ts.transpileModule(
      `const ${declarations.get('assertSaveStoredGachaStateSnapshot')}; globalThis.save=assertSaveStoredGachaStateSnapshot;`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    sandbox,
  );
  const pending = sandbox.save({}).then(() => {
    saved = true;
  });
  await Promise.resolve();
  assert.equal(saved, false);
  complete();
  await pending;
  assert.equal(saved, true);
  sandbox.diceStorage.flush = async () => {
    throw new Error('事务中止');
  };
  await assert.rejects(sandbox.save({}), /事务中止/);
});

test('真实启动前置逻辑先等待全部数据，读取失败或加载中卸载时不初始化默认配置', async () => {
  const statement = source.statements.find(
    node =>
      ts.isExpressionStatement(node) &&
      ts.isCallExpression(node.expression) &&
      node.expression.expression.getText(source) === '$',
  );
  const callback = statement.expression.arguments[0];
  const leading = [];
  for (const node of callback.body.statements) {
    if (node.getText(source).startsWith('const SCRIPT_ID')) break;
    leading.push(node.getText(source));
  }
  const code = ts.transpileModule(`globalThis.boot=async()=>{${leading.join('\n')} globalThis.started=true;};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const mode of ['ok', 'failure', 'unload']) {
    let finish;
    let unload;
    const sandbox = vm.createContext({
      console: { info() {}, error() {} },
      indexedDB: {},
      isDiceStorageKey,
      describeDatabaseCallbackError: error => ({ message: String(error) }),
      createDiceStorage: () => ({
        ready: () =>
          new Promise((resolve, reject) => {
            finish = mode === 'failure' ? () => reject(new Error('读取失败')) : resolve;
          }),
        close: async () => {},
      }),
      window: {
        localStorage: {},
        jQuery: () => ({
          one: (_event, handler) => {
            unload = handler;
          },
        }),
      },
    });
    vm.runInContext(code, sandbox);
    const boot = sandbox.boot();
    assert.notEqual(sandbox.started, true);
    if (mode === 'unload') unload();
    finish();
    await boot;
    assert.equal(sandbox.started === true, mode === 'ok');
  }
});
