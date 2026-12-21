import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

function resolveTsFile(targetPath) {
  const candidates = [
    targetPath,
    `${targetPath}.ts`,
    `${targetPath}.tsx`,
    `${targetPath}.js`,
    path.join(targetPath, 'index.ts'),
    path.join(targetPath, 'index.tsx'),
    path.join(targetPath, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  throw new Error(`无法解析模块路径: ${targetPath}`);
}

/**
 * 在 Node.js 环境中按需转译并加载项目内的 TypeScript 模块（支持相对路径、@util/* 与 @/* 别名）。
 * 供各脚本的 export-package.mjs 与 *.test.mjs 共用。
 */
export function createTsModuleLoader({ rootDir, baseDir, extraGlobals = {} }) {
  const nodeRequire = createRequire(import.meta.url);
  const cache = new Map();
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Set,
    Map,
    Promise,
    Error,
    TypeError,
    Boolean,
    String,
    Number,
    RegExp,
    URL,
    Uint8Array,
    Uint32Array,
    DataView,
    TextEncoder,
    TextDecoder,
    AbortController,
    atob,
    btoa,
    encodeURIComponent,
    decodeURIComponent,
    crypto: globalThis.crypto,
    ...extraGlobals,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  function resolveModuleId(fromDir, id) {
    if (id.startsWith('@util/')) {
      return resolveTsFile(path.resolve(rootDir, 'util', id.slice('@util/'.length)));
    }
    if (id.startsWith('@/')) {
      return resolveTsFile(path.resolve(rootDir, 'src', id.slice('@/'.length)));
    }
    if (id.startsWith('./') || id.startsWith('../')) {
      return resolveTsFile(path.resolve(fromDir, id));
    }
    return null;
  }

  function loadModule(specifier) {
    const resolved = path.isAbsolute(specifier)
      ? resolveTsFile(specifier)
      : (resolveModuleId(baseDir, specifier) ?? resolveTsFile(path.resolve(baseDir, specifier)));

    if (cache.has(resolved)) {
      return cache.get(resolved).exports;
    }

    const code = fs.readFileSync(resolved, 'utf8');
    const transpiled = ts.transpileModule(code, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
      fileName: resolved,
    }).outputText;

    const mod = { exports: {} };
    cache.set(resolved, mod);

    const localRequire = id => {
      const localPath = resolveModuleId(path.dirname(resolved), id);
      if (localPath) return loadModule(localPath);
      return nodeRequire(id);
    };

    const wrapper = vm.runInContext(
      `(function (exports, require, module, __filename, __dirname) {\n${transpiled}\n})`,
      ctx,
      { filename: resolved },
    );
    wrapper(mod.exports, localRequire, mod, resolved, path.dirname(resolved));
    return mod.exports;
  }

  return { loadModule, sandbox, context: ctx };
}
