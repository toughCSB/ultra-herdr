import * as app from "herdr";
import {PROJECT_PINS, pinId, pinnedProjects} from "./project-identity.js";
import {projectView} from "./work-roster.js";
import {
  FAVORITES_KEY,
  SIDEBAR_KEY,
  planFavoriteAction,
  planProjectPin,
  resolveSidebar,
} from "./sidebar-state.js";

const token = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 11);

// Shortcuts belong to the synced sidebar state. Never reorder Core spaces or agents.
export function favorites(spacesList, archive, sidebar) {
  const saved = app.shared(FAVORITES_KEY);
  const currentSidebar = arguments.length >= 3 ? sidebar : app.shared(SIDEBAR_KEY);
  if (currentSidebar?.schema !== 1) {
    const items = Array.isArray(saved?.items) ? saved.items : [];
    return {items: [...new Set(items.filter(k => typeof k === "string"))], closed: saved?.closed === true};
  }
  const sp = arguments.length >= 1 ? spacesList : app.spaces();
  const arch = arguments.length >= 2 ? archive : app.shared("ultra.archive.v1");
  const resolved = resolveSidebar(sp, arch, currentSidebar, saved, null);
  return {items: resolved.favorites, closed: resolved.closed};
}

export function projectPins(spacesList, archive, sidebar, legacyPins) {
  const currentSidebar = arguments.length >= 3 ? sidebar : app.shared(SIDEBAR_KEY);
  const savedPins = arguments.length >= 4 ? legacyPins : app.shared(PROJECT_PINS);
  if (currentSidebar?.schema !== 1) return pinnedProjects(savedPins);
  const sp = arguments.length >= 1 ? spacesList : app.spaces();
  const arch = arguments.length >= 2 ? archive : app.shared("ultra.archive.v1");
  return resolveSidebar(sp, arch, currentSidebar, null, savedPins).pins;
}

export function updateProjectPin(space, pinned) {
  if (!space) return;
  const key = pinId(space);
  const sp = app.spaces();
  const arch = app.shared("ultra.archive.v1");
  const currentSidebar = app.shared(SIDEBAR_KEY);
  if (currentSidebar?.schema === 1) {
    const next = planProjectPin(currentSidebar, space, arch, pinned, Date.now(), token);
    if (next) {
      app.setShared(SIDEBAR_KEY, next);
      const resolved = resolveSidebar(sp, arch, next, null, app.shared(PROJECT_PINS));
      app.setShared(PROJECT_PINS, [...resolved.pins]);
      return;
    }
  }
  const pins = pinnedProjects(app.shared(PROJECT_PINS));
  if (pinned) pins.add(key);
  else pins.delete(key);
  app.setShared(PROJECT_PINS, [...pins]);
}

export function updateFavorite(key, action) {
  const sp = app.spaces();
  const arch = app.shared("ultra.archive.v1");
  const currentSidebar = app.shared(SIDEBAR_KEY);
  const raw = app.shared(FAVORITES_KEY);
  const saved = favorites(sp, arch, currentSidebar);

  if (action === "fold") {
    app.setShared(FAVORITES_KEY, {items: saved.items, closed: !saved.closed});
    return;
  }

  if (action === "add") {
    if (saved.items.includes(key)) return;
    const projects = projectView(sp, arch);
    if (!projects.openSpaces.some(s => pinId(s) === key)) return;
  }

  if (currentSidebar?.schema === 1) {
    const next = planFavoriteAction(currentSidebar, sp, arch, key, action, Date.now(), token);
    if (next && next !== currentSidebar) {
      app.setShared(SIDEBAR_KEY, next);
      const resolved = resolveSidebar(sp, arch, next, raw, null);
      app.setShared(FAVORITES_KEY, {
        items: resolved.favorites,
        closed: action === "add" ? false : saved.closed,
      });
      return;
    }
    if (next === currentSidebar) return;
  }

  const items = saved.items.slice();
  const index = items.indexOf(key);
  if (action === "add") {
    if (index !== -1) return;
    items.push(key);
    saved.closed = false;
  } else if (index < 0) return;
  else if (action === "remove") items.splice(index, 1);
  else if (action === "up" || action === "down") {
    const to = index + (action === "up" ? -1 : 1);
    if (to < 0 || to >= items.length) return;
    [items[index], items[to]] = [items[to], items[index]];
  } else return;
  app.setShared(FAVORITES_KEY, {items, closed: saved.closed});
}
