/**
 * 预设 2 · 主总线极限压测工厂
 *
 * 8 条长总线以"蛇形"首尾相连，构成一条贯通全图的**闭环**物流回路：
 * 闭环内预装物品持续循环，永不枯竭，用于压测渲染与物流上限（同屏 2000+ 物品）。
 * 东侧另有真实的燃煤电厂 + 煤矿运输线，保证全图上电。
 */

import { FactoryBuilder } from './builder';
import { preloadRow } from './preset1';
import { type Sim } from '../sim/types';

const LANE_X0 = 13;
const LANE_X1 = 90;
const LANE_ROWS = [10, 16, 22, 28, 34, 40, 46, 52];

export function buildPreset2(sim: Sim): FactoryBuilder {
  const b = new FactoryBuilder(sim);

  // ---------------------------------------------------------------------
  // 蛇形闭环总线
  // ---------------------------------------------------------------------
  for (let i = 0; i < LANE_ROWS.length; i += 1) {
    const r = LANE_ROWS[i];
    const eastbound = i % 2 === 0;
    if (eastbound) {
      for (let x = LANE_X0; x < LANE_X1; x += 1) b.belt(x, r, 1);
      b.belt(LANE_X1, r, 2);
      for (let y = r + 1; y < r + 6; y += 1) b.belt(LANE_X1, y, 2);
    } else {
      for (let x = LANE_X1; x > LANE_X0; x -= 1) b.belt(x, r, 3);
      b.belt(LANE_X0, r, 2);
      for (let y = r + 1; y < r + 6; y += 1) b.belt(LANE_X0, y, 2);
    }
    // 总线上布置分流器作为物流节点（空支路自动阻塞，主流不中断）
    for (const sx of [58, 74]) {
      if (entityAtIsBelt(sim, sx, r)) b.tap(sx, r);
    }
  }

  // 闭环收尾：第 8 条总线（西向）→ 南侧回程 → 东侧上行 → 北侧回程 → 回到第 1 条
  b.belt(13, 58, 1);
  for (let x = 14; x <= 94; x += 1) b.belt(x, 58, 1);
  b.verticalRun(94, 57, 10, -1, 3);
  for (let x = 93; x >= 13; x -= 1) b.belt(x, 9, 3);
  b.belt(12, 9, 2);
  b.belt(12, 10, 1);

  // ---------------------------------------------------------------------
  // 燃煤电厂（真实供煤链）
  // ---------------------------------------------------------------------
  for (const r of [39, 41, 43]) {
    b.machine('miner', 2, r, 1);
    for (let x = 4; x <= 10; x += 1) b.belt(x, r, 1);
  }
  b.verticalRun(11, 43, 4, -1);
  for (let x = 12; x <= 92; x += 1) b.belt(x, 4, 1);
  for (const gx of [60, 64, 68, 72, 76, 80, 84, 88]) {
    b.put('generator', gx, 6, 2);
    b.ins(gx + 1, 5, 2);
    b.fuel(gx, 6, 5);
  }
  for (const sx of [20, 24, 28, 32, 36, 40]) b.put('solar', sx, 60, 1);
  for (const bx of [20, 24, 32]) {
    const bat = b.put('battery', bx, 64, 1);
    if (bat && bat.kind === 'battery') bat.charge = 12000;
  }

  b.autoPower(4, 2, 94, 92, (x, y) => sim.oreType[y * sim.width + x] !== 0);

  // ---------------------------------------------------------------------
  // 闭环预装：每条总线装 3/4 容量，循环流动永不枯竭
  // ---------------------------------------------------------------------
  const itemByLane = ['iron-ore', 'copper-ore', 'coal', 'iron-plate', 'copper-plate', 'iron-gear', 'copper-coil', 'stone'] as const;
  for (let i = 0; i < LANE_ROWS.length; i += 1) {
    preloadRow(b, LANE_ROWS[i], LANE_X0, LANE_X1, itemByLane[i], 3);
  }
  // 回程段也灌满
  preloadRow(b, 58, 14, 94, 'iron-plate', 2);
  preloadRow(b, 9, 12, 93, 'coal', 2);

  return b;
}

function entityAtIsBelt(sim: Sim, x: number, y: number): boolean {
  const id = sim.occupancy[y * sim.width + x];
  if (id < 0) return false;
  const e = sim.entities.get(id);
  return !!e && (e.kind === 'belt' || e.kind === 'splitter');
}
