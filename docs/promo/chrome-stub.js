/* 截图专用：无头 Chrome 里跑 options 页前的 chrome.* 桩
   ?case=api    → 截 API 配置区（页面顶部）
   ?case=resume → 截简历预览区（滚动到 sec-resume） */
(() => {
  const CASE = new URLSearchParams(location.search).get('case') || 'api';

  const RESUME_MD = [
    '# 林清',
    '',
    '138-0000-0000 ｜ linqing@example.com ｜ 上海',
    '',
    '## 教育经历',
    '',
    '**复旦大学 · 计算机科学与技术（本科）** 2018.09 – 2022.06',
    '',
    '- 主修课程：数据结构、操作系统、计算机网络',
    '- 校级一等奖学金（2020）',
    '',
    '## 工作/实习经历',
    '',
    '**某科技公司 · 前端开发实习生** 2021.06 – 2021.12',
    '',
    '- 参与招聘系统前端重构，负责表单模块性能优化，首屏耗时下降 38%',
    '- 基于 React + TypeScript 实现动态表单渲染引擎，覆盖 20+ 字段类型',
    '',
    '## 项目经历',
    '',
    '**校园二手交易平台（全栈）** 2020.09 – 2021.03',
    '',
    '- 独立完成前后端设计与部署，日活峰值 2000+',
    '- 使用 React / Node.js / PostgreSQL',
    '',
    '## 技能',
    '',
    '- 前端：React、Vue、TypeScript、Vite',
    '- 其他：Node.js、Python、Git',
  ].join('\n');

  const DATA = {
    provider: 'deepseek',
    apiKeys: { deepseek: 'sk-demo-screenshot-not-a-real-key' },
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
    resumeMd: RESUME_MD,
    extraInstructions: '期望薪资填「面议」',
    profileNotes: '',
  };

  window.chrome = {
    storage: {
      local: {
        get: async keys => {
          if (typeof keys === 'string') return { [keys]: DATA[keys] };
          if (Array.isArray(keys)) return Object.fromEntries(keys.filter(k => k in DATA).map(k => [k, DATA[k]]));
          return { ...DATA };
        },
        set: async () => {},
        remove: async () => {},
      },
      onChanged: { addListener() {} },
    },
    runtime: { getManifest: () => ({ version: '0.10.1' }), id: 'ob-screenshot-preview' },
    permissions: { contains: async () => true, request: async () => true },
  };

  if (CASE === 'resume') {
    window.addEventListener('load', () => {
      setTimeout(() => {
        const api = document.getElementById('sec-api');
        if (api) api.style.display = 'none'; // 截图构图：简历区置顶，不滚动
      }, 600);
    });
  }
})();
