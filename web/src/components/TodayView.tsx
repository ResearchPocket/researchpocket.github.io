import { useMemo, useState } from "react";

import { AppIcon } from "./AppIcon.tsx";
import type { GraphMentionSource } from "../data/graph.ts";
import {
  projectToday,
  type TodayDocumentInput,
  type TodayItemInput,
  type TodayPick,
} from "../data/today.ts";

/**
 * The reading desk: short lists derived from the library on this device. It
 * writes nothing and requests nothing (ADR 0019);
 * "Not now" is component state and is gone on reload.
 */
export function TodayView({
  documents,
  hidden,
  items,
  mentions,
  onOpenDocument,
  onOpenItem,
}: {
  documents: readonly TodayDocumentInput[];
  hidden: boolean;
  items: readonly TodayItemInput[];
  mentions: readonly GraphMentionSource[];
  onOpenDocument: (documentId: string) => void;
  onOpenItem: (itemId: string) => void;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  // The queue belongs to the day it was opened on; it is recomputed when the
  // view is shown again, not on a timer.
  const now = useMemo(() => new Date(), [hidden]);
  const today = useMemo(
    () => projectToday(items, documents, mentions, { now, skipped }),
    [documents, items, mentions, now, skipped],
  );
  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const documentsById = useMemo(
    () => new Map(documents.map((document) => [document.documentId, document])),
    [documents],
  );

  const skip = (itemId: string) => setSkipped((current) => new Set(current).add(itemId));
  const empty =
    today.readNext.length === 0 &&
    today.resurfaced.length === 0 &&
    today.openWork.length === 0 &&
    today.untagged.length === 0;

  // Each lane's title says why its saves are there, once. A row adds only
  // what differs from its neighbours: the source, a reason when there is a
  // specific one, and when it was saved.
  function lane(id: string, title: string, hint: string, picks: TodayPick[], canSkip: boolean) {
    if (picks.length === 0) return null;
    return (
      <section aria-labelledby={id} className="today-lane">
        <h3 id={id}>{title}<span>{hint}</span></h3>
        <ul>
          {picks.map((pick) => {
            const item = itemsById.get(pick.itemId);
            if (!item) return null;
            const label = item.title?.trim() || item.url;
            return (
              <li key={pick.itemId}>
                <button className="today-pick" onClick={() => onOpenItem(pick.itemId)} type="button">
                  <span className="today-pick-title">{label}</span>
                  <span className="today-pick-age">{pick.age}</span>
                  <span className="today-pick-meta">
                    {readHostname(item.url)}{pick.reason ? ` · ${pick.reason}` : ""}
                  </span>
                </button>
                {canSkip ? (
                  <button
                    aria-label={`Not now: ${label}`}
                    className="today-skip"
                    onClick={() => skip(pick.itemId)}
                    title="Not now"
                    type="button"
                  >
                    <AppIcon name="close" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  return (
    <section aria-labelledby="today-heading" className="today" hidden={hidden} id="today">
      <div className="today-column">
        <header className="today-header">
          <h2 id="today-heading">Today</h2>
          <span>
            {now.toLocaleDateString(undefined, { day: "numeric", month: "long", weekday: "long" })}
          </span>
        </header>

        {empty ? (
          <p className="today-empty">
            Nothing to suggest yet. Saves you have not written about, documents with open todos,
            and untagged saves will show up here.
          </p>
        ) : null}

        {lane("today-read-next", "Read next", "not written about yet", today.readNext, true)}
        {lane("today-archive", "From the archive", "saved over 3 months ago", today.resurfaced, true)}

        {today.openWork.length > 0 ? (
          <section aria-labelledby="today-open-work" className="today-lane">
            <h3 id="today-open-work">Pick up where you left off<span>open todos</span></h3>
            <ul>
              {today.openWork.map((work) => {
                const document = documentsById.get(work.documentId);
                return (
                  <li key={work.documentId}>
                    <button
                      className="today-pick"
                      onClick={() => onOpenDocument(work.documentId)}
                      type="button"
                    >
                      <span className="today-pick-title">
                        {document?.title?.trim() || "Untitled document"}
                      </span>
                      <span className="today-pick-age">
                        {work.open} of {work.total}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {lane(
          "today-loose-ends",
          "Loose ends",
          `${today.untaggedCount} without tags`,
          today.untagged,
          false,
        )}
      </div>
    </section>
  );
}

function readHostname(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "saved link";
  }
}
