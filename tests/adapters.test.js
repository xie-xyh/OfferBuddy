/* OfferBuddy — 站点适配器单元测试（飞书 / 智业(北森) / Moka）
   适配器只用 utils 的 walk/findAll/closestBy/contains 等遍历原语，
   因此这里用轻量假 DOM（children/parentElement/className/getAttribute/innerText）
   模拟三个站点的关键 DOM 特征——类名一律采用真实的 CSS Modules / styled-components
   哈希风格（apply-block-KRDTLLb5hU、sd-Select-container-D6nZH、sc-hTJLTD），
   验证 detect 打分、extract 输出结构与 entry/part/module/customradio 处理。
   运行：node --test */

const test = require('node:test');
const assert = require('node:assert/strict');

/* 浏览器环境 stub：isVisible 依赖这两个 API */
globalThis.OB = require('../shared/core.js');
globalThis.getComputedStyle = () => ({ display: '', visibility: '' });

require('../content/utils.js');
require('../content/extractor.js');
require('../content/adapters.js');
const { utils: U, extractor, adapters } = globalThis.OBC;
const { assignEntryNumbers } = globalThis.OB;

/* ---------- 轻量假 DOM ---------- */

function el(tag, opts = {}, children = []) {
  const node = {
    tagName: tag.toUpperCase(),
    className: opts.cls || '',
    attrs: opts.attrs || {},
    type: opts.type,
    readOnly: !!opts.readOnly,
    disabled: !!opts.disabled,
    required: !!opts.required,
    isContentEditable: !!opts.ce,
    ownText: opts.text || '',
    children: [],
    parentElement: null,
    getAttribute(n) {
      return Object.prototype.hasOwnProperty.call(this.attrs, n) ? this.attrs[n] : null;
    },
    getBoundingClientRect() { return { width: 100, height: 20 }; },
    get innerText() {
      return [this.ownText, ...this.children.map(c => c.innerText)].filter(Boolean).join(' ');
    },
  };
  node.children = children;
  children.forEach(c => { c.parentElement = node; });
  return node;
}

const input = (placeholder, extra = {}) =>
  el('input', { type: 'text', attrs: placeholder ? { placeholder } : {}, ...extra });

/* ---------- 遍历原语 ---------- */

test('utils 遍历原语：findAll / elMatches / closestBy / contains', () => {
  const inner = el('input', { cls: 'ctl', type: 'text' });
  const row = el('div', { cls: 'form-item' }, [inner]);
  const doc = el('div', {}, [row]);
  assert.equal(U.findAll(doc, n => n.tagName === 'INPUT').length, 1);
  assert.ok(U.elMatches(row, 'div.form-item'));
  assert.ok(U.elMatches(inner, 'input.ctl'));
  assert.ok(!U.elMatches(inner, 'textarea'));
  assert.equal(U.closestBy(inner, n => U.hasClsToken(n, /^form-item$/)), row);
  assert.ok(U.contains(doc, inner));
  assert.ok(!U.contains(inner, doc));
});

test('hasClsPrefix：前缀 + 大小写不敏感命中 CSS Modules 哈希类名', () => {
  const block = el('div', { cls: 'apply-block-KRDTLLb5hU' });
  const sel = el('div', { cls: 'sd-Select-container-D6nZH' });
  const title = el('div', { cls: 'apply-block-title-x1' });
  assert.ok(U.hasClsPrefix(block, 'apply-block'));
  assert.ok(U.hasClsPrefix(sel, 'sd-select'));
  assert.ok(U.hasClsPrefix(title, 'apply-block'));
  assert.ok(U.hasClsPrefix(title, 'apply-block-title'));
  assert.ok(!U.hasClsPrefix(block, 'apply-field'));
  assert.ok(!U.hasClsPrefix(sel, 'phoenix-select'));
});

/* ---------- 飞书 ---------- */

function feishuFixture() {
  /* 真实 name 只是 school/degree/start_end_time，没有数字下标 */
  const school1 = el('div', { attrs: { 'data-form-field-i18n-name': '学校名称', 'data-form-field-name': 'school' } },
    [el('span', { text: '*' }), input('请输入学校名称')]);
  const period = el('div', { attrs: { 'data-form-field-i18n-name': '起止时间', 'data-form-field-name': 'start_end_time' } },
    [input('开始时间'), input('结束时间')]);
  const degree = el('div', { attrs: { 'data-form-field-i18n-name': '学历', 'data-form-field-name': 'degree' } },
    [input()]);
  const school2 = el('div', { attrs: { 'data-form-field-i18n-name': '学校名称', 'data-form-field-name': 'school' } },
    [input()]);
  /* 嵌套容器：外层也带 data 属性，但控件属于内层，不应重复采集 */
  const wrapper = el('div', { attrs: { 'data-form-field-name': 'education' } }, [school2]);
  const section = el('div', { cls: 'form-section' },
    [el('h3', { text: '教育经历' }), school1, period, degree, wrapper]);
  return el('div', {}, [section]);
}

test('飞书：按 data-form-field-* 特征 detect', () => {
  const adapter = adapters.detect({ doc: feishuFixture(), host: 'nio.jobs.feishu.cn' });
  assert.equal(adapter.id, 'feishu');
});

test('飞书：extract 不依赖 name 下标，entry 交 assignEntryNumbers 编号', () => {
  const adapter = adapters.list.find(a => a.id === 'feishu');
  const items = adapter.extract({ doc: feishuFixture(), host: 'nio.jobs.feishu.cn' });
  /* 学校名称 x2 + 起止时间 x2 + 学历 x1（嵌套 wrapper 不重复） */
  assert.equal(items.length, 5);
  assert.ok(items.every(it => it.entry == null), '适配器不再从 name 下标推 entry');

  /* 转成 descriptor 后由 assignEntryNumbers 按 module+label 编号 */
  const fields = assignEntryNumbers(items.map((it, i) => extractor.descriptorFromItem(it, i)));
  const schools = fields.filter(f => f.label === '学校名称');
  assert.deepEqual(schools.map(f => f.entry), [1, 2], '重复字段自然得到 1/2');
  assert.ok(schools.every(f => f.group === '教育经历'));

  const periods = fields.filter(f => f.label.startsWith('起止时间'));
  assert.deepEqual(periods.map(f => f.label), ['起止时间（开始）', '起止时间（结束）']);

  /* 必填星号识别 */
  assert.equal(schools[0].required, true);
  /* 学历只出现一次：entry=1 但属重复组（assignEntryNumbers 对重复组内字段统一编号） */
  assert.equal(fields.find(f => f.label === '学历').entry, 1);

  /* 统一输出结构齐全 */
  for (const it of items) {
    for (const k of ['site', 'module', 'entry', 'field', 'part', 'type', 'options', 'el']) {
      assert.ok(k in it, `输出缺少 ${k}`);
    }
    assert.equal(it.site, 'feishu');
  }
});

test('飞书：起止时间无 placeholder 时按容器内顺序分 start/end', () => {
  const box = el('div', { attrs: { 'data-form-field-i18n-name': '起止时间', 'data-form-field-name': 'start_end_time' } },
    [input(), input()]);
  const doc = el('div', {}, [box]);
  const adapter = adapters.list.find(a => a.id === 'feishu');
  const items = adapter.extract({ doc, host: 'jobs.feishu.cn' });
  assert.deepEqual(items.map(it => it.part), ['start', 'end']);
});

/* ---------- 智业 / 北森 ---------- */

function zhiyeFixture() {
  const phoenix = el('phoenix-select', {}, [input(null, { readOnly: true })]);
  const topSearch = el('div', { cls: 'search-box' },
    [input('搜索职位关键词')]);
  /* styled-components 哈希类名的板块标题：类名不含 title/header/section */
  const title = el('div', { cls: 'sc-hTJLTD kKqGgF' }, [el('span', { text: '基本信息' })]);
  const nameRow = el('div', { cls: 'form-item' },
    [el('span', { cls: 'form-item-label', text: '姓名' }), input()]);
  const eduRow = el('div', { cls: 'form-item' },
    [el('span', { cls: 'form-item-label', text: '学历' }), phoenix]);
  /* 自定义单选组：性别（radio 前缀类名 + 可点击选项，非原生 input[type=radio]） */
  const genderRow = el('div', { cls: 'form-item' }, [
    el('span', { cls: 'form-item-label', text: '性别' }),
    el('div', { cls: 'radio-group-G8hP2' }, [
      el('div', { cls: 'radio-item-R1' }, [el('span', { text: '男' })]),
      el('div', { cls: 'radio-item-R2' }, [el('span', { text: '女' })]),
    ]),
  ]);
  /* 包在 form-item 里的搜索框也不能当成简历字段 */
  const searchRow = el('div', { cls: 'form-item' },
    [input('搜索职位关键词')]);
  const moduleDiv = el('div', { cls: 'sc-moduleWrap-M3' },
    [title, nameRow, eduRow, genderRow, searchRow]);
  return { doc: el('div', {}, [topSearch, moduleDiv]), phoenix };
}

test('智业：按 form-item + phoenix-select 特征 detect', () => {
  const { doc } = zhiyeFixture();
  const adapter = adapters.detect({ doc, host: 'neusoft-campus.zhiye.com' });
  assert.equal(adapter.id, 'zhiye');
});

test('智业：extract 取 form-item 标题，搜索框一律排除，模块名结构优先', () => {
  const { doc, phoenix } = zhiyeFixture();
  const adapter = adapters.list.find(a => a.id === 'zhiye');
  const items = adapter.extract({ doc, host: 'neusoft-campus.zhiye.com' });

  /* 姓名 + 学历 + 性别（搜索行被排除） */
  assert.equal(items.length, 3);
  assert.ok(items.every(it => !/搜索/.test(it.field)));
  assert.ok(items.every(it => it.module === '基本信息'), 'styled-components 哈希类名标题应按结构识别');

  const name = items.find(it => it.field === '姓名');
  assert.equal(name.type, 'text');

  const edu = items.find(it => it.field === '学历');
  assert.equal(edu.type, 'fakeselect');
  assert.equal(edu.el.__host, phoenix, 'phoenix-select 应作为伪下拉宿主');
});

test('智业：自定义单选组识别为 customradio（组标题 + 选项文本）', () => {
  const { doc } = zhiyeFixture();
  const adapter = adapters.list.find(a => a.id === 'zhiye');
  const items = adapter.extract({ doc, host: 'neusoft-campus.zhiye.com' });

  const gender = items.find(it => it.field === '性别');
  assert.ok(gender, '性别单选组应进入字段列表');
  assert.equal(gender.type, 'customradio');
  assert.deepEqual(gender.options, ['男', '女']);
  assert.ok(Array.isArray(gender.el.__radioOptions), '选项元素应挂在触发元素上供 filler 点击');

  /* 转 descriptor：tag=div、options 保留 */
  const d = extractor.descriptorFromItem(gender, 0);
  assert.equal(d.tag, 'div');
  assert.equal(d.type, 'customradio');
  assert.deepEqual(d.options, ['男', '女']);
  assert.equal(d.label, '性别');
});

/* ---------- Moka ---------- */

function mokaFixture() {
  /* 真实类名：sd-Select-container-<hash>、apply-field-<hash>、apply-fields-<hash> multi-<hash> */
  const sdSelect = (placeholder, extraChildren = []) =>
    el('div', { cls: 'sd-Select-container-D6nZH' }, [...extraChildren, input(placeholder, { readOnly: true })]);
  const row = (label, ctrl, hash) => el('div', { cls: `apply-field-${hash}` },
    label ? [el('div', { cls: 'apply-field-label-L2x', text: label }), ctrl] : [ctrl]);

  const card1 = el('div', { cls: 'apply-fields-F9q multi-M1' }, [
    row('公司名称', input(), 'a1'),
    row('职位', input(), 'a2'),
  ]);
  const card2 = el('div', { cls: 'apply-fields-F9q multi-M1' }, [
    row('公司名称', input(), 'a3'),
    row('毕业时间', sdSelect('请选择'), 'a4'),
    /* 无标签的年月下拉：显示值 2026 绝不能被当成字段名 */
    row(null, sdSelect(null, [el('span', { cls: 'sd-Select-value-V7', text: '2026' })]), 'a5'),
  ]);
  const dateRow = row('入学时间', el('div', { cls: 'date-range-D2' }, [sdSelect('年'), sdSelect('月')]), 'a6');
  const block = el('div', { cls: 'apply-block-KRDTLLb5hU' },
    [el('div', { cls: 'apply-block-title-T3', text: '教育经历' }), card1, card2, dateRow]);
  return el('div', {}, [block]);
}

test('Moka：CSS Modules 哈希类名也能 detect', () => {
  const adapter = adapters.detect({ doc: mokaFixture(), host: 'app.mokahr.com' });
  assert.equal(adapter.id, 'moka');
});

test('Moka：模块/伪下拉/年月 part 正确，entry 交 assignEntryNumbers', () => {
  const adapter = adapters.list.find(a => a.id === 'moka');
  const items = adapter.extract({ doc: mokaFixture(), host: 'app.mokahr.com' });

  assert.ok(items.every(it => it.module === '教育经历'));
  assert.ok(items.every(it => it.entry == null));

  const grad = items.find(it => it.field === '毕业时间');
  assert.equal(grad.type, 'fakeselect');
  assert.ok(grad.el.__host, 'sd-Select-container 应作为伪下拉宿主');

  /* 年月下拉显示值不得成为字段名 */
  assert.ok(!items.some(it => /^\d{1,4}$/.test(it.field)), 'label 不得是纯数字（2026/4）');

  const enroll = items.filter(it => it.field === '入学时间');
  assert.deepEqual(enroll.map(it => it.part), ['year', 'month']);

  /* apply-fields multi 条目容器不依赖类名：重复标签由 assignEntryNumbers 编号 */
  const fields = assignEntryNumbers(items.map((it, i) => extractor.descriptorFromItem(it, i)));
  const companies = fields.filter(f => f.label === '公司名称');
  assert.deepEqual(companies.map(f => f.entry), [1, 2], '重复经历应编号 1/2');
});

/* ---------- descriptor 转换与选择策略 ---------- */

test('适配器输出经 descriptorFromItem 转成 background 约定的 descriptor', () => {
  const adapter = adapters.list.find(a => a.id === 'feishu');
  const items = adapter.extract({ doc: feishuFixture(), host: 'nio.jobs.feishu.cn' });
  const fields = items.map((it, i) => extractor.descriptorFromItem(it, i));

  const start = fields.find(f => f.label === '起止时间（开始）');
  assert.ok(start, 'part 应拼进 label');
  assert.equal(start.group, '教育经历');
  assert.equal(start.tag, 'input');
  assert.equal(typeof start.required, 'boolean');

  const school = fields.find(f => f.label === '学校名称');
  assert.equal(school.required, true);
  assert.deepEqual(fields.map(f => f.index), items.map((_, i) => i));
});

test('选择策略：同分时域名只作 tie-breaker', () => {
  /* 1 个 form-item（智业 2 分） + 2 个 sd-select 哈希类名（Moka 2 分），特征同分 */
  const ambig = el('div', {}, [
    el('div', { cls: 'form-item' }),
    el('div', { cls: 'sd-Select-container-A1' }),
    el('div', { cls: 'sd-Select-container-B2' }),
  ]);
  assert.equal(adapters.detect({ doc: ambig, host: 'example.com' }).id, 'zhiye', '同分无域名信息时按适配器顺序');
  assert.equal(adapters.detect({ doc: ambig, host: 'app.mokahr.com' }).id, 'moka', '同分时域名破平分');
});

test('未知站点 detect 返回 null（走通用识别 fallback）', () => {
  const doc = el('div', {}, [
    el('form', {}, [input('姓名'), input('邮箱'), el('textarea', {})]),
  ]);
  assert.equal(adapters.detect({ doc, host: 'some-ats.example.com' }), null);
});
