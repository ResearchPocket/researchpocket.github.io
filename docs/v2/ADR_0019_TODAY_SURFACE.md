# ADR 0019: Today — a derived reading queue

- Status: accepted and shipped (PR #231). It changes no contract.
- Date: 2026-12-02, trimmed 2026-12-05 to what was built

## Context

Page capture (ADR 0016) and assistance (ADR 0015) work on one open save or
document. The library as a whole could not answer two questions: what to read
next, and what to work on next. The usual answer is a feed with a stored
interest profile, engagement tracking, and a model that reorganizes the
library, which is what the product contract declines.

## Decision

A **Today** view sits beside the library and Zen. It is four short lists, not a
timeline:

- **Read next**: saves the owner has not written about, ranked.
- **From the archive**: the same, older than 90 days, rotated daily.
- **Pick up where you left off**: Zen documents with open todos, most recently
  edited first.
- **Loose ends**: saves with no tags.

It is a pure, synchronous projection over state the app already holds, in the
sense [ADR 0012](./ADR_0012_DERIVED_LIBRARY_GRAPH.md) set for the graph. It
stores nothing, synchronizes nothing, publishes nothing, and makes no request.

How a save is ranked:

- A save counts as *worked with* when it has a note or a Zen document mentions
  it. Everything else is a candidate.
- A tag carries weight when it sits on worked-with saves, favorites, Zen
  documents, or saves from the last two weeks.
- A candidate ranks higher when its tags carry weight, when it is a favorite,
  when its page is captured, and when it is recent. One tag leads at most two
  picks.

Three rules it must keep:

- **Reasons are stated.** A lane's heading gives the reason its saves share. A
  row adds one only when it is specific ("close to your work on #rust",
  "favorite"). There is no opaque score.
- **It is deterministic.** The same library on the same local day gives the
  same Today on every device. Rotation comes from the date, not from randomness
  or from what the owner clicked.
- **Nothing is recorded.** No read state, open count, dwell time, or click
  history. **Not now** hides a pick until reload and writes nothing. This is
  what separates the view from the "personal profile" the contract declines: it
  has no memory of its own.

The ranking is a view heuristic, not a domain rule, so it lives in the web
package beside the graph projection (`web/src/data/today.ts`). A CLI
`research next` would need it in the application layer; that is not decided.

## What Today must not become

No stored profile, no background fetch, no autonomous tagging or filing, no
unread badge or streak, and no model ranking of the whole library by default.

## Not decided

Two extensions were sketched and are not built. Each needs its own decision,
because each sends something off the device:

- **A briefing**: an explicit Refresh that searches the web (Firecrawl) for
  owner-written topics and shows unsaved pages as candidates.
- **Assistant help**: an owner-invoked request to order the queue or digest a
  briefing, under ADR 0015's rules.

## Alternatives considered

- **Track opens to learn what was read.** Rejected: a behavioural log that
  differs per device unless synchronized, and synchronizing it is a protocol
  change made for a heuristic.
- **Let a model rank the library.** Rejected as the default: it sends the
  library to a provider on every visit and gives no reason an owner can check.

## Verification

`web/src/data/today.test.mjs` covers the contract: worked-with saves are
excluded, reasons name only tags the owner has worked with, the result is
stable for a given day, and **Not now** only hides.
