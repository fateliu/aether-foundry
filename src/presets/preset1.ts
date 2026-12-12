/**
 * 预设 1 · 星核示范主基地
 *
 * 每个"工序带"占 7–10 行：
 *   行 Y      主进料带 A（向东流动，被本工序机械臂抽取）
 *   行 Y+1    进料机械臂（朝南，从 A 抓取后投入机器顶面）
 *   行 Y+2..  机器（3×3 / 2×2）
 *   行 outIns 出料机械臂（朝南，从机器底面抓取）
 *   行 outBlt 出料带（向西流动，汇聚到本工序"收集竖井"）
 *   行 free1  空隙
 *   行 B      副进料带（仅双原料工序启用）
 *   行 free2  空隙
 * 竖井（x 10..23）把上一工序产物送到下一工序，跨线处自动改地下传送带。
 */

import { entityAt, CORE_PATCHES } from '../sim/world';
import { FactoryBuilder } from './builder';
import {
  bagAdd,
  type Entity,
  type ItemId,
  type RecipeId,
  type Sim,
} from '../sim/types';

/** 机器列（3 格宽，间距 5，留出副进料竖井位置） */
export const MACHINE_COLS = [40, 45, 50, 55];
const BUS_END = 62;
const SUB_END = 60;

interface StageSpec {
  y: number;
  size: 2 | 3;
  kind: 'furnace' | 'assembler' | 'lab';
  recipe?: RecipeId;
  outCol: number;
  aStart: number;
  bStart?: number;
  bRow?: number;
  hasOutput: boolean;
}

function buildStage(b: FactoryBuilder, s: StageSpec): number {
  const { y, size } = s;
  for (let x = s.aStart; x <= BUS_END; x += 1) b.belt(x, y, 1);
  const insetY = y + 1;
  const machineY = y + 2;
  const outInsY = machineY + size;
  for (const M of MACHINE_COLS) {
    b.ins(M + 1, insetY, 2);
    if (s.kind === 'lab') b.machine('lab', M, machineY, 2);
    else b.machine(s.kind, M, machineY, 2, s.recipe);
    if (s.hasOutput) b.ins(M + 1, outInsY, 2);
  }
  if (!s.hasOutput) {
    if (s.bStart !== undefined && s.bRow !== undefined) {
      for (let x = s.bStart; x <= SUB_END; x += 1) b.belt(x, s.bRow, 1);
      for (const M of MACHINE_COLS) {
        const cx = M - 2;
        b.tap(cx, s.bRow);
        b.verticalRun(cx, s.bRow - 1, y + 3, -1, 0);
        b.ins(M - 1, y + 3, 1);
      }
    }
    return -1;
  }
  const outBeltY = outInsY + 1;
  for (let x = s.outCol + 1; x <= BUS_END; x += 1) b.belt(x, outBeltY, 3);
  // 副进料必须在出料带之后铺，竖井才能自动跨越出料带
  if (s.bStart !== undefined && s.bRow !== undefined) {
    for (let x = s.bStart; x <= SUB_END; x += 1) b.belt(x, s.bRow, 1);
    for (const M of MACHINE_COLS) {
      const cx = M - 2;
      b.tap(cx, s.bRow);
      b.verticalRun(cx, s.bRow - 1, y + 3, -1, 0);
      b.ins(M - 1, y + 3, 1);
    }
  }
  return outBeltY;
}

/** 沿水平带预填充物品，让页面打开即可看到流动 */
export function preloadRow(
  b: FactoryBuilder,
  y: number,
  x0: number,
  x1: number,
  item: ItemId,
  perTile = 2,
): number {
  let n = 0;
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x += 1) {
    const e = entityAt(b.sim, x, y);
    if (!e) continue;
    if (e.kind === 'belt' || e.kind === 'splitter') {
      for (let k = 0; k < perTile; k += 1) {
        if (e.items.length >= 4) break;
        e.items.push({ item, pos: k * 0.5 });
        n += 1;
      }
    }
  }
  return n;
}

export function buildPreset1(sim: Sim): FactoryBuilder {
  const b = new FactoryBuilder(sim);

  // 采矿行（每片矿脉 3 台采矿机）
  const mineRows: Record<string, number[]> = {
    iron: [6, 8, 10],
    copper: [24, 26, 29],
    coal: [39, 41, 44],
    stone: [55, 58, 61],
  };
  const oreCol: Record<string, number> = { iron: 11, copper: 12, coal: 10, stone: 13 };

  for (const p of CORE_PATCHES) {
    for (const r of mineRows[p.type]) {
      b.machine('miner', p.x, r, 1);
      for (let x = p.x + 2; x < oreCol[p.type]; x += 1) b.belt(x, r, 1);
    }
  }

  b.verticalRun(11, 10, 6, -1); // 铁矿石 → S0 主带
  b.verticalRun(12, 24, 31, 1); // 铜矿石 → 炼铜工序
  b.verticalRun(10, 44, 1, -1); // 煤矿 → 燃煤电厂
  b.verticalRun(13, 55, 66, 1); // 石矿 → 石砖单元

  // 工序带
  const out0 = buildStage(b, { y: 6, size: 2, kind: 'furnace', recipe: 'smelt-iron', outCol: 23, aStart: 12, hasOutput: true });
  const out1 = buildStage(b, { y: 13, size: 3, kind: 'assembler', recipe: 'iron-gear', outCol: 22, aStart: 24, hasOutput: true });
  const out2 = buildStage(b, {
    y: 21, size: 3, kind: 'assembler', recipe: 'red-matrix', outCol: 21, aStart: 23,
    bStart: 24, bRow: 29, hasOutput: true,
  });
  const out3 = buildStage(b, { y: 31, size: 2, kind: 'furnace', recipe: 'smelt-copper', outCol: 20, aStart: 13, hasOutput: true });
  const out4 = buildStage(b, { y: 38, size: 3, kind: 'assembler', recipe: 'copper-coil', outCol: 19, aStart: 21, hasOutput: true });
  const out5 = buildStage(b, {
    y: 46, size: 3, kind: 'assembler', recipe: 'green-circuit', outCol: 18, aStart: 20,
    bStart: 24, bRow: 54, hasOutput: true,
  });
  const out6 = buildStage(b, { y: 56, size: 2, kind: 'furnace', recipe: 'smelt-steel', outCol: 17, aStart: 24, hasOutput: true });
  const out7 = buildStage(b, {
    y: 63, size: 3, kind: 'assembler', recipe: 'motor', outCol: 16, aStart: 18,
    bStart: 23, bRow: 71, hasOutput: true,
  });
  const out8 = buildStage(b, {
    y: 73, size: 3, kind: 'assembler', recipe: 'blue-matrix', outCol: 15, aStart: 17,
    bStart: 19, bRow: 81, hasOutput: true,
  });
  buildStage(b, { y: 83, size: 2, kind: 'lab', outCol: 14, aStart: 16, hasOutput: false });

  // 工序间物流：出料带 → 收集竖井 → 下游工艺
  b.verticalRun(23, out0, 56, 1, 1);
  b.tap(23, 13);
  b.tap(23, 29);
  b.tap(23, 54);
  b.tap(23, 56);

  b.verticalRun(22, out1, 71, 1, 1);
  b.tap(22, 21);
  b.tap(22, 71);

  b.verticalRun(21, out2, 83, 1, 1);
  b.tap(21, 83);

  b.verticalRun(20, out3, 38, 1, 1);
  b.tap(20, 38);

  b.verticalRun(19, out4, 46, 1, 1);
  b.tap(19, 46);

  b.verticalRun(18, out5, 81, 1, 1);
  b.tap(18, 81);

  b.verticalRun(17, out6, 63, 1, 1);
  b.tap(17, 63);

  b.verticalRun(16, out7, 73, 1, 1);
  b.tap(16, 73);

  b.verticalRun(15, out8, 83, 1, 1);
  b.tap(15, 83);

  // 燃煤电厂
  for (let x = 11; x <= 92; x += 1) b.belt(x, 1, 1);
  for (const gx of [64, 70, 76, 82, 88]) {
    b.put('generator', gx, 3, 2);
    b.ins(gx + 1, 2, 2);
    b.fuel(gx, 3, 5);
  }

  // 光储微电网
  for (const sx of [66, 70, 74, 78, 82, 86, 90, 94]) b.put('solar', sx, 8, 1);
  for (const bx of [66, 70, 74, 78]) {
    const bat = b.put('battery', bx, 12, 1);
    if (bat && bat.kind === 'battery') bat.charge = 10000;
  }

  // 石砖支线
  b.machine('furnace', 80, 66, 2, 'smelt-brick');
  b.ins(79, 66, 1);
  b.ins(81, 68, 2);
  b.chest(81, 69, { 'stone-brick': 40 });

  // 电网
  b.autoPower(4, 2, 90, 90, (x, y) => {
    for (let dy = 0; dy < 2; dy += 1) {
      for (let dx = 0; dx < 2; dx += 1) {
        if (sim.oreType[(y + dy) * sim.width + (x + dx)] !== 0) return true;
      }
    }
    return false;
  });

  // 预热：开局即满屏流动
  preloadRow(b, 6, 12, 62, 'iron-ore', 2);
  preloadRow(b, 13, 24, 62, 'iron-plate', 2);
  preloadRow(b, 21, 23, 62, 'iron-gear', 2);
  preloadRow(b, 29, 24, 60, 'iron-plate', 2);
  preloadRow(b, 31, 13, 62, 'copper-ore', 2);
  preloadRow(b, 38, 20, 62, 'copper-plate', 2);
  preloadRow(b, 46, 20, 62, 'copper-coil', 2);
  preloadRow(b, 54, 24, 60, 'iron-plate', 2);
  preloadRow(b, 56, 24, 62, 'iron-plate', 2);
  preloadRow(b, 71, 23, 60, 'iron-gear', 2);
  preloadRow(b, 73, 17, 62, 'motor', 1);
  preloadRow(b, 81, 19, 60, 'green-circuit', 2);
  preloadRow(b, 83, 16, 62, 'blue-matrix', 1);
  for (let x = 22; x <= 40; x += 1) {
    const e = entityAt(sim, x, 83);
    if (e && e.kind === 'belt' && e.items.length < 4) e.items.push({ item: 'red-matrix', pos: 0 });
  }

  // 机器预热原料，缩短冷启动
  for (const e of sim.entities.values() as Iterable<Entity>) {
    if (e.kind === 'furnace') {
      if (e.recipe === 'smelt-iron') bagAdd(e.input, 'iron-ore', 4);
      if (e.recipe === 'smelt-copper') bagAdd(e.input, 'copper-ore', 4);
      if (e.recipe === 'smelt-steel') bagAdd(e.input, 'iron-plate', 4);
      if (e.recipe === 'smelt-brick') bagAdd(e.input, 'stone', 4);
    } else if (e.kind === 'assembler') {
      const r = e.recipe;
      if (r === 'iron-gear') bagAdd(e.input, 'iron-plate', 8);
      else if (r === 'copper-coil') bagAdd(e.input, 'copper-plate', 6);
      else if (r === 'green-circuit') {
        bagAdd(e.input, 'iron-plate', 4);
        bagAdd(e.input, 'copper-coil', 8);
      } else if (r === 'motor') {
        bagAdd(e.input, 'steel', 3);
        bagAdd(e.input, 'iron-gear', 6);
      } else if (r === 'red-matrix') {
        bagAdd(e.input, 'iron-plate', 4);
        bagAdd(e.input, 'iron-gear', 4);
      } else if (r === 'blue-matrix') {
        bagAdd(e.input, 'green-circuit', 3);
        bagAdd(e.input, 'motor', 3);
      }
    } else if (e.kind === 'lab') {
      bagAdd(e.input, 'red-matrix', 6);
      bagAdd(e.input, 'blue-matrix', 6);
    }
  }

  return b;
}
