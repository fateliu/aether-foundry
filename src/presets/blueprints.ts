/**
 * 内置官方蓝图：通过在临时世界里搭模块再"提取"生成，
 * 保证蓝图内容一定与游戏内可建造的真实建筑一致。
 */

import { FactoryBuilder } from './builder';
import { extractBlueprint, type Blueprint } from '../sim/blueprint';
import { createSim } from '../sim/world';
import { rebuildNetworks } from '../sim/power';

function scratch(): FactoryBuilder {
  return new FactoryBuilder(createSim({ width: 26, height: 26, seed: 777 }));
}

/** 4 联冶炼模块：1 条进料带 + 4 台熔炉 + 1 条出料带 */
function smeltModule(): Blueprint {
  const b = scratch();
  for (let x = 0; x <= 17; x += 1) b.belt(x, 0, 1);
  const cols = [1, 5, 9, 13];
  for (const c of cols) {
    b.ins(c, 1, 2);
    b.machine('furnace', c, 2, 2);
    b.ins(c, 4, 2);
  }
  for (let x = 1; x <= 17; x += 1) b.belt(x, 5, 1);
  return extractBlueprint(b.sim, 0, 0, 17, 5, '4 联冶炼模块');
}

/** 绿电路生产单元：双料仓 + 组装机 + 成品箱 */
function circuitUnit(): Blueprint {
  const b = scratch();
  b.chest(0, 2);
  b.ins(1, 2, 1);
  b.machine('assembler', 2, 2, 2, 'green-circuit');
  b.chest(3, 6);
  b.ins(3, 5, 0);
  b.ins(5, 3, 1);
  b.chest(6, 3);
  return extractBlueprint(b.sim, 0, 1, 6, 6, '绿电路生产单元');
}

/** 光储供电方阵：6 块光伏 + 2 组蓄电池 + 4 根电杆 */
function powerModule(): Blueprint {
  const b = scratch();
  for (const x of [0, 3, 6]) {
    for (const y of [0, 4]) b.put('solar', x, y, 1);
  }
  b.put('battery', 9, 0, 1);
  b.put('battery', 9, 4, 1);
  for (const x of [0, 3, 6, 9]) b.put('pole', x, 2, 1);
  rebuildNetworks(b.sim);
  return extractBlueprint(b.sim, 0, 0, 10, 5, '光储供电方阵');
}

let cache: Blueprint[] | null = null;

export function officialBlueprints(): Blueprint[] {
  if (!cache) cache = [smeltModule(), circuitUnit(), powerModule()];
  return cache;
}
