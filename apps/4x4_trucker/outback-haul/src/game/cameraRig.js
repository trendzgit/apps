import { Group, Vector3, Quaternion, Euler, PerspectiveCamera, WebGLRenderTarget } from 'three';
import { LOW_QUALITY } from '../config.js';

const MODES = [
  'Chase camera',
  'Bonnet camera',
  'Cockpit camera: drag to look around',
  'Dashboard camera',
  'Scenic cruise camera',
];

/**
 * Five cameras (chase / bonnet / cockpit / dash / scenic cruise), drag-to-look,
 * frame-rate-independent damping, gentle speed + impact shake, and the rear-view mirror target.
 */
export class CameraRig {
  constructor(stage) {
    this.stage = stage;
    this.mode = 0;
    this.shake = 0;
    this.look = { yaw: 0, pitch: 0 };
    this.drag = { on: false, id: 0, x: 0, y: 0 };
    this.smooth = { y: 0, pitch: 0 };
    this.chasePos = new Vector3(0, 6, -25);
    this.chaseLook = new Vector3(0, 1.4, 5);
    this.scenicOrbit = 0;
    this.onFoot = false;
    this.footYaw = 0;
    this.footPitch = 0;
    this.relaxCamera = true;

    // everything that belongs to the cockpit hangs off this anchor, which follows the car smoothly
    this.anchor = new Group();
    this.anchor.rotation.order = 'YXZ';
    stage.scene.add(this.anchor);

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
        if (this.mode === 4) {
          this.scenicOrbit -= dx * 0.006;
          this.look.pitch = Math.max(-0.25, Math.min(0.55, this.look.pitch + dy * 0.004));
        } else {
          this.look.yaw = Math.max(-1.75, Math.min(1.75, this.look.yaw - dx * 0.007));
          this.look.pitch = Math.max(-0.6, Math.min(0.6, this.look.pitch + dy * 0.005));
        }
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
      this.footPitch = 0.18;
    }
    document.body.classList.toggle('cp', !enabled && (this.mode === 2 || this.mode === 3));
    document.body.classList.toggle('on-foot', enabled);
  }

  get movementYaw() { return this.footYaw; }

  updateOnFoot(dt, player, heightAt) {
    const { camera } = this.stage;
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
    this.mode = (this.mode + 1) % MODES.length;
    document.body.classList.toggle('cp', this.mode === 2 || this.mode === 3);
    return MODES[this.mode];
  }

  bump(intensity) {
    const cap = this.relaxCamera ? 0.35 : 0.6;
    this.shake = Math.min(cap, intensity * (this.relaxCamera ? 0.025 : 0.04));
  }

  /** Called when the player swaps vehicles. */
  setCockpit(prev, next) {
    if (prev) this.anchor.remove(prev);
    if (next) this.anchor.add(next);
  }

  update(dt, { def, visual, state, surface, heightAt, throttle }) {
    const { camera } = this.stage;
    const mode = this.mode;
    const insideCab = mode === 2 || mode === 3;
    const heading = [Math.sin(state.h), Math.cos(state.h)];
    const speedFrac = Math.min(1, Math.abs(state.v) / def.topSpeed);

    this.shake *= Math.exp(-6.5 * dt);
    if (!this.drag.on && mode !== 4) {
      this.look.yaw *= Math.exp(-2.5 * dt);
      this.look.pitch *= Math.exp(-2.5 * dt);
    }

    if (mode === 1 || insideCab) {
      const eye = def.eye;
      const driverX = def.quad ? 0 : -0.36;
      const group = visual.group;
      const jumped = Math.abs(group.position.y - this.smooth.y) > 4;
      const yLambda = this.relaxCamera ? (state.air ? 1.8 : 6.5) : (state.air ? 2 : 9);
      this.smooth.y = jumped ? group.position.y : this.smooth.y + (group.position.y - this.smooth.y) * (1 - Math.exp(-dt * yLambda));
      this.smooth.pitch += (group.rotation.x * (this.relaxCamera ? 0.28 : 0.4) - this.smooth.pitch) * (1 - Math.exp(-3 * dt));
      this.anchor.position.set(group.position.x, this.smooth.y, group.position.z);
      this.anchor.rotation.set(this.smooth.pitch, state.h, 0);
      this.anchor.updateMatrixWorld();

      const local =
        mode === 3 ? [driverX * 0.4, eye[0] - 0.08, eye[1] + 0.3]
        : mode === 2 ? [driverX, eye[0], eye[1]]
        : [0, eye[0] - 0.05, eye[1] + def.length * 0.38];
      camera.position.copy(this.anchor.localToWorld(new Vector3(local[0], local[1], local[2])));
      const lookQ = new Quaternion().setFromEuler(
        new Euler(this.look.pitch, this.look.yaw + (insideCab ? state.ss * 0.26 * Math.min(1, Math.abs(state.v) / 12) : 0), 0, 'YXZ'),
      );
      camera.lookAt(
        camera.position.clone().addScaledVector(new Vector3(0, 0, 1).applyQuaternion(this.anchor.quaternion.clone().multiply(lookQ)), 20),
      );
    } else if (mode === 4) {
      // Scenic cruise camera: wider, elevated framing with optional slow drift when parked at an overlook
      if (!this.drag.on && Math.abs(state.v) < 0.35) {
        this.scenicOrbit += dt * 0.14;
      } else if (!this.drag.on) {
        this.scenicOrbit *= Math.exp(-1.8 * dt);
      }
      const angle = state.h + this.scenicOrbit;
      const dist = def.length + 10.5;
      const lift = 4.8 + def.length * 0.24 + Math.max(0, this.look.pitch) * 6;
      const desired = new Vector3(
        state.x - Math.sin(angle) * dist,
        state.y + lift,
        state.z - Math.cos(angle) * dist,
      );
      desired.y = Math.max(desired.y, heightAt(desired.x, desired.z) + 2.2);
      this.chasePos.lerp(desired, 1 - Math.exp(-3.6 * dt));
      camera.position.copy(this.chasePos);

      const desiredLook = new Vector3(
        state.x + Math.sin(angle) * 4.5,
        state.y + 1.8,
        state.z + Math.cos(angle) * 4.5,
      );
      this.chaseLook.lerp(desiredLook, 1 - Math.exp(-4.5 * dt));
      camera.lookAt(this.chaseLook);
    } else {
      // Damped chase camera with decoupled look-ahead target for smooth, cushioned motion
      const back = def.length + 6.4;
      const desired = new Vector3(
        state.x - heading[0] * back,
        state.y + 3.1 + def.length * 0.18,
        state.z - heading[1] * back,
      );
      desired.y = Math.max(desired.y, heightAt(desired.x, desired.z) + 1.6);
      if (this.chasePos.distanceToSquared(desired) > 400) this.chasePos.copy(desired);
      else this.chasePos.lerp(desired, 1 - Math.exp(-4.6 * dt));
      camera.position.copy(this.chasePos);

      const lookAhead = 5.5 + speedFrac * 3.0;
      const desiredLook = new Vector3(
        state.x + heading[0] * lookAhead,
        state.y + 1.45,
        state.z + heading[1] * lookAhead,
      );
      if (this.chaseLook.distanceToSquared(desiredLook) > 400) this.chaseLook.copy(desiredLook);
      else this.chaseLook.lerp(desiredLook, 1 - Math.exp(-6.2 * dt));
      camera.lookAt(this.chaseLook);
    }

    const surfaceShake = this.relaxCamera ? surface.shake * 0.45 : surface.shake;
    const jitter = insideCab ? this.shake * 0.35 : (mode === 4 ? this.shake * 0.25 : this.shake + (state.air ? 0 : speedFrac * surfaceShake));
    camera.position.x += (Math.random() - 0.5) * jitter;
    camera.position.y += (Math.random() - 0.5) * jitter;
    this.anchor.visible = insideCab;

    // hide the exterior body when sitting inside it
    const inside = insideCab && !def.quad;
    if (visual.extOn !== !inside) {
      visual.extOn = !inside;
      visual.group.traverse((o) => { if (o.isMesh && !o.userData.hidden) o.visible = !inside; });
    }
    if (insideCab && visual.cockpit) {
      visual.cockpit.userData.update(state, throttle, dt);
      if (visual.cockpit.userData.wheelRoot) visual.cockpit.userData.wheelRoot.visible = mode === 2;
    }

    const wantFov = insideCab ? 70 : mode === 1 ? 62 : mode === 4 ? 58 : (this.relaxCamera ? 60 + speedFrac * 6 : 60 + speedFrac * 12);
    const fov = Math.min(insideCab ? 100 : 85, Math.max(wantFov, 114.6 * Math.atan(0.916 / camera.aspect)));
    if (Math.abs(camera.fov - fov) > 0.1) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** Render the frame (and, every other frame in cockpit view, the rear mirror first). */
  render(state) {
    const { renderer, scene, camera } = this.stage;
    if (!this.onFoot && (this.mode === 2 || this.mode === 3) && this.mirrorTarget && (this.mirrorToggle ^= 1)) {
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
    renderer.render(scene, camera);
  }
}
