# AGENTS.md

Procurement system (PR -> RFQ -> PO -> GRN -> MR/evaluasi, plus stock control). Laravel 13 / MySQL 8.4 backend with a Vite + vanilla-JS SPA frontend. UI text, API errors, and domain labels are Indonesian - keep new strings Indonesian. This workspace is not a git repo.

## Commands
- Setup: `composer setup` (composer install, copy `.env`, `key:generate`, `migrate --force`, `npm install --ignore-scripts`, `npm run build`).
- Dev: `composer dev` = `php artisan dev` (Laravel dev runner: `artisan serve` + queue listener + log tail + `npm run dev` Vite, multiplexed). Or run `npm run dev` and `php artisan serve --host=127.0.0.1 --port=8000` separately. `.env` may point `APP_URL` at `http://procurement.test` while `.env.example` uses `localhost:8000`; use `127.0.0.1:8000` unless the local host resolves. Health: `/api/health` (also `/up`).
- Tests: `php artisan test --compact`; narrow with `--filter=TestName` or a file path (e.g. `php artisan test --compact tests/Feature/ProcurementFlowTest.php`). `composer test` clears config then runs tests. `vendor/bin/phpunit` accepts the same args. `phpunit.xml` forces in-memory SQLite (not MySQL), so migrations/raw SQL must stay SQLite-compatible too. Feature tests: `tests/Feature/SmokeApiTest.php`, `tests/Feature/ProcurementFlowTest.php` (E2E PR→RFQ→PO→GRN→stok→MR + guard sisa qty PR).
- Format changed PHP: `vendor/bin/pint --dirty --format agent`.
- Frontend build: `npm run build` (or `npm run dev`). `package.json` calls Vite via `node node_modules/vite/bin/vite.js` (not the `.bin` shim) because the local shim can fall through to `node.exe` on this Mac; keep that workaround unless the shim is regenerated healthy.
- Runtime: `composer.json` requires PHP `^8.3`; on this Mac Herd provides `php`/`composer`. If a command fails with "Composer detected issues in your platform", it is a PHP/vendor mismatch - run with the matching PHP binary, never edit `vendor/composer/platform_check.php`. Node/npm work fine.

## Architecture
- Frontend: one large vanilla-JS SPA in `resources/js/app.js` (~300 KB, thousands of lines) plus `resources/css/app.css`, loaded by `resources/views/app.blade.php` via `@vite`. No framework or component files: grep for a section or `render*` function instead of reading the whole file. `resources/js/{core,master,transactions,reports}.js` are unreferenced legacy copies - do not edit them. `public/build` is gitignored build output: after JS/CSS changes run `npm run build` (or keep Vite dev running), otherwise the UI serves stale assets or fails with "Unable to locate file in Vite manifest".
- Routing: `routes/web.php` catch-all returns `view('app')` for non-API paths. The SPA uses History API paths (/dashboard, /master, /pr, /rfq, /po, /penerimaan, /stok, /mr, /evaluasi, /laporan, /sistem, /pengaturan), not hash routes.
- API: `routes/api.php` is the whole backend (~3400+ lines, ~150 routes), mostly inline closures. All business routes are in one group behind the `api.token` alias (`bootstrap/app.php`). Auth is a custom HS256 JWT (`app/Support/Jwt.php`, `app/Http/Middleware/ApiTokenAuth.php`): Bearer header or `?token=`; the SPA uses `?token=` for `<img>` URLs (avatar, company logo, attachments). Login is in `app/Http/Controllers/Api/AuthController.php`, throttled `10,1`. Public (no auth): `/api/health`, `/api/public/branding`, `/api/public/company-logo` (login page branding).
- Conventions: there are no Form Requests, Policies, or API Resources - validation, RBAC, and JSON responses are inline in the route closures. Follow that pattern instead of introducing layers. Models in `app/Models/` are thin.
- Shared helpers: `app/Support/{Api,Reports,Xlsx,Jwt}.php` (permissions, settings, audit, notifications, numbering, uploads, QR, WhatsApp; report definitions/run; XLSX export; JWT verify).
- Simple masters use generic CRUD in `routes/api.php` (`vendor-types/categories`, `procurement-categories`, `departments`, `doc-types`, `uom-units`, `payment-terms`); add new master by extending `$simpleMasters` + UI master config.

## Database
- MySQL 8.4, database `procurement`, user `proc`/`proc` (see `.env.example`). Tests use in-memory SQLite, so raw SQL must still be MySQL-compatible (no `strftime`; use query-builder helpers such as `whereYear`).
- Local MySQL is not assumed to be running as an OS service; start `mysqld` manually before using the real DB. Back up with `mysqldump` (the DB is not a repo file).
- Schema changes: add a new migration and run `php artisan migrate`. The DB holds live/sample data: never `migrate:fresh`, `db:seed`, or other destructive resets unless explicitly requested on a throwaway DB.
- Uploads are stored in `storage/app/uploads/<subdir>/` and served through authenticated endpoints; validate type/size server-side.

## Domain / RBAC (verified in routes/api.php)
- Roles: SUPER_ADMIN, REQUESTER, BUYER (Purchasing/monitor PR), MANAGER, WAREHOUSE, DIRECTION.
- Permissions: `Api::perm($r, module, action)`; defaults in `Api::defaultPermissions()`/`permissionMatrix()` (DB settings override, merged with defaults for missing modules/actions). New module/action: add it to the defaults.
- PR: REQUESTER creates; MANAGER approves/rejects (self-approval/rejection blocked except SUPER_ADMIN). BUYER monitors; REQUESTER is scoped to own PRs and can only see related PO status.
- PO: buyer creates/submits; Manager approves with a mandatory note; above `approval.manager_limit` it escalates to "Menunggu Persetujuan Direksi" (DIRECTION approves). Cancel = BUYER or SUPER_ADMIN with mandatory reason; delete = SUPER_ADMIN only. **PO wajib punya referensi PR dan RFQ** (backend memvalidasi `rfq_id` valid dan `pr_ids` termasuk PR di RFQ tsb). A PO can reference multiple PRs (`pr_ids`); PR bisa di-split ke beberapa PO. `po_items.pr_item_id` menyimpan jejak item PR; backend memvalidasi **sisa qty PR (ledger lintas PO aktif)** saat create/update/submit/update-items/from-RFQ agar tidak over-PO. PR completion direcompute dari semua PO terkait.
- GRN: create saves as Pending; approving posts stock IN and closes the GRN (`Closed`; legacy `Approved` is treated as posted). Approved/Closed GRNs cannot be edited; Pending GRNs can be edited. Deleting a posted GRN reverses stock OUT; deleting a pending one does not. GRN item qty is editable by receiver; if received qty < remaining, `shortage_reason` per item is required.
- MR issues stock OUT from a warehouse; stock must never go negative. Stock opname schedules are stored in `stock_opnames` and the scheduled date is free-form (any date). Stock opname dapat dikelola SUPER_ADMIN/WAREHOUSE; master gudang (tambah/ubah/hapus) hanya SUPER_ADMIN (UI stok menampilkan aksi terkunci untuk role lain).
- WAREHOUSE role: dashboard adalah tampilan antrean saja (PO siap diterima/parsial + GRN pending) tanpa harga; endpoint PO list/detail menghilangkan field harga untuk WAREHOUSE, dan UI PO/tracking stok menyembunyikan harga/aksi cetak untuk WAREHOUSE.
- Evaluation: criteria weights must sum to 100%; scores are 1..5; grade A >= 85, B >= 70, C >= 55, else D.
- Keep report/PDF/print templates in sync with settings/company profile (`companyInfo` in the SPA), including signers, QR, "Dicetak oleh", and timestamp behavior.

## Repo notes
- No CI workflows. `README.md` is stock Laravel boilerplate. The tree contains macOS AppleDouble `._*` files - ignore them.
- `opencode.json` enables the Laravel Boost MCP (`php artisan boost:mcp`); `boost.json` lists enabled skills. `CLAUDE.md` holds Boost/Herd guidelines and generic Laravel rules; domain skills live in `.claude/skills/` and `.agents/skills/`. This file is the repo-specific source of truth.
- Demo login accounts are hardcoded in `DEMO_ACCOUNTS` (`resources/js/app.js`) and only work if matching users exist in the DB. `DatabaseSeeder` seeds sample users (including `admin@proc.local`, `buyer@proc.local`, `manager@proc.local`, `gudang@proc.local`, `direksi@proc.local`) with its own passwords; it does not create every demo-listed account and may overwrite passwords for emails it does seed.
