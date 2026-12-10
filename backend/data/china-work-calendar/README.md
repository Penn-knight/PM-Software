# 中国工作日历官方清单

每个年度 JSON 只能依据中国政府网公布的国务院办公厅年度节假日通知人工复核后提交。同步命令不会抓取网页，也不会推断官方未列出的调休日期。

## 2026

- 官方通知：[国务院办公厅关于2026年部分节假日安排的通知](https://www.gov.cn/zhengce/content/202511/content_7047090.htm)
- 发文字号：`国办发明电〔2025〕7号`
- 政府信息公开索引号：`000014349/2025-00087`
- 成文日期：2025-11-04

`holidays` 逐日列出通知中的放假区间，`workdays` 逐日列出通知明确要求上班的周末日期。管理员覆盖不属于官方清单，导入时会保留。

## 使用

```text
go run ./cmd/sync-work-calendar -file ./data/china-work-calendar/2026.json -dsn "<mysql-dsn>" -dry-run
```

去掉 `-dry-run` 才会写入数据库。命令只输出 `add/update/unchanged` 计数，不输出 DSN。
