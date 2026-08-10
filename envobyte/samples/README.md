# Sample CSV files

Fixtures for exercising the import by hand. Each one demonstrates a specific
behaviour described in [`../../ENVOBYTE.md`](../../ENVOBYTE.md).

All outcomes below were verified by running them, not estimated.

| File | Rows | What it demonstrates | Verified outcome |
| --- | --- | --- | --- |
| `01-valid-small.csv` | 10 | The happy path | `completed` · 10 processed · 0 failed · 10 contacts |
| `02-mixed-errors.csv` | 12 | Per-row error isolation — missing name, bad email, bad gender, bad date, a fully-empty row, and a quoted field containing a comma | `completed` · 12 processed · **6 failed** · 6 contacts |
| `03-all-invalid.csv` | 3 | The "no contact imported successfully" rule | `failed` · 3 processed · 3 failed · `"All 3 rows were rejected; no contacts were imported."` |
| `04-large-20k.csv` | 20,000 | Chunked streaming and live progress. 100 rows are deliberately broken | `completed` in ~17s · 20,000 processed · **100 failed** · 19,900 contacts |
| `05-not-a-csv.txt` | — | Upload validation | **HTTP 422**, no import record created, nothing written to disk |

Memory during the 20,000-row run stayed at **57 MB RSS** for the whole API
process — the file is streamed 50 rows at a time and never held in memory.

## Things worth checking

**Row numbers are 1-based over data rows** — the header is not row 1. In
`02-mixed-errors.csv` the rejections land on rows 2, 4, 5, 6, 8 and 9, which is
what the error table and the rejected-rows CSV should show.

**Rejected rows do not fail the import.** `02-mixed-errors.csv` finishes
`completed` even though half its rows were rejected. Only
`03-all-invalid.csv` — where nothing was imported — ends `failed`.

**Progress is visible while it runs.** Upload `04-large-20k.csv` and watch the
progress page: the counter advances in steps of 50 as each chunk transaction
commits. Memory stays flat throughout — the file is streamed, never loaded.

**Duplicate detection is by content, not filename.** Upload the same file twice
and the second attempt returns **409** with the first import's id. Copy it to a
new name and it is still caught. Use "Import anyway" (or `force=true`) to
override.

## Uploading from the command line

```bash
TOKEN=$(curl -s localhost:3333/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@envobyte.test","password":"password"}' \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')

curl -X POST localhost:3333/api/import \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@samples/02-mixed-errors.csv;type=text/csv"

curl localhost:3333/api/import/1 -H "Authorization: Bearer $TOKEN"
curl localhost:3333/api/import/1/errors.csv -H "Authorization: Bearer $TOKEN"
```
