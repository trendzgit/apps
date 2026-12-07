import { SRGBColorSpace } from 'three';
import { LEGACY_COLOR } from '../config.js';

/**
 * Mark a canvas-drawn colour texture as sRGB when the modern colour pipeline is on. In legacy mode this does nothing, which
 * matches r128's behaviour (canvas textures were never decoded).
 */
export const asColor = (texture) => {
  if (!LEGACY_COLOR) texture.colorSpace = SRGBColorSpace;
  return texture;
};
