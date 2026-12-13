import { Vector2 } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Draws the frame into the composer's HDR target by calling a function supplied each frame. CameraRig uses it
 * to draw the world and then (in cockpit view) the interior on a cleared depth buffer, exactly as it does
 * when rendering straight to the screen.
 */
class ScenePass extends Pass {
  constructor() {
    super();
    this.needsSwap = false; // like RenderPass: the result stays in readBuffer
    this.draw = () => {};
  }

  render(renderer, writeBuffer, readBuffer) {
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.draw();
  }
}

/** A light grade applied in linear HDR before tone mapping: saturation, contrast around mid-grey, vignette. */
const GradeShader = {
  name: 'GradeShader',
  uniforms: { tDiffuse: { value: null }, sat: { value: 1.12 }, con: { value: 1.08 }, vig: { value: 0.28 } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: [
    'uniform sampler2D tDiffuse;uniform float sat,con,vig;varying vec2 vUv;',
    'void main(){',
    '  vec4 t=texture2D(tDiffuse,vUv);',
    '  float l=dot(t.rgb,vec3(.2126,.7152,.0722));',
    '  vec3 c=mix(vec3(l),t.rgb,sat);',
    '  c=.18*pow(max(c/.18,vec3(0.)),vec3(con));',
    '  vec2 q=(vUv-.5)*vec2(1.25,1.);',
    '  c*=1.-vig*smoothstep(.25,.85,length(q));',
    '  gl_FragColor=vec4(c,t.a);',
    '}',
  ].join('\n'),
};

/**
 * Scene -> grade -> bloom -> SMAA -> tone-mapped output. Returns null if the pipeline cannot be created.
 * `enabled` can be switched off at runtime (CameraRig does this if a frame throws).
 */
export function createPostFx(renderer) {
  try {
    const composer = new EffectComposer(renderer);
    const scenePass = new ScenePass();
    const grade = new ShaderPass(GradeShader);
    // threshold 1.0 on the linear HDR image: only the sun, specular highlights and emissive lights bloom
    const bloom = new UnrealBloomPass(new Vector2(innerWidth, innerHeight), 0.35, 0.55, 1.0);
    const smaa = new SMAAPass(); // works in linear space, so it runs before the output pass
    const output = new OutputPass(); // applies the renderer's tone mapping, exposure and sRGB encoding
    for (const pass of [scenePass, grade, bloom, smaa, output]) composer.addPass(pass);

    const post = {
      enabled: true,
      composer, grade, bloom,
      render(draw) {
        scenePass.draw = draw;
        composer.render();
      },
      setSize(w, h) {
        composer.setPixelRatio(renderer.getPixelRatio());
        composer.setSize(w, h);
      },
    };
    post.setSize(innerWidth, innerHeight);
    return post;
  } catch (e) {
    console.warn('[Outback] post-processing unavailable; rendering directly.', e);
    return null;
  }
}
