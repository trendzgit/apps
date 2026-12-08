import { Group, Vector3, Quaternion, Euler, PerspectiveCamera, WebGLRenderTarget } from 'three';
import { LOW_QUALITY } from '../config.js';
import { COCKPIT_LAYER } from '../vehicles/cockpit.js';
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

const MODES = ['Chase camera', 'Bonnet camera', 'Cockpit camera: drag to look around', 'Dashboard camera'];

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

    // everything that belongs to the cockpit hangs off this anchor, which follows the car smoothly
    this.anchor = new Group();
    this.anchor.rotation.order = 'YXZ';
    stage.scene.add(this.anchor);

    this.mirrorTarget = LOW_QUALITY ? null : new WebGLRenderTarget(256, 96);
    this.mirrorCamera = new PerspectiveCamera(42, 256 / 96, 0.5, 700);
    this.mirrorToggle = 0;

    stage.camera.position.set(0, 6, -25);

    // Phase 7: the interior is drawn in its own pass (layer COCKPIT_LAYER) with a tight near/far range after the
    // world, on a cleared depth buffer. Three.js tests lights against the camera's layers too, so the two global
    // lights are enabled on that layer as well.
    this.cockpitCamera = new PerspectiveCamera(70, 1, 0.05, 12);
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

  setOnFoot(enabled, player = null, visual = null) {
    this.onFoot = enabled;
    if (enabled && visual) {
      visual.extOn = true;
      visual.group.traverse((o) => { if (o.isMesh && !o.userData.hidden) o.visible = true; });
    }
    if (enabled && player) {
      this.footYaw = player.h;
      // High, close follow angle: the camera sits above the player's head rather than
      // several metres behind at normal third-person height.
      this.footPitch = 0.18;
    }
    document.body.classList.toggle('cp', !enabled && this.mode > 1);
    document.body.classList.toggle('on-foot', enabled);
  }

  get movementYaw() { return this.footYaw; }

  updateOnFoot(dt, player, heightAt) {
    const { camera } = this.stage;
    // Overhead third-person view: close enough to read the character, high enough to
    // see pavements, doors and nearby traffic while moving around cars.
    const followBack = 2.25;
    const target = new Vector3(player.x, player.y + 1.15, player.z);
    const desired = new Vector3(
      player.x - Math.sin(this.footYaw) * followBack,
      player.y + 6.7 + this.footPitch * 1.9,
      player.z - Math.cos(this.footYaw) * followBack,
    );
    desired.y = Math.max(desired.y, heightAt(desired.x, desired.z) + 2.6);
    camera.position.lerp(desired, 1 - Math.exp(-8 * dt));
    const lookTarget = target.clone().add(new Vector3(
      Math.sin(this.footYaw) * 0.45,
      this.footPitch * 0.55,
      Math.cos(this.footYaw) * 0.45,
    ));
    camera.lookAt(lookTarget);
    this.anchor.visible = false;
    const fov = Math.min(72, Math.max(54, 114.6 * Math.atan(0.916 / camera.aspect)));
    if (Math.abs(camera.fov - fov) > 0.1) { camera.fov = fov; camera.updateProjectionMatrix(); }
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

  update(dt, { def, visual, state, surface, heightAt, throttle }) {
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
      const driverX = def.quad ? 0 : -0.36;
      const group = visual.group;
      const jumped = Math.abs(group.position.y - this.smooth.y) > 4;
      this.smooth.y = jumped ? group.position.y : this.smooth.y + (group.position.y - this.smooth.y) * (1 - Math.exp(-dt * (state.air ? 2 : 9)));
      this.smooth.pitch += (group.rotation.x * 0.4 - this.smooth.pitch) * (1 - Math.exp(-3 * dt));
      this.anchor.position.set(group.position.x, this.smooth.y, group.position.z);
      this.anchor.rotation.set(this.smooth.pitch, state.h, 0);
      this.anchor.updateMatrixWorld();

      const local =
        mode === 3 ? [driverX * 0.4, eye[0] - 0.08, eye[1] + 0.3]
        : mode === 2 ? [driverX, eye[0], eye[1]]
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
      visual.cockpit.userData.update(state, throttle, dt);
      if (visual.cockpit.userData.wheelRoot) visual.cockpit.userData.wheelRoot.visible = mode === 2;
    }

    const wantFov = mode > 1 ? 70 : mode === 1 ? 62 : 60 + speedFrac * 12;
    const fov = Math.min(mode > 1 ? 100 : 85, Math.max(wantFov, 114.6 * Math.atan(0.916 / camera.aspect)));
    if (Math.abs(camera.fov - fov) > 0.1) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * Render the frame: the rear mirror first (every other frame in cockpit view), then the world, then, in
   * cockpit view only, the interior as a second pass on a cleared depth buffer.
   */
  render(state) {
    const { renderer, scene, camera } = this.stage;
    renderer.info.reset(); // autoReset is off (see constructor); count this whole frame
    if (!this.onFoot && this.mode > 1 && this.mirrorTarget && (this.mirrorToggle ^= 1)) {
      const mc = this.mirrorCamera;
      mc.position.copy(camera.position);
      mc.lookAt(camera.position.x - Math.sin(state.h) * 60, camera.position.y - 1, camera.position.z - Math.cos(state.h) * 60);
      this.anchor.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.mirrorTarget);
      renderer.render(scene, mc);
      renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate = true;
      this.anchor.visible = true;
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
