# 原生前端美化硬性红线（严禁违反）

1. 技术栈红线：
   - 必须 100% 保持原生 HTML5 + CSS3 + JavaScript ES Modules。
   - 严禁引入 React/Vue/Vite/Webpack/Sass/PostCSS 等任何构建工具或 package.json。
   - 严禁引入 Tailwind Play CDN 或任何需要外网访问的第三方 UI 框架 CDN。

2. DOM 与 ES Modules 逻辑保护红线：
   - 修改 HTML 结构前，必须先全文检索 `js/` 目录下所有对该文件节点的引用（包括 `getElementById`、`querySelector`、`querySelectorAll`、`dataset`、`classList`、`closest`）。
   - 所有被 JS 绑定的 `id`、`name`、`data-*` 属性及功能性类名严禁删除或重命名。
   - 如需调整布局包裹层级，必须同步核查 `parentElement` / `children` / 事件委托逻辑是否受影响；严禁修改原有 API 请求路径、参数结构及业务校验逻辑。

3. 视觉与性能红线：
   - 所有颜色、字号、圆角、阴影、间距必须定义在 `02-tokens.css` 的 CSS 变量中，禁止组件内散落魔法数字与硬编码色值。
   - 严禁编造虚假的业务文案、统计数据、用户评价或修改原有功能入口。
   - 图标使用内联 SVG 或本地 SVG，字体优先采用系统现代无衬线字体栈（或本地化字体文件），确保内网/国内环境零阻塞加载。