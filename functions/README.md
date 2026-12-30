# Cloudflare Pages Functions (`functions/`)

Serverless HTTP routes deployed automatically alongside [docs/](../docs/README.md) on **Cloudflare Pages** (see [wrangler.jsonc](../wrangler.jsonc)).

> **中文导览**：本目录为 Cloudflare Pages 约定的边缘 API 路由根目录，保留在仓库顶层以兼容线上无服务器部署。

## Endpoints

| Route file | Purpose |
| --- | --- |
| `api/visits.js` | Privacy-preserving daily visit and Zotero lookup aggregation with CORS allowlisting and IP-hash deduplication |
| `api/downloads.js` | Anonymous download counter for the Zotero plugin package |
| `api/stars.js` | Lightweight star counter endpoint |
| `api/subscribe.js`, `api/unsubscribe.js`, `api/subscribe-stats.js` | Release notification subscription management backed by `SUBSCRIBERS_KV` |
| `api/feedback.js` | User feedback relay |
| `downloads/_middleware.js` | Download tracking middleware for `/downloads/3d-brain-zotero.xpi` |

Shared storage and statistics helpers live in [lib/](../lib/).
