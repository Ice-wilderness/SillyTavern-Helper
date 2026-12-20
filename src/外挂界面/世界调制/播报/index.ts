import { findReceiptSource, parseReceipt } from '../parse';

$(() => {
  const raw = findReceiptSource(getChatMessages(getCurrentMessageId())[0]?.message ?? '');
  const { fields, valid } = parseReceipt(raw);
  const root = $('.wc-shell');
  root.find('.wc-mode').text(valid ? fields.状态 : '记录待核对');
  root.find('.wc-operation').text(fields.指令 || '调制回执');
  root.find('.wc-target').text(fields.目标 || '未识别目标');
  root.find('.wc-scope').text(fields.范围);
  root.find('.wc-result').text(fields.概览);
  if (!valid) {
    root.find('.wc-warning').prop('hidden', false);
    root.find('.wc-original').prop('hidden', false).find('pre').text(raw || '当前楼层缺少完整的世界调制记录。');
    console.warn('[世界调制] 回执格式待核对');
  } else console.info('[世界调制] 已显示操作回执');
});
