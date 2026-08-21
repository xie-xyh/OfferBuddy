/* OfferBuddy — 页面填写 Agent（挂 globalThis.OBC.agent）
   observe → plan → act → verify；每轮重新观察，以适应联动字段和动态新增 DOM。 */
(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const A = globalThis.OBAgent;
  const OB = globalThis.OB;
  const U = OBC.utils;
  const ui = OBC.ui;
  const extractor = OBC.extractor;
  const filler = OBC.filler;
  const planner = OBC.planner;
  const log = globalThis.OBLog
    ? globalThis.OBLog.createLogger('agent')
    : { debug() {}, info() {}, warn() {}, error() {} };

  const MAX_ROUNDS = 3;
  const ACTION_DELAY_MS = 120;

  function createRunId() {
    return globalThis.crypto?.randomUUID?.()
      || `ob-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function stableBase(field) {
    return [field.group || '', field.entry || '', field.part || '', field.label || field.name || field.placeholder || '', field.type || ''].join('|');
  }

  function observeValue(el, field) {
    if (field.type === 'radio' && el?.name && document.querySelectorAll) {
      const escaped = globalThis.CSS?.escape ? CSS.escape(el.name) : String(el.name).replace(/["\\]/g, '\\$&');
      const selected = [...document.querySelectorAll(`input[type="radio"][name="${escaped}"]`)].find(r => r.checked);
      if (selected) return String(selected.value || selected.getAttribute?.('aria-label') || 'true');
    }
    return filler.readCurrentValue(el, field);
  }

  async function observe(adapter, optionHints = new Map()) {
    const { els, fields } = await extractor.collectFields(adapter);
    const occurrences = new Map();
    const observations = fields.map((field, index) => {
      const base = stableBase(field);
      const occurrence = (occurrences.get(base) || 0) + 1;
      occurrences.set(base, occurrence);
      const stableKey = `${base}|${occurrence}`;
      const current = observeValue(els[index], field);
      const options = optionHints.get(stableKey) || field.options || [];
      return {
        index, stableKey, field, el: els[index], label: field.label || field.name || field.placeholder || `字段 ${index}`,
        group: field.group || '', entry: field.entry, part: field.part || '', type: field.type,
        required: !!field.required, current, empty: A.isEmptyValue(current), options,
      };
    });
    return { els, fields, observations };
  }

  function mark(el, cls) {
    if (!el?.classList) return;
    el.classList.remove('ob-filling', 'ob-filled', 'ob-warn');
    if (cls) el.classList.add(cls);
  }

  function failResult(resp, phase) {
    const result = resp || { ok: false, error: 'NO_RESPONSE' };
    ui.setBadge(`Agent 失败 · ${phase}`, 'error');
    ui.agentEvent({ phase, status: 'error', message: result.error || '无响应' });
    setTimeout(ui.hideBadge, 8000);
    return result;
  }

  function requiredEmptyCount(observations, succeededKeys) {
    let count = 0;
    for (const o of observations) {
      if (!o.required || !o.empty || succeededKeys.has(o.stableKey)) continue;
      count++;
      mark(o.el, 'ob-warn');
    }
    return count;
  }

  async function run({ adapter, refill = false } = {}) {
    const t0 = Date.now();
    const runId = createRunId();
    const succeededKeys = new Set();
    const optionHints = new Map();
    const existingKeys = new Set();
    const skipped = [];
    let filled = 0;
    let rounds = 0;
    let latest = null;
    const abortedResult = () => ({
      ok: true, aborted: true, filled, total: latest?.fields.length || 0,
      skipped, existing: existingKeys.size, requiredEmpty: 0, failedModules: [], rounds,
    });

    ui.resetAgentTrace();
    ui.setAbortHandler(() => U.sendMessage({ type: 'AGENT_CANCEL', runId }, 3000));
    ui.agentEvent({ phase: '准备', message: '本地整理简历并观察页面' });
    ui.setBadge('Agent 本地准备…');
    const [prepared, initialObservation] = await Promise.all([
      U.sendMessage({ type: 'PREPARE_AGENT' }),
      observe(adapter, optionHints),
    ]);
    if (await ui.waitIfPaused()) return abortedResult();
    if (!prepared || !prepared.ok) return failResult(prepared, '简历准备');
    ui.agentEvent({ phase: '准备', status: 'success', message: prepared.cached ? '复用本地简历缓存' : '本地简历整理完成' });

    latest = initialObservation;
    if (!latest.fields.length) return failResult({ ok: false, error: 'NO_FIELDS' }, '页面观察');
    ui.agentEvent({ phase: '观察', status: 'success', message: `识别 ${latest.fields.length} 个字段` });

    ui.setBadge(`观察到 ${latest.fields.length} 个字段${adapter ? ` · ${adapter.site}` : ''}`);
    try {
      if (await planner.planAndClick(latest.fields, latest.els, ui, runId)) {
        latest = await observe(adapter, optionHints);
        ui.agentEvent({ phase: '观察', status: 'success', message: `新增条目后识别 ${latest.fields.length} 个字段` });
      }
    } catch (e) {
      if (e?.__aborted) return abortedResult();
      throw e;
    }

    for (let round = 1; round <= MAX_ROUNDS; round++) {
      if (await ui.waitIfPaused()) return abortedResult();
      rounds = round;
      latest = await observe(adapter, optionHints);
      let candidates = A.remainingObservations(latest.observations, succeededKeys);
      if (!refill) {
        for (const o of candidates) if (!o.empty) existingKeys.add(o.stableKey);
        candidates = candidates.filter(o => o.empty);
      }
      if (!candidates.length) break;

      ui.setBadge(`Agent 第 ${round}/${MAX_ROUNDS} 轮规划 · ${candidates.length} 个字段`);
      ui.agentEvent({ phase: `第 ${round} 轮`, message: `规划 ${candidates.length} 个可填字段` });
      const resp = await U.sendMessage({
        type: 'AGENT_PLAN', runId, round, title: document.title, url: location.href,
        observations: A.compactObservations(candidates),
      });
      if (await ui.waitIfPaused()) return abortedResult();
      if (!resp || !resp.ok) return failResult(resp, `第 ${round} 轮规划`);

      const byIndex = new Map(candidates.map(o => [o.index, o]));
      const actions = A.normalizePlan({ actions: resp.actions }, new Set(byIndex.keys()))
        .filter(action => action.confidence >= 0.55);
      if (!actions.length) {
        ui.agentEvent({ phase: `第 ${round} 轮`, status: 'warn', message: '没有足够可靠的动作' });
        break;
      }

      let progress = 0;
      for (let i = 0; i < actions.length; i++) {
        if (await ui.waitIfPaused()) return abortedResult();
        const action = actions[i];
        const observation = byIndex.get(action.index);
        if (!observation?.el?.isConnected) continue;
        const value = OB.validateValue(observation.field, action.value);
        if (value == null) {
          mark(observation.el, 'ob-warn');
          skipped.push(`${observation.label}（值不合法）`);
          ui.agentEvent({ phase: '跳过', status: 'warn', label: observation.label, message: '规划值未通过本地校验' });
          continue;
        }

        observation.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        mark(observation.el, 'ob-filling');
        ui.setBadge(`执行 ${i + 1}/${actions.length} · ${observation.label}`);
        ui.agentEvent({ phase: '执行', label: observation.label, message: observation.type === 'fakeselect' ? '打开并读取下拉选项' : '填写并校验' });
        await U.sleep(ACTION_DELAY_MS);
        const result = await filler.fillAndVerify(observation.el, observation.field, value);
        if (result.options?.length) optionHints.set(observation.stableKey, result.options);
        if (result.ok) {
          filled++;
          progress++;
          succeededKeys.add(observation.stableKey);
          mark(observation.el, 'ob-filled');
          const oldSkip = skipped.indexOf(observation.label);
          if (oldSkip >= 0) skipped.splice(oldSkip, 1);
          ui.agentEvent({ phase: '校验', status: 'success', label: observation.label, message: 'DOM 已确认生效' });
        } else {
          mark(observation.el, 'ob-warn');
          if (!skipped.includes(observation.label)) skipped.push(observation.label);
          ui.agentEvent({ phase: '校验', status: 'error', label: observation.label, message: result.reason || '未生效，下一轮重试' });
        }
      }
      extractor.closeDropdown();
      log.info('Agent 轮次完成', { round, actions: actions.length, progress });
      if (!progress && !optionHints.size) break;
      await U.sleep(180); // 等待 React/Vue 联动字段完成渲染后再观察
    }

    latest = await observe(adapter, optionHints);
    const requiredEmpty = requiredEmptyCount(latest.observations, succeededKeys);
    ui.setBadge(`Agent 完成 · 已填 ${filled} 项${requiredEmpty ? ` · ${requiredEmpty} 个必填待补` : ''}`, 'done');
    ui.agentEvent({ phase: '完成', status: 'success', message: `填写 ${filled} 项，共运行 ${rounds} 轮` });
    log.info('填写汇总', { filled, existing: existingKeys.size, skipped: skipped.length, requiredEmpty, rounds, ms: Date.now() - t0 });
    setTimeout(ui.hideBadge, 8000);
    return { ok: true, filled, total: latest.fields.length, skipped, existing: existingKeys.size, requiredEmpty, failedModules: [], rounds };
  }

  OBC.agent = { run, observe, observeValue, MAX_ROUNDS };
})();
