import { Group, Vector3, Quaternion, Euler, PerspectiveCamera, WebGLRenderTarget } from 'three';
import { LOW_QUALITY } from '../config.js';
import { COCKPIT_LAYER, cockpitEye } from '../vehicles/cockpit.js';
import { clamp } from '../util/math.js';

/** Smooth, band-limited noise in about [-0.6, 0.6] (three summed sines). Unlike per-frame random(), it reads as motion. */
const smoothNoise = (t, phase) => 0.6 * (
  0.5 * Math.sin(t * 9.3 + phase) + 0.3 * Math.sin(t * 14.9 + phase * 2.1 + 1.3) + 0.2 * Math.sin(t * 23.1 + phase * 3.7 + 2.9)
);

/**
 * Cockpit view looks this far below the horizon line (raising the horizon to about 40% from the top of the frame,
 * like a driver looking down the road). Only the WORLD is pitched: the interior pass undoes it, so the dashboard
 * and wheel stay where they are on screen and the extra pitch shows more road instead of more dash.
 */
const HORIZON_BIAS = 7 * Math.PI / 180;

/** Vertical field of view inside the car. Wider than before (70): the same interior takes less of the frame. */
export const COCKPIT_FOV = 74;

const MODES = ['Chase camera', 'Bonnet camera', 'Cockpit camera: drag to look around', 'Dashboard camera'];
const FOOT_CAMERA_STORAGE_KEY = 'outback-haul-foot-camera';

function loadFootCameraMode() {
  try {
    return localStorage.getItem(FOOT_CAMERA_STORAGE_KEY) === 'overhead' ? 'overhead' : 'shoulder';
  } catch {
    return 'shoulder';
  }
}

/**
 * Four cameras (chase / bonnet / cockpit / dash), drag-to-look, speed + impact shake,
 * and the rear-view mirror render target.
 */
export class CameraRig {
  constructor(stage) {
    this.stage = stage;
    this.mode = 0;
    this.shake = 0;
    this.look = { yaw: 0, pitch: 0 };
    this.drag = { on: false, id: 0, x: 0, y: 0 };
    this.smooth = { y: 0, pitch: 0 };
    this.onFoot = false;
    this.footYaw = 0;
    this.footPitch = 0;
    // The shoulder view is the default; the player's last choice survives reloads.
    this.footCameraMode = loadFootCameraMode();
    this.footLookTarget = new Vector3();
    this.footAimTarget = new Vector3();
    this.footLookReady = false;
    this.footCameraOrigin = new Vector3();
    this.footDesired = new Vector3();

    // everything that belongs to the cockpit hangs off this anchor, which follows the car smoothly
    this.anchor = new Group();
    this.anchor.rotation.order = 'YXZ';
    stage.scene.add(this.anchor);

    // Keep all three mirrors live. Lower-cost devices use smaller targets, but do not lose reflections.
    const mirrorScale = LOW_QUALITY ? 0.5 : 1;
    const rearW = Math.round(256 * mirrorScale), rearH = Math.round(96 * mirrorScale);
    const sideW = Math.round(144 * mirrorScale), sideH = Math.round(72 * mirrorScale);
    this.mirrorTarget = new WebGLRenderTarget(rearW, rearH);
    this.mirrorCamera = new PerspectiveCamera(42, rearW / rearH, 0.5, 700);
    this.sideMirrorTargets = {
      left: new WebGLRenderTarget(sideW, sideH),
      right: new WebGLRenderTarget(sideW, sideH),
    };
    this.sideMirrorCameras = {
      left: new PerspectiveCamera(56, sideW / sideH, 0.2, 260),
      right: new PerspectiveCamera(56, sideW / sideH, 0.2, 260),
    };
    this.mirrorFrame = 0;

    stage.camera.position.set(0, 6, -25);

    // Phase 7: the interior is drawn in its own pass (layer COCKPIT_LAYER) with a tight near/far range after the
    // world, on a cleared depth buffer. Three.js tests lights against the camera's layers too, so the two global
    // lights are enabled on that layer as well.
    this.cockpitCamera = new PerspectiveCamera(COCKPIT_FOV, 1, 0.05, 12);
    this.cockpitCamera.layers.set(COCKPIT_LAYER);
    stage.sun.layers.enable(COCKPIT_LAYER);
    stage.hemi.layers.enable(COCKPIT_LAYER);
    // Several render calls per frame now, so the stats HUD must accumulate them: we reset it once per frame.
    stage.renderer.info.autoReset = false;

    // driver's head motion from chassis acceleration (cockpit views)
    this.clock = 0;
    this.prev = { v: 0, h: 0, ready: false };
    this.accelLP = 0; // low-passed longitudinal acceleration, m/s^2
    this.latLP = 0; // low-passed lateral acceleration, m/s^2 (positive = turning left)
    this.horizonBias = 0; // rad of extra downward world pitch in the current view (see HORIZON_BIAS)

    const dom = stage.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      this.drag.on = true;
      this.drag.id = e.pointerId;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
    });
    addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d.on || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      if (this.onFoot) {
        this.footYaw -= dx * 0.006;
        this.footPitch = Math.max(-0.28, Math.min(0.72, this.footPitch + dy * 0.0045));
      } else if (this.mode > 0) {
        this.look.yaw = Math.max(-1.75, Math.min(1.75, this.look.yaw - dx * 0.007));
        this.look.pitch = Math.max(-0.6, Math.min(0.6, this.look.pitch + dy * 0.005));
      }
    });
    for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, (e) => { if (e.pointerId === this.drag.id) this.drag.on = false; });
  }

  get mirrorTexture() { return this.mirrorTarget ? this.mirrorTarget.texture : null; }

  get mirrorTextures() {
    return {
      rear: this.mirrorTarget?.texture || null,
      left: this.sideMirrorTargets?.left.texture || null,
      right: this.sideMirrorTargets?.right.texture || null,
    };
  }

  setOnFoot(enabled, player = null, visual = null) {
    this.onFoot = enabled;
    if (enabled && visual) {
      visual.extOn = true;
      visual.group.traverse((o) => { if (o.isMesh && !o.userData.hidden) o.visible = true; });
    }
    if (enabled && player) {
      this.footYaw = player.h;
      this.footPitch = 0.18;
      this.footLookTarget.set(player.x, player.y + 1.1, player.z);
      this.footLookReady = true;
    }
    document.body.classList.toggle('cp', !enabled && this.mode > 1);
    document.body.classList.toggle('on-foot', enabled);
  }

  get movementYaw() { return this.footYaw; }

  updateOnFoot(dt, player, heightAt, colliders = null, cameraObstacles = []) {
    const { camera } = this.stage;
    const shoulder = this.footCameraMode === 'shoulder';
    const yaw = this.footYaw;
    const forwardX = Math.sin(yaw), forwardZ = Math.cos(yaw);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    const cameraOrigin = this.footCameraOrigin.set(player.x, player.y + 1.12, player.z);
    const lookTarget = this.footAimTarget.copy(cameraOrigin);
    const desired = this.footDesired;

    if (shoulder) {
      // GTA-style third person: behind and just to the character's right shoulder.
      desired.set(
        player.x - forwardX * 3.25 + rightX * 0.72,
        player.y + 2.45,
        player.z - forwardZ * 3.25 + rightZ * 0.72,
      );
      // Look slightly ahead while keeping the character's upper body in frame.
      lookTarget.x += forwardX * 0.82;
      lookTarget.y += (this.footPitch - 0.18) * 0.55;
      lookTarget.z += forwardZ * 0.82;
    } else {
      // Original high follow camera remains available as the alternate on-foot view.
      const followBack = 2.25;
      desired.set(
        player.x - forwardX * followBack,
        player.y + 6.7 + this.footPitch * 1.9,
        player.z - forwardZ * followBack,
      );
      desired.y = Math.max(desired.y, heightAt(desired.x, desired.z) + 2.6);
      lookTarget.x += forwardX * 0.45;
      lookTarget.y += this.footPitch * 0.55;
      lookTarget.z += forwardZ * 0.45;
    }

    // Keep the camera boom out of the terrain and static scenery. Sampling the short
    // boom against the heightfield and the existing spatial collider grid is cheaper
    // than raycasting the full scene every frame, and also works with instanced trees.
    if (shoulder) {
      const dx = desired.x - cameraOrigin.x;
      const dy = desired.y - cameraOrigin.y;
      const dz = desired.z - cameraOrigin.z;
      let safeT = 1;
      const samples = 14;
      const cameraRadius = 0.34;
      for (let i = 1; i <= samples; i++) {
        const t = i / samples;
        const x = cameraOrigin.x + dx * t;
        const y = cameraOrigin.y + dy * t;
        const z = cameraOrigin.z + dz * t;

        // A rising hillside between the player and camera is an occluder too.
        if (y < heightAt(x, z) + 0.62) {
          safeT = Math.max(0.12, t - 0.075);
          break;
        }

        let blocked = false;
        const nearby = colliders?.query?.(x, z) || [];
        for (const c of nearby) {
          if (c.t === 0) {
            const r = c.r + cameraRadius;
            const ox = x - c.x, oz = z - c.z;
            if (ox * ox + oz * oz < r * r) { blocked = true; break; }
          } else if (Math.abs(x - c.x) < c.hw + cameraRadius && Math.abs(z - c.z) < c.hd + cameraRadius) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          for (const c of cameraObstacles || []) {
            const r = (c.r || 0.6) + cameraRadius;
            const ox = x - c.x, oz = z - c.z;
            if (ox * ox + oz * oz < r * r) { blocked = true; break; }
          }
        }
        if (blocked) {
          safeT = Math.max(0.12, t - 0.075);
          break;
        }
      }
      if (safeT < 1) desired.lerp(cameraOrigin, 1 - safeT);
    } else {
      desired.y = Math.max(desired.y, heightAt(desired.x, desired.z) + 2.6);
    }

    if (!this.footLookReady) {
      this.footLookTarget.copy(lookTarget);
      this.footLookReady = true;
    }
    const blocked = shoulder && desired.distanceTo(this.footCameraOrigin) < 2.9;
    const positionDamping = 1 - Math.exp(-(blocked ? 22 : 8.5) * dt);
    const lookDamping = 1 - Math.exp(-10 * dt);
    camera.position.lerp(desired, positionDamping);
    this.footLookTarget.lerp(lookTarget, lookDamping);
    camera.lookAt(this.footLookTarget);
    this.anchor.visible = false;

    const baseFov = shoulder ? 68 : 60;
    const fov = Math.min(78, Math.max(baseFov, 114.6 * Math.atan(0.916 / camera.aspect)));
    if (Math.abs(camera.fov - fov) > 0.1) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  toggleFootCamera() {
    this.footCameraMode = this.footCameraMode === 'shoulder' ? 'overhead' : 'shoulder';
    try { localStorage.setItem(FOOT_CAMERA_STORAGE_KEY, this.footCameraMode); } catch { /* storage may be unavailable */ }
    return this.footCameraMode === 'shoulder' ? 'Third-person shoulder camera' : 'High follow camera';
  }

  cycle() {
    this.mode = (this.mode + 1) % 4;
    document.body.classList.toggle('cp', this.mode > 1);
    return MODES[this.mode];
  }

  bump(intensity) { this.shake = Math.min(0.6, intensity * 0.04); }

  /** Called when the player swaps vehicles. */
  setCockpit(prev, next) {
    if (prev) this.anchor.remove(prev);
    if (next) this.anchor.add(next);
  }

  update(dt, { def, visual, state, surface, heightAt, throttle, assist = null, clock = '' }) {
    this.activeDef = def;
    const { camera } = this.stage;
    const mode = this.mode;
    const heading = [Math.sin(state.h), Math.cos(state.h)];
    const lerpK = 1 - Math.exp(-5 * dt);
    const speedFrac = Math.min(1, Math.abs(state.v) / def.topSpeed);

    this.shake *= Math.exp(-6 * dt);
    this.clock += dt;

    // Head motion: braking moves the head forward, accelerating presses it back, cornering moves it toward the
    // outside of the turn (vehicle +x is the left side). Low-passed and capped at about 3 cm.
    const prev = this.prev;
    if (dt > 0) {
      if (prev.ready) {
        const accel = (state.v - prev.v) / dt;
        const dh = Math.atan2(Math.sin(state.h - prev.h), Math.cos(state.h - prev.h));
        const k = 1 - Math.exp(-6 * dt);
        this.accelLP += (clamp(accel, -14, 14) - this.accelLP) * k;
        this.latLP += (clamp(state.v * (dh / dt), -14, 14) - this.latLP) * k;
      }
      prev.v = state.v;
      prev.h = state.h;
      prev.ready = true;
    }
    if (!this.drag.on) {
      this.look.yaw *= Math.exp(-2.5 * dt);
      this.look.pitch *= Math.exp(-2.5 * dt);
    }

    if (mode) {
      const eye = def.eye;
      const driverX = def.quad ? 0 : 0.36;
      const group = visual.group;
      const jumped = Math.abs(group.position.y - this.smooth.y) > 4;
      this.smooth.y = jumped ? group.position.y : this.smooth.y + (group.position.y - this.smooth.y) * (1 - Math.exp(-dt * (state.air ? 2 : 9)));
      this.smooth.pitch += (group.rotation.x * 0.4 - this.smooth.pitch) * (1 - Math.exp(-3 * dt));
      this.anchor.position.set(group.position.x, this.smooth.y, group.position.z);
      this.anchor.rotation.set(this.smooth.pitch, state.h, 0);
      this.anchor.updateMatrixWorld();

      const local =
        mode === 3 ? [driverX * 0.4, eye[0] - 0.08, eye[1] + 0.3]
        : mode === 2 ? cockpitEye(def)
        : [0, eye[0] - 0.05, eye[1] + def.length * 0.38];
      if (mode > 1) {
        local[0] -= this.latLP * 0.0022;
        local[2] -= this.accelLP * 0.0022;
      }
      camera.position.copy(this.anchor.localToWorld(new Vector3(local[0], local[1], local[2])));
      this.horizonBias = mode === 2 ? HORIZON_BIAS : 0;
      const lookQ = new Quaternion().setFromEuler(
        new Euler(this.look.pitch + this.horizonBias, this.look.yaw + (mode > 1 ? state.ss * 0.3 * Math.min(1, Math.abs(state.v) / 12) : 0), 0, 'YXZ'),
      );
      camera.lookAt(
        camera.position.clone().addScaledVector(new Vector3(0, 0, 1).applyQuaternion(this.anchor.quaternion.clone().multiply(lookQ)), 20),
      );
    } else {
      const back = def.length + 6;
      camera.position.lerp(new Vector3(state.x - heading[0] * back, state.y + 3 + def.length * 0.18, state.z - heading[1] * back), lerpK);
      camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + 1.5);
      camera.lookAt(state.x + heading[0] * 5, state.y + 1.4, state.z + heading[1] * 5);
    }

    if (mode) {
      // inside the vehicle: smooth motion, so a rough surface is felt rather than seen as static
      const j = this.shake * 0.4 + (state.air ? 0 : speedFrac * surface.shake * 0.35);
      camera.position.x += smoothNoise(this.clock, 0) * j;
      camera.position.y += smoothNoise(this.clock, 1.7) * j;
    } else {
      const jitter = this.shake + (state.air ? 0 : speedFrac * surface.shake);
      camera.position.x += (Math.random() - 0.5) * jitter;
      camera.position.y += (Math.random() - 0.5) * jitter;
    }
    this.anchor.visible = mode > 1;

    // hide the exterior body when sitting inside it
    const inside = mode > 1 && !def.quad;
    if (visual.extOn !== !inside) {
      visual.extOn = !inside;
      visual.group.traverse((o) => { if (o.isMesh && !o.userData.hidden) o.visible = !inside; });
    }
    if (mode > 1 && visual.cockpit) {
      visual.cockpit.userData.update(state, throttle, dt, assist, clock);
      if (visual.cockpit.userData.wheelRoot) visual.cockpit.userData.wheelRoot.visible = mode === 2;
    }

    const wantFov = mode > 1 ? COCKPIT_FOV : mode === 1 ? 62 : 60 + speedFrac * 12;
    const fov = Math.min(mode > 1 ? 100 : 85, Math.max(wantFov, 114.6 * Math.atan(0.916 / camera.aspect)));
    if (Math.abs(camera.fov - fov) > 0.1) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * Render the rear and alternating wing mirrors, then the world, then the cockpit interior as a second pass.
   */
  render(state) {
    const { renderer, scene, camera } = this.stage;
    const def = this.activeDef;
    renderer.info.reset(); // autoReset is off (see constructor); count this whole frame
    if (!this.onFoot && this.mode > 1 && this.mirrorTarget && def && !def.quad) {
      // Capture every second frame. The rear mirror is refreshed each pass; one side mirror alternates
      // between passes, so both wing mirrors stay current without tripling the scene-render cost.
      const frame = this.mirrorFrame++;
      if (frame % 2 === 0) {
        const anchorWasVisible = this.anchor.visible;
        const shadowWasUpdating = renderer.shadowMap.autoUpdate;
        const previousTarget = renderer.getRenderTarget();
        this.anchor.visible = false; // never show the cockpit itself inside its mirror textures
        renderer.shadowMap.autoUpdate = false;
        try {
          const mc = this.mirrorCamera;
          mc.position.copy(camera.position);
          mc.lookAt(camera.position.x - Math.sin(state.h) * 60, camera.position.y - 1, camera.position.z - Math.cos(state.h) * 60);
          renderer.setRenderTarget(this.mirrorTarget);
          renderer.render(scene, mc);

          const side = frame % 4 === 0 ? 'left' : 'right';
          const sign = side === 'left' ? 1 : -1; // vehicle +X is the driver's left
          const halfW = def.width / 2 - 0.06;
          const eyeY = def.eye[0], eyeZ = def.eye[1];
          const mirrorLocal = new Vector3(sign * (halfW + 0.15), eyeY - 0.32 + 0.02, eyeZ + 1.0 - 0.28);
          const mirrorWorld = this.anchor.localToWorld(mirrorLocal);
          const lookDirection = new Vector3(sign * 0.46, -0.075, -1).normalize().applyQuaternion(this.anchor.quaternion);
          const sideCamera = this.sideMirrorCameras[side];
          sideCamera.position.copy(mirrorWorld);
          sideCamera.up.set(0, 1, 0).applyQuaternion(this.anchor.quaternion);
          sideCamera.lookAt(mirrorWorld.clone().addScaledVector(lookDirection, 80));
          renderer.setRenderTarget(this.sideMirrorTargets[side]);
          renderer.render(scene, sideCamera);
        } finally {
          renderer.setRenderTarget(previousTarget);
          renderer.shadowMap.autoUpdate = shadowWasUpdating;
          this.anchor.visible = anchorWasVisible;
        }
      }
    }
    // The world, then (cockpit view) the interior on a cleared depth buffer. Works for either render target.
    const drawFrame = () => {
      renderer.render(scene, camera); // camera.layers = default layer only: the world, without the interior
      if (this.onFoot || this.mode < 2) return;

      const cc = this.cockpitCamera;
      cc.position.copy(camera.position);
      cc.quaternion.copy(camera.quaternion);
      if (this.horizonBias) cc.rotateX(this.horizonBias); // the interior ignores the horizon bias
      if (cc.fov !== camera.fov || cc.aspect !== camera.aspect) {
        cc.fov = camera.fov;
        cc.aspect = camera.aspect;
        cc.updateProjectionMatrix();
      }
      renderer.autoClear = false;
      renderer.shadowMap.autoUpdate = false; // the world's shadow map is already built; the interior casts none
      renderer.clearDepth();
      renderer.render(scene, cc);
      renderer.shadowMap.autoUpdate = true;
      renderer.autoClear = true;
    };

    const { post } = this.stage;
    if (post && post.enabled) {
      try {
        post.render(drawFrame);
        return;
      } catch (e) { // a GPU/driver problem in the post chain must not take the game down
        console.warn('[Outback] post-processing failed; falling back to direct rendering.', e);
        post.enabled = false;
        renderer.autoClear = true;
        renderer.shadowMap.autoUpdate = true;
        renderer.setRenderTarget(null);
      }
    }
    drawFrame();
  }
}
