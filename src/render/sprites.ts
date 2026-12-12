/**
 * 星核产线 / Aether Foundry — 程序化建筑精灵层（Canvas 2D 纯路径生成，无位图/emoji）。
 * 坐标契约：ctx 已变换到「实体占地左上角 = (0,0)，1 单位 = 1 格」，故这里全部用格单位作画，
 * 只在 [0,size]×[0,size] 内绘制（阴影/辉光外溢 ≤0.15 格）。噪点一律由 hash(x,y,seed) 派生
 * （绝不用 Math.random），闪烁只跟 tick 走，保证帧间稳定不闪；线宽用 0.02~0.07 格。
 */

import type {
  AssemblerEntity, BatteryEntity, BeltEntity, BuildId, ChestEntity, Dir, Entity, FurnaceEntity,
  GeneratorEntity, InserterEntity, ItemId, LabEntity, MinerEntity, PoleEntity, ResourceId,
  SolarEntity, SplitterEntity, UgEntity,
} from '../sim/types';
import { BATTERY_KJ, BUILDING_SIZE, DIR_VEC, GENERATOR_KW, SOLAR_KW, bagGet } from '../sim/types';
import { BUILDING_DEFS, ITEM_DEFS, RECIPE_DEFS } from '../sim/recipes';

export interface SpriteEnv {
  /** 每格像素数（仅用于把线宽换算成稳定的视觉粗细，绘制坐标仍是格） */
  scale: number;
  /** 当前仿真 tick，用于旋转/闪烁动画 */
  tick: number;
  /** 夜晚暗度 0(白天)..1(深夜)，用于加强发光 */
  night: number;
  /** Alt 信息透视模式 */
  alt: boolean;
}

type Ctx = CanvasRenderingContext2D;
type Led = 'ok' | 'warn' | 'error'; const TAU = Math.PI * 2;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const dirAngle = (d: Dir): number => (d - 1) * (Math.PI / 2);

/** 工业调色板：m0 最深 → m4 最亮；cyan 电气蓝，amber 热源 */
const P = {
  m0: '#151c25', m1: '#1f2935', m2: '#2b3846', m3: '#3a4a5b', m4: '#54687a',
  hi: '#8ea6bb', line: '#0a1017', cyan: '#46d9ff', cyanDim: '#1f6f8a',
  amber: '#ffb13b', green: '#4ef0a0', red: '#ff5364',
} as const;

const LED: Record<Led, readonly [string, string]> = {
  ok: [P.green, 'rgba(78,240,160,0.22)'], warn: [P.amber, 'rgba(255,177,59,0.22)'],
  error: [P.red, 'rgba(255,83,100,0.22)'],
};

/** 32 位整数哈希 → 0..1（确定性伪随机） */
function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 圆角矩形路径（只建路径，不填充） */
function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath(); ctx.moveTo(x + rr, y); ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr); ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr); ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr); ctx.lineTo(x, y + rr); ctx.arcTo(x, y, x + rr, y, rr); ctx.closePath();
}

/** 双层软投影（低透明度 + 双层偏移，避免阴影边缘发硬） */
function softShadow(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.fillStyle = 'rgba(2,5,9,0.20)'; rrect(ctx, x + 0.02, y + 0.03, w + 0.1, h + 0.1, r); ctx.fill();
  ctx.fillStyle = 'rgba(2,5,9,0.38)'; rrect(ctx, x + 0.06, y + 0.09, w, h, r); ctx.fill();
}

/** 切角金属装甲板：暗描边 + 底色 + 顶部倒角高光 + 左侧微光 */
function plate(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, base: string, light: string): void {
  rrect(ctx, x, y, w, h, r); ctx.fillStyle = base; ctx.fill();
  ctx.lineWidth = 0.04; ctx.strokeStyle = P.line; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + r * 0.9, y + 0.05); ctx.lineTo(x + w - r * 0.9, y + 0.05);
  ctx.lineWidth = 0.035; ctx.strokeStyle = light; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 0.05, y + r * 0.9); ctx.lineTo(x + 0.05, y + h - r * 0.9);
  ctx.lineWidth = 0.025; ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.stroke();
}

/** 状态灯：光晕 + 灯珠 + 高光点 */
function ledStatus(ctx: Ctx, x: number, y: number, r: number, k: Led): void { const [col, halo] = LED[k];
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(x, y, r * 2.4, 0, TAU); ctx.fill();
  ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.beginPath();
  ctx.arc(x - r * 0.28, y - r * 0.28, r * 0.4, 0, TAU); ctx.fill();
}

/** 黄黑警示条纹（裁剪一次、条纹合批一次） */
function hazardBand(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.save(); rrect(ctx, x, y, w, h, Math.min(h / 2, 0.05)); ctx.clip();
  ctx.fillStyle = '#1b2129'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255,168,45,0.82)'; ctx.beginPath(); const step = 0.26; for (let i = -1; i * step < w + h; i++) {
    const sx = x + i * step; ctx.moveTo(sx, y + h); ctx.lineTo(sx + h * 0.55, y);
    ctx.lineTo(sx + h * 0.55 + step * 0.5, y); ctx.lineTo(sx + step * 0.5, y + h); ctx.closePath();
  }
  ctx.fill(); ctx.restore();
}

/** 朝向箭头（本地 +x 指向，调用方先定位/旋转） */
function arrowGlyph(ctx: Ctx, cx: number, cy: number, ang: number, len: number, color: string, lw: number): void {
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(-len * 0.5, -len * 0.34); ctx.lineTo(len * 0.34, 0);
  ctx.lineTo(-len * 0.5, len * 0.34); ctx.stroke(); ctx.restore();
}

/** Alt 模式四角信息框 */
function altFrame(ctx: Ctx, s: number, scale: number): void { const q = Math.min(0.18, s * 0.12), e = s - 0.02;
  ctx.lineWidth = Math.max(0.02, 1.5 / Math.max(scale, 1)); ctx.strokeStyle = 'rgba(70,217,255,0.6)'; ctx.beginPath();
  const corners: readonly (readonly [number, number, number, number])[] = [
    [0.02, 0.02, 1, 1], [e, 0.02, -1, 1], [0.02, e, 1, -1], [e, e, -1, -1],
  ]; for (const [ox, oy, sx, sy] of corners) { ctx.moveTo(ox + sx * q, oy); ctx.lineTo(ox, oy); ctx.lineTo(ox, oy + sy * q);
  }
  ctx.stroke();
}

/** 建筑状态灯颜色，供 overlay 复用 */
export function statusColor(kind: Led): string {
  return LED[kind][0];
}

/** 物品主色，供 HUD 与传送带复用 */
export function itemTint(item: ItemId): string {
  return ITEM_DEFS[item].color;
}

// ---------------------------------------------------------------------------
// 传送带
// ---------------------------------------------------------------------------

/** 传送带表面（动态滚轴/导向箭头），占 1×1 */
export function drawBeltSurface(ctx: Ctx, dir: Dir, tier: 1 | 2, tick: number): void { const fast = tier === 2;
  ctx.fillStyle = P.m0; ctx.fillRect(0, 0, 1, 1); ctx.save(); ctx.translate(0.5, 0.5); ctx.rotate(dirAngle(dir));
  ctx.fillStyle = fast ? '#33465a' : '#28323f'; ctx.fillRect(-0.54, -0.36, 1.08, 0.72);
  ctx.fillStyle = fast ? 'rgba(150,220,255,0.12)' : 'rgba(255,255,255,0.05)'; ctx.fillRect(-0.54, -0.36, 1.08, 0.14);
  ctx.fillStyle = '#131a22'; ctx.fillRect(-0.54, -0.5, 1.08, 0.12); ctx.fillRect(-0.54, 0.38, 1.08, 0.12);
  ctx.fillStyle = fast ? '#5f8299' : '#42505f'; ctx.fillRect(-0.54, -0.39, 1.08, 0.05); ctx.fillRect(-0.54, 0.34, 1.08, 0.05);
  // 移动滚子：槽距 0.25 让相邻带相位连续，整排看是一条不停流动的箭头链
  const phase = (tick * (fast ? 0.1 : 0.05)) % 0.25;
  ctx.strokeStyle = fast ? 'rgba(96,224,255,0.42)' : 'rgba(150,185,210,0.22)';
  ctx.lineWidth = 0.03; ctx.lineCap = 'round'; ctx.beginPath(); for (let i = 0; i <= 3; i++) {
    const cx = -0.48 + phase + i * 0.25; ctx.moveTo(cx - 0.06, -0.16); ctx.lineTo(cx + 0.06, 0); ctx.lineTo(cx - 0.06, 0.16);
    if (fast) { ctx.moveTo(cx - 0.04, -0.1); ctx.lineTo(cx + 0.04, 0); ctx.lineTo(cx - 0.04, 0.1); }
  }
  ctx.stroke(); ctx.restore();
  ctx.fillStyle = 'rgba(3,7,11,0.32)'; ctx.fillRect(0, 0, 1, 0.035); ctx.fillRect(0, 0, 0.035, 1);
}

// ---------------------------------------------------------------------------
// 建筑
// ---------------------------------------------------------------------------

/** 绘制一个已存在的建筑。/ ctx 必须已经被平移+缩放到位 */
export function drawBuilding(ctx: Ctx, e: Entity, env: SpriteEnv): void {
  ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  switch (e.kind) {
    case 'belt': drawBeltBody(ctx, e, env); break;
    case 'ug-belt': drawUgBelt(ctx, e, env); break;
    case 'splitter': drawSplitter(ctx, e, env); break;
    case 'inserter': drawInserter(ctx, e, env); break;
    case 'chest': drawChest(ctx, e); break;
    case 'miner': drawMiner(ctx, e, env); break;
    case 'furnace': drawFurnace(ctx, e, env); break;
    case 'assembler': drawAssembler(ctx, e, env); break;
    case 'lab': drawLab(ctx, e, env); break;
    case 'generator': drawGenerator(ctx, e, env); break;
    case 'solar': drawSolar(ctx, e, env); break;
    case 'battery': drawBattery(ctx, e, env); break;
    case 'pole': drawPole(ctx, e, env); break;
  }
  if (env.alt) altFrame(ctx, BUILDING_SIZE[e.kind], env.scale);
}

function drawBeltBody(ctx: Ctx, e: BeltEntity, env: SpriteEnv): void { drawBeltSurface(ctx, e.dir, e.tier, env.tick);
  if (e.items.length > 0) { ctx.fillStyle = 'rgba(6,10,15,0.10)'; ctx.fillRect(0.035, 0.035, 0.93, 0.93); }
}

function drawUgBelt(ctx: Ctx, e: UgEntity, env: SpriteEnv): void { const isIn = e.role === 'in';
  softShadow(ctx, 0.06, 0.06, 0.88, 0.88, 0.12); plate(ctx, 0.05, 0.05, 0.9, 0.9, 0.14, P.m1, P.m4);
  ctx.save(); ctx.translate(0.5, 0.5); ctx.rotate(dirAngle(e.dir));
  ctx.beginPath(); ctx.ellipse(0, 0, 0.27, 0.32, 0, 0, TAU); ctx.fillStyle = '#070c11'; ctx.fill();
  ctx.lineWidth = 0.05; ctx.strokeStyle = isIn ? '#2c4252' : '#3d5464'; ctx.stroke(); if (isIn) {
    // 向下汇聚的漏斗
    ctx.beginPath(); ctx.moveTo(-0.34, -0.26); ctx.lineTo(-0.34, 0.26);
    ctx.lineTo(0.08, 0.11); ctx.lineTo(0.08, -0.11); ctx.closePath();
    ctx.fillStyle = 'rgba(70,217,255,0.20)'; ctx.fill();
    ctx.lineWidth = 0.03; ctx.strokeStyle = 'rgba(70,217,255,0.6)'; ctx.stroke();
  } else { arrowGlyph(ctx, 0, 0, 0, 0.52, 'rgba(120,240,255,0.85)', 0.045);
    ctx.beginPath(); ctx.ellipse(0.26, 0, 0.14, 0.26, 0, 0, TAU);
    ctx.fillStyle = 'rgba(70,217,255,0.12)'; ctx.fill();
  }
  // 虚线方向标记（相位随 tick 流动）
  ctx.setLineDash([0.07, 0.06]); ctx.lineDashOffset = -((env.tick * 0.02) % 0.13);
  ctx.strokeStyle = 'rgba(186,220,244,0.45)'; ctx.lineWidth = 0.025;
  ctx.beginPath(); ctx.moveTo(-0.42, 0); ctx.lineTo(0.42, 0); ctx.stroke();
  ctx.setLineDash([]); ctx.lineDashOffset = 0; ctx.restore(); ledStatus(ctx, 0.18, 0.82, 0.045, isIn ? 'warn' : 'ok');
}

function drawSplitter(ctx: Ctx, e: SplitterEntity, env: SpriteEnv): void { softShadow(ctx, 0.06, 0.06, 0.88, 0.88, 0.1);
  plate(ctx, 0.05, 0.05, 0.9, 0.9, 0.1, P.m2, P.m4); ctx.save(); ctx.translate(0.5, 0.5); ctx.rotate(dirAngle(e.dir));
  // 三个输出口（前 / 左 / 右）
  const notches: readonly (readonly [Dir, number])[] = [
    [e.dir, 0], [((e.dir + 3) % 4) as Dir, -0.26], [((e.dir + 1) % 4) as Dir, 0.26],
  ];
  ctx.fillStyle = '#070d13'; for (const [, oy] of notches) { rrect(ctx, 0.33, oy - 0.085, 0.17, 0.17, 0.03); ctx.fill(); }
  // Y 形导向印刷
  ctx.strokeStyle = 'rgba(150,215,245,0.62)'; ctx.lineWidth = 0.05; ctx.lineCap = 'round'; ctx.beginPath();
  ctx.moveTo(-0.43, 0); ctx.lineTo(0.05, 0); ctx.moveTo(0.05, 0); ctx.lineTo(0.36, 0);
  ctx.moveTo(0.05, 0); ctx.lineTo(0.34, -0.26); ctx.moveTo(0.05, 0); ctx.lineTo(0.34, 0.26); ctx.stroke();
  // 最近一次实际走向：给对应口画青蓝嘴边
  if (e.lastOut !== null) { for (const [od, oy] of notches) { if (od !== e.lastOut) continue;
      ctx.strokeStyle = 'rgba(70,217,255,0.95)'; ctx.lineWidth = 0.035; ctx.beginPath();
      ctx.moveTo(0.36, oy - 0.085); ctx.lineTo(0.5, oy - 0.085);
      ctx.moveTo(0.36, oy + 0.085); ctx.lineTo(0.5, oy + 0.085); ctx.stroke(); }
  }
  ctx.restore(); if (e.filter !== null) { // 过滤芯片
    ctx.fillStyle = itemTint(e.filter); ctx.beginPath(); ctx.arc(0.2, 0.2, 0.075, 0, TAU); ctx.fill();
    ctx.lineWidth = 0.025; ctx.strokeStyle = 'rgba(8,12,18,0.8)'; ctx.stroke();
    ctx.strokeStyle = `rgba(70,217,255,${0.4 + 0.3 * Math.sin(env.tick * 0.12)})`;
    ctx.beginPath(); ctx.arc(0.2, 0.2, 0.115, 0, TAU); ctx.stroke();
  } else { ctx.fillStyle = '#101820'; ctx.fillRect(0.13, 0.13, 0.14, 0.14); }
  ledStatus(ctx, 0.82, 0.18, 0.04, 'ok');
}

function drawInserter(ctx: Ctx, e: InserterEntity, env: SpriteEnv): void { const cx = 0.5, cy = 0.5;
  softShadow(ctx, 0.14, 0.2, 0.72, 0.66, 0.3);
  // 底座：双层金属盘 + 三颗螺栓 + 上缘高光
  ctx.beginPath(); ctx.ellipse(cx, cy + 0.02, 0.37, 0.33, 0, 0, TAU);
  ctx.fillStyle = '#1d2530'; ctx.fill();
  ctx.lineWidth = 0.055; ctx.strokeStyle = e.tier === 2 ? '#3f6d84' : P.m4; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(cx, cy - 0.01, 0.28, 0.24, 0, 0, TAU); ctx.fillStyle = P.m2; ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx, cy - 0.05, 0.2, 0.12, 0, Math.PI, TAU);
  ctx.fillStyle = 'rgba(255,255,255,0.09)'; ctx.fill(); ctx.beginPath(); for (let i = 0; i < 3; i++) {
    const a = (i * TAU) / 3 + 0.4; ctx.moveTo(cx + Math.cos(a) * 0.33 + 0.035, cy + Math.sin(a) * 0.29);
    ctx.arc(cx + Math.cos(a) * 0.33, cy + Math.sin(a) * 0.29, 0.035, 0, TAU);
  }
  ctx.fillStyle = '#5c7085'; ctx.fill();
  // 摆臂：上臂 → 前臂 → 双指爪；swing 前摆、return 回摆、idle 归位
  const back = dirAngle(e.dir) + Math.PI; let mix = 0.06; if (e.state === 'swing') mix = clamp01(e.prog);
  else if (e.state === 'return') mix = 1 - clamp01(e.prog); const ang = back + Math.PI * mix;
  const ex = cx + Math.cos(ang) * 0.24, ey = cy + Math.sin(ang) * 0.24; const fAng = ang + 0.3;
  const tx = ex + Math.cos(fAng) * 0.17, ty = ey + Math.sin(fAng) * 0.17;
  ctx.lineCap = 'round';
  const segs: readonly (readonly [number, number, number, number, number, number, string, string])[] = [
    [cx, cy, ex, ey, 0.13, 0.055, '#33424f', '#8ea6bb'],
    [ex, ey, tx, ty, 0.075, 0.03, '#3d4d5d', '#b2c8da'],
  ]; for (const [x1, y1, x2, y2, w0, w1, c0, c1] of segs) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.lineWidth = w0; ctx.strokeStyle = c0; ctx.stroke(); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.lineWidth = w1; ctx.strokeStyle = c1; ctx.stroke();
  }
  for (const off of [-0.52, 0.52]) { ctx.beginPath(); ctx.moveTo(tx, ty);
    ctx.lineTo(tx + Math.cos(fAng + off) * 0.12, ty + Math.sin(fAng + off) * 0.12);
    ctx.lineWidth = 0.05; ctx.strokeStyle = '#d2e2ef'; ctx.stroke();
  }
  if (e.held !== null) { drawItemIcon(ctx, e.held, tx + Math.cos(fAng) * 0.045, ty + Math.sin(fAng) * 0.045, 0.19, fAng);
  }
  ctx.beginPath(); ctx.arc(cx, cy, 0.1, 0, TAU); ctx.fillStyle = '#6b8196'; ctx.fill();
  ctx.beginPath(); ctx.arc(ex, ey, 0.055, 0, TAU); ctx.fillStyle = '#93a9bc'; ctx.fill();
  const busy = e.state !== 'idle' && e.held !== null; const blink = Math.sin(env.tick * 0.2) > -0.4;
  ledStatus(ctx, 0.5, 0.87, 0.04, busy ? 'ok' : blink ? 'warn' : 'ok');
}

function drawChest(ctx: Ctx, e: ChestEntity): void { softShadow(ctx, 0.12, 0.14, 0.76, 0.74, 0.09);
  plate(ctx, 0.11, 0.11, 0.78, 0.78, 0.09, '#2b3846', P.m4);
  // 盖缝（暗槽 + 上缘高光）+ 面板线
  ctx.beginPath(); ctx.moveTo(0.15, 0.4); ctx.lineTo(0.85, 0.4);
  ctx.lineWidth = 0.05; ctx.strokeStyle = 'rgba(6,10,15,0.85)'; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0.15, 0.355); ctx.lineTo(0.85, 0.355);
  ctx.lineWidth = 0.025; ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.stroke();
  ctx.strokeStyle = 'rgba(8,12,18,0.45)'; ctx.lineWidth = 0.025; ctx.beginPath();
  ctx.moveTo(0.15, 0.6); ctx.lineTo(0.85, 0.6); ctx.moveTo(0.32, 0.6); ctx.lineTo(0.32, 0.85); ctx.stroke();
  // 四角铆钉（合批）+ 锁扣
  ctx.beginPath(); for (const [bx, by] of [[0.19, 0.19], [0.81, 0.19], [0.19, 0.81], [0.81, 0.81]] as const) {
    ctx.moveTo(bx + 0.042, by); ctx.arc(bx, by, 0.042, 0, TAU);
  }
  ctx.fillStyle = '#5c6d7f'; ctx.fill();
  ctx.fillStyle = '#1a222c'; ctx.fillRect(0.43, 0.36, 0.14, 0.18);
  ctx.fillStyle = P.m4; ctx.fillRect(0.46, 0.4, 0.08, 0.06);
  ledStatus(ctx, 0.77, 0.73, 0.045, e.contents.size > 0 ? 'ok' : 'warn');
}

function drawMiner(ctx: Ctx, e: MinerEntity, env: SpriteEnv): void { softShadow(ctx, 0.12, 0.14, 1.76, 1.76, 0.16);
  plate(ctx, 0.08, 0.08, 1.84, 1.84, 0.16, '#26313d', P.m4);
  // 装甲分块线 + 警示条纹
  ctx.strokeStyle = 'rgba(8,12,18,0.55)'; ctx.lineWidth = 0.03; ctx.beginPath();
  ctx.moveTo(0.14, 0.62); ctx.lineTo(0.5, 0.62); ctx.moveTo(1.5, 0.62); ctx.lineTo(1.86, 0.62);
  ctx.moveTo(0.14, 1.42); ctx.lineTo(1.86, 1.42); ctx.stroke(); hazardBand(ctx, 0.16, 1.6, 1.68, 0.2);
  // 侧向通风口（合批）
  ctx.beginPath(); for (let i = 0; i < 3; i++) {
    ctx.rect(0.18, 0.74 + i * 0.16, 0.3, 0.07); ctx.rect(1.52, 0.74 + i * 0.16, 0.3, 0.07);
  }
  ctx.fillStyle = 'rgba(8,12,18,0.75)'; ctx.fill();
  // 钻塔：外壳 + 护圈 + 内衬
  ctx.beginPath(); ctx.arc(1, 1, 0.66, 0, TAU); ctx.fillStyle = '#1a2430'; ctx.fill();
  ctx.lineWidth = 0.06; ctx.strokeStyle = '#48596b'; ctx.stroke();
  ctx.beginPath(); ctx.arc(1, 1, 0.56, 0, TAU); ctx.lineWidth = 0.05; ctx.strokeStyle = '#4e6274'; ctx.stroke();
  ctx.beginPath(); ctx.arc(1, 1, 0.51, 0, TAU); ctx.fillStyle = '#101823'; ctx.fill();
  // 3 片切削刃（填充/描边各合批一次）
  const spin = env.tick * 0.07; for (const pass of [0, 1]) { ctx.beginPath(); for (let i = 0; i < 3; i++) {
      const a = spin + (i * TAU) / 3, ca = Math.cos(a), sa = Math.sin(a), nx = -sa, ny = ca;
      const px = 1 + ca * 0.45, py = 1 + sa * 0.45; ctx.moveTo(1 + ca * 0.1 + nx * 0.1, 1 + sa * 0.1 + ny * 0.1);
      ctx.lineTo(px + nx * 0.12, py + ny * 0.12); ctx.lineTo(px - nx * 0.05, py - ny * 0.05);
      ctx.lineTo(1 + ca * 0.1 - nx * 0.1, 1 + sa * 0.1 - ny * 0.1); ctx.closePath(); }
    if (pass === 0) { ctx.fillStyle = '#63798d'; ctx.fill(); }
    else { ctx.lineWidth = 0.028; ctx.strokeStyle = '#9fb6c9'; ctx.stroke(); }
  }
  // 反向小钻尖（合批）+ 中心钻锥
  ctx.beginPath(); for (let i = 0; i < 3; i++) { const a = -spin * 1.7 + (i * TAU) / 3 + 0.5;
    const bx = 1 + Math.cos(a) * 0.35, by = 1 + Math.sin(a) * 0.35;
    ctx.moveTo(bx + 0.045, by); ctx.arc(bx, by, 0.045, 0, TAU);
  }
  ctx.fillStyle = 'rgba(190,220,240,0.65)'; ctx.fill(); ctx.beginPath(); for (let i = 0; i < 6; i++) {
    const a = spin * 1.4 + (i * TAU) / 6, r = i % 2 === 0 ? 0.19 : 0.085;
    if (i === 0) ctx.moveTo(1 + Math.cos(a) * r, 1 + Math.sin(a) * r);
    else ctx.lineTo(1 + Math.cos(a) * r, 1 + Math.sin(a) * r);
  }
  ctx.closePath(); ctx.fillStyle = '#d3e3f0'; ctx.fill();
  ctx.lineWidth = 0.025; ctx.strokeStyle = '#38485a'; ctx.stroke();
  // 出料箭头（朝 dir）+ 状态灯
  const v = DIR_VEC[e.dir]; arrowGlyph(ctx, 1 + v[0] * 0.74, 1 + v[1] * 0.74, dirAngle(e.dir), 0.34, P.amber, 0.055);
  ledStatus(ctx, 1.72, 0.24, 0.05, e.sat > 0.98 ? 'ok' : 'warn');
}

function drawFurnace(ctx: Ctx, e: FurnaceEntity, env: SpriteEnv): void {
  const heat = clamp01(e.heat), nb = 0.55 + env.night * 0.55; softShadow(ctx, 0.1, 0.12, 1.8, 1.8, 0.14);
  plate(ctx, 0.1, 0.1, 1.8, 1.8, 0.14, '#2a3442', P.m4); ctx.beginPath(); for (let i = 0; i < 4; i++) { // 两侧散热格栅（合批）
    ctx.rect(0.2, 0.42 + i * 0.14, 0.26, 0.06); ctx.rect(1.54, 0.42 + i * 0.14, 0.26, 0.06);
  }
  ctx.fillStyle = 'rgba(8,12,18,0.7)'; ctx.fill(); if (heat > 0.02) { // 炉膛外泄辉光（≤0.15 格）
    ctx.beginPath(); ctx.ellipse(1, 1, 0.76, 0.76, 0, 0, TAU);
    ctx.fillStyle = `rgba(255,138,36,${(0.04 + 0.14 * heat) * nb})`; ctx.fill();
  }
  // 套筒 + 内衬：炉心半径严格 < 内径，金属环始终可读
  ctx.beginPath(); ctx.arc(1, 1, 0.74, 0, TAU); ctx.fillStyle = '#141c25'; ctx.fill();
  ctx.lineWidth = 0.07; ctx.strokeStyle = '#4b5f72'; ctx.stroke();
  ctx.beginPath(); ctx.arc(1, 1, 0.6, 0, TAU); ctx.fillStyle = P.m2; ctx.fill();
  ctx.lineWidth = 0.03; ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(1, 1, 0.52, 0, TAU); ctx.fillStyle = '#0c1118'; ctx.fill();
  // 热床分层（全部留在炉膛内）
  const bedR = 0.12 + 0.28 * heat; ctx.beginPath(); ctx.arc(1, 1, 0.47, 0, TAU);
  ctx.fillStyle = `rgba(255,110,26,${(0.14 + 0.34 * heat) * nb})`; ctx.fill();
  ctx.beginPath(); ctx.arc(1, 1, bedR + 0.11, 0, TAU);
  ctx.fillStyle = `rgba(255,164,52,${(0.26 + 0.4 * heat) * nb})`; ctx.fill();
  ctx.beginPath(); ctx.arc(1, 1, bedR * 0.55, 0, TAU);
  ctx.fillStyle = `rgba(255,232,168,${(0.32 + 0.42 * heat) * nb})`; ctx.fill();
  // 4 道电极电弧 + 线圈双环
  ctx.strokeStyle = `rgba(255,188,96,${0.22 + 0.48 * heat})`; ctx.lineWidth = 0.035; ctx.lineCap = 'round'; ctx.beginPath();
  for (let i = 0; i < 4; i++) { const a = Math.PI * 0.25 + (i * TAU) / 4;
    ctx.moveTo(1 + Math.cos(a) * 0.5, 1 + Math.sin(a) * 0.5); ctx.lineTo(1 + Math.cos(a) * 0.22, 1 + Math.sin(a) * 0.22);
  }
  ctx.stroke();
  ctx.strokeStyle = `rgba(255,206,130,${0.16 + 0.3 * heat})`; ctx.lineWidth = 0.03; ctx.beginPath();
  ctx.arc(1, 1, 0.42, 0, TAU); ctx.moveTo(1.36, 1); ctx.arc(1, 1, 0.36, 0, TAU); ctx.stroke();
  hazardBand(ctx, 0.22, 1.58, 1.56, 0.18); if (heat > 0.6) { // 热火星
    ctx.strokeStyle = 'rgba(255,214,140,0.85)'; ctx.lineWidth = 0.032; for (let i = 0; i < 4; i++) {
      const ph = (env.tick * 0.012 + i * 0.27) % 1, a = hash(i, 11, 5) * TAU, r0 = 0.5 + ph * 0.34;
      const sx = 1 + Math.cos(a) * r0 * 0.9, sy = 1 + Math.sin(a) * r0 * 0.9 - ph * 0.1;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(a) * 0.1, sy + Math.sin(a) * 0.1 - 0.06); ctx.stroke();
    }
  }
  ledStatus(ctx, 0.24, 0.24, 0.048, e.active ? 'ok' : heat > 0.3 ? 'warn' : 'error');
}

function drawAssembler(ctx: Ctx, e: AssemblerEntity, env: SpriteEnv): void { const nb = 0.6 + env.night * 0.45;
  softShadow(ctx, 0.1, 0.12, 2.8, 2.78, 0.2); plate(ctx, 0.08, 0.08, 2.84, 2.84, 0.2, '#232d39', P.m4);
  plate(ctx, 0.34, 0.34, 2.32, 2.32, 0.14, '#1a232c', '#3c4d5d');
  // 四角螺栓（暗环 + 亮帽，各自合批）
  for (const [rad, col] of [[0.075, '#0c1219'], [0.055, '#556a7c']] as const) { ctx.beginPath();
    for (const [bx, by] of [[0.21, 0.21], [2.79, 0.21], [0.21, 2.79], [2.79, 2.79]] as const) {
      ctx.moveTo(bx + rad, by); ctx.arc(bx, by, rad, 0, TAU); }
    ctx.fillStyle = col; ctx.fill();
  }
  // 作业台 + 地脚
  ctx.fillStyle = 'rgba(10,16,22,0.55)'; rrect(ctx, 0.62, 0.62, 1.76, 1.76, 0.1); ctx.fill(); ctx.beginPath();
  for (const [gx, gy, sx, sy] of [[0.62, 0.62, 1, 1], [2.38, 0.62, -1, 1], [0.62, 2.38, 1, -1], [2.38, 2.38, -1, -1]] as const) {
    ctx.moveTo(gx + sx * 0.24, gy); ctx.lineTo(gx, gy); ctx.lineTo(gx, gy + sy * 0.24);
  }
  ctx.lineWidth = 0.05; ctx.strokeStyle = 'rgba(90,120,145,0.5)'; ctx.stroke();
  // 3 条旋转装配臂（暗底 + 亮芯）+ 夹头
  const spin = env.tick * 0.022;
  ctx.lineCap = 'round'; for (const pass of [0, 1]) { ctx.beginPath(); for (let i = 0; i < 3; i++) {
      const a = spin + (i * TAU) / 3; ctx.moveTo(1.5, 1.5); ctx.lineTo(1.5 + Math.cos(a) * 0.72, 1.5 + Math.sin(a) * 0.72);
    }
    ctx.lineWidth = pass === 0 ? 0.075 : 0.028;
    ctx.strokeStyle = pass === 0 ? '#43596b' : e.active ? 'rgba(120,230,255,0.7)' : '#7e94a6'; ctx.stroke();
  }
  ctx.beginPath(); for (let i = 0; i < 3; i++) { const a = spin + (i * TAU) / 3;
    const px = 1.5 + Math.cos(a) * 0.77, py = 1.5 + Math.sin(a) * 0.77;
    ctx.moveTo(px + 0.07, py); ctx.arc(px, py, 0.07, 0, TAU);
  }
  ctx.fillStyle = '#93a9bb'; ctx.fill();
  // 配方图标 + 进度环
  const rec = e.recipe !== null ? RECIPE_DEFS[e.recipe] : null; if (rec !== null && rec.outputs.length > 0) {
    ctx.fillStyle = 'rgba(70,217,255,0.10)'; ctx.beginPath(); ctx.arc(1.5, 1.5, 0.4, 0, TAU); ctx.fill();
    ctx.lineWidth = 0.03; ctx.strokeStyle = `rgba(70,217,255,${0.3 + 0.3 * nb})`; ctx.stroke();
    drawItemIcon(ctx, rec.outputs[0].item, 1.5, 1.52, 0.56, 0); const frac = clamp01(e.progress / rec.time);
    ctx.beginPath(); ctx.arc(2.44, 0.56, 0.24, 0, TAU);
    ctx.lineWidth = 0.1; ctx.strokeStyle = 'rgba(8,13,19,0.8)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(2.44, 0.56, 0.24, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
    ctx.lineWidth = 0.075; ctx.strokeStyle = e.active ? P.cyan : P.cyanDim; ctx.stroke();
  }
  hazardBand(ctx, 0.5, 2.5, 2.0, 0.18); ledStatus(ctx, 0.52, 0.52, 0.05, e.active ? 'ok' : rec === null ? 'error' : 'warn');
}

function drawLab(ctx: Ctx, e: LabEntity, env: SpriteEnv): void { const nb = 0.55 + env.night * 0.6;
  softShadow(ctx, 0.12, 1.0, 1.76, 0.9, 0.1);
  // 玻璃穹顶 + 内高光
  ctx.beginPath(); ctx.arc(1, 1.04, 0.66, Math.PI, TAU); ctx.closePath();
  ctx.fillStyle = `rgba(52,112,148,${0.5 + 0.16 * nb})`; ctx.fill();
  ctx.lineWidth = 0.055; ctx.strokeStyle = `rgba(150,228,255,${0.4 + 0.35 * nb})`; ctx.stroke();
  ctx.beginPath(); ctx.arc(1, 1.04, 0.52, Math.PI * 1.12, Math.PI * 1.6);
  ctx.lineWidth = 0.055; ctx.strokeStyle = 'rgba(225,250,255,0.4)'; ctx.stroke();
  plate(ctx, 0.12, 1.04, 1.76, 0.82, 0.1, P.m2, P.m4);
  // 双液罐（红/蓝矩阵，上限 12）
  const tanks: readonly (readonly [number, number, string, string])[] = [
    [0.34, clamp01(bagGet(e.input, 'red-matrix') / 12), '#e0364f', '#ff9aa8'],
    [1.34, clamp01(bagGet(e.input, 'blue-matrix') / 12), '#2f7fe0', '#8fc4ff'],
  ]; for (const [tx, lvl, col, hi] of tanks) {
    ctx.fillStyle = '#111a23'; rrect(ctx, tx - 0.02, 1.14, 0.36, 0.62, 0.07); ctx.fill();
    ctx.lineWidth = 0.025; ctx.strokeStyle = '#3d4f60'; ctx.stroke();
    ctx.save(); rrect(ctx, tx + 0.03, 1.19, 0.26, 0.5, 0.05); ctx.clip();
    ctx.fillStyle = col; ctx.fillRect(tx + 0.03, 1.69 - lvl * 0.5, 0.26, lvl * 0.5 + 0.02);
    ctx.fillStyle = hi; ctx.fillRect(tx + 0.03, 1.69 - lvl * 0.5, 0.26, 0.045);
    ctx.fillStyle = 'rgba(255,255,255,0.13)'; ctx.fillRect(tx + 0.07, 1.2, 0.045, 0.45); ctx.restore();
  }
  // 霓虹环（脉冲）+ 天线
  const pulse = 0.5 + 0.5 * Math.sin(e.pulse * 0.16);
  ctx.lineWidth = 0.055; ctx.strokeStyle = `rgba(70,217,255,${0.18 + 0.6 * pulse * nb})`;
  ctx.beginPath(); ctx.ellipse(1, 1.05, 0.72 + 0.03 * pulse, 0.26, 0, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(1, 0.4); ctx.lineTo(1, 0.14);
  ctx.lineWidth = 0.04; ctx.strokeStyle = '#7089a0'; ctx.stroke(); ctx.beginPath(); ctx.arc(1, 0.13, 0.055, 0, TAU);
  ctx.fillStyle = `rgba(120,240,255,${0.4 + 0.5 * nb})`; ctx.fill();
  ledStatus(ctx, 1.62, 1.78, 0.05, e.sat > 0.98 ? 'ok' : 'warn');
}

function drawGenerator(ctx: Ctx, e: GeneratorEntity, env: SpriteEnv): void {
  const outK = clamp01(e.output / GENERATOR_KW), burning = e.fuelEnergy > 0; softShadow(ctx, 0.1, 0.14, 1.8, 1.74, 0.12);
  plate(ctx, 0.1, 0.16, 1.8, 1.74, 0.12, '#28323e', P.m4);
  // 锅炉分带 + 铆钉（合批）
  ctx.strokeStyle = 'rgba(8,12,18,0.6)'; ctx.lineWidth = 0.03; ctx.beginPath();
  ctx.moveTo(0.16, 0.86); ctx.lineTo(1.84, 0.86); ctx.moveTo(0.16, 1.34); ctx.lineTo(1.84, 1.34); ctx.stroke();
  ctx.beginPath(); for (let i = 0; i < 6; i++) {
    ctx.rect(0.24 + i * 0.27, 0.8, 0.06, 0.05); ctx.rect(0.24 + i * 0.27, 1.28, 0.06, 0.05);
  }
  ctx.fillStyle = 'rgba(148,168,186,0.45)'; ctx.fill();
  // 烟囱 + 烟团（升幅限制在 0.13 格内，不溢出邻格）
  plate(ctx, 0.24, 0.14, 0.44, 0.6, 0.05, '#2d3947', '#6b8199');
  ctx.fillStyle = '#080d12'; ctx.fillRect(0.29, 0.18, 0.34, 0.12); if (burning) { for (let i = 0; i < 3; i++) {
      const ph = (env.tick * 0.007 + i * 0.33) % 1;
      ctx.fillStyle = `rgba(180,192,205,${(1 - ph) * 0.3})`; ctx.beginPath();
      ctx.arc(0.46 + Math.sin(ph * TAU + i) * 0.04, 0.16 - ph * 0.13, 0.04 + ph * 0.045, 0, TAU); ctx.fill(); }
  }
  // 压力表（指针随出力摆动）
  ctx.beginPath(); ctx.arc(1.42, 0.58, 0.18, 0, TAU); ctx.fillStyle = '#0d141b'; ctx.fill();
  ctx.lineWidth = 0.04; ctx.strokeStyle = '#5d7387'; ctx.stroke(); const na = -Math.PI * 0.85 + outK * Math.PI * 1.7;
  ctx.beginPath(); ctx.moveTo(1.42, 0.58); ctx.lineTo(1.42 + Math.cos(na) * 0.12, 0.58 + Math.sin(na) * 0.12);
  ctx.lineWidth = 0.028; ctx.strokeStyle = P.amber; ctx.stroke();
  // 检修门 + 右侧管路（合批）+ 火口 + 炉篦
  plate(ctx, 0.26, 0.98, 0.46, 0.32, 0.05, '#1e2833', '#3f5163');
  ctx.beginPath(); ctx.rect(1.62, 0.92, 0.12, 0.86); ctx.rect(1.78, 1.06, 0.1, 0.72);
  ctx.fillStyle = '#1d2733'; ctx.fill();
  ctx.strokeStyle = 'rgba(150,175,196,0.25)'; ctx.lineWidth = 0.025; ctx.stroke();
  ctx.fillStyle = '#120c08'; rrect(ctx, 0.55, 1.38, 0.94, 0.26, 0.1); ctx.fill(); if (outK > 0.02) {
    ctx.fillStyle = `rgba(255,150,50,${0.3 + 0.55 * outK})`; rrect(ctx, 0.58, 1.41, 0.88, 0.2, 0.08); ctx.fill();
    ctx.fillStyle = `rgba(255,232,180,${0.25 + 0.5 * outK})`; rrect(ctx, 0.66, 1.48, 0.72, 0.06, 0.03); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(10,14,20,0.8)'; ctx.lineWidth = 0.03; ctx.beginPath();
  for (let i = 0; i < 4; i++) { ctx.moveTo(0.7 + i * 0.18, 1.4); ctx.lineTo(0.7 + i * 0.18, 1.62); }
  ctx.stroke(); hazardBand(ctx, 0.18, 1.66, 1.64, 0.16);
  ledStatus(ctx, 1.72, 0.32, 0.05, burning ? (outK > 0.5 ? 'ok' : 'warn') : 'error');
}

function drawSolar(ctx: Ctx, e: SolarEntity, env: SpriteEnv): void {
  const k = clamp01(e.output / SOLAR_KW), nb = 0.5 + env.night * 0.5; softShadow(ctx, 0.1, 0.2, 1.8, 1.7, 0.1);
  plate(ctx, 0.1, 0.12, 1.8, 1.78, 0.1, '#202934', P.m3); plate(ctx, 0.2, 1.5, 1.6, 0.3, 0.05, '#2c3744', '#5c7083');
  ctx.fillStyle = '#121a22'; ctx.fillRect(0.37, 0.6, 0.1, 0.95); ctx.fillRect(1.53, 0.6, 0.1, 0.95);
  // 4 块倾斜电池板：受光边 + 栅格 + 镜面高光
  for (let gy = 0; gy < 2; gy++) { for (let gx = 0; gx < 2; gx++) { const px = 0.18 + gx * 0.84, py = 0.14 + gy * 0.62;
      ctx.beginPath(); ctx.moveTo(px, py + 0.12); ctx.lineTo(px + 0.74, py);
      ctx.lineTo(px + 0.74, py + 0.44); ctx.lineTo(px, py + 0.56); ctx.closePath();
      ctx.fillStyle = '#173f61'; ctx.fill();
      ctx.lineWidth = 0.032; ctx.strokeStyle = '#4d86b4'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px + 0.02, py + 0.13); ctx.lineTo(px + 0.72, py + 0.02);
      ctx.lineWidth = 0.05; ctx.strokeStyle = `rgba(120,200,255,${0.25 + 0.45 * k})`; ctx.stroke();
      ctx.strokeStyle = 'rgba(10,20,30,0.55)'; ctx.lineWidth = 0.022; ctx.beginPath();
      ctx.moveTo(px + 0.25, py + 0.08); ctx.lineTo(px + 0.25, py + 0.51);
      ctx.moveTo(px + 0.5, py + 0.04); ctx.lineTo(px + 0.5, py + 0.47);
      ctx.moveTo(px + 0.02, py + 0.34); ctx.lineTo(px + 0.73, py + 0.24); ctx.stroke();
      ctx.fillStyle = `rgba(210,240,255,${0.18 + 0.16 * k})`;
      ctx.beginPath(); ctx.moveTo(px + 0.3, py + 0.3); ctx.lineTo(px + 0.5, py + 0.256);
      ctx.lineTo(px + 0.46, py + 0.34); ctx.closePath(); ctx.fill(); }
  }
  ledStatus(ctx, 0.24, 0.24, 0.045, k > 0.05 ? 'ok' : 'warn'); if (env.night > 0.4) { // 夜间板面冷光描边
    ctx.strokeStyle = `rgba(70,217,255,${0.12 * nb})`; ctx.lineWidth = 0.05;
    rrect(ctx, 0.1, 0.12, 1.8, 1.78, 0.1); ctx.stroke();
  }
}

function drawBattery(ctx: Ctx, e: BatteryEntity, env: SpriteEnv): void {
  const frac = clamp01(e.charge / BATTERY_KJ), nb = 0.55 + env.night * 0.55; softShadow(ctx, 0.1, 0.12, 1.8, 1.8, 0.12);
  plate(ctx, 0.1, 0.1, 1.8, 1.8, 0.12, '#25303c', P.m4); for (let i = 0; i < 2; i++) { const cx = 0.24 + i * 0.78;
    plate(ctx, cx, 0.38, 0.74, 1.36, 0.07, '#131b23', '#3d4d5d'); ctx.beginPath(); // 电极（合批）
    ctx.rect(cx + 0.12, 0.26, 0.14, 0.14); ctx.rect(cx + 0.48, 0.26, 0.14, 0.14);
    ctx.fillStyle = '#5a6c7e'; ctx.fill(); const fillH = 1.24 * frac; // 电量填充
    if (fillH > 0.01) {
      ctx.fillStyle = `rgba(70,217,255,${0.3 + 0.3 * nb})`; ctx.fillRect(cx + 0.1, 1.68 - fillH, 0.54, fillH);
      ctx.fillStyle = `rgba(170,240,255,${0.3 + 0.45 * nb})`; ctx.fillRect(cx + 0.1, 1.68 - fillH, 0.54, 0.06); }
    ctx.strokeStyle = 'rgba(215,240,255,0.5)'; ctx.lineWidth = 0.022; ctx.beginPath(); // 刻度
    for (let m = 1; m < 4; m++) { const my = 1.68 - (1.24 * m) / 4; ctx.moveTo(cx + 0.1, my); ctx.lineTo(cx + 0.32, my); }
    ctx.stroke();
  }
  ctx.strokeStyle = '#3f5366'; ctx.lineWidth = 0.06; // 母线
  ctx.beginPath(); ctx.moveTo(0.3, 0.33); ctx.lineTo(1.66, 0.33); ctx.stroke();
  ledStatus(ctx, 1.7, 0.24, 0.05, e.flow > 0.5 ? 'ok' : e.flow < -0.5 ? 'warn' : 'error');
}

function drawPole(ctx: Ctx, e: PoleEntity, env: SpriteEnv): void { const nb = 0.5 + env.night * 0.7;
  ctx.fillStyle = 'rgba(2,5,9,0.35)'; ctx.beginPath(); ctx.ellipse(0.5, 0.88, 0.24, 0.1, 0, 0, TAU); ctx.fill();
  plate(ctx, 0.3, 0.78, 0.4, 0.16, 0.04, P.m2, '#5b7085');
  // 主腿 + 交叉桁架 + 绝缘子碟
  ctx.strokeStyle = '#5f7488'; ctx.lineWidth = 0.055; ctx.lineCap = 'round'; ctx.beginPath();
  ctx.moveTo(0.5, 0.12); ctx.lineTo(0.31, 0.82); ctx.moveTo(0.5, 0.12); ctx.lineTo(0.69, 0.82); ctx.stroke();
  ctx.strokeStyle = 'rgba(150,175,196,0.55)'; ctx.lineWidth = 0.022; ctx.beginPath(); for (let i = 0; i < 3; i++) {
    const t0 = 0.24 + i * 0.22, t1 = t0 + 0.22; ctx.moveTo(0.5 - 0.19 * t0, t0); ctx.lineTo(0.5 + 0.19 * t1, t1);
    ctx.moveTo(0.5 + 0.19 * t0, t0); ctx.lineTo(0.5 - 0.19 * t1, t1);
  }
  ctx.stroke();
  ctx.fillStyle = '#7d94a8'; for (const iy of [0.34, 0.52]) {
    ctx.beginPath(); ctx.ellipse(0.5, iy, 0.19 - (iy - 0.34) * 0.2, 0.045, 0, 0, TAU); ctx.fill();
  }
  // 顶端电柱 + 带电辉光
  ctx.fillStyle = '#232d39'; ctx.fillRect(0.44, 0.1, 0.12, 0.1); const on = e.net >= 0; if (on) {
    ctx.fillStyle = `rgba(70,217,255,${0.35 * nb})`; ctx.beginPath(); ctx.arc(0.5, 0.09, 0.14, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = on ? `rgba(150,240,255,${0.55 + 0.45 * nb})` : P.m3;
  ctx.beginPath(); ctx.arc(0.5, 0.09, 0.045, 0, TAU); ctx.fill(); ledStatus(ctx, 0.5, 0.86, 0.035, on ? 'ok' : 'error');
}

// ---------------------------------------------------------------------------
// 建造虚影
// ---------------------------------------------------------------------------

/** 建造预览虚影（半透明 + 合法性配色 + 朝向箭头 + 类别暗示图形） */
export function drawBuildGhost(ctx: Ctx, build: BuildId, size: number, dir: Dir, tick: number, valid: boolean): void {
  const col = valid ? 'rgba(70,217,255,' : 'rgba(255,83,100,'; const pulse = 0.55 + 0.25 * Math.sin(tick * 0.06);
  ctx.lineJoin = 'round'; rrect(ctx, 0.04, 0.04, size - 0.08, size - 0.08, 0.14);
  ctx.fillStyle = `${col}${(0.1 * pulse).toFixed(3)})`; ctx.fill();
  ctx.setLineDash([0.22, 0.16]); ctx.lineWidth = 0.06; ctx.strokeStyle = `${col}0.85)`; ctx.stroke(); ctx.setLineDash([]);
  rrect(ctx, 0.16, 0.16, size - 0.32, size - 0.32, 0.1);
  ctx.lineWidth = 0.035; ctx.strokeStyle = `${col}0.45)`; ctx.stroke();
  // 类别暗示图形
  const half = size / 2; ctx.save(); ctx.translate(half, half); ctx.rotate(dirAngle(dir));
  ctx.strokeStyle = `${col}0.8)`; ctx.lineWidth = 0.05; ctx.lineCap = 'round'; ctx.beginPath();
  const cat = BUILDING_DEFS[build].category; if (cat === 'logistics') { for (let i = -1; i <= 1; i++) {
      const cx = i * 0.24 * size; ctx.moveTo(cx - 0.09, -0.12); ctx.lineTo(cx + 0.05, 0); ctx.lineTo(cx - 0.09, 0.12); }
  } else if (cat === 'production') { for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU - Math.PI / 2, r = 0.24 * size;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.closePath();
  } else { ctx.moveTo(0.12, -0.18); ctx.lineTo(-0.09, 0.02); ctx.lineTo(0.04, 0.02); ctx.lineTo(-0.12, 0.2);
  }
  ctx.stroke(); ctx.restore(); const v = DIR_VEC[dir];
  arrowGlyph(ctx, half + v[0] * (half - 0.24), half + v[1] * (half - 0.24), dirAngle(dir), 0.3, `${col}0.95)`, 0.05);
}

// ---------------------------------------------------------------------------
// 物品图标
// ---------------------------------------------------------------------------

/** 物品图标，中心在 (x,y)，size 是图标边长（格单位）。angle 为弧度（可选） */
export function drawItemIcon(ctx: Ctx, item: ItemId, x: number, y: number, size: number, angle?: number): void {
  const h = Math.max(size, 0.04) * 0.5, def = ITEM_DEFS[item]; ctx.save(); ctx.translate(x, y);
  if (angle !== undefined && angle !== 0) ctx.rotate(angle);
  ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  switch (item) {
    case 'iron-ore':
    case 'copper-ore':
    case 'coal':
    case 'stone': {
      // 多面矿石块：不规则外轮廓 + 受光切面
      const seed = item.length * 13 + item.charCodeAt(0); ctx.beginPath(); for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU, r = h * (0.74 + 0.26 * hash(seed, i, 5));
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r * 0.94);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.94); }
      ctx.closePath(); ctx.fillStyle = def.color; ctx.fill();
      ctx.lineWidth = h * 0.14; ctx.strokeStyle = 'rgba(5,9,14,0.65)'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-h * 0.46, -h * 0.12); ctx.lineTo(-h * 0.08, -h * 0.62);
      ctx.lineTo(h * 0.22, -h * 0.06); ctx.closePath(); ctx.fillStyle = def.accent; ctx.fill();
      break; }
    case 'iron-plate':
    case 'copper-plate':
    case 'steel': { rrect(ctx, -h, -h, h * 2, h * 2, h * 0.2); ctx.fillStyle = def.color; ctx.fill();
      ctx.lineWidth = h * 0.12; ctx.strokeStyle = 'rgba(6,10,15,0.6)'; ctx.stroke();
      ctx.fillStyle = def.accent; ctx.fillRect(-h * 0.8, -h * 0.78, h * 1.6, h * 0.4);
      ctx.fillStyle = 'rgba(6,10,15,0.32)'; ctx.fillRect(-h * 0.8, h * 0.14, h * 1.6, h * 0.5);
      ctx.fillStyle = 'rgba(255,255,255,0.32)'; ctx.beginPath(); // 四角铆钉（合批）
      for (const [rx, ry] of [[-0.62, -0.6], [0.62, -0.6], [-0.62, 0.6], [0.62, 0.6]] as const) {
        ctx.moveTo(rx * h + h * 0.09, ry * h); ctx.arc(rx * h, ry * h, h * 0.09, 0, TAU); }
      ctx.fill();
      break; }
    case 'stone-brick': { rrect(ctx, -h, -h * 0.92, h * 2, h * 1.84, h * 0.16); ctx.fillStyle = def.color; ctx.fill();
      ctx.lineWidth = h * 0.1; ctx.strokeStyle = 'rgba(6,10,15,0.55)'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-h * 0.86, 0); ctx.lineTo(h * 0.86, 0);
      ctx.moveTo(0, -h * 0.92); ctx.lineTo(0, 0); ctx.moveTo(h * 0.4, 0); ctx.lineTo(h * 0.4, h * 0.92);
      ctx.lineWidth = h * 0.08; ctx.strokeStyle = 'rgba(6,10,15,0.5)'; ctx.stroke();
      break; }
    case 'iron-gear': { ctx.beginPath(); ctx.arc(0, 0, h * 0.62, 0, TAU); ctx.fillStyle = def.color; ctx.fill();
      ctx.lineWidth = h * 0.22; ctx.strokeStyle = def.color; ctx.lineCap = 'butt'; ctx.beginPath();
      for (let i = 0; i < 8; i++) { // 8 枚齿（合批射线）
        const a = (i / 8) * TAU; ctx.moveTo(Math.cos(a) * h * 0.6, Math.sin(a) * h * 0.6);
        ctx.lineTo(Math.cos(a) * h * 0.96, Math.sin(a) * h * 0.96); }
      ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, h * 0.62, 0, TAU);
      ctx.lineWidth = h * 0.1; ctx.strokeStyle = 'rgba(6,10,15,0.55)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, h * 0.26, 0, TAU); ctx.fillStyle = '#141b22'; ctx.fill();
      ctx.lineWidth = h * 0.08; ctx.strokeStyle = def.accent; ctx.stroke();
      break; }
    case 'copper-coil': {
      ctx.lineCap = 'round'; ctx.lineWidth = h * 0.19; ctx.strokeStyle = def.color; ctx.beginPath();
      for (let i = 0; i < 3; i++) { const r = h * (0.32 + i * 0.21);
        ctx.moveTo(Math.cos(0.45) * r, Math.sin(0.45) * r); ctx.arc(0, 0, r, 0.45, TAU - 0.55); }
      ctx.stroke();
      ctx.lineWidth = h * 0.09; ctx.strokeStyle = def.accent; ctx.beginPath();
      ctx.arc(0, 0, h * 0.9, 0.45, TAU - 0.55); ctx.stroke();
      break; }
    case 'green-circuit': { rrect(ctx, -h, -h, h * 2, h * 2, h * 0.16); ctx.fillStyle = def.color; ctx.fill();
      ctx.lineWidth = h * 0.1; ctx.strokeStyle = 'rgba(4,8,12,0.6)'; ctx.stroke();
      ctx.fillStyle = '#13251c'; ctx.fillRect(-h * 0.32, -h * 0.32, h * 0.64, h * 0.64);
      ctx.fillStyle = def.accent; ctx.beginPath(); // 焊盘（合批）
      for (const [px, py] of [[-0.66, -0.66], [0.6, -0.66], [-0.66, 0.6], [0.6, 0.6]] as const) {
        ctx.rect(px * h, py * h, h * 0.2, h * 0.2); }
      ctx.fill();
      ctx.strokeStyle = def.accent; ctx.lineWidth = h * 0.06; ctx.beginPath(); // 走线
      ctx.moveTo(-h * 0.32, h * 0.05); ctx.lineTo(-h * 0.46, h * 0.05); ctx.lineTo(-h * 0.46, h * 0.48);
      ctx.moveTo(h * 0.32, -h * 0.05); ctx.lineTo(h * 0.46, -h * 0.05); ctx.lineTo(h * 0.46, -h * 0.48); ctx.stroke();
      break; }
    case 'motor': { rrect(ctx, -h * 0.86, -h * 0.62, h * 1.7, h * 1.24, h * 0.34); ctx.fillStyle = def.color; ctx.fill();
      ctx.lineWidth = h * 0.1; ctx.strokeStyle = 'rgba(5,9,14,0.6)'; ctx.stroke();
      ctx.fillStyle = def.accent; ctx.beginPath(); ctx.ellipse(h * 0.66, 0, h * 0.16, h * 0.5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = P.hi; ctx.fillRect(h * 0.78, -h * 0.13, h * 0.2, h * 0.26);
      ctx.strokeStyle = 'rgba(6,10,15,0.45)'; ctx.lineWidth = h * 0.07; ctx.beginPath(); // 散热纹
      for (let i = -1; i <= 1; i++) {
        ctx.moveTo(-h * 0.5 + i * h * 0.26, -h * 0.4); ctx.lineTo(-h * 0.5 + i * h * 0.26, h * 0.4); }
      ctx.stroke();
      break; }
    case 'red-matrix':
    case 'blue-matrix': {
      // 液瓶：瓶身 + 液面 + 瓶颈盖
      rrect(ctx, -h * 0.72, -h * 0.28, h * 1.44, h * 1.26, h * 0.36);
      ctx.fillStyle = 'rgba(16,22,30,0.92)'; ctx.fill();
      ctx.save(); rrect(ctx, -h * 0.72, -h * 0.28, h * 1.44, h * 1.26, h * 0.36); ctx.clip();
      ctx.fillStyle = def.color; ctx.fillRect(-h * 0.8, -h * 0.06, h * 1.6, h * 1.3);
      ctx.fillStyle = def.accent; ctx.fillRect(-h * 0.8, -h * 0.06, h * 1.6, h * 0.14);
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(-h * 0.5, -h * 0.2, h * 0.14, h * 1.1); ctx.restore();
      rrect(ctx, -h * 0.72, -h * 0.28, h * 1.44, h * 1.26, h * 0.36);
      ctx.lineWidth = h * 0.12; ctx.strokeStyle = 'rgba(6,10,15,0.7)'; ctx.stroke();
      ctx.fillStyle = 'rgba(20,28,38,0.95)'; ctx.fillRect(-h * 0.26, -h * 0.58, h * 0.52, h * 0.34);
      ctx.fillStyle = def.accent; ctx.fillRect(-h * 0.34, -h * 0.76, h * 0.68, h * 0.2);
      break; }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 地形层
// ---------------------------------------------------------------------------

const ORE_COL: Record<ResourceId, readonly [string, string, string]> = {
  iron: ['#7d94ab', '#d3e4f5', '#38475a'], copper: ['#c07a45', '#f6bb84', '#5b3a22'],
  coal: ['#252a34', '#59677a', '#0c1015'], stone: ['#8b8b7e', '#d6d6c4', '#4a4a42'],
};

/** 矿脉晶簇（地形层缓存用），(0,0)..(1,1) 一格 —— 克制的矿体色斑 + 少量棱面高光 */
export function drawOreTile(ctx: Ctx, type: ResourceId, richness: number, seed: number): void {
  const [base, light, dark] = ORE_COL[type];
  const r = clamp01(richness);
  // 1) 矿体底色：整格低饱和色斑，让矿脉在远景里读成"一片矿"而不是"一堆碎屑"
  ctx.fillStyle = dark;
  ctx.globalAlpha = 0.32 + 0.22 * r;
  ctx.fillRect(0, 0, 1, 1);
  ctx.globalAlpha = 1;
  // 2) 主色斑：整格统一矿体色（不加椭圆，避免"一格一个泡泡"的重复感）
  ctx.fillStyle = base;
  ctx.globalAlpha = 0.2 + 0.16 * r;
  ctx.fillRect(0, 0, 1, 1);
  ctx.globalAlpha = 1;
  // 3) 少量晶簇棱面：细长暗楔 + 一条高光边
  const n = 2 + Math.floor(r * 2);
  for (let i = 0; i < n; i += 1) {
    const s = 0.07 + hash(seed, i, 3) * 0.06;
    const cx = 0.24 + hash(seed, i, 1) * 0.52;
    const cy = 0.24 + hash(seed, i, 2) * 0.52;
    const rot = hash(seed, i, 4) * TAU;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.5);
    ctx.lineTo(s * 0.7, -s * 0.1);
    ctx.lineTo(s * 0.32, s * 1.05);
    ctx.lineTo(-s * 0.32, s * 1.05);
    ctx.lineTo(-s * 0.7, -s * 0.1);
    ctx.closePath();
    ctx.fillStyle = base;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.5);
    ctx.lineTo(-s * 0.7, -s * 0.1);
    ctx.lineTo(-s * 0.32, s * 1.05);
    ctx.closePath();
    ctx.fillStyle = dark;
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.4);
    ctx.lineTo(s * 0.3, -s * 0.15);
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 0.014;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  }
  // 4) 轻微内阴影，让矿脉与地面之间有层次
  ctx.fillStyle = 'rgba(4,7,11,0.18)';
  ctx.fillRect(0, 0, 1, 0.04);
  ctx.fillRect(0, 0.96, 1, 0.04);
}

/** 地面底色（地形层缓存用），variant 0..3 */
export function drawGroundTile(ctx: Ctx, variant: number, shade: number, x: number, y: number): void {
  const t = clamp01(shade / 255);
  ctx.fillStyle = `rgb(${Math.round(19 + t * 15)},${Math.round(25 + t * 19)},${Math.round(33 + t * 25)})`;
  ctx.fillRect(0, 0, 1, 1); if (variant === 1) {
    ctx.strokeStyle = 'rgba(8,12,18,0.35)'; ctx.lineWidth = 0.03; ctx.beginPath();
    ctx.moveTo(0, 0.3 + hash(x, y, 3) * 0.4); ctx.lineTo(1, 0.3 + hash(y, x, 3) * 0.4); ctx.stroke();
  } else if (variant === 2) {
    ctx.fillStyle = t > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(200,220,240,0.035)'; for (let i = 0; i < 3; i++) {
      ctx.fillRect(0.05 + hash(x, y, i) * 0.85, 0.05 + hash(y, x, i + 9) * 0.85, 0.045, 0.045); }
  } else if (variant === 3) {
    ctx.strokeStyle = 'rgba(6,10,15,0.42)'; ctx.lineWidth = 0.025; ctx.beginPath();
    ctx.moveTo(0.06, 0.06); ctx.lineTo(0.26, 0.06); ctx.lineTo(0.26, 0.18); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.10)'; ctx.fillRect(0, 0, 1, 0.03);
}

// ---------------------------------------------------------------------------
// 电线
// ---------------------------------------------------------------------------

/** 电线弧线（垂坠贝塞尔），屏幕上两点坐标由调用者给出 */
export function drawPowerCable(
  ctx: Ctx, x1: number, y1: number, x2: number, y2: number, scale: number, energized: boolean,
): void { const dist = Math.hypot(x2 - x1, y2 - y1); const sag = Math.max(2, Math.min(dist * 0.16, scale * 1.2));
  ctx.save(); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 + sag * 2, x2, y2); if (energized) {
    ctx.lineWidth = Math.max(2.2, scale * 0.1); ctx.strokeStyle = 'rgba(70,217,255,0.14)'; ctx.stroke();
    ctx.lineWidth = Math.max(0.9, scale * 0.032); ctx.strokeStyle = 'rgba(160,242,255,0.78)'; ctx.stroke();
  } else {
    ctx.lineWidth = Math.max(0.9, scale * 0.036); ctx.strokeStyle = 'rgba(116,136,154,0.55)'; ctx.stroke();
  }
  ctx.restore();
}
