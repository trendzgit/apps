import { Group, Vector3, Quaternion, Euler, PerspectiveCamera, WebGLRenderTarget } from 'three';
import { LOW_QUALITY } from '../config.js';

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
    this.smooth = { y: 0, pitch: 0, roll: 0, heave: 0, longitudinal: 0, lateral: 0 };
    this.previous = { speed: 0, heading: 0 };
    this.seatOffset = 0;
    this.onFoot = false;
    this.footYaw = 0;
    this.footPitch = 0;

    // everything that belongs to the cockpit hangs off this anchor, which follows the car smoothly
    this.anchor = new Group();
    this.anchor.rotation.order = 'YXZ';
    this.anchor.layers.enable(1);
    stage.scene.add(this.anchor);
    // Both global lights must illuminate the dedicated cockpit render layer.
    stage.hemi.layers.enable(1);
    stage.sun.layers.enable(1);

    this.mirrorTarget = LOW_QUALITY ? null : new WebGLRenderTarget(256, 96);
    this.mirrorCamera = new PerspectiveCamera(42, 256 / 96, 0.5, 700);
    this.mirrorToggle = 0;

    stage.camera.position.set(0, 6, -25);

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
    addEventListener('keydown', (e) => {
      if (this.onFoot || this.mode < 2 || (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) return;
      if (e.key === '[') this.seatOffset = Math.max(-0.08, this.seatOffset - 0.01);
      else if (e.key === ']') this.seatOffset = Math.min(0.08, this.seatOffset + 0.01);
    });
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

  update(dt, { def, visual, state, heightAt, throttle }) {
    const { camera } = this.stage;
    const mode = this.mode;
    const heading = [Math.sin(state.h), Math.cos(state.h)];
    const lerpK = 1 - Math.exp(-5 * dt);
    const speedFrac = Math.min(1, Math.abs(state.v) / def.topSpeed);
    const safeDt = Math.max(1 / 120, dt);
    const longitudinalAccel = (state.v - this.previous.speed) / safeDt;
    let headingDelta = state.h - this.previous.heading;
    while (headingDelta > Math.PI) headingDelta -= Math.PI * 2;
    while (headingDelta < -Math.PI) headingDelta += Math.PI * 2;
    const yawRate = headingDelta / safeDt;
    this.previous.speed = state.v;
    this.previous.heading = state.h;
    // Low-pass chassis response: braking pitch, cornering roll and restrained suspension heave.
    const motionBlend = 1 - Math.exp(-5.5 * dt);
    const targetPitch = Math.max(-0.045, Math.min(0.065, -longitudinalAccel * 0.0032));
    const targetRoll = Math.max(-0.055, Math.min(0.055, -yawRate * state.v * 0.0022));
    this.smooth.pitch += (targetPitch - this.smooth.pitch) * motionBlend;
    this.smooth.roll += (targetRoll - this.smooth.roll) * motionBlend;
    const targetHeave = state.air ? 0.018 : Math.max(-0.018, Math.min(0.018, (visual.group.position.y - this.smooth.y) * 0.08));
    this.smooth.heave += (targetHeave - this.smooth.heave) * (1 - Math.exp(-9 * dt));

    this.shake *= Math.exp(-6 * dt);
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
      this.anchor.position.set(group.position.x, this.smooth.y + this.smooth.heave, group.position.z);
      this.anchor.rotation.set(this.smooth.pitch + group.rotation.x * 0.18, state.h, this.smooth.roll);
      this.anchor.updateMatrixWorld();

      const local =
        mode === 3 ? [driverX * 0.4, eye[0] - 0.08 + this.seatOffset, eye[1] + 0.3]
        : mode === 2 ? [driverX, eye[0] + this.seatOffset, eye[1]]
        : [0, eye[0] - 0.05, eye[1] + def.length * 0.38];
      camera.position.copy(this.anchor.localToWorld(new Vector3(local[0], local[1], local[2])));
      const lookQ = new Quaternion().setFromEuler(
        new Euler(this.look.pitch, this.look.yaw + (mode > 1 ? state.ss * 0.3 * Math.min(1, Math.abs(state.v) / 12) : 0), 0, 'YXZ'),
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

    const impactShake = this.shake * (mode ? 0.4 : 1);
    if (impactShake > 0.0005) {
      camera.position.y += impactShake * 0.35;
      camera.position.x += impactShake * 0.12;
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

    const portrait = camera.aspect < 0.75;
    const wantFov = mode > 1
      ? (portrait ? 84 : 70)
      : mode === 1 ? 62 : 60 + speedFrac * 12;
    const fov = Math.min(mode > 1 ? 100 : 85, Math.max(wantFov, 114.6 * Math.atan(0.916 / camera.aspect)));
    if (Math.abs(camera.fov - fov) > 0.1) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** Render the frame (and, every other frame in cockpit view, the rear mirror first). */
  render(state) {
    const { renderer, scene, camera } = this.stage;
    if (this.stage.csm) this.stage.csm.updateFrustums();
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
    // Render world with post-processing, then overlay the cockpit without
    // clearing the completed frame. This preserves the Phase 7 split-layer fix.
    const previousAutoClear = renderer.autoClear;
    camera.layers.set(0);
    if (this.stage.composer) {
      this.stage.composer.render();
    } else {
      renderer.render(scene, camera);
    }
    if (!this.onFoot && this.mode > 1) {
      renderer.autoClear = false;
      renderer.clearDepth();
      camera.layers.set(1);
      renderer.render(scene, camera);
      camera.layers.set(0);
    }
    renderer.autoClear = previousAutoClear;
  }
}
