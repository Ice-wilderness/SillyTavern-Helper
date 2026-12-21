import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const distJsPath = path.resolve(rootDir, 'dist/天意/index.js');
const outputDir = path.resolve(rootDir, 'releases/天意');
const nodeRequire = createRequire(import.meta.url);

function loadTemplateModules() {
  const cache = new Map();
  const sandbox = { console, Date, Math, JSON, Object, Array, Set, Map, Boolean, String, Number, RegExp, z };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  function loadTs(relPath) {
    const resolved = path.resolve(__dirname, relPath.endsWith('.ts') ? relPath : `${relPath}.ts`);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const transpiled = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    cache.set(resolved, mod);
    const localRequire = id =>
      id.startsWith('./') || id.startsWith('../')
        ? loadTs(path.resolve(path.dirname(resolved), id))
        : nodeRequire(id);
    vm.runInContext(`(function (exports, require, module) {\n${transpiled}\n})`, ctx)(
      mod.exports,
      localRequire,
      mod,
    );
    return mod.exports;
  }

  return {
    schema: loadTs('./schema.ts'),
    tpl: loadTs('./worldbook-template.ts'),
    version: loadTs('./version.ts'),
  };
}

const POSITION_TO_ST_NUM = {
  before_character_definition: 0,
  after_character_definition: 1,
  before_example_messages: 2,
  after_example_messages: 3,
  at_depth: 4,
  before_author_note: 5,
  after_author_note: 6,
};

const ROLE_TO_ST_NUM = {
  system: 0,
  user: 1,
  assistant: 2,
};

function convertToSillyTavernWorldbookJson(entries) {
  const stEntries = {};
  entries.forEach((entry, index) => {
    const uid = typeof entry.uid === 'number' ? entry.uid : index;
    const posType = entry.position?.type ?? 'before_character_definition';
    const isAtDepth = posType === 'at_depth';

    stEntries[String(uid)] = {
      uid,
      displayIndex: entry.extra?.display_index ?? index,
      comment: entry.name ?? `条目 ${uid}`,
      disable: !entry.enabled,
      constant: entry.strategy?.type === 'constant',
      selective: true,
      key: entry.strategy?.keys ?? [],
      selectiveLogic: 0,
      keysecondary: entry.strategy?.keys_secondary?.keys ?? [],
      scanDepth: null,
      vectorized: false,
      position: POSITION_TO_ST_NUM[posType] ?? 0,
      role: isAtDepth ? (ROLE_TO_ST_NUM[entry.position?.role ?? 'system'] ?? 0) : null,
      depth: entry.position?.depth ?? 4,
      order: entry.position?.order ?? 100,
      content: entry.content ?? '',
      useProbability: true,
      probability: entry.probability ?? 100,
      excludeRecursion: Boolean(entry.recursion?.prevent_incoming),
      preventRecursion: Boolean(entry.recursion?.prevent_outgoing),
      delayUntilRecursion: false,
      sticky: 0,
      cooldown: 0,
      delay: 0,
      addMemo: true,
      matchPersonaDescription: false,
      matchCharacterDescription: false,
      matchCharacterPersonality: false,
      matchCharacterDepthPrompt: false,
      matchScenario: false,
      matchCreatorNotes: false,
      group: '',
      groupOverride: false,
      groupWeight: 100,
      caseSensitive: null,
      matchWholeWords: null,
      useGroupScoring: false,
      automationId: '',
      ignoreBudget: false,
      outletName: '',
      triggers: [],
      extra: entry.extra ?? {},
      characterFilter: {
        isExclude: false,
        names: [],
        tags: [],
      },
    };
  });

  return { entries: stEntries };
}

fs.mkdirSync(outputDir, { recursive: true });

// 1. 生成静态参考版《天意（外挂用）.json》世界书
const { schema, tpl, version } = loadTemplateModules();
const referenceEntries = tpl.buildTianyiWorldbookEntries({
  enabled: true,
  awarenessMode: 'unknown',
  decrees: [schema.DEFAULT_TIANYI_PRESETS[0]],
  enableConfirmBlock: true,
});
const stWorldbookJson = convertToSillyTavernWorldbookJson(referenceEntries);
const wbOutPath = path.join(outputDir, '天意（外挂用）.json');
fs.writeFileSync(wbOutPath, JSON.stringify(stWorldbookJson, null, 2) + '\n', 'utf8');
console.info(`[天意打包] 已生成参考世界书: ${wbOutPath}`);

// 2. 生成本地开发实时监听版酒馆脚本 JSON（符合酒馆助手完整 Script 结构）
const SCRIPT_INFO_TEXT = [
  `【天意 · 因果律外挂 v${version.TIANYI_VERSION}】`,
  '- 单脚本即插即用，完全不依赖 MVU，不占用状态栏或聊天世界书，与任何带前端界面的角色卡零冲突。',
  '- 添加天意条目后自动创建《天意（外挂用）》并挂载至当前角色的次要（附加）世界书，兼容各类剧情推进与总结扩展；无启用天意时自动休眠解绑，零 Token 消耗。',
  '- 支持切换「user 可知模式」与「user 不可知模式」，以及「顺水推舟 / 天命速成 / 既成天道」三档演化力度。',
  '- 支持自动检查版本与免口令一键原地无损更新（GitHub / jsDelivr 多源切换 + SHA-256 完整性校验）。',
].join('\n');

const devScriptJson = {
  type: 'script',
  enabled: true,
  name: '天意（本地开发实时监听）',
  id: version.TIANYI_DEV_SCRIPT_ID,
  content: "import 'http://localhost:5500/dist/天意/index.js';",
  info: SCRIPT_INFO_TEXT,
  button: {
    enabled: true,
    buttons: [{ name: '打开天意面板', visible: true }],
  },
  data: {},
  export_with: {
    data: false,
    button: true,
  },
};
const devScriptPath = path.join(outputDir, '天意-酒馆脚本（本地开发实时监听）.json');
fs.writeFileSync(devScriptPath, JSON.stringify(devScriptJson, null, 2) + '\n', 'utf8');
console.info(`[天意打包] 已生成开发监听脚本: ${devScriptPath}`);

// 3. 读取 webpack 打包后的 dist/天意/index.js 生成单文件一键导入版酒馆脚本 JSON
if (!fs.existsSync(distJsPath)) {
  console.error(`[天意打包] 未找到编译产物 ${distJsPath}，请先执行 pnpm build`);
  process.exit(1);
}

const bundledJs = fs.readFileSync(distJsPath, 'utf8');
const versionedContent = `// @tianyi-version ${version.TIANYI_VERSION}\n${bundledJs}`;
const standaloneScriptJson = {
  type: 'script',
  enabled: true,
  name: version.TIANYI_SCRIPT_NAME,
  id: version.TIANYI_SCRIPT_ID,
  content: versionedContent,
  info: SCRIPT_INFO_TEXT,
  button: {
    enabled: true,
    buttons: [{ name: '打开天意面板', visible: true }],
  },
  data: {},
  export_with: {
    data: false,
    button: true,
  },
};
const standaloneScriptPath = path.join(outputDir, '天意-酒馆脚本（一键导入版）.json');
const standaloneSerialized = JSON.stringify(standaloneScriptJson, null, 2) + '\n';
fs.writeFileSync(standaloneScriptPath, standaloneSerialized, 'utf8');

const packageBytes = Buffer.from(standaloneSerialized, 'utf8');
const packageSha256 = crypto.createHash('sha256').update(packageBytes).digest('hex');
console.info(
  `[天意打包] 已生成单文件一键导入脚本: ${standaloneScriptPath} (${packageBytes.length} 字节, sha256=${packageSha256.slice(0, 12)}...)`,
);

// 4. 生成/更新自动更新清单 releases/天意/update.json
const updateManifestPath = path.join(outputDir, 'update.json');
let existingManifest = {};
if (fs.existsSync(updateManifestPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(updateManifestPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      existingManifest = parsed;
    }
  } catch {
    existingManifest = {};
  }
}

const updateManifest = {
  latest: version.TIANYI_VERSION,
  minSafe: typeof existingManifest.minSafe === 'string' ? existingManifest.minSafe : '',
  url: version.TIANYI_UPDATE_CONFIG.releasePageUrl,
  notes: [...version.TIANYI_RELEASE_NOTES],
  notice: typeof existingManifest.notice === 'string' ? existingManifest.notice : '',
  announcementPath: typeof existingManifest.announcementPath === 'string' ? existingManifest.announcementPath : '',
  package: {
    path: version.TIANYI_UPDATE_CONFIG.packagePath,
    size: packageBytes.length,
    sha256: packageSha256,
  },
};

fs.writeFileSync(updateManifestPath, JSON.stringify(updateManifest, null, 2) + '\n', 'utf8');
console.info(`[天意打包] 已生成自动更新清单: ${updateManifestPath} (latest=v${updateManifest.latest})`);
