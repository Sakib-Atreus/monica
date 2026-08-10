# Monica — Existing Import Flow Analysis

> Prepared for the Envobyte backend assignment, before any implementation work.
> Every file path below refers to this repository at branch `envobyte-assignment`
> (fork of `monicahq/monica`, commit `e08e91734`).

---

## 1. Headline finding: this version of Monica has no CSV import

The assignment states that "Monica allows users to import contacts from CSV files."
That was true of **Monica v2/v3** (the legacy `monica` codebase, which shipped a
`ImportsController` and a CSV/vCard upload screen under Settings → Import).

This repository is **Monica v5**, a ground-up rewrite on a domain-driven
architecture. Searching the entire `app/` tree for CSV handling returns four
files, none of which import anything:

```
app/Domains/Vault/ManageLifeMetrics/Web/Controllers/LifeMetricContactController.php
app/Domains/Vault/ManageLifeMetrics/Web/ViewHelpers/VaultLifeMetricsViewHelper.php
app/Domains/Vault/ManageLifeMetrics/Web/Controllers/LifeMetricController.php
app/Domains/Vault/ManageVault/Web/Controllers/VaultController.php
```

There is no `POST /api/import` route, no import controller, and no `import_jobs`
table. `routes/api.php` exposes exactly two resources — `users` and `vaults`.

**Contact import in v5 is vCard/CardDAV-based**, living under
`app/Domains/Contact/Dav/` and `app/Domains/Contact/DavClient/`. That is the
"existing import flow" this assignment must be read against, and it is what the
rest of this document analyses.

This matters for the assignment because it changes what "reuse the existing
import flow" can mean: there is no CSV parser to extend, but there *is* an
established import service, an established contact-creation service, an
established queued-job convention, and an established authorization model — and
those are the things worth carrying over.

---

## 2. Architecture map

Monica v5 organises code by **domain → use case → layer**:

```
app/Domains/<BoundedContext>/<UseCase>/
    Services/       business logic (the real unit of work)
    Web/            Inertia controllers + ViewHelpers
    Api/            REST controllers
    Jobs/           queued work
    Dav/            CardDAV import/export adapters
```

Relevant contexts:

| Path | Responsibility |
| --- | --- |
| `app/Domains/Contact/Dav/` | vCard parse/serialise, the `ImportVCard` service, DAV server backends |
| `app/Domains/Contact/DavClient/` | outbound sync against a remote address book (the *bulk* import path) |
| `app/Domains/Contact/ManageContact/` | `CreateContact`, `UpdateContact`, `DestroyContact` |
| `app/Services/` | `BaseService`, `QueuableService` — the framework every service extends |

### 2.1 `BaseService` — validation and authorization live in the service

`app/Services/BaseService.php`

Every service declares two things:

```php
public function rules(): array        // Laravel validator rules
public function permissions(): array  // declarative authorization keys
```

`validateRules(array $data)` runs the validator, then walks a static
`$permissionDependencies` graph and enforces each declared permission:

```php
'author_must_belong_to_account'
'author_must_be_account_administrator'
'vault_must_belong_to_account'
'author_must_be_vault_manager'
'author_must_be_vault_editor'
'author_must_be_in_vault'
'contact_must_belong_to_vault'
'group_must_belong_to_vault'
```

Two conventions worth naming explicitly, because both are unusual and both are
worth carrying over:

1. **Authorization is service-level, not policy-level.** Monica v5 does not use
   Laravel Policies for these paths. The service itself refuses to run for a
   caller who lacks permission, which means authorization holds no matter who
   calls it — HTTP controller, queued job, or DAV backend. A background import
   therefore cannot accidentally bypass scoping.
2. **Permissions declare their own prerequisites.** `author_must_be_vault_editor`
   implies `vault_must_belong_to_account` and `author_must_belong_to_account`;
   omitting a prerequisite throws. Authorization is a checked graph, not a
   checklist.

### 2.2 `QueuableService` — the job *is* the service

`app/Services/QueuableService.php`

```php
abstract class QueuableService extends BaseService implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public int $tries = 1;

    public function __construct(public ?array $data = null)
    {
        if ($data !== null) {
            $this->validateRules($data);   // validated at DISPATCH time
        }
    }

    public function handle(): void { $this->execute($this->data ?? []); }
}
```

Three observations that directly shape my design:

- Monica validates the payload **at dispatch time**, in the constructor — before
  the job is ever serialised onto the queue. Invalid work never reaches a worker.
- `$tries = 1` is the default across the codebase (`QueuableService`,
  `SynchronizeAddressBooks`, and friends). **Monica does not retry import work at
  all**, which is precisely the gap requirement 6 of the assignment asks me to
  close.
- There is no per-job progress record. Failures go to a database log channel.

---

## 3. The four questions

### 3.1 How does a file get in?

It does not — not over HTTP. There is no upload endpoint for contacts in v5.

The two entry points to contact import are:

1. **Inbound CardDAV** — a client (iOS Contacts, Thunderbird) `PUT`s a vCard to
   the DAV server. `app/Domains/Contact/Dav/Web/Backend/CardDAV/CardDAVBackend.php`
   handles it and dispatches `UpdateVCard`.
2. **Outbound sync of a subscribed address book** —
   `app/Domains/Contact/DavClient/Jobs/SynchronizeAddressBooks.php` →
   `SynchronizeAddressBook` service, which fans out `GetMultipleVCard` /
   `UpdateVCard` jobs.

Path 2 is the closest existing analogue to "import a large file", and it is the
one I studied for bulk behaviour.

### 3.2 What does the job do?

`app/Domains/Contact/Dav/Jobs/UpdateVCard.php` — a `QueuableService`:

```php
public function execute(array $data): void
{
    $this->validateRules($data);

    $this->withLocale($this->author->preferredLocale(), function () {
        $newtag = $this->updateCard($this->data['uri'], $this->data['card']);
        // etag mismatch → warning to the 'database' log channel
    });
}

private function updateCard(string $uri, mixed $card): ?string
{
    try {
        $result = app(ImportVCard::class)->execute([
            'account_id' => $this->author->account_id,
            'author_id'  => $this->author->id,
            'vault_id'   => $this->vault->id,
            'entry'      => $card,
            'behaviour'  => ImportVCard::BEHAVIOUR_REPLACE,
            // ...
        ]);

        if (! Arr::has($result, 'error')) { /* compute etag */ }
    } catch (\Exception $e) {
        Log::channel('database')->error(/* ... */);
        throw $e;
    }
}
```

**One vCard per job.** Monica's answer to "don't process a big import in one
request" is to fan out one queued job per record, coordinated by a Laravel
`Bus::batch`, with the batch id stored on the subscription
(`$this->subscription->last_batch`) and `last_synchronized_at` stamped in a
`finally` block.

That is a legitimate design, and worth stating why I am *not* copying it: the
assignment explicitly says "a single queued job that processes the file in chunks
is sufficient; separate jobs for individual chunks are not required." One job per
CSV row would also mean N queue round-trips and N transactions for a 500-row
file, and would make `processed_rows` a race between concurrent workers.

### 3.3 How is a contact actually created?

`app/Domains/Contact/ManageContact/Services/CreateContact.php`

```php
public function execute(array $data): Contact
{
    $this->data = $data;

    $this->validate();              // validateRules() + gender/pronoun/template FK checks
    $this->createContact();         // Contact::create([...])
    $this->updateLastEditedDate();  // last_updated_at = now()
    $this->createFeedItem();        // ContactFeedItem audit entry

    return $this->contact;
}
```

Required inputs: `account_id` (uuid), `vault_id` (uuid), `author_id` (uuid),
`listed` (bool). Optional: `first_name`, `last_name`, `middle_name`, `nickname`,
`maiden_name`, `prefix`, `suffix`, `gender_id`, `pronoun_id`, `template_id`.

Two behaviours that must not be lost by an import that bypasses this service:

- **Template resolution.** If no `template_id` is supplied it falls back to
  `$this->vault->default_template_id`. A raw insert would produce contacts with
  no template and a broken detail page.
- **Feed item.** Every contact creation writes a `ContactFeedItem` with
  `ACTION_CONTACT_CREATED`. A raw insert produces contacts that are invisible in
  the activity feed.

This is the concrete argument for the rule I am adopting: **the import job must
create contacts through the contact-creation service, never by direct insert.**

Notably, `CreateContact` is *not* wrapped in a transaction — it performs three
writes (contact, timestamp update, feed item) with no atomicity guarantee. That
is a real weakness for a retryable bulk import and is addressed in §5.

### 3.4 How is ownership enforced?

The ownership chain is **Account → Vault → Contact**, not Account → Contact:

- `app/Models/Account.php`, `app/Models/Vault.php`, `app/Models/Contact.php` all
  use `HasUuids` — **primary keys are UUIDs**, not auto-increment integers.
- `Contact` belongs to a `Vault` (`vault_id`); the vault belongs to an account.
- Users hold a **per-vault permission** via a pivot, compared numerically:

```php
$this->author->vaults()
    ->where('vaults.id', $this->vault->id)
    ->wherePivot('permission', '<=', $permission)   // MANAGE < EDIT < VIEW
    ->exists();
```

For the API surface, `app/Domains/Vault/ManageVault/Api/Controllers/VaultController.php`
shows the conventions:

- extends `App\Http\Controllers\ApiController`
- Sanctum token abilities: `$this->middleware('abilities:read')` /
  `abilities:write`
- scopes every query through the authenticated user:
  `$request->user()->account->vaults()`
- returns an API Resource (`App\Http\Resources\VaultResource`), which produces
  Laravel's `{"data": ...}` envelope
- controller builds a plain `$data` array and hands it to a Service; it contains
  no business logic

---

## 4. Prior art worth reusing

Two patterns already in the codebase map directly onto assignment requirements.

### 4.1 Per-row error isolation already exists — as *returned* errors

`app/Domains/Contact/Dav/Services/ImportVCard.php` does **not** throw on a bad
card. It returns a structured error:

```php
protected const ERROR_PARSER            = 'ERROR_PARSER';
protected const ERROR_CONTACT_EXIST     = 'ERROR_CONTACT_EXIST';
protected const ERROR_CARD_NOT_IMPORTABLE = 'ERROR_CARD_NOT_IMPORTABLE';

protected static array $errorResults = [
    self::ERROR_PARSER            => 'import_vcard_parse_error',
    self::ERROR_CONTACT_EXIST     => 'import_vcard_contact_exist',
    self::ERROR_CARD_NOT_IMPORTABLE => 'import_vcard_not_importable',
];

private function process(array $data): array
{
    [$entry, $vcard] = $this->getEntry($data);

    if ($entry === null) {
        return ['error' => self::ERROR_PARSER,
                'reason' => static::$errorResults[self::ERROR_PARSER]];
    }

    return $this->processEntry($entry, $vcard);
}
```

Callers branch on `Arr::has($result, 'error')`. This is exactly the "an invalid
row must not stop the import" principle the assignment asks for, and Monica
already believes in it — an unparseable card is a *value*, not an exception.

**The gap:** those errors are returned to the caller and then dropped or written
to a log channel. Nothing is persisted per-record, so a user can never find out
which of their contacts failed or why. Requirement 4 is essentially "keep
Monica's error-as-value model, but persist it."

### 4.2 Progress state on a record already exists — partially

`app/Domains/Contact/DavClient/Jobs/SynchronizeAddressBooks.php` stamps sync
state onto the subscription row:

```php
$logid = $this->subscription->current_logid ?? 0;
$this->subscription->current_logid = $logid + 1;
$this->subscription->save();
// ...
$this->subscription->last_batch = $batchId;
// ...
} finally {
    $this->subscription->last_synchronized_at = now();
    $this->subscription->save();
}
```

So Monica does already track "a long-running background operation" against a
durable row, with a `finally` block guaranteeing the completion stamp. What it
lacks is counters, a status enum, and a way to answer "how far along is it."

---

## 5. Gap analysis → assignment requirements

| # | Assignment requirement | Monica v5 today | Gap |
| --- | --- | --- | --- |
| 1 | `POST /api/import` uploads a CSV | no CSV path, no upload endpoint | build it |
| 2 | `import_jobs` record with counters | no such table; sync state is scattered on `addressbook_subscriptions` | build it |
| 3 | Background job, chunked, memory-safe | one queued job **per vCard**, coordinated by `Bus::batch` | replace with one job streaming in chunks of 50 |
| 4 | Per-row error isolation, persisted | error-as-value exists in `ImportVCard`; **never persisted** | keep the model, add `import_errors` |
| 5 | `GET /api/import/:id` progress | no progress concept at all | build it |
| 6 | Retry-safe / idempotent | `$tries = 1` everywhere; `CreateContact` is not transactional | build transaction + checkpoint + unique key |

The gap list is not a criticism of Monica — its import is an interactive DAV sync
where one job per card is reasonable and where the client retries. It simply was
never designed for "user uploads a 500-row file and watches a progress bar."

---

## 6. What I carry over, and what I change

**Carried over (deliberately):**

| Monica convention | How it appears in my implementation |
| --- | --- |
| Validation + authorization live in the service, not the controller | Ownership scoping enforced in the import service so the queued job cannot bypass it |
| Errors as returned values, not exceptions, on a per-record basis | Per-row result objects; a bad row is data, never a thrown exception |
| Validate at dispatch time, before the job is queued | File type/size validated in the request; the job payload is only an id |
| Thin controller: build a payload, call a service, return a Resource | Controller does upload + enqueue and nothing else |
| `{"data": ...}` response envelope | Response interceptor producing the same envelope |
| Contact creation goes through the creation service, never a raw insert | The import job calls the contact-creation service for every row |
| Completion state stamped in a `finally` (see `SynchronizeAddressBooks`) | Terminal status always written, including on system failure |

**Deliberately changed:**

| Monica does | I do | Why |
| --- | --- | --- |
| One queued job per record | One job, streamed in chunks of 50 | Assignment permits it; avoids N queue round-trips and makes `processed_rows` non-racy |
| `$tries = 1`, no retry design | Retries with a committed row checkpoint | Requirement 6 |
| Errors logged, not stored | `import_errors` rows with row number and message | Requirement 4 |
| `CreateContact` not transactional | Each 50-row chunk commits in one transaction | Makes "contact created but counter not updated" impossible |
| Contacts scoped by vault, UUID PKs | Same ownership chain preserved; import record carries `account_id` + `user_id` | Assignment names `account_id`/`user_id` explicitly; vault scoping retained underneath |

---

## 7. Consequences for the data model

Three findings from this analysis change the schema I would otherwise have written:

1. **UUID primary keys.** Accounts, vaults, users and contacts are all `HasUuids`.
   The import record therefore carries UUID foreign keys, not integers. The
   assignment's example response shows `"id": 1` for the import itself, so the
   import record keeps an auto-increment `id` for a clean public API while its
   foreign keys stay UUIDs.

2. **Vault, not account, owns contacts.** `account_id` on the import record is
   for scoping and authorization as the assignment requires, but a CSV row must
   also resolve to a vault. The import record therefore needs a `vault_id`
   alongside the required columns — a documented addition, not a substitution.

3. **`CreateContact` writes three rows and is not atomic.** Any retry-safety
   story built on top of it must supply the transaction boundary itself, at the
   chunk level, rather than assuming the creation service is all-or-nothing.

---

## 8. Files read for this analysis

```
app/Services/BaseService.php
app/Services/QueuableService.php
app/Domains/Contact/ManageContact/Services/CreateContact.php
app/Domains/Contact/Dav/Services/ImportVCard.php
app/Domains/Contact/Dav/Jobs/UpdateVCard.php
app/Domains/Contact/DavClient/Jobs/SynchronizeAddressBooks.php
app/Domains/Vault/ManageVault/Api/Controllers/VaultController.php
app/Models/Contact.php
app/Models/Vault.php
app/Models/Account.php
routes/api.php
routes/web.php
database/migrations/
```
