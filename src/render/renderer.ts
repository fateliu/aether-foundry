/**
 * 分层 Canvas 2D 主渲染管线：
 *   地形缓存层（离屏）→ 网格 → 传送带表面 → 带上的物品 → 建筑 → 电缆 → 粒子
 *   → 叠加层（Alt / 蓝图虚影 / 供电热区）→ 昼夜色罩与辉光 → 小地图
 * 全流程按视口矩形剔除；高 DPI 适配由 resize() 处理。
 */

import { Camera, type Rect } from './camera';
import { Effects } from './effects';
import { drawBlueprintGhost, drawAltOverlay, drawPowerCoverage, drawSelection, drawTileGhost } from './overlay';
import {
  drawBeltSurface,
  drawBuilding,
  drawBuildGhost,
  drawGroundTile,
  drawItemIcon,
  drawOreTile,
  statusColor,
  type SpriteEnv,
} from './sprites';
import { type Blueprint } from '../sim/blueprint';
import { solarFactor } from '../sim/power';
import { isTransport } from '../sim/types';
import { BUILDING_DEFS, ITEM_DEFS } from '../sim/recipes';
import {
  DIR_VEC,
  POLE_LINK_RANGE,
  buildingSize,
  type BuildId,
  type Dir,
  type Entity,
  type Sim,
} from '../sim/types';

const TILE_CACHE = 24;

export interface BuildGhost {
  build: BuildId;
  x: number;
  y: number;
  dir: Dir;
  valid: boolean;
}

export interface RenderOptions {
  hover: { x: number; y: number } | null;
  selected: Entity | null;
  alt: boolean;
  showGrid: boolean;
  ghosts: BuildGhost[];
  blueprint: { bp: Blueprint; ox: number; oy: number; blockers: Set<number> } | null;
  dragPath: { x: number; y: number; dir: Dir }[];
  paused: boolean;
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly camera = new Camera();
  readonly effects = new Effects();
  sim: Sim;
  private terrain: HTMLCanvasElement | null = null;
  private dpr = 1;
  /** 上一次渲染统计 */
  stats = { drawn: 0, items: 0, frameMs: 0 };
  night = 0;
  glow = 0;

  constructor(canvas: HTMLCanvasElement, sim: Sim) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('无法获取 2D 上下文');
    this.ctx = ctx;
    this.sim = sim;
    this.resize();
    this.buildTerrain();
  }

  setSim(sim: Sim): void {
    this.sim = sim;
    this.effects.clear();
    this.buildTerrain();
    this.camera.jumpTo(sim.width / 2, sim.height / 2);
  }

  resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.dpr = dpr;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.camera.setViewport(w, h);
  }

  /** 生成地形离屏缓存（含矿脉晶簇） */
  buildTerrain(): void {
    const sim = this.sim;
    const c = document.createElement('canvas');
    c.width = sim.width * TILE_CACHE;
    c.height = sim.height * TILE_CACHE;
    const g = c.getContext('2d');
    if (!g) return;
    g.scale(TILE_CACHE, TILE_CACHE);
    for (let y = 0; y < sim.height; y += 1) {
      for (let x = 0; x < sim.width; x += 1) {
        const i = y * sim.width + x;
        g.save();
        g.translate(x, y);
        drawGroundTile(g, sim.ground[i], sim.shade[i], x, y);
        if (sim.oreType[i] !== 0) {
          const type = (['iron', 'iron', 'copper', 'coal', 'stone'] as const)[sim.oreType[i]] ?? 'iron';
          const maxAmount = 28000;
          drawOreTile(g, type, Math.min(1, sim.oreAmount[i] / maxAmount), (x * 31 + y * 17) % 997);
        }
        g.restore();
      }
    }
    this.terrain = c;
  }

  private visibleRect(): Rect {
    return this.camera.visibleRect(this.sim.width, this.sim.height);
  }

  render(dt: number, opts: RenderOptions): void {
    const t0 = performance.now();
    const ctx = this.ctx;
    const cam = this.camera;
    const sim = this.sim;
    const r = this.visibleRect();
    const dpr = this.dpr;

    this.effects.update(dt);
    const phase = sim.metrics.dayPhase || 0;
    const lit = solarFactor(phase);
    this.night = Math.min(1, Math.max(0, (0.55 - lit) / 0.55));
    this.glow = this.night;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, cam.width, cam.height);

    cam.applyTransform(ctx);
    ctx.scale(1, 1);

    // 地形
    if (this.terrain) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.terrain, 0, 0, sim.width, sim.height);
    }

    // 网格
    if (opts.showGrid && cam.zoom > 18) {
      ctx.strokeStyle = 'rgba(120,180,220,0.055)';
      ctx.lineWidth = 1 / cam.zoom;
      ctx.beginPath();
      for (let x = r.x0; x <= r.x1 + 1; x += 1) {
        ctx.moveTo(x, r.y0);
        ctx.lineTo(x, r.y1 + 1);
      }
      for (let y = r.y0; y <= r.y1 + 1; y += 1) {
        ctx.moveTo(r.x0, y);
        ctx.lineTo(r.x1 + 1, y);
      }
      ctx.stroke();
    }

    const env: SpriteEnv = { scale: cam.zoom, tick: sim.tick, night: this.night, alt: opts.alt };

    // 1) 传送带表面
    let drawn = 0;
    let items = 0;
    for (const e of sim.entities.values()) {
      if (e.kind !== 'belt' && e.kind !== 'splitter' && e.kind !== 'ug-belt') continue;
      if (e.x < r.x0 || e.x > r.x1 || e.y < r.y0 || e.y > r.y1) continue;
      ctx.save();
      ctx.translate(e.x, e.y);
      drawBeltSurface(ctx, e.dir, e.kind === 'belt' ? e.tier : 1, sim.tick);
      ctx.restore();
      drawn += 1;
    }

    // 2) 带上的物品
    const iconSize = cam.zoom < 18 ? 0.34 : 0.42;
    const simplifiedItems = cam.zoom < 16;
    for (const e of sim.entities.values()) {
      if (!isTransport(e)) continue;
      if (e.items.length === 0) continue;
      if (e.x < r.x0 || e.x > r.x1 || e.y < r.y0 || e.y > r.y1) continue;
      const v = DIR_VEC[e.dir];
      const cx = e.x + 0.5;
      const cy = e.y + 0.5;
      for (const it of e.items) {
        const px = cx + v[0] * (it.pos - 0.5);
        const py = cy + v[1] * (it.pos - 0.5);
        if (simplifiedItems) {
          ctx.fillStyle = ITEM_DEFS[it.item].color;
          ctx.fillRect(px - iconSize * 0.42, py - iconSize * 0.42, iconSize * 0.84, iconSize * 0.84);
        } else {
          drawItemIcon(ctx, it.item, px, py, iconSize, 0);
        }
        items += 1;
      }
    }

    // 3) 建筑（传送带已单独画过）
    for (const e of sim.entities.values()) {
      if (isTransport(e)) continue;
      const s = buildingSize(e.kind);
      if (e.x + s < r.x0 || e.x > r.x1 || e.y + s < r.y0 || e.y > r.y1) continue;
      ctx.save();
      ctx.translate(e.x, e.y);
      drawBuilding(ctx, e, env);
      ctx.restore();
      drawn += 1;
      // 欠压警告
      if ((e.kind === 'furnace' || e.kind === 'assembler' || e.kind === 'lab' || e.kind === 'miner') && e.sat < 0.85) {
        const blink = (Math.sin(sim.tick / 6) + 1) / 2;
        ctx.save();
        ctx.globalAlpha = 0.45 + blink * 0.55;
        ctx.fillStyle = '#ffd400';
        ctx.beginPath();
        ctx.moveTo(e.x + s / 2 + 0.08, e.y + 0.08);
        ctx.lineTo(e.x + s / 2 - 0.16, e.y + 0.34);
        ctx.lineTo(e.x + s / 2 - 0.01, e.y + 0.34);
        ctx.lineTo(e.x + s / 2 - 0.12, e.y + 0.58);
        ctx.lineTo(e.x + s / 2 + 0.18, e.y + 0.24);
        ctx.lineTo(e.x + s / 2 + 0.02, e.y + 0.24);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // 4) 电缆
    this.drawCables(ctx, r);

    // 5) 粒子
    this.effects.draw(ctx);

    // 6) 叠加层
    if (opts.alt) {
      drawPowerCoverage(ctx, sim, r);
      drawAltOverlay(ctx, sim, r);
    }
    for (const p of opts.dragPath) drawTileGhost(ctx, p.x, p.y, 1, p.dir, true);
    for (const g of opts.ghosts) {
      ctx.save();
      ctx.translate(g.x, g.y);
      drawBuildGhost(ctx, g.build, BUILDING_DEFS[g.build].size, g.dir, sim.tick, g.valid);
      ctx.restore();
    }
    if (opts.blueprint) {
      drawBlueprintGhost(ctx, opts.blueprint.bp, opts.blueprint.ox, opts.blueprint.oy, sim.tick, opts.blueprint.blockers);
    }
    if (opts.selected) drawSelection(ctx, opts.selected);

    // 7) 昼夜色罩 + 夜间辉光
    if (this.night > 0.01) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `rgba(${Math.round(120 - this.night * 60)},${Math.round(140 - this.night * 60)},${Math.round(
        190 - this.night * 40,
      )},${0.22 + this.night * 0.5})`;
      ctx.fillRect(0, 0, cam.width, cam.height);
      ctx.globalCompositeOperation = 'source-over';
      // 夜间暖光叠加（熔炉 / 研究站 / 电杆）
      cam.applyTransform(ctx);
      ctx.globalCompositeOperation = 'lighter';
      for (const e of sim.entities.values()) {
        if (e.x + 2 < r.x0 || e.x > r.x1 || e.y + 2 < r.y0 || e.y > r.y1) continue;
        let color: string | null = null;
        let radius = 1;
        if (e.kind === 'furnace' && e.heat > 0.15) {
          color = `rgba(255,150,60,${0.22 * e.heat * this.night})`;
          radius = 1.7;
        } else if (e.kind === 'lab' && e.sat > 0.2) {
          color = `rgba(90,210,255,${0.16 * this.night})`;
          radius = 2.1;
        } else if (e.kind === 'pole') {
          color = `rgba(120,200,255,${0.13 * this.night})`;
          radius = 1.2;
        } else if (e.kind === 'generator' && e.output > 1) {
          color = `rgba(255,120,50,${0.2 * this.night})`;
          radius = 1.8;
        }
        if (!color) continue;
        const gx = e.x + buildingSize(e.kind) / 2;
        const gy = e.y + buildingSize(e.kind) / 2;
        const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, radius);
        grad.addColorStop(0, color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(gx, gy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // 8) 暂停标识
    if (opts.paused) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = 'rgba(8,14,24,0.35)';
      ctx.fillRect(0, 0, cam.width, cam.height);
    }

    this.stats.drawn = drawn;
    this.stats.items = items;
    this.stats.frameMs = performance.now() - t0;
  }

  private drawCables(ctx: CanvasRenderingContext2D, r: Rect): void {
    if (this.cableRev !== this.sim.revision) this.rebuildCables();
    ctx.save();
    ctx.lineCap = 'round';
    for (const c of this.cables) {
      if (c.x2 < r.x0 - 1 || c.x1 > r.x1 + 1 || c.y2 < r.y0 - 1 || c.y1 > r.y1 + 1) continue;
      const mx = (c.x1 + c.x2) / 2;
      const my = (c.y1 + c.y2) / 2 + c.sag;
      ctx.beginPath();
      ctx.moveTo(c.x1, c.y1);
      ctx.quadraticCurveTo(mx, my, c.x2, c.y2);
      ctx.lineWidth = 0.028;
      ctx.strokeStyle = c.on ? 'rgba(128,178,214,0.34)' : 'rgba(110,120,135,0.22)';
      ctx.stroke();
      if (c.on) {
        ctx.lineWidth = 0.012;
        ctx.strokeStyle = 'rgba(190,235,255,0.22)';
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private rebuildCables(): void {
    const sim = this.sim;
    const poles: Entity[] = [];
    for (const e of sim.entities.values()) if (e.kind === 'pole') poles.push(e);
    const out: { x1: number; y1: number; x2: number; y2: number; sag: number; on: boolean }[] = [];
    for (let i = 0; i < poles.length; i += 1) {
      const a = poles[i];
      for (let j = i + 1; j < poles.length; j += 1) {
        const b = poles[j];
        const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        if (d > POLE_LINK_RANGE) continue;
        out.push({
          x1: a.x + 0.5,
          y1: a.y + 0.12,
          x2: b.x + 0.5,
          y2: b.y + 0.12,
          sag: 0.12 + d * 0.06,
          on: a.kind === 'pole' && a.net >= 0,
        });
      }
    }
    this.cables = out;
    this.cableRev = sim.revision;
  }

  private cables: { x1: number; y1: number; x2: number; y2: number; sag: number; on: boolean }[] = [];
  private cableRev = -1;

  /** 右下角小地图 */
  drawMinimap(target: HTMLCanvasElement): void {
    const sim = this.sim;
    const g = target.getContext('2d');
    if (!g) return;
    const size = Math.min(target.width, target.height);
    const scale = size / Math.max(sim.width, sim.height);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, target.width, target.height);
    g.fillStyle = 'rgba(8,14,24,0.9)';
    g.fillRect(0, 0, target.width, target.height);
    // 地形/矿脉
    const cellW = (sim.width * scale) / sim.width;
    for (let y = 0; y < sim.height; y += 1) {
      for (let x = 0; x < sim.width; x += 1) {
        const i = y * sim.width + x;
        const ore = sim.oreType[i];
        if (ore === 0) continue;
        g.fillStyle = ore === 1 ? '#6b7f92' : ore === 2 ? '#9b6a3c' : ore === 3 ? '#3a4250' : '#7a7668';
        g.fillRect(x * scale, y * scale, cellW * 1.1, cellW * 1.1);
      }
    }
    // 建筑
    for (const e of sim.entities.values()) {
      const s = buildingSize(e.kind);
      if (e.kind === 'belt' || e.kind === 'ug-belt') g.fillStyle = 'rgba(120,170,200,0.55)';
      else if (e.kind === 'pole') g.fillStyle = '#9fd4ff';
      else if (e.kind === 'assembler' || e.kind === 'furnace' || e.kind === 'lab') g.fillStyle = '#67e0b0';
      else if (e.kind === 'generator' || e.kind === 'solar' || e.kind === 'battery') g.fillStyle = '#ffcf6a';
      else g.fillStyle = 'rgba(160,200,230,0.8)';
      g.fillRect(e.x * scale, e.y * scale, Math.max(1, s * scale), Math.max(1, s * scale));
    }
    // 视口框
    const view = this.camera.visibleRect(sim.width, sim.height);
    g.strokeStyle = 'rgba(150,245,255,0.95)';
    g.lineWidth = 1.5;
    g.strokeRect(view.x0 * scale, view.y0 * scale, (view.x1 - view.x0) * scale, (view.y1 - view.y0) * scale);
  }

  dispose(): void {
    this.terrain = null;
  }
}

export { statusColor };
