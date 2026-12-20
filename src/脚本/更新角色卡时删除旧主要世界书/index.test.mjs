import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync(new URL('./index.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function setup(options = {}) {
  const calls = [];
  const books = new Map([
    ['旧主要世界书', [{ uid: 0, content: '旧版' }]],
    ['附加世界书', []],
  ]);
  const characters = [{ avatar: '目标.png' }, ...(options.shared ? [{ avatar: '其他.png' }] : [])];
  const handlers = [];
  let selectorValue = '旧主要世界书';
  const selector = {
    val(value) {
      if (value === undefined) return selectorValue;
      selectorValue = value;
      return this;
    },
  };
  const response = new Response(options.text ?? JSON.stringify(options.result ?? { file_name: '目标' }), {
    status: options.status ?? 200,
  });
  const originalFetch = async (input, init) => {
    calls.push('import');
    if (options.reject) throw new Error('网络失败');
    if (input instanceof Request) await input.formData();
    else assert.equal(init?.body?.get('preserved_name'), options.newImport ? null : (options.preserved ?? '目标.png'));
    if (options.changed) books.set('旧主要世界书', [{ uid: 0, content: '新版' }]);
    await options.wait?.();
    return response;
  };
  const host = {
    document: {},
    fetch: originalFetch,
    Request,
    FormData,
    location: { href: 'http://localhost:8000/', origin: 'http://localhost:8000' },
  };
  const window = { parent: host };
  const context = vm.createContext({
    exports: {},
    window,
    URL,
    console: { info() {}, warn() {}, error() {} },
    $: value =>
      typeof value === 'function'
        ? value()
        : value === host.document
          ? { find: () => selector }
          : { on: (_, handler) => handlers.push(handler) },
    errorCatched: fn => fn,
    SillyTavern: { characters },
    getCharData: avatar => characters.find(c => c.avatar === avatar),
    getWorldbookNames: () => [...books.keys()],
    getGlobalWorldbookNames: () => (options.global ? ['旧主要世界书'] : []),
    getCharWorldbookNames: avatar => ({
      primary:
        avatar === '目标.png'
          ? options.unbound
            ? null
            : '旧主要世界书'
          : options.shared === 'primary'
            ? '旧主要世界书'
            : null,
      additional: avatar === '目标.png' ? ['附加世界书'] : ['旧主要世界书'],
    }),
    getWorldbook: async name => books.get(name),
    deleteWorldbook: async name => {
      calls.push(`delete:${name}`);
      assert.notEqual(selector.val(), name, '删除时不能触发旧角色表单保存');
      if (options.deleteFails) throw new Error('删除失败');
      return books.delete(name);
    },
    toastr: {
      success: message => calls.push(`success:${message}`),
      warning: message => calls.push(`warning:${message}`),
    },
  });
  const load = () => vm.runInContext(source, context);
  load();
  const body = new FormData();
  if (!options.newImport) body.set('preserved_name', options.preserved ?? '目标.png');
  const send = () => host.fetch('/api/characters/import', { method: 'POST', body });
  return { host, handlers, originalFetch, books, calls, response, body, send, load, selector };
}

test('成功替换后先删除旧主要世界书，再把原始响应交给酒馆', async () => {
  const s = setup();
  const response = await s.send();
  assert.equal(response, s.response);
  assert.deepEqual(await response.json(), { file_name: '目标' });
  assert.deepEqual(s.calls.slice(0, 2), ['import', 'delete:旧主要世界书']);
  assert.equal(s.books.has('旧主要世界书'), false);
  assert.equal(s.books.has('附加世界书'), true);
});

for (const [name, options] of [
  ['HTTP 失败', { status: 500 }],
  ['业务失败', { result: { error: true, file_name: '目标' } }],
  ['缺少成功标记', { result: {} }],
  ['非 JSON 响应', { text: 'invalid' }],
  ['返回其他角色', { result: { file_name: '其他' } }],
  ['新导入', { newImport: true }],
  ['未绑定世界书', { unbound: true }],
  ['其他角色主要绑定', { shared: 'primary' }],
  ['其他角色附加绑定', { shared: 'additional' }],
  ['全局使用', { global: true }],
  ['扩展已更新世界书', { changed: true }],
  ['删除接口报错', { deleteFails: true }],
]) {
  test(`${name}时保留世界书，并保持响应可读`, async () => {
    const s = setup(options);
    assert.equal(await s.send(), s.response);
    assert.equal(s.books.has('旧主要世界书'), true);
    assert.equal(s.response.bodyUsed, false);
  });
}

test('网络失败保留世界书并传播原错误', async () => {
  const s = setup({ reject: true });
  await assert.rejects(s.send(), /网络失败/);
  assert.equal(s.books.has('旧主要世界书'), true);
});

test('支持 Request 和不带扩展名的 preserved_name，且不消费原请求', async () => {
  const s = setup({ preserved: '目标' });
  const request = new Request('http://localhost:8000/api/characters/import', { method: 'POST', body: s.body });
  await s.host.fetch(request);
  assert.equal(s.books.has('旧主要世界书'), false);
});

test('禁用脚本恢复原 fetch', async () => {
  const s = setup();
  s.handlers[0]();
  assert.equal(s.host.fetch, s.originalFetch);
  await s.send();
  assert.equal(s.books.has('旧主要世界书'), true);
});

test('重复加载不叠加删除，旧实例卸载不影响新实例', async () => {
  const s = setup();
  s.load();
  s.handlers[0]();
  await s.send();
  assert.equal(s.calls.filter(x => x.startsWith('delete:')).length, 1);
});

test('卸载时保留后来安装的其他 fetch 包装', async () => {
  const s = setup();
  const wrapped = s.host.fetch;
  const thirdParty = (...args) => wrapped(...args);
  s.host.fetch = thirdParty;
  s.handlers[0]();
  assert.equal(s.host.fetch, thirdParty);
  await s.send();
  assert.equal(s.books.has('旧主要世界书'), true);
});

test('等待服务器期间禁用脚本，返回成功后也不删除', async () => {
  let release;
  const pending = new Promise(resolve => (release = resolve));
  const s = setup({ wait: () => pending });
  const sending = s.send();
  await new Promise(resolve => setImmediate(resolve));
  s.handlers[0]();
  release();
  await sending;
  assert.equal(s.books.has('旧主要世界书'), true);
});

test('删除失败恢复下拉框，成功后等待新卡正常刷新表单', async () => {
  const failed = setup({ deleteFails: true });
  await failed.send();
  assert.equal(failed.selector.val(), '旧主要世界书');
  const success = setup();
  await success.send();
  assert.equal(success.selector.val(), '');
});
