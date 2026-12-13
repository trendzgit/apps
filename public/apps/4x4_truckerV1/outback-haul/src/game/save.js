import { SAVE_KEY, LEGACY_SAVE_KEY } from '../config.js';

const DEFAULT_PROFILE = Object.freeze({ name: '', callsign: '' });

function cleanText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function cleanSession(value) {
  if (!value || typeof value !== 'object' || typeof value.mapId !== 'string') return null;
  const x = Number(value.x), z = Number(value.z), h = Number(value.h);
  if (![x, z, h].every(Number.isFinite)) return null;
  return {
    mapId: value.mapId,
    x, z, h,
    vehicleIndex: Number.isInteger(value.vehicleIndex) && value.vehicleIndex >= 0 ? value.vehicleIndex : 0,
    savedAt: Number.isFinite(Number(value.savedAt)) ? Number(value.savedAt) : 0,
  };
}

function cleanActiveJob(value) {
  if (!value || typeof value !== 'object' || typeof value.mapId !== 'string' ||
      typeof value.aName !== 'string' || typeof value.bName !== 'string') return null;
  const timer = Number(value.t ?? 0);
  return {
    mapId: value.mapId,
    aName: value.aName.slice(0, 80),
    bName: value.bName.slice(0, 80),
    picked: Boolean(value.picked),
    t: Number.isFinite(timer) ? Math.max(0, timer) : 0,
  };
}

/**
 * Save format v3:
 *   cash, owned[] and progress{} -> the existing shared game economy/progression
 *   profile{}                   -> player-entered local profile details
 *   session{}                   -> map, world position, heading and selected vehicle
 * Existing v1 and v2 saves are migrated without losing cash, vehicles or map levels.
 */
export function normalizeSave(raw, vehicleCount) {
  const save = {
    version: 3,
    cash: 0,
    owned: [1],
    progress: {},
    lastMap: null,
    profile: { ...DEFAULT_PROFILE },
    session: null,
    activeJob: null,
  };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    save.cash = Number.isFinite(Number(raw.cash)) ? Math.max(0, Math.floor(Number(raw.cash))) : 0;
    if (Array.isArray(raw.owned)) save.owned = raw.owned.map(Boolean);
    else if (Array.isArray(raw.own)) save.owned = raw.own.map(Boolean);
    if (raw.progress && typeof raw.progress === 'object' && !Array.isArray(raw.progress)) {
      for (const [mapId, entry] of Object.entries(raw.progress)) {
        if (!entry || typeof entry !== 'object') continue;
        const level = Number(entry.level ?? entry.lv ?? 1);
        const earned = Number(entry.earned ?? 0);
        save.progress[mapId] = {
          level: Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1,
          earned: Number.isFinite(earned) ? Math.max(0, Math.floor(earned)) : 0,
        };
      }
    }
    if (raw.version === 1 || raw.lv != null) {
      save.progress.outback ||= {
        level: Math.max(1, Number(raw.lv) || 1),
        earned: 0,
      };
    }
    save.lastMap = typeof raw.lastMap === 'string' ? raw.lastMap : null;
    save.profile = {
      name: cleanText(raw.profile?.name, 32),
      callsign: cleanText(raw.profile?.callsign, 18),
    };
    save.session = cleanSession(raw.session);
    save.activeJob = cleanActiveJob(raw.activeJob);
  }
  while (save.owned.length < vehicleCount) save.owned.push(false);
  save.owned = save.owned.slice(0, vehicleCount);
  if (!save.owned.some(Boolean) && vehicleCount > 0) save.owned[0] = true;
  return save;
}

export function loadSave(vehicleCount) {
  try {
    const current = localStorage.getItem(SAVE_KEY);
    if (current) return normalizeSave(JSON.parse(current), vehicleCount);
    const legacy = localStorage.getItem(LEGACY_SAVE_KEY);
    if (legacy) {
      const migrated = normalizeSave(JSON.parse(legacy), vehicleCount);
      persist(migrated);
      return migrated;
    }
  } catch { /* corrupt or unavailable storage: start fresh */ }
  return normalizeSave(null, vehicleCount);
}

/** Returns false when browser storage is blocked or full, so the UI can explain the failure. */
export function persist(save) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}

export function mapProgress(save, mapId) {
  return (save.progress[mapId] ||= { level: 1, earned: 0 });
}

export function createSaveBackup(save) {
  return {
    format: 'outback-haul-save',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: save,
  };
}

/** Import a backup or a raw v1/v2/v3 save into the existing save object. */
export function importSaveBackup(target, input, vehicleCount) {
  const raw = input?.format === 'outback-haul-save' ? input.data : input;
  const looksLikeSave = raw && typeof raw === 'object' && !Array.isArray(raw) &&
    ['cash', 'owned', 'own', 'progress', 'profile', 'session', 'activeJob', 'lastMap', 'lv', 'version'].some((key) => key in raw);
  if (!looksLikeSave) throw new Error('This file is not a valid Outback Haul save.');
  const normalized = normalizeSave(raw, vehicleCount);
  Object.assign(target, normalized);
  if (!persist(target)) throw new Error('Browser storage is unavailable. The imported save was not stored.');
  return target;
}
