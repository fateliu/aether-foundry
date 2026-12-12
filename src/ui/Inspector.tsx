import { RECIPE_DEFS, RECIPE_IDS, ITEM_DEFS } from '../sim/recipes';
import { setRecipe } from '../sim/machines';
import { oreUnder } from '../sim/world';
import {
  bagGet,
  buildingSize,
  type Entity,
  type ItemId,
  type RecipeId,
  type Sim,
} from '../sim/types';
import { ItemIcon } from './icons';

interface Props {
  sim: Sim;
  entity: Entity;
  onClose(): void;
  onChange(): void;
}

function Progress({ v, label }: { v: number; label?: string }) {
  return (
    <div className="row">
      <span className="lab">{label ?? '进度'}</span>
      <div className="bar">
        <i style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%` }} />
      </div>
      <span className="val" style={{ minWidth: 34, textAlign: 'right' }}>
        {(Math.max(0, Math.min(1, v)) * 100).toFixed(0)}%
      </span>
    </div>
  );
}

function BagChips({ bag, cap }: { bag: Map<ItemId, number>; cap: number }) {
  const entries = [...bag.entries()].filter(([, n]) => n > 0);
  if (entries.length === 0) return <div className="muted">空</div>;
  return (
    <div className="chips">
      {entries.map(([item, n]) => (
        <span key={item} className={`chip ${n > cap ? 'ghost' : ''}`} title={ITEM_DEFS[item].name}>
          <ItemIcon item={item} size={13} />
          {ITEM_DEFS[item].short}
          <b style={{ color: 'var(--cyan)' }}>{n}</b>
        </span>
      ))}
    </div>
  );
}

export function Inspector({ sim, entity, onClose, onChange }: Props) {
  const e = entity;
  const size = buildingSize(e.kind);
  const title = `${e.x},${e.y} · ${size}×${size}`;

  const recipeGrid = (machine: 'furnace' | 'assembler', current: RecipeId | null, auto?: boolean) => {
    const ids = RECIPE_IDS.filter((id) => RECIPE_DEFS[id].machine === machine);
    return (
      <>
        <div className="row">
          <span className="lab">配方</span>
          <span className="val">{current ? RECIPE_DEFS[current].name : auto ? '自动匹配' : '未设置'}</span>
        </div>
        <div className="slot-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          {ids.map((id) => {
            const def = RECIPE_DEFS[id];
            const on = current === id;
            return (
              <div
                key={id}
                className={`bp-item ${on ? 'on' : ''}`}
                style={{ padding: '5px 6px', marginBottom: 0 }}
                onClick={() => {
                  setRecipe(sim, e, id);
                  onChange();
                }}
              >
                <div className="bname" style={{ fontSize: 11 }}>
                  <ItemIcon item={def.outputs[0].item} size={15} />
                  {def.name}
                </div>
                <div className="bmeta">
                  {def.inputs.map((i) => `${ITEM_DEFS[i.item].short}×${i.count}`).join(' + ')} →{' '}
                  {def.outputs.map((o) => `${ITEM_DEFS[o.item].short}×${o.count}`).join(' + ')}
                </div>
              </div>
            );
          })}
        </div>
        {machine === 'furnace' && (
          <div className="row" style={{ marginTop: 6 }}>
            <button
              className={`btn tiny ${auto ? 'on' : ''}`}
              onClick={() => {
                setRecipe(sim, e, null);
                onChange();
              }}
            >
              自动按原料匹配
            </button>
          </div>
        )}
      </>
    );
  };

  return (
    <section className="panel inspector scroll">
      <div className="panel-head">
        建筑检视
        <span className="muted" style={{ letterSpacing: 0, textTransform: 'none', fontSize: 10 }}>
          {title}
        </span>
        <span className="x" onClick={onClose}>
          ✕
        </span>
      </div>
      <div className="panel-body">
        {e.kind === 'assembler' && (
          <>
            {recipeGrid('assembler', e.recipe)}
            {e.recipe && <Progress v={e.progress / RECIPE_DEFS[e.recipe].time} />}
            <div className="row">
              <span className="lab">输入</span>
            </div>
            <BagChips bag={e.input} cap={16} />
            <div className="row" style={{ marginTop: 6 }}>
              <span className="lab">输出</span>
            </div>
            <BagChips bag={e.output} cap={40} />
            <div className="kv" style={{ marginTop: 6 }}>
              <span>供电</span>
              <span className={e.sat < 0.9 ? 'warn' : 'ok'}>{(e.sat * 100).toFixed(0)}%</span>
            </div>
          </>
        )}
        {e.kind === 'furnace' && (
          <>
            {recipeGrid('furnace', e.recipe, e.autoRecipe)}
            {e.recipe && <Progress v={e.progress / RECIPE_DEFS[e.recipe].time} />}
            <div className="row">
              <span className="lab">输入</span>
            </div>
            <BagChips bag={e.input} cap={16} />
            <div className="row" style={{ marginTop: 6 }}>
              <span className="lab">输出</span>
            </div>
            <BagChips bag={e.output} cap={40} />
            <div className="kv" style={{ marginTop: 6 }}>
              <span>炉温</span>
              <span>{(e.heat * 100).toFixed(0)}%</span>
            </div>
            <div className="kv">
              <span>供电</span>
              <span className={e.sat < 0.9 ? 'warn' : 'ok'}>{(e.sat * 100).toFixed(0)}%</span>
            </div>
          </>
        )}
        {e.kind === 'lab' && (
          <>
            <div className="row">
              <span className="lab">红矩阵</span>
              <span className="val">{bagGet(e.input, 'red-matrix')} / 12</span>
            </div>
            <div className="row">
              <span className="lab">蓝矩阵</span>
              <span className="val">{bagGet(e.input, 'blue-matrix')} / 12</span>
            </div>
            <Progress v={e.progress / 120} label="解析" />
            <div className="kv">
              <span>研究状态</span>
              <span className={sim.research.active ? 'ok' : 'warn'}>{sim.research.active ? '进行中' : '待命'}</span>
            </div>
          </>
        )}
        {e.kind === 'miner' && (
          <>
            <div className="row">
              <span className="lab">矿脉</span>
              <span className="val">
                {(() => {
                  const o = oreUnder(sim, e.x, e.y);
                  return o ? `${o.type} · ${Math.round(o.amount)}` : '无矿';
                })()}
              </span>
            </div>
            <Progress v={e.progress / 60} />
            <div className="row">
              <span className="lab">缓冲</span>
            </div>
            <BagChips bag={e.outBuf} cap={16} />
          </>
        )}
        {e.kind === 'chest' && (
          <>
            <div className="row">
              <span className="lab">容量</span>
              <span className="val">
                {[...e.contents.values()].reduce((a, b) => a + b, 0)} / {e.capacity}
              </span>
            </div>
            <BagChips bag={e.contents} cap={e.capacity} />
          </>
        )}
        {e.kind === 'generator' && (
          <>
            <div className="kv">
              <span>输出</span>
              <span className="ok">{e.output.toFixed(0)} kW</span>
            </div>
            <div className="kv">
              <span>剩余燃料</span>
              <span>{(e.fuelEnergy / 8000).toFixed(1)} 煤</span>
            </div>
            <div className="bar" style={{ marginTop: 4 }}>
              <i style={{ width: `${Math.min(100, (e.fuelEnergy / 40000) * 100)}%` }} />
            </div>
          </>
        )}
        {e.kind === 'solar' && (
          <div className="kv">
            <span>当前输出</span>
            <span className="ok">{e.output.toFixed(0)} kW</span>
          </div>
        )}
        {e.kind === 'battery' && (
          <>
            <div className="kv">
              <span>储能</span>
              <span>{(e.charge / 1000).toFixed(1)} / 20 MJ</span>
            </div>
            <div className="bar" style={{ marginTop: 4 }}>
              <i
                style={{
                  width: `${Math.min(100, (e.charge / 20000) * 100)}%`,
                  background: 'linear-gradient(90deg,#3f7ad6,#8fd0ff)',
                }}
              />
            </div>
            <div className="kv" style={{ marginTop: 4 }}>
              <span>充放电流</span>
              <span>{e.flow >= 0 ? `放电 ${e.flow.toFixed(0)} kW` : `充电 ${(-e.flow).toFixed(0)} kW`}</span>
            </div>
          </>
        )}
        {e.kind === 'splitter' && (
          <>
            <div className="row">
              <span className="lab">过滤</span>
              <span className="val">{e.filter ? ITEM_DEFS[e.filter].name : '无（轮询均分）'}</span>
            </div>
            <div className="chips">
              <span
                className={`chip ${e.filter === null ? 'ghost' : ''}`}
                onClick={() => {
                  e.filter = null;
                  sim.revision += 1;
                  onChange();
                }}
              >
                全部
              </span>
              {(['iron-ore', 'copper-ore', 'coal', 'stone', 'iron-plate', 'copper-plate', 'iron-gear', 'copper-coil'] as ItemId[]).map(
                (item) => (
                  <span
                    key={item}
                    className={`chip ${e.filter === item ? '' : 'ghost'}`}
                    onClick={() => {
                      e.filter = item;
                      sim.revision += 1;
                      onChange();
                    }}
                  >
                    <ItemIcon item={item} size={12} />
                    {ITEM_DEFS[item].short}
                  </span>
                ),
              )}
            </div>
          </>
        )}
        {e.kind === 'inserter' && (
          <>
            <div className="row">
              <span className="lab">手爪</span>
              <span className="val">{e.held ? ITEM_DEFS[e.held].name : '空'}</span>
            </div>
            <Progress v={e.prog} label="摆臂" />
            <div className="row">
              <span className="lab">状态</span>
              <span className="val">{e.state === 'idle' ? '待机' : e.state === 'swing' ? '送料' : '回位'}</span>
            </div>
            <div className="row">
              <span className="lab">过滤</span>
              <span className="val">{e.filter ? ITEM_DEFS[e.filter].name : e.autoFilter ? '自动（配方）' : '无'}</span>
            </div>
          </>
        )}
        {e.kind === 'belt' && (
          <div className="kv">
            <span>带宽</span>
            <span>{e.tier === 2 ? '高速 · 6 格/秒' : '基础 · 3 格/秒'}</span>
          </div>
        )}
        {e.kind === 'ug-belt' && (
          <>
            <div className="kv">
              <span>配对</span>
              <span>{e.link ? `${e.link.x},${e.link.y}` : '未配对'}</span>
            </div>
            <div className="kv">
              <span>角色</span>
              <span>{e.role === 'in' ? '入口' : '出口'}</span>
            </div>
          </>
        )}
        {e.kind === 'pole' && (
          <div className="kv">
            <span>电网</span>
            <span>{e.net >= 0 ? `#${e.net}` : '未接入'}</span>
          </div>
        )}
      </div>
    </section>
  );
}
