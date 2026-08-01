/* OfferBuddy — 站点适配器单元测试（飞书 / 智业(北森) / Moka）
   适配器只用 utils 的 walk/findAll/closestBy/contains 等遍历原语，
   因此这里用轻量假 DOM（children/parentElement/className/getAttribute/innerText）
   模拟三个站点的关键 DOM 特征，验证 detect 打分与 extract 输出结构。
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

/* ---------- 飞书 ---------- */

function feishuFixture() {
  const school1 = el('div', { attrs: { 'data-form-field-i18n-name': '学校名称', 'data-form-field-name': 'education.0.school' } },
    [el('span', { text: '*' }), input('请输入学校名称')]);
  const period = el('div', { attrs: { 'data-form-field-i18n-name': '起止时间', 'data-form-field-name': 'education.0.period' } },
    [input('开始时间'), input('结束时间')]);
  const school2 = el('div', { attrs: { 'data-form-field-i18n-name': '学校名称', 'data-form-field-name': 'education.1.school' } },
    [input()]);
  /* 嵌套容器：外层也带 data 属性，但控件属于内层，不应重复采集 */
  const wrapper = el('div', { attrs: { 'data-form-field-name': 'education.1' } }, [school2]);
  const section = el('div', { cls: 'form-section' },
    [el('h3', { text: '教育经历' }), school1, period, wrapper]);
  return el('div', {}, [section]);
}

test('飞书：按 data-form-field-* 特征 detect', () => {
  const adapter = adapters.detect({ doc: feishuFixture(), host: 'nio.jobs.feishu.cn' });
  assert.equal(adapter.id, 'feishu');
});

test('飞书：extract 区分 entry 与 part，模块名取板块标题', () => {
  const adapter = adapters.list.find(a => a.id === 'feishu');
  const items = adapter.extract({ doc: feishuFixture(), host: 'nio.jobs.feishu.cn' });
  /* 学校名称 x2 + 起止时间 x2（嵌套 wrapper 不重复） */
  assert.equal(items.length, 4);

  const schools = items.filter(it => it.field === '学校名称');
  assert.deepEqual(schools.map(it => it.entry), [1, 2]);
  assert.ok(schools.every(it => it.module === '教育经历'));
  assert.ok(schools.every(it => it.type === 'text' && it.part == null));

  const periods = items.filter(it => it.field === '起止时间');
  assert.deepEqual(periods.map(it => it.part), ['start', 'end']);
  assert.ok(periods.every(it => it.entry === 1));

  /* 必填星号识别 */
  assert.equal(schools[0].required, true);

  /* 统一输出结构齐全 */
  for (const it of items) {
    for (const k of ['site', 'module', 'entry', 'field', 'part', 'type', 'options', 'el']) {
      assert.ok(k in it, `输出缺少 ${k}`);
    }
    assert.equal(it.site, 'feishu');
  }
});

test('飞书：起止时间无 placeholder 时按容器内顺序分 start/end', () => {
  const box = el('div', { attrs: { 'data-form-field-i18n-name': '起止时间', 'data-form-field-name': 'work.0.period' } },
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
  const nameRow = el('div', { cls: 'form-item' },
    [el('span', { cls: 'form-item-label', text: '姓名' }), input()]);
  const eduRow = el('div', { cls: 'form-item' },
    [el('span', { cls: 'form-item-label', text: '学历' }), phoenix]);
  /* 包在 form-item 里的搜索框也不能当成简历字段 */
  const searchRow = el('div', { cls: 'form-item' },
    [input('搜索职位关键词')]);
  const moduleDiv = el('div', { cls: 'module' },
    [el('div', { cls: 'module-title', text: '基本信息' }), nameRow, eduRow, searchRow]);
  return { doc: el('div', {}, [topSearch, moduleDiv]), phoenix };
}

test('智业：按 form-item + phoenix-select 特征 detect', () => {
  const { doc } = zhiyeFixture();
  const adapter = adapters.detect({ doc, host: 'neusoft-campus.zhiye.com' });
  assert.equal(adapter.id, 'zhiye');
});

test('智业：extract 取 form-item 标题，搜索框一律排除', () => {
  const { doc, phoenix } = zhiyeFixture();
  const adapter = adapters.list.find(a => a.id === 'zhiye');
  const items = adapter.extract({ doc, host: 'neusoft-campus.zhiye.com' });

  assert.equal(items.length, 2);
  assert.ok(items.every(it => !/搜索/.test(it.field)));
  assert.ok(items.every(it => it.module === '基本信息'));

  const name = items.find(it => it.field === '姓名');
  assert.equal(name.type, 'text');

  const edu = items.find(it => it.field === '学历');
  assert.equal(edu.type, 'fakeselect');
  assert.equal(edu.el.__host, phoenix, 'phoenix-select 应作为伪下拉宿主');
});

/* ---------- Moka ---------- */

function mokaFixture() {
  const sdSelect = (placeholder, extraChildren = []) =>
    el('div', { cls: 'sd-select' }, [...extraChildren, input(placeholder, { readOnly: true })]);
  const row = (label, ctrl) => el('div', { cls: 'apply-field' },
    label ? [el('div', { cls: 'apply-field-label', text: label }), ctrl] : [ctrl]);

  const card1 = el('div', { cls: 'exp-card' }, [
    row('公司名称', input()),
    row('职位', input()),
  ]);
  const card2 = el('div', { cls: 'exp-card' }, [
    row('公司名称', input()),
    row('毕业时间', sdSelect('请选择')),
    /* 无标签的年月下拉：显示值 2026 绝不能被当成字段名 */
    row(null, sdSelect(null, [el('span', { cls: 'sd-select-value', text: '2026' })])),
  ]);
  const dateRow = row('入学时间', el('div', { cls: 'date-range' }, [sdSelect('年'), sdSelect('月')]));
  const block = el('div', { cls: 'apply-block' },
    [el('div', { cls: 'apply-block-title', text: '教育经历' }), card1, card2, dateRow]);
  return el('div', {}, [block]);
}

test('Moka：按 apply-block + sd-select 特征 detect', () => {
  const adapter = adapters.detect({ doc: mokaFixture(), host: 'app.mokahr.com' });
  assert.equal(adapter.id, 'moka');
});

test('Moka：extract 模块/经历卡片/伪下拉/年月 part 正确', () => {
  const adapter = adapters.list.find(a => a.id === 'moka');
  const items = adapter.extract({ doc: mokaFixture(), host: 'app.mokahr.com' });

  assert.ok(items.every(it => it.module === '教育经历'));

  const companies = items.filter(it => it.field === '公司名称');
  assert.deepEqual(companies.map(it => it.entry), [1, 2], '重复经历卡片应标 entry');

  const grad = items.find(it => it.field === '毕业时间');
  assert.equal(grad.type, 'fakeselect');
  assert.ok(grad.el.__host, 'sd-select 应作为伪下拉宿主');

  /* 年月下拉显示值不得成为字段名 */
  assert.ok(!items.some(it => /^\d{1,4}$/.test(it.field)), 'label 不得是纯数字（2026/4）');

  const enroll = items.filter(it => it.field === '入学时间');
  assert.deepEqual(enroll.map(it => it.part), ['year', 'month']);
});

/* ---------- descriptor 转换与选择策略 ---------- */

test('适配器输出经 descriptorFromItem 转成 background 约定的 descriptor', () => {
  const adapter = adapters.list.find(a => a.id === 'feishu');
  const items = adapter.extract({ doc: feishuFixture(), host: 'nio.jobs.feishu.cn' });
  const fields = items.map((it, i) => extractor.descriptorFromItem(it, i));

  const start = fields.find(f => f.label === '起止时间（开始）');
  assert.ok(start, 'part 应拼进 label');
  assert.equal(start.group, '教育经历');
  assert.equal(start.entry, 1);
  assert.equal(start.tag, 'input');
  assert.equal(typeof start.required, 'boolean');

  const school = fields.find(f => f.label === '学校名称' && f.entry === 1);
  assert.equal(school.required, true);
  assert.deepEqual(fields.map(f => f.index), items.map((_, i) => i));
});

test('选择策略：同分时域名只作 tie-breaker', () => {
  /* 1 个 form-item（智业 2 分） + 2 个 sd-select（Moka 2 分），特征同分 */
  const ambig = el('div', {}, [
    el('div', { cls: 'form-item' }),
    el('div', { cls: 'sd-select' }),
    el('div', { cls: 'sd-select' }),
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
