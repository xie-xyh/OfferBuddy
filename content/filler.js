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

  /* 学校/专业/公司选择常是「打开弹窗 → 搜索 → 点表格行」。
     只在弹层内找搜索框，不会误写页面上的其他字段。 */
  async function searchPickerOptions(panel, value) {
    const input = panel.querySelector?.('input[type="search"], input[role="searchbox"], input[placeholder*="搜索"], input[placeholder*="请输入"], input[placeholder*="search" i]');
    if (!input || input.disabled || !U.isVisible(input)) return false;
    input.focus?.();
    U.setNativeValue(input, value);
    await U.sleep(300);
    return true;
  }

  async function confirmPickerSelection(panel) {
    if (!panel?.isConnected || !U.isVisible(panel)) return;
    const buttons = [...panel.querySelectorAll?.('button, [role="button"]') || []].filter(U.isVisible);
    const confirm = buttons.find(btn => /^(?:确定|确认|完成|选择|ok)$/i.test(String(btn.innerText || '').trim())
      && !btn.disabled && btn.getAttribute?.('aria-disabled') !== 'true');
    if (confirm) {
      confirm.click();
      await U.sleep(150);
    }
  }

  async function fillFakeSelectObserved(el, value) {
    const host = el.__host || el;
    const panel = await E.openDropdown(host);
    if (!panel) return { ok: false, reason: '下拉面板未打开', options: [] };
    let opts = E.readDropdownOptions(panel);
    let match = matchOption(opts, value);
    if (!match && await searchPickerOptions(panel, value)) {
      opts = E.readDropdownOptions(panel);
      match = matchOption(opts, value);
    }
    if (!match) {
      await E.ensureDropdownClosed(host, panel);
      return { ok: false, reason: '没有匹配的真实选项', options: opts.map(o => o.text) };
    }
    match.el.scrollIntoView({ block: 'center' });
    match.el.click();
    await U.sleep(180);
    await confirmPickerSelection(panel);
    const selectedState = match.el.getAttribute?.('aria-selected') === 'true'
      || /(^|\s)(checked|selected|active)(\s|$)/i.test(String(match.el.className || ''));
    await E.ensureDropdownClosed(host, panel);
    const actual = readCurrentValue(el, { type: 'fakeselect' });
    const verified = selectedState || valuesAgree(actual, match.text);
    return {
      ok: verified, actual,
      reason: verified ? '' : '点击选项后未读取到选中状态',
      options: opts.map(o => o.text),
    };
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

  function readCurrentValue(el, field) {
    if (!el) return '';
    if (field.type === 'richtext') return String(el.innerText || '').trim();
    if (field.type === 'radio' || field.type === 'checkbox') return el.checked ? 'true' : '';
    if (field.type === 'customradio') {
      const selected = (el.__radioOptions || []).find(o => {
        const node = o.el;
        return node && (node.getAttribute?.('aria-checked') === 'true'
          || /(^|\s)(checked|selected|active)(\s|$)/i.test(String(node.className || '')));
      });
      return selected ? selected.text : '';
    }
    if (field.type === 'fakeselect') {
      if (el.value && String(el.value).trim()) return String(el.value).trim();
      const host = el.__host || el;
      const selected = host.querySelector?.('[aria-selected="true"], [class*="selected"], [class*="Selected"]');
      return String(selected?.innerText || host.innerText || '').replace(/\s+/g, ' ').trim();
    }
    if (el.tagName === 'SELECT') {
      if (!String(el.value || '').trim()) return '';
      const selected = el.selectedOptions?.[0] || [...(el.options || [])].find(o => o.selected);
      return String(selected?.text || el.value || '').trim();
    }
    return String(el.value || '').trim();
  }

  function valuesAgree(actual, expected) {
    const a = norm(actual).replace(/\s+/g, ' ');
    const e = norm(expected).replace(/\s+/g, ' ');
    return !!a && (a === e || a.includes(e) || e.includes(a));
  }

  /* Agent 执行动作后立即读取 DOM 校验。伪下拉在此刻才真正打开并读取选项，
     匹配失败时把真实 options 返回给下一轮观察，而不是预扫整页所有下拉。 */
  async function fillAndVerify(el, field, value) {
    if (field.type === 'fakeselect') return fillFakeSelectObserved(el, value);
    const ok = await fillOne(el, field, value);
    if (!ok && field.type !== 'radio' && field.type !== 'checkbox') {
      return { ok: false, actual: readCurrentValue(el, field), reason: '控件拒绝写入' };
    }
    await U.sleep(100);
    const actual = readCurrentValue(el, field);
    if (field.type === 'checkbox' || field.type === 'radio') {
      const expected = /^(true|1|yes|y|是|对|选中|勾选)$/i.test(String(value).trim());
      return { ok: expected === !!el.checked, actual, reason: expected === !!el.checked ? '' : '勾选状态未生效' };
    }
    if (field.type === 'customradio') {
      /* 部分组件不暴露 aria-checked；点击成功但无法读取状态时保守记为成功，下一轮仍会重观察。 */
      return { ok: !!actual ? valuesAgree(actual, value) : ok, actual, reason: actual ? '' : '已点击，组件未暴露选中状态' };
    }
    const verified = valuesAgree(actual, value);
    return { ok: verified, actual, reason: verified ? '' : '写入后读取值不一致' };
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
    searchPickerOptions,
    fillCustomRadio,
    readCurrentValue,
    fillAndVerify,
  };
})();
