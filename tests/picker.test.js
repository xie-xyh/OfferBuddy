const test = require('node:test');
const assert = require('node:assert/strict');

globalThis.OB = require('../shared/core.js');
globalThis.document = { body: {}, querySelectorAll() { return []; } };
globalThis.OBC = {
  utils: {
    isVisible: el => el.visible !== false,
    textOf: el => String(el.innerText || '').replace(/\s+/g, ' ').trim(),
    sleep: async () => {},
  },
};

require('../content/extractor.js');
const extractor = globalThis.OBC.extractor;

function node({ tag = 'DIV', role = '', text = '', cells = [], disabled = false } = {}) {
  const attrs = { role };
  const el = {
    tagName: tag,
    innerText: text,
    className: '',
    visible: true,
    children: [],
    parentElement: null,
    getAttribute(name) { return attrs[name] || null; },
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentElement; }
      return false;
    },
    querySelector(selector) {
      if (selector.includes('th') && tag === 'TR' && cells.some(c => c.tagName === 'TH')) return cells.find(c => c.tagName === 'TH');
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes('[role="gridcell"]') || selector.includes('td')) return cells;
      return [];
    },
  };
  if (disabled) attrs['aria-disabled'] = 'true';
  for (const cell of cells) cell.parentElement = el;
  return el;
}

test('表格弹窗把数据行识别为可点击选项，并保留单元格别名', () => {
  const head = node({ tag: 'TR', cells: [node({ tag: 'TH', text: '学校' }), node({ tag: 'TH', text: '城市' })] });
  head.innerText = '学校 城市';
  const row = node({ tag: 'TR', cells: [node({ tag: 'TD', text: '上海师范大学' }), node({ tag: 'TD', text: '上海' })] });
  row.innerText = '上海师范大学 上海';
  const panel = { querySelectorAll() { return [head, row]; } };

  const options = extractor.readDropdownOptions(panel);
  assert.equal(options.length, 1);
  assert.equal(options[0].el, row);
  assert.deepEqual(options[0].aliases, ['上海师范大学', '上海']);
});

test('弹窗选项跳过表头、禁用行和确定取消按钮', () => {
  const head = node({ tag: 'TR', cells: [node({ tag: 'TH', text: '名称' })] });
  head.innerText = '名称';
  const disabled = node({ tag: 'DIV', role: 'row', text: '不可选', disabled: true });
  const ok = node({ tag: 'BUTTON', role: 'menuitem', text: '确定' });
  const cancel = node({ tag: 'BUTTON', role: 'menuitem', text: '取消' });
  const result = node({ tag: 'DIV', role: 'row', text: '电子信息工程' });
  const panel = { querySelectorAll() { return [head, disabled, ok, cancel, result]; } };

  assert.deepEqual(extractor.readDropdownOptions(panel).map(o => o.text), ['电子信息工程']);
});
