/* OfferBuddy — content/adapters.js：站点适配器框架 + 飞书 / 智业(北森) / Moka 适配器
   选择策略：按 DOM 特征打分（detectScore），域名只作同分 tie-breaker，不按域名硬编码路由。
   适配器输出统一结构 { site, module, entry, field, part, type, options, el }，
   由 extractor.descriptorFromItem 转成字段 descriptor，background 的 prompt 契约不变。
   只使用 utils 的 walk/findAll/closestBy/contains 等遍历原语与简单选择器，
   因此 Node 测试可用轻量假 DOM 驱动（tests/adapters.test.js）。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const U = OBC.utils;

  const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'file', 'password']);
  const SELECT_TOKEN_RE = /(^|[-_])select([-_]|$)|combobox|cascader/i;

  /* ---------- 适配器共用辅助 ---------- */

  function isNativeControl(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return false;
    if (tag === 'input' && SKIP_INPUT_TYPES.has(String(el.type || 'text').toLowerCase())) return false;
    return true;
  }

  /* 伪下拉宿主：phoenix-select（智业）/ sd-select（Moka）/ role=combobox / 类名含 select 的包装 */
  function isFakeSelectHost(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'phoenix-select' || tag === 'sd-select') return true;
    if (el.getAttribute && el.getAttribute('role') === 'combobox') return true;
    if (el.getAttribute && el.getAttribute('aria-haspopup') === 'listbox') return true;
    return U.hasClsToken(el, SELECT_TOKEN_RE);
  }

  function typeOfControl(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'select') return 'select';
    if (tag === 'textarea') return 'textarea';
    return String(el.type || 'text').toLowerCase();
  }

  /* 容器内全部可填控件，按文档序输出 [{ el, type }]；
     伪下拉宿主的内部 input 作为触发器并挂 __host，无宿主的 readonly input 跳过 */
  function controlsIn(container) {
    const out = [];
    const seen = new Set();
    U.walk(container, el => {
      if (seen.has(el)) return;
      if (isFakeSelectHost(el) && U.isVisible(el)) {
        const inner = U.findAll(el, isNativeControl)[0];
        const trigger = inner || el;
        trigger.__host = el;
        seen.add(el);
        if (inner) seen.add(inner);
        out.push({ el: trigger, type: 'fakeselect' });
        return;
      }
      if (isNativeControl(el)) {
        seen.add(el);
        if (el.disabled || !U.isVisible(el)) return;
        const tag = (el.tagName || '').toLowerCase();
        if (tag === 'input' && el.readOnly) return; // 无宿主的 readonly input：多为隐藏触发器
        out.push({ el, type: typeOfControl(el) });
        return;
      }
      if (el.isContentEditable && U.isVisible(el)) {
        seen.add(el);
        out.push({ el, type: 'richtext' });
      }
    });
    return out;
  }

  /* 复合字段（起止时间/年月）共享同一字段名时，按 placeholder 关键词或容器内顺序区分 part */
  function partOf(el, idx, total) {
    const ph = (el.getAttribute && el.getAttribute('placeholder')) || '';
    if (/开始|起始|from/i.test(ph)) return 'start';
    if (/结束|至今|终止|to/i.test(ph)) return 'end';
    if (/年/.test(ph)) return 'year';
    if (/月/.test(ph)) return 'month';
    if (total === 2) return idx === 0 ? 'start' : 'end';
    return String(idx + 1);
  }

  function withParts(ctrls) {
    if (ctrls.length === 1) return [{ ...ctrls[0], part: null }];
    return ctrls.map((c, i) => ({ ...c, part: partOf(c.el, i, ctrls.length) }));
  }

  /* 字段行内的标签文本：优先类名含 label/title 的元素，其次行内首个短文本叶节点。
     排除控件自身与其内部（否则 Moka 年月下拉的显示值 2026/4 会被当成标签） */
  function labelInRow(row, ctrls) {
    const hosts = ctrls.map(c => c.el.__host || c.el);
    const inControl = n => hosts.some(h => n === h || U.contains(h, n));
    const hasControl = n => hosts.some(h => U.contains(n, h));
    const ok = n => !inControl(n) && !hasControl(n);
    const byCls = U.findAll(row, n => ok(n) && U.hasClsToken(n, /label|title|name/i) && U.shortText(n))[0];
    const leaf = U.findAll(row, n => ok(n) && !(n.children || []).length && U.shortText(n))[0];
    return cleanLabel((byCls && U.shortText(byCls)) || (leaf && U.shortText(leaf)) || '');
  }

  function cleanLabel(t) {
    const s = String(t || '').replace(/[*：:]/g, '').trim();
    if (!s) return '';
    /* 纯数字/年月（如 2026、4）是下拉显示值，不是字段名 */
    if (/^\d{1,4}\s*[年月日]?$/.test(s)) return '';
    return s;
  }

  function isHeading(el) {
    if (/^(H[1-6]|LEGEND)$/.test(el.tagName || '')) return true;
    return U.hasClsToken(el, /title|header|section/i);
  }

  /* 向上找最近祖先里的第一个标题元素作为模块名；stopAt 限定查找边界（含自身） */
  function moduleOf(el, stopAt) {
    let node = el.parentElement;
    let depth = 0;
    while (node && depth < 6) {
      const head = U.findAll(node, n => n !== el && !U.contains(n, el) && isHeading(n) && U.shortText(n))[0];
      if (head) return U.shortText(head).replace(/[*：:]/g, '').trim();
      if (node === stopAt) break;
      node = node.parentElement;
      depth++;
    }
    return '';
  }

  /* 搜索框（如智业顶部「搜索职位关键词」）绝不能当成简历字段 */
  function isSearchRow(label, ctrls) {
    if (/搜索|search/i.test(label || '')) return true;
    return ctrls.some(c => /搜索/i.test((c.el.getAttribute && c.el.getAttribute('placeholder')) || ''));
  }

  /* ---------- 飞书招聘（*.jobs.feishu.cn） ----------
     容器带 data-form-field-i18n-name / data-form-field-name；
     「起止时间」等多控件共享字段名，需按 part 区分 */
  const feishuAdapter = {
    id: 'feishu',
    site: '飞书招聘',
    domains: ['feishu.cn'],
    detectScore(doc) {
      const n = U.findAll(doc, el => el.getAttribute
        && (el.getAttribute('data-form-field-i18n-name') || el.getAttribute('data-form-field-name'))).length;
      return Math.min(n, 5) * 2;
    },
    extract({ doc }) {
      const isFieldBox = el => el.getAttribute
        && (el.getAttribute('data-form-field-i18n-name') || el.getAttribute('data-form-field-name'));
      const all = U.findAll(doc, isFieldBox);
      /* 只取「直接包着控件」的最内层字段容器，避免嵌套容器重复采集 */
      const boxes = all.filter(c => controlsIn(c).length > 0
        && !all.some(o => o !== c && U.contains(c, o) && controlsIn(o).length > 0));
      const items = [];
      for (const box of boxes) {
        const ctrls = controlsIn(box);
        const field = box.getAttribute('data-form-field-i18n-name')
          || box.getAttribute('data-form-field-name') || '';
        if (isSearchRow(field, ctrls)) continue;
        /* data-form-field-name 里的下标（education.0.xxx）即第几段经历 */
        const m = String(box.getAttribute('data-form-field-name') || '').match(/[.\[_-](\d+)(?=[.\]\-_]|$)/);
        const entry = m ? parseInt(m[1], 10) + 1 : null;
        const module = moduleOf(box);
        const required = U.findAll(box, n => !(n.children || []).length && U.textOf(n) === '*').length > 0;
        for (const c of withParts(ctrls)) {
          items.push({ site: 'feishu', module, entry, field, part: c.part, type: c.type, options: null, el: c.el, required });
        }
      }
      return items;
    },
  };

  /* ---------- 智业 / 北森（*.zhiye.com） ----------
     字段规范包在 .form-item 内，内部有明确字段标题；大量 phoenix-select 自定义下拉 */
  const zhiyeAdapter = {
    id: 'zhiye',
    site: '智业/北森',
    domains: ['zhiye.com'],
    detectScore(doc) {
      const items = U.findAll(doc, el => U.hasClsToken(el, /^form-item$/)).length;
      const phoenix = U.findAll(doc, el => (el.tagName || '').toLowerCase() === 'phoenix-select'
        || U.hasClsToken(el, /phoenix-select/)).length;
      return Math.min(items, 4) * 2 + Math.min(phoenix, 3) * 2;
    },
    extract({ doc }) {
      const rows = U.findAll(doc, el => U.hasClsToken(el, /^form-item$/))
        .filter(r => !U.closestBy(r, el => el !== r && U.hasClsToken(el, /search|filter/i)));
      const items = [];
      for (const row of rows) {
        if (rows.some(o => o !== row && U.contains(row, o) && controlsIn(o).length > 0)) continue; // 只取最内层
        const ctrls = controlsIn(row);
        if (!ctrls.length) continue;
        const label = labelInRow(row, ctrls);
        if (isSearchRow(label, ctrls)) continue;
        const module = moduleOf(row);
        for (const c of withParts(ctrls)) {
          items.push({ site: 'zhiye', module, entry: null, field: label, part: c.part, type: c.type, options: null, el: c.el });
        }
      }
      return items;
    },
  };

  /* ---------- Moka（*.mokahr.com） ----------
     apply-block 为模块容器、apply-field 为字段行；重复经历卡片与模块分开；
     自定义下拉是 sd-select / 类名含 select 的包装（触发器多为 readonly input） */
  const mokaAdapter = {
    id: 'moka',
    site: 'Moka',
    domains: ['mokahr.com'],
    detectScore(doc) {
      const blocks = U.findAll(doc, el => U.hasClsToken(el, /^apply-block$/)).length;
      const selects = U.findAll(doc, el => (el.tagName || '').toLowerCase() === 'sd-select'
        || U.hasClsToken(el, /^sd-select/)).length;
      return Math.min(blocks, 3) * 3 + Math.min(selects, 3);
    },
    extract({ doc }) {
      const blocks = U.findAll(doc, el => U.hasClsToken(el, /^apply-block$/));
      const items = [];
      for (const block of blocks) {
        /* 模块名 = 块内第一个标题元素（apply-block-title 等） */
        const head = U.findAll(block, n => isHeading(n) && U.shortText(n))[0];
        const module = head ? U.shortText(head).replace(/[*：:]/g, '').trim() : '';
        const rows = fieldRows(block);
        for (const row of rows) {
          const ctrls = controlsIn(row);
          if (!ctrls.length) continue;
          const label = labelInRow(row, ctrls);
          if (isSearchRow(label, ctrls)) continue;
          const entry = cardEntry(ctrls[0].el);
          for (const c of withParts(ctrls)) {
            items.push({ site: 'moka', module, entry, field: label, part: c.part, type: c.type, options: null, el: c.el });
          }
        }
      }
      return items;
    },
  };

  /* 字段行：类名精确命中的行容器（取含控件的最内层）；
     页面没有规范行类名时，退化为按控件的直接父元素分组 */
  function fieldRows(block) {
    let rows = U.findAll(block, el => U.hasClsToken(el, /^(apply-field|field-item|form-item|form-row)$/));
    rows = rows.filter(r => controlsIn(r).length > 0
      && !rows.some(o => o !== r && U.contains(r, o) && controlsIn(o).length > 0));
    if (rows.length) return rows;
    const parents = [];
    U.walk(block, el => {
      if ((isNativeControl(el) || isFakeSelectHost(el)) && el.parentElement && !parents.includes(el.parentElement)) {
        parents.push(el.parentElement);
      }
    });
    return parents;
  }

  /* 重复经历卡片：类名含 card/record/entry 的祖先，且同级有同签名的兄弟卡片 */
  function cardEntry(el) {
    const card = U.closestBy(el, n => U.hasClsToken(n, /card|record|entry/i));
    if (!card || !card.parentElement) return null;
    const sig = U.clsTokens(card).sort().join(' ');
    const siblings = (card.parentElement.children || []).filter(s => U.clsTokens(s).sort().join(' ') === sig);
    return siblings.length > 1 ? siblings.indexOf(card) + 1 : null;
  }

  /* ---------- 适配器选择：DOM 特征打分，域名仅作同分 tie-breaker ---------- */

  const ADAPTERS = [feishuAdapter, zhiyeAdapter, mokaAdapter];

  function detect({ doc, host } = {}) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    host = host || (typeof location !== 'undefined' ? location.hostname : '');
    if (!doc) return null;
    let best = null;
    let bestScore = 0;
    for (const a of ADAPTERS) {
      let s = 0;
      try { s = a.detectScore(doc) || 0; } catch { s = 0; }
      if (s <= 0) continue;
      if ((a.domains || []).some(d => host.endsWith(d))) s += 0.5; // 域名只破平分，不单独决定
      if (s > bestScore) { best = a; bestScore = s; }
    }
    return best;
  }

  OBC.adapters = {
    list: ADAPTERS,
    detect,
    /* 暴露共用辅助，便于测试与后续新适配器复用 */
    _internals: { controlsIn, withParts, labelInRow, moduleOf, isSearchRow, cardEntry },
  };
})();
