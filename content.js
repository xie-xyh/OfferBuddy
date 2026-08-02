/* OfferBuddy — 内容脚本编排入口
   由 popup 通过 chrome.scripting.executeScript 按需注入
   （先于它依次注入 shared/core.js 与 content/ 下各模块，统一挂在 globalThis.OBC）：
   选择站点适配器（DOM 特征打分，未知站点走通用识别）
   → 采集字段（适配器输出统一转 descriptor）→ 规划并点击「添加」
   → 按模块分批调大模型（一批生成完立即回填，再处理下一批）
   → 本地校验 → 逐个可见地回填 → 必填缺漏标黄。
   本文件只做流程编排，DOM 细节在 content/ 各模块，纯逻辑在 shared/core.js。 */

(() => {
  if (window.__offerBuddyLoaded) return;
  window.__offerBuddyLoaded = true;

  const OB = globalThis.OB;
  const OBC = globalThis.OBC;
  const { validateValue } = OB;
  const ui = OBC.ui;
  const extractor = OBC.extractor;
  const filler = OBC.filler;
  const planner = OBC.planner;
  const adapters = OBC.adapters;
  const { sleep, sendMessage } = OBC.utils;
  /* 全链路日志（shared/logger.js 先于此注入；防御性兜底防空转） */
  const log = globalThis.OBLog
    ? globalThis.OBLog.createLogger('content')
    : { debug() {}, info() {}, warn() {}, error() {} };

  const FILL_DELAY_MS = 160;

  /* ---------- 主流程 ---------- */

  async function startFill(refill) {
    const ctl = ui.acquireFill();
    if (!ctl) return { ok: false, error: 'BUSY', detail: '填写正在进行中，可在页面右上角暂停或中断' };
    const t0 = Date.now();
    let filled = 0;
    let existing = 0;
    const skipped = [];
    const failedModules = [];
    let total = 0;
    const abortedResult = () => ({
      ok: true, aborted: true, filled, total, skipped, existing, requiredEmpty: 0, failedModules,
    });
    try {
      /* 0) 站点适配器：按 DOM 特征打分选择；未知站点 adapter=null → 通用识别 */
      const adapter = adapters.detect({ doc: document, host: location.hostname });
      log.info('站点适配', { site: adapter ? adapter.site : '通用识别', host: location.hostname });
      let { els, fields } = await extractor.collectFields(adapter);
      if (!fields.length) {
        log.warn('未识别到字段', { site: adapter ? adapter.site : '通用识别' });
        return { ok: false, error: 'NO_FIELDS' };
      }
      total = fields.length;
      log.info('字段识别', { count: fields.length, site: adapter ? adapter.site : '通用识别' });
      ui.setBadge(`识别 ${fields.length} 个字段${adapter ? ` · ${adapter.site}` : ''}`);

      /* 1) 检测「添加」按钮，让大模型按简历段数判断需要补几组 */
      if (await planner.planAndClick(fields, els, ui)) {
        ({ els, fields } = await extractor.collectFields(adapter)); // 重新识别新出现的字段
        total = fields.length;
      }

      /* 2) 按模块分批：每批一次大模型调用，生成完立即回填，再处理下一批。
         批内字段少、语义集中，降低跨模块张冠李戴的概率；单批失败不影响其他模块。 */
      const batches = OB.chunkFieldsByGroup(fields);
      const elOf = new Map(fields.map((f, i) => [f, els[i]]));

      for (let b = 0; b < batches.length; b++) {
        if (await ui.waitIfPaused()) throw { __aborted: true };
        const batch = batches[b];
        const moduleName = (batch.find(f => f.group) || {}).group || '基本信息';

        /* 懒读取本批伪下拉的选项：只在该模块生成前打开一次，免去填写前的全量预读 */
        for (const field of batch) {
          if (field.type !== 'fakeselect') continue;
          const el = elOf.get(field);
          if (!el || el.__options) continue;
          ui.setBadge(`读取「${moduleName}」下拉选项…`);
          el.__options = await extractor.snapshotOptions(el).catch(() => []);
          field.options = el.__options.slice(0, 60);
        }
        if (await ui.waitIfPaused()) throw { __aborted: true };

        ui.setBadge(`生成「${moduleName}」(${b + 1}/${batches.length})…`);
        /* sendMessage 带看门狗：消息通道死亡时 resp 为 null，走下方错误路径收尾 */
        const bt0 = Date.now();
        log.debug(`生成「${moduleName}」开始`, { batch: `${b + 1}/${batches.length}`, fields: batch.length });
        const resp = await sendMessage({
          type: 'GENERATE_FILL',
          url: location.href,
          title: document.title,
          fields: batch,
        });
        if (await ui.waitIfPaused()) throw { __aborted: true }; // 生成期间点了暂停/中断
        if (!resp || !resp.ok) {
          log.warn(`生成「${moduleName}」失败`, {
            ms: Date.now() - bt0,
            error: resp ? resp.error : 'NO_RESPONSE',
            detail: String(resp?.detail || '').slice(0, 200),
          });
          /* 配置类错误每批都会同样失败，直接中断；其余记为失败模块，继续下一批 */
          if (!resp || resp.error === 'NO_API_KEY' || resp.error === 'NO_RESUME') {
            ui.setBadge('生成失败', 'error');
            setTimeout(ui.hideBadge, 5000);
            return resp || { ok: false, error: 'NO_RESPONSE' };
          }
          failedModules.push(moduleName);
          continue;
        }
        log.debug(`生成「${moduleName}」完成`, { ms: Date.now() - bt0, values: Object.keys(resp.values || {}).length });

        /* 3) 批内逐个可见地回填：滚动到字段 → 蓝色脉冲 → 填入 → 绿色描边 */
        const values = resp.values || {};
        const toFill = batch
          .map(field => ({ field, el: elOf.get(field), raw: values[String(field.index)] }))
          .filter(x => x.el && x.raw != null && String(x.raw).trim() !== '');
        let k = 0;
        for (const { field, el, raw } of toFill) {
          if (await ui.waitIfPaused()) throw { __aborted: true };
          const label = field.label || field.name || field.placeholder || `字段 ${field.index}`;
          if (!el.isConnected) { skipped.push(label); continue; }
          if (!refill && filler.hasExistingValue(el, field)) { existing++; continue; }
          k++;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.remove('ob-filled');
          el.classList.add('ob-filling');
          ui.setBadge(`填写「${moduleName}」${k}/${toFill.length} · ${label}`);
          await sleep(FILL_DELAY_MS);

          const v = validateValue(field, raw);
          if (v == null) {
            el.classList.remove('ob-filling');
            el.classList.add('ob-warn');
            skipped.push(`${label}（值不合法）`);
            continue;
          }
          const ok = await filler.fillOne(el, field, v);
          if (ok) {
            filled++;
            el.classList.remove('ob-filling');
            el.classList.add('ob-filled');
          } else {
            el.classList.remove('ob-filling');
            skipped.push(label);
          }
          await sleep(60);
        }
      }

      /* 4) 收尾前兜底：可编辑 combobox 输入等路径可能留下未收起的面板 */
      extractor.closeDropdown();

      /* 5) 收尾：必填但仍空的字段标黄提醒 */
      let requiredEmpty = 0;
      fields.forEach((field, i) => {
        if (!field.required) return;
        const el = els[i];
        if (!el.isConnected) return;
        let empty;
        if (field.type === 'richtext') empty = !(el.innerText || '').trim();
        else if (field.type === 'radio') {
          empty = el.name
            ? ![...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(el.name)}"]`)].some(r => r.checked)
            : !el.checked;
        } else if (field.type === 'checkbox') empty = !el.checked;
        else if (field.type === 'fakeselect' || field.type === 'customradio') empty = false; // 伪下拉/自定义单选无可靠判空手段
        else empty = !(el.value && String(el.value).trim());
        if (empty) {
          requiredEmpty++;
          el.classList.add('ob-warn');
        }
      });

      ui.setBadge(`已填 ${filled} 项${requiredEmpty ? ` · ${requiredEmpty} 个必填待补` : ''}${failedModules.length ? ` · ${failedModules.length} 个模块生成失败` : ''}`, failedModules.length ? 'error' : 'done');
      setTimeout(ui.hideBadge, 8000);
      log.info('填写汇总', {
        filled, existing, skipped: skipped.length, requiredEmpty, failedModules, ms: Date.now() - t0,
      });
      return { ok: true, filled, total: fields.length, skipped, existing, requiredEmpty, failedModules };
    } catch (e) {
      if (e && e.__aborted) {
        ui.setBadge(`已中断 · 已填 ${filled} 项`, 'done');
        setTimeout(ui.hideBadge, 8000);
        log.info('填写中断', { filled, ms: Date.now() - t0 });
        return abortedResult();
      }
      throw e;
    } finally {
      ui.releaseFill();
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== 'RESUME_FILL_START') return undefined;
    startFill(!!msg.refill)
      .then(sendResponse)
      .catch(err => {
        ui.setBadge('中断', 'error');
        setTimeout(ui.hideBadge, 5000);
        sendResponse({ ok: false, error: 'FILL_FAILED', detail: String(err?.message || err) });
      });
    return true; // 异步响应
  });
})();
