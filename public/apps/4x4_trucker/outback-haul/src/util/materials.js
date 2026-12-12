import { MeshStandardMaterial } from 'three';

// Used by the procedural vehicle and cockpit. Map vegetation intentionally keeps its
// lightweight Lambert shading; vehicle surfaces benefit from the scene's environment map.
export const lambert = (color) => new MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.02 });

export const phong = (color, shininess = 25, extra = {}) => {
  // Convert the legacy shininess control to a perceptually useful PBR roughness value.
  const roughness = Math.max(0.16, Math.min(0.96, Math.sqrt(2 / (Math.max(0, shininess) + 2))));
  return new MeshStandardMaterial({ color, roughness, metalness: 0.04, ...extra });
};
