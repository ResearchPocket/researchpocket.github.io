/**
 * Today is a derived, in-memory projection in the sense ADR 0012 set for the
 * graph: it reads fields the owner already authored, stores nothing, and makes
 * no request. There is no read state and no click history; the weights below
 * are recomputed on every call and discarded with the view (ADR 0019).
 *
 * Everything here is pure and synchronous, and the same library on the same
 * local day gives the same result on every device.
 */

import type { GraphMentionSource } from "./graph.ts";

/** The item shape the projection needs — a structural subset of `LibraryItem`. */
export interface TodayItemInput {
  id: string;
  url: string;
  title?: string | null;
  note?: string | null;
  tags: string[];
  favorite: boolean;
  deleted?: boolean;
  savedAt: string;
  capturedDocument?: unknown;
}

/** A structural subset of `PersistedZenDocument`. */
export interface TodayDocumentInput {
  documentId: string;
  title: string | null;
  todoTotal: number;
  todoDone: number;
  editedAt: string;
  tags: string[];
  deleted: boolean;
}

export interface TodayPick {
  itemId: string;
  /**
   * Why this save is here, in the owner's own terms, when the lane's own
   * title does not already say it.
   */
  reason: string | null;
  /** "3 weeks ago": when it was saved. */
  age: string;
}

export interface TodayOpenWork {
  documentId: string;
  open: number;
  total: number;
}

export interface TodayProjection {
  readNext: TodayPick[];
  resurfaced: TodayPick[];
  openWork: TodayOpenWork[];
  untagged: TodayPick[];
  /** Every active save without a tag, not only the ones listed. */
  untaggedCount: number;
}

export interface TodayOptions {
  now: Date;
  /** Picks hidden by "Not now". They still inform the tag weights. */
  skipped?: ReadonlySet<string>;
}

export const READ_NEXT_LIMIT = 6;
export const RESURFACED_LIMIT = 3;
export const OPEN_WORK_LIMIT = 5;
export const UNTAGGED_LIMIT = 3;

/** One tag may lead this many picks, so one busy topic cannot fill the lane. */
const MAX_PICKS_PER_TAG = 2;
const RESURFACE_AFTER_DAYS = 90;
const MOMENTUM_DAYS = 14;
const RECENCY_HALF_LIFE_DAYS = 30;
const DAY_MS = 86_400_000;

const WEIGHT_WORK = 2;
const WEIGHT_FAVORITE = 1;
const WEIGHT_MOMENTUM = 1;

export function projectToday(
  items: readonly TodayItemInput[],
  documents: readonly TodayDocumentInput[],
  mentions: readonly GraphMentionSource[],
  { now, skipped }: TodayOptions,
): TodayProjection {
  const day = dayKey(now);
  const active = items.filter((item) => !item.deleted);
  const mentioned = new Set(mentions.flatMap((source) => source.itemIds));
  const workedWith = (item: TodayItemInput) => Boolean(item.note?.trim()) || mentioned.has(item.id);
  const ageDays = (item: TodayItemInput) =>
    Math.max(0, (now.getTime() - Date.parse(item.savedAt)) / DAY_MS || 0);

  // `work` is the part of a tag's weight that comes from notes, mentions and
  // documents: the only part a reason is allowed to cite.
  const interest = new Map<string, number>();
  const work = new Map<string, number>();
  const add = (weights: Map<string, number>, tags: readonly string[], amount: number) => {
    for (const tag of tags) weights.set(tag, (weights.get(tag) ?? 0) + amount);
  };
  const ownWeight = (item: TodayItemInput) =>
    (item.favorite ? WEIGHT_FAVORITE : 0) + (ageDays(item) <= MOMENTUM_DAYS ? WEIGHT_MOMENTUM : 0);

  for (const item of active) {
    if (workedWith(item)) {
      add(interest, item.tags, WEIGHT_WORK);
      add(work, item.tags, WEIGHT_WORK);
    }
    add(interest, item.tags, ownWeight(item));
  }
  for (const document of documents) {
    if (document.deleted) continue;
    add(interest, document.tags, WEIGHT_WORK);
    add(work, document.tags, WEIGHT_WORK);
  }
  const heaviest = Math.max(1, ...interest.values());

  const candidates = active
    .filter((item) => !workedWith(item) && !skipped?.has(item.id))
    .map((item) => {
      // A candidate's own favorite and recency must not vouch for its own tags.
      const own = ownWeight(item);
      let leadTag: string | null = null;
      let leadWeight = 0;
      // Sorted, so equal weights always resolve to the same tag.
      for (const tag of [...item.tags].sort()) {
        const weight = (interest.get(tag) ?? 0) - own;
        if (weight > leadWeight) {
          leadTag = tag;
          leadWeight = weight;
        }
      }
      const age = ageDays(item);
      const score =
        0.45 * Math.min(1, leadWeight / heaviest) +
        0.15 * (item.favorite ? 1 : 0) +
        0.1 * (item.capturedDocument ? 1 : 0) +
        0.2 * 0.5 ** (age / RECENCY_HALF_LIFE_DAYS) +
        0.1 * dailyFraction(`${day}:${item.id}`);
      return { item, age, leadTag, score };
    })
    .sort((left, right) => right.score - left.score || compareIds(left.item.id, right.item.id));

  const readNext: TodayPick[] = [];
  const taken = new Set<string>();
  const perTag = new Map<string, number>();
  for (const candidate of candidates) {
    if (readNext.length === READ_NEXT_LIMIT) break;
    const { item, leadTag, age } = candidate;
    if (leadTag !== null) {
      const used = perTag.get(leadTag) ?? 0;
      if (used >= MAX_PICKS_PER_TAG) continue;
      perTag.set(leadTag, used + 1);
    }
    taken.add(item.id);
    const cited = leadTag !== null && (work.get(leadTag) ?? 0) > 0;
    readNext.push({
      itemId: item.id,
      reason: cited ? `close to your work on #${leadTag}` : item.favorite ? "favorite" : null,
      age: formatAge(age),
    });
  }

  const resurfaced = candidates
    .filter(({ item, age }) => age >= RESURFACE_AFTER_DAYS && !taken.has(item.id))
    .map((candidate) => ({ ...candidate, order: dailyFraction(`${day}:archive:${candidate.item.id}`) }))
    .sort((left, right) => right.order - left.order || compareIds(left.item.id, right.item.id))
    .slice(0, RESURFACED_LIMIT)
    .map(({ item, age }) => {
      taken.add(item.id);
      return { itemId: item.id, reason: null, age: formatAge(age) };
    });

  const allUntagged = active.filter((item) => item.tags.length === 0);
  const untagged = allUntagged
    .filter((item) => !taken.has(item.id) && !skipped?.has(item.id))
    .sort((left, right) => ageDays(left) - ageDays(right) || compareIds(left.id, right.id))
    .slice(0, UNTAGGED_LIMIT)
    .map((item) => ({ itemId: item.id, reason: null, age: formatAge(ageDays(item)) }));

  const openWork = documents
    .filter((document) => !document.deleted && document.todoTotal > document.todoDone)
    .sort(
      (left, right) =>
        right.editedAt.localeCompare(left.editedAt) || compareIds(left.documentId, right.documentId),
    )
    .slice(0, OPEN_WORK_LIMIT)
    .map((document) => ({
      documentId: document.documentId,
      open: document.todoTotal - document.todoDone,
      total: document.todoTotal,
    }));

  return { readNext, resurfaced, openWork, untagged, untaggedCount: allUntagged.length };
}

/** "today", "3 days ago", "5 weeks ago", "8 months ago", "2 years ago". */
export function formatAge(days: number): string {
  const whole = Math.floor(days);
  if (whole < 1) return "today";
  if (whole === 1) return "yesterday";
  if (whole < 14) return `${whole} days ago`;
  if (whole < 60) return `${Math.floor(whole / 7)} weeks ago`;
  if (whole < 730) return `${Math.floor(whole / 30)} months ago`;
  return `${Math.floor(whole / 365)} years ago`;
}

/** The owner's local calendar day: the queue turns over at their midnight. */
function dayKey(now: Date): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

/** FNV-1a, mapped to [0, 1): a rotation that is stable for a given day. */
function dailyFraction(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000;
}

function compareIds(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}
