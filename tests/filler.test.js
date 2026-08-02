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
