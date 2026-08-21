/* OfferBuddy — content/adapters.js：站点适配器框架 + 飞书 / 智业(北森) / Moka 适配器
   选择策略：按 DOM 特征打分（detectScore），域名只作同分 tie-breaker，不按域名硬编码路由。
   适配器输出统一结构 { site, module, entry, field, part, type, options, el }，
   由 extractor.descriptorFromItem 转成字段 descriptor，background 的 prompt 契约不变。
   类名一律用 hasClsPrefix 做「前缀 + 大小写不敏感」匹配，兼容 CSS Modules 哈希
   （apply-block-KRDTLLb5hU、sd-Select-container-D6nZH、styled-components 随机类名）。
   entry 一律由 extractor 的 OB.assignEntryNumbers 按 module+label 重复编号，
   适配器不依赖 name 下标或具体卡片类名。
   只使用 utils 的 walk/findAll/closestBy/contains 等遍历原语与简单选择器，
   因此 Node 测试可用轻量假 DOM 驱动（tests/adapters.test.js）。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const U = OBC.utils;

  const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'file', 'password']);
  const SELECT_TOKEN_RE = /(^|[-_])select([-_]|$)|combobox|cascader|picker|chooser/i;

  /* ---------- 适配器共用辅助 ---------- */

  function isNativeControl(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return false;
    if (tag === 'input' && SKIP_INPUT_TYPES.has(String(el.type || 'text').toLowerCase())) return false;
    return true;
  }

  /* 伪下拉宿主：phoenix-select（智业）/ sd-select（Moka，含 sd-Select-container-<hash>）/
     role=combobox / 类名含 select 的包装 */
  function isFakeSelectHost(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'phoenix-select' || tag === 'sd-select') return true;
    if (el.getAttribute && el.getAttribute('role') === 'combobox') return true;
    if (el.getAttribute && /^(listbox|dialog|grid|tree)$/.test(el.getAttribute('aria-haspopup') || '')) return true;
    if (U.hasClsPrefix(el, 'sd-select')) return true;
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

  /* 自定义单选组（智业：性别/婚姻状况/是否最高学历等不是原生 input[type=radio]，
     而是 role=radio 或类名 radio 前缀的可点击选项）。返回 [{ el, text }]，不足 2 个视为非单选组 */
  function findRadioOptions(row) {
    let opts = U.findAll(row, el => {
      if (el.getAttribute && el.getAttribute('role') === 'radio') return true;
      return U.hasClsPrefix(el, 'radio') && !U.hasClsPrefix(el, 'radio-group') && !!U.shortText(el);
    });
    /* 去重：排除包含其他选项的祖先容器，只留最内层选项 */
    opts = opts.filter(o => !opts.some(x => x !== o && U.contains(o, x)));
    if (opts.length < 2) return [];
    return opts.map(el => ({ el, text: U.shortText(el) }));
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
     排除控件与单选选项自身及其内部（否则 Moka 年月下拉的显示值 2026/4 会被当成标签） */
  function labelInRow(row, ctrls, extraExclude = []) {
    const excl = [...ctrls.map(c => c.el.__host || c.el), ...extraExclude];
    const inControl = n => excl.some(h => n === h || U.contains(h, n));
    const hasControl = n => excl.some(h => U.contains(n, h));
    const ok = n => !inControl(n) && !hasControl(n);
    const byCls = U.findAll(row, n => ok(n) && U.hasClsToken(n, /label|title|name/i) && U.shortText(n))[0];
    const leaf = U.findAll(row, n => ok(n) && !(n.children || []).length && U.shortText(n))[0];
    return cleanLabel((byCls && U.shortText(byCls)) || (leaf && U.shortText(leaf)) || '');
  }

  function cleanLabel(t) {
    const s = String(t || '')
      .replace(/[*：:]/g, '')
      .replace(/^[^\p{L}\p{N}]+/u, '') // 图标字体私有区字符等前缀
      .trim();
    if (!s) return '';
    /* 纯数字/年月（如 2026、4）是下拉显示值，不是字段名 */
    if (/^\d{1,4}\s*[年月日]?$/.test(s)) return '';
    return s;
  }

  function isHeading(el) {
    if (/^(H[1-6]|LEGEND)$/.test(el.tagName || '')) return true;
    return U.hasClsToken(el, /title|header|section/i);
  }

  /* 类名启发式模块标题：向上找最近祖先里的第一个标题元素；stopAt 限定查找边界（含自身） */
  function moduleOf(el, stopAt) {
    let node = el.parentElement;
    let depth = 0;
    while (node && depth < 6) {
      const head = U.findAll(node, n => n !== el && !U.contains(n, el) && isHeading(n) && U.shortText(n))[0];
      if (head) return cleanLabel(U.shortText(head));
      if (node === stopAt) break;
      node = node.parentElement;
      depth++;
    }
    return '';
  }

  /* 结构优先的模块标题（styled-components 哈希类名无任何语义时用）：
     向上找「包含多个字段行」的最近祖先，把该祖先中第一个
     「在首个字段行之前、非控件、叶级短文本」的元素视为模块标题 */
  function structuralModuleOf(row, itemPred) {
    let node = row.parentElement;
    let depth = 0;
    while (node && depth < 6) {
      const all = [];
      U.walk(node, el => all.push(el)); // 先序遍历 = 文档序
      const itemIdxs = all.map((el, i) => (el !== node && itemPred(el)) ? i : -1).filter(i => i >= 0);
      if (itemIdxs.length >= 2) {
        const firstIdx = itemIdxs[0];
        for (let i = 1; i < firstIdx; i++) {
          const el = all[i];
          if (isNativeControl(el) || isFakeSelectHost(el)) continue;
          if (U.contains(el, all[firstIdx])) continue; // 字段行的祖先容器
          if ((el.children || []).some(c => U.textOf(c))) continue; // 只看叶级短文本
          const t = cleanLabel(U.shortText(el));
          if (t) return t;
        }
        return '';
      }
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
     「起止时间」等多控件共享字段名，按 part 区分；
     entry 不取 name 下标（真实 name 只是 school/degree/start_end_time），交 assignEntryNumbers */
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
        const module = moduleOf(box);
        const required = U.findAll(box, n => !(n.children || []).length && U.textOf(n) === '*').length > 0;
        for (const c of withParts(ctrls)) {
          items.push({ site: 'feishu', module, entry: null, field, part: c.part, type: c.type, options: null, el: c.el, required });
        }
      }
      return items;
    },
  };

  /* ---------- 智业 / 北森（*.zhiye.com） ----------
     字段规范包在 .form-item 内；大量 phoenix-select 自定义下拉；
     性别等是自定义单选组（role=radio / radio 前缀类名）；板块标题是 styled-components 哈希类名 */
  const zhiyeAdapter = {
    id: 'zhiye',
    site: '智业/北森',
    domains: ['zhiye.com'],
    detectScore(doc) {
      const items = U.findAll(doc, el => U.hasClsToken(el, /^form-item$/i)).length;
      const phoenix = U.findAll(doc, el => (el.tagName || '').toLowerCase() === 'phoenix-select'
        || U.hasClsPrefix(el, 'phoenix-select')).length;
      return Math.min(items, 4) * 2 + Math.min(phoenix, 3) * 2;
    },
    extract({ doc }) {
      const isItem = el => U.hasClsToken(el, /^form-item$/i);
      const rows = U.findAll(doc, isItem)
        .filter(r => !U.closestBy(r, el => el !== r && U.hasClsToken(el, /search|filter/i)));
      const items = [];
      for (const row of rows) {
        /* 只取最内层 form-item（嵌套时外层不重复采集） */
        if (rows.some(o => o !== row && U.contains(row, o)
          && (controlsIn(o).length > 0 || findRadioOptions(o).length > 0))) continue;
        const ctrls = controlsIn(row);
        const radioOpts = findRadioOptions(row);
        if (!ctrls.length && !radioOpts.length) continue;
        const label = labelInRow(row, ctrls, radioOpts.map(o => o.el));
        if (isSearchRow(label, ctrls)) continue;
        /* 模块标题：结构优先（含多个 form-item 的祖先里、首个 form-item 前的短文本），类名启发式兜底 */
        const module = structuralModuleOf(row, isItem) || moduleOf(row);
        if (radioOpts.length) {
          /* 自定义单选组：整组算一个字段，选项文本进 options，filler 按文本点击匹配项 */
          const trigger = radioOpts[0].el;
          trigger.__radioOptions = radioOpts;
          items.push({
            site: 'zhiye', module, entry: null, field: label, part: null,
            type: 'customradio', options: radioOpts.map(o => o.text), el: trigger,
          });
        }
        for (const c of withParts(ctrls)) {
          items.push({ site: 'zhiye', module, entry: null, field: label, part: c.part, type: c.type, options: null, el: c.el });
        }
      }
      return items;
    },
  };

  /* ---------- Moka（*.mokahr.com） ----------
     apply-block-<hash> 为模块容器、apply-field-<hash> 为字段行、
     apply-fields-<hash> multi-<hash> 为重复条目容器；
     自定义下拉是 sd-Select-container-<hash>（触发器多为 readonly input） */
  const mokaAdapter = {
    id: 'moka',
    site: 'Moka',
    domains: ['mokahr.com'],
    detectScore(doc) {
      const blocks = U.findAll(doc, el => U.hasClsPrefix(el, 'apply-block')
        && !U.hasClsPrefix(el, 'apply-block-title')).length;
      const selects = U.findAll(doc, el => (el.tagName || '').toLowerCase() === 'sd-select'
        || U.hasClsPrefix(el, 'sd-select')).length;
      return Math.min(blocks, 3) * 3 + Math.min(selects, 3);
    },
    extract({ doc }) {
      let blocks = U.findAll(doc, el => U.hasClsPrefix(el, 'apply-block')
        && !U.hasClsPrefix(el, 'apply-block-title'));
      /* 只取最外层、且确实包含控件的块（排除 apply-block-title 等同名前缀的子部件） */
      blocks = blocks.filter(b => !blocks.some(o => o !== b && U.contains(o, b)));
      blocks = blocks.filter(b => U.findAll(b, x => isNativeControl(x) || isFakeSelectHost(x)).length > 0);
      const items = [];
      for (const block of blocks) {
        /* 模块名 = 块内第一个标题元素（apply-block-title-<hash> 等） */
        const head = U.findAll(block, n => isHeading(n) && U.shortText(n))[0];
        const module = head ? cleanLabel(U.shortText(head)) : '';
        const rows = fieldRows(block);
        for (const row of rows) {
          const ctrls = controlsIn(row);
          if (!ctrls.length) continue;
          const label = labelInRow(row, ctrls);
          if (isSearchRow(label, ctrls)) continue;
          /* entry 不依赖条目容器类名，交 assignEntryNumbers 按 module+label 编号 */
          for (const c of withParts(ctrls)) {
            items.push({ site: 'moka', module, entry: null, field: label, part: c.part, type: c.type, options: null, el: c.el });
          }
        }
      }
      return items;
    },
  };

  /* 字段行：apply-field-<hash> 前缀的单数行容器（apply-fields-* 是条目/列表容器，排除），
     取含控件的最外层候选（apply-field-control 之类子部件落在行内被排除）；
     页面没有规范行类名时，退化为按控件的直接父元素分组 */
  function fieldRows(block) {
    let rows = U.findAll(block, el => U.hasClsPrefix(el, 'apply-field')
      && !U.hasClsPrefix(el, 'apply-fields')
      && controlsIn(el).length > 0);
    rows = rows.filter(r => !rows.some(o => o !== r && U.contains(o, r)));
    if (rows.length) return rows;
    const parents = [];
    U.walk(block, el => {
      if ((isNativeControl(el) || isFakeSelectHost(el)) && el.parentElement && !parents.includes(el.parentElement)) {
        parents.push(el.parentElement);
      }
    });
    return parents;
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
    _internals: { controlsIn, withParts, labelInRow, moduleOf, structuralModuleOf, isSearchRow, findRadioOptions },
  };
})();
