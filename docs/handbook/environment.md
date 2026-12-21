# Environment variables

[Shared instructions](../../AGENTS.md) · [Feature guide](features.md)

Moved verbatim from CLAUDE.md on 2026-12-21. Read it when a task touches this area; the one-line rules are in AGENTS.md.

Copy `dashboard/.env.example` to `dashboard/.env.local`:

```
CARTRACK_AUTH=Basic ...           # Required: Cartrack REST API auth header
CARTRACK_COOKIE=CTSID=...        # Optional: session cookie for REST calls
CARTRACK_AUTH_UAT=Basic ...      # UAT environment equivalent
CARTRACK_COOKIE_UAT=...
CARTRACK_WEB_PASS=               # Required for JSON-RPC (route optimise, duplicate rejection)
CARTRACK_REJECT_PROXY_DRIVER_ID= # Driver UUID used to proxy-assign then reject duplicate jobs
GOONG_API_KEY=                   # Road distance API (goong.io); falls back to haversine if absent
ROUTE_OPTIMIZE_PILOT=            # Comma-separated driver UUIDs for route optimisation pilot
LABCENTER_EMAIL=                 # Labcenter API login (used by /api/customers POST to sync pick/drop locations)
LABCENTER_PASSWORD=              # Labcenter API password
LABCENTER_RECEPTIONIST_EMAIL=    # Separate receptionist account for /api/labcenter/client (client search in sales form)
LABCENTER_RECEPTIONIST_PASSWORD= # Password for receptionist account
LABCENTER_PHARMACIST_EMAIL=      # Pharmacy cash report (/pharmacy → Doanh thu), only if the receptionist login is refused; logs itself in again
LABCENTER_PHARMACIST_PASSWORD=
LABCENTER_PHARMACIST_TOKEN=      # Last resort for the same report: a pasted pharmacist token, expires 14 days after it was copied
LABCENTER_SALEOPS_EMAIL=         # Sale-ops account that CREATES Labcenter delivery requests (Điều chỉnh job → Sapoche, lib/sapoche-request.ts); delivery-admin may not. Unset = nothing sent
LABCENTER_SALEOPS_PASSWORD=
LABCENTER_WEBHOOK_SECRET=        # Bearer secret Labcenter sends to /api/labcenter/failed-jobs (closed while unset)
LABCENTER_FAIL_ZALO_CHAT_ID=     # Optional: Zalo group for failed outsource deliveries (lib/labcenter-failed.ts); unset = the admin group. The admin bot must be in it
SMART_RECHECK=                   # Smart re-check (lib/smart-recheck.ts): unset = LIVE, moves jobs on its own ("RECHECK chuyển" lines + 14-day list smart:recheck:log:<env>:<date>, no supervisor step); "log" = log-only, "off" = disabled
MISA_OPEN_CLIENT_ID=             # MISA Chấm công open API "Mã kết nối": one-tap punches → MISA raw check-ins (lib/misa-open.ts); unset = off
MISA_OPEN_SECRET=                # its "Khóa bảo mật" (x-token = Base64 HMAC-SHA256 of x-transactionid)
MISA_CHROMIUM_PATH=              # Local dev only: a Chrome/headless-shell exe for the MISA browser (the server build is Linux-only). Unset on Vercel
```
