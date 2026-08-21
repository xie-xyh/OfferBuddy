/* OfferBuddy — Agent 纯逻辑（UMD）
   浏览器侧只负责观察与执行；这里负责可测试的观察压缩、计划清洗和简历缓存指纹。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OBAgent = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function fingerprint(input) {
    const s = String(input || '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function compactObservations(items) {
    return (items || []).map(item => ({
      index: Number(item.index),
      label: String(item.label || ''),
      group: String(item.group || ''),
      entry: item.entry == null ? null : Number(item.entry),
      part: String(item.part || ''),
      type: String(item.type || 'text'),
      required: !!item.required,
      current: String(item.current || '').slice(0, 500),
      empty: !!item.empty,
      options: Array.isArray(item.options) ? item.options.map(String).slice(0, 80) : [],
    }));
  }

  function normalizePlan(plan, allowedIndices) {
    const seen = new Set();
    const out = [];
    for (const action of (plan && Array.isArray(plan.actions) ? plan.actions : [])) {
      const index = Number(action && action.index);
      const value = action && action.value != null ? String(action.value) : '';
      if (!Number.isInteger(index) || !allowedIndices.has(index) || seen.has(index) || !value.trim()) continue;
      seen.add(index);
      const rawConfidence = Number(action.confidence);
      const confidence = Number.isFinite(rawConfidence) ? Math.max(0, Math.min(1, rawConfidence)) : 0;
      out.push({ index, value, confidence, reason: String(action.reason || '') });
    }
    return out;
  }

  function remainingObservations(items, succeededKeys) {
    return (items || []).filter(item => !succeededKeys.has(item.stableKey));
  }

  function isEmptyValue(value) {
    const s = String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return !s || /^(请选择(?:一项)?|select|please select|choose|请选择后输入)$/.test(s);
  }

  /* 简历在上传阶段已经整理为 Markdown；填写前只需本地按标题切块，
     不再为了得到另一份 JSON 重复调用模型。content 保留原文，避免长描述被改写。 */
  function buildLocalResumeProfile(markdown, notes) {
    const source = String(markdown || '').replace(/\r\n?/g, '\n').trim();
    const lines = source.split('\n');
    const sections = [];
    let title = '';
    let content = [];
    let sawHeading = false;

    const flush = () => {
      const body = content.join('\n').trim();
      if (title || body) sections.push({ title: title || '基本信息', content: body });
    };

    for (const line of lines) {
      const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
      if (!heading) {
        content.push(line);
        continue;
      }
      flush();
      sawHeading = true;
      title = heading[1].trim();
      content = [];
    }
    flush();

    return {
      format: 'markdown-sections-v1',
      sections: sawHeading && sections.length ? sections : [{ title: '简历', content: source }],
      notes: String(notes || '').trim(),
      sourceLength: source.length,
    };
  }

  return {
    fingerprint,
    compactObservations,
    normalizePlan,
    remainingObservations,
    isEmptyValue,
    buildLocalResumeProfile,
  };
});
