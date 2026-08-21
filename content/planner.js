/* OfferBuddy — content/planner.js：「添加条目」按钮检测与点击规划（挂 globalThis.OBC.planner）
   找到页面上的「添加经历」类按钮 → 报给 background（PLAN_ENTRIES）让大模型按简历段数
   判断每个按钮还需点几次 → 逐个点击。中断时抛 { __aborted: true }，由编排层捕获收尾。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const U = OBC.utils;
  const OB = globalThis.OB || {};
  const ADD_TEXT_RE = OB.ADD_TEXT_RE || /^$/;
  const isAddButtonText = OB.isAddButtonText || (() => false);
  const log = globalThis.OBLog
    ? globalThis.OBLog.createLogger('planner')
    : { debug() {}, info() {}, warn() {}, error() {} };

  const MAX_SECTIONS = 6;
  const MAX_CLICKS_PER_SECTION = 4;
  const CLICK_WAIT_MS = 600;

  /* 招聘站的添加按钮常是 span/div + cursor:pointer，不只 button/a */
  function findAddButtons() {
    return [...document.querySelectorAll('button, a, span, div, i, [role="button"], input[type="button"]')]
      .filter(el => {
        if (el.disabled || !U.isVisible(el)) return false;
        const raw = el.tagName === 'INPUT' ? (el.value || '').trim() : U.textOf(el);
        // 去掉括号补充说明，例如「添加教育经历（最多 5 条）」
        const t = raw.replace(/[（(].*?[）)]/g, '').trim();
        if (!isAddButtonText(t)) return false;
        // 避免容器因子节点文本命中：如果它内部还有 button/role=button 等真正可点击元素，则跳过
        if (el.querySelector('button, a[role="button"], [role="button"]')) return false;
        return /^(BUTTON|A|INPUT)$/.test(el.tagName)
          || el.getAttribute('role') === 'button'
          || !!el.onclick
          || getComputedStyle(el).cursor === 'pointer';
      });
  }

  function getSectionTitle(container, btn) {
    const t = U.getGroupTitle(btn);
    if (t) return t;
    // 容器内第一个「非表单、非添加按钮」的短文本，通常就是板块标题
    const nodes = container.querySelectorAll('*');
    for (let i = 0; i < Math.min(nodes.length, 60); i++) {
      const n = nodes[i];
      if (n === btn || n.contains(btn)) continue;
      if (n.querySelector('input,select,textarea')) continue;
      if ([...n.children].some(c => U.textOf(c))) continue; // 只看叶级
      const t = U.shortText(n);
      if (t && !ADD_TEXT_RE.test(t)) return t;
    }
    return '';
  }

  function findAddableSections(fields, els) {
    const buttons = findAddButtons();
    const seen = new Set();
    const sections = [];
    for (const btn of buttons) {
      // 向上找「同时包含按钮和至少一个已采集字段」的最近容器
      let container = btn.parentElement;
      let depth = 0;
      while (container && depth < 6 && !els.some(f => container.contains(f))) {
        container = container.parentElement;
        depth++;
      }
      if (!container || seen.has(container)) continue;
      seen.add(container);
      const memberLabels = fields
        .filter((f, j) => container.contains(els[j]))
        .map(f => f.label || f.name || f.placeholder)
        .filter(Boolean)
        .slice(0, 12);
      if (!memberLabels.length) continue;
      sections.push({
        section: `s${sections.length}`,
        buttonText: (U.textOf(btn) || btn.value || '').slice(0, 30),
        sectionTitle: getSectionTitle(container, btn),
        currentFields: memberLabels,
        _btn: btn,
      });
      if (sections.length >= MAX_SECTIONS) break;
    }
    return sections;
  }

  /* 检测「添加」按钮 → 调 background 规划 → 按次数点击。返回是否有实际点击。
     暂停/中断经 ui.waitIfPaused 检查点生效，中断抛 { __aborted: true }。 */
  async function planAndClick(fields, els, ui, runId = '') {
    const sections = findAddableSections(fields, els);
    log.info('添加按钮检测', { sections: sections.length });
    if (!sections.length) return false;
    ui.setBadge('规划经历条目…');
    const plan = await U.sendMessage({
      type: 'PLAN_ENTRIES',
      runId,
      url: location.href,
      title: document.title,
      sections: sections.map(({ section, buttonText, sectionTitle, currentFields }) => (
        { section, buttonText, sectionTitle, currentFields }
      )),
    });
    if (await ui.waitIfPaused()) throw { __aborted: true };
    log.info('条目规划结果', { ok: !!plan?.ok, addClicks: plan?.addClicks || null, error: plan?.error });
    if (!plan?.ok || !plan.addClicks) return false;

    let added = false;
    let totalClicks = 0;
    for (const s of sections) {
      const clicks = Math.min(MAX_CLICKS_PER_SECTION, Math.max(0, parseInt(plan.addClicks[s.section], 10) || 0));
      for (let c = 0; c < clicks; c++) {
        if (await ui.waitIfPaused()) throw { __aborted: true };
        ui.setBadge(`添加：${s.sectionTitle || s.buttonText}`);
        s._btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await U.sleep(300);
        s._btn.click();
        added = true;
        totalClicks++;
        await U.sleep(CLICK_WAIT_MS);
      }
    }
    if (totalClicks) log.info('添加条目点击', { clicks: totalClicks });
    return added;
  }

  OBC.planner = {
    findAddButtons,
    findAddableSections,
    planAndClick,
  };
})();
