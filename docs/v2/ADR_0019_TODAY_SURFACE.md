# ADR 0019: Today — a derived reading queue and owner-invoked discovery

- Status: proposed. The derived lanes (slice 1) change no contract and are
  being built now. The briefing and assistant lanes (slices 2–4) amend the
  contract and wait for this ADR to be accepted.
- Date: 2026-12-02
- Issues: to be filed (one epic, one issue per slice)
- Amends, once accepted: the AI non-goal wording in PRODUCT.md and AGENTS.md;
  [ADR 0015](./ADR_0015_BYOK_AI_ASSISTANCE.md) (two new assistant requests);
  [ADR 0016](./ADR_0016_BROWSER_PAGE_CAPTURE.md) (a second Firecrawl call);
  THREAT_MODEL.md (TM-14); WEB.md; DATA_AND_PRIVACY.md.

## Context

The owner app can now capture whole pages (ADR 0016) and ask a model about one
save or one document (ADR 0015). Everything it offers is still about a single
thing the owner has already opened. The library itself is only ever a list, a
graph, or a search box, so three questions go unanswered:

- **What should I read next?** Saves pile up. Nothing separates the ones the
  owner has worked with from the ones they have never come back to.
- **What should I work on next?** Zen documents hold open todos, and saves sit
  untagged, but no surface collects them.
- **What is new in the things I follow?** Finding new material happens outside
  the product, and capture is the only way back in.

A feed, a news page, and recommendations are the obvious answers. They are also
what the product contract declines when they are built the usual way: a stored
interest profile, background fetching, engagement tracking, and a model that
reorganizes the library on its own. This ADR says how to give the owner those
three answers without any of that.

## Decision

### One surface, four lanes

A new owner-app view, **Today**, sits beside the library and Zen. It is a
reading desk, not a timeline: short lists, each entry carrying the reason it is
there, nothing infinite.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Today                                           Wed 2 Dec            │
│                                                                      │
│ READ NEXT                                                            │
│ ┌──────────────────────────────────────────────────────────────────┐ │
│ │ Structured concurrency in Rust                         Not now   │ │
│ │ without.boats · Close to your work on #rust · saved 3 weeks ago  │ │
│ ├──────────────────────────────────────────────────────────────────┤ │
│ │ Local-first software, five years on                    Not now   │ │
│ │ inkandswitch.com · A favorite you have not written about         │ │
│ └──────────────────────────────────────────────────────────────────┘ │
│                                                                      │
│ FROM THE ARCHIVE                                                     │
│ │ The log: what every engineer should know               Not now   │ │
│ │ engineering.linkedin.com · Saved 8 months ago, untouched since   │ │
│                                                                      │
│ PICK UP WHERE YOU LEFT OFF                                           │
│ │ ≡ Sync protocol notes                 3 of 7 todos open · 2d ago │ │
│ │ ≡ Reading list: CRDT papers           1 of 4 todos open · 6d ago │ │
│                                                                      │
│ LOOSE ENDS                                                           │
│ │ 12 saves have no tags                                            │ │
│ │ Untitled gist                                 saved 4 days ago   │ │
│                                                                      │
│ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ slices 2–4, after acceptance ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │
│                                                                      │
│ BRIEFING                                 Topics: rust · crdt · edit  │
│ Sends 3 search queries → Firecrawl · about 6 credits      [Refresh]  │
│ ┌──────────────────────────────────────────────────────────────────┐ │
│ │ Loro 2.0 released                               Save   Dismiss   │ │
│ │ loro.dev · 2 days ago · topic: crdt                              │ │
│ └──────────────────────────────────────────────────────────────────┘ │
│ Fetched today 09:14. Kept in this browser only.                      │
│                                                                      │
│ Sends 14 titles, URLs, tags · 1.1k → Anthropic    [Ask for a plan]   │
└──────────────────────────────────────────────────────────────────────┘
```

On a phone the lanes stack in the same order in one column, and **Today** joins
the navigation strip.

### Lanes 1 and 2 are a derived view (slice 1)

**Read next**, **From the archive**, **Pick up where you left off**, and
**Loose ends** are a pure, synchronous projection over state the app already
holds, in the sense ADR 0012 established for the graph. They store nothing,
synchronize nothing, publish nothing, and make no network request.

Inputs are fields the owner already authored:

- A save counts as *worked with* when it has a note or a Zen document mentions
  it. Everything else is a candidate.
- A tag carries weight when it sits on worked-with saves, on favorites, on Zen
  documents, or on saves from the last two weeks.
- A candidate ranks higher when its tags carry weight, when it is a favorite,
  when its page is captured (readable offline), and when it is recent.
- **From the archive** draws from candidates older than 90 days.
- **Pick up where you left off** lists Zen documents with open todos, most
  recently edited first.
- **Loose ends** lists saves with no tags.

Three rules keep it honest:

- **Every pick has a stated reason** in the owner's own terms. The lane's
  heading gives the reason its saves share, once; a row adds one only when it
  is specific ("close to your work on #rust", "favorite"). There is no opaque
  score.
- **It is deterministic.** The same library on the same day gives the same
  Today on every device. Rotation comes from the date, not from randomness or
  from what the owner clicked.
- **Nothing is recorded.** There is no read state, no open count, no dwell
  time, and no click history. **Not now** hides a pick until the page reloads
  and writes nothing. Weights are recomputed on each render and discarded with
  the view. This is what separates the lane from the "personal profile" the
  contract declines: it has no memory of its own.

Acting on a pick uses what already exists: opening the Reader, opening the
document, or filtering the library.

The ranking is a view heuristic, not a domain rule, so it lives in the web
package beside the graph projection (`web/src/data/today.ts`). A CLI
`research next` would need the same function in the application layer; that is
recorded as a later decision, not part of this ADR.

### Lane 3, the briefing, is owner-invoked discovery (slice 2)

The briefing finds pages the owner has not saved. It is the only lane that
talks to the network, and it follows the assistant's rules.

- **Topics are authored.** The owner writes a short list of topics (up to 8,
  each up to 80 characters). The app may *suggest* topics from the heaviest
  tags; a suggestion becomes a topic only when the owner adds it. Tag names are
  never sent on their own.
- **Refresh is an explicit action.** There is no fetch on open, on a timer, on
  sync, or in the service worker. The line above the button names what is sent
  and the credit cost before the owner presses it.
- **The request is narrow.** One Firecrawl `POST /v2/search` per topic, limited
  to recent results, through the same key and the same reviewed origin as page
  capture. `api.firecrawl.dev` is already in `connect-src`, so the CSP does not
  change. Only the topic text and the key leave the browser. No library
  content, URL, or note is sent.
- **Results are candidates, not items.** They are filtered against URLs already
  in the library, shown with their source, age, and the topic that found them,
  and are otherwise inert. **Save** performs the ordinary `add` mutation, which
  then captures and syncs like any other save. **Dismiss** removes the card.
- **Storage is local-only.** Topics and the last briefing live in this
  browser's profile, outside the library replica, the outbox, sync, exports,
  and publications. The briefing is replaced on the next refresh and removed
  with the profile.
- **Results are untrusted.** Titles and snippets render as plain text. Result
  URLs must be absolute HTTP(S) and pass the same validation as a typed URL.

### Lane 4, assistant help, extends ADR 0015 (slices 3 and 4)

Two new requests, both owner-invoked, disclosed, bounded, and ephemeral:

| Feature | Sends | Returns |
| --- | --- | --- |
| Plan my reading | title, URL, and tags of up to 20 Today picks and the titles of documents with open todos | an order and one line per pick, shown in Today |
| Digest this briefing | title, URL, and snippet of the current briefing results | a short digest with links, shown above the briefing |

Neither sends notes or page bodies. Output is untrusted: it may only reorder
and annotate picks that already exist (unknown ids are dropped), and digest
links must match a briefing result. Nothing is written to the library. Keeping
a digest means choosing **Add to a document**, which is an ordinary Zen edit.

### What Today must not become

- **No stored profile.** No interest vector, embedding, ranking, or history is
  persisted or synchronized.
- **No background work.** No scheduled fetch, no push, no service-worker
  refresh. If the owner does not press a button, no request is made.
- **No autonomous change.** Today never tags, files, archives, or saves on its
  own.
- **No engagement mechanics.** No unread badge, no streak, no infinite scroll.
- **No second library.** Briefing results are not items until saved, and are
  never synchronized or published.
- **No RAG.** Model requests carry the bounded fields named above, not
  retrieved page bodies.

## Slices

| Slice | Delivers | Contract change |
| --- | --- | --- |
| 1 | Today view with the four derived lanes | none |
| 2 | Topics, briefing refresh, save and dismiss | this ADR; TM-14; WEB.md |
| 3 | Plan my reading | ADR 0015 table |
| 4 | Digest this briefing, add to a document | ADR 0015 table |

## Open decisions

- **Do topics sync?** Proposed: no, local-only, for the same reason assistant
  settings are. Syncing them would be a new library field and a protocol
  change, and can be decided once the lane has been used.
- **Followed sources.** A per-site lane ("new on this blog") needs either a
  Firecrawl scrape of an index page or a feed fetch. Feeds are not reachable
  from the browser without CORS, so this is deferred until the loopback UI can
  fetch natively.
- **Firecrawl search details.** The recency filter, news source, and per-query
  credit cost must be verified against the live API from the Pages origin
  before slice 2 is built, as ADR 0016 did for scrape.
- **Default view.** Zen stays the bare-URL view. Whether Today should replace
  it can be decided after slice 1 has been used for a while.

## Alternatives considered

- **Track opens to learn what was read.** Rejected. It is a behavioural log,
  it would differ per device unless synchronized, and synchronizing it is a
  protocol change made for a heuristic.
- **Let a model rank the whole library.** Rejected as the default. It sends
  the library to a provider on every visit and gives no reason an owner can
  check. It is offered instead as an explicit request over a bounded shortlist.
- **Background briefing through a scheduled job.** Rejected. It needs a key
  somewhere that runs unattended, and a request the owner did not ask for.
- **A hosted recommendation service.** Rejected for the reasons ADR 0015
  rejected a hosted proxy.

## Verification

- `web/src/data/today.test.mjs` covers the projection contract: worked-with
  saves are excluded, reasons name the owner's own tags, the result is stable
  for a given day, and **Not now** only hides.
- Slice 2 adds a stubbed-`fetch` test for the search request shape and the
  filtering of already-saved and non-HTTP(S) results.
