# envobyte/ — Background Contact Import System

The full submission write-up lives one directory up: **[`../ENVOBYTE.md`](../ENVOBYTE.md)**.
Monica's existing import flow is analysed in **[`../ENVOBYTE-ANALYSIS.md`](../ENVOBYTE-ANALYSIS.md)**.

## Run it

```bash
docker compose up -d                     # MySQL :3307, Redis :6380
cp .env.example .env
pnpm install
pnpm --filter @envobyte/shared build
pnpm db:migrate
pnpm db:seed                             # demo@envobyte.test / password
pnpm dev                                 # API :3333 (worker attached), web :3000
```

## Test it

```bash
docker compose up -d
pnpm test
```

34 specs against real MySQL 8 and Redis. See `../ENVOBYTE.md` §2 for what each one proves.

## Layout

| Path | What it is |
| --- | --- |
| `apps/api` | NestJS — auth, contacts, and the import feature |
| `apps/api/src/imports/import.processor.ts` | The queued job: streaming, chunked, retry-safe |
| `apps/api/src/contacts/contacts.service.ts` | The contact-creation flow the import reuses |
| `apps/api/src/database/migrations` | Hand-written schema |
| `apps/api/test` | Integration specs for the four required scenarios |
| `apps/web` | Next.js upload + live progress UI |
| `packages/shared` | zod row schema and API response types, shared by both apps |
