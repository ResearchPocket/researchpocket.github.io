# ResearchPocket V2 Roadmap

What is shipped, what is left before V2 parity, and what is only an idea. The
rules every change must keep are in [AGENTS.md](../../AGENTS.md) and the
[product contract](./PRODUCT.md); how issues are tracked and when one is done
is in AGENTS.md too. They are not repeated here.

## Shipped

Released as 2.0 through 2.4; details are in the [release notes](../releases/).

- **Contract and safety.** Product contract, threat model, sync protocol, CI
  baseline, and no dependency on the retired Pocket service.
- **Protocol and persistence.** Pinned Loro in Rust and WASM, the SQLite
  projection with full-text search and a transactional outbox, checkpoints, and
  read-only idempotent V1 import.
- **CLI and TUI.** Capture, edit, search, delete and restore, enrichment, and
  the `researchpocket://` browser capture handler, offline.
- **Synchronization.** Immutable update batches and packs in a private GitHub
  repository, with retries, checkpoints, and full restore on a new device.
- **Hosted owner app.** The offline-capable GitHub Pages app on the same WASM
  core, with Zen documents, the library graph, the Reader, page capture,
  bring-your-own-key assistance, and the Today view.

## Left before V2 parity

These are the remaining gates from [ADR 0006](./ADR_0006_STAGED_V2_PARITY.md).
A surface counts only when its gate is demonstrated, not when its issues close.

| Work | Gate |
| --- | --- |
| **Local web UI** (`research ui`) | Every core workflow runs offline through the loopback API, and security tests reject a missing session credential, a foreign origin, a non-loopback bind, and cross-origin control. |
| **Collections and selective publication** | Select, preview, publish, unpublish, and republish give deterministic output; negative scans find no private item or field in any artifact; unresolved visibility stays private; a reader needs no JavaScript or account. |
| **Broader import and export** | Pocket, bookmarks, JSON, and CSV import, and a canonical export that round-trips. |
| **Release hardening** | Supported platforms pass, a clean-room restore drill succeeds, no open P0/P1 correctness or privacy defect remains, and the legacy repositories carry deprecation notices. |

## Today

The Today view is shipped: four lanes worked out in the browser from the
library, storing nothing and sending nothing.
[ADR 0019](./ADR_0019_TODAY_SURFACE.md) records that decision.

A briefing of new pages on owner-written topics, and assistant help ordering
the queue, are ideas only. Neither is scheduled, and each needs its own
decision before any work starts.

## Ideas, not scheduled

- **A relay for faster convergence between the owner's devices.** A fan-out
  pipe for the same immutable envelopes, never authoritative, costing only
  latency when it is down. It is blocked on two things: a relay is a new party
  that sees payload bytes, so encryption behind the storage boundary would have
  to come first, and envelopes are not signed, so per-device signing keys would
  be a protocol change. Both are ADR-sized.
