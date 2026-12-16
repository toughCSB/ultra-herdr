import {linker} from './helpers/linker.mjs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const archiveHome = process.env.ARCHIVE_HOME;
const agentsHome = process.env.MOD_HOME;
if (!archiveHome || !agentsHome) throw new Error('ARCHIVE_HOME and MOD_HOME must point to built bundles');

let checks = 0;
const plain = v => JSON.parse(JSON.stringify(v));
async function check(name, fn) {
  try {
    await fn();
    checks++;
    console.log('PASS ' + name);
  } catch (error) {
    console.error('FAIL ' + name);
    throw error;
  }
}

async function loadMod(dir, file, mocks = {}, globals = {}) {
  const context = vm.createContext({Date, Math, Set, Map, JSON, structuredClone, console, ...globals});
  const modules = Object.fromEntries(Object.entries(mocks).map(([id, api]) => [
    id,
    new vm.SyntheticModule(Object.keys(api), function () {
      for (const [k, v] of Object.entries(api)) this.setExport(k, v);
    }, {context}),
  ]));
  const link = linker(dir, context, modules);
  const mod = new vm.SourceTextModule(await readFile(join(dir, file), 'utf8'), {context});
  await mod.link(link);
  await mod.evaluate();
  return mod.namespace;
}

await check('sidebar backend LWW, empty folder support, and conflict retry', async () => {
  const {applySidebarOperations, syncSidebar} = await loadMod(archiveHome, 'sidebar.mjs');

  const op1 = {
    id: 'op-1', coreId: 'core-SV-0001', on: 'sv', spaceId: 'sv/sp-beta',
    name: 'Beta-project', folder: '', field: 'favorite', value: true, order: 2000, at: 100,
  };
  const r1 = applySidebarOperations(null, [op1]);
  assert.equal(r1.changed, true);
  assert.deepEqual(plain(r1.acknowledged), ['op-1']);
  assert.equal(r1.value.projects['sp-beta'].favorite.value, true);
  assert.equal(r1.value.projects['sp-beta'].favorite.order, 2000);
  assert.equal(r1.value.projects['sp-beta'].folder, '');

  // Older offline update must be acknowledged without overwriting newer remote state.
  const stale = {...op1, id: 'op-0', value: false, order: 0, at: 50};
  const r2 = applySidebarOperations(r1.value, [stale]);
  assert.equal(r2.changed, false);
  assert.deepEqual(plain(r2.acknowledged), ['op-0']);
  assert.equal(r2.value.projects['sp-beta'].favorite.value, true);

  // Newer update wins and strips remote alias prefix.
  const newer = {...op1, id: 'op-2', field: 'pinned', value: true, at: 150};
  delete newer.order;
  const r3 = applySidebarOperations(r1.value, [newer]);
  assert.equal(r3.changed, true);
  assert.equal(r3.value.projects['sp-beta'].pinned.value, true);

  // Conflict retry on doc.set succeeds on second attempt.
  let version = 1;
  let stored = r1.value;
  let conflictsLeft = 1;
  const transport = {
    async request(method, params) {
      if (method === 'doc.get') return {version, value: structuredClone(stored)};
      if (method === 'doc.set') {
        if (conflictsLeft-- > 0) {
          version++;
          const err = new Error('conflict');
          err.kind = 'conflict';
          throw err;
        }
        assert.equal(params.version, version);
        stored = params.value;
        version++;
        return {version};
      }
      throw new Error('Unexpected RPC ' + method);
    },
  };
  const synced = await syncSidebar(
    {operations: [newer]},
    transport,
    [{on: 'sv', coreId: 'core-SV-0001', name: 'SV'}],
  );
  assert.deepEqual(plain(synced.acknowledged), ['op-2']);
  assert.equal(synced.errors.length, 0);
  assert.equal(synced.machines[0].projects['sp-beta'].pinned.value, true);
});

await check('cross-device favorites order and project pins resolve identically on Mac and SV', async () => {
  const stateMod = await loadMod(archiveHome, 'sidebar-state.js');
  const {applySidebarOperations} = await loadMod(archiveHome, 'sidebar.mjs');

  const macSpaces = [
    {id: 'sp-mac-1', name: 'Ultra Herdr', folder: '/Users/u/Ultra-herdr', machine: null},
    {id: 'sp-mac-2', name: 'MS', folder: '/Users/u/MS', machine: null},
    {id: 'sv/sp-sv-1', name: 'Beta-project', folder: '', machine: 'sv'},
  ];
  const macArchive = {
    schema: 1,
    machines: {
      '@local': {coreId: 'core-MAC-001', connected: true},
      sv: {coreId: 'core-SV-0001', connected: true},
    },
  };

  // Migrate Mac's legacy local favorites (3 items across Mac & SV) and pins (2 items).
  let macSidebar = stateMod.emptySidebar();
  let seq = 0;
  const makeId = () => 'mig-' + (++seq);
  const legacyFav = {
    items: [
      JSON.stringify([null, 'sp-mac-1']),
      JSON.stringify(['sv', 'sv/sp-sv-1']),
      JSON.stringify([null, 'sp-mac-2']),
    ],
    closed: false,
  };
  const legacyPins = [
    JSON.stringify(['sv', 'sv/sp-sv-1']),
    JSON.stringify([null, 'sp-mac-1']),
  ];
  const migrated = stateMod.migrateLegacySidebar(macSpaces, macArchive, macSidebar, legacyFav, legacyPins, 1000, makeId);
  assert.equal(migrated.changed, true);
  assert.equal(migrated.sidebar.pending.length, 5);

  // Apply ops to respective owner Core docs (Mac Core and SV Core).
  const macDoc = applySidebarOperations(null, migrated.sidebar.pending.filter(o => o.coreId === 'core-MAC-001')).value;
  const svDoc = applySidebarOperations(null, migrated.sidebar.pending.filter(o => o.coreId === 'core-SV-0001')).value;

  // Build SV's view of the exact same two Core documents (SV is @local, Mac is 'mac').
  const svSpaces = [
    {id: 'mac/sp-mac-1', name: 'Ultra Herdr', folder: '/Users/u/Ultra-herdr', machine: 'mac'},
    {id: 'mac/sp-mac-2', name: 'MS', folder: '/Users/u/MS', machine: 'mac'},
    {id: 'sp-sv-1', name: 'Beta-project', folder: '', machine: null},
  ];
  const svArchive = {
    schema: 1,
    machines: {
      '@local': {coreId: 'core-SV-0001', connected: true},
      mac: {coreId: 'core-MAC-001', connected: true},
    },
  };
  const svRecords = {};
  for (const [id, rec] of Object.entries(macDoc.projects)) svRecords['core-MAC-001:' + id] = {...rec, coreId: 'core-MAC-001', on: 'mac'};
  for (const [id, rec] of Object.entries(svDoc.projects)) svRecords['core-SV-0001:' + id] = {...rec, coreId: 'core-SV-0001', on: null};
  const svSidebar = {schema: 1, records: svRecords, pending: [], migrated: []};

  const svResolved = stateMod.resolveSidebar(svSpaces, svArchive, svSidebar, null, null);
  assert.deepEqual(plain(svResolved.favorites), [
    JSON.stringify(['mac', 'mac/sp-mac-1']),
    JSON.stringify([null, 'sp-sv-1']),
    JSON.stringify(['mac', 'mac/sp-mac-2']),
  ]);
  assert.deepEqual([...svResolved.pins].sort(), [
    JSON.stringify(['mac', 'mac/sp-mac-1']),
    JSON.stringify([null, 'sp-sv-1']),
  ].sort());

  // Reorder across machines on SV: move MS (Mac) up above Beta-project (SV).
  const reordered = stateMod.planFavoriteAction(
    svSidebar, svSpaces, svArchive, JSON.stringify(['mac', 'mac/sp-mac-2']), 'up', 2000, makeId,
  );
  const macDoc2 = applySidebarOperations(macDoc, reordered.pending.filter(o => o.coreId === 'core-MAC-001')).value;
  const svDoc2 = applySidebarOperations(svDoc, reordered.pending.filter(o => o.coreId === 'core-SV-0001')).value;

  // Verify Mac sees the updated cross-machine order immediately after reading both docs.
  const macRecords2 = {};
  for (const [id, rec] of Object.entries(macDoc2.projects)) macRecords2['core-MAC-001:' + id] = {...rec, coreId: 'core-MAC-001', on: null};
  for (const [id, rec] of Object.entries(svDoc2.projects)) macRecords2['core-SV-0001:' + id] = {...rec, coreId: 'core-SV-0001', on: 'sv'};
  const macResolved2 = stateMod.resolveSidebar(macSpaces, macArchive, {schema: 1, records: macRecords2, pending: [], migrated: []}, null, null);
  assert.deepEqual(plain(macResolved2.favorites), [
    JSON.stringify([null, 'sp-mac-1']),
    JSON.stringify([null, 'sp-mac-2']),
    JSON.stringify(['sv', 'sv/sp-sv-1']),
  ]);

  // Re-running legacy migration on Mac does not re-upload already synced records.
  const noDup = stateMod.migrateLegacySidebar(macSpaces, macArchive, {schema: 1, records: macRecords2, pending: [], migrated: []}, legacyFav, legacyPins, 3000, makeId);
  assert.equal(noDup.sidebar.pending.length, 0);
});

await check('archive sync service pushes sidebar operations and preserves local fold state', async () => {
  let now = 200_000;
  const projects = [{id: 'sp1', name: 'Alpha', folder: '/alpha', machine: null}];
  const values = new Map([
    ['ultra.archive.v1', {schema: 1, machines: {'@local': {coreId: 'core-A0001', connected: true}}, records: {}, pending: [], conflicts: [], attention: {}, sync: {ready: true, errors: [], lastSynced: 1, inflight: []}}],
    ['ultra.project.favorites.v1', {items: [JSON.stringify([null, 'sp1'])], closed: true}],
    ['ultra.project.pins.v1', [JSON.stringify([null, 'sp1'])]],
  ]);
  const requests = [], timers = [];
  const api = {
    shared: key => values.get(key),
    setShared: (key, value) => values.set(key, value),
    spaces: () => projects,
    agents: () => [],
    terminals: () => [],
    panes: () => [],
    focused: () => ({}),
    run: () => {},
    openOverlay: () => {},
    notify: () => {},
    appHome: () => '/app',
    layout: () => ({}),
    exec: (_cmd, args) => new Promise((resolve, reject) => requests.push({payload: JSON.parse(args[1]), resolve, reject})),
  };
  const store = await loadMod(archiveHome, 'store.js', {herdr: api}, {
    Date: class extends Date { static now() { return now; } },
  });
  const cx = {notify: () => {}, spawn: fn => Promise.resolve().then(() => fn(cx)), timer: {every: (_ms, fn) => timers.push(fn)}};
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  store.startArchiveService(cx);
  await flush();
  assert.equal(requests.length, 1);

  // First sync returns empty remote sidebar doc -> triggers legacy migration into pending.
  requests[0].resolve({
    code: 0,
    stdout: JSON.stringify({
      machines: [{on: null, coreId: 'core-A0001', name: 'Mac', connected: true, records: {}}],
      acknowledged: [], conflicts: [], errors: [],
      sidebar: {machines: [{on: null, coreId: 'core-A0001', name: 'Mac', connected: true, projects: {}}], acknowledged: [], errors: []},
    }),
  });
  await flush();
  const afterFirst = values.get('ultra.sidebar.v1');
  assert.equal(afterFirst.pending.length, 2);
  assert.equal(values.get('ultra.project.favorites.v1').closed, true, 'local fold preference must stay untouched');
  assert.deepEqual(plain(values.get('ultra.project.favorites.v1').items), [JSON.stringify([null, 'sp1'])]);

  // Pending sidebar ops trigger fast 1.5s retry and transmit sidebarOperations.
  now += 2000;
  for (const tick of timers) tick(cx);
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].payload.sidebarOperations.length, 2);
  const ackIds = requests[1].payload.sidebarOperations.map(o => o.id);
  requests[1].resolve({
    code: 0,
    stdout: JSON.stringify({
      machines: [{on: null, coreId: 'core-A0001', name: 'Mac', connected: true, records: {}}],
      acknowledged: [], conflicts: [], errors: [],
      sidebar: {
        machines: [{
          on: null, coreId: 'core-A0001', name: 'Mac', connected: true,
          projects: {
            sp1: {
              spaceId: 'sp1', name: 'Alpha', folder: '/alpha',
              pinned: {value: true, at: now, rev: ackIds[1]},
              favorite: {value: true, order: 1000, at: now, rev: ackIds[0]},
            },
          },
        }],
        acknowledged: ackIds,
        errors: [],
      },
    }),
  });
  await flush();
  assert.equal(values.get('ultra.sidebar.v1').pending.length, 0);
  assert.deepEqual(plain(values.get('ultra.project.pins.v1')), [JSON.stringify([null, 'sp1'])]);
});

await check('agent pin service syncs via Core labels, migrates legacy pins, and avoids duplicate writes', async () => {
  const writes = [];
  const store = new Map([['pins', JSON.stringify(['sv/t46'])]]);
  const storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v)};
  const api = {checking: () => false, hc: async () => ({code: 0})};
  const {AgentPinService, AGENT_PIN_LABEL} = await loadMod(agentsHome, 'pins.js', {herdr: api});

  let nextCode = 0;
  const service = new AgentPinService(async (address, value) => {
    writes.push({address, value});
    return {code: nextCode};
  }, storage);
  const jobs = [];
  const cx = {spawn: fn => jobs.push(Promise.resolve().then(() => fn(cx)))};
  const drain = async () => { while (jobs.length) await jobs.shift(); };

  // Local terminal arrives first; sv is not connected yet, so legacy sv/t46 must wait.
  const localOnly = [{address: 't1', state: 'live', created_ms: 100, labels: {}}];
  assert.deepEqual(plain(service.sync(cx, localOnly, ['sv/t46'])), ['sv/t46']);
  assert.equal(writes.length, 0);
  assert.equal(store.get('pins.migrated.v1'), undefined);

  // SV connects with live t46 -> legacy pin migrates to Core label once.
  const withSv = [
    {address: 't1', state: 'live', created_ms: 100, labels: {}},
    {address: 'sv/t46', state: 'live', created_ms: 200, labels: {}},
  ];
  assert.deepEqual(plain(service.sync(cx, withSv, ['sv/t46'])), ['sv/t46']);
  await drain();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].address, 'sv/t46');
  assert.equal(writes[0].value.created, 200);
  assert.equal(store.get('pins.migrated.v1'), '1');

  // Re-rendering before label snapshot returns must not send a duplicate write.
  assert.deepEqual(plain(service.sync(cx, withSv, ['sv/t46'])), ['sv/t46']);
  await drain();
  assert.equal(writes.length, 1);

  // Remote label appears on t1 with earlier timestamp -> ordered before sv/t46.
  // Stale created_ms on t2 must be ignored.
  const remoteUpdated = [
    {address: 't1', state: 'live', created_ms: 100, labels: {[AGENT_PIN_LABEL]: JSON.stringify({v: 1, created: 100, at: 50})}},
    {address: 'sv/t46', state: 'live', created_ms: 200, labels: {[AGENT_PIN_LABEL]: JSON.stringify(writes[0].value)}},
    {address: 't2', state: 'live', created_ms: 999, labels: {[AGENT_PIN_LABEL]: JSON.stringify({v: 1, created: 111, at: 10})}},
  ];
  assert.deepEqual(plain(service.sync(cx, remoteUpdated, ['sv/t46'])), ['t1', 'sv/t46']);

  // Another device unpins t1 by removing the Core label -> disappears immediately here.
  remoteUpdated[0].labels = {};
  assert.deepEqual(plain(service.sync(cx, remoteUpdated, ['t1', 'sv/t46'])), ['sv/t46']);

  // Unpinning sv/t46 sends null write (label removal) and clears pin immediately.
  const afterUnpin = service.toggle(cx, 'sv/t46', remoteUpdated, ['sv/t46']);
  assert.deepEqual(plain(afterUnpin), []);
  await drain();
  assert.equal(writes.length, 2);
  assert.deepEqual(plain(writes[1]), {address: 'sv/t46', value: null});
});

console.log(`${checks} SIDEBAR_SYNC_TESTS_OK`);
