import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { decodeText, EMPTY_TEXT, findRuleSource, findReceiptSource, parseReceipt, parseRules, RULE_PATTERN, RECEIPT_PATTERN } from './parse.ts';

const rule = (n, title, desc) => `<编号>${n}</编号><规则>${title}</规则><详细内容>${desc}</详细内容>`;
const wrap = text => `<当前世界法则>${text}</当前世界法则>`;
const receipt = '<世界调制记录><目标>图书馆</目标><指令>添加规则</指令><范围>阅览室</范围><状态>调制完成</状态><概览>周五延长3小时</概览></世界调制记录>';

test('段中思考提及起始标签不会吞入正文或导致格式误报', () => {
  const actual = wrap(rule(1, '目标位置显定', '艾斯的视野中能够实时显示出走失蟾蜍莱福的具体空间位置与方位标识。'));
  const message = `<Interleaving><thinking>段中思考：输出统一格式的世界调制记录，并在文末正确附带<当前世界法则>。</thinking>\n正文继续。\n${receipt}\n${actual}\n</Interleaving><UpdateVariable><Analysis>变量说明</Analysis></UpdateVariable><StatusPlaceHolderImpl/>`;
  assert.equal(findRuleSource(message), actual);
  assert.equal(parseRules(findRuleSource(message)).issues.length, 0);
  assert.deepEqual(message.match(RULE_PATTERN), [actual]);
  assert.ok(message.replace(RULE_PATTERN, '美化位置').includes('正文继续。'));
  assert.equal(findReceiptSource(message), receipt);
});
test('思考中的完整样例与空状态不进入界面数据，正文重复区块仍报错', () => {
  const actual = wrap(rule(1,'实际法则','完整内容'));
  const message = `<thinking>${wrap(EMPTY_TEXT)}${receipt}</thinking><think>${actual}</think>` + actual;
  assert.equal(findRuleSource(message), actual);
  assert.equal(findReceiptSource(message + receipt), receipt);
  assert.ok(parseRules(findRuleSource(actual + actual)).issues.length);
});
test('回执标签被提及以及两种法则标签混用时不会跨区块截取', () => {
  const actual = '<世界规则栏>'+rule(1,'实际法则','内容')+'</世界规则栏>';
  assert.deepEqual(('<当前世界法则>的输出说明\n'+actual).match(RULE_PATTERN), [actual]);
  assert.deepEqual(('<世界调制记录>的输出说明\n'+receipt).match(RECEIPT_PATTERN), [receipt]);
  assert.equal(parseReceipt(findReceiptSource('<thinking>应输出<世界调制记录></thinking>'+receipt)).valid,true);
});

test('从所属消息提取法则，不混入正文、操作回执和其他外挂状态', () => {
  const source = wrap(rule(1, '日照', '延长3小时；冬至除外。'));
  assert.equal(findRuleSource(receipt + '叙事正文' + source + '<ShenhaoStatus>{}</ShenhaoStatus>'), source);
  assert.deepEqual(parseRules(source).rules, [{ number: 1, title: '日照', desc: '延长3小时；冬至除外。' }]);
});
test('兼容两种既有标签和原空状态', () => {
  assert.equal(parseRules('<世界规则栏>'+rule(1,'名称','全文')+'</世界规则栏>').issues.length, 0);
  assert.equal(parseRules(wrap(EMPTY_TEXT)).empty, true);
  assert.equal(parseRules(EMPTY_TEXT).empty, true);
  assert.equal(parseRules('').empty, false);
});
test('200条规则与超长条件原样保留', () => {
  const text = '对象：城北图书馆；条件：每周五；期限：本月末；例外：检修日。\n'.repeat(150);
  const parsed = parseRules(wrap(Array.from({ length: 200 }, (_, i) => rule(i + 1, `法则${i + 1}`, text)).join('\n')));
  assert.equal(parsed.rules.length, 200);
  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.rules[199].desc, text.trim());
});
test('缺字段、残缺标签、重号与空清单混入正文均标记异常', () => {
  const sources = [
    wrap(rule(1,'名称','')), wrap(rule(1,'','全文')), '<当前世界法则>'+rule(1,'名称','全文'),
    wrap(rule(1,'A','A')+rule(1,'B','B')), wrap(EMPTY_TEXT+rule(1,'A','A')),
    wrap(rule(1,'A','A')+'<编号>2</编号><规则>未写完</规则>'),
  ];
  for (const source of sources) assert.ok(parseRules(source).issues.length, source);
});
test('不自动重排坏编号，以免界面编号与模型原文不一致', () => {
  const parsed = parseRules(wrap(rule(1,'A','A')+rule(3,'B','B')));
  assert.deepEqual(parsed.rules.map(x => x.number), [1, 3]);
  assert.ok(parsed.issues.length);
});
test('字符只解码一次，脚本闭合符和替换表达式作为文本保留', () => {
  const text = '&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt; $1 $& ` ${value} &amp;lt;';
  assert.equal(parseRules(wrap(rule(1,'字符',text))).rules[0].desc, '</script><img src=x onerror=alert(1)> $1 $& ` ${value} &lt;');
  assert.equal(decodeText('&#x1F408; &#55296; &#0;'), '🐈 &#55296; &#0;');
});
test('调制回执依照世界书的原五项信息读取', () => {
  const parsed = parseReceipt(receipt);
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.fields, { 目标:'图书馆', 指令:'添加规则', 范围:'阅览室', 状态:'调制完成', 概览:'周五延长3小时' });
  assert.equal(parseReceipt(receipt.replace('<范围>阅览室</范围>','')).valid, false);
  assert.equal(parseReceipt(receipt+receipt).valid, false);
});
test('发布正则仅作用于显示，替换代码不携带模型捕获值或MVU', () => {
  for (const [name, pattern, sample] of [['世界法则状态栏美化',RULE_PATTERN,wrap(rule(1,'名称','全文'))],['世界调制操作美化',RECEIPT_PATTERN,receipt]]) {
    const exported = JSON.parse(fs.readFileSync(new URL(`../../../releases/世界调制/正则/regex-${name}.json`,import.meta.url),'utf8'));
    assert.equal(exported.findRegex,pattern.toString());
    assert.equal(exported.markdownOnly,true); assert.equal(exported.promptOnly,false);
    assert.deepEqual(exported.placement,[2]); assert.equal(exported.runOnEdit,true);
    assert.ok(sample.match(pattern));
    assert.doesNotMatch(exported.replaceString,/\$[1-9&]|getVariables|replaceVariables|stat_data|\bMvu\b|DOMContentLoaded|https?:\/\//);
    assert.match(exported.replaceString,/getChatMessages\(getCurrentMessageId\(\)\)/);
  }
});
