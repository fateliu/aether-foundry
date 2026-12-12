/**
 * 粒子与光效系统：熔炉火星、烟囱青烟、电弧、科技光脉冲、建造涟漪。
 * 全部在世界坐标（1 单位 = 1 格）下绘制，由 renderer 施加相机变换。
 */

import { SEED_RANDOM } from './rand';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  kind: 'spark' | 'smoke' | 'dot';
  gravity: number;
}

interface Ring {
  x: number;
  y: number;
  life: number;
  max: number;
  color: string;
  radius: number;
  width: number;
}

export class Effects {
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private rnd = SEED_RANDOM(1337);

  clear(): void {
    this.particles.length = 0;
    this.rings.length = 0;
  }

  get count(): number {
    return this.particles.length + this.rings.length;
  }

  private push(p: Particle): void {
    if (this.particles.length > 420) return;
    this.particles.push(p);
  }

  spawnSpark(x: number, y: number, heat = 1): void {
    const n = 1 + Math.floor(this.rnd() * 2 * heat);
    for (let i = 0; i < n; i += 1) {
      this.push({
        x: x + (this.rnd() - 0.5) * 0.5,
        y: y + (this.rnd() - 0.5) * 0.3,
        vx: (this.rnd() - 0.5) * 0.9,
        vy: -0.9 - this.rnd() * 1.1,
        life: 0.5 + this.rnd() * 0.5,
        max: 1,
        size: 0.04 + this.rnd() * 0.05,
        color: this.rnd() > 0.5 ? '#ffb347' : '#ff7a2a',
        kind: 'spark',
        gravity: 3.2,
      });
    }
  }

  spawnSmoke(x: number, y: number): void {
    this.push({
      x,
      y,
      vx: (this.rnd() - 0.5) * 0.22,
      vy: -0.32 - this.rnd() * 0.18,
      life: 1.6 + this.rnd() * 1.1,
      max: 2.7,
      size: 0.16 + this.rnd() * 0.14,
      color: 'rgba(150,178,205,0.22)',
      kind: 'smoke',
      gravity: -0.05,
    });
  }

  spawnResearch(x: number, y: number, color: string): void {
    this.rings.push({ x, y, life: 1, max: 1, color, radius: 0.6, width: 0.09 });
    for (let i = 0; i < 8; i += 1) {
      const a = this.rnd() * Math.PI * 2;
      this.push({
        x,
        y,
        vx: Math.cos(a) * 0.9,
        vy: Math.sin(a) * 0.9,
        life: 0.7,
        max: 0.7,
        size: 0.05,
        color,
        kind: 'dot',
        gravity: 0,
      });
    }
  }

  spawnBuild(x: number, y: number): void {
    this.rings.push({ x, y, life: 1, max: 1, color: 'rgba(120,235,255,0.85)', radius: 0.2, width: 0.1 });
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2;
      this.push({
        x,
        y,
        vx: Math.cos(a) * 1.6,
        vy: Math.sin(a) * 1.6,
        life: 0.45,
        max: 0.45,
        size: 0.06,
        color: '#8ef0ff',
        kind: 'dot',
        gravity: 0,
      });
    }
  }

  spawnArc(x: number, y: number): void {
    for (let i = 0; i < 3; i += 1) {
      this.push({
        x,
        y,
        vx: (this.rnd() - 0.5) * 2.2,
        vy: (this.rnd() - 0.5) * 2.2,
        life: 0.18,
        max: 0.18,
        size: 0.045,
        color: '#ffe066',
        kind: 'spark',
        gravity: 0,
      });
    }
  }

  update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt * 0.35;
      if (p.kind === 'smoke') p.size += dt * 0.35;
    }
    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      r.radius += dt * 2.6;
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0 && this.rings.length === 0) return;
    ctx.save();
    for (const r of this.rings) {
      const t = r.life / r.max;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = t * 0.9;
      ctx.lineWidth = r.width * t + 0.015;
      ctx.stroke();
    }
    for (const p of this.particles) {
      const t = p.life / p.max;
      ctx.globalAlpha = Math.max(0, Math.min(1, t));
      ctx.fillStyle = p.color;
      if (p.kind === 'smoke') {
        ctx.globalAlpha = t * 0.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'spark') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = t * 0.4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}
