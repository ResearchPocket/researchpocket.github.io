import assert from "node:assert/strict";
import { test } from "node:test";

import { projectToday } from "./today.ts";

const now = new Date("2026-12-02T12:00:00.000Z");
const daysAgo = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();

function item(id, tags, overrides = {}) {
  return {
    id,
    url: `https://example.com/${id}`,
    title: `Item ${id}`,
    note: null,
    tags,
    favorite: false,
    savedAt: daysAgo(20),
    ...overrides,
  };
}

function document(documentId, overrides = {}) {
  return {
    documentId,
    title: documentId,
    todoTotal: 0,
    todoDone: 0,
    editedAt: daysAgo(1),
    tags: [],
    deleted: false,
    ...overrides,
  };
}

test("read next leaves out worked-with saves and explains picks by the owner's own tags", () => {
  const items = [
    item("noted", ["rust"], { note: "worth a second pass" }),
    item("mentioned", ["rust"]),
    item("near", ["rust"]),
    item("far", ["cooking"]),
    item("gone", ["rust"], { deleted: true }),
    item("old", [], { savedAt: daysAgo(200) }),
  ];
  const today = projectToday(items, [], [{ documentId: "d", itemIds: ["mentioned"] }], { now });

  const picked = today.readNext.map((pick) => pick.itemId);
  assert.deepEqual(picked.slice(0, 2), ["near", "far"]);
  assert.ok(!picked.includes("noted") && !picked.includes("mentioned") && !picked.includes("gone"));
  assert.equal(today.readNext[0].reason, "close to your work on #rust");
  assert.equal(today.readNext[0].age, "2 weeks ago");
  // A tag nobody has worked with is never cited as a reason.
  assert.equal(today.readNext[1].reason, null);
  assert.equal(today.untaggedCount, 1);
});

test("the same library gives the same day's queue, and Not now only hides", () => {
  const items = Array.from({ length: 40 }, (_, index) =>
    item(`i${String(index).padStart(2, "0")}`, [`t${index % 5}`], {
      savedAt: daysAgo(index * 9),
      favorite: index % 7 === 0,
    }),
  );
  const documents = [
    document("plan", { todoTotal: 4, todoDone: 1, tags: ["t3"] }),
    document("done", { todoTotal: 2, todoDone: 2 }),
    document("binned", { todoTotal: 2, todoDone: 0, deleted: true }),
  ];

  const first = projectToday(items, documents, [], { now });
  assert.deepEqual(projectToday([...items].reverse(), documents, [], { now }), first);
  assert.deepEqual(first.openWork, [{ documentId: "plan", open: 3, total: 4 }]);
  assert.equal(first.resurfaced.length, 3);

  const shown = [...first.readNext, ...first.resurfaced].map((pick) => pick.itemId);
  assert.equal(new Set(shown).size, shown.length);
  const perTag = new Map();
  for (const pick of first.readNext) {
    const tag = items.find((entry) => entry.id === pick.itemId).tags[0];
    perTag.set(tag, (perTag.get(tag) ?? 0) + 1);
  }
  assert.ok([...perTag.values()].every((count) => count <= 2));

  const skipped = new Set([first.readNext[0].itemId]);
  const after = projectToday(items, documents, [], { now, skipped });
  assert.ok(![...after.readNext, ...after.resurfaced].some((pick) => skipped.has(pick.itemId)));
  assert.equal(after.readNext.length, first.readNext.length);
});
