# 缺陷列表间距统一实施计划

**目标：** 仅将缺陷列表的顶部间距，以及标题区与表格的连接方式，对齐项目管理页的统一框架。

1. 先为缺陷页的内容框、面板内边距、标题底部间距和表格边框补充静态回归测试。
2. 在 `frontend/styles-ui-system.css` 中新增只作用于 `data-active-view="bugs"` 的规则，复用项目管理页的平铺样式。
3. 运行 `node --test frontend\\tests\\ui-design-system.test.mjs` 验证全部测试通过。
