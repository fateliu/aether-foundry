/**
 * 叠加层：Alt 信息透视、蓝图虚影、供电覆盖热区、拖拽铺带预览、选中框。
 * 全部在世界坐标下绘制（1 单位 = 1 格）。
 */

import { drawItemIcon } from './sprites';
import { POLE_RADIUS, buildingSize, bagGet, type Entity, type Sim } from '../sim/types';
import { RECIPE_DEFS } from '../sim/recipes';
import { type Rect } from './camera';
import { type Blueprint } from '../sim/blueprint';
import { BUILDING_DEFS } from '../sim/recipes';

function visible(e: Entity, r: Rect): boolean {
  const s = buildingSize(e.kind);
  return e.x + s >= r.x0 && e.x <= r.x1 && e.y + s >= r.y0 && e.y <= r.y1;
}

/** Alt 透视：机器配方图标 / 分流器过滤 / 箱子主存物 / 采矿机出料箭头 / 研究站矩阵 */
export function drawAltOverlay(ctx: CanvasRenderingContext2D, sim: Sim, r: Rect): void {
  ctx.save();
  for (const e of sim.entities.values()) {
    if (!visible(e, r)) continue;
    const cx = e.x + buildingSize(e.kind) / 2;
    switch (e.kind) {
      case 'miner': {
        const cy = e.y + 1;
        ctx.strokeStyle = 'rgba(120,225,255,0.75)';
        ctx.lineWidth = 0.06;
        const a = Math.PI / 2 + (e.dir * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 0.55, cy + Math.sin(a) * 0.55);
        ctx.lineTo(cx + Math.cos(a) * 1.05, cy + Math.sin(a) * 1.05);
        ctx.stroke();
        break;
      }
      case 'assembler':
      case 'furnace': {
        const rec = e.recipe ? RECIPE_DEFS[e.recipe] : null;
        if (rec) {
          const slot = buildingSize(e.kind);
          drawItemIcon(ctx, rec.outputs[0].item, e.x + slot / 2, e.y + slot / 2, slot * 0.42);
        }
        break;
      }
      case 'lab': {
        const red = bagGet(e.input, 'red-matrix');
        const blue = bagGet(e.input, 'blue-matrix');
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(e.x + 0.25, e.y + 1.55, 1.5, 0.22);
        ctx.fillStyle = '#e0364f';
        ctx.fillRect(e.x + 0.25, e.y + 1.55, (red / 12) * 1.5, 0.1);
        ctx.fillStyle = '#2f7fe0';
        ctx.fillRect(e.x + 0.25, e.y + 1.67, (blue / 12) * 1.5, 0.1);
        break;
      }
      case 'splitter': {
        if (e.filter) drawItemIcon(ctx, e.filter, e.x + 0.5, e.y + 0.5, 0.4);
        break;
      }
      case 'chest': {
        let bestItem: string | null = null;
        let bestCount = 0;
        for (const [item, count] of e.contents) {
          if (count > bestCount) {
            bestCount = count;
            bestItem = item;
          }
        }
        if (bestItem) {
          // 只做颜色提示，避免每格都画图标
          ctx.fillStyle = 'rgba(120,235,255,0.7)';
          ctx.fillRect(e.x + 0.18, e.y + 0.18, 0.64, 0.08);
        }
        break;
      }
      case 'generator': {
        ctx.fillStyle = e.fuelEnergy > 0 ? 'rgba(255,170,60,0.9)' : 'rgba(255,80,90,0.9)';
        ctx.fillRect(e.x + 0.2, e.y + 1.7, 1.6 * Math.min(1, e.fuelEnergy / 24000), 0.1);
        break;
      }
      default:
        break;
    }
  }
  ctx.restore();
}

/** 供电覆盖热区 */
export function drawPowerCoverage(ctx: CanvasRenderingContext2D, sim: Sim, r: Rect): void {
  ctx.save();
  for (const net of sim.networks) {
    const bad = net.satisfaction < 0.99;
    ctx.fillStyle = bad ? 'rgba(255,90,80,0.055)' : 'rgba(110,220,255,0.045)';
    ctx.strokeStyle = bad ? 'rgba(255,120,100,0.28)' : 'rgba(120,220,255,0.22)';
    ctx.lineWidth = 0.04;
    for (const pid of net.poles) {
      const pole = sim.entities.get(pid);
      if (!pole || !visible(pole, r)) continue;
      ctx.fillRect(pole.x - POLE_RADIUS, pole.y - POLE_RADIUS, POLE_RADIUS * 2 + 1, POLE_RADIUS * 2 + 1);
      ctx.strokeRect(pole.x - POLE_RADIUS + 0.5, pole.y - POLE_RADIUS + 0.5, POLE_RADIUS * 2, POLE_RADIUS * 2);
    }
  }
  ctx.restore();
}

/** 蓝图虚影 */
export function drawBlueprintGhost(
  ctx: CanvasRenderingContext2D,
  bp: Blueprint,
  ox: number,
  oy: number,
  tick: number,
  blockers: Set<number>,
): void {
  ctx.save();
  const pulse = 0.55 + 0.2 * Math.sin(tick / 12);
  for (const it of bp.items) {
    const x = ox + it.dx;
    const y = oy + it.dy;
    const size = BUILDING_DEFS[it.build].size;
    const blocked = blockers.has((y + 1000) * 4096 + (x + 1000));
    ctx.globalAlpha = blocked ? 0.45 : pulse;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = blocked ? 'rgba(255,90,90,0.30)' : 'rgba(120,235,255,0.22)';
    ctx.strokeStyle = blocked ? 'rgba(255,110,110,0.9)' : 'rgba(150,245,255,0.9)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.rect(0.06, 0.06, size - 0.12, size - 0.12);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

/** 选中 / 悬停高亮 */
export function drawSelection(ctx: CanvasRenderingContext2D, e: Entity, color = 'rgba(150,245,255,0.95)'): void {
  const size = buildingSize(e.kind);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.07;
  const c = 0.28;
  ctx.beginPath();
  // 四角括号
  ctx.moveTo(e.x, e.y + c);
  ctx.lineTo(e.x, e.y);
  ctx.lineTo(e.x + c, e.y);
  ctx.moveTo(e.x + size - c, e.y);
  ctx.lineTo(e.x + size, e.y);
  ctx.lineTo(e.x + size, e.y + c);
  ctx.moveTo(e.x + size, e.y + size - c);
  ctx.lineTo(e.x + size, e.y + size);
  ctx.lineTo(e.x + size - c, e.y + size);
  ctx.moveTo(e.x + c, e.y + size);
  ctx.lineTo(e.x, e.y + size);
  ctx.lineTo(e.x, e.y + size - c);
  ctx.stroke();
  ctx.restore();
}

/** 单格半透明高亮（拖拽铺带 / 占地预览） */
export function drawTileGhost(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  dir: number,
  valid: boolean,
): void {
  ctx.save();
  ctx.fillStyle = valid ? 'rgba(120,235,255,0.20)' : 'rgba(255,90,90,0.24)';
  ctx.strokeStyle = valid ? 'rgba(150,245,255,0.85)' : 'rgba(255,110,110,0.9)';
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.rect(x + 0.05, y + 0.05, size - 0.1, size - 0.1);
  ctx.fill();
  ctx.stroke();
  const v = [[0, -1], [1, 0], [0, 1], [-1, 0]][dir] ?? [0, 1];
  ctx.beginPath();
  ctx.moveTo(x + size / 2 - v[0] * 0.25, y + size / 2 - v[1] * 0.25);
  ctx.lineTo(x + size / 2 + v[0] * 0.3, y + size / 2 + v[1] * 0.3);
  ctx.stroke();
  ctx.restore();
}
