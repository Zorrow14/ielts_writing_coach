/**
 * Phase 8, the pure parts: /history's query string and pages, which two
 * evaluations compare, the corrections diff, kind names and the markings-left
 * count shown before a re-mark or re-coach.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  correctionKey,
  diffCorrections,
  historyHref,
  kindName,
  marksLeftFrom,
  pageCount,
  parseHistoryQuery,
  pickComparison,
} from "../../lib/history";
import { TASK2_TYPE_NAME } from "../../lib/task2/spec";

describe("the /history query string", () => {
  it("reads a known filter and a page number", () => {
    assert.deepEqual(parseHistoryQuery({ task: "task2", page: "3" }), { filter: "task2", page: 3 });
    assert.deepEqual(parseHistoryQuery({ task: "test" }), { filter: "test", page: 1 });
  });

  it("falls back to all attempts, page 1, for anything else", () => {
    for (const q of [{}, { task: "task3" }, { page: "0" }, { page: "-2" }, { page: "2.5" }, { page: "abc" }, { page: "9999999" }]) {
      const parsed = parseHistoryQuery(q);
      assert.ok(parsed.page >= 1 && parsed.page <= 10_000, JSON.stringify(q));
      if (!("task" in q) || q.task === "task3") assert.equal(parsed.filter, "all");
    }
    assert.equal(parseHistoryQuery({ page: "0" }).page, 1);
    assert.equal(parseHistoryQuery({ page: "abc" }).page, 1);
  });

  it("takes the first value of a repeated parameter", () => {
    assert.deepEqual(parseHistoryQuery({ task: ["task1", "task2"], page: ["2", "5"] }), { filter: "task1", page: 2 });
  });

  it("builds links without defaults", () => {
    assert.equal(historyHref("all", 1), "/history");
    assert.equal(historyHref("task1", 1), "/history?task=task1");
    assert.equal(historyHref("all", 4), "/history?page=4");
    assert.equal(historyHref("test", 2), "/history?task=test&page=2");
  });

  it("counts pages, at least one", () => {
    assert.equal(pageCount(0), 1);
    assert.equal(pageCount(20), 1);
    assert.equal(pageCount(21), 2);
    assert.equal(pageCount(5, 2), 3);
  });
});

describe("which two evaluations compare", () => {
  const ids = ["e1", "e2", "e3"];

  it("defaults to the two newest", () => {
    assert.deepEqual(pickComparison(ids, undefined, undefined), ["e2", "e3"]);
  });

  it("takes ?a= and ?b= in date order", () => {
    assert.deepEqual(pickComparison(ids, "e3", "e1"), ["e1", "e3"]);
    assert.deepEqual(pickComparison(ids, "e1", "e2"), ["e1", "e2"]);
  });

  it("ignores ids from elsewhere, or the same id twice", () => {
    assert.deepEqual(pickComparison(ids, "e1", "other"), ["e2", "e3"]);
    assert.deepEqual(pickComparison(ids, "e1", "e1"), ["e2", "e3"]);
  });

  it("needs two evaluations", () => {
    assert.equal(pickComparison(["e1"], "e1", "e1"), null);
    assert.equal(pickComparison([], undefined, undefined), null);
  });
});

describe("the corrections diff", () => {
  const c = (original: string, correction: string, category = "article") => ({ original, correction, category });

  it("sorts corrections into same, changed, only in A and only in B", () => {
    const a = [c("a homework", "homework"), c("childs", "children"), c("in 1990s", "in the 1990s")];
    const b = [c("Childs.", "children"), c("in 1990s", "during the 1990s"), c("much people", "many people")];
    const diff = diffCorrections(a, b);
    assert.deepEqual(diff.same.map((x) => x.original), ["childs"]);
    assert.deepEqual(diff.changed.map((p) => [p.a.correction, p.b.correction]), [["in the 1990s", "during the 1990s"]]);
    assert.deepEqual(diff.onlyA.map((x) => x.original), ["a homework"]);
    assert.deepEqual(diff.onlyB.map((x) => x.original), ["much people"]);
  });

  it("pairs a phrase corrected twice twice, and leaves the extra one over", () => {
    const a = [c("the people", "people"), c("the people", "people")];
    const b = [c("the people", "people")];
    const diff = diffCorrections(a, b);
    assert.equal(diff.same.length, 1);
    assert.equal(diff.onlyA.length, 1);
    assert.equal(diff.onlyB.length, 0);
  });

  it("two identical lists differ in nothing; empty lists too", () => {
    const list = [c("x", "y"), c("p", "q")];
    assert.deepEqual(diffCorrections(list, list), { same: list, changed: [], onlyA: [], onlyB: [] });
    assert.deepEqual(diffCorrections([], []), { same: [], changed: [], onlyA: [], onlyB: [] });
  });

  it("case, spacing, curly quotes and end punctuation do not count as differences", () => {
    assert.equal(correctionKey("  It\u2019s   GROWN. "), correctionKey("it's grown"));
    assert.notEqual(correctionKey("grew"), correctionKey("grown"));
  });
});

describe("kind names and markings left", () => {
  it("names every Task 2 type as the generator does, and the Task 1 kinds", () => {
    for (const [type, name] of Object.entries(TASK2_TYPE_NAME)) assert.equal(kindName("task2", type), name);
    assert.equal(kindName("task1", "bar"), "Bar chart");
    assert.equal(kindName("task1", "process"), "Process diagram");
    assert.equal(kindName("task1", "unknown"), "unknown");
  });

  it("shows the per-user mark cap minus what is used, never below zero; nothing for an admin", () => {
    assert.deepEqual(marksLeftFrom("user", { marks: { used: 3, cap: 10 } }), { left: 7, cap: 10 });
    assert.deepEqual(marksLeftFrom("user", { marks: { used: 12, cap: 10 } }), { left: 0, cap: 10 });
    assert.equal(marksLeftFrom("admin", { marks: { used: 3, cap: 10 } }), null);
    assert.equal(marksLeftFrom("admin", null), null);
  });
});
