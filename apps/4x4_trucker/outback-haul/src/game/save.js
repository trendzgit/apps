import { SAVE_KEY, LEGACY_SAVE_KEY } from '../config.js';

export const DEFAULT_RELAX_PREFS = {
  enabled: true, // no-fail / untimed relaxed hauling by default
  engineMix: 0.45,
  ambienceMix: 0.65,
  mood: 'auto', // 'auto' | 'dawn' | 'day' | 'golden' | 'night'
};

/**
 * Save format v2 (extended with relax preferences & scenic viewpoints):
 *   cash, owned[]  -> shared across all maps (earn anywhere, spend anywhere)
 *   progress[mapId] = { level, earned, viewpoints: [] } -> each map has its own level & viewpoints
 *   relax -> { enabled, engineMix, ambienceMix, mood }
 */
export function loadSave(vehicleCount) {
  const save = {
    version: 2,
    cash: 0,
    owned: [1],
    progress: {},
    lastMap: null,
    relax: { ...DEFAULT_RELAX_PREFS },
  };
  try {
    const v2 = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (v2) Object.assign(save, v2);
    else {
      const v1 = JSON.parse(localStorage.getItem(LEGACY_SAVE_KEY));
      if (v1) {
        save.cash = v1.cash | 0;
        save.owned = v1.own || [1];
        save.progress.outback = { level: v1.lv || 1, earned: 0, viewpoints: [] };
      }
    }
  } catch { /* corrupt or unavailable storage: start fresh */ }
  save.relax = { ...DEFAULT_RELAX_PREFS, ...(save.relax || {}) };
  while (save.owned.length < vehicleCount) save.owned.push(0);
  if (!save.owned.some(Boolean)) save.owned[0] = 1;
  return save;
}

export function persist(save) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* ignore */ }
}

export function mapProgress(save, mapId) {
  const p = (save.progress[mapId] ||= { level: 1, earned: 0, viewpoints: [] });
  if (!Array.isArray(p.viewpoints)) p.viewpoints = [];
  return p;
}
