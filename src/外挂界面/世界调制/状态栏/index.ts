import { findRuleSource, parseRules } from '../parse';

// 保留已确认界面的布局和交互；所属楼层原文是唯一数据来源。
const AUTO_OPEN_LIMIT = 3;
const SEARCH_THRESHOLD = 5;
const START_COLLAPSED = false;

function init() {
  const root = $('.wr-shell');
  const raw = findRuleSource(getChatMessages(getCurrentMessageId())[0]?.message ?? '');
  if (!raw) throw Error('当前楼层没有完整的世界法则区块，请检查消息原文。');
  const parsed = parseRules(raw);
  const { rules, issues } = parsed;
  const damaged = issues.length > 0;
  const book = root.find<HTMLDetailsElement>('.wr-book')[0];
  const list = root.find('.wr-list').empty();
  const toolbar = root.find('.wr-toolbar');
  const search = root.find<HTMLInputElement>('input');
  const expand = root.find<HTMLButtonElement>('.wr-expand');
  const result = root.find('.wr-results');
  const records: { item: JQuery<HTMLDetailsElement>; searchable: string }[] = [];
  book.open = !START_COLLAPSED;
  root.find('.wr-count').text(rules.length || parsed.empty ? String(rules.length).padStart(2, '0') : '—');
  root.find('.wr-count-label').text(damaged ? '条可读' : '条生效');

  function emptyState(title: string, desc: string, ornament = false) {
    const box = $('<div class="wr-empty">');
    if (ornament) box.append(root.find('.wr-emblem').clone().removeAttr('class'));
    return box.append($('<p class="wr-empty-title">').text(title), $('<p class="wr-empty-text">').text(desc));
  }

  if (parsed.empty) {
    list.append(emptyState('世界纯净如初', '✨ 世界纯净如初，暂无法则加持 ✨', true));
    root.find('.wr-note').text('万物循其自然');
    result.text('暂无生效规则');
    console.info('[世界法则] 已显示空清单');
    return;
  }
  if (damaged) {
    list.append($('<div class="wr-notice">').text(`${issues.join('；')}。目录末尾保留原文。`));
    root.find('.wr-note').text('记录待核对');
    console.warn('[世界法则] 记录待核对', issues.join('；'));
  }
  rules.forEach((rule, index) => {
    const item = $('<details class="wr-entry">') as JQuery<HTMLDetailsElement>;
    item.prop('open', rules.length <= AUTO_OPEN_LIMIT && index === 0);
    const summary = $('<summary>').attr('title', rule.title);
    const main = $('<span class="wr-entry-main">').append(
      $('<span class="wr-title">').text(rule.title),
      $('<span class="wr-preview">').text(rule.desc.replace(/\s+/g, ' ')),
    );
    summary.append(
      $('<span class="wr-index">').text(String(rule.number).padStart(2, '0')),
      main,
      root.find('.wr-chevron').clone().attr('class', 'wr-entry-arrow'),
    );
    item.append(summary, $('<p class="wr-desc">').text(rule.desc));
    list.append(item);
    records.push({ item, searchable: `${rule.number} ${String(rule.number).padStart(2, '0')} ${rule.title} ${rule.desc}`.toLocaleLowerCase() });
  });
  const noMatch = emptyState('未寻得相关法则', '换个关键词，或清空搜索查看全部。').prop('hidden', true);
  list.append(noMatch);
  if (damaged) {
    list.append($('<details class="wr-original">').append(
      $('<summary>').text('查看本次原文 ＋'), $('<pre>').text(raw),
    ));
  }
  toolbar.prop('hidden', !rules.length);
  root.find('.wr-search').prop('hidden', rules.length <= SEARCH_THRESHOLD);
  root.find('.wr-directory').prop('hidden', rules.length > SEARCH_THRESHOLD);
  expand.prop('hidden', rules.length < 2);

  function syncExpand() {
    const visible = records.filter(record => !record.item.prop('hidden'));
    const allOpen = visible.length > 0 && visible.every(record => record.item.prop('open'));
    expand.text(allOpen ? '收起详情' : '展开详情')
      .attr('aria-label', allOpen ? '收起当前结果的全部详情' : '展开当前结果的全部详情')
      .prop('disabled', !visible.length);
  }
  function filter() {
    const query = String(search.val() ?? '').trim().toLocaleLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    let count = 0;
    records.forEach(record => {
      const hidden = !terms.every(term => record.searchable.includes(term));
      record.item.prop('hidden', hidden);
      if (!hidden) count++;
    });
    noMatch.prop('hidden', count > 0 || !query);
    result.text(query ? `找到 ${count} / ${rules.length} 条` : rules.length ? '点击条目 · 阅览详情' : '原文已保留');
    list.scrollTop(0);
    syncExpand();
  }
  search.on('input.worldRules', filter).on('keydown.worldRules', event => {
    if (event.key === 'Escape') { search.val(''); filter(); }
  });
  expand.on('click.worldRules', () => {
    const visible = records.filter(record => !record.item.prop('hidden'));
    const shouldOpen = !visible.every(record => record.item.prop('open'));
    visible.forEach(record => record.item.prop('open', shouldOpen));
    syncExpand();
  });
  root.find('.wr-entry').on('toggle.worldRules', syncExpand);
  $(window).on('pagehide.worldRules', () => root.find('*').addBack().off('.worldRules'));
  filter();
  console.info(`[世界法则] 已显示 ${rules.length} 条规则`);
}

$(() => {
  try { init(); }
  catch (error) {
    $('.wr-list').empty().append($('<p class="wr-notice">').text('法则记录读取失败，请检查本楼层原文与酒馆助手。'));
    $('.wr-note').text('记录待核对');
    throw error;
  }
});
