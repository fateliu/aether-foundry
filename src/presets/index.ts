/**
 * 三套可一键加载的完整工厂预设。
 */

import { createSim, type CreateSimOptions } from '../sim/world';
import { type Sim } from '../sim/types';
import { buildPreset1 } from './preset1';
import { buildPreset2 } from './preset2';
import { buildPreset3 } from './preset3';
import { type FactoryBuilder } from './builder';

export type PresetId = 'main' | 'bus' | 'sandbox';

export interface PresetDef {
  id: PresetId;
  name: string;
  desc: string;
  tag: string;
  build: (sim: Sim) => FactoryBuilder;
}

export const PRESETS: PresetDef[] = [
  {
    id: 'main',
    name: '星核示范主基地',
    desc: '自给自足的燃煤电厂 + 光储微电网，四类矿脉全线开采，双色科技矩阵持续送入矩阵研究站。',
    tag: '推荐',
    build: buildPreset1,
  },
  {
    id: 'bus',
    name: '主总线极限压测',
    desc: '8 条蛇形主总线贯通全图，同屏上千物品高速流动，专门用来压渲染与物流上限。',
    tag: '性能',
    build: buildPreset2,
  },
  {
    id: 'sandbox',
    name: '空白沙盒开荒',
    desc: '完整地形与矿脉，仅提供起始电力与一批初始物资，从零开始自由建造。',
    tag: '沙盒',
    build: buildPreset3,
  },
];

export function presetById(id: PresetId): PresetDef {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

export interface LoadedPreset {
  sim: Sim;
  builder: FactoryBuilder;
}

export function createPresetSim(id: PresetId, options: CreateSimOptions = {}): LoadedPreset {
  const sim = createSim(options);
  const builder = presetById(id).build(sim);
  return { sim, builder };
}
