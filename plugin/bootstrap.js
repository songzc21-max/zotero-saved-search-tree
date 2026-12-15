"use strict";

const windows = new Map();
const modules = {};
const pref = id => "extensions.savedSearchTree.v1.library." + id;
const isRoot = row => row.isLibrary() || row.isGroup();

function readLayout(libraryID) {
  let records;
  try {
    records = JSON.parse(Services.prefs.getStringPref(pref(libraryID), "[]"));
    if (!Array.isArray(records) || !records.every(r =>
      Array.isArray(r) && r.length === 3 && r.every(k => typeof k === "string"))) {
      throw new Error("Saved Search Tree: invalid layout");
    }
  } catch (err) {
    Zotero.logError(err);
    records = [];
  }
  return new modules.SearchLayout(records, Zotero.Searches.getByLibrary(libraryID),
    key => Zotero.Collections.getByLibraryAndKey(libraryID, key));
}

class TreeIntegration {
  constructor(win, view) {
    this.win = win;
    this.view = view;
    this.cache = new Map();
    this.cleanup = [];
    this.pending = Promise.resolve();
  }

  layout(libraryID) {
    if (!this.cache.has(libraryID)) this.cache.set(libraryID, readLayout(libraryID));
    return this.cache.get(libraryID);
  }

  patch(name, handler) {
    const view = this.view;
    const own = Object.hasOwn(view, name);
    const original = view[name];
    const call = original.bind(view);
    const wrapper = (...args) => this.disposed ? call(...args) : handler(call, ...args);
    view[name] = wrapper;
    this.cleanup.push(() => {
      if (view[name] !== wrapper) return;
      if (own) view[name] = original;
      else delete view[name];
    });
  }

  attach() {
    const view = this.view;
    this.patch("_expandRow", this.expand.bind(this));
    this.patch("isContainerEmpty", (original, i) => {
      const row = view.getRow(i);
      if (row?.isCollection() && this.layout(row.ref.libraryID).groups.has(row.ref.key)) {
        return false;
      }
      return original(i);
    });
    this.patch("_matchesFilter", (original, obj, reset) => {
      const match = original(obj, reset);
      if (!match.hasChildMatchingFilter && obj?._ObjectType === "Collection") {
        const group = this.layout(obj.libraryID).groups.get(obj.key);
        if (group?.some(({ search }) => view._matchesFilter(search, reset).matchesFilter)) {
          match.hasChildMatchingFilter = true;
        }
      }
      return match;
    });
    this.patch("selectByID", async (original, id, ...args) => {
      if (id?.[0] === "S" && view.getRowIndexByID(id) === false) {
        const search = await Zotero.Searches.getAsync(Number(id.slice(1)));
        if (search && view._includedInTree(search)) {
          const parent = this.layout(search.libraryID).parents.get(search.key);
          if (parent) {
            const folder = Zotero.Collections.getByLibraryAndKey(search.libraryID, parent);
            if (folder && await view.expandToCollection(folder.id)) {
              const index = view.getRowIndexByID("C" + folder.id);
              if (index !== false && !view.isContainerOpen(index)) await view.toggleOpenState(index);
            }
          }
        }
      }
      return original(id, ...args);
    });

    // Native incremental insertion assumes all searches follow all collections.
    // Rebuild by stable row ID for structural changes when a layout is in use.
    this.patch("notify", (original, action, type, ids, extra) => {
      if (["collection", "search"].includes(type) && ["add", "modify", "delete"].includes(action)) {
        const objects = type === "collection" ? Zotero.Collections : Zotero.Searches;
        const active = action === "delete" ? this.hasLayout() : ids.some(id => {
          const obj = objects.get(id);
          return obj && Services.prefs.prefHasUserValue(pref(obj.libraryID));
        });
        this.cache.clear();
        if (active) {
          const selectNew = action === "add" && ids.length === 1 && !extra?.[ids[0]]?.skipSelect;
          return this.redraw(selectNew ? [type[0].toUpperCase() + ids[0]] : undefined, selectNew);
        }
      }
      if (type === "trash" && action === "refresh" && this.hasLayout()) {
        this.cache.clear();
        return this.redraw();
      }
      return original(action, type, ids, extra);
    });
    this.setupDrag();
    view.forceUpdate();
    if (this.hasLayout()) return this.redraw(undefined, true);
  }

  hasLayout() {
    return Services.prefs.getChildList(pref("")).length > 0;
  }

  async expand(original, rows, index, force) {
    const row = rows[index];
    const count = await original(rows, index, force);
    if (this.disposed || !(isRoot(row) || row.isCollection())) return count;
    const layout = this.layout(row.ref.libraryID);
    if (!layout.records.length) return count;
    const parent = row.isCollection() ? row.ref.key : "";
    if (parent && !layout.groups.has(parent)) return count;
    // Zotero considers a collection containing only searches empty.
    if (!force && !row.isOpen && !(parent && this.view._containerState[row.id])) return count;

    const level = row.level + 1;
    const head = [], tail = [], folders = new Map();
    let branch;
    for (let i = index + 1; i <= index + count; i++) {
      const child = rows[i];
      if (child.level > level) {
        // Keep the entire subtree together, including rows added by other plugins.
        (branch || tail).push(child);
      } else if (child.isCollection()) {
        branch = [child];
        folders.set(child.ref.key, branch);
      } else if (!child.isSearch()) {
        branch = child.isRecentlyRead() ? head : tail;
        branch.push(child);
      }
    }
    const result = head;
    for (const token of layout.children(parent, [...folders.keys()])) {
      const key = token.slice(1);
      if (token[0] === "C") {
        result.push(...folders.get(key));
      } else {
        const search = layout.searches.get(key);
        if (this.view._includedInTree(search)) {
          result.push(new Zotero.CollectionTreeRow(this.view, "search", search, level));
        }
      }
    }
    result.push(...tail);
    if (result.length) row.isOpen = true;
    rows.splice(index + 1, count, ...result);
    return result.length;
  }

  redraw(ids, reveal = false) {
    const run = async () => {
      if (this.win.closed) return;
      const view = this.view;
      const selection = view.selection;
      const current = view.getRow(selection.focused);
      const wanted = ids || view.getSelectedRows().map(row => row.id);
      const focus = ids?.[0] || current?.id;
      if (reveal) {
        for (const id of wanted) this.openPath(id);
      }
      const previous = selection.selectEventsSuppressed;
      try {
        await view.reload();
        selection.clearSelection();
        let indices = wanted.map(id => view.getRowIndexByID(id)).filter(i => i !== false);
        if (!indices.length) {
          const fallback = view.getRowIndexByID("L" + current?.ref?.libraryID);
          if (fallback !== false) indices = [fallback];
          else if (view.rowCount) indices = [0];
        }
        if (indices.length) {
          const focused = view.getRowIndexByID(focus);
          const first = indices.includes(focused) ? focused : indices[0];
          selection.select(first);
          for (const i of indices) if (i !== first) selection.toggleSelect(i);
          if (reveal) view.ensureRowIsVisible(first);
        }
        if (reveal) view._saveOpenStates();
      } finally {
        selection.selectEventsSuppressed = previous;
        view.tree.invalidate();
      }
    };
    this.pending = this.pending.then(run).catch(e => Zotero.logError(e));
    return this.pending;
  }

  openPath(id) {
    if (!/^[CS]\d+$/.test(id)) return;
    const search = id[0] === "S";
    const obj = (search ? Zotero.Searches : Zotero.Collections).get(Number(id.slice(1)));
    if (!obj || obj.deleted) return;
    const state = this.view._containerState;
    state["L" + obj.libraryID] = true;
    let key = search ? this.layout(obj.libraryID).parents.get(obj.key) : obj.parentKey;
    const seen = new Set();
    while (key && !seen.has(key)) {
      seen.add(key);
      const folder = Zotero.Collections.getByLibraryAndKey(obj.libraryID, key);
      if (!folder) break;
      state["C" + folder.id] = true;
      key = folder.parentKey;
    }
  }

  setupDrag() {
    const view = this.view;
    const doc = this.win.document;
    const style = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    style.textContent = `
      #collection-tree [data-sst="before"] { box-shadow: inset 0 3px AccentColor !important; }
      #collection-tree [data-sst="after"] { box-shadow: inset 0 -3px AccentColor !important; }
      #collection-tree [data-sst="inside"] { outline: 2px solid AccentColor; outline-offset: -2px; }
    `;
    doc.documentElement.appendChild(style);
    const clear = () => this.clearIndicator();
    const end = () => { clear(); this.drag = null; };
    view.domEl.addEventListener("dragleave", clear, true);
    view.domEl.addEventListener("mousemove", end, true);
    this.win.addEventListener("dragend", end, true);
    this.cleanup.push(() => {
      end();
      style.remove();
      view.domEl.removeEventListener("dragleave", clear, true);
      view.domEl.removeEventListener("mousemove", end, true);
      this.win.removeEventListener("dragend", end, true);
    });
    this.patch("onDragStart", (original, event, index) => {
      end();
      original(event, index);
      const rows = view.getSelectedRows();
      if (rows.length && rows.every(r => r.isSearch())) {
        this.drag = rows.sort((a, b) => view.getRowIndexByID(a.id) - view.getRowIndexByID(b.id));
      }
    });
    this.patch("onDragOver", (original, event, index) => {
      if (!this.handles(event, index)) {
        clear();
        return original(event, index);
      }
      event.preventDefault();
      const dest = this.destination(event, index);
      event.dataTransfer.dropEffect = dest ? "move" : "none";
      if (!dest) return clear();
      this.indicate(event.currentTarget, index, dest.zone);
    });
    this.patch("onDrop", async (original, event, index) => {
      if (!this.handles(event, index)) return original(event, index);
      const dest = this.destination(event, index);
      const rows = this.drag;
      end();
      if (!dest) return;
      const { libraryID, parent, target, zone } = dest;
      const layout = this.layout(libraryID);
      const folders = parent
        ? Zotero.Collections.getByParent(Zotero.Collections.getByLibraryAndKey(libraryID, parent).id)
        : Zotero.Collections.getByLibrary(libraryID);
      const records = layout.move(rows.map(r => r.ref.key), parent, folders.map(c => c.key),
        target, zone === "after");
      if (!records) return;
      Services.prefs.setStringPref(pref(libraryID), JSON.stringify(records));
      await Promise.all([...windows.values()].map(controller => {
        controller.cache.delete(libraryID);
        return controller.redraw(controller === this ? rows.map(r => r.id) : undefined, true);
      }));
    });
  }

  handles(event, index) {
    return this.drag && event.dataTransfer.types.includes("zotero/search")
      && !this.view.getRow(index)?.isTrash();
  }

  destination(event, index) {
    const row = this.view.getRow(index);
    if (!row || !(isRoot(row) || row.isCollection() || row.isSearch())) return null;
    const libraryID = row.ref.libraryID;
    if (this.drag.some(r => r.ref.libraryID !== libraryID || r.id === row.id)) return null;
    const rect = event.currentTarget.getBoundingClientRect();
    const zone = modules.SearchLayout.zone(row.type, (event.clientY - rect.top) / rect.height);
    if (zone === "inside") {
      return { zone, libraryID, parent: row.isCollection() ? row.ref.key : "" };
    }
    const parent = row.isSearch() ? this.layout(libraryID).parents.get(row.ref.key) : row.ref.parentKey;
    return { zone, libraryID, parent: parent || "", target: row.id[0] + row.ref.key };
  }

  indicate(element, index, zone) {
    const view = this.view;
    if (zone === "after" && view.getRow(index).isOpen) {
      let last = index;
      while (view.getRow(last + 1)?.level > view.getLevel(index)) last++;
      element = view.tree.getRowElement(last) || element;
    }
    if (this.mark === element && element.getAttribute("data-sst") === zone) return;
    this.clearIndicator();
    this.mark = element;
    element.setAttribute("data-sst", zone);
    const row = view.getRow(index);
    if (zone === "inside" && !row.isOpen && !view.isContainerEmpty(index)) {
      this.timer = this.win.setTimeout(() => {
        if (view.getRow(index) === row && !row.isOpen) view.toggleOpenState(index);
      }, 750);
    }
  }

  clearIndicator() {
    this.win.clearTimeout(this.timer);
    this.mark?.removeAttribute("data-sst");
    this.mark = null;
  }

  async detach(restore) {
    this.disposed = true;
    for (const undo of this.cleanup.reverse()) undo();
    if (restore && !this.win.closed) {
      this.view.forceUpdate();
      if (this.hasLayout()) await this.redraw();
    }
  }
}

let active = false;
async function connect(win) {
  await Zotero.uiReadyPromise;
  if (!active || win.closed || windows.has(win)) return;
  for (let i = 0; active && !win.closed && !win.ZoteroPane?.collectionsView && i < 100; i++) {
    await Zotero.Promise.delay(100);
  }
  const view = win.ZoteroPane?.collectionsView;
  if (!view) return;
  await view.waitForLoad();
  if (!active || win.closed || windows.has(win)) return;
  const controller = new TreeIntegration(win, view);
  windows.set(win, controller);
  await controller.attach();
}

function startup({ rootURI }) {
  Services.scriptloader.loadSubScriptWithOptions(rootURI + "layout.js", { target: modules, ignoreCache: true });
  active = true;
  Zotero.uiReadyPromise.then(() => {
    for (const win of Zotero.getMainWindows()) connect(win).catch(e => Zotero.logError(e));
  });
}

function onMainWindowLoad({ window }) {
  connect(window).catch(e => Zotero.logError(e));
}

function onMainWindowUnload({ window }) {
  const controller = windows.get(window);
  windows.delete(window);
  return controller?.detach(false);
}

async function shutdown(data, reason) {
  active = false;
  if (reason !== APP_SHUTDOWN) {
    await Promise.all([...windows.values()].map(c => c.detach(true)));
  }
  windows.clear();
}

function install() {}
function uninstall() {}
