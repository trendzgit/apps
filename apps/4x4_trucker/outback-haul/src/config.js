const params = new URLSearchParams(location.search);

/**
 * Graphics tiers. Override with ?q=low|medium|high|ultra.
 * Legacy ?q=high remains supported. Portrait/mobile devices default to medium.
 */
const mobileLike = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (navigator.maxTouchPoints > 1 && Math.min(innerWidth, innerHeight) < 900);
const defaultQuality = navigator.hardwareConcurrency <= 2 ? 'low' : (mobileLike ? 'medium' : 'high');
const requestedQuality = params.get('q') || defaultQuality;
export const QUALITY = ['low', 'medium', 'high', 'ultra'].includes(requestedQuality) ? requestedQuality : defaultQuality;
export const LOW_QUALITY = QUALITY === 'low';
export const MEDIUM_QUALITY = QUALITY === 'medium';
export const SHADOW_CASCADES = QUALITY === 'low' ? 0 : (QUALITY === 'medium' ? 2 : 3);
export const SHADOW_MAP_SIZE = QUALITY === 'ultra' ? 2048 : (QUALITY === 'high' ? 1536 : 1024);
export const POST_AA = QUALITY !== 'low';
export const POST_BLOOM = QUALITY === 'high' || QUALITY === 'ultra';

/** localStorage keys. The legacy key is migrated automatically (see game/save.js). */
export const SAVE_KEY = 'outbackhaul2';
export const LEGACY_SAVE_KEY = 'outbackhaul1';
