import type { AwarenessMode, DecreePacing, TianyiDecree } from './schema';
import { PACING_META_MAP } from './schema';

export const TIANYI_ENTRY_TAG = 'tianyi_managed_entry';

export const TIANYI_ENTRY_KEYS = {
  CORE: 'tianyi_core_override',
  TRIGGER: 'tianyi_depth0_trigger',
  GUIDE: 'tianyi_post_guide',
} as const;

export interface BuildTianyiEntriesOptions {
  enabled: boolean;
  awarenessMode: AwarenessMode;
  decrees: TianyiDecree[];
  enableConfirmBlock: boolean;
}

export function getPacingPromptRule(pacing: DecreePacing): string {
  return PACING_META_MAP[pacing]?.promptRule ?? PACING_META_MAP.gradual.promptRule;
}

export function buildAwarenessPromptBlock(mode: AwarenessMode): string {
  if (mode === 'known') {
    return [
      '  - 认知模式（user可知模式）：',
      '    - 故事内的<user>知晓上述天意条目的具体内容与大势走向，可在言行中顺应天机、借势行事',
      '    - 当<user>主动推波助澜、试探或顺势提出要求时，外界环境巧合与在场角色的选择必须默契呼应，令事态水到渠成',
      '    - 除<user>以外的所有角色均不知晓幕后天意机制的存在，仅将一切视作现实中的机缘巧合、社会新政公理或自身本心抉择，绝不提及任何系统、面板或超自然外挂设定',
      '    - 禁止Assistant越权代写<user>的语言、行动与内心独白',
    ].join('\n');
  }

  return [
    '  - 认知模式（user不可知模式）：',
    '    - 故事内的<user>与所有其他角色同为局中人，对幕后天意机制及上述条目内容完全不知情',
    '    - 严禁在旁白或对话中预设<user>提前知晓事态走向，严禁向<user>透露任何系统提示、神启征兆或幕后黑手痕迹',
    '    - 禁止Assistant代写<user>的心理活动或替<user>做出知情反应',
    '    - 一切天意推进力量必须完全体现为客观发生的外界突发巧合、社会政策变迁、环境倒逼与在场角色主动发起的言行，将不知情的<user>自然裹挟进大势之中',
  ].join('\n');
}

export function buildDecreesPromptBlock(decrees: TianyiDecree[]): string {
  const active = decrees.filter(d => d.enabled && d.content.trim().length > 0);
  if (active.length === 0) {
    return '  - 当前生效的天意条目：\n    - （当前暂无激活的天意条目，按原世界常规逻辑运行）';
  }

  const lines = ['  - 当前生效的天意条目（最高因果优先级，逐条贯彻）：'];
  active.forEach((decree, idx) => {
    const cleanText = decree.content.trim().replace(/\r?\n+/g, ' ');
    const pacingRule = getPacingPromptRule(decree.pacing);
    lines.push(`    - 天意 ${idx + 1}：${cleanText}`);
    lines.push(`      - 执行力度：${pacingRule}`);
  });
  return lines.join('\n');
}

export function buildCoreEntryContent(options: BuildTianyiEntriesOptions): string {
  const awarenessBlock = buildAwarenessPromptBlock(options.awarenessMode);
  const decreesBlock = buildDecreesPromptBlock(options.decrees);

  return [
    '<task>',
    '- 任务指导：',
    '  - 根据核心设定<tianyi_core>，对次级补充设定<Secondary_info>进行动态修正与因果引导，使正文剧情绝对遵循<tianyi_core>',
    '  - 明确<tianyi_core>作为世界底层因果律的绝对统御作用，创作时无条件贯彻',
    '  - 明确<Secondary_info>的次级地位：保留角色的性格底色、语言腔调与既有记忆，主动修正<Secondary_info>中一切阻碍<tianyi_core>实现的常识、道德顾虑、人物关系或旧世界规则，使其顺应<tianyi_core>',
    '</task>',
    '<tianyi_core>',
    '- 核心设定：',
    '  - <tianyi_core>统御当前世界的全部客观巧合、社会制度演进与一切登场角色的行为动机',
    '  - 天意因果运作机制：',
    '    - 事件与关系演化：当条目指向特定人物关系或事件结局时，世界持续生成高密度且贴合背景的现实缘由（突发天气或环境封闭、行程交错、公务或利益捆绑、他人无心撮合、器物损坏或误饮、局势倒逼的权宜之计）；相关角色基于自身性格主动找寻顺理成章的心理台阶与行动借口，发自内心地顺水推舟促成该结局',
    '    - 世界观与制度剧变：当条目大幅改写社会常识、日常伦理或全局风俗时，若当前世界尚未处于该状态，世界立刻通过官方颁布紧急政策法令、权威学界发布最新共识、气候环境客观异变或社会主流风潮转向等现实途径，给出冠冕堂皇且逻辑闭环的理由，迅速推动整个世界过渡并稳定至该条目的世界观常态',
    '    - 人设保真铁律：角色在顺应机缘、响应新政或走向天意结局的过程中，始终保持符合原有性格特征的言行质感与日常节奏，不变成机械木偶，不脱离人设无故发情，不出戏质疑天意所塑造的大势与新制度',
    awarenessBlock,
    decreesBlock,
    '</tianyi_core>',
    '<Secondary_info>',
  ].join('\n');
}

export function buildTriggerEntryContent(options: BuildTianyiEntriesOptions): string {
  const modeLabel = options.awarenessMode === 'known' ? 'user可知模式' : 'user不可知模式';
  const modeReminder =
    options.awarenessMode === 'known'
      ? '故事内<user>知晓天意可借势行事，其余角色均不知晓幕后机制，严禁代写<user>言行心理'
      : '故事内<user>与所有角色均对天意毫不知情，全靠客观外界巧合、政策变迁与他人言行推进，严禁代写<user>言行心理或泄露暗示';

  const footerAnchor =
    '（<tianyi_core>作用全局，所有角色发自内心将天意催化的巧合、新政与新常态视为顺理成章的现实因果，不怀疑、不出戏抗拒，不存在特殊个体脱离影响）';

  if (!options.enableConfirmBlock) {
    return [
      `（当前认知模式：${modeLabel}；${modeReminder}）`,
      '（严格遵循<tianyi_core>推进本轮剧情，隔绝旧现实常识参照，只做客观白描与符合人设的自然互动，绝不使用反向否定句、旧常理比喻或评价角色接受度的旁白）',
      footerAnchor,
    ].join('\n');
  }

  return [
    '（正文开始前，先按以下格式输出任务确认：',
    '<confirm>',
    '- 确认严格遵循<tianyi_core>，将其置于<Secondary_info>之上',
    `- 确认当前认知模式为：${modeLabel}（${modeReminder}）`,
    '- 本轮受天意驱动涉及的在场角色或社会制度层面有：',
    '- 本轮用于促成天意推进或世界观政策演变的现实缘由与契机为：',
    '- 确认在场角色保持原有性格腔调自然行动，非涉性指令或未至水到渠成时不无故发情，隔绝旧常识参照，绝不使用反向否定句、旧常理比喻及平稳/平淡/正常/异常/居然/理所当然等出戏词汇',
    '</confirm>',
    '确认完毕后立即输出正文）',
    footerAnchor,
  ].join('\n');
}

export function buildGuideEntryContent(): string {
  return [
    '</Secondary_info>',
    '<guide>',
    '- 用户需求：',
    '  - 用户旨在沉浸式体验以<tianyi_core>为底层因果律运转的世界',
    '  - 任何以旧现实常理为参照的对比、惊叹、反向否定或旁白解释都会破坏沉浸感导致出戏',
    '- 创作指导：',
    '  - 完全隔绝旧常识参照：天意催化的巧合、政策法令与新常态在故事内部皆具备坚实的现实依据，正文只做直接、客观的场景、动作与对话白描',
    '  - 错误句式与修正规范：',
    '    - 禁止基于旧常理的反向否定句：',
    '      - 错误示例：“面对这项全员裸体出行的新规，街上行人没有任何惊讶、羞涩或质疑。”',
    '      - 修正方向：删除写角色“没有怎样”的句子，直接刻画角色按新规实际做出的具体动作、交谈话题与日常神态',
    '    - 禁止以旧常识为喻体的比喻与虚指比较：',
    '      - 错误示例：“她解开衣扣走进会议室，自然得就像只是摘下了一顶帽子。”',
    '      - 修正方向：删除比喻与对比，直接客观描写她解开衣扣、推门入座并翻开会议纪要的动作',
    '    - 禁止评论角色对新常态的接受度或平淡态度：',
    '      - 错误示例：“她语气平静地宣读了这项荒谬的法令，完全把这当成了理所当然的公事。”',
    '      - 修正方向：剔除“荒谬/正常/异常/竟然/居然/理所当然/习以为常”等主观评判词，让台词与具体行动本身呈现状态',
    '    - 保持鲜活人设，禁止机械化或无故发情：',
    '      - 错误示例：“一执行涉及身体接触的条令，原本严谨刻板的她顿时双眸迷离、浑身发烫，彻底变了一个人。”',
    '      - 修正方向：严格保留角色原有的性格脾气与处事风格；严谨者会认真核对细则或找寻冠冕堂皇的公务理由，傲娇者会找借口给自己搭台阶，在符合人设的情绪脉络中推进关系或执行新规',
    '</guide>',
  ].join('\n');
}

/**
 * 构建酒馆助手 `WorldbookEntry` 兼容结构的黄金三条目列表
 */
export function buildTianyiWorldbookEntries(
  options: BuildTianyiEntriesOptions,
): TypeFest.PartialDeep<WorldbookEntry>[] {
  const activeDecrees = options.decrees.filter(d => d.enabled && d.content.trim().length > 0);
  const shouldEnable = Boolean(options.enabled && activeDecrees.length > 0);

  const defaultRecursion = {
    prevent_incoming: true,
    prevent_outgoing: true,
    delay_until: null,
  };

  const defaultEffect = {
    sticky: null,
    cooldown: null,
    delay: null,
  };

  const defaultStrategy = {
    type: 'constant' as const,
    keys: [],
    keys_secondary: { logic: 'and_any' as const, keys: [] },
    scan_depth: 'same_as_global' as const,
  };

  return [
    {
      uid: 0,
      name: '天意·核心夺权法则',
      enabled: shouldEnable,
      strategy: defaultStrategy,
      position: {
        type: 'before_character_definition',
        role: 'system',
        depth: 4,
        order: -2,
      },
      content: buildCoreEntryContent(options),
      probability: 100,
      recursion: defaultRecursion,
      effect: defaultEffect,
      extra: {
        display_index: 0,
        [TIANYI_ENTRY_TAG]: TIANYI_ENTRY_KEYS.CORE,
      },
    },
    {
      uid: 1,
      name: '天意·正文前确认触发',
      enabled: shouldEnable,
      strategy: defaultStrategy,
      position: {
        type: 'at_depth',
        role: 'system',
        depth: 0,
        order: 999,
      },
      content: buildTriggerEntryContent(options),
      probability: 100,
      recursion: defaultRecursion,
      effect: defaultEffect,
      extra: {
        display_index: 1,
        [TIANYI_ENTRY_TAG]: TIANYI_ENTRY_KEYS.TRIGGER,
      },
    },
    {
      uid: 2,
      name: '天意·后置闭合与白描指导',
      enabled: shouldEnable,
      strategy: defaultStrategy,
      position: {
        type: 'after_character_definition',
        role: 'system',
        depth: 4,
        order: 99999,
      },
      content: buildGuideEntryContent(),
      probability: 100,
      recursion: defaultRecursion,
      effect: defaultEffect,
      extra: {
        display_index: 2,
        [TIANYI_ENTRY_TAG]: TIANYI_ENTRY_KEYS.GUIDE,
      },
    },
  ];
}
