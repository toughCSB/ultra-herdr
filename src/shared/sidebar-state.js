import {pinId, pinnedProjects} from "./project-identity.js";

export const SIDEBAR_KEY = "ultra.sidebar.v1";
export const SIDEBAR_DOC = "ultra-herdr-sidebar";
export const FAVORITES_KEY = "ultra.project.favorites.v1";

export const localSpaceId = space =>
  space?.machine && typeof space.id === "string" && space.id.startsWith(space.machine + "/")
    ? space.id.slice(space.machine.length + 1)
    : space?.id ?? "";

export const sidebarRecordKey = (coreId, spaceId) => coreId + ":" + spaceId;

export const emptySidebar = () => ({schema: 1, records: {}, pending: [], migrated: []});

export function normalizeSidebar(value) {
  if (value?.schema !== 1) return emptySidebar();
  return {
    schema: 1,
    records: value.records && typeof value.records === "object" && !Array.isArray(value.records) ? {...value.records} : {},
    pending: Array.isArray(value.pending) ? value.pending.slice() : [],
    migrated: Array.isArray(value.migrated) ? [...new Set(value.migrated.filter(x => typeof x === "string"))] : [],
  };
}

export function spaceIdentity(space, archive) {
  if (!space || typeof space.id !== "string" || !space.id) return null;
  const on = space.machine ?? null;
  const machine = archive?.machines?.[on ?? "@local"];
  const coreId = typeof machine?.coreId === "string" && machine.coreId ? machine.coreId : null;
  if (!coreId) return null;
  const spaceId = localSpaceId(space);
  if (!spaceId) return null;
  return {
    key: sidebarRecordKey(coreId, spaceId),
    coreId,
    on,
    spaceId,
    name: typeof space.name === "string" ? space.name : "",
    folder: typeof space.folder === "string" ? space.folder : "",
  };
}

export function effectiveSidebarRecords(sidebar) {
  const records = new Map(Object.entries(sidebar?.records ?? {}));
  for (const op of sidebar?.pending ?? []) {
    const prev = records.get(op.key) ?? {
      coreId: op.coreId,
      on: op.on ?? null,
      spaceId: op.spaceId,
      name: op.name ?? "",
      folder: op.folder ?? "",
      pinned: {value: false, at: 0, rev: null},
      favorite: {value: false, order: 0, at: 0, rev: null},
    };
    const next = {
      ...prev,
      coreId: op.coreId,
      on: op.on ?? prev.on ?? null,
      spaceId: op.spaceId,
      name: op.name ?? prev.name ?? "",
      folder: op.folder || prev.folder || "",
    };
    next[op.field] = op.field === "favorite"
      ? {value: op.value === true, order: op.value === true ? Number(op.order) || 0 : 0, at: op.at, rev: op.id}
      : {value: op.value === true, at: op.at, rev: op.id};
    records.set(op.key, next);
  }
  return records;
}

function compareFavorites(a, b) {
  const orderA = Number.isFinite(a.record.favorite?.order) ? a.record.favorite.order : 0;
  const orderB = Number.isFinite(b.record.favorite?.order) ? b.record.favorite.order : 0;
  if (orderA !== orderB) return orderA - orderB;
  const atA = Number.isFinite(a.record.favorite?.at) ? a.record.favorite.at : 0;
  const atB = Number.isFinite(b.record.favorite?.at) ? b.record.favorite.at : 0;
  if (atA !== atB) return atA - atB;
  return a.key.localeCompare(b.key);
}

function canonicalSpaceMap(spacesList, archive) {
  const byCanonical = new Map();
  const byPin = new Map();
  for (const space of spacesList ?? []) {
    const pKey = pinId(space);
    byPin.set(pKey, space);
    const ident = spaceIdentity(space, archive);
    if (ident) byCanonical.set(ident.key, {space, pinKey: pKey, ident});
  }
  return {byCanonical, byPin};
}

export function resolveSidebar(spacesList, archive, sidebar, legacyFavorites, legacyPins) {
  const closed = legacyFavorites?.closed === true;
  if (sidebar?.schema !== 1) {
    const rawItems = Array.isArray(legacyFavorites?.items) ? legacyFavorites.items : [];
    return {
      synced: false,
      favorites: [...new Set(rawItems.filter(k => typeof k === "string"))],
      closed,
      pins: pinnedProjects(legacyPins),
    };
  }
  const {byCanonical} = canonicalSpaceMap(spacesList, archive);
  const records = effectiveSidebarRecords(sidebar);
  const favEntries = [];
  const pins = new Set();
  for (const [key, record] of records) {
    if (!record) continue;
    const match = byCanonical.get(key);
    if (record.pinned?.value === true && match) pins.add(match.pinKey);
    if (record.favorite?.value === true) favEntries.push({key, record, match});
  }
  favEntries.sort(compareFavorites);
  const favorites = [...new Set(favEntries.map(e => e.match ? e.match.pinKey : e.key))];
  return {synced: true, favorites, closed, pins};
}

function replacePending(pending, nextOps, inflight = new Set()) {
  let list = pending.slice();
  for (const op of nextOps) {
    list = list.filter(p => !(p.key === op.key && p.field === op.field && !inflight.has(p.id)));
    list.push(op);
  }
  return list;
}

export function planProjectPin(sidebar, space, archive, pinned, now, makeId, inflight = new Set()) {
  const ident = spaceIdentity(space, archive);
  if (!ident) return null;
  const current = normalizeSidebar(sidebar);
  const op = {
    id: makeId(),
    key: ident.key,
    coreId: ident.coreId,
    on: ident.on,
    spaceId: ident.spaceId,
    name: ident.name,
    folder: ident.folder,
    field: "pinned",
    value: Boolean(pinned),
    at: now,
  };
  return {...current, pending: replacePending(current.pending, [op], inflight)};
}

function resolveTarget(targetKey, byPin, records, archive) {
  const space = byPin.get(targetKey);
  if (space) return spaceIdentity(space, archive);
  const rec = records.get(targetKey);
  if (rec?.coreId && rec?.spaceId) {
    return {
      key: targetKey,
      coreId: rec.coreId,
      on: rec.on ?? null,
      spaceId: rec.spaceId,
      name: rec.name ?? "",
      folder: rec.folder ?? "",
    };
  }
  return null;
}

export function planFavoriteAction(sidebar, spacesList, archive, targetKey, action, now, makeId, inflight = new Set()) {
  if (sidebar?.schema !== 1) return null;
  const current = normalizeSidebar(sidebar);
  const {byCanonical, byPin} = canonicalSpaceMap(spacesList, archive);
  const records = effectiveSidebarRecords(current);

  const ordered = [];
  for (const [key, record] of records) {
    if (record?.favorite?.value === true) ordered.push({key, record, match: byCanonical.get(key)});
  }
  ordered.sort(compareFavorites);

  const findIndex = key => ordered.findIndex(e => e.key === key || e.match?.pinKey === key);

  if (action === "add") {
    if (findIndex(targetKey) !== -1) return current;
    const space = byPin.get(targetKey);
    const ident = space ? spaceIdentity(space, archive) : null;
    if (!ident) return null;
    const maxOrder = ordered.reduce((m, e) => Math.max(m, Number(e.record.favorite?.order) || 0), 0);
    const op = {
      id: makeId(),
      key: ident.key,
      coreId: ident.coreId,
      on: ident.on,
      spaceId: ident.spaceId,
      name: ident.name,
      folder: ident.folder,
      field: "favorite",
      value: true,
      order: maxOrder + 1000,
      at: now,
    };
    return {...current, pending: replacePending(current.pending, [op], inflight)};
  }

  const index = findIndex(targetKey);
  if (index < 0) return current;

  if (action === "remove") {
    const entry = ordered[index];
    const ident = entry.match?.ident ?? resolveTarget(entry.key, byPin, records, archive);
    if (!ident) return null;
    const op = {
      id: makeId(),
      key: ident.key,
      coreId: ident.coreId,
      on: ident.on,
      spaceId: ident.spaceId,
      name: ident.name,
      folder: ident.folder,
      field: "favorite",
      value: false,
      order: 0,
      at: now,
    };
    return {...current, pending: replacePending(current.pending, [op], inflight)};
  }

  if (action === "up" || action === "down") {
    const to = index + (action === "up" ? -1 : 1);
    if (to < 0 || to >= ordered.length) return current;
    const reordered = ordered.slice();
    [reordered[index], reordered[to]] = [reordered[to], reordered[index]];
    const ops = [];
    for (let i = 0; i < reordered.length; i++) {
      const entry = reordered[i];
      const desiredOrder = (i + 1) * 1000;
      const currentOrder = Number(entry.record.favorite?.order) || 0;
      if (currentOrder === desiredOrder) continue;
      const ident = entry.match?.ident ?? resolveTarget(entry.key, byPin, records, archive);
      if (!ident) continue;
      ops.push({
        id: makeId(),
        key: ident.key,
        coreId: ident.coreId,
        on: ident.on,
        spaceId: ident.spaceId,
        name: ident.name,
        folder: ident.folder,
        field: "favorite",
        value: true,
        order: desiredOrder,
        at: now,
      });
    }
    if (!ops.length) return current;
    return {...current, pending: replacePending(current.pending, ops, inflight)};
  }

  return current;
}

export function migrateLegacySidebar(spacesList, archive, sidebar, legacyFavorites, legacyPins, now, makeId) {
  const current = normalizeSidebar(sidebar);
  const done = new Set(current.migrated);
  const records = effectiveSidebarRecords(current);
  const byPin = new Map((spacesList ?? []).map(s => [pinId(s), s]));
  const ops = [];
  let changed = false;

  const isConnected = on => archive?.machines?.[on ?? "@local"]?.connected === true;

  const favItems = Array.isArray(legacyFavorites?.items) ? legacyFavorites.items : [];
  favItems.forEach((pinKey, index) => {
    if (typeof pinKey !== "string") return;
    const space = byPin.get(pinKey);
    if (!space) return;
    const ident = spaceIdentity(space, archive);
    if (!ident || !isConnected(ident.on)) return;
    const mark = "fav:" + ident.key;
    if (done.has(mark)) return;
    done.add(mark);
    changed = true;
    const existing = records.get(ident.key);
    if (!existing?.favorite?.rev) {
      ops.push({
        id: makeId(),
        key: ident.key,
        coreId: ident.coreId,
        on: ident.on,
        spaceId: ident.spaceId,
        name: ident.name,
        folder: ident.folder,
        field: "favorite",
        value: true,
        order: (index + 1) * 1000,
        at: now,
      });
    }
  });

  const pinSet = pinnedProjects(legacyPins);
  for (const pinKey of pinSet) {
    if (typeof pinKey !== "string") continue;
    const space = byPin.get(pinKey);
    if (!space) continue;
    const ident = spaceIdentity(space, archive);
    if (!ident || !isConnected(ident.on)) continue;
    const mark = "pin:" + ident.key;
    if (done.has(mark)) continue;
    done.add(mark);
    changed = true;
    const existing = records.get(ident.key);
    if (!existing?.pinned?.rev) {
      ops.push({
        id: makeId(),
        key: ident.key,
        coreId: ident.coreId,
        on: ident.on,
        spaceId: ident.spaceId,
        name: ident.name,
        folder: ident.folder,
        field: "pinned",
        value: true,
        at: now,
      });
    }
  }

  if (!changed && !ops.length) return {sidebar: current, changed: false};
  return {
    sidebar: {
      ...current,
      pending: replacePending(current.pending, ops),
      migrated: [...done],
    },
    changed: true,
  };
}
