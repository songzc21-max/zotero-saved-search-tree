const { test } = require("node:test");
const assert = require("node:assert/strict");
const Layout = require("../plugin/layout.js");

const library = { A: {}, B: { parentKey: "A" }, C: { parentKey: "A" }, D: {} };
const searches = ["X", "Y", "Z"].map(key => ({ key }));
const load = (records = [], data = library) =>
  new Layout(JSON.parse(JSON.stringify(records)), searches, key => data[key]);

test("a block moves into an empty collection and back to root", () => {
  const root = ["A", "D"];
  let layout = load();
  assert.deepEqual(layout.children("", root), ["CA", "CD", "SX", "SY", "SZ"]);
  layout = load(layout.move(["Z", "X"], "B", []));
  assert.deepEqual(layout.children("B", []), ["SZ", "SX"]);
  assert.deepEqual(layout.children("", root), ["CA", "CD", "SY"]);
  layout = load(layout.move(["X"], "", root, "CD"));
  assert.deepEqual(layout.children("", root), ["CA", "SX", "CD", "SY"]);
});

test("insert around folders, then reorder between searches", () => {
  const folders = ["B", "C"];
  let layout = load();
  layout = load(layout.move(["X"], "A", folders, "CB", true));
  layout = load(layout.move(["Y"], "A", folders, "SX"));
  layout = load(layout.move(["Z"], "A", folders, "SY", true));
  assert.deepEqual(layout.children("A", folders), ["CB", "SY", "SZ", "SX", "CC"]);
  layout = load(layout.move(["X"], "A", folders, "CB"));
  assert.deepEqual(layout.children("A", folders), ["SX", "CB", "SY", "SZ", "CC"]);
  assert.deepEqual(layout.children("A", ["B"]), ["SX", "CB", "SY", "SZ"]);
});

test("missing, trashed and cyclic ancestors fall back to root", () => {
  const saved = [["X", "B", ""]];
  for (const data of [{}, { ...library, A: { deleted: true } }, { ...library, A: { parentKey: "B" } }]) {
    assert.equal(load(saved, data).parents.get("X"), "");
  }
  assert.equal(load(saved).parents.get("X"), "B");
});

test("stale and duplicate entries cannot produce duplicate or deleted rows", () => {
  const layout = new Layout([["X", "", ""], ["X", "A", ""], ["Q", "", ""]],
    [...searches, { key: "Q", deleted: true }], key => library[key]);
  assert.deepEqual(layout.children("", []), ["SX", "SY", "SZ"]);
  assert.deepEqual(layout.children("A", []), []);
  assert.equal(layout.move(["X"], "", [], "SX"), null);
  assert.equal(layout.move(["Q"], "", []), null);
  assert.equal(layout.move(["X"], "", [], "CQ"), null);
});

test("drop zones distinguish nesting and sibling insertion", () => {
  const zones = type => [0.1, 0.4, 0.6, 0.9].map(n => Layout.zone(type, n));
  assert.deepEqual(zones("collection"), ["before", "inside", "inside", "after"]);
  assert.deepEqual(zones("search"), ["before", "before", "after", "after"]);
  assert.deepEqual(zones("group"), Array(4).fill("inside"));
});
