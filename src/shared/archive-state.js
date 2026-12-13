import {canonicalProjectFolder, sameProjectFolder} from './project-identity.js';

const localId = space => space.machine && space.id.startsWith(space.machine + '/')
  ? space.id.slice(space.machine.length + 1) : space.id;
const recordKey = (coreId, id) => coreId + ':' + id;

// A pending note and a pending restore may both apply to the same old ID.
// Never mutate the persisted record or replace another field's revision.
export function effectiveRecords(data) {
  const records = new Map(Object.entries(data.records ?? {}));
  for (const op of data.pending ?? []) {
    records.set(op.key, {...records.get(op.key), coreId:op.coreId, on:op.on,
      spaceId:op.spaceId, name:op.name, folder:op.folder,
      [op.field]:{value:op.value, rev:op.id, at:op.at}});
  }
  return records;
}

function location(coreId, name, folder) {
  const path = canonicalProjectFolder(folder);
  return coreId && name && path ? JSON.stringify([coreId, name, path]) : null;
}

// One resolution for the sidebar, archive browser and restore. Rebuild before
// acting: a machine may disconnect or a second matching project may appear.
export function resolveArchive(list, data) {
  const bySpace = new Map(), history = [];
  if (data?.schema !== 1) return {bySpace, history};
  const records = effectiveRecords(data);
  const exact = new Set(), locations = new Map(), targets = new Map(), aliases = new Map();
  for (const space of list) {
    const machine = data.machines?.[space.machine ?? '@local'];
    const id = localId(space), coreId = machine?.coreId;
    const key = coreId ? recordKey(coreId, id) : 'unbound:' + space.id;
    const project = {key, coreId, id, machine, space};
    bySpace.set(space.id, project);
    if (!coreId) continue;
    exact.add(key);
    const place = location(coreId, space.name, space.folder);
    if (place) locations.set(place, locations.has(place) ? null : project);
  }
  for (const [key, record] of records) {
    if (!record || exact.has(key) || key !== recordKey(record.coreId, record.spaceId)) continue;
    const target = locations.get(location(record.coreId, record.name, record.folder));
    if (!target) continue;
    targets.set(key, target);
    const previous = aliases.get(target.space.id);
    if (!previous || (record.archived?.at ?? 0) > (previous.record.archived?.at ?? 0)) {
      aliases.set(target.space.id, {key, record});
    }
  }
  const matched = new Set();
  for (const project of bySpace.values()) {
    const {space, coreId} = project;
    let key = project.key, record = records.get(key);
    if (!record && aliases.has(space.id)) ({key, record} = aliases.get(space.id));
    const valid = !record || Boolean(coreId && record.coreId === coreId
      && key === recordKey(coreId, record.spaceId) && sameProjectFolder(record.folder, space.folder));
    if (valid && record) matched.add(key);
    Object.assign(project, {key:valid ? key : key + ':new', valid,
      localSpaceId:record?.spaceId ?? project.id,
      available:Boolean(valid && project.machine?.connected),
      archived:valid && record?.archived?.value === true,
      note:valid ? String(record?.note?.value ?? '') : ''});
  }
  for (const [key, record] of records) {
    if (matched.has(key) || record?.archived?.value !== true) continue;
    const target = targets.get(key);
    const machine = target?.machine ?? data.machines?.[record.on ?? '@local'];
    const trusted = machine?.coreId === record.coreId && key === recordKey(record.coreId, record.spaceId);
    const available = Boolean(trusted && target?.available);
    const unavailableReason = !trusted ? '머신 식별 정보 확인 필요' :
      !machine?.connected ? '연결 확인 필요' : '프로젝트 연결 정보 확인 필요';
    history.push({key, record, available, targetSpaceId:target?.space.id ?? null, unavailableReason});
  }
  return {bySpace, history};
}
