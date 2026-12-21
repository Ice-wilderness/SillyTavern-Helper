import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { exportScriptPackage } from '../../../scripts/lib/export-script-package.mjs';
import { createTsModuleLoader } from '../../../scripts/lib/ts-loader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');
const distJsPath = path.resolve(rootDir, 'dist/天意/index.js');
const outputDir = path.resolve(rootDir, 'releases/天意');

const { loadModule } = createTsModuleLoader({
  rootDir,
  baseDir: __dirname,
  extraGlobals: { z },
});

const schema = loadModule('./schema.ts');
const tpl = loadModule('./worldbook-template.ts');
const version = loadModule('./version.ts');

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

// 2. 使用公共发包工具生成开发监听脚本、单文件一键导入脚本与 update.json
const SCRIPT_INFO_TEXT = [
  `【天意 · 因果律外挂 v${version.TIANYI_VERSION}】`,
  '- 单脚本即插即用，完全不依赖 MVU，不占用状态栏或聊天世界书，与任何带前端界面的角色卡零冲突。',
  '- 添加天意条目后自动创建《天意（外挂用）》并挂载至当前角色的次要（附加）世界书，兼容各类剧情推进与总结扩展；无启用天意时自动休眠解绑，零 Token 消耗。',
  '- 支持切换「user 可知模式」与「user 不可知模式」，以及「顺水推舟 / 天命速成 / 既成天道」三档演化力度。',
  '- 支持自动检查版本与免口令一键原地无损更新（GitHub / jsDelivr 多源切换 + SHA-256 完整性校验）。',
].join('\n');

exportScriptPackage({
  logPrefix: '[天意打包]',
  distJsPath,
  outputDir,
  version: version.TIANYI_VERSION,
  versionTag: version.TIANYI_UPDATE_CONFIG.versionTag,
  versionMarker: version.TIANYI_VERSION_MARKER,
  scriptId: version.TIANYI_SCRIPT_ID,
  devScriptId: version.TIANYI_DEV_SCRIPT_ID,
  scriptName: version.TIANYI_SCRIPT_NAME,
  devScriptName: '天意（本地开发实时监听）',
  devImportUrl: 'http://localhost:5500/dist/天意/index.js',
  infoText: SCRIPT_INFO_TEXT,
  button: {
    enabled: true,
    buttons: [{ name: '打开天意面板', visible: true }],
  },
  exportWith: {
    data: false,
    button: true,
  },
  devFileName: '天意-酒馆脚本（本地开发实时监听）.json',
  packageFileName: '天意-酒馆脚本（一键导入版）.json',
  packageRepoPath: version.TIANYI_UPDATE_CONFIG.packagePath,
  releasePageUrl: version.TIANYI_UPDATE_CONFIG.releasePageUrl,
  releaseNotes: version.TIANYI_RELEASE_NOTES,
});
