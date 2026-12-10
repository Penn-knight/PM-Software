# 任务附件加号间距对齐设计

## 目标

让任务中心任务详情中的附件“+”与前方“附件”文字的距离规则和缺陷管理缺陷详情一致。

## 实现方式

任务详情和缺陷详情已经使用相同的三列标题网格：

- 第一列为附件图标。
- 第二列为“附件”文字。
- 第三列为“+”按钮。
- 列间距均为 `8px`。

当前差异来自按钮在第三列中的定位：缺陷详情使用 `justify-self: center`，任务详情使用 `justify-self: end`。

本次只将任务详情 `.task-detail-attachment-add` 的 `justify-self` 从 `end` 改为 `center`，使两处采用相同的列内定位规则。

## 保留行为

- 两处按钮内部继续水平、垂直居中。
- 按钮尺寸继续为 26×26 像素。
- 任务详情只有“+”可以触发附件选择器。
- 上传、缩略图、预览、播放、下载和删除行为不变。
- 缺陷详情样式和交互不变。
- 评论区不变。

## 测试

- 任务详情 `.task-detail-attachment-add` 的最终 `justify-self` 必须为 `center`。
- 缺陷详情 `.bug-detail-add-attachment` 的最终 `justify-self` 继续为 `center`。
- 两处按钮继续保持 `display: grid`、`place-items: center` 和 26×26 像素尺寸。
- 任务与缺陷附件回归测试继续通过。
