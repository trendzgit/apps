import { ColorManagement } from 'three';

const params = new URLSearchParams(location.search);

/** 'high' | 'low'. Override with ?q=low or ?q=high. Low = no shadows/AA/mirror/bump. */
export const QUALITY = params.get('q') || (navigator.hardwareConcurrency <= 2 ? 'low' : 'high');
export const LOW_QUALITY = QUALITY === 'low';

/**
 * Colour pipeline.
 *  'legacy' (default): reproduces how the game looked on Three.js r128: no colour management, linear output.
 *  'srgb'   (?cm=srgb): the modern pipeline (colour management on, sRGB output). Colours/lights are NOT retuned for it yet -
 *                       that is Phase 3 work; use it to preview. Needed for correct HDRI / PBR texture work later.
 * This file is imported first, so the flag is set before any Color is created from a hex value.
 */
export const COLOR_MODE = params.get('cm') === 'srgb' ? 'srgb' : 'legacy';
export const LEGACY_COLOR = COLOR_MODE === 'legacy';
ColorManagement.enabled = !LEGACY_COLOR;

/**
 * Since r155 lights are physically based: ambient/hemisphere/directional intensities are no longer scaled by PI internally,
 * so every intensity written for r128 is multiplied by PI to look the same (spot/point lights are in candela and only roughly match).
 */
export const LIGHT_SCALE = Math.PI;

/**
 * Since r158 `bumpScale` no longer depends on the texture's UV repeat. The ground uses a 220x repeat, so the old values would
 * be far too weak. Calibrated numerically against the r128 render in Phase 1.
 */
export const BUMP_COMPAT = Number(params.get('bumpk')) || 30; // ?bumpk=N overrides, for calibration

/** Headlamp brightness trim: spot lights are in candela since r155 and only roughly match. ?lampk=N overrides, for calibration. */
export const LAMP_COMPAT = Number(params.get('lampk')) || 1;

/** localStorage keys. The legacy key is migrated automatically (see game/save.js). */
export const SAVE_KEY = 'outbackhaul2';
export const LEGACY_SAVE_KEY = 'outbackhaul1';
