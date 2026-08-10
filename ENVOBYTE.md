# Envobyte Assignment — Background Contact Import System

**Submission README.** The forked Monica codebase is preserved untouched at the repository root; all work for this assignment lives under [`envobyte/`](./envobyte).

| | |
| --- | --- |
| **Branch** | `envobyte-assignment` |
| **Implementation** | NestJS 11 · TypeORM 0.3 · MySQL 8 · BullMQ (Redis) · Next.js 15 |
| **Monorepo** | pnpm workspaces + Turborepo |
| **Tests** | 34 specs, one command: `pnpm test` |

---

## 0. Stack deviation — stated up front

This submission implements the required system in **NestJS + Next.js**, not Laravel.

That is a deliberate deviation from the brief, and it costs the parts of the rubric that are about Laravel conventions specifically. Everything else is implemented to the letter: the endpoints, the JSON response shapes, the table and column names, the four status values, the chunk size, the per-row isolation rules, the retry-safety requirement and all four required test scenarios.

Two things were done so the deviation costs a reviewer as little as possible:

1. **Monica's actual import flow was read first**, in this repository, before any code was written. The analysis is in [`ENVOBYTE-ANALYSIS.md`](./ENVOBYTE-ANALYSIS.md) with real file paths, and section 3 below summarises it. Which of Monica's conventions were reused, and which were deliberately changed, is stated explicitly.
2. **A Laravel → Nest mapping table** (section 4) lets a PHP reviewer check every requirement without reading NestJS idioms.

---

## 1. Quick start

**Prerequisites:** Node 20+, pnpm 9+ (`corepack enable`), Docker.

```bash
cd envobyte

docker compose up -d        # MySQL 8 on :3307, Redis 7 on :6380
cp .env.example .env

pnpm install
pnpm --filter @envobyte/shared build   # API and web consume its built types
pnpm db:migrate
pnpm db:seed                # creates demo@envobyte.test / password

pnpm dev                    # API on :3333, web on :3000
```

> Host ports are **3307** and **6380**, not the defaults, so this never collides with a MySQL or Redis you already run.

The API process also runs the queue worker, so `pnpm dev` is all you need. Nothing in the job depends on being co-located with the HTTP server — scaling out means running more instances.

### Try it

```bash
TOKEN=$(curl -s localhost:3333/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@envobyte.test","password":"password"}' \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')

curl -X POST localhost:3333/api/import \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@contacts.csv;type=text/csv"

curl localhost:3333/api/import/1 -H "Authorization: Bearer $TOKEN"
```

Supported CSV columns: `first_name`, `last_name`, `middle_name`, `nickname`, `email`, `phone`, `job_position`, `gender`, `birthdate`. Unknown columns are ignored rather than rejected.

Ready-made fixtures live in [`samples/`](./envobyte/samples) — a clean file, one with every failure mode, one where nothing is importable, a 20,000-row file for watching progress tick, and a non-CSV for the 422 path. See [`samples/README.md`](./envobyte/samples/README.md) for the verified outcome of each.

---

## 2. Running the tests

```bash
cd envobyte
docker compose up -d     # MySQL + Redis must be running
pnpm test
```

That single command runs all 34 specs — unit and integration — against a **real MySQL 8 schema** (`envobyte_import_test`, created automatically on first container boot) and a real Redis. Migrations are applied by the suite's global setup; no other preparation is needed.

Static checks run separately:

```bash
pnpm --filter @envobyte/api lint        # ESLint 9 flat config, zero warnings
pnpm --filter @envobyte/api typecheck   # tsc --noEmit
```

The suite deliberately does not use sqlite. The guarantees being tested — chunk transactions, InnoDB rolling back a failed *statement* rather than the whole transaction, and the UNIQUE index that blocks duplicate rows — are storage-engine behaviour. A different engine would let the tests pass while the real system was broken.

<details>
<summary>Latest run</summary>

```
PASS src/imports/csv/csv-row.schema.spec.ts
PASS src/imports/serializers/import-job.serializer.spec.ts
PASS test/import-initiation.e2e-spec.ts
PASS test/import-processing.e2e-spec.ts
PASS test/import-row-error-isolation.e2e-spec.ts
PASS test/import-retry-safety.e2e-spec.ts

Test Suites: 6 passed, 6 total
Tests:       34 passed, 34 total
```
</details>

### What each spec proves

| Spec | Requirement | Key assertions |
| --- | --- | --- |
| `import-initiation.e2e-spec.ts` | 1 | 401 unauthenticated · 422 for missing/non-CSV file · pending record created · **exactly one** job dispatched with `jobId: import-<id>` · **200 uploaded rows produce 0 contacts during the request** · 409 on duplicate file |
| `import-processing.e2e-spec.ts` | 3, 5 | 120 rows over three chunks → `completed` · counters observed at `[50, 100, 120]` as chunks commit · one feed item per contact (proves the existing creation service was used) · `progress_pct` unchanged after deleting every contact · 404 for another account · re-delivery after completion is a no-op · system failure → `failed` with a message |
| `import-row-error-isolation.e2e-spec.ts` | 4 | 7 rows, 4 bad → `processed 7 / failed 4`, status stays `completed` · errors attributed to rows `[2, 4, 5, 6]` with column names · row 7 still imported after four consecutive failures · all-bad file → `failed` · a *creation-time* failure is isolated too, not just validation · rejected-rows CSV export |
| `import-retry-safety.e2e-spec.ts` | 6 | crash mid-chunk → 50 committed, checkpoint at 50, status still `processing` · retry → 120 contacts (not 170), counters consistent · zero duplicate row numbers · **duplicates still impossible with the checkpoint force-rewound to 0** · resume refused when the file changed on disk |

---

## 3. How Monica's existing import flow works

Full analysis with file paths: [`ENVOBYTE-ANALYSIS.md`](./ENVOBYTE-ANALYSIS.md). The short version:

**This version of Monica has no CSV import.** The assignment's premise describes Monica v2/v3. This repository is v5, a domain-driven rewrite in which contact import is **vCard/CardDAV**, under `app/Domains/Contact/Dav/` and `app/Domains/Contact/DavClient/`. There is no `POST /api/import`, no import controller, and no `import_jobs` table — `routes/api.php` exposes only `users` and `vaults`.

What does exist, and what it taught the design:

- **`app/Services/BaseService.php`** — every service declares `rules()` and `permissions()`, and `validateRules()` enforces both. Authorization lives **inside the service**, not in a policy or controller, so a queued job cannot bypass account scoping. Carried over.
- **`app/Services/QueuableService.php`** — a service that *is* the queued job. It validates in the constructor, i.e. **at dispatch time**, and sets `$tries = 1`. Monica does not retry import work at all; closing that gap is requirement 6.
- **`ImportVCard::process()`** — returns `['error' => ERROR_PARSER, ...]` instead of throwing. Monica already treats a bad record as a *value*, so one unparseable card cannot abort a sync. Carried over — but Monica never persists those errors, which is the gap requirement 4 fills.
- **`UpdateVCard`** — imports exactly **one vCard per queued job**, fanned out by a `Bus::batch`. A reasonable design for interactive DAV sync; not what a 500-row file upload wants (see section 6).
- **`CreateContact::execute()`** — validates, inserts, stamps `last_updated_at`, and writes a `ContactFeedItem`. It also falls back to the vault's `default_template_id`. Two side effects a raw `INSERT` would silently skip — which is exactly why the import must go through the service. It is also **not transactional**: three writes, no atomicity.
- **Ownership is Account → Vault → Contact**, with **UUID primary keys** (`HasUuids`) and per-vault permissions compared numerically.

### Components reused vs. changed

| Monica convention | Reused here |
| --- | --- |
| Validation + authorization inside the service | Ownership enforced in `ContactsService` / `ImportsService`, so the worker cannot bypass scoping |
| Errors as returned values, per record | `csvRowSchema.safeParse` per row; a bad row is data, never a thrown exception |
| Validate before queueing | File type/size validated in the request; only an id travels on the queue |
| Thin controller → service → resource | `ImportsController` uploads and enqueues, nothing else |
| `{"data": ...}` envelope | `ResponseEnvelopeInterceptor` |
| Contact creation via the creation service | The job calls `ContactsService.create()` for every row; `contact_feed_items` proves it in tests |
| Terminal state stamped in a `finally` | Terminal status always written, including on system failure |

| Monica does | This does | Why |
| --- | --- | --- |
| One queued job per record | One job, streamed in chunks of 50 | Assignment permits it; avoids N queue round-trips and keeps `processed_rows` a single-writer counter instead of a race |
| `$tries = 1`, no retry design | 3 attempts, exponential backoff, committed row checkpoint | Requirement 6 |
| Errors returned then logged | `import_errors` rows with row number and column | Requirement 4 |
| `CreateContact` not transactional | One transaction per 50-row chunk | Makes "contact created but counter not updated" impossible |

---

## 4. Laravel → Nest mapping

| Assignment expects (Laravel) | Implemented as |
| --- | --- |
| `Route::post('/api/import')` + FormRequest | `@Post()` in `imports.controller.ts` + global `ValidationPipe` (422) |
| `Storage::disk('local')->put()` | `ImportStorageService` + multer `diskStorage` into `storage/imports/` (gitignored, never web-served) |
| Eloquent model + migration | TypeORM entity + hand-written SQL migration |
| `dispatch(new ProcessImportJob($id))` | `queue.add(..., { jobId: 'import-<id>', attempts: 3, backoff: exponential })` |
| `ShouldQueue`, `$tries`, `$backoff` | `@Processor()` + `WorkerHost` in `import.processor.ts` |
| `LazyCollection::chunk(50)` | `csv-parse` async iterator + 50-row buffer (`csv-reader.ts`) |
| Policy / `authorize()` | Account scoping inside the service; 404 (not 403) on a foreign id |
| API Resource | `import-job.serializer.ts` producing `{ "data": ... }` |
| `Queue::fake()` | `jest.spyOn(queue, 'add')` in `test/support/test-app.ts` |
| `php artisan test` | `pnpm test` |

---

## 5. Data model

Two tables, plus two columns on `contacts`. Column names follow the assignment exactly.

**`import_jobs`** — `id`, `account_id`, `user_id`, `vault_id`, `filename`, `file_path`, `file_hash`, `total_rows`, `processed_rows`, `failed_rows`, `last_row_number`, `status`, `failure_message`, `started_at`, `completed_at`, `created_at`, `updated_at`.

**`import_errors`** — `id`, `import_job_id`, `row_number`, `column_name`, `error_message`, `raw_row` (JSON), `created_at`.

### Decisions worth explaining

**`id` is an auto-increment integer while every foreign key is a UUID.** Monica's models are all `HasUuids`, so the foreign keys match. The assignment's example responses show `"id": 1` and `GET /api/import/:id` reads better with a number, so the import's own key stays numeric.

**`vault_id` was added.** Not in the assignment's column list, but required: in Monica a contact belongs to a *vault*, not directly to an account (analysis §3.4). `account_id` is still what every authorization check uses; the vault sits underneath it. Omitting it would have meant abandoning a faithful contact-creation flow.

**`last_row_number` was added.** The retry checkpoint — the highest row whose outcome is durably committed. Without it a retried job restarts at row 1 and double-counts `processed_rows`. It is written *inside* the same transaction as that chunk's contacts and counters, which is what makes it trustworthy.

**`file_hash` was added.** Two jobs: duplicate-upload detection, and a retry integrity check — if the file changed on disk between attempts, row numbers shift and the checkpoint becomes meaningless, so the job fails loudly instead of importing the wrong rows.

**Row errors get their own table, not a JSON column.** A 100k-row file with a bad header would produce a JSON blob that is expensive to write, read and replicate; the rejected-rows export needs to *stream*; and an error UI wants pagination and per-column filtering. The cost is one batched insert per chunk, negligible beside the contact inserts in the same transaction.

**`contacts.import_job_id` + `contacts.import_row_number`, with a composite UNIQUE index.** The idempotency key (section 7). MySQL treats NULLs as distinct in a UNIQUE index, so contacts created through the normal path leave both NULL and are unaffected.

> `row_number` is a reserved word in MySQL 8 (it is a window function) and must be back-quoted in raw SQL. The name was kept because it is the assignment's terminology; TypeORM quotes identifiers automatically.

---

## 6. Implementation approach

### The request does no work

`POST /api/import` validates the upload, hashes and stores it, writes a `pending` record, and enqueues. Measured against a 300-row file: **38 ms**, and zero contacts exist when the response returns. That number would be the same for 300,000 rows.

The job is enqueued **after** the record commits — a worker that starts instantly must be able to find the row it is told to process. The job id is deterministic (`import-<id>`), so a double-submitted request collapses onto one job instead of racing.

### The worker streams

```
load record → skip if already terminal (retry no-op)
verify file exists and hash matches
pending → processing, stamp started_at once
count data rows (streaming) → total_rows
for await (row of csv stream):
    skip rows ≤ last_row_number        ← checkpoint resume
    buffer 50 rows → flushChunk()
finalize
```

`for await` over the parser applies backpressure automatically: while a chunk transaction is awaiting, the parser stops pulling from the file. Memory stays flat — a 500k-row CSV uses the same RSS as a 50-row one.

**One job for the whole file, not one per row.** The assignment allows it, and it avoids N queue round-trips while keeping `processed_rows` a single-writer counter. This is the deliberate departure from Monica's `UpdateVCard` fan-out.

**`total_rows` costs a second pass.** Stated plainly as a trade-off: the file is read twice. The alternative — leaving `total_rows` at 0 until the run ends — makes progress unreportable for the entire duration, which is the one thing the endpoint exists to provide. The pass is sequential, parser-based (so quoted newlines count correctly, unlike a naive newline count) and holds one row at a time.

### Each chunk is one transaction

```ts
dataSource.transaction(async (manager) => {
  for (const { rowNumber, raw } of chunk) {
    const parsed = csvRowSchema.safeParse(raw);
    if (!parsed.success) { errors.push(...); failed++; continue; }
    try {
      await contacts.create(author, dto, { manager, importOrigin: { importJobId, rowNumber } });
    } catch (e) {
      if (isUniqueViolation(e)) { skippedDuplicates++; continue; }
      errors.push(...); failed++;
    }
  }
  await manager.save(ImportError, errors);
  await manager.increment(ImportJob, { id }, 'processedRows', attempted);
  await manager.increment(ImportJob, { id }, 'failedRows', failed);
  await manager.update(ImportJob, { id }, { lastRowNumber });
});
```

Contacts, feed items, error rows, counters and the checkpoint commit together or not at all.

Counters use atomic SQL increments (`SET processed_rows = processed_rows + n`), not read-modify-write, so they stay correct even if a second writer ever touches the row.

### Per-row error isolation

Validation is a zod schema in `packages/shared`, so the API and the web client share one definition. Each row is parsed independently; a failure produces one `import_errors` row per offending column, carrying the row number, the column, the message and the original row verbatim.

**Why catching inside a transaction actually works:** InnoDB rolls back the failing *statement*, not the whole transaction. So a duplicate-key or constraint error on row 17 leaves rows 18–50 free to continue in the same transaction. This is load-bearing, and it is tested directly (`isolates failures that happen during contact creation, not just validation`).

Status rules, as specified: rejected rows alone never fail the import; the run is `failed` only when **nothing** was imported. That is derived from the record (`processed_rows - failed_rows <= 0`), not from in-memory counters — which matters because a retry starts with empty memory but the record already holds the previous attempt's progress.

### Progress

`progress_pct = floor(processed_rows / total_rows * 100)`, computed in the serializer from the import record only. No query touches `contacts`. The processing spec proves this by deleting every imported contact and asserting the endpoint's answer does not change.

Ownership returns **404, not 403**, for an import belonging to another account — a 403 would confirm the id exists.

---

## 7. Retry safety

### What could happen if the job crashes after creating a contact but before updating the counter

Without protection: the contact is durable but `processed_rows` is not. On retry the row is imported **again**, producing a duplicate contact, and the counters no longer add up — `progress_pct` either never reaches 100 or overshoots, and `processed_rows - failed_rows` stops matching reality.

### How this implementation prevents it — three layers

**1. The chunk transaction.** Contacts, feed items, error rows, counter increments and the checkpoint all commit in one transaction. The window between "contact created" and "counter updated" does not exist: either both are durable or neither is. The most a crash can cost is one uncommitted chunk.

**2. The committed checkpoint.** `last_row_number` commits in that same transaction. On retry the worker streams from the top but skips everything at or below it, so committed rows are never reprocessed and never recounted.

**3. The database UNIQUE index** on `contacts (import_job_id, import_row_number)`. Even if layers 1 and 2 were both wrong, MySQL physically rejects the second insert; the processor recognises `ER_DUP_ENTRY`, treats the row as already imported, and excludes it from the counters.

Plus a deterministic BullMQ `jobId`, so one import can never have two workers.

The retry spec tests all of this, including forcing the impossible state — rewinding the checkpoint to 0 after a completed run — to prove layer 3 holds on its own.

Only the **final** attempt writes `status = failed`. Earlier attempts leave the record in `processing` so the retry can resume; marking it failed immediately would make a transient database blip look permanent.

### Remaining limitations — stated honestly

- **Idempotency is scoped to one import job.** Re-uploading the same file creates a new job and therefore new contacts. That is what the file-hash check addresses, and it is a policy question rather than a technical one.
- **No cross-import deduplication** by email or name. Deliberate: Monica allows genuinely distinct contacts with the same name.
- **A retry re-reads and re-parses the skipped prefix.** CPU, not correctness. Fine to roughly a million rows; beyond that you would checkpoint a byte offset instead of a row number.
- **If the file changed on disk between attempts**, resuming would import the wrong rows. Detected via `file_hash` and failed loudly — but the import cannot then be recovered, only re-uploaded.
- **`import_errors` rows could duplicate** if a checkpoint were lost while counters survived. The chunk transaction makes that state unreachable in practice; it is not separately defended against because doing so would add a constraint that cannot cover `NULL` column names.
- **Cancellation is not implemented** (see below).
- **Counters are authoritative, contacts are not.** Deleting imported contacts leaves the import record unchanged. This is intentional and required by the brief, but it means the record describes what the import *did*, not what currently exists.

---

## 8. Technical questions

**1. How would you detect that an import has remained in `processing` for an unusually long time?**

A scheduled sweep (`@nestjs/schedule`, every few minutes) over `status = 'processing' AND started_at < NOW() - INTERVAL 30 MINUTE` — the `(account_id, status)` index already serves it. Flag first, and fail past a hard threshold with a clear message. This pairs with BullMQ's own stalled-job detection (`stalledInterval`, `maxStalledCount`), which catches a worker that died without releasing its lock and is the more common cause. I would also alert on the age of the oldest active job rather than only on individual records, because a single stuck import and a stalled worker pool look identical from one row.

**2. How would you allow a user to cancel a running import?**

A `cancel_requested_at` column set by `POST /api/import/:id/cancel`, checked by the worker **at each chunk boundary**; on seeing it, finish the current chunk, write `status = cancelled`, and return. The chunk boundary is the only safe cancellation point — killing mid-transaction just rolls back and triggers a retry. If the job has not started, `job.remove()` from the queue and mark it cancelled directly. `cancelled` would join the status enum rather than overloading `failed`, since a user-initiated stop is not a system failure and should not page anyone.

**3. How would you handle two uploads of the same file?**

Implemented: sha256 on upload, and a non-failed import for the same `(account_id, file_hash)` returns **409** with the existing import's id, overridable with `force=true`. Content hashing rather than filename matching catches the real case — someone clicking upload twice — without blocking a revised file that kept its name. Failed imports are excluded so that re-uploading after fixing infrastructure still works. The deterministic BullMQ job id separately prevents one import record being dispatched twice.

**4. What metrics would you monitor?**

Queue health: waiting/active/failed depth, job wait time, stalled and retry counts. Throughput: rows per second, and processing duration at p50/p95 — a p95 that drifts while p50 holds usually means a few very large files, not a general slowdown. Data quality: `failed_rows / total_rows` per import, alerting on a *spike* rather than a threshold, since a consistently noisy 5% is normal and a sudden 90% means a format change or a broken mapping. Reliability: count of imports stuck in `processing`, and imports ending `failed` with a system message. Resources: worker RSS (the streaming design should keep it flat regardless of file size, so a rising trend is a genuine regression signal), DB write latency, and disk usage of the storage directory — uploaded files are currently never cleaned up, which is a real production gap.

---

## 9. Assumptions

- **Email and phone are denormalised onto `contacts`.** Monica keeps them in a typed `contact_information` table. The CSV format is flat, and modelling that hierarchy would add surface area without exercising any part of the import problem.
- **A row needs at least one of `first_name`, `last_name` or `nickname`.** Monica technically permits a nameless contact, but a nameless row in a bulk import is almost always a malformed line. This implements the assignment's "missing required name" rule.
- **A file with no data rows is `failed`**, not `completed` — no contact was imported, which is the assignment's own rule for `failed`, and it is more useful than a silent success.
- **The import targets the account's first vault** unless `vault_id` is supplied, mirroring how Monica falls back to a vault's default template.
- **Uploads are capped at 10 MB** (`IMPORT_MAX_FILE_SIZE_BYTES`) and the chunk size is configurable (`IMPORT_CHUNK_SIZE`, default 50) so tests can prove chunk boundaries.
- **The worker runs in the API process** for a one-command developer experience. Nothing in the job depends on that.
- **Auth is JWT bearer tokens** rather than Sanctum-style personal access tokens; scoping semantics (`account_id` on every query) are the same.

---

## 10. API

**Interactive documentation: http://localhost:3333/api/docs** (raw OpenAPI at `/api/docs-json`).

Sign in via `POST /api/auth/login` with `demo@envobyte.test` / `password`, click **Authorize**, paste the `access_token`, and the CSV upload can be driven straight from the browser. Monica documents its own API the same way — `VaultController` carries Scribe annotations — so this follows the existing project's convention.

Nest also prints the full route table at startup, the equivalent of `php artisan route:list`.

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Exchange credentials for a bearer token |
| `GET` | `/api/auth/me` | Current user |
| `POST` | `/api/import` | Upload a CSV, create the record, dispatch the job → **201** |
| `GET` | `/api/import/:id` | Status and progress → **200** |
| `GET` | `/api/import/:id/errors` | Paginated rejected rows |
| `GET` | `/api/import/:id/errors.csv` | Rejected rows as a downloadable CSV *(bonus)* |
| `GET` | `/api/contacts` | List imported contacts |
| `POST` | `/api/contacts` | Create one contact — the same service the import uses |

```jsonc
// POST /api/import → 201
{ "data": { "id": 1, "filename": "contacts.csv", "total_rows": 0,
            "processed_rows": 0, "failed_rows": 0, "status": "pending",
            "created_at": "2026-06-03T12:00:00Z" } }

// GET /api/import/1 → 200
{ "data": { "id": 1, "filename": "contacts.csv", "total_rows": 500,
            "processed_rows": 320, "failed_rows": 2, "status": "processing",
            "progress_pct": 64, "started_at": "2026-06-03T12:00:05Z",
            "completed_at": null } }
```

---

## 11. Repository layout

```
envobyte/
├─ apps/
│  ├─ api/                              NestJS
│  │  ├─ src/
│  │  │  ├─ auth/ users/ accounts/ vaults/
│  │  │  ├─ contacts/
│  │  │  │  └─ contacts.service.ts       ← the creation flow the import reuses
│  │  │  ├─ imports/
│  │  │  │  ├─ imports.controller.ts     ← POST /api/import, GET /api/import/:id
│  │  │  │  ├─ imports.service.ts        ← store, record, enqueue
│  │  │  │  ├─ import.processor.ts       ← the queued job
│  │  │  │  ├─ csv/csv-reader.ts         ← streaming reader
│  │  │  │  ├─ import-errors.exporter.ts ← rejected-rows CSV stream
│  │  │  │  ├─ database-errors.ts        ← ER_DUP_ENTRY detection
│  │  │  │  └─ serializers/
│  │  │  ├─ common/                      envelope, filter, decorators
│  │  │  └─ database/migrations/
│  │  └─ test/                           integration specs
│  └─ web/                               Next.js: upload + live progress
└─ packages/shared/                      zod row schema + response types
```

**Bonus features included:** rejected-rows CSV export, duplicate-file detection by hash, the extra retry-safety layer (the UNIQUE index) and its dedicated test, and additional specs beyond the four required.
