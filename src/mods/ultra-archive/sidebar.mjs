import {SIDEBAR_DOC} from './sidebar-state.js';

const FIELD = new Set(['pinned', 'favorite']);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string';

export function sidebarDocName(name) {
  if (name === undefined) return SIDEBAR_DOC;
  if (string(name) && /^ultra-qa-sidebar-[a-z0-9-]{1,16}$/.test(name)) return name;
  throw new Error('Refusing document name outside the Ultra sidebar namespace');
}

export function validateSidebarOperation(op) {
  if (!plain(op) || !string(op.id) || !/^[a-zA-Z0-9_-]{1,96}$/.test(op.id)
      || !string(op.coreId) || !/^[a-zA-Z0-9_-]{8,96}$/.test(op.coreId)
      || (op.on !== null && !string(op.on)) || !string(op.spaceId) || !op.spaceId
      || !string(op.name) || !string(op.folder) || !FIELD.has(op.field)
      || typeof op.value !== 'boolean'
      || (op.field === 'favorite' && (!Number.isSafeInteger(op.order) || op.order < 0))
      || !Number.isSafeInteger(op.at) || op.at < 0) {
    throw new Error('Malformed sidebar operation');
  }
  return op;
}

export function validateSidebarDocument(value) {
  if (value === null || value === undefined) return {schema: 1, projects: {}};
  if (!plain(value) || value.schema !== 1 || !plain(value.projects)) {
    throw new Error('Unknown sidebar document schema');
  }
  for (const [spaceId, record] of Object.entries(value.projects)) {
    if (!spaceId || !plain(record) || record.spaceId !== spaceId
        || !string(record.name) || !string(record.folder)) {
      throw new Error('Malformed sidebar record');
    }
    const pinned = record.pinned;
    if (!plain(pinned) || typeof pinned.value !== 'boolean'
        || (pinned.rev !== null && !string(pinned.rev))
        || !Number.isSafeInteger(pinned.at) || pinned.at < 0) {
      throw new Error('Malformed sidebar pinned field');
    }
    const favorite = record.favorite;
    if (!plain(favorite) || typeof favorite.value !== 'boolean'
        || !Number.isSafeInteger(favorite.order) || favorite.order < 0
        || (favorite.rev !== null && !string(favorite.rev))
        || !Number.isSafeInteger(favorite.at) || favorite.at < 0) {
      throw new Error('Malformed sidebar favorite field');
    }
  }
  return value;
}

function isNewer(op, remote) {
  if (!remote || remote.rev === null) return true;
  if (op.at !== remote.at) return op.at > remote.at;
  return op.id > remote.rev;
}

/** Last-write-wins by (at, rev). Does not mutate input. */
export function applySidebarOperations(document, operations) {
  const current = validateSidebarDocument(document);
  const next = structuredClone(current);
  const acknowledged = [];
  let changed = false;
  for (const candidate of operations) {
    const op = validateSidebarOperation(candidate);
    const spaceId = op.on && op.spaceId.startsWith(op.on + '/')
      ? op.spaceId.slice(op.on.length + 1) : op.spaceId;
    const record = next.projects[spaceId];
    const remote = record?.[op.field] ?? (op.field === 'favorite'
      ? {value: false, order: 0, at: 0, rev: null}
      : {value: false, at: 0, rev: null});
    if (remote.rev === op.id) {
      acknowledged.push(op.id);
      continue;
    }
    if (!isNewer(op, remote)) {
      acknowledged.push(op.id);
      continue;
    }
    const updated = record ?? {
      spaceId,
      name: op.name,
      folder: op.folder,
      pinned: {value: false, at: 0, rev: null},
      favorite: {value: false, order: 0, at: 0, rev: null},
    };
    updated.name = op.name;
    if (op.folder) updated.folder = op.folder;
    updated[op.field] = op.field === 'favorite'
      ? {value: op.value, order: op.value ? op.order : 0, at: op.at, rev: op.id}
      : {value: op.value, at: op.at, rev: op.id};
    next.projects[spaceId] = updated;
    acknowledged.push(op.id);
    changed = true;
  }
  return {value: next, acknowledged, changed};
}

export async function syncSidebar(request, transport, knownMachines = null) {
  const operations = Array.isArray(request?.operations) ? request.operations : [];
  if (operations.length > 24) throw new Error('Too many sidebar sync operations');
  operations.forEach(validateSidebarOperation);
  const name = sidebarDocName(request?.docName);
  const out = {machines: [], acknowledged: [], errors: []};

  let available = knownMachines;
  if (!Array.isArray(available)) {
    const hello = await transport.request('hello', {generation: 1});
    if (!plain(hello?.core) || !string(hello.core.id)) throw new Error('Core identity unavailable');
    const listing = await transport.request('machine.list', {});
    available = [{on: null, coreId: hello.core.id, name: hello.core.name ?? 'This computer'}];
    for (const m of listing?.machines ?? []) if (!m.temporary && string(m.name) && string(m.id)) {
      available.push({on: m.name, coreId: m.id, name: m.host ?? m.name});
    }
  }

  const matched = new Set(available.map(m => `${m.on ?? ''}\0${m.coreId}`));
  for (const op of operations) {
    const key = `${op.on ?? ''}\0${op.coreId}`;
    if (!matched.has(key)) out.errors.push({on: op.on, message: 'Machine identity changed or is unavailable'});
  }

  for (const machine of available) {
    const ops = operations.filter(op => op.on === machine.on && op.coreId === machine.coreId);
    try {
      let final;
      for (let attempt = 0; attempt < 3; attempt++) {
        const read = await transport.request('doc.get', {name, ...(machine.on ? {on: machine.on} : {})});
        if (!Number.isSafeInteger(read?.version) || read.version < 0) throw new Error('Invalid document version');
        const doc = validateSidebarDocument(read.value);
        const result = applySidebarOperations(doc, ops);
        if (result.changed) {
          try {
            await transport.request('doc.set', {name, ...(machine.on ? {on: machine.on} : {}),
              value: result.value, version: read.version});
          } catch (error) {
            if (error.kind === 'conflict' && attempt < 2) continue;
            throw error;
          }
        }
        final = result;
        break;
      }
      if (!final) throw new Error('Sidebar write retry exhausted');
      out.acknowledged.push(...final.acknowledged);
      out.machines.push({...machine, connected: true, projects: final.value.projects});
    } catch (error) {
      const message = String(error?.message ?? error);
      out.machines.push({...machine, connected: false, projects: null, error: message});
      out.errors.push({on: machine.on, message});
    }
  }
  return out;
}
