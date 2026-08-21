const test = require('node:test');
const assert = require('node:assert/strict');

globalThis.OB = require('../shared/core.js');

function makeOption(text) {
  const attrs = {};
  return {
    text,
    className: '',
    scrollIntoView() {},
    click() { attrs['aria-selected'] = 'true'; },
    getAttribute(name) { return attrs[name] || null; },
  };
}

const degree = makeOption('本科');
const master = makeOption('硕士');
const panel = {};
const host = {
  innerText: '',
  querySelector() { return degree.getAttribute('aria-selected') === 'true' ? { innerText: '本科' } : null; },
};

globalThis.OBC = {
  utils: { sleep: async () => {}, setNativeValue() {} },
  extractor: {
    async openDropdown() { return panel; },
    readDropdownOptions() { return [degree, master].map(o => ({ el: o, text: o.text })); },
    async ensureDropdownClosed() {},
  },
};

require('../content/filler.js');
const filler = globalThis.OBC.filler;

test('自定义下拉点击匹配项后读取 DOM 选中态校验', async () => {
  const el = { __host: host, value: '', tagName: 'INPUT' };
  const result = await filler.fillAndVerify(el, { type: 'fakeselect' }, '本科');
  assert.equal(result.ok, true);
  assert.equal(result.actual, '本科');
  assert.deepEqual(result.options, ['本科', '硕士']);
});

test('自定义下拉没有匹配项时返回真实选项供下一轮重规划', async () => {
  const el = { __host: host, value: '', tagName: 'INPUT' };
  const result = await filler.fillAndVerify(el, { type: 'fakeselect' }, '博士');
  assert.equal(result.ok, false);
  assert.match(result.reason, /没有匹配/);
  assert.deepEqual(result.options, ['本科', '硕士']);
});

test('表格弹窗初始无结果时，会先搜索再点击匹配行并确认', async () => {
  let searched = '';
  let rowClicked = false;
  let confirmed = false;
  const row = {
    className: '',
    scrollIntoView() {},
    click() { rowClicked = true; },
    getAttribute(name) { return name === 'aria-selected' && rowClicked ? 'true' : null; },
  };
  const search = { disabled: false, focus() {} };
  const confirm = { innerText: '确定', disabled: false, click() { confirmed = true; }, getAttribute() { return null; } };
  const pickerPanel = {
    isConnected: true,
    querySelector() { return search; },
    querySelectorAll() { return [confirm]; },
  };
  const pickerHost = { innerText: '', querySelector() { return rowClicked ? { innerText: '上海师范大学' } : null; } };
  const oldOpen = globalThis.OBC.extractor.openDropdown;
  const oldRead = globalThis.OBC.extractor.readDropdownOptions;
  const oldSet = globalThis.OBC.utils.setNativeValue;
  const oldVisible = globalThis.OBC.utils.isVisible;
  globalThis.OBC.extractor.openDropdown = async () => pickerPanel;
  globalThis.OBC.extractor.readDropdownOptions = () => searched
    ? [{ el: row, text: '上海师范大学 上海', aliases: ['上海师范大学', '上海'] }]
    : [];
  globalThis.OBC.utils.setNativeValue = (_el, value) => { searched = value; };
  globalThis.OBC.utils.isVisible = () => true;

  try {
    const el = { __host: pickerHost, value: '', tagName: 'INPUT' };
    const result = await filler.fillAndVerify(el, { type: 'fakeselect' }, '上海师范大学');
    assert.equal(searched, '上海师范大学');
    assert.equal(rowClicked, true);
    assert.equal(confirmed, true);
    assert.equal(result.ok, true);
  } finally {
    globalThis.OBC.extractor.openDropdown = oldOpen;
    globalThis.OBC.extractor.readDropdownOptions = oldRead;
    globalThis.OBC.utils.setNativeValue = oldSet;
    globalThis.OBC.utils.isVisible = oldVisible;
  }
});
