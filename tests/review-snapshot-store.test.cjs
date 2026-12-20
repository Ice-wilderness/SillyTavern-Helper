const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const { IDBFactory } = require('fake-indexeddb');
const { createReviewSnapshotStore } = require('../src/脚本/骰子系统/review-snapshot-store.ts');

const LEGACY_KEY = 'acu_data_snapshot_v19';
const snapshot = (context = 'chat-a', text = '旧纪要') => ({
  _contextId: context,
  mate: { type: 'chatSheets' },
  sheet_1: {
    name: '纪要表',
    uid: 'summary',
    content: [
      ['row_id', '纪要'],
      [1, text],
    ],
  },
});
function storage(value) {
  const values = new Map([
    ['acu_dice_config_v1', '{"automaticGrowth":true}'],
    ['another-script', '保留其他脚本的数据'],
  ]);
  if (value !== undefined) values.set(LEGACY_KEY, typeof value === 'string' ? value : JSON.stringify(value));
  const removed = [];
  return {
    values,
    removed,
    getItem: key => values.get(key) ?? null,
    removeItem: key => {
      removed.push(key);
      values.delete(key);
    },
    setItem() {
      throw new DOMException('localStorage 已满，不能再写入', 'QuotaExceededError');
    },
  };
}
function fixture(legacy = storage(), indexedDB = new IDBFactory()) {
  const errors = [];
  let migrated = 0;
  const store = createReviewSnapshotStore({
    indexedDB,
    legacyStorage: legacy,
    legacyKey: LEGACY_KEY,
    onError: (error, phase) => errors.push({ error, phase }),
    onMigrated: () => migrated++,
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
async function rawDatabase(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open('acu_dice_review_snapshots', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

test('旧快照事务提交后才删除对应 localStorage 键，配置及其他脚本数据原样保留', async () => {
  const f = fixture(storage(snapshot()));
  const db = await rawDatabase(f.indexedDB);
  const prototype = db.constructor.prototype;
  const originalTransaction = prototype.transaction;
  let committed = false;
  prototype.transaction = function (...args) {
    const tx = originalTransaction.apply(this, args);
    if (args[1] === 'readwrite')
      tx.addEventListener('complete', () => {
        committed = true;
      });
    return tx;
  };
  const oldRemove = f.legacy.removeItem;
  f.legacy.removeItem = key => {
    assert.equal(key, LEGACY_KEY);
    assert.equal(committed, true, '删除旧键时迁移事务必须已经提交');
    oldRemove(key);
  };
  try {
    assert.equal(await f.store.prepare('chat-a'), true);
  } finally {
    prototype.transaction = originalTransaction;
    db.close();
  }
  assert.deepEqual(f.store.get('chat-a'), snapshot());
  assert.equal(f.legacy.getItem(LEGACY_KEY), null);
  assert.equal(f.migrated, 1);
  assert.deepEqual(f.legacy.removed, [LEGACY_KEY]);
  assert.equal(f.legacy.getItem('acu_dice_config_v1'), '{"automaticGrowth":true}');
  assert.equal(f.legacy.getItem('another-script'), '保留其他脚本的数据');
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.deepEqual(reloaded.store.get('chat-a'), snapshot());
  await reloaded.store.close();
});

test('大于 localStorage 容量的快照写入 IndexedDB，刷新后恢复且不向 localStorage 写入', async () => {
  const f = fixture();
  const big = snapshot('chat-a', '纪要'.repeat(3 * 1024 * 1024));
  await f.store.prepare('chat-a');
  assert.equal(f.store.set('chat-a', big), true);
  assert.equal(await f.store.flush(), true);
  assert.equal(f.legacy.getItem(LEGACY_KEY), null);
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.deepEqual(reloaded.store.get('chat-a'), big);
  await reloaded.store.close();
});

test('迁移其他聊天的旧基线时保留归属，切换聊天不会混用快照', async () => {
  const f = fixture(storage(snapshot('chat-old')));
  await f.store.prepare('chat-new');
  assert.equal(f.store.get('chat-new'), null);
  await f.store.prepare('chat-old');
  assert.deepEqual(f.store.get('chat-old'), snapshot('chat-old'));
  f.store.set('chat-new', snapshot('chat-new', '新聊天'));
  await f.store.flush();
  assert.equal(f.store.get('chat-new').sheet_1.content[1][1], '新聊天');
  assert.equal(f.store.get('chat-old').sheet_1.content[1][1], '旧纪要');
  await f.store.close();
});

test('没有上下文标记的旧快照只绑定首次加载的聊天', async () => {
  const data = snapshot();
  delete data._contextId;
  const f = fixture(storage(data));
  await f.store.prepare('chat-a');
  assert.equal(f.store.get('chat-a')._contextId, 'chat-a');
  await f.store.prepare('chat-b');
  assert.equal(f.store.get('chat-b'), null);
  await f.store.close();
});

test('迁移写入被中止时保留旧快照，不清空 localStorage，并用内存继续审核', async () => {
  const factory = new IDBFactory();
  const db = await rawDatabase(factory);
  const original = db.constructor.prototype.transaction;
  db.constructor.prototype.transaction = function (...args) {
    const tx = original.apply(this, args);
    if (args[1] === 'readwrite') queueMicrotask(() => tx.abort());
    return tx;
  };
  const f = fixture(storage(snapshot()), factory);
  try {
    assert.equal(await f.store.prepare('chat-a'), false);
    assert.equal(f.store.isReady('chat-a'), true);
    assert.deepEqual(f.store.get('chat-a'), snapshot());
    assert.notEqual(f.legacy.getItem(LEGACY_KEY), null);
    assert.deepEqual(f.legacy.removed, []);
    assert.equal(f.errors[0].phase, 'load');
  } finally {
    db.constructor.prototype.transaction = original;
    await f.store.close();
    db.close();
  }
});

test('已迁移但未清理的旧副本不能覆盖 IndexedDB 中更新的基线', async () => {
  const f = fixture();
  f.store.set('chat-a', snapshot('chat-a', '新基线'));
  await f.store.flush();
  await f.store.close();
  f.legacy.values.set(LEGACY_KEY, JSON.stringify(snapshot()));
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.equal(reloaded.store.get('chat-a').sheet_1.content[1][1], '新基线');
  assert.equal(f.legacy.getItem(LEGACY_KEY), null);
  await reloaded.store.close();
});

test('后续快照写入失败时保留当前会话的内存基线，报告失败且不写回 localStorage', async () => {
  const f = fixture();
  f.store.set('chat-a', snapshot());
  assert.equal(await f.store.flush(), true);
  const db = await rawDatabase(f.indexedDB);
  const prototype = db.constructor.prototype;
  const transaction = prototype.transaction;
  prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    if (args[1] === 'readwrite') queueMicrotask(() => tx.abort());
    return tx;
  };
  try {
    f.store.set('chat-a', snapshot('chat-a', '只在内存更新'));
    assert.equal(await f.store.flush(), false);
    assert.equal(f.store.get('chat-a').sheet_1.content[1][1], '只在内存更新');
    assert.equal(f.errors[0].phase, 'save');
    assert.equal(f.legacy.getItem(LEGACY_KEY), null);
  } finally {
    prototype.transaction = transaction;
    db.close();
    await f.store.close();
  }
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.deepEqual(reloaded.store.get('chat-a'), snapshot());
  await reloaded.store.close();
});

test('删除旧键失败后仍能继续保存，下次启动自动补清理', async () => {
  const legacy = storage(snapshot());
  const remove = legacy.removeItem;
  legacy.removeItem = () => {
    throw new Error('暂时不能删除旧键');
  };
  const f = fixture(legacy);
  assert.equal(await f.store.prepare('chat-a'), true);
  assert.equal(f.errors[0].phase, 'legacy_cleanup');
  f.store.set('chat-a', snapshot('chat-a', '修改后'));
  assert.equal(await f.store.flush(), true);
  await f.store.close();
  legacy.removeItem = remove;
  const reloaded = fixture(legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.equal(legacy.getItem(LEGACY_KEY), null);
  assert.equal(reloaded.store.get('chat-a').sheet_1.content[1][1], '修改后');
  await reloaded.store.close();
});

test('迁移中旧键被其他页面替换时，不删除后来写入的数据', async () => {
  const legacy = storage(snapshot());
  const original = legacy.getItem;
  let reads = 0;
  legacy.getItem = key => {
    if (key === LEGACY_KEY && ++reads === 2) legacy.values.set(key, JSON.stringify(snapshot('chat-b')));
    return original(key);
  };
  const f = fixture(legacy);
  await f.store.prepare('chat-a');
  assert.deepEqual(f.store.get('chat-a'), snapshot());
  assert.equal(JSON.parse(legacy.getItem(LEGACY_KEY))._contextId, 'chat-b');
  assert.deepEqual(legacy.removed, []);
  await f.store.close();
});

test('读取过程中收到新的消息基线，旧的异步结果不能覆盖它', async () => {
  const f = fixture(storage(snapshot()));
  const pending = f.store.prepare('chat-a');
  f.store.set('chat-a', snapshot('chat-a', '发送新消息时的基线'));
  await pending;
  await f.store.flush();
  assert.equal(f.store.get('chat-a').sheet_1.content[1][1], '发送新消息时的基线');
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.equal(reloaded.store.get('chat-a').sheet_1.content[1][1], '发送新消息时的基线');
  await reloaded.store.close();
});

test('接受变更的同步读写保留独立副本，连续写入按顺序持久化', async () => {
  const f = fixture(storage(snapshot()));
  await f.store.prepare('chat-a');
  const editing = f.store.get('chat-a');
  editing.sheet_1.content[1][1] = '接受第一项';
  assert.equal(f.store.get('chat-a').sheet_1.content[1][1], '旧纪要');
  f.store.set('chat-a', editing);
  editing.sheet_1.content[1][1] = '外部对象后续修改';
  assert.equal(f.store.get('chat-a').sheet_1.content[1][1], '接受第一项');
  const second = f.store.get('chat-a');
  second.sheet_1.content[1][1] = '接受第二项';
  f.store.set('chat-a', second);
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.equal(reloaded.store.get('chat-a').sheet_1.content[1][1], '接受第二项');
  await reloaded.store.close();
});

test('清理排在未完成的写入之后，刷新后旧快照不会复活', async () => {
  const f = fixture(storage(snapshot()));
  void f.store.prepare('chat-a');
  f.store.set('chat-a', snapshot('chat-a', '排队写入'));
  assert.equal(await f.store.clear(), true);
  assert.equal(f.store.get('chat-a'), null);
  await f.store.close();
  const reloaded = fixture(f.legacy, f.indexedDB);
  await reloaded.store.prepare('chat-a');
  assert.equal(reloaded.store.get('chat-a'), null);
  assert.equal(f.legacy.getItem(LEGACY_KEY), null);
  await reloaded.store.close();
});

test('损坏的旧缓存被清理，内存缓存有界且已逐出的聊天可从 IndexedDB 重新读取', async () => {
  const f = fixture(storage('{broken'));
  await f.store.prepare('chat-a');
  assert.equal(f.store.get('chat-a'), null);
  assert.equal(f.legacy.getItem(LEGACY_KEY), null);
  for (const id of ['chat-a', 'chat-b', 'chat-c']) f.store.set(id, snapshot(id));
  await f.store.flush();
  assert.equal(f.store.isReady('chat-a'), false);
  await f.store.prepare('chat-a');
  assert.deepEqual(f.store.get('chat-a'), snapshot());
  await f.store.close();
});

test('真实渲染入口等待快照读取完成，切换聊天或卸载后不会渲染旧上下文', async () => {
  const filename = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
  const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
  let declaration;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'prepareReviewSnapshotForRender')
      declaration = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  const f = fixture(storage(snapshot()));
  let context = 'chat-a';
  let renders = 0;
  const sandbox = vm.createContext({
    reviewSnapshotStore: f.store,
    reviewSnapshotDisposed: false,
    getCurrentContextFingerprint: () => context,
    renderInterface: () => renders++,
  });
  vm.runInContext(
    ts.transpileModule(`const ${declaration};globalThis.prepare=prepareReviewSnapshotForRender;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    sandbox,
  );
  assert.equal(sandbox.prepare(), false);
  context = 'chat-b';
  await f.store.flush();
  assert.equal(renders, 0);
  assert.equal(sandbox.prepare(), false);
  await f.store.flush();
  assert.equal(renders, 1);
  assert.equal(sandbox.prepare(), true);
  context = 'chat-c';
  assert.equal(sandbox.prepare(), false);
  sandbox.reviewSnapshotDisposed = true;
  await f.store.flush();
  assert.equal(renders, 1);
  await f.store.close();
});

test('配置达到容量限制时不再删除未迁移的审核快照', () => {
  const filename = path.join(__dirname, '../src/脚本/骰子系统/index.ts');
  const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
  let declaration;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'Store') declaration = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  const legacy = storage(snapshot());
  const sandbox = vm.createContext({
    diceStorage: legacy,
    console: { warn() {}, error() {} },
    window: {},
    setTimeout() {},
  });
  vm.runInContext(
    ts.transpileModule(`const ${declaration};globalThis.store=Store;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    sandbox,
  );
  assert.equal(sandbox.store.set('acu_config', { value: 1 }), false);
  assert.deepEqual(legacy.removed, []);
  assert.deepEqual(JSON.parse(legacy.getItem(LEGACY_KEY)), snapshot());
});
