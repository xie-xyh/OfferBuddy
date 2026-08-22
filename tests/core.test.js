/* OfferBuddy — shared/core.js 单元测试
   运行：node --test tests/ */

const test = require('node:test');
const assert = require('node:assert/strict');
const OB = require('../shared/core.js');

/* ---------- validateValue ---------- */

test('validateValue: email 合法与非法', () => {
  assert.equal(OB.validateValue({ type: 'email' }, 'a@b.com'), 'a@b.com');
  assert.equal(OB.validateValue({ type: 'email' }, 'not-an-email'), null);
  assert.equal(OB.validateValue({ type: 'email' }, 'a@b'), null);
});

test('validateValue: 电话', () => {
  assert.equal(OB.validateValue({ type: 'tel' }, '13812345678'), '13812345678');
  assert.equal(OB.validateValue({ type: 'tel' }, '+86 138-1234-5678'), '+86 138-1234-5678');
  assert.equal(OB.validateValue({ type: 'tel' }, 'abc'), null);
  assert.equal(OB.validateValue({ type: 'tel' }, '12'), null);
});

test('validateValue: 数字从文本中提取', () => {
  assert.equal(OB.validateValue({ type: 'number' }, '28岁'), '28');
  assert.equal(OB.validateValue({ type: 'number' }, '约 3.5 年'), '3.5');
  assert.equal(OB.validateValue({ type: 'number' }, '很多'), null);
});

test('validateValue: URL', () => {
  assert.equal(OB.validateValue({ type: 'url' }, 'github.com/xie-xyh'), 'github.com/xie-xyh');
  assert.equal(OB.validateValue({ type: 'url' }, 'https://example.com/a'), 'https://example.com/a');
  assert.equal(OB.validateValue({ type: 'url' }, '没有空格 的网址'), null);
});

test('validateValue: 日期与月份归一', () => {
  assert.equal(OB.validateValue({ type: 'date' }, '1995年6月3日'), '1995-06-03');
  assert.equal(OB.validateValue({ type: 'date' }, '1995年6月'), '1995-06-01');
  assert.equal(OB.validateValue({ type: 'date' }, '1995/6/3'), '1995-06-03');
  assert.equal(OB.validateValue({ type: 'month' }, '1995年6月'), '1995-06');
  assert.equal(OB.validateValue({ type: 'date' }, '明年'), null);
});

test('validateValue: 普通文本透传，空值拒绝', () => {
  assert.equal(OB.validateValue({ type: 'text' }, '张三'), '张三');
  assert.equal(OB.validateValue({ type: 'textarea' }, '一段经历'), '一段经历');
  assert.equal(OB.validateValue({ type: 'text' }, '   '), null);
});

/* ---------- matchOption ---------- */

const opts = arr => arr.map(t => ({ text: t, value: t }));

test('matchOption: 精确匹配', () => {
  assert.equal(OB.matchOption(opts(['大专', '本科', '硕士']), '本科').text, '本科');
});

test('matchOption: 包含匹配', () => {
  assert.equal(OB.matchOption(opts(['应届毕业生', '1-3 年', '3-5 年']), '3-5').text, '3-5 年');
});

test('matchOption: 数字匹配（年龄/年份）', () => {
  assert.equal(OB.matchOption(opts(['25 岁', '28 岁', '30 岁']), '28').text, '28 岁');
  assert.equal(OB.matchOption(opts(['2018 年', '2019 年', '2020 年']), '2019').text, '2019 年');
});

test('matchOption: 无匹配返回 null', () => {
  assert.equal(OB.matchOption(opts(['A', 'B']), 'zzz'), null);
});

test('matchOption: 表格行可按任意单元格别名精确匹配', () => {
  const rows = [
    { text: '上海交通大学 上海 本科', aliases: ['上海交通大学', '上海', '本科'] },
    { text: '上海师范大学 上海 本科', aliases: ['上海师范大学', '上海', '本科'] },
  ];
  assert.equal(OB.matchOption(rows, '上海师范大学'), rows[1]);
});

test('matchOption: 表格行别名不应因共用城市抢先模糊命中', () => {
  const rows = [
    { text: '上海交通大学 上海', aliases: ['上海交通大学', '上海'] },
    { text: '上海师范大学 上海', aliases: ['上海师范大学', '上海'] },
  ];
  assert.equal(OB.matchOption(rows, '上海师范大学'), rows[1]);
});

/* ---------- assignEntryNumbers ---------- */

test('assignEntryNumbers: 多段经历编号，单段不标', () => {
  const fields = [
    { group: '教育经历', label: '学校名称' },
    { group: '教育经历', label: '专业' },
    { group: '教育经历', label: '学校名称' },
    { group: '教育经历', label: '专业' },
    { group: '项目经验', label: '项目名称' },
  ];
  OB.assignEntryNumbers(fields);
  assert.equal(fields[0].entry, 1);
  assert.equal(fields[1].entry, 1);
  assert.equal(fields[2].entry, 2);
  assert.equal(fields[3].entry, 2);
  assert.equal(fields[4].entry, undefined);
});

test('assignEntryNumbers: 无 group 不参与编号', () => {
  const fields = [
    { group: '', label: '姓名' },
    { group: '', label: '姓名' },
  ];
  OB.assignEntryNumbers(fields);
  assert.equal(fields[0].entry, undefined);
  assert.equal(fields[1].entry, undefined);
});

test('assignEntryNumbers: 带索引的 name 应识别为同字段多段经历', () => {
  const fields = [
    { group: '教育经历', label: '学校', name: 'education[0].school' },
    { group: '教育经历', label: '专业', name: 'education[0].major' },
    { group: '教育经历', label: '学校', name: 'education[1].school' },
    { group: '教育经历', label: '专业', name: 'education[1].major' },
  ];
  OB.assignEntryNumbers(fields);
  assert.equal(fields[0].entry, 1);
  assert.equal(fields[1].entry, 1);
  assert.equal(fields[2].entry, 2);
  assert.equal(fields[3].entry, 2);
});

/* ---------- chunkFieldsByGroup ---------- */

test('chunkFieldsByGroup: 同 group 连续成批，group 变化切段', () => {
  const fields = [
    { index: 0, group: '', label: '姓名' },
    { index: 1, group: '', label: '电话' },
    { index: 2, group: '教育经历', label: '学校名称' },
    { index: 3, group: '教育经历', label: '专业' },
    { index: 4, group: '项目经验', label: '项目名称' },
  ];
  const batches = OB.chunkFieldsByGroup(fields);
  assert.equal(batches.length, 3);
  assert.deepEqual(batches.map(b => b.map(f => f.index)), [[0, 1], [2, 3], [4]]);
});

test('chunkFieldsByGroup: group 相同但不连续应分开', () => {
  const fields = [
    { index: 0, group: '教育经历', label: '学校名称' },
    { index: 1, group: '项目经验', label: '项目名称' },
    { index: 2, group: '教育经历', label: '专业' },
  ];
  const batches = OB.chunkFieldsByGroup(fields);
  assert.deepEqual(batches.map(b => b.map(f => f.index)), [[0], [1], [2]]);
});

test('chunkFieldsByGroup: 超 maxSize 的批按顺序再切', () => {
  const fields = Array.from({ length: 7 }, (_, i) => ({ index: i, group: '工作经历', label: `字段${i}` }));
  const batches = OB.chunkFieldsByGroup(fields, 3);
  assert.deepEqual(batches.map(b => b.map(f => f.index)), [[0, 1, 2], [3, 4, 5], [6]]);
});

test('chunkFieldsByGroup: 保留字段引用与原始 index，空输入返回空数组', () => {
  const fields = [{ index: 9, group: '', label: '姓名' }];
  const batches = OB.chunkFieldsByGroup(fields);
  assert.equal(batches[0][0], fields[0]);
  assert.equal(batches[0][0].index, 9);
  assert.deepEqual(OB.chunkFieldsByGroup([]), []);
});

/* ---------- isResumeFabEnabled ---------- */

test('isResumeFabEnabled: 默认开启，仅显式 false 关闭', () => {
  assert.equal(OB.isResumeFabEnabled(undefined), true);
  assert.equal(OB.isResumeFabEnabled(null), true);
  assert.equal(OB.isResumeFabEnabled(true), true);
  assert.equal(OB.isResumeFabEnabled(false), false);
});

/* ---------- clampFabPos ---------- */

test('clampFabPos: 视口内保留原值并取整', () => {
  assert.deepEqual(OB.clampFabPos(100.4, 200.6, 800, 600), { x: 100, y: 201 });
});

test('clampFabPos: 越界钳回视口内（含负值与非法值）', () => {
  assert.deepEqual(OB.clampFabPos(-50, 9999, 800, 600), { x: 4, y: 556 });
  assert.deepEqual(OB.clampFabPos(9999, -50, 800, 600), { x: 756, y: 4 });
  assert.deepEqual(OB.clampFabPos(undefined, null, 800, 600), { x: 4, y: 4 });
});

/* ---------- updatePageScrollCache ---------- */

test('页面滚动缓存：按页面隔离、归一位置并保留最近页面', () => {
  let cache = OB.updatePageScrollCache({}, 'page-a', { resumePreview: 120.8, resumeEditor: -2 }, 2, 10);
  cache = OB.updatePageScrollCache(cache, 'page-b', { chat: 88 }, 2, 20);
  cache = OB.updatePageScrollCache(cache, 'page-c', { resumePreview: 9 }, 2, 30);
  assert.equal(cache['page-a'], undefined, '超过上限后应淘汰最旧页面');
  assert.deepEqual(cache['page-b'], { resumePreview: 0, resumeEditor: 0, chat: 88, updatedAt: 20 });
  assert.deepEqual(cache['page-c'], { resumePreview: 9, resumeEditor: 0, chat: 0, updatedAt: 30 });
});

/* ---------- buildFillUserMessage ---------- */

test('buildFillUserMessage: 补充资料出现在简历之后、字段 JSON 之前', () => {
  const msg = OB.buildFillUserMessage({
    title: '投递页', url: 'https://x.com', resumeMd: '# 简历',
    profileNotes: '自我介绍成稿…', extraInstructions: '薪资面议', fieldsJson: '{"0":"姓名"}',
  });
  const iResume = msg.indexOf('【我的简历 Markdown】');
  const iNotes = msg.indexOf('【补充资料】');
  const iExtra = msg.indexOf('【附加填写指令】');
  const iFields = msg.indexOf('【网页表单字段 JSON】');
  assert.ok(iResume > -1 && iNotes > iResume && iExtra > iNotes && iFields > iExtra);
  assert.match(msg, /自我介绍成稿…/);
  assert.match(msg, /薪资面议/);
});

test('buildFillUserMessage: 空的可选段落整体省略', () => {
  const msg = OB.buildFillUserMessage({ resumeMd: '# 简历', fieldsJson: '{}' });
  assert.ok(!msg.includes('【补充资料】'));
  assert.ok(!msg.includes('【附加填写指令】'));
  assert.match(msg, /请返回 JSON/);
  // 空白内容的 profileNotes 同样省略
  const msg2 = OB.buildFillUserMessage({ resumeMd: '# 简历', profileNotes: '   ', fieldsJson: '{}' });
  assert.ok(!msg2.includes('【补充资料】'));
});

/* ---------- buildChatUserMessage ---------- */

test('buildChatUserMessage: 含补充资料与对话记录，历史截最近 20 条', () => {
  const history = Array.from({ length: 24 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `消息${i}` }));
  const msg = OB.buildChatUserMessage({
    title: '投递页', url: 'https://x.com', resumeMd: '# 简历',
    profileNotes: '游戏经历成稿', extraInstructions: '', history,
  });
  assert.match(msg, /【补充资料】\n游戏经历成稿/);
  assert.ok(!msg.includes('【附加填写指令】'));
  assert.ok(!/：消息3\n/.test(msg), '历史应只保留最近 20 条（消息0-3 被丢弃）');
  assert.match(msg, /我：消息4\n/);
  assert.match(msg, /我：消息22/);
  assert.match(msg, /助手：消息23/);
  assert.match(msg, /请回复对话记录中的最后一条消息。/);
});

/* ---------- parseSseDataLine ---------- */

test('parseSseDataLine: 增量文本 / DONE / 非数据行', () => {
  assert.deepEqual(OB.parseSseDataLine('data: {"choices":[{"delta":{"content":"你好"}}]}'), { delta: '你好' });
  assert.deepEqual(OB.parseSseDataLine('data: [DONE]'), { done: true });
  assert.equal(OB.parseSseDataLine(': ping'), null);
  assert.equal(OB.parseSseDataLine(''), null);
});

test('parseSseDataLine: 无 content 的分片与坏 JSON 返回 null', () => {
  assert.equal(OB.parseSseDataLine('data: {"choices":[{"delta":{"role":"assistant"}}]}'), null);
  assert.equal(OB.parseSseDataLine('data: {bad json'), null);
});

/* ---------- isAddButtonText ---------- */

test('isAddButtonText: 识别各类添加按钮', () => {
  assert.ok(OB.isAddButtonText('＋ 添加'));
  assert.ok(OB.isAddButtonText('添加'));
  assert.ok(OB.isAddButtonText('添加教育经历'));
  assert.ok(OB.isAddButtonText('新增一条工作经历'));
  assert.ok(!OB.isAddButtonText('提交申请'));
  assert.ok(!OB.isAddButtonText(''));
  assert.ok(!OB.isAddButtonText('添加一段非常非常非常长的描述文字'));
});

test('isAddButtonText: 剥离图标字体私有区字符与符号前缀', () => {
  /* Moka 真实按钮文本形如 "\ue0f1添加"（图标字体私有区字符） */
  assert.ok(OB.isAddButtonText('\ue051添加'));
  assert.ok(OB.isAddButtonText('\ue051 新增一条工作经历'));
  assert.ok(OB.isAddButtonText(' ＋ 添加'));
  assert.ok(!OB.isAddButtonText('\ue051提交'));
  assert.equal(OB.cleanLeadingIcons('\ue051\ue052添加教育经历'), '添加教育经历');
  assert.equal(OB.cleanLeadingIcons('添加'), '添加');
});

/* ---------- parseJsonObject ---------- */

test('parseJsonObject: 直接 JSON / 夹杂文本 / 非法输入', () => {
  assert.deepEqual(OB.parseJsonObject('{"0":"张三"}'), { 0: '张三' });
  assert.deepEqual(OB.parseJsonObject('答案如下：{"0":"张三"} 以上'), { 0: '张三' });
  assert.equal(OB.parseJsonObject('[1,2,3]'), null);
  assert.equal(OB.parseJsonObject('hello'), null);
});

/* ---------- resolveModel ---------- */

test('resolveModel: 旧模型映射到新型号', () => {
  assert.equal(OB.resolveModel('deepseek-chat'), 'deepseek-v4-flash');
  assert.equal(OB.resolveModel('deepseek-reasoner'), 'deepseek-v4-pro');
  assert.equal(OB.resolveModel('kimi-k3'), 'kimi-k3');
});

/* ---------- buildApiStoragePatch ---------- */

test('buildApiStoragePatch: 生成当前厂商配置并保留其他厂商 Key', () => {
  assert.deepEqual(OB.buildApiStoragePatch({
    provider: 'deepseek',
    apiKeys: { openai: 'openai-key' },
    apiKey: '  deepseek-key  ',
    baseUrl: ' https://api.deepseek.com/// ',
    model: ' deepseek-v4-flash ',
  }), {
    provider: 'deepseek',
    apiKeys: {
      openai: 'openai-key',
      deepseek: 'deepseek-key',
    },
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
  });
});

test('buildApiStoragePatch: 配置不完整时返回 null', () => {
  const base = {
    provider: 'deepseek',
    apiKeys: {},
    apiKey: 'deepseek-key',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
  };
  assert.equal(OB.buildApiStoragePatch({ ...base, apiKey: '   ' }), null);
  assert.equal(OB.buildApiStoragePatch({ ...base, baseUrl: '' }), null);
  assert.equal(OB.buildApiStoragePatch({ ...base, model: '' }), null);
});

test('buildApiStoragePatch: 手动保存时允许暂不配置 Key', () => {
  assert.deepEqual(OB.buildApiStoragePatch({
    provider: 'deepseek',
    apiKeys: { openai: 'openai-key' },
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
    allowEmptyKey: true,
  }), {
    provider: 'deepseek',
    apiKeys: {
      openai: 'openai-key',
      deepseek: '',
    },
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
  });
});

/* ---------- reconcileExternalTextUpdate ---------- */

test('外部文档变更：本地未编辑时应立即同步', () => {
  assert.deepEqual(OB.reconcileExternalTextUpdate('旧简历', '旧简历', '新简历'), {
    value: '新简历', baseline: '新简历', applied: true, conflict: false,
  });
});

test('外部文档变更：本地有未保存编辑时不覆盖并标记冲突', () => {
  assert.deepEqual(OB.reconcileExternalTextUpdate('我正在改', '旧简历', '网页插件的新简历'), {
    value: '我正在改', baseline: '网页插件的新简历', applied: false, conflict: true,
  });
});

/* ---------- applyTabEdit ---------- */

test('Markdown 编辑：Tab 在光标处插入缩进并保持光标', () => {
  assert.deepEqual(OB.applyTabEdit('abc', 1, 1, false), {
    value: 'a\tbc', selectionStart: 2, selectionEnd: 2,
  });
});

test('Markdown 编辑：Tab / Shift+Tab 可缩进和反缩进多行', () => {
  const indented = OB.applyTabEdit('- A\n- B', 0, 7, false);
  assert.equal(indented.value, '\t- A\n\t- B');
  assert.equal(OB.applyTabEdit(indented.value, 0, indented.value.length, true).value, '- A\n- B');
});

test('Markdown 编辑：Shift+Tab 在行内也会移除行首缩进', () => {
  assert.deepEqual(OB.applyTabEdit('\titem', 5, 5, true), {
    value: 'item', selectionStart: 4, selectionEnd: 4,
  });
});
