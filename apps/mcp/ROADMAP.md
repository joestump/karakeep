# Karakeep MCP Server — Implementation Backlog

## Overview

This backlog turns six researched PR specs into an ordered, PR-by-PR implementation plan for expanding the **Karakeep MCP server** (`apps/mcp`). Work each PR in the order listed; waves and PR ordering are load-bearing (dependencies flow forward within Wave 3).

**Current coverage:** The MCP server ships **20 tools** today, spanning bookmarks (create/get/update, content, search), lists (get, create, add/remove membership), and tags (get, attach/detach, update/delete). Notable gaps: no way to *browse* bookmarks without a search query, no way to enumerate a list's contents, no reverse lookups (which lists/highlights a bookmark has), no Feeds surface at all, no Assets surface at all, and no explicit tag creation.

**What these waves add (20 → 32 tools):**

| Wave | Adds | Tools |
| --- | --- | --- |
| **W1 — Bookmarks** | Read/browse + sub-resource lookups | 5 |
| **W2 — Feeds** | Full RSS feed CRUD + fetch | 6 |
| **W3 — Assets** | Upload/fetch + attach/replace/detach | 5 |
| **W4 — Tags** | Explicit tag creation | 1 |

All tools follow the established `apps/mcp` conventions: typed `karakeepClient` calls (openapi-fetch), `pickDefined` for optional query/body assembly, `toMcpToolError` on failure, shared formatting helpers (`compactBookmark`, `compactTag`, `formatList`), the `nextCursor` → "Next page cursor:" pagination convention, and **exported input-schema + handler pairs** so every tool is unit-testable by direct import.

---

## Summary Table

| PR | Wave | Tools | Complexity | Depends on |
| --- | --- | --- | --- | --- |
| **W1-PR1** | W1 — Bookmarks | `list-bookmarks`, `get-list-bookmarks`, `check-bookmark-url` | S | — |
| **W1-PR2** | W1 — Bookmarks | `get-bookmark-lists`, `get-bookmark-highlights` | S | — |
| **W2** | W2 — Feeds | `list-feeds`, `create-feed`, `get-feed`, `update-feed`, `delete-feed`, `fetch-feed` | M | — |
| **W3-PR1** | W3 — Assets | `upload-asset`, `get-asset` | M | — |
| **W3-PR2** | W3 — Assets | `attach-bookmark-asset`, `replace-bookmark-asset`, `detach-bookmark-asset` | S | W3-PR1 (flow, not code) |
| **W4** | W4 — Tags | `create-tag` | S | — |

> **Dependency note:** Only W3-PR2 has a soft dependency — it *consumes* the `assetId` produced by W3-PR1's `upload-asset` and references the same `UploadedAsset` shape in its curl instructions. The code is self-contained (both edit `apps/mcp/src/assets.ts`), so W3-PR1 should land first to avoid a merge conflict and keep the upload→attach story coherent. Everything else is independent.

---

## W1-PR1 — List & lookup bookmarks

**Wave:** W1 — Bookmarks · **Complexity:** S · **Depends on:** —

### Summary
Adds three read-oriented bookmark tools that fill real gaps in the current surface. `list-bookmarks` browses the **entire** collection with filters, sort, and cursor pagination (distinct from `search-bookmarks`, which requires a query). `get-list-bookmarks` browses the **contents** of a list by id — today `get-list` returns only metadata, so there is no way to enumerate a list's bookmarks (works for smart lists too, since the API computes membership from the list's query). `check-bookmark-url` supports dedup-before-save. All three map to existing, verified OpenAPI operations and reuse established conventions.

### Tools

#### `list-bookmarks` — `GET /bookmarks`
**LLM description:** List all bookmarks for the authenticated user, newest first by default. Unlike `search-bookmarks`, this needs no query — use it to browse or page through the whole collection. Supports filtering by archived and favourited status, sort order by creation date, and cursor-based pagination. Content is omitted for lighter responses. Pass the returned cursor back in as `nextCursor` to fetch the next page.

**Input params:**
- `archived` (boolean, optional) — filter to only archived (`true`) or only non-archived (`false`); omit for both.
- `favourited` (boolean, optional) — filter to only favourited/non-favourited; omit for both.
- `sortOrder` (`'asc'|'desc'`, optional) — sort by creation date; defaults to `desc`.
- `limit` (number, optional) — `.int().min(1).optional()`, matching the `get-tags` convention.
- `nextCursor` (string, optional) — cursor from a previous call; **maps to the query param `cursor`**.

**Output:** `compactBookmark(...)` per bookmark joined by `"\n\n"`, followed by `"\n\nNext page cursor: <cursor>"` when `res.data.nextCursor` is set (get-tags style). Empty array yields just the (empty) cursor line.

**Notes:** Build query as `pickDefined({ archived, favourited, sortOrder, limit, cursor: nextCursor, includeContent: false })`. The handler **must** rename `nextCursor` → `cursor` (input field vs query key differ) rather than passing `pickDefined(input)` blindly. Set `includeContent: false` explicitly (mirrors `search-bookmarks`). Response type: `PaginatedBookmarks { bookmarks: Bookmark[]; nextCursor: string | null }`.

#### `get-list-bookmarks` — `GET /lists/{listId}/bookmarks`
**LLM description:** List the bookmarks contained in a specific list, by list id. `get-list` only returns the list's metadata; this returns its actual contents. Works for smart lists too (the server computes membership from the list's query). Supports sort order and cursor pagination. Returns 404 if the list does not exist.

**Input params:**
- `listId` (string, required) — `z.string().min(1)`; maps to `params.path.listId`.
- `sortOrder` (`'asc'|'desc'`, optional) — defaults to `desc`.
- `limit` (number, optional) — `.int().min(1).optional()`.
- `nextCursor` (string, optional) — maps to query param `cursor`.

**Output:** Same as `list-bookmarks` — `compactBookmark(...)` joined by `"\n\n"` plus the cursor line when present.

**Notes:** `karakeepClient.GET("/lists/{listId}/bookmarks", { params: { path: { listId }, query: pickDefined({ sortOrder, limit, cursor: nextCursor, includeContent: false }) } })`. `listId` goes in **path, not query**. 404 → `res.data` undefined → `toMcpToolError(res.error)`. This is the real gap-filler; the description should make the difference from `get-list` explicit.

#### `check-bookmark-url` — `GET /bookmarks/check-url`
**LLM description:** Check whether a URL is already bookmarked before saving it (dedup). Matching normalizes URLs (ignores hash fragments and trailing slashes). Returns the existing bookmark id if found, so you can avoid creating a duplicate. Use this before `create-bookmark` for link bookmarks.

**Input params:**
- `url` (string, required) — `z.string().url()`; maps to `params.query.url` (required query param).

**Output:** On found — `"URL already bookmarked. Existing bookmark id: <bookmarkId>"`. On not found (`bookmarkId === null`) — `"URL is not bookmarked."` Return the id verbatim so the caller can chain `get-bookmark` / `add-bookmark-to-list`.

**Notes:** Response schema is `{ bookmarkId: string | null }` (`bookmarkId` **required, may be null**). Guard with `if (res.error) return toMcpToolError(res.error)` — **not** `if (!res.data)` — because a valid not-found response is `{ bookmarkId: null }`; do not treat a null `bookmarkId` as an error. `url` is required by the SDK type, so no `pickDefined` needed.

### Files to touch
- `apps/mcp/src/bookmarks.ts`
- `apps/mcp/src/lists.ts`
- `apps/mcp/src/bookmarks.test.ts`
- `apps/mcp/src/lists.test.ts`

### SDK types to reuse
- `KarakeepAPISchemas["Bookmark"]` (already imported via `compactBookmark` in `utils.ts`).
- `operations["listBookmarks"]` query params — `packages/sdk/src/karakeep-api.d.ts:991`.
- `operations["getListBookmarks"]` params (path.listId + query) — `karakeep-api.d.ts:2020`.
- `operations["checkBookmarkUrl"]` — `karakeep-api.d.ts:1168` (query.url required, response `{ bookmarkId: string | null }`).
- `PaginatedBookmarks` component schema.
- Helpers: `compactBookmark`, `toMcpToolError`, `pickDefined` from `./utils`.

### Test plan
- **list-bookmarks happy path:** mock `{ bookmarks: [sampleBookmark], nextCursor: 'cur_2' }`; call with `{ archived: true, favourited: false, limit: 5, nextCursor: 'cur_1' }`; assert `GET('/bookmarks', ...)` with `params.query === { archived: true, favourited: false, limit: 5, cursor: 'cur_1', includeContent: false }` (verify `nextCursor`→`cursor`); assert output contains `Bookmark ID: bookmark_1` and `Next page cursor: cur_2`.
- **list-bookmarks omits undefined filters:** call `{}`; assert query has no `archived/favourited/limit/cursor` keys but includes `includeContent: false`; no cursor line when `nextCursor` is null.
- **list-bookmarks error path:** mock `error: { code:'SERVER_ERROR', message:'boom' }`; assert `isError` and serialized error text.
- **check-bookmark-url found / not-found:** found → text contains the id, `isError` falsy; not-found (`bookmarkId: null`) → `isError` falsy and "not bookmarked" text.
- **get-list-bookmarks happy path:** mock `{ bookmarks: [sampleBookmark], nextCursor: null }`; call `{ listId, sortOrder: 'asc', limit: 10 }`; assert `params.path === { listId }` and `params.query === { sortOrder: 'asc', limit: 10, includeContent: false }` (no cursor key); no cursor line.
- **get-list-bookmarks 404 path:** `error: { code:'NOT_FOUND' }` → `isError`. Copy the `sampleBookmark` fixture from `tags.test.ts` into `lists.test.ts` (which currently has only `sampleList`).
- Run `pnpm --filter @karakeep/mcp test` and `pnpm --filter @karakeep/mcp typecheck`.

### Open questions
- **list vs search framing:** confirm the description makes an LLM reliably pick `list-bookmarks` for "browse everything / no query" and `search-bookmarks` for query searches. Recommendation: keep the explicit "needs no query" phrasing.
- **`includeContent` exposure:** every existing browse/search tool hardcodes `includeContent: false`. Recommendation: keep it hardcoded; don't expose as a param unless product wants parity with `get-bookmark-content`.
- **Naming:** `get-list-bookmarks` is consistent with the existing `get-tag-bookmarks`. Confirm no preference for the (rejected, awkward) `list-list-bookmarks`.

---

## W1-PR2 — Bookmark sub-resource lookups

**Wave:** W1 — Bookmarks · **Complexity:** S · **Depends on:** —

### Summary
Adds two read-only tools that expose a bookmark's sub-resources. `get-bookmark-lists` is a reverse lookup ("which lists contain this bookmark") and `get-bookmark-highlights` returns a bookmark's text highlights. Both take only a path parameter, are non-paginated, and return a single wrapped array (`{ lists: List[] }` / `{ highlights: Highlight[] }`). The summarize endpoint is intentionally excluded (the model can summarize content itself). `get-bookmark-lists` reuses the existing `formatList` helper (promoted to an export) so list rendering stays identical to `get-lists`/`get-list`; `get-bookmark-highlights` introduces a new `compactHighlight` helper in `utils.ts` alongside `compactTag`/`compactBookmark`.

### Tools

#### `get-bookmark-lists` — `GET /bookmarks/{bookmarkId}/lists`
**LLM description:** Reverse lookup: list every list that currently contains a given bookmark. Useful for answering "which lists is this bookmark in?" before adding it to or removing it from a list. Returns each containing list's id, name, icon, type (manual or smart), description, parentId, query, and public flag. Returns an empty result if the bookmark is in no lists.

**Input params:**
- `bookmarkId` (string, required) — `z.string().min(1)`.

**Output:** Each containing list rendered via the shared `formatList` helper, joined by a blank line. If `res.data.lists` is empty, a plain sentence: `"Bookmark <bookmarkId> is not in any lists."` On error, `toMcpToolError(res.error)` (404 for unknown bookmark).

**Notes:** Response is `{ lists: KarakeepAPISchemas["List"][] }` (required key `lists`). No query params, no pagination, no cursor line. `formatList` currently lives module-private in `lists.ts`; export it (or move to `utils.ts`) and import into `bookmarks.ts`. Do **not** re-implement list formatting inline.

#### `get-bookmark-highlights` — `GET /bookmarks/{bookmarkId}/highlights`
**LLM description:** Retrieve all text highlights within a bookmark. Each highlight has an id, a color (yellow, red, green, or blue), the highlighted text, an optional note, character start/end offsets into the bookmark content, and a `createdAt` timestamp. Returns an empty result if the bookmark has no highlights.

**Input params:**
- `bookmarkId` (string, required) — `z.string().min(1)`.

**Output:** Each highlight rendered via a new `compactHighlight` helper (Highlight ID / Color / Text / Note / Offsets: start–end / Created at), joined by a blank line. If `res.data.highlights` is empty: `"Bookmark <bookmarkId> has no highlights."` On error, `toMcpToolError(res.error)`.

**Notes:** Response is `{ highlights: KarakeepAPISchemas["Highlight"][] }` (required key `highlights`). Highlight required fields: `bookmarkId, startOffset, endOffset, text (nullable), note (nullable), id, userId, createdAt`; `color` enum `yellow|red|green|blue` default `yellow`. Render nullable `text`/`note` with `?? ""` like `compactBookmark`. Add `compactHighlight` to `utils.ts` and export it.

### Files to touch
- `apps/mcp/src/bookmarks.ts`
- `apps/mcp/src/lists.ts`
- `apps/mcp/src/utils.ts`
- `apps/mcp/src/bookmarks.test.ts`

### SDK types to reuse
- `KarakeepAPISchemas["List"]` (already imported in `lists.ts`).
- `KarakeepAPISchemas["Highlight"]` (add import in `utils.ts` for the `compactHighlight` signature).
- openapi paths `/bookmarks/{bookmarkId}/lists` and `/bookmarks/{bookmarkId}/highlights` — `params.path` is type-checked automatically by the typed `karakeepClient.GET`.

### Test plan
- Reuse the existing `vi.hoisted` mock + `vi.mock('./shared')` harness and `textOf` helper in `bookmarks.test.ts`. Add `sampleList` (mirroring `lists.test.ts`) and `sampleHighlight` fixtures.
- **get-bookmark-lists success:** data `{ lists: [sampleList] }`; assert `GET('/bookmarks/{bookmarkId}/lists', { params: { path: { bookmarkId: 'bm_1' } } })`; text contains `List ID: list_123` and `Name: Reading`.
- **get-bookmark-lists empty:** `{ lists: [] }` → non-error result whose text contains "not in any lists".
- **get-bookmark-lists error:** `error: { code: 'NOT_FOUND' }` → `isError` with serialized error.
- **get-bookmark-highlights success:** data `{ highlights: [sampleHighlight] }`; assert path call; text contains highlight id, color, and text.
- **get-bookmark-highlights nullable:** highlight with `text:null, note:null` renders without throwing (empty via `?? ''`).
- **get-bookmark-highlights empty / error:** `{ highlights: [] }` → "no highlights"; `error` → `isError`.
- Run the mcp vitest suite + typecheck to confirm new exports compile.

### Open questions
- **`formatList` reuse:** export the module-private `formatList` from `lists.ts` (minimal diff) **or** move it to `utils.ts` (cleaner long-term, touches `lists.ts` more). Pick one.
- **Empty-state rendering:** friendly sentence ("not in any lists" / "no highlights") vs empty string. No existing tool returns an empty collection, so there's no precedent — confirm the UX.
- **`compactHighlight` fields:** offsets are raw character indices with no surrounding context. Confirm they're worth surfacing to the LLM or should be omitted to reduce noise.

---

## W2 — Feeds suite

**Wave:** W2 — Feeds · **Complexity:** M · **Depends on:** —

### Summary
Adds a new self-contained `feeds.ts` domain file exposing six tools covering the full RSS-feed API surface: `list-feeds` (GET /feeds), `create-feed` (POST /feeds), `get-feed` (GET /feeds/{feedId}), `update-feed` (PATCH /feeds/{feedId}), `delete-feed` (DELETE /feeds/{feedId}), and `fetch-feed` (POST /feeds/{feedId}/fetch). Mirrors the `tags.ts`/`lists.ts` CRUD structure exactly, adds a local `formatFeed()` helper, and reuses the shared zod schemas `zNewFeedSchema`/`zUpdateFeedSchema` from `@karakeep/shared/types/feeds`. Registered via a side-effect import in `index.ts`. Grows the server 20 → 26 tools. `delete-feed` and `fetch-feed` return **204 No Content**, so their handlers check `res.error` rather than `res.data`; `delete-feed` does a GET-then-DELETE (like `delete-list`/`delete-tag`) to echo the feed name.

### Tools

#### `list-feeds` — `GET /feeds`
**LLM description:** List all configured RSS feeds with their fetch status. No pagination — returns every feed in one response.

**Input params:** none.

**Output:** Each feed via `formatFeed()` joined by two newlines: `Feed ID` / `Name` / `URL` / `Enabled` / `Import tags` / `Last fetch status` / `Last fetched at` / `Last successful fetch at`. Returns `res.data.feeds`.

**Notes:** Zero-argument tool — register with the 3-arg `(name, description, handler)` overload like `get-lists` (`lists.ts:21-40`), **not** the 4-arg schema overload. `karakeepClient.GET('/feeds', { params: {} })`. Guard `!res.data → toMcpToolError(res.error)`. Empty `feeds` joins to `''` (matches `get-lists`).

#### `create-feed` — `POST /feeds`
**LLM description:** Create a new RSS feed subscription. Provide a display name and the feed URL. Set `enabled` to control whether Karakeep polls it automatically; set `importTags` to import tags from feed items.

**Input params:**
- `name` (string, required) — reuse `zNewFeedSchema.shape.name` (min 1, max 100).
- `url` (string, required) — reuse `zNewFeedSchema.shape.url` (max 2000, valid URL).
- `enabled` (boolean, required) — reuse `zNewFeedSchema.shape.enabled`.
- `importTags` (boolean, optional, default false) — reuse `zNewFeedSchema.shape.importTags`.

**Output:** On 201: `Feed "<name>" created with id <res.data.id>.` (single line, matching `create-list`).

**Notes:** Build the input schema by spreading `zNewFeedSchema.shape` and re-describing each field (field object, not `z.object`). `karakeepClient.POST('/feeds', { body: { name, url, enabled, importTags } })`. Guard `!res.data` (400 returns an Error, e.g. max-feeds-per-user reached).

#### `get-feed` — `GET /feeds/{feedId}`
**LLM description:** Retrieve a single RSS feed by its id, including its last-fetch status and timestamps.

**Input params:**
- `feedId` (string, required) — `z.string().min(1)`.

**Output:** `formatFeed(res.data)` as a single text block.

**Notes:** Export `getFeedInputSchema` and `getFeedHandler` (mirror `getListHandler`). `karakeepClient.GET('/feeds/{feedId}', { params: { path: { feedId } } })`. Guard `!res.data` (404 returns Error).

#### `update-feed` — `PATCH /feeds/{feedId}`
**LLM description:** Update an RSS feed. Only the fields you pass are changed. You can rename it, change the URL, enable/disable polling, or toggle tag import.

**Input params:**
- `feedId` (string, required) — `z.string().min(1)`.
- `name`, `url`, `enabled`, `importTags` (all optional) — from `zUpdateFeedSchema.omit({ feedId: true }).shape`, re-described.

**Output:** On success: `Feed <res.data.id> updated.\n\n` + `formatFeed(res.data)` (mirror `update-list`).

**Notes:** `const sharedFeedEditShape = zUpdateFeedSchema.omit({ feedId: true }).shape;` then re-describe (exact pattern of `sharedListEditShape` at `lists.ts:74-93`). Handler: `const { feedId, ...rest } = input; const body = pickDefined(rest);` if `Object.keys(body).length === 0` → `toMcpToolError('update-feed requires at least one field to update (name, url, enabled, or importTags).')`. `karakeepClient.PATCH('/feeds/{feedId}', { params: { path: { feedId } }, body })`; guard `!res.data`. **No nullable fields** in the feed update body, so there is no explicit-null case to preserve (unlike lists).

#### `delete-feed` — `DELETE /feeds/{feedId}`
**LLM description:** Delete an RSS feed by id. This stops future polling. Bookmarks already imported from the feed are not deleted.

**Input params:**
- `feedId` (string, required) — `z.string().min(1)`.

**Output:** `Deleted feed "<name>" (id: <id>). Bookmarks already imported from this feed are not deleted.`

**Notes:** DELETE returns 204 (`res.data` undefined on success). Follow `delete-list`/`delete-tag` **exactly**: GET `/feeds/{feedId}` first for `{ id, name }` (guard `!getRes.data`); then DELETE and check `delRes.error` (**not** `delRes.data`). Export `deleteFeedInputSchema` and `deleteFeedHandler`.

#### `fetch-feed` — `POST /feeds/{feedId}/fetch`
**LLM description:** Trigger an immediate fetch of an RSS feed. The fetch runs asynchronously in the background; this returns as soon as the job is enqueued, not when it completes. Use `get-feed` afterwards to check `lastFetchedStatus`.

**Input params:**
- `feedId` (string, required) — `z.string().min(1)`.

**Output:** `Fetch enqueued for feed <feedId>. Use get-feed to check its status.`

**Notes:** Returns 204 — check `res.error` (**not** `res.data`), like the PUT/DELETE list-membership tools (`lists.ts:202, 235`). `karakeepClient.POST('/feeds/{feedId}/fetch', { params: { path: { feedId } } })` (no body). Export `fetchFeedInputSchema` and `fetchFeedHandler`.

### Files to touch
- `apps/mcp/src/feeds.ts` (new — six tools, `formatFeed`, exported schemas/handlers)
- `apps/mcp/src/feeds.test.ts` (new — vitest suite mirroring `lists.test.ts`/`tags.test.ts`)
- `apps/mcp/src/index.ts` (add `import "./feeds.ts";`)

### SDK types to reuse
- `KarakeepAPISchemas["Feed"]` (from `@karakeep/sdk`) — `formatFeed()` param type and test sample.
- `zNewFeedSchema` (`@karakeep/shared/types/feeds`) — `.shape` for `create-feed` fields.
- `zUpdateFeedSchema` — `.omit({ feedId: true }).shape` for `update-feed` fields.
- openapi-fetch typed paths for `listFeeds`/`createFeed`/`getFeed`/`updateFeed`/`deleteFeed`/`fetchFeedNow`.

### Test plan
- Harness: copy `vi.hoisted` mock + `vi.mock('./shared')` + `textOf` from `lists.test.ts:1-53`. Define `sampleFeed` matching `KarakeepAPISchemas['Feed']`. `beforeEach` resets all five client mocks; `afterEach` `vi.clearAllMocks()`.
- **list-feeds:** `{ feeds: [sampleFeed] }` → assert `GET('/feeds', { params: {} })`, text contains `Feed ID` + `URL`. Error path → `isError`.
- **create-feed:** POST resolves `sampleFeed`; call `{ name, url, enabled: true, importTags: true }`; assert `POST('/feeds', { body: {...} })`, text contains created id. Error → `isError`.
- **get-feed:** assert `GET('/feeds/{feedId}', { params: { path: { feedId: 'feed_1' } } })`, text contains `Feed ID: feed_1`. 404 → `isError`.
- **update-feed:** (a) partial — `{ feedId, enabled: false }` → `PATCH` body `{ enabled: false }` (pickDefined drops the rest). (b) no-op guard — `{ feedId }` only → PATCH **not** called, `isError` with the "requires at least one field" message.
- **delete-feed:** GET resolves `sampleFeed`; DELETE resolves 204 → assert GET **then** DELETE both called with path `{ feedId }`, text contains "Deleted feed" + name. DELETE error → `isError`. GET-fails-first → `isError`, DELETE not called.
- **fetch-feed:** POST resolves 204 → assert `POST('/feeds/{feedId}/fetch', { params: { path: { feedId } } })` with **no** body key, text contains "Fetch enqueued". Error → `isError`.
- Run `pnpm --filter @karakeep/mcp test` + typecheck (confirms `zNewFeedSchema`/`zUpdateFeedSchema`/`Feed` resolve).

### Open questions
- **Null timestamps/status:** plan renders null `lastFetchedStatus`/timestamps as `"never"`. If the team prefers raw `?? ""` (like `compactBookmark`), swap the fallback — cosmetic.
- **create-feed output:** single confirmation line (like `create-list`) vs echoing the full `formatFeed` block (like `update-feed`). Trivial to switch.
- **`importTags` default:** `zNewFeedSchema` defines it `optional().default(false)`; spreading the field means the MCP layer applies the default. Confirm the SDK serializer sends `importTags` rather than omitting it — server defaults to false either way, so no functional risk.

---

## W3-PR1 — Asset upload & fetch

**Wave:** W3 — Assets · **Complexity:** M · **Depends on:** —

### Summary
Adds two Assets tools. `upload-asset` (POST /assets) uploads a binary file as a new asset and returns its metadata (`assetId, contentType, size, fileName`). `get-asset` (GET /assets/{assetId}) downloads an asset's binary content and returns it as an MCP **image** content block (for image MIME types) or a text metadata summary plus a base64 **embedded resource** (for non-images). These are the foundational Assets tools — POST /assets is the required first step before an asset can be attached to a bookmark (W3-PR2). Verified against the real API: POST /assets accepts `multipart/form-data` with a single binary `file` field (mirrored by `apps/cli/src/commands/bookmarks.ts`), and GET /assets/{assetId} returns raw binary with a MIME-typed Content-Type header (SDK types the 200 body as `content?: never`, so bytes must be read via `parseAs: "arrayBuffer"`). New file `apps/mcp/src/assets.ts`, imported in `index.ts`.

### Tools

#### `upload-asset` — `POST /assets`
**LLM description:** Upload a binary file as a new asset in Karakeep. Returns metadata about the stored asset, including its `assetId`. This is the required first step before attaching an asset to a bookmark (use the asset-attach tool with the returned `assetId` afterward). Provide the file either as a path on the machine running this MCP server (`filePath`) **or** as base64-encoded bytes (`data`) together with a `fileName`. Supported content is any binary Karakeep accepts (commonly PNG/JPEG images or PDFs).

**Input params:**
- `filePath` (string, optional) — path to a file on the MCP server's machine; read from disk, basename used as upload filename. Provide **either** `filePath` **or** `data` (with `fileName`), not both.
- `data` (string, optional) — base64-encoded file bytes; must accompany `fileName`.
- `fileName` (string, optional) — filename to record (required with `data`; overridden by `filePath`'s basename).
- `contentType` (string, optional) — MIME override (e.g. `image/png`); server ultimately determines the stored `contentType`.

**Output:** On success, a single text block: `Uploaded asset\nAsset ID: <assetId>\nContent type: <contentType>\nSize: <size> bytes\nFile name: <fileName>\n\nNext step: attach this asset to a bookmark using its Asset ID.` On failure, `toMcpToolError`.

**Notes (critical):** Body is `multipart/form-data`. The shared `karakeepClient` sets a global `'Content-Type': 'application/json'` header (`shared.ts:24`). openapi-fetch passes a FormData body through untouched but still merges the client's global `baseHeaders` — so the global JSON header would corrupt the multipart request and drop the boundary. The handler **must** unset it per-request with `headers: { 'Content-Type': null }` (openapi-fetch treats a null header value as an explicit un-set). Build FormData with `formData.append('file', new Blob([bytes], contentType ? { type: contentType } : undefined), fileName)` exactly as `apps/cli/src/commands/bookmarks.ts:246-247`. The SDK types the file field as `unknown`, so pass the body with a cast: `body: formData as unknown as { file: unknown }`. Response 200 is `UploadedAsset { assetId, contentType, size, fileName }` (all required) — read `res.data` directly, no helper. Validate exactly one of `filePath`/`data` is provided (and `data` is paired with `fileName`), else `toMcpToolError` with a clear message (mirror the `update-list` empty-body validation, `lists.ts:111-115`). Read files with `fs.readFileSync` + `path.basename` (Node built-ins; mcp targets node22, CLI uses the same imports).

#### `get-asset` — `GET /assets/{assetId}`
**LLM description:** Download the binary content of a Karakeep asset by its `assetId` (e.g. an uploaded image or PDF). For image assets, the image is returned inline so it can be viewed directly. For non-image assets (such as PDFs) a short text summary (content type and size) is returned along with the raw bytes as an embedded resource. Use the `assetId` returned by `upload-asset` or found on an asset-type bookmark.

**Input params:**
- `assetId` (string, required) — matches the `AssetId` returned by `upload-asset` or referenced by an asset bookmark's `content.assetId`.

**Output:** For image content types (`contentType` starts with `image/`): an MCP image block `{ type: 'image', data: <base64>, mimeType: <contentType> }`. Otherwise: a text block `Asset <assetId>\nContent type: <contentType>\nSize: <bytes> bytes` followed by an embedded resource `{ type: 'resource', resource: { uri: 'karakeep://assets/<assetId>', mimeType: <contentType>, blob: <base64> } }`. On failure, `toMcpToolError`.

**Notes:** The 200 response is raw binary (SDK types it `content?: never`), so `res.data` is not JSON. Fetch via `karakeepClient.GET('/assets/{assetId}', { params: { path: { assetId } }, parseAs: 'arrayBuffer' })` → `{ data: ArrayBuffer, response: Response }`. Determine MIME from `res.response.headers.get('content-type')`. Compute size from `byteLength` and base64 via `Buffer.from(new Uint8Array(arrayBuffer)).toString('base64')`. openapi-fetch only populates `res.data` on `response.ok`; on non-2xx `res.data` is undefined — guard `if (!res.data) return toMcpToolError(res.error ?? 'Failed to fetch asset');` (a text/plain 401 body arrives as a string, which `toMcpToolError` handles). `parseAs` is a verified per-request option in the installed openapi-fetch. There is **no** JSON body — do not rely on one.

### Files to touch
- `apps/mcp/src/assets.ts`
- `apps/mcp/src/assets.test.ts`
- `apps/mcp/src/index.ts`

### SDK types to reuse
- `KarakeepAPISchemas['UploadedAsset']` (`assetId, contentType, size, fileName`) — POST /assets 200 shape.
- `KarakeepAPISchemas['AssetId']` (string) — path param for GET /assets/{assetId}.
- `paths['/assets']['post']` request body `components['schemas']['File to be uploaded'] = unknown` — FormData cast to `{ file: unknown }`.
- `CallToolResult` from `@modelcontextprotocol/sdk/types` — handler return type.
- `ImageContent` and `EmbeddedResource` from the MCP SDK types for `get-asset` output.

### Test plan
- New `assets.test.ts` using the `vi.hoisted` pattern from `lists.test.ts`; mock `./shared` (GET/POST/PUT/PATCH/DELETE + mockTool); import `{ uploadAssetHandler, getAssetHandler }`; reuse `textOf`.
- **upload-asset (base64):** POST resolves `{ assetId:'asset_1', contentType:'image/png', size:123, fileName:'a.png' }`; call `{ data, fileName:'a.png', contentType:'image/png' }`; assert text contains `Asset ID: asset_1`, `Content type: image/png`, `Size: 123 bytes`; assert POST called with `'/assets'`, body is a `FormData` instance, headers include `{ 'Content-Type': null }` (via `expect.objectContaining` + `toBeInstanceOf(FormData)`).
- **upload-asset (validation):** `{}` (neither) → `isError` naming filePath/data; `data` without `fileName` → `isError`; both `filePath` and `data` → `isError`. POST **not** called in these cases.
- **upload-asset (filePath):** `vi.mock('node:fs')` to return a Buffer; call `{ filePath:'/tmp/x.png' }`; assert POST called and basename `x.png` used as filename (or at least POST invoked once). Filesystem-mocked, no real disk.
- **upload-asset (error):** POST resolves `error` → `isError` with serialized error.
- **get-asset (image):** GET resolves `{ data: <arraybuffer>, response: { headers: new Headers({ 'content-type':'image/png' }) } }`; assert `GET('/assets/{assetId}', { params:{ path:{ assetId:'asset_1' } }, parseAs:'arrayBuffer' })`; assert `content[0].type === 'image'`, `mimeType === 'image/png'`, `data` is the base64 of the bytes.
- **get-asset (non-image):** ArrayBuffer with `application/pdf` → first block text `Content type: application/pdf` + "bytes"; second block `type: 'resource'` with `resource.mimeType === 'application/pdf'` and a base64 blob.
- **get-asset (error):** `{ data: undefined, error: 'Unauthorized' }` → `isError` with 'Unauthorized'.
- Run `pnpm --filter @karakeep/mcp test` + typecheck (confirms FormData cast and `parseAs` typing compile).

### Open questions
- **Accept `filePath`?** Mirrors CLI ergonomics but a remotely-hosted MCP server may not share the user's filesystem. Recommendation: support both; if scope must shrink, keep base64 `data`+`fileName` only (most portable) and drop `filePath`.
- **Large binaries in `get-asset`:** full inline base64 can be huge for big PDFs/videos. Recommendation: always return metadata; include base64 only up to a sane cap (~5–10 MB) and otherwise metadata + guidance. Confirm the cap.
- **Non-image representation:** embedded `resource` block (chosen) vs metadata-only text. Confirm target MCP clients render `type:'resource'` blobs; fall back to metadata-only if not.
- **`contentType` inference on upload:** the multipart schema has only a `file` field. Recommendation: set the Blob `type` when provided/inferable but treat the server's returned `contentType` as authoritative.

---

## W3-PR2 — Bookmark asset attach / replace / detach

**Wave:** W3 — Assets · **Complexity:** S · **Depends on:** W3-PR1 (flow + shared file, not blocking code)

### Summary
Adds three tools that let an agent manage binary assets on a bookmark: `attach-bookmark-asset` (POST /bookmarks/{bookmarkId}/assets), `replace-bookmark-asset` (PUT /bookmarks/{bookmarkId}/assets/{assetId}), and `detach-bookmark-asset` (DELETE /bookmarks/{bookmarkId}/assets/{assetId}). Binary upload is awkward over MCP, so these adopt the **out-of-band** pattern: none stream file bytes. `attach`/`replace` operate on an `assetId` that has already been uploaded (via W3-PR1's `upload-asset` or a direct POST /assets), and `attach-bookmark-asset` emits a ready-to-run curl recipe against the bearer-authenticated POST /assets endpoint so the agent can upload out-of-band and re-call the tool with the returned `assetId`.

> **Reality check:** the "signed-URL upload" endpoints in the original research (POST /bookmarks/{bookmarkId}/assets/request-upload, PUT /assets/upload) **do not exist** in `packages/open-api/karakeep-openapi-spec.json` or the SDK today — Karakeep only ships bearer-auth POST /assets. This PR ships only the three attach/replace/detach tools against verified endpoints and documents the signed-URL gap as a backend dependency rather than inventing SDK fields.

### Tools

#### `attach-bookmark-asset` — `POST /bookmarks/{bookmarkId}/assets`
**LLM description:** Attach a previously uploaded asset (image, PDF, screenshot, etc.) to a bookmark. Assets must be uploaded **first**, out-of-band, because binary bytes cannot be streamed through this tool. Two-step flow: (1) upload the file with a single HTTP call to `POST {KARAKEEP_API_ADDR}/api/v1/assets` as `multipart/form-data` with a `file` field and an `Authorization: Bearer <KARAKEEP_API_KEY>` header — the response returns the new `assetId`, `contentType`, `size`, and `fileName`. (2) Call this tool with that `assetId` to attach it. If you have not uploaded yet, call this tool **without** an `assetId` and it returns a ready-to-run curl command for step 1. `assetType` classifies the asset (use `userUploaded` for arbitrary files). Returns a confirmation with the attached `assetId`, `assetType`, and `fileName`.

**Input params:**
- `bookmarkId` (string, required).
- `assetId` (string, optional) — id of an already-uploaded asset (from POST /assets). Omit to get curl upload instructions instead of attaching.
- `assetType` (enum, optional, default `userUploaded`) — one of `linkHtmlContent|screenshot|pdf|assetScreenshot|bannerImage|fullPageArchive|video|bookmarkAsset|precrawledArchive|userUploaded|avatar|unknown`.

**Output:** On success: `Attached asset <id> (type: <assetType>, file: <fileName>) to bookmark <bookmarkId>.` (from the 201 body `{ id, assetType, fileName }`). Without `assetId`: a copy-paste curl recipe — `curl -X POST "$KARAKEEP_API_ADDR/api/v1/assets" -H "Authorization: Bearer $KARAKEEP_API_KEY" -F "file=@/path/to/your/file"` plus a note to re-invoke with the returned `assetId`. On failure: `toMcpToolError`.

**Notes:** The request body field is `id` (**not** `assetId`): `{ id: assetId, assetType }` (verified against `attachAssetToBookmark`, ~`karakeep-api.d.ts:1649`). `assetType` defaults to `userUploaded`. The no-`assetId` branch returns `isError: false` and does **not** call the API — a pure instructions response reachable without a network mock. Response is 201 `{ id, assetType, fileName? }` — use `res.data`.

#### `replace-bookmark-asset` — `PUT /bookmarks/{bookmarkId}/assets/{assetId}`
**LLM description:** Replace an existing asset on a bookmark with a different, already-uploaded asset. Like `attach-bookmark-asset`, the replacement must be uploaded out-of-band first (POST /assets, multipart `file`, Bearer auth) to obtain `newAssetId` — this tool does not accept binary bytes. Provide `bookmarkId`, the `assetId` currently on the bookmark, and the `newAssetId` to swap in.

**Input params:**
- `bookmarkId` (string, required).
- `assetId` (string, required) — the asset currently attached (being replaced); **path parameter**.
- `newAssetId` (string, required) — the new already-uploaded asset; sent in the **body**.

**Output:** On 204: `Replaced asset <assetId> with <newAssetId> on bookmark <bookmarkId>.` On failure: `toMcpToolError`.

**Notes:** 204 with **no body** — check `res.error` (not `!res.data`), like `delete-bookmark`/`add-bookmark-to-list`. Body is `{ assetId: newAssetId }` — the SDK body field is literally `assetId` (verified against `replaceAssetOnBookmark`), while the **path** parameter is the OLD `assetId`; the tool renames the body input to `newAssetId` to avoid collision. So `params.path = { bookmarkId, assetId }`, `body = { assetId: newAssetId }`.

#### `detach-bookmark-asset` — `DELETE /bookmarks/{bookmarkId}/assets/{assetId}`
**LLM description:** Detach an asset from a bookmark. This removes the association between the bookmark and the asset; it does not upload or download anything. Provide `bookmarkId` and `assetId`.

**Input params:**
- `bookmarkId` (string, required).
- `assetId` (string, required).

**Output:** On 204: `Detached asset <assetId> from bookmark <bookmarkId>.` On failure: `toMcpToolError`.

**Notes:** 204 with no body — check `res.error` not `!res.data`. Mirrors `remove-bookmark-from-list` exactly (path params only, no body).

### Files to touch
- `apps/mcp/src/assets.ts`
- `apps/mcp/src/assets.test.ts`
- `apps/mcp/src/index.ts` (`import "./assets.ts";` — already added by W3-PR1 if landed first)

### SDK types to reuse
- `KarakeepAPISchemas["UploadedAsset"]` — `{ assetId, contentType, size, fileName }` from POST /assets; reference it in the curl-instructions text so field names stay accurate.
- `attachAssetToBookmark` request body (`{ id: string; assetType: enum }`) and 201 response (`{ id, assetType, fileName? }`) — inferred by openapi-fetch from the typed path. Reuse the 12-value `assetType` enum for the zod input via `z.enum([...])`.
- `replaceAssetOnBookmark` body (`{ assetId: string }`) and `detachAssetFromBookmark` path params — inferred from the typed paths.
- No shared asset zod schema exists (unlike `zEditBookmarkListSchema`) — define input schemas inline with `z.string()`/`z.enum(...)`.

### Test plan
- New/extended `assets.test.ts` following the `vi.hoisted` pattern; import `{ attachBookmarkAssetHandler, replaceBookmarkAssetHandler, detachBookmarkAssetHandler }`; reuse `textOf`.
- **attach success:** POST resolves `{ id:'asset_1', assetType:'userUploaded', fileName:'photo.jpg' }`; call `{ bookmarkId:'bm_1', assetId:'asset_1', assetType:'userUploaded' }`; assert `POST('/bookmarks/{bookmarkId}/assets', { params:{ path:{ bookmarkId:'bm_1' } }, body:{ id:'asset_1', assetType:'userUploaded' } })` (**body field is `id`**); text contains `asset_1` + `photo.jpg`.
- **attach defaulting:** `{ bookmarkId, assetId }` only → `assetType` defaults to `userUploaded` in the body.
- **attach instructions branch:** `{ bookmarkId:'bm_1' }`, no `assetId` → POST **not** called, `isError` falsy, text contains `curl` + `/api/v1/assets`.
- **attach error:** POST resolves `error` → `isError` with serialized error.
- **replace success:** PUT resolves 204 → `{ bookmarkId:'bm_1', assetId:'old_1', newAssetId:'new_1' }` → assert `PUT('/bookmarks/{bookmarkId}/assets/{assetId}', { params:{ path:{ bookmarkId:'bm_1', assetId:'old_1' } }, body:{ assetId:'new_1' } })`; text contains `old_1` + `new_1`.
- **replace error:** PUT resolves `{ error: { code:'NOT_FOUND' } }` → `isError` (confirms handler checks `res.error`, not `res.data`).
- **detach success/error:** DELETE 204 → `DELETE('/bookmarks/{bookmarkId}/assets/{assetId}', { params:{ path:{ bookmarkId:'bm_1', assetId:'asset_1' } } })`, text contains "Detached"; `error` → `isError`.
- Run the mcp vitest suite to confirm no regressions.

### Open questions
- **Signed-URL uploads:** the true pre-signed flow requires a Karakeep backend change (endpoints don't exist). Confirm whether backend signed-upload is a separate wave; until then `attach-bookmark-asset` points at bearer-auth POST /assets via curl. Acceptable for W3-PR2, or block on backend?
- **Bearer key in the curl recipe:** the out-of-band upload reuses the MCP server's API key rather than a short-lived token — a security trade-off vs the Outline signed-URL model. Confirm acceptable, or gate the instructions behind an env flag.
- **Default `assetType`:** `userUploaded`. Confirm it matches product expectations for agent-attached files.
- **Old-blob cleanup on replace:** the PUT only reassociates; it does not delete the old asset's stored bytes. Out of scope unless a delete-asset endpoint exists (none found).

---

## W4 — Add `create-tag`

**Wave:** W4 — Tags · **Complexity:** S · **Depends on:** —

### Summary
Adds a single tool `create-tag` (POST /tags) that explicitly creates a tag. Today tags are only ever created as a side effect of attaching them by name (`attach-tag-to-bookmark`); there is no way to pre-create an empty tag. This lets an LLM establish a taxonomy up front. Critically, the POST /tags 201 response returns only `{ id, name }` (**not** the full `Tag` schema with `numBookmarks`/`numBookmarksByAttachedType`), so `compactTag` **cannot** be used — output is a small text template.

### Tools

#### `create-tag` — `POST /tags`
**LLM description:** Create a new tag by name. Tags are normalized by the server (trimmed and converted to your preferred tag style), so the stored name may differ slightly from the input. Note: attaching a tag to a bookmark by name already auto-creates it; use this tool only when you want to create a tag explicitly without attaching it to anything (for example, to set up a taxonomy in advance). Returns the new tag's id and normalized name.

**Input params:**
- `name` (string, required) — `z.string().min(1)`; will be normalized (trimmed and restyled) by the server.

**Output:** On success: `Created tag "<normalized name>" (id: <id>).` (name/id from the 201 body `{ id, name }`). On failure: `toMcpToolError(res.error)`.

**Notes:** Do **not** call `compactTag` — the 201 body lacks `numBookmarks`/`numBookmarksByAttachedType`. Input schema is a plain field object (not `z.object()`) matching `update-tag`: `{ name: z.string().min(1).describe(...) }`. Straight body pass-through: `karakeepClient.POST("/tags", { body: { name } })` (no `pickDefined` — single required field). Guard `if (!res.data) return toMcpToolError(res.error);` (mirrors `get-tag`/`update-tag`). Reusing `zCreateTagRequestSchema` from `@karakeep/shared/types/tags` is **not** recommended: it applies a `normalizeTagName` transform that would double-normalize (server already normalizes) and is a `z.object()` not a field-shape; `update-tag` likewise uses plain `z.string().min(1)`.

### Files to touch
- `apps/mcp/src/tags.ts`
- `apps/mcp/src/tags.test.ts`

### SDK types to reuse
- `operations["createTag"]` (request `{ name: string }`, 201 `{ id: string; name: string }`) — accessed implicitly via the typed `karakeepClient.POST("/tags", ...)`, no explicit import.
- `KarakeepAPISchemas["Error"]` — already consumed via `toMcpToolError`.
- `zCreateTagRequestSchema` — available but **not** recommended (see notes / open questions).

### Test plan
- Add a `describe("create-tag")` block to `tags.test.ts`, importing `createTagHandler`.
- **Success:** POST resolves `{ id: "tag_99", name: "rust" }`; call `{ name: "Rust" }`; assert `POST("/tags", { body: { name: "Rust" } })`; `isError` falsy; text contains `Created tag "rust"` and `id: tag_99`.
- **Error:** POST resolves `{ error: { code: "BAD_REQUEST", message: "bad" } }`; `isError` true with serialized error text.
- Existing `beforeEach` already resets `mockClient.POST` — no new setup.
- Run `pnpm --filter @karakeep/mcp test` + typecheck.

### Open questions
- **Reuse shared schema?** `zCreateTagRequestSchema`/`normalizeTagName` would pre-normalize client-side. Recommendation: defer all normalization to the server (matching `update-tag`), use plain `z.string().min(1)`.
- **Duplicate-name behavior:** the server may return an error or the existing tag. The spec surfaces whatever the API returns. Confirm duplicate-name semantics if a friendlier message is wanted.
- **Output wording:** is `Created tag "<name>" (id: <id>).` consistent with `update-tag`'s `Tag <id> renamed to "<name>".` and `delete-tag`'s message style?

---

## Out of scope / future

These waves deliberately skip the following (verified absent, deferred, or intentionally excluded):

- **Full Highlights CRUD suite** — W1-PR2 adds only read (`get-bookmark-highlights`). Create/update/delete highlight tools are deferred.
- **`summarize-bookmark`** — excluded on purpose; the model can summarize fetched content itself, so a server-side summarize tool adds little.
- **`users/me` + user stats** — no account/profile or usage-stats tools in these waves.
- **Backups** — no backup/export tooling.
- **Admin jobs** — no admin/maintenance/job-management tools.
- **Signed-URL asset uploads** — the pre-signed upload endpoints (`POST /bookmarks/{bookmarkId}/assets/request-upload`, `PUT /assets/upload`) **do not exist** in the current OpenAPI spec or SDK. W3-PR2 works around this with an out-of-band bearer-auth curl flow; a true signed-upload flow is a **backend dependency**, not an MCP-only PR.
