/**
 * 预设 3 · 空白沙盒开荒
 * 保留完整地形与矿脉，只提供起始电力与初始物资，供玩家从零自由建造。
 */

import { FactoryBuilder } from './builder';
import { rebuildNetworks } from '../sim/power';
import { type Sim } from '../sim/types';

export function buildPreset3(sim: Sim): FactoryBuilder {
  const b = new FactoryBuilder(sim);

  // 起始电力：两台燃煤发电机（预装煤）+ 一圈电线杆
  for (const gx of [44, 48]) {
    b.put('generator', gx, 44, 2);
    b.fuel(gx, 44, 5);
  }
  for (let x = 40; x <= 56; x += 4) {
    for (let y = 40; y <= 52; y += 4) {
      b.put('pole', x, y, 1);
    }
  }
  rebuildNetworks(sim);

  // 初始物资：三只缓冲箱
  b.chest(42, 48, { 'iron-plate': 200, 'iron-gear': 60, coal: 160 });
  b.chest(43, 48, { 'copper-plate': 200, 'stone': 80 });
  b.chest(44, 48, { 'green-circuit': 40, steel: 60 });

  // 一条示例传送带，提示"传送带该怎么用"
  for (let x = 40; x <= 52; x += 1) b.belt(x, 52, 1);
  return b;
}
