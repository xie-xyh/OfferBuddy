/* OfferBuddy — content/filler.js：通用回填策略（挂 globalThis.OBC.filler）
   按 descriptor 的 type 分发：input/textarea/select/radio/checkbox/richtext/fakeselect。
   伪下拉的打开/关闭等底层动作复用 extractor。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const U = OBC.utils;
  const E = OBC.extractor;
  const OB = globalThis.OB || {};
  const norm = OB.norm || (s => (s || '').trim().toLowerCase());
  const matchOption = OB.matchOption || (() => null);
  const log = globalThis.OBLog
    ? globalThis.OBLog.createLogger('filler')
    : { debug() {}, info() {}, warn() {}, error() {} };

  function fillSelect(el, value) {
    const opts = [...el.options]
      .filter(o => !o.disabled && norm(o.text) && !/^(请选择|请选择一项|select)/.test(norm(o.text)))
      .map(o => ({ el: o, text: o.text, value: o.value }));
    const match = matchOption(opts, value);
    if (!match) return false;
    U.setNativeValue(el, match.el.value);
    return el.value === match.el.value;
  }

  function fillCheckable(el, value) {
    const truthy = /^(true|1|yes|y|是|对|选中|勾选)$/i.test(String(value).trim());
    if (el.type === 'radio') {
      if (truthy && !el.checked) el.click();
      return truthy;
    }
    if (truthy !== el.checked) el.click();
    return true;
  }

  /* contenteditable 富文本：execCommand 触发编辑器自己的输入监听 */
  function fillRichText(el, value) {
    el.focus();
    const sel = window.getSelection();
    sel.selectAllChildren(el);
    let ok = false;
    try { ok = document.execCommand('insertText', false, value); } catch { /* 降级 */ }
    if (!ok) el.innerText = value;
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
    return (el.innerText || '').trim().length > 0;
  }

  async function fillFakeSelect(el, value) {
    const host = el.__host || el;
    const panel = await E.openDropdown(host);
    if (!panel) return false;
    const opts = E.readDropdownOptions(panel);
    const match = matchOption(opts, value);
    if (!match) {
      await E.ensureDropdownClosed(host, panel);
      return false;
    }
    match.el.click();
    await U.sleep(150);
    await E.ensureDropdownClosed(host, panel); // 兜底收回面板：多选/点选项不自动关面板的组件库
    return true;
  }

  /* 自定义单选组（非下拉）：整组选项已在适配器侧静态读取，按文本点击匹配项 */
  async function fillCustomRadio(el, value) {
    const opts = el.__radioOptions || [];
    const match = matchOption(opts, value);
    if (!match) return false;
    match.el.scrollIntoView({ block: 'center' });
    match.el.click();
    await U.sleep(120);
    return true;
  }

  async function fillOne(el, field, value) {
    const ok = await fillOneImpl(el, field, value);
    /* radio/checkbox 返回 false 是「不应选中」的正常语义，不算失败 */
    if (!ok && field.type !== 'radio' && field.type !== 'checkbox') {
      log.warn('填充失败', { label: field.label || field.name || field.placeholder || '', type: field.type });
    }
    return ok;
  }

  async function fillOneImpl(el, field, value) {
    if (field.type === 'radio' || field.type === 'checkbox') return fillCheckable(el, value);
    if (field.type === 'richtext') return fillRichText(el, value);
    if (field.type === 'fakeselect') return fillFakeSelect(el, value);
    if (field.type === 'customradio') return fillCustomRadio(el, value);
    if (el.tagName === 'SELECT') return fillSelect(el, value);
    U.setNativeValue(el, value);
    return !!el.value;
  }

  /* 已有内容的字段默认跳过（勾选“覆盖已有内容”时除外） */
  function hasExistingValue(el, field) {
    if (field.type === 'radio' || field.type === 'checkbox' || field.type === 'fakeselect' || field.type === 'customradio') return false;
    if (field.type === 'richtext') return (el.innerText || '').trim().length > 0;
    return !!(el.value && String(el.value).trim());
  }

  OBC.filler = {
    fillOne,
    hasExistingValue,
    fillSelect,
    fillCheckable,
    fillRichText,
    fillFakeSelect,
    fillCustomRadio,
  };
})();
