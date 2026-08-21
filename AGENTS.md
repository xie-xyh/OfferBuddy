# AGENTS.md — OfferBuddy 维护约定

本文件约束所有在本仓库工作的 AI / 人类维护者。

## 测试（硬性要求）

- **先测试后提交**：任何新功能、行为改动、bug 修复，必须先写或更新 `tests/` 下的测试，并确认 `npm test`（即 `node --test tests/`）全绿，才允许提交。
- 仓库配有 pre-commit 钩子自动跑测试，未通过会拒绝提交。启用方式（克隆后执行一次）：
  ```bash
  git config core.hooksPath .githooks
  ```
- **可测试性约定**：纯逻辑（字段校验、选项匹配、日期归一、分组编号、JSON 解析、厂商预设等）必须放在 `shared/` 下的 UMD 模块（`shared/core.js` / `shared/providers.js`），浏览器挂 `globalThis.OB` / `OB_PROVIDERS`，Node 测试直接 `require`。DOM / chrome.* API 代码保持薄层，不写进可测逻辑。
- 新功能没有对应测试的 PR / 提交，视为未完成。

## 代码结构

```
manifest.json        MV3 清单
background.js        Service Worker（importScripts shared/core.js + shared/agent.js + shared/logger.js）
content/             内容脚本模块（挂 globalThis.OBC，按依赖顺序注入）：
                     utils.js DOM 工具与遍历原语 / ui.js 填写徽标与暂停/中断控制 /
                     extractor.js 通用字段识别与 descriptor 构建（含伪下拉）/
                     filler.js 通用回填与结果校验 / planner.js 「添加条目」检测与规划 /
                     agent.js observe → plan → act → verify 多轮动态闭环 /
                     adapters.js 站点适配器框架 + 飞书/Moka/智业适配器（DOM 特征打分，域名仅作 tie-breaker）
content.js           编排入口：选择适配器 → 启动页面 Agent
                     （popup 注入时先注入 shared/core.js 与 content/ 各模块，content.js 最后）
resume-fab.js        悬浮简历按钮（manifest 常驻注入，先于它注入 shared/core.js）
popup.* / options.*  弹窗 / 设置页（options.html 需引入 shared 三个模块：core / logger / providers）
shared/core.js       纯逻辑（UMD）
shared/agent.js      Agent 纯逻辑（Markdown 简历本地分块 / 观察压缩 / 计划清洗 / 缓存指纹，UMD）
shared/logger.js     全链路日志（UMD，挂 OBLog；内存环形缓冲 + 防抖持久化到 storage.local.obLogs；
                     只记长度/数量/错误码/耗时，严禁记 API Key 与简历正文；options 页「运行日志」查看）
shared/providers.js  厂商预设（UMD；模型列表变更需注明核实日期与来源）
tests/               node:test 测试
vendor/              第三方库（pdf.js / mammoth / marked / DOMPurify）
scripts/pack.sh      Chrome Web Store 上传包打包（dist/）
.github/workflows/   publish.yml：推送 v* tag 自动打包并发布到商店（配置见 docs/promo/store-publish.md）
docs/promo/          宣传素材与截图管线（hero.html / chrome-stub.js / store-listing.md）
demo/form.html       本地演示表单
```

## 提交与版本

- **每次修改完成后必须立即用中文提交 commit**，不允许把改动留在工作区不提交；提交信息前缀遵循 `feat: / fix: / docs: / chore: / test:`。
- `git push`、`git rebase` 等影响远端的操作，需用户明确同意后再执行。
- 用户可见改动同步更新 `manifest.json` 版本号（feat→minor、fix→patch）与 README 顶部版本徽章。
- 模型列表更新必须来自官方文档或 API 实测，禁止凭印象填写。

## 安全

- 任何 API Key 不得写入仓库文件；Key 只存 `chrome.storage.local`，按厂商分存。
- 不引入需要联网的第三方服务（简历解析库必须本地化，放 `vendor/`）。
