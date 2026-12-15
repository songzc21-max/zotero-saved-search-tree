// Never run on the user's database, even if the test extension is copied elsewhere.
function startup() {
  Zotero.uiReadyPromise.then(async () => {
    if (Zotero.DataDirectory.dir !== expected) return;
    const stage = await IOUtils.exists(PathUtils.join(expected, "result1.txt")) ? 2 : 1;
    let result;
    try {
      await Zotero.Promise.delay(1300);
      await exercise(stage);
      result = "PASS " + stage;
    } catch (e) {
      result = "FAIL " + e + "\n" + e.stack;
    }
    await IOUtils.writeUTF8(PathUtils.join(expected, "result" + stage + ".txt"), result);
    Services.startup.quit(Services.startup.eAttemptQuit);
  });
}

async function exercise(stage) {
  const win = Zotero.getMainWindow();
  const view = win.ZoteroPane.collectionsView;
  const lib = Zotero.Libraries.userLibraryID;
  const wait = () => Zotero.Promise.delay(150);
  const index = obj => view.getRowIndexByID(obj._ObjectType[0] + obj.id);
  // Zotero keeps a hidden focus placeholder when the selection is filtered out.
  const rows = () => view._rows.filter(r => r !== view._hiddenFocusedRow && (r.isSearch() || r.isCollection()))
    .map(r => r.level + r.ref.name).join(",");
  function check(ok, label) {
    if (!ok) throw Error(label + " / " + rows());
    Zotero.debug("SST test: " + label);
  }
  const expect = str => check(rows() === str, str);
  async function create(name, parent, search = false) {
    const obj = search ? new Zotero.Search() : new Zotero.Collection();
    obj.libraryID = lib;
    obj.name = name;
    if (parent) obj.parentID = parent.id;
    if (search) obj.addCondition("title", "contains", name);
    await obj.saveTx();
    await wait();
    return obj;
  }
  async function drag(objects, target, fraction = 0.5) {
    view.selection.select(index(objects[0]));
    for (const o of objects.slice(1)) view.selection.toggleSelect(index(o));
    await wait();
    const i = target ? index(target) : view.getRowIndexByID("L" + lib);
    const node = view.tree.getRowElement(i);
    const rect = node.getBoundingClientRect();
    const transfer = new win.DataTransfer();
    const source = view.tree.getRowElement(index(objects[0]));
    const dispatch = (element, name) => element.dispatchEvent(new win.DragEvent(name, {
      bubbles: true, cancelable: true, dataTransfer: transfer,
      clientY: rect.top + rect.height * fraction
    }));
    dispatch(source, "dragstart");
    dispatch(node, "dragover");
    check(view.domEl.querySelector("[data-sst]"), "drop indicator " + target?.name);
    dispatch(node, "drop");
    dispatch(source, "dragend");
    await wait();
    check(view.selection.count === objects.length, "selection preserved");
  }
  check(Object.hasOwn(view, "_expandRow"), "tree integration loaded");
  if (stage === 2) {
    expect("1A,2X,2B,3Y,2C,1Z");
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const plugin = await AddonManager.getAddonByID("saved-search-tree@local.zotero");
    await plugin.disable();
    await Zotero.Promise.delay(600);
    expect("1A,2B,2C,1X,1Y,1Z");
    await plugin.enable();
    await Zotero.Promise.delay(600);
    expect("1A,2X,2B,3Y,2C,1Z");
    return;
  }
  const a = await create("A");
  const b = await create("B", a);
  const c = await create("C", a);
  const x = await create("X", null, true);
  const y = await create("Y", null, true);
  const z = await create("Z", null, true);
  expect("1A,2B,2C,1X,1Y,1Z");
  await drag([y, x], a);
  expect("1A,2B,2C,2X,2Y,1Z");
  await drag([x], y, 0.9);
  expect("1A,2B,2C,2Y,2X,1Z");
  await drag([x], b, 0.1);
  expect("1A,2X,2B,2C,2Y,1Z");
  await drag([y], b);
  expect("1A,2X,2B,3Y,2C,1Z");
  await view.toggleOpenState(index(b));
  expect("1A,2X,2B,2C,1Z");
  await view.selectSearch(y.id);
  expect("1A,2X,2B,3Y,2C,1Z");
  check(view.selection.focused === index(y), "select hidden search");
  await drag([z], a, 0.1);
  expect("1Z,1A,2X,2B,3Y,2C");
  await drag([z], null);
  expect("1A,2X,2B,3Y,2C,1Z");
  await view.setFilter("Y");
  expect("1A,2B,3Y");
  await view.setFilter("");
  expect("1A,2X,2B,3Y,2C,1Z");
  await drag([z], b, 0.9);
  expect("1A,2X,2B,3Y,2Z,2C");
  await drag([z], null);
  await view.toggleOpenState(index(a));
  expect("1A,1Z");
  await drag([z], a);
  expect("1A,2X,2B,3Y,2C,2Z");
  b.name = "Beta";
  await b.saveTx();
  expect("1A,2X,2Beta,3Y,2C,2Z");
  b.name = "B";
  await b.saveTx();
  await wait();
  const newSearch = await create("New", null, true);
  expect("1A,2X,2B,3Y,2C,2Z,1New");
  newSearch.deleted = true;
  await newSearch.saveTx();
  expect("1A,2X,2B,3Y,2C,2Z");
  const d = await create("D", a);
  await drag([z], d);
  expect("1A,2X,2B,3Y,2C,2D,3Z");
  d.deleted = true;
  await d.saveTx();
  await wait();
  expect("1A,2X,2B,3Y,2C,1Z");
  check(!z.deleted && z.name === "Z", "search survives folder removal");
  await view.selectSearch(y.id);
  await Zotero.Promise.delay(900);
}

function onMainWindowLoad() {}
function onMainWindowUnload() {}
function shutdown() {}
function install() {}
function uninstall() {}
