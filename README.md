<div align="center">
  <img src="docs/images/logo-rounded.png" alt="OfferBuddy" width="88" />
  <h1>OfferBuddy</h1>
  <p>表单少填很多次，Offer 多拿好几个。</p>
  <p>
    <a href="#-快速开始">快速开始</a> ·
    <a href="#-支持范围">支持范围</a> ·
    <a href="#-数据与权限">数据与权限</a> ·
  </p>
  <p>
    <img src="https://img.shields.io/badge/Chrome-Manifest_V3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/version-0.18.1-0E8A66" alt="version 0.18.1" />
    <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" />
  </p>
</div>

![OfferBuddy — 简历写一次，表单少填很多次](docs/images/hero.png)

准备材料只做一次，姓名、学校和项目经历却要在每家招聘网站重新敲一遍。

OfferBuddy 把这部分杂活接过去。你照常打开岗位页面，点一下扩展，它会读取表单、对照简历并逐项填写。整个过程就在眼前，填错了可以改，原本有内容的字段也不会被随便覆盖。

**所有内容均保存在本地，不上云端，隐私保护杠杠滴！**

> OfferBuddy 只负责填写，不会替你提交。最后一次确认永远留给你。

## ✨ 少做一点复制粘贴

你已经在简历里认真写过项目背景和工作内容，没必要到了投递页面再写一遍。OfferBuddy 会尽量沿用简历原文，把原话放到合适的字段里。

PDF、DOCX、Markdown 和 TXT 都可以直接导入。碰到「添加教育经历」这类按钮，它会按简历里的段数补齐条目。页面上已经填过的内容默认跳过，最后仍然空着的必填项会单独标出来。

OfferBuddy 会在本地按 Markdown 标题整理并缓存简历板块，不再在填写前额外等待一次模型“结构化简历”。页面 Agent 随后按「观察当前字段 → 规划可靠动作 → 逐项填写 → 读取 DOM 校验」循环执行；遇到自定义下拉、表格弹窗或树选择器时才打开并读取真实选项，必要时会先在弹窗内搜索再点击选中。页面出现联动字段后会重新观察，而不是拿一份静态 DOM 快照一次性灌值。

模型也由你自己选。DeepSeek、OpenAI、Kimi、GLM、通义千问都能直接配置，也可以接入其他 OpenAI 兼容接口。

## 🚀 快速开始

### 1. 装上扩展

```bash
git clone git@github.com:xie-xyh/OfferBuddy.git
```

打开 `chrome://extensions`，开启右上角的「开发者模式」，点击「加载已解压的扩展程序」，选择刚刚克隆的 `OfferBuddy` 目录。

代码更新后，需要回到这个页面点击一次「重新加载」。

### 2. 接上你常用的模型

打开扩展设置，选择厂商并填写 API Key。点击「测试并保存」，看到绿色提示后即可继续。

![配置 API](docs/images/setup-api.png)

### 3. 把简历放进来

进入「简历」区域，点击编辑，然后上传 PDF、DOCX、Markdown 或 TXT 文件。OfferBuddy 会先在本地提取文字，再调用你配置的模型整理为 Markdown。

![导入并检查简历](docs/images/import-resume.png)

解析完成后先检查内容，再点击简历区右上角的「完成」，简历会立即保存并同步到页面悬浮助手。你也可以直接粘贴已经整理好的内容。

### 4. 打开岗位页面，开始填写

打开投递页面，点击扩展图标，再点「自动填写本页」。页面右上角会显示 Agent 当前处于观察、规划、执行还是校验阶段；点击「详情」可展开逐步轨迹。填好的字段出现绿色描边，校验失败或仍为空的必填项会标黄提醒。填写过程中可以随时「暂停 / 继续」或「中断」；中断会同时取消正在等待的模型请求。

弹窗里还有两个开关：「覆盖已有内容」允许重填已有内容的字段；「页面悬浮简历按钮」控制右下角面板（见下一节）。

你只需要在最后核对一遍。如果表单分成多页，进入下一页后再点一次即可。

## 🪄 页面上的悬浮按钮与助手

每个页面右下角都有一枚圆角 logo 按钮，点开是一块双 tab 面板。在这里修改并保存简历后，其他已打开的页面和扩展设置会实时同步；如果目标页正有未保存编辑，会保留草稿并提示冲突：

- **简历**：以 Markdown 预览或编辑简历，编辑器支持 Tab / Shift+Tab 缩进；预览中拖选文字会自动复制，保存后下次填写直接生效；
- **助手**：表单遇到简历里没有现成答案的内容，直接对话让它按简历填写。成稿可以一键插入聚焦的表单字段、复制，或存入「补充资料」让之后的自动填写把它当作依据。代写创作的内容会单独标注，确认后再使用。

操作页面上的下拉、日期和其他表单控件时，悬浮面板会保持展开；只有再次点击悬浮按钮、右上角关闭键或按 Esc 才会收起。不需要时，也可以在扩展弹窗里关掉悬浮按钮。

## 🧩 支持范围

| 能力 | 当前支持 |
| --- | --- |
| 浏览器 | Chrome，Manifest V3 |
| 简历文件 | PDF、DOCX、Markdown、TXT |
| 表单控件 | input、textarea、select、radio、checkbox、contenteditable、自定义下拉、弹窗表格、树选择器 |
| 前端框架 | 原生页面，以及常见的 React、Vue 受控输入框 |
| 模型接口 | 内置厂商和 OpenAI 兼容接口 |
| 多段经历 | 教育、工作、实习、项目等可重复条目 |
| 填写方式 | Observe → Plan → Act → Verify 多轮 Agent，动态读取下拉选项和联动字段 |
| 页面助手 | 悬浮面板查看/编辑简历，对话代写（SSE 流式），成稿可插入字段或存入补充资料 |

模型候选列表维护在 [`shared/providers.js`](shared/providers.js)。自定义接口需要提供 Base URL 和模型名。

## 🔒 数据与权限

**所有内容均保存在本地，不上云端，隐私保护杠杠滴！**

完整说明见[隐私政策](PRIVACY.md)。

## 许可证

[MIT](LICENSE) © xie-xyh
