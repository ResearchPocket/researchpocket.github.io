# ResearchPocket V2 public site and hosted owner application

Status: public product explainer, offline owner editing, and private GitHub browser synchronization

This is the implementation reference. For current user workflows, start with
[Browser workspace](../guide/BROWSER.md), [Zen documents](../guide/ZEN.md),
[Capture and reading](../guide/READING.md), or [Sync and recovery](../guide/SYNC.md).
This document describes the 2.4.0 release.

## What works now

The static Pages build in `web/` has four deliberately separate entries. The
root is an indexable, script-free welcome, `/overview/` is the script-free
product explainer, and `/docs/` is an indexable React reference reader built from
an explicit allowlist of checked-in Markdown. `/app/` is the private owner
application and uses the same pinned Rust/Loro domain core as the native CLI. It
can initialize a browser library and add, search, edit,
favorite, tag, delete, and restore saves without a network connection. The UI
contains no sample library or alternate TypeScript merge rules.

The most recent successful browser item mutation exposes a visible Undo action
and `Ctrl+Z` or `Cmd+Z`. Undo is a new compensating mutation through the same
WASM and IndexedDB transaction boundary; it never deletes an outbox row or
rewrites immutable history. The token records the exact resulting item
projection and fails stale if any later local or remote item change intervenes.
Only the latest action is retained in memory. Delete remains recoverable through
the archive after dismissal or reload.

First run offers two explicit paths. Starting locally creates an empty browser
library. Restoring prepares the same empty local shell and opens private sync
before the owner makes a local mutation, allowing the pristine replica to adopt
an existing remote library identity. The public landing page remains reachable
from the owner workspace without clearing browser data.

Every local item action passes the current canonical snapshot into the WASM domain
boundary. One IndexedDB transaction then commits all of the following, or none
of them:

- the next full Loro snapshot;
- the allowlisted materialized item projection;
- the exact immutable update envelope and receipt;
- one durable outbox row; and
- the next fixed-width device sequence.

New outbox rows also carry a versioned, local-only presentation summary of the
accepted mutation. The Sync view uses it to list every pending add, edit,
favorite or tag change, delete, and restore without decoding the opaque Loro
payload or duplicating note and excerpt values. Older queued rows without a
summary remain visible as earlier local changes until acknowledged.

The WASM boundary also validates immutable operation packs and accepts their
exact embedded envelopes in one Loro session, reporting any causally deferred
indices. The browser GitHub adapter discovers exact protocol blobs, validates
immutable genesis and containers, applies unseen envelopes through this
boundary, serializes Contents API creates, and pulls once more after uploads or
branch-head races.

## Browser persistence

The local `researchpocket-profiles` registry selects an isolated library
namespace. The first profile adopts the historical `researchpocket-v2` database
without moving its data; additional profiles have distinct database, lock, and
channel names. Each library database is currently version 5 and contains these
stores:

| Store | Contents |
| --- | --- |
| `meta` | Library/device UUIDv7 identities, durable Loro peer ID, next sequence, creation time |
| `state` | Canonical Base64 snapshot and local update time |
| `items` | Rebuildable materialized private items for rendering/search |
| `batches` | Exact accepted immutable envelopes and origin |
| `outbox` | Pending local protocol paths, attempt count, sanitized error category, optional local-only change summary |
| `deferred` | Exact remote envelopes still missing a causal predecessor |
| `remoteObservations` | Protocol path, Git blob identity, observation time |
| `checkpoints` | Validated immutable checkpoints and their coverage |
| `selectedCheckpoint` | The checkpoint selected for the local replica |
| `capturedDocuments` | Content-addressed captured Markdown cached separately from item excerpts |
| `syncConfig` | Non-secret owner, repository, branch, and sanitized success/error times |
| `zenDocuments` | Projected document metadata and task counts, without bodies |
| `zenReplicas` | Per-document CRDT snapshots, read when a body is needed |
| `aggregateBatches` | Exact accepted aggregate-scoped envelopes, separate from protocol-v1 item batches |
| `aggregateOutbox` | Pending aggregate-scoped updates, including Zen changes |

Zen document writes atomically commit their replica, projected metadata,
aggregate envelope/outbox row, and next device sequence. Saves still use the
protocol-v1 item snapshot and outbox; the item-aggregate migration remains
deferred. Captured page bytes do not enter the item excerpt or Zen body unless
the owner explicitly authors that text there.

The library database has no credential, token, authorization-header, repository
secret, or generic settings store. Assistant settings and an opted-in provider
key live under a separate `assistant` record in the credential database
described below. The fine-grained PAT remains in private
JavaScript memory by default. Explicit **Remember token in this browser** consent
saves it after successful repository/library validation and sync in a separate
`<profile namespace>-credentials-v1` IndexedDB database. It holds one versioned
credential bound to the profile's owner, repository, branch, and library ID;
startup restores it only when every binding matches. No application retention
limit or additional unlock step is imposed. GitHub expiry/revocation still applies.

Existing tab-only `sessionStorage` tokens remain usable in their tab, but are
never silently persisted. New connections offer memory-only or persistent
retention. Unchecking remembering removes the saved and legacy session copies
while keeping active in-memory connections; **Forget token** also clears active
copies across tabs. Profile deletion removes the saved token. A non-secret
revision remains in the credential database to reject a late save after forget.
Broadcast messages contain only invalidation commands, never credentials.

Authentication, authorization, protocol-integrity, library mismatch, and
upgrade-required failures forget active and saved token copies while preserving
the durable outbox. Transport failures and rate limits retain saved credentials.
Blocked credential storage leaves the connection usable in memory with a notice.
The credential database never participates in snapshots, outbox transactions,
exports, sync, or publication. See [ADR 0013](./ADR_0013_REMEMBER_BROWSER_TOKEN.md).

Writes serialize across tabs with the Web Locks API. Browsers without Web Locks
can read an existing library but fail closed before writing, because an in-tab
queue cannot protect a shared device sequence from another tab. A
`BroadcastChannel` refreshes other open tabs after a committed change. The
canonical IndexedDB transaction remains the authority if a tab crashes or a
WASM result cannot be persisted.

## Static and offline boundary

The owner application bundles React, IndexedDB helpers, JavaScript, CSS,
same-origin Berkeley Mono webfonts, and the WASM domain artifact. The public
root and overview load only the shared first-party CSS and bundled font files.
The reference reader loads React and the reviewed Markdown corpus, but it does
not initialize IndexedDB, WASM, synchronization, or a service worker. No entry
loads a remote third-party runtime script, font, image, analytics, or error
reporter.
Production builds omit source maps.

The shared Markdown component parses `$...$` and `\(...\)` inline math plus
`$$...$$` and `\[...\]` display math, then renders them with KaTeX. It also
recognizes escaped vector sequences retained by Firecrawl, such as
`\\x\_1, \\x\_2, \\ldots, \\x\_t`, without requiring a user to rewrite the
excerpt. Source-specific color macros degrade to uncolored notation. For
example, $E = mc^2$ remains in the text flow, while a display expression is
contained horizontally on narrow screens:

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

KaTeX emits semantic MathML for the browser to lay out with its native math
support. Rendering therefore adds no KaTeX font payload or inline positioning
styles and never loads a CDN, script, font, or service. Malformed expressions
remain visible as source text instead of crashing the Reader. Code spans and
fenced code blocks retain literal dollar signs and TeX.

The public documents' CSP allows only same-origin resources and connections to
`https://api.github.com`. The owner app additionally allows the reviewed
assistant provider origins, the Firecrawl page-capture origin, and loopback model
servers listed in `src/assistant/providers.json`, and omits `upgrade-insecure-requests` so loopback
HTTP is not rewritten; `check:dist` fails if either policy drifts from that
registry. The service worker is registered at `/` so dedicated worker clients
under `/assets/` are controlled too (ADR 0017). It handles only allowlisted owner
navigations and GETs for the owner build graph and its WASM dependencies.
Public landing and documentation navigations bypass its offline handler.
It explicitly bypasses all GitHub API
traffic, cross-origin traffic, and non-GET requests, so it cannot cache a token,
private API response, or upload body.

Retained Markdown images are inert by default. Inside the owner Reader, an
explicit action may load HTTPS images for one item until that Reader closes.
Relative sources resolve against the saved URL, invalid and non-HTTPS sources
stay inert, and image requests carry no referrer. The permission is presentation
state only: it is not persisted, synchronized, exported, or published. Public
documentation Markdown never enables this owner-only path.

Once loaded, an image is an accessible expansion control that opens a contained
viewer. The viewer restores focus when closed and uses the same validated image
URL, consent state, and no-referrer request policy. A browser-local Appearance
preference controls the solid background behind inline and expanded images so
transparent diagrams remain legible. That preference is ordinary local UI
state; it does not enter item data, protocol updates, exports, or publications.

On narrow viewports, the owner shell and Reader use document-level vertical
scrolling. The bottom action row remains sticky, but it does not replace the
document scroller; this lets mobile browsers respond normally to scroll gestures
and collapse their own toolbar. The compact masthead keeps the Library identity,
optional library selector, and local-state indicator on one row.

The canonical deployment is the organization site at
`https://researchpocket.github.io/`, with owner mode under `/app/`. Noindex
compatibility documents at the former `/ResearchPocket/` paths preserve query
and hash fragments, remove only ResearchPocket's retired worker scopes and
shell cache, and redirect on the same origin. IndexedDB therefore remains the
same local library; the URL migration does not copy or rewrite private state.
Once the current shell is installed, the service worker redirects the exact
former owner entry paths to `/app/` offline as well. It retires the old app-only
worker scope after the replacement has activated.

Vite development servers generate a fresh nonce when they start and attach it
to development-only injected scripts and styles. This keeps CSS hot reload and
the error overlay usable under CSP without adding `unsafe-inline`. Production
builds contain neither that nonce nor a nonce source; they continue to load only
the external same-origin bundles allowed by the checked-in policy.

Clearing browser site data deletes this device-local replica. Once a successful
private sync has drained the outbox, another pristine browser or CLI device can
restore the library from immutable repository genesis and operations. Unsynced
changes remain only in the current browser, and the UI reports their pending
count rather than implying they are already backed up.

Installation precaches the owner entry's static graph, its fonts and favicon,
the domain worker, and the WASM module that worker loads (read from the cached
worker script, because the worker bundle is outside the entry manifest). Fonts
and same-origin images are served from that cache, so an installed app reloads
and opens its domain worker offline. `bun run build` ends with
`check:offline`, which runs the built service worker against `dist/`, installs
it using the actual registration routine, checks worker-client scope matching,
cuts the network, and requires the navigation, app script, worker, WASM,
font, and favicon to come from the cache. Legacy Home Screen entry redirects
and exclusion of unrelated/private responses are checked too. This simulated
contract supplements headed browser and physical iOS checks; it does not run
a browser engine. Lazily loaded chunks such as the
assistant SDK are cached on first use.

## Owner synchronization lifecycle

The owner supplies `OWNER/REPOSITORY`, an optional branch, and an expiring
fine-grained PAT restricted to that private repository with Contents read/write.
Repository coordinates and sanitized timestamps persist; the PAT follows the
memory/opt-in persistent credential boundary above. The browser rejects public, archived, disabled,
unavailable, read-only, mismatched-library, malformed, or unsupported remotes
before uploading queued work.

One browser upload loop runs under a Web Lock. A cycle validates immutable
genesis, discovers the Git tree, downloads and applies every unseen direct or
packed operation, groups the exact starting outbox bytes into one bounded
content-addressed pack when more than one change is waiting, uploads it, and
pulls again. A single pending envelope remains a direct operation file. Existing
identical paths acknowledge every represented outbox row; byte-different paths
stop as integrity failures. `409`, `422`, ambiguous transport errors, rate
limits, and server failures leave the exact outbox intact for bounded or later
retry. Changes created after pack preparation wait for the next cycle. Visible
owner tabs coalesce local-change notifications through a five-second quiet
window so a normal curation burst shares one pack. Manual sync, startup, focus,
and network recovery remain immediate, and visible tabs still refresh every 60
seconds. A local change arriving during a running cycle guarantees a follow-up
flush instead of waiting for the periodic timer.

Once a pack-enabled client has uploaded the first operation pack, every browser
and native client for that private library must run a pack-aware release. Older
preview clients encounter the recognized unsupported object and stop rather
than silently miss changes.

An edit form carries the note value it originally displayed. If synchronization
or another tab changes that note before submission, the shared WASM mutation
boundary rejects the stale replacement before creating an envelope; the owner
reopens the form against the merged text instead of overwriting it.

## Build and Pages deployment

The locked build requires Node.js 22.12 or newer, Bun 1.3.13, Rust 1.97, the
`wasm32-unknown-unknown` target, and `wasm-bindgen-cli` 0.2.126:

```sh
cd web
bun install --frozen-lockfile
bun run build
```

The build compiles `research-domain` to WASM, generates the local JavaScript
bridge, runs strict TypeScript and policy checking, and emits the root welcome,
product overview, Markdown-backed reference guide, and relative-path owner app.
The protected
source repository is also the reserved organization Pages repository,
`ResearchPocket/researchpocket.github.io`; its workflow performs the same build
and deploys only `web/dist/`. The former repository URL continues through
GitHub's repository redirect, while the generated compatibility documents own
the former Pages paths. The owner PAT is scoped to a different private data
repository and therefore cannot modify the application JavaScript it executes.

The complete credential and publication boundary remains in
[THREAT_MODEL.md](./THREAT_MODEL.md), and immutable replay behavior remains in
[SYNC_PROTOCOL.md](./SYNC_PROTOCOL.md).

## Zen links and backlinks

In a Zen document's edit mode, type `[[` and a title or URL to find an existing
document or saved item. Use Up/Down and Enter to insert a link; Escape dismisses
suggestions without closing the document. On touch screens, use the toolbar's
link icon (**Insert link**), search, and tap a result. The selection becomes ordinary Markdown containing the
target UUID. Renaming a target changes its displayed title without breaking links.

Document links open in Zen; saved-item links open the local Reader. Each target
has a **Linked from** list of live Zen documents referencing it. Backlinks are
derived locally when a target is open, work offline, and are never stored as an
index or sent to GitHub. Missing or deleted document targets remain visibly
unavailable. Saved-item private notes are outside this first completion surface.
See [ADR 0014](./ADR_0014_ZEN_LINK_COMPLETION.md).

## Today

**Today** (`/app/#today`, `Ctrl T` on macOS, `Ctrl Alt T` elsewhere) lists what
to read and work on next: *Read next*, *From the archive*, *Pick up where you
left off*, and *Loose ends*. It is a derived view in the sense of
[ADR 0012](./ADR_0012_DERIVED_LIBRARY_GRAPH.md), specified by
[ADR 0019](./ADR_0019_TODAY_SURFACE.md):

- It reads notes, Zen mentions, tags, favorites, captured-page presence, save
  dates, and open todos already in memory, through `web/src/data/today.ts`.
- It makes no network request and writes nothing to IndexedDB, the outbox, or
  `localStorage`. There is no read state. **Not now** is component state and
  is gone on reload.
- The same library gives the same picks on every device for a given local day.

The briefing and assistant lanes in ADR 0019 are not shipped.

## Assistant

**Settings → Assistant** connects a model provider with the owner's own key:
OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI,
Together AI, or a server on loopback (Ollama, LM Studio, or any
OpenAI-compatible gateway). **Test and save** sends one short completion before
storing the configuration; **Load models** lists the provider's chat models.
The AI SDK adapters in `src/assistant/client.ts` are a separate chunk that
downloads only on first use and is runtime-cached for offline reuse; the
service worker does not precache it.

With a provider configured, the Reader shows an inline **Assistant** panel under
the title and tags. It offers **Suggest tags**, **Summarize**, and **Suggest title**, previews the fields each
request sends, and asks once per provider before the first request. Tag
suggestions appear as toggles—existing tags preselected, new ones marked—and
**Add tags** applies the selection as one undoable item edit. A summary streams
into an inert draft; **Add to note** appends it through the note mutation, which
keeps stale-note protection and character-level merging. Nothing is stored
until the owner accepts it.

Prompts, payload bounds, and output parsing live in `src/assistant/prompts.ts`.
Settings and an opted-in key are stored per library in the credential database
and never sync. See [ADR 0015](./ADR_0015_BYOK_AI_ASSISTANCE.md).

### Reader frame

An open save has one home for each kind of action. The toolbar holds only
back, the source host, favorite, and edit. The column is the title, one meta
line, tags, a one-line note strip when a note exists, and then the page. Every
other action lives in three tools: **Note** (read it, or type it and press
**Done**), **Assist** (the assistant's actions and proposals), and **Details**
(page capture, source, linked-from, edit details, copy link, and archive). On a
wide window the tools are a panel beside the page, shown or hidden from the
toolbar; on a phone they are a bar at the foot of the screen and an open tool
rises over the page. A wide window remembers the panel's last state (a tool,
or closed) in `localStorage` as a browser-local preference; a phone always
opens on the page. All three tools are built from the same parts: a labelled
section, plain text, and full-width action rows. Editing replaces the toolbar with **Cancel** and **Save**, hides the
tools, and edits the title and one body at a time (**Excerpt** or **Note**) in
place. The proposal and its mockups are in
[`sketches/document-frame`](./sketches/document-frame/README.md); Zen does not
use the frame yet.

### Page capture

**Settings → Assistant → Page capture** takes a Firecrawl key, checked with
Firecrawl's credit-usage endpoint (no credit spent), and one choice: **Capture
each new save**, on by default. The excerpt is the save's editable body,
edited in place when the Reader's pencil turns the Reader into the editor
(title, tags, excerpt, note, with Save and Cancel in the sticky toolbar); the
list and palette Edit save dialog has no excerpt field. A
captured page is shown only while a save has no excerpt, labelled as the
original page; editing it saves the trimmed text as the excerpt. **Use as
excerpt** copies the original into the excerpt with Undo, and **Recapture** fetches
it again without replacing anything: the new page is held in the tab until the
owner chooses **Replace saved page** (with Undo) or discards it. **Capture page** is offered on every saved item, in the Reader and in
the library row's menu, whether or not a key is set up; without a key in the
tab it opens these settings instead of sending anything.
`src/capture/firecrawl.ts` sends the CLI's exact `/v2/scrape` request with an
8 MiB response bound; the domain core's `createCapturedDocument` normalizes,
bounds, and hashes the Markdown. The page is stored as a pending entry in
`capturedDocuments` before an `edit` mutation attaches its reference, and the
next sync uploads pending pages, create-only, before any queued update. The key
follows the assistant key's memory and opt-in lifecycle under its own credential
record. See [ADR 0016](./ADR_0016_BROWSER_PAGE_CAPTURE.md).
