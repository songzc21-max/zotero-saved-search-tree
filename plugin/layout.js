// A placement is [search key, parent collection key, next collection key].
// An empty parent means the library. An empty anchor means after all folders.
// Only searches are positioned, so Zotero remains in charge of folder order.
var SearchLayout = class SearchLayout {
  constructor(records, searches, getCollection) {
    this.records = records;
    this.searches = new Map(searches.filter(s => !s.deleted).map(s => [s.key, s]));
    this.parents = new Map();
    this.groups = new Map();
    const resolved = new Map([["", ""]]);
    function resolve(key) {
      if (resolved.has(key)) return resolved.get(key);
      const seen = new Set();
      let current = key;
      while (current) {
        const c = getCollection(current);
        if (!c || c.deleted || seen.has(current)) {
          key = "";
          break;
        }
        seen.add(current);
        current = c.parentKey;
      }
      return key;
    }
    const add = (key, parent, before) => {
      this.parents.set(key, parent);
      if (!this.groups.has(parent)) this.groups.set(parent, []);
      this.groups.get(parent).push({ search: this.searches.get(key), before });
    };
    for (const [key, parent, before] of records) {
      if (!this.searches.has(key) || this.parents.has(key)) continue;
      if (!resolved.has(parent)) resolved.set(parent, resolve(parent));
      const destination = resolved.get(parent);
      add(key, destination, destination === parent ? before : "");
    }
    for (const key of this.searches.keys()) {
      if (!this.parents.has(key)) add(key, "", "");
    }
  }

  // Emit each search exactly once. A moved or missing anchor falls back to the end.
  children(parent, folders) {
    const buckets = new Map(folders.map(key => [key, []]));
    const tail = [];
    for (const { search, before } of this.groups.get(parent) || []) {
      (buckets.get(before) || tail).push("S" + search.key);
    }
    const result = [];
    for (const [key, searches] of buckets) result.push(...searches, "C" + key);
    return result.concat(tail);
  }

  move(keys, parent, folders, target = "", after = false) {
    const moving = new Set(keys.map(k => "S" + k));
    if (!keys.length || keys.some(k => !this.searches.has(k)) || moving.has(target)) return null;
    const siblings = this.children(parent, folders).filter(id => !moving.has(id));
    const index = target ? siblings.indexOf(target) : siblings.length;
    if (index < 0) return null;
    siblings.splice(index + Number(after), 0, ...moving);
    const next = [];
    let before = "";
    for (let i = siblings.length - 1; i >= 0; i--) {
      const key = siblings[i].slice(1);
      if (siblings[i][0] === "C") before = key;
      else next.push([key, parent, before]);
    }
    const replaced = new Set(next.map(record => record[0]));
    return this.records.filter(([key]) => !replaced.has(key)).concat(next.reverse());
  }

  static zone(type, fraction) {
    if (type === "search") return fraction < 0.5 ? "before" : "after";
    if (type === "collection") {
      if (fraction < 0.25) return "before";
      if (fraction > 0.75) return "after";
    }
    return "inside";
  }
};

if (typeof module !== "undefined") module.exports = SearchLayout;
