# prox — Persistent Session Routing & ClickHouse Observability Dashboard

This fork rebuilds the management dashboard as **`prox`**, a dark-only operational UI paired with the matching [CLIProxyAPI backend fork](https://github.com/codewithsam110g/CLIProxyAPI). Frontend base: `fe2963330f32a933f562282165f62ae52cf57145`.

## Key Views

- **Live (`/`, `/live`):** Dual-window quota burn-rate & exhaustion runway cards for each account (5-hour and weekly 7d curves inlaid on the same normalized timeline, clickable slim secondary bar with reserve mark and reset countdown, automatic weekly bottleneck elevation, Refresh/Drain/Configure actions), read-only synced Antigravity quota pools (`agy_sync`), and active conversations with inline Move modal, subagent nesting, device/user labels, and real-time SSE updates.
- **Logs (`/logs`):** Conversations-first ClickHouse workbench (`Conversations` default tab, `Requests`, and `Quota & Moves`), full-width tables, Project/User/Model/Account/Source filters (`All` / `Live` / `Backfill` / `T3 / Local`), a 920px Conversation Thread modal, a 900px Turn Inspector modal (prompts, thinking, tool calls, attempts, route events, raw JSON), and authenticated SSE live tail.
- **Stats (`/stats`):** Disjoint token accounting (uncached input, cache read, cache write, output/reasoning), API-equivalent value and cache savings with editable $/1M reference rates, strict `Local ($0)` treatment for OpenCode/local models, 14-day burn chart, and Model / Project / Account / Users & Tailscale IP rankings.
- **Accounts (`/accounts`):** Provider accounts with per-account routing modal (`excluded_models`, `priority`, `weight`, `prefix`, `proxy_url`, `note`, portal display label), OAuth connect/upload, API keys & device/client label editor (`/v8/management/client-labels`), and PORTAL-01 viewer administration.
- **Config (`/config`):** ClickHouse health, disk headroom, 128 MiB queue memory, gap counters, per-table ClickHouse storage breakdown (`/observability/history/storage`), Models & Aliases, and CodeMirror YAML editor.
- **Sign-in & Viewer Portal:** Owner (management key) and read-only Portal Viewer sign-in; viewer sessions render exclusively `ProxViewerPortal` (`GET /portal/status`, `GET /portal/session`, `POST /portal/logout`) and are blocked from all owner endpoints.

## Build & Verify

Build with Bun 1.3.14:

```bash
bun install --frozen-lockfile
bun run verify
```

Copy `dist/index.html` (~996 KB single-file bundle) to the backend's static directory as `management.html` and disable automatic panel updates.
