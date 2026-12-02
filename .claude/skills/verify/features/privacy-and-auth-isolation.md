# 隐私权限与 R2 隔离

## What it is
Shizuku“默认全私密、按需公开”的权限边界：未登录访客无法窥见任何私密图片、个人备注或 OCR 文本；公开图墙检索严格隔离私密字段；取消公开后公开链接与公开副本立刻失效；已吊销的 API Token 立即丧失访问权限。

## Entry points
- 未登录访客访问 `/`（含 `GET /api/v1/public/wall?q=...&tag=...` 与 `GET /api/v1/public/collections`）、公开合集检索 `GET /api/v1/public/collections/<slug>?q=...&tag=...`、私密合集 `/c/<private-slug>`、私密单图 `/m/<private-id>` 与未知路径（直连服务端 `127.0.0.1:4190` 核验真实 HTTP 状态码）
- 管理员登录页 `/login` 与私库 4 路由 SPA 壳（`/login`、`/library`、`/library/collections/<slug>`、`/library/settings`）
- 带有 Bearer Token 的外部接口请求

## Observable behavior
- 新入库图片默认仅管理员可见；未登录直连服务端 `4190` 访问私密单图 `/m/<private-id>`、私密合集 `/c/<private-slug>` 或任意未知路径必须返回真实 `HTTP 404`（不被前端 SPA fallback 吞成 `200`）；生产模式下 4 条私库路由返回零私密数据 SPA 壳（`HTTP 200`）；未登录访问回收站或任意管理接口返回 `401`/`404`，绝不返回图片元信息。
- 公开列表、公开详情与公开检索响应中均完全不包含个人 `note`、`ocr_text`、`agent_summary` 与私有原件路径 `original_key`。
- 公开检索 `GET /api/v1/public/wall?q=...&tag=...` 与 `GET /api/v1/public/collections/<slug>?q=...&tag=...` 严格只查询有效公开图片的 `title` 与 `tags_text`：即便是已公开图片，使用仅存在于其私有 `note` 或 `ocr_text` 中的关键词发起公开搜索，也必须返回 0 条命中。
- 当一张私密图被加入公开合集时，它仅在该公开合集页与单图页对外可见且公开副本同步就绪（带 `Cache-Control: public, max-age=3600` 有界缓存）；当它移出公开合集或合集切回私密后，公开访问与源站直链立刻返回 `404` 且仅在公开副本删除成功后置 `public_synced = 0`。
- 在 `/library/settings` 吊销某个 API Token 后，使用该 Token 再次请求任意受保护接口立刻返回 `401`。

## How to verify
1. 以管理员身份上传一张带独特敏感 `note` 与 `ocr_text` 的测试图（保持默认私密），在未登录上下文直连服务端 `127.0.0.1:4190` 请求 `/m/<private-id>`、`/c/<private-slug>` 与未知路径验证真实 `404`，验证 4 条私库路由返回零私密数据 SPA 壳（`200`），并请求公开墙接口确认不可见且响应 JSON 不含任何敏感字段。
2. 将该图设为公开或加入公开合集，验证公开合集页可见、公开副本存在且响应不含 `note`/`ocr_text`；同时对 `/api/v1/public/wall` 与 `/api/v1/public/collections/<slug>` 调用 `?q=<敏感note词>` 与 `?q=<敏感ocr词>` 验证均返回空列表，而搜公开 `title`/`tag` 可正常命中；随后将其移出公开合集/切回私密，验证公开页立刻返回 `404` 且公开存储副本已删除。
3. 在 `/library/settings` 创建并吊销一个测试 API Token，验证吊销前可读、吊销后立刻返回 `401`。
