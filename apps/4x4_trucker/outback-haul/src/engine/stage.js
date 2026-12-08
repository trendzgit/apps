import {
  WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, FogExp2,
  PCFShadowMap, ACESFilmicToneMapping, SRGBColorSpace, CanvasTexture, EquirectangularReflectionMapping,
  Vector3, PMREMGenerator,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { LOW_QUALITY, QUALITY, SHADOW_CASCADES, SHADOW_MAP_SIZE, POST_AA, POST_BLOOM } from '../config.js';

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
  const texture = new CanvasTexture(canvas);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;

  function redraw(day = 1) {
    const mix = (a, b, t) => Math.round(a + (b - a) * t);
    const top = `rgb(${mix(12, 73, day)},${mix(20, 107, day)},${mix(49, 142, day)})`;
    const mid = `rgb(${mix(35, 154, day)},${mix(48, 174, day)},${mix(78, 193, day)})`;
    const low = `rgb(${mix(47, 205, day)},${mix(42, 190, day)},${mix(53, 163, day)})`;
    const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
    sky.addColorStop(0, top);
    sky.addColorStop(0.28, mid);
    sky.addColorStop(0.52, low);
    sky.addColorStop(1, '#485044');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const glow = ctx.createRadialGradient(356, 76, 3, 356, 76, 88);
    glow.addColorStop(0, `rgba(255, 245, 218, ${0.12 + day * 0.62})`);
    glow.addColorStop(0.28, `rgba(255, 224, 180, ${0.05 + day * 0.20})`);
    glow.addColorStop(1, 'rgba(255, 232, 194, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(250, 0, 212, 176);
    texture.needsUpdate = true;
  }

  redraw(1);
  return { texture, redraw };
}

/** Renderer, scene, camera and the two global lights. Created once. */
export function createStage() {
  const renderer = new WebGLRenderer({ alpha: true, antialias: LOW_QUALITY });
  const pixelCap = QUALITY === 'ultra' ? 1.75 : QUALITY === 'high' ? 1.5 : QUALITY === 'medium' ? 1.35 : 1.15;
  renderer.setPixelRatio(Math.min(devicePixelRatio, pixelCap));
  renderer.shadowMap.enabled = !LOW_QUALITY;
  renderer.shadowMap.type = PCFShadowMap;
  // Make the modern output transform explicit; the visual regression pass will tune legacy palette values.
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  document.body.prepend(renderer.domElement);

  const scene = new Scene();
  const environmentSource = createProceduralEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  let environmentTarget = pmrem.fromEquirectangular(environmentSource.texture);
  scene.environment = environmentTarget.texture;
  scene.environmentIntensity = LOW_QUALITY ? 0.18 : 0.34;
  let environmentElapsed = 0;
  function updateEnvironment(dt, day) {
    if (LOW_QUALITY) return;
    environmentElapsed += dt;
    if (environmentElapsed < 45) return;
    environmentElapsed = 0;
    environmentSource.redraw(day);
    const nextTarget = pmrem.fromEquirectangular(environmentSource.texture);
    scene.environment = nextTarget.texture;
    environmentTarget.dispose();
    environmentTarget = nextTarget;
  }
  scene.fog = new FogExp2(0xe2d2b4, 0.0035);

  const camera = new PerspectiveCamera(60, 1, 0.1, 1400);

  const hemi = new HemisphereLight(0xcfe3ff, 0x8a5a3a, 0.75);
  scene.add(hemi);

  const sun = new DirectionalLight(0xfff0d0, 1.1);
  // The original sun remains as a low-cost fallback/fill. CSM supplies the
  // camera-following cascaded shadows on medium and higher quality tiers.
  sun.castShadow = SHADOW_CASCADES === 0;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.025;
  Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 260 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);

  let csm = null;
  if (SHADOW_CASCADES > 0) {
    sun.intensity = 0;
    csm = new CSM({
      maxFar: QUALITY === 'medium' ? 130 : 220,
      cascades: SHADOW_CASCADES,
      shadowMapSize: SHADOW_MAP_SIZE,
      lightDirection: new Vector3(-0.55, -0.8, -0.35).normalize(),
      camera,
      parent: scene,
      shadowBias: -0.00012,
      lightIntensity: 1.0,
      lightColor: 0xfff0d0,
      mode: 'practical',
    });
    csm.fade = true;
    csm.lights.forEach((light) => {
      light.castShadow = true;
      light.layers.enable(1);
      light.shadow.normalBias = 0.025;
      light.shadow.bias = -0.00012;
    });
  }

  let composer = null;
  if (POST_AA || POST_BLOOM) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    if (POST_BLOOM) {
      const bloom = new UnrealBloomPass(
        { x: innerWidth, y: innerHeight },
        QUALITY === 'ultra' ? 0.22 : 0.14,
        0.28,
        0.92,
      );
      composer.addPass(bloom);
    }
    if (POST_AA) composer.addPass(new SMAAPass(innerWidth, innerHeight));
  }

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    composer?.setSize(innerWidth, innerHeight);
  }
  addEventListener('resize', resize);
  resize();

  return { renderer, scene, camera, hemi, sun, csm, composer, resize, updateEnvironment };
}
