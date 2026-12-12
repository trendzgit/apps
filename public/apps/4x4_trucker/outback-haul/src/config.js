const params = new URLSearchParams(location.search);

/** 'high' | 'low'. Override with ?q=low or ?q=high. Low uses reduced-resolution mirrors and disables shadows/AA/bump. */
export const QUALITY = params.get('q') || (navigator.hardwareConcurrency <= 2 ? 'low' : 'high');
export const LOW_QUALITY = QUALITY === 'low';

const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; // phones/tablets

/**
 * Post-processing (HDR target, bloom, colour grade, SMAA, tone-mapped output). On by default for desktop
 * high quality only; override with ?post=1 or ?post=0. If the GPU path fails at runtime the game falls back
 * to plain rendering automatically.
 */
export const POST_FX = params.has('post') ? params.get('post') !== '0' : !LOW_QUALITY && !COARSE_POINTER;

/** Sun shadow map size (0 = shadows off). Touch devices keep 1024. */
export const SHADOW_SIZE = LOW_QUALITY ? 0 : COARSE_POINTER ? 1024 : 2048;

/** localStorage keys. The legacy key is migrated automatically (see game/save.js). */
export const SAVE_KEY = 'outbackhaul2';
export const LEGACY_SAVE_KEY = 'outbackhaul1';
