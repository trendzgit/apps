import { Sprite, SpriteMaterial, CanvasTexture } from 'three';

const POOL = 40;

/** Pooled dust puffs emitted behind the rear tyres rather than from the vehicle centre. */
export class DustParticles {
  constructor(scene) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const texture = new CanvasTexture(c);

    this.pool = [];
    for (let i = 0; i < POOL; i++) {
      const s = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0 }));
      s.visible = false;
      s.userData = { life: 0, vy: 0, vx: 0, vz: 0, size: 0 };
      scene.add(s);
      this.pool.push(s);
    }
    this.next = 0;
    this.cooldown = 0;
  }

  /**
   * @param color hex number or null (no dust on this surface)
   * @param emitters optional rear-wheel positions in world coordinates
   */
  update(dt, x, z, y, color, speed, emitters = null) {
    this.cooldown -= dt;
    if (color != null && this.cooldown <= 0 && Math.abs(speed) > 3) {
      this.cooldown = 0.10;
      const sources = emitters?.length ? emitters : [{ x, z, y }];
      for (const source of sources) {
        const p = this.pool[this.next++ % POOL];
        const u = p.userData;
        const spread = 0.28 + Math.random() * 0.34;
        p.position.set(
          source.x + (Math.random() - 0.5) * 0.34,
          (source.y ?? y) + 0.22 + Math.random() * 0.18,
          source.z + (Math.random() - 0.5) * 0.34,
        );
        Object.assign(u, {
          life: 1,
          vy: 0.65 + Math.random() * 0.72,
          vx: (Math.random() - 0.5) * spread,
          vz: (Math.random() - 0.5) * spread,
          size: 0.65 + Math.random() * 0.42,
        });
        p.visible = true;
        p.material.color.set(color);
      }
    }
    for (const p of this.pool) {
      const u = p.userData;
      if (u.life <= 0) continue;
      u.life -= dt * 0.7;
      p.position.x += u.vx * dt;
      p.position.y += u.vy * dt;
      p.position.z += u.vz * dt;
      u.vy *= Math.max(0, 1 - dt * 0.9);
      u.size += dt * 1.9;
      p.scale.set(u.size, u.size, 1);
      p.material.opacity = Math.max(0, u.life) * 0.34;
      if (u.life <= 0) p.visible = false;
    }
  }

  clear() {
    for (const p of this.pool) { p.userData.life = 0; p.visible = false; }
  }
}
