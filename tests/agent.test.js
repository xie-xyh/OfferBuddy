const test = require('node:test');
const assert = require('node:assert/strict');

const agent = require('../shared/agent.js');

test('简历指纹稳定且内容变化会失效', () => {
  assert.match(agent.fingerprint('same resume'), /^[0-9a-f]{8}$/);
  assert.equal(agent.fingerprint('same resume'), agent.fingerprint('same resume'));
  assert.notEqual(agent.fingerprint('same resume'), agent.fingerprint('changed resume'));
});

test('页面观察只发送 Agent 所需字段，不携带 DOM 和内部对象', () => {
  const observations = agent.compactObservations([{
    index: 3, label: '学校', group: '教育经历', entry: 1, part: '', type: 'text',
    required: true, current: '', empty: true, options: ['A', 'B'], el: {}, internal: 'secret',
  }]);
  assert.deepEqual(observations, [{
    index: 3, label: '学校', group: '教育经历', entry: 1, part: '', type: 'text',
    required: true, current: '', empty: true, options: ['A', 'B'],
  }]);
});

test('Agent 计划过滤越界和重复动作，并归一化置信度', () => {
  const actions = agent.normalizePlan({ actions: [
    { index: 2, value: 2024, confidence: 2, reason: '简历事实' },
    { index: 2, value: '重复' },
    { index: 99, value: '越界' },
    { index: 4, value: '上海', confidence: -1 },
    { index: 5, value: '' },
  ] }, new Set([2, 4, 5]));
  assert.deepEqual(actions, [
    { index: 2, value: '2024', confidence: 1, reason: '简历事实' },
    { index: 4, value: '上海', confidence: 0, reason: '' },
  ]);
});

test('成功字段会从下一轮观察中移除', () => {
  const observations = [{ stableKey: 'a' }, { stableKey: 'b' }];
  assert.deepEqual(agent.remainingObservations(observations, new Set(['a'])), [{ stableKey: 'b' }]);
});

test('下拉占位文案应视为空值', () => {
  for (const value of ['', '请选择', '请选择一项', 'Select', 'please select']) {
    assert.equal(agent.isEmptyValue(value), true, value);
  }
  assert.equal(agent.isEmptyValue('本科'), false);
});

test('Markdown 简历在本地拆成板块并逐字保留内容', () => {
  const markdown = [
    '# 张三',
    '电话：13800000000',
    '## 教育经历',
    '**上海大学**',
    '- 专业：计算机科学',
    '## 项目经历',
    '**OfferBuddy**',
    '- 负责浏览器自动填写。',
  ].join('\n');
  const profile = agent.buildLocalResumeProfile(markdown, '期望城市：上海');
  assert.equal(profile.format, 'markdown-sections-v1');
  assert.equal(profile.sections.length, 3);
  assert.equal(profile.sections[1].title, '教育经历');
  assert.match(profile.sections[1].content, /\*\*上海大学\*\*/);
  assert.equal(profile.notes, '期望城市：上海');
  assert.equal(profile.sourceLength, markdown.length);
});

test('无 Markdown 标题的简历也能生成完整本地资料', () => {
  const markdown = '姓名：张三\n学校：上海大学\n项目：OfferBuddy';
  const profile = agent.buildLocalResumeProfile(markdown, '');
  assert.deepEqual(profile.sections, [{ title: '简历', content: markdown }]);
});
