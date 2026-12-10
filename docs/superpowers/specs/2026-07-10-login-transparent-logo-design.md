# 登录页透明 Logo 设计

## 目标

消除完整 Q-FORGE Logo 图片自带的白色背景，使 Logo 区域与半透明登录卡片保持同一底色。

## 方案

- 以现有完整 Logo 图片为唯一来源，保留蓝色图形、黑色英文和中文文字、比例与清晰度。
- 将图片中的白色底图转换为透明区域；Logo 内部原本为白色的留白也透出登录卡片底色。
- 新增透明 PNG 资源，不覆盖原始 `qforge-project-management-logo.png`。
- 登录页改为引用透明资源，并移除不再需要的 `mix-blend-mode` 样式。

## 范围与验证

- 修改 `frontend/assets/` 中的登录页 Logo 资源。
- 修改 `frontend/index.html` 的 Logo 图片引用。
- 修改 `frontend/styles-v2.css`，恢复普通图像合成模式。
- 修改登录页静态测试，校验透明资源路径和无混合模式规则。
- 不修改认证、表单、Canvas 动效或其他页面。
