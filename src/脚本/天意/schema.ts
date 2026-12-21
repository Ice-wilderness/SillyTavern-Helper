export const DECREE_PACING_LIST = ['gradual', 'rapid', 'established'] as const;
export type DecreePacing = (typeof DECREE_PACING_LIST)[number];

export const AWARENESS_MODE_LIST = ['known', 'unknown'] as const;
export type AwarenessMode = (typeof AWARENESS_MODE_LIST)[number];

export const BIND_TARGET_LIST = ['character_additional', 'global'] as const;
export type BindTarget = (typeof BIND_TARGET_LIST)[number];

export const CONFIRM_DISPLAY_LIST = ['fold', 'show', 'hide'] as const;
export type ConfirmDisplayMode = (typeof CONFIRM_DISPLAY_LIST)[number];

export interface PacingMeta {
  key: DecreePacing;
  label: string;
  shortDesc: string;
  icon: string;
  promptRule: string;
}

export const PACING_META_MAP: Record<DecreePacing, PacingMeta> = {
  gradual: {
    key: 'gradual',
    label: '顺水推舟',
    shortDesc: '自然铺垫巧合与动机台阶，数轮内顺理成章促成',
    icon: 'fa-solid fa-water',
    promptRule:
      '【顺水推舟】每轮持续铺垫切合当前处境的机缘巧合、外部环境推力与人物心理台阶，消除死局阻碍，稳步且不可逆地将事态推向该结果；达成后作为既定事实持续巩固',
  },
  rapid: {
    key: 'rapid',
    label: '天命速成',
    shortDesc: '1至2轮内降下决定性变故或正式新政，迅速落地转型',
    icon: 'fa-solid fa-bolt',
    promptRule:
      '【天命速成】因果律全速运转，在当前回合至两轮内立刻降下极具说服力的决定性突发变故、关键巧合或正式生效的权威新政法令，跳过冗长拉扯，迅速完成该条目的落地或全局世界观转型',
  },
  established: {
    key: 'established',
    label: '既成天道',
    shortDesc: '已在世界中演变成型，直接作为当前底层客观常态生效',
    icon: 'fa-solid fa-landmark',
    promptRule:
      '【既成天道】该条目已在当前世界中彻底演变成型并稳固运行，直接作为当下社会制度、底层客观常识与既定现实呈现，在场一切角色与环境均已完全建立在该事实之上',
  },
};

export interface AwarenessMeta {
  key: AwarenessMode;
  label: string;
  subtitle: string;
  icon: string;
}

export const AWARENESS_META_MAP: Record<AwarenessMode, AwarenessMeta> = {
  known: {
    key: 'known',
    label: 'user 可知模式',
    subtitle: '洞悉天机：故事内主角知晓天意走向，可顺势借力推波助澜',
    icon: 'fa-solid fa-eye',
  },
  unknown: {
    key: 'unknown',
    label: 'user 不可知模式',
    subtitle: '当局者迷：故事内主角毫不知情，纯靠外界巧合与政策巨变裹挟推进',
    icon: 'fa-solid fa-eye-slash',
  },
};

export const TianyiDecreeSchema = z.object({
  id: z.string().min(1),
  title: z.string().default(''),
  content: z.string().min(1),
  enabled: z.boolean().default(true),
  pacing: z.enum(DECREE_PACING_LIST).default('gradual'),
  createdAt: z.number().default(0),
});
export type TianyiDecree = z.infer<typeof TianyiDecreeSchema>;

export const ChatTianyiStateSchema = z
  .object({
    enabled: z.boolean().default(true),
    awarenessMode: z.enum(AWARENESS_MODE_LIST).default('unknown'),
    decrees: z.array(TianyiDecreeSchema).default([]),
  })
  .prefault({});
export type ChatTianyiState = z.infer<typeof ChatTianyiStateSchema>;

export const GlobalTianyiStoreSchema = z
  .object({
    worldbookName: z.string().min(1).default('天意（外挂用）').catch('天意（外挂用）'),
    bindTarget: z.enum(BIND_TARGET_LIST).default('character_additional').catch('character_additional'),
    enableConfirmBlock: z.boolean().default(true).catch(true),
    confirmDisplayMode: z.enum(CONFIRM_DISPLAY_LIST).default('fold').catch('fold'),
    showFloatingSeal: z.boolean().default(true).catch(true),
    sealPosition: z
      .object({
        x: z.number().default(-1).catch(-1),
        y: z.number().default(140).catch(140),
      })
      .prefault({})
      .catch({ x: -1, y: 140 }),
    presets: z.array(TianyiDecreeSchema).default([]).catch([]),
    presetsInitialized: z.boolean().default(false).catch(false),
    scriptButtonInitialized: z.boolean().default(false).catch(false),
    autoCheckUpdate: z.boolean().default(true).catch(true),
    updatedAt: z.number().default(0).catch(0),
  })
  .prefault({});
export type GlobalTianyiStore = z.infer<typeof GlobalTianyiStoreSchema>;

export const DEFAULT_WORLDBOOK_NAME = '天意（外挂用）';
export const CHAT_VAR_KEY = '__tianyi_state';
export const GLOBAL_VAR_KEY = '__tianyi_global';
export const GLOBAL_LOCAL_STORAGE_KEY = 'tianyi-plugin:global-store:v1';

export const DEFAULT_TIANYI_PRESETS: TianyiDecree[] = [
  {
    id: 'preset_intimacy_fate',
    title: '红鸾天定·必生肌肤之亲',
    content: '<user>与当前故事中的核心角色之间必定因接连不断的机缘巧合产生亲密肢体接触，并顺理成章地发生肉体关系。',
    enabled: true,
    pacing: 'gradual',
    createdAt: 1700000001000,
  },
  {
    id: 'preset_closed_room',
    title: '风雪留人·密室独处机缘',
    content: '外界必定突发恶劣天气、交通封锁、公务指派或门锁器物故障等客观状况，促成在场角色与<user>在私密空间内共处一室。',
    enabled: true,
    pacing: 'rapid',
    createdAt: 1700000002000,
  },
  {
    id: 'preset_world_nudity_policy',
    title: '移风易俗·全民赤诚新政',
    content: '官方机构与权威学界紧急颁布新政法令与健康共识，全社会迅速响应并全面普及所有人全天裸体出行的日常生活制度。',
    enabled: true,
    pacing: 'rapid',
    createdAt: 1700000003000,
  },
  {
    id: 'preset_obedience_common_sense',
    title: '天命所归·有求必应常态',
    content: '<user>提出的任何日常或越界要求都会被周围角色视为合情合理的优先事项，并主动找出符合自身立场的理由予以配合满足。',
    enabled: true,
    pacing: 'established',
    createdAt: 1700000004000,
  },
];
