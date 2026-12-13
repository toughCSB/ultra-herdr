import {sameProjectFolder} from './project-identity.js';

const DOCUMENT = 'ultra-herdr-archive';
const FIELD = new Set(['archived', 'note']);
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string';

export function documentName(name) {
  if (name === undefined) return DOCUMENT;
  if (string(name) && /^ultra-qa-[a-z0-9-]{1,16}$/.test(name)) return name;
  throw new Error('Refusing document name outside the Ultra archive namespace');
}

export function validateOperation(op) {
  if (!plain(op) || !string(op.id) || !/^[a-zA-Z0-9_-]{1,96}$/.test(op.id)
      || !string(op.coreId) || !/^[a-zA-Z0-9_-]{8,96}$/.test(op.coreId)
      || (op.on !== null && !string(op.on)) || !string(op.spaceId) || !op.spaceId
      || !string(op.name) || !string(op.folder) || !FIELD.has(op.field)
      || (op.field === 'archived' ? typeof op.value !== 'boolean' : !string(op.value) || op.value.length > 2000)
      || (op.baseRev !== null && !string(op.baseRev)) || !Number.isSafeInteger(op.at) || op.at < 0) {
    throw new Error('Malformed archive operation');
  }
  return op;
}

export function validateDocument(value) {
  if (value === null || value === undefined) return {schema: 1, records: {}};
  if (!plain(value) || value.schema !== 1 || !plain(value.records)) throw new Error('Unknown archive document schema');
  for (const [spaceId, record] of Object.entries(value.records)) {
    if (!spaceId || !plain(record) || record.spaceId !== spaceId || !string(record.name)
        || !string(record.folder)) throw new Error('Malformed archive record');
    for (const field of FIELD) {
      const val = record[field];
      if (!plain(val) || (field === 'archived' ? typeof val.value !== 'boolean' : !string(val.value))
          || (val.rev !== null && !string(val.rev)) || !Number.isSafeInteger(val.at) || val.at < 0) {
        throw new Error('Malformed archive field');
      }
    }
  }
  return value;
}

/** Does not mutate input. An old archive after a restore cannot re-hide a project. */
export function applyOperations(document, operations) {
  const current = validateDocument(document);
  const next = structuredClone(current);
  const acknowledged = [];
  const conflicts = [];
  let changed = false;
  for (const candidate of operations) {
    const op = validateOperation(candidate);
    // The app prefixes remote IDs with the viewer's alias. The machine's own
    // document must use its local ID so another viewer can find the same space.
    const spaceId = op.on && op.spaceId.startsWith(op.on + '/')
      ? op.spaceId.slice(op.on.length + 1) : op.spaceId;
    const record = next.records[spaceId];
    if (record && !sameProjectFolder(record.folder, op.folder)) {
      conflicts.push({operation: op, kind: 'identity', remoteValue: record[op.field].value,
        remoteRev: record[op.field].rev});
      continue;
    }
    const remote = record?.[op.field] ?? {value: op.field === 'archived' ? false : '', rev: null, at: 0};
    if (remote.rev === op.id || (remote.rev !== null && remote.value === op.value)) {
      acknowledged.push(op.id);
      continue;
    }
    if (remote.rev !== op.baseRev) {
      conflicts.push({operation: op, kind: 'changed', remoteValue: remote.value, remoteRev: remote.rev});
      continue;
    }
    const updated = record ?? {
      spaceId, name: op.name, folder: op.folder,
      archived: {value: false, rev: null, at: 0}, note: {value: '', rev: null, at: 0},
    };
    updated.name = op.name;
    if (!updated.folder) updated.folder = op.folder;
    updated[op.field] = {value: op.value, rev: op.id, at: op.at};
    next.records[spaceId] = updated;
    acknowledged.push(op.id);
    changed = true;
  }
  return {value: next, acknowledged, conflicts, changed};
}

function validRequest(request) {
  if (!plain(request) || !Array.isArray(request.operations) || request.operations.length > 12
      || (request.machines !== undefined && !Array.isArray(request.machines))) throw new Error('Malformed archive sync request');
  request.operations.forEach(validateOperation);
  if (request.machines) for (const m of request.machines) {
    if (!plain(m) || (m.on !== null && !string(m.on)) || !string(m.coreId)) throw new Error('Malformed machine filter');
  }
  return request;
}

/** transport.request(method,params) is a line JSON-RPC caller. */
export async function syncArchive(request, transport) {
  validRequest(request);
  const name = documentName(request.docName);
  const out = {machines: [], acknowledged: [], conflicts: [], errors: []};
  const hello = await transport.request('hello', {generation: 1});
  if (!plain(hello?.core) || !string(hello.core.id)) throw new Error('Core identity unavailable');
  const listing = await transport.request('machine.list', {});
  const available = [{on: null, coreId: hello.core.id, name: hello.core.name ?? 'This computer'}];
  for (const m of listing?.machines ?? []) if (!m.temporary && string(m.name) && string(m.id)) {
    available.push({on: m.name, coreId: m.id, name: m.host ?? m.name});
  }
  const selected = request.machines
    ? available.filter(m => request.machines.some(s => s.on === m.on && s.coreId === m.coreId))
    : available;
  const matched = new Set(selected.map(m => `${m.on ?? ''}\0${m.coreId}`));
  for (const op of request.operations) {
    const key = `${op.on ?? ''}\0${op.coreId}`;
    if (!matched.has(key)) out.errors.push({on: op.on, message: 'Machine identity changed or is unavailable'});
  }
  for (const machine of selected) {
    const ops = request.operations.filter(op => op.on === machine.on && op.coreId === machine.coreId);
    try {
      let final;
      for (let attempt = 0; attempt < 3; attempt++) {
        const read = await transport.request('doc.get', {name, ...(machine.on ? {on: machine.on} : {})});
        if (!Number.isSafeInteger(read?.version) || read.version < 0) throw new Error('Invalid document version');
        const doc = validateDocument(read.value);
        const result = applyOperations(doc, ops);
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
      if (!final) throw new Error('Archive write retry exhausted');
      out.acknowledged.push(...final.acknowledged);
      out.conflicts.push(...final.conflicts);
      out.machines.push({...machine, connected: true, records: final.value.records});
    } catch (error) {
      const message = String(error?.message ?? error);
      out.machines.push({...machine, connected: false, records: null, error: message});
      out.errors.push({on: machine.on, message});
    }
  }
  return out;
}
