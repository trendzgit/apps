import {
  WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, FogExp2,
  PCFShadowMap, ACESFilmicToneMapping, SRGBColorSpace, CanvasTexture, EquirectangularReflectionMapping,
} from 'three';
import { LOW_QUALITY, POST_FX, SHADOW_SIZE } from '../config.js';
import { createPostFx } from './postFx.js';

/**
 * A deliberately soft, low-resolution sky environment. It gives PBR paint, glass and
 * city surfaces something believable to reflect without downloading an HDRI. The visible
 * sky remains the time-of-day shader in Atmosphere; this texture is for material lighting.
 */
function createProceduralEnvironment() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, '#496b8e');
  sky.addColorStop(0.22, '#7f9fba');
  sky.addColorStop(0.46, '#d7c8af');
  sky.addColorStop(0.52, '#9d917c');
  sky.addColorStop(1, '#485044');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Broad, soft brightness rather than a sharp painted sun disc.
  const glow = ctx.createRadialGradient(356, 76, 3, 356, 76, 88);
  glow.addColorStop(0, 'rgba(255, 248, 225, 0.72)');
  glow.addColorStop(0.28, 'rgba(255, 232, 194, 0.25)');
  glow.addColorStop(1, 'rgba(255, 232, 194, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(250, 0, 212, 176);

  const texture = new CanvasTexture(canvas);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Renderer, scene, camera and the two global lights. Created once. */
export function createStage() {
  const renderer = new WebGLRenderer({ alpha: true, antialias: !LOW_QUALITY && !POST_FX }); // with post-processing, SMAA does the anti-aliasing
  renderer.setPixelRatio(Math.min(devicePixelRatio, LOW_QUALITY ? 1.25 : 1.75));
  renderer.shadowMap.enabled = !LOW_QUALITY;
  renderer.shadowMap.type = PCFShadowMap;
  // Make the modern output transform explicit; the visual regression pass will tune legacy palette values.
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3; // Keep the established image brightness; Phase 3 adds restrained indirect light.
  document.body.prepend(renderer.domElement);

  const scene = new Scene();
  scene.environment = createProceduralEnvironment();
  scene.environmentIntensity = LOW_QUALITY ? 0.18 : 0.34;
  scene.fog = new FogExp2(0xe2d2b4, 0.0035);

  const camera = new PerspectiveCamera(60, 1, 0.1, 1400);

  const hemi = new HemisphereLight(0xcfe3ff, 0x8a5a3a, 0.75);
  scene.add(hemi);

  const sun = new DirectionalLight(0xfff0d0, 1.1);
  sun.castShadow = true;
  if (SHADOW_SIZE) sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.025;
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 250 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);

  const post = POST_FX ? createPostFx(renderer) : null;

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    if (post) post.setSize(innerWidth, innerHeight);
  }
  addEventListener('resize', resize);
  resize();

  return { renderer, scene, camera, hemi, sun, resize, post };
}
