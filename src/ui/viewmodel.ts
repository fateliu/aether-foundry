/** HUD 视图模型：把仿真状态压缩成面板需要的扁平数据 */

import { solarFactor } from '../sim/power';
import { TECH_BY_ID } from '../sim/recipes';
import { type Sim } from '../sim/types';

export interface HudStats {
  supply: number;
  demand: number;
  satisfaction: number;
  stored: number;
  capacity: number;
  spmRed: number;
  spmBlue: number;
  dayPhase: number;
  solarFactor: number;
  fps: number;
  items: number;
  entities: number;
  tick: number;
  tech: { name: string; progress: number } | null;
}

export function readHud(sim: Sim, fps: number): HudStats {
  const active = sim.research.active;
  let tech: HudStats['tech'] = null;
  if (active) {
    const def = TECH_BY_ID[active];
    if (def) tech = { name: def.name, progress: Math.min(1, sim.research.invested / def.cost) };
  }
  return {
    supply: sim.metrics.supply,
    demand: sim.metrics.demand,
    satisfaction: sim.metrics.satisfaction,
    stored: sim.metrics.stored,
    capacity: sim.metrics.capacity,
    spmRed: sim.metrics.spmRed,
    spmBlue: sim.metrics.spmBlue,
    dayPhase: sim.metrics.dayPhase,
    solarFactor: solarFactor(sim.metrics.dayPhase),
    fps,
    items: sim.metrics.itemCount,
    entities: sim.metrics.entityCount || sim.entities.size,
    tick: sim.tick,
    tech,
  };
}

export function fmtPower(kw: number): string {
  if (kw >= 1000) return `${(kw / 1000).toFixed(2)} MW`;
  return `${Math.round(kw)} kW`;
}

export function fmtEnergy(kj: number): string {
  if (kj >= 1000) return `${(kj / 1000).toFixed(1)} MJ`;
  return `${Math.round(kj)} kJ`;
}

export function dayLabel(phase: number): string {
  const f = solarFactor(phase);
  if (f > 0.8) return '正午';
  if (f > 0.45) return '上午';
  if (f > 0.2) return '黄昏';
  return '夜间';
}
