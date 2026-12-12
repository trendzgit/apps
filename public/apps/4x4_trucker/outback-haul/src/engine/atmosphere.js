import { Mesh, SphereGeometry, ShaderMaterial, BackSide, Color, Vector3, SRGBColorSpace } from 'three';
import { clamp, lerp } from '../util/math.js';
import { LOW_QUALITY } from '../config.js';
import { snapToTexelGrid, exposureFor, paintSkyEnvironment } from './lighting.js';

const VERT = 'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';

// Sky: horizon-to-zenith gradient, drifting clouds (two noise samples, the second toward the sun, so the
// sun-facing side is brighter), a sun glow that clouds partly hide, and stars that appear only at night.
const FRAG = [
  'varying vec3 d;uniform vec3 sd,hz,zn,cc;uniform float nt,tm,cv;',
  'float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
  'float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
  '  return mix(mix(hs(i),hs(i+vec2(1.,0.)),f.x),mix(hs(i+vec2(0.,1.)),hs(i+vec2(1.,1.)),f.x),f.y);}',
  'float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*ns(p);p=p*2.03+vec2(11.7,3.1);a*=.5;}return s;}',
  'void main(){',
  '  vec3 n=normalize(d);',
  '  float h=max(n.y,0.);',
  '  vec3 c=mix(hz,zn,pow(h,.45));',
  '  float cl=0.;',
  '  if(cv>.01&&n.y>0.){',
  '    vec2 p=n.xz/(n.y+.2)*1.1+vec2(tm*.012,tm*.004);',
  '    float f=fb(p);',
  '    cl=smoothstep(1.-cv,1.-cv+.22,f)*smoothstep(0.,.14,n.y);',
  '    float g=fb(p+sd.xz*.12);',
  '    vec3 cs=cc*(1.1-.55*clamp((g-f)*3.+.4,0.,1.));',
  '    c=mix(c,cs,cl*.92);',
  '  }',
  '  float s=max(dot(n,sd),0.);',
  '  c+=vec3(1.,.82,.5)*(pow(s,8.)*.25+pow(s,400.)*2.)*(1.-nt)*(1.-.75*cl);',
  '  float st=step(.9985,fract(sin(dot(floor(n*220.),vec3(12.9,78.2,37.7)))*43758.5))*nt*nt*nt*step(0.,n.y)*(1.-cl);',
  '  c+=vec3(st);',
  '  gl_FragColor=vec4(c,1.);',
  '#include <colorspace_fragment>',
  '}',
].join('\n');

/** Default palette = the original outback look. Maps may override any key. */
export const DEFAULT_ATMOSPHERE = {
  fogDensity: 0.0035,
  nightHorizon: [0.03, 0.04, 0.09],
  dayHorizon: [0.886, 0.824, 0.706],
  duskHorizon: [0.95, 0.55, 0.3],
  nightZenith: [0.01, 0.02, 0.07],
  dayZenith: [0.18, 0.43, 0.78],
  cloudCover: 0.56, // 0 = clear sky .. ~0.75 = mostly cloudy
};

const DAY_SECONDS = 600;

/** Sky dome + sun/hemisphere light + fog, driven by a 10 minute day/night clock. */
export class Atmosphere {
  constructor(stage) {
    this.stage = stage;
    this.time = 0.3; // 0..1, 0.25 = sunrise, 0.5 = noon -> starts around 07:12
    this.palette = { ...DEFAULT_ATMOSPHERE };
    this.night = 0;
    this.clockText = '00:00';
    this.cloudTime = 0;
    this.envTimer = 99; // seconds since the reflection environment was repainted (99 = paint on the first frame)
    this._focus = new Vector3();
    this._snapped = new Vector3();

    this.dome = new Mesh(
      new SphereGeometry(900, 24, 12),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          sd: { value: new Vector3(80, 55, 60).normalize() },
          hz: { value: new Color().setRGB(0.886, 0.824, 0.706, SRGBColorSpace) },
          zn: { value: new Color().setRGB(0.18, 0.43, 0.78, SRGBColorSpace) },
          nt: { value: 0 },
          tm: { value: 0 },
          cc: { value: new Color(1, 1, 1) },
          cv: { value: 0 },
        },
        vertexShader: VERT,
        fragmentShader: FRAG,
      }),
    );
    this.dome.renderOrder = -1;
    this.dome.frustumCulled = false;
    stage.scene.add(this.dome);
  }

  /** Apply a map's atmosphere overrides. */
  configure(overrides = {}) {
    this.palette = { ...DEFAULT_ATMOSPHERE, ...overrides };
    this.stage.scene.fog.density = this.palette.fogDensity;
    this.envTimer = 99;
  }

  /** @param focus Vector3-like {x,y,z} the sun's shadow box follows */
  update(dt, focus) {
    const { scene, sun, hemi, camera } = this.stage;
    const P = this.palette;
    this.time = (this.time + dt / DAY_SECONDS) % 1;
    const a = (this.time - 0.25) * Math.PI * 2;
    const s = Math.sin(a);
    const day = clamp((s + 0.12) / 0.4);
    const dusk = clamp(1 - Math.abs(s) / 0.35) * 0.8;
    this.night = 1 - day;

    const horizon = [0, 1, 2].map((i) => lerp(lerp(P.nightHorizon[i], P.dayHorizon[i], day), P.duskHorizon[i], dusk));
    const zenith = [0, 1, 2].map((i) => lerp(P.nightZenith[i], P.dayZenith[i], day));
    const u = this.dome.material.uniforms;
    u.hz.value.setRGB(...horizon, SRGBColorSpace);
    u.zn.value.setRGB(...zenith, SRGBColorSpace);
    u.nt.value = this.night;
    u.sd.value.set(Math.cos(a) * 0.8, s, Math.cos(a) * 0.6).normalize();
    u.tm.value = this.cloudTime += dt;
    u.cv.value = LOW_QUALITY ? 0 : P.cloudCover;
    const lit = [0, 1, 2].map((i) => lerp(lerp([0.06, 0.07, 0.11][i], [0.97, 0.97, 0.98][i], day), [1, 0.62, 0.45][i], dusk));
    u.cc.value.setRGB(...lit, SRGBColorSpace);
    scene.fog.color.setRGB(...horizon, SRGBColorSpace);

    sun.intensity = 1.2 * day;
    sun.color.setRGB(1, lerp(0.55, 0.94, day), lerp(0.3, 0.82, day), SRGBColorSpace);
    hemi.intensity = 0.12 + 0.65 * day;
    // Keep reflected sky light consistent with the existing day/night cycle.
    scene.environmentIntensity = (LOW_QUALITY ? 0.10 : 0.16) + (LOW_QUALITY ? 0.16 : 0.30) * day;
    // Snap the shadow box to the shadow-map texel grid, so shadow edges do not shimmer as the player moves.
    this._focus.set(focus.x, focus.y, focus.z);
    const extent = sun.shadow.camera.right - sun.shadow.camera.left;
    const mapSize = sun.shadow.mapSize.x;
    const target = sun.castShadow && mapSize ? snapToTexelGrid(this._focus, u.sd.value, extent / mapSize, this._snapped) : this._focus;
    sun.position.copy(target).addScaledVector(u.sd.value, 120);
    sun.target.position.copy(target);
    this.dome.position.copy(camera.position);

    this.stage.renderer.toneMappingExposure = exposureFor(this.night, dusk);

    // Repaint the reflection environment from the current sky every few seconds (not on low quality).
    this.envTimer += dt;
    const env = scene.environment;
    if (!LOW_QUALITY && env && env.image && this.envTimer > 2.5) {
      this.envTimer = 0;
      const cv = env.image;
      paintSkyEnvironment(cv.getContext('2d'), cv.width, cv.height, { zenith, horizon, day, dusk, sunDir: u.sd.value });
      env.needsUpdate = true;
    }

    const c = this.time * 24;
    this.clockText = String(c | 0).padStart(2, '0') + ':' + String(((c % 1) * 60) | 0).padStart(2, '0');
  }
}
