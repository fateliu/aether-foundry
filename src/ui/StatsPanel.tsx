import { useMemo, useState } from 'react';
import { ITEM_DEFS, ITEM_IDS } from '../sim/recipes';
import { type ItemId, type Sim } from '../sim/types';
import { LineChart } from './Charts';
import { ItemIcon } from './icons';
import { fmtEnergy, fmtPower } from './viewmodel';

interface Props {
  sim: Sim;
  onClose(): void;
}

type Window = 60 | 300;

export function StatsPanel({ sim, onClose }: Props) {
  const [win, setWin] = useState<Window>(60);
  const [item, setItem] = useState<ItemId>('red-matrix');

  const buckets = sim.stats.buckets;
  const closed = Math.max(0, buckets.length - 1);
  const span = Math.min(win, closed);
  const step = Math.max(1, Math.floor(span / 120));

  const powerSeries = useMemo(() => {
    const sup: number[] = [];
    const dem: number[] = [];
    const sto: number[] = [];
    for (let i = Math.max(0, closed - span); i < closed; i += step) {
      const b = buckets[i];
      if (!b) continue;
      sup.push(b.supply);
      dem.push(b.demand);
      sto.push(b.stored / 200);
    }
    return { sup, dem, sto };
  }, [buckets, closed, span, step]);

  const itemSeries = useMemo(() => {
    const prod: number[] = [];
    const cons: number[] = [];
    for (let i = Math.max(0, closed - span); i < closed; i += step) {
      const b = buckets[i];
      if (!b) continue;
      prod.push((b.produced.get(item) ?? 0) * (60 / step));
      cons.push((b.consumed.get(item) ?? 0) * (60 / step));
    }
    return { prod, cons };
  }, [buckets, closed, span, step, item]);

  const rateOf = (id: ItemId) => {
    const r = win === 60 ? sim.stats.rates1m.get(id) : sim.stats.rates5m.get(id);
    return r ?? { produced: 0, consumed: 0 };
  };

  const rows = ITEM_IDS.map((id) => ({ id, ...rateOf(id) }))
    .filter((r) => r.produced > 0.05 || r.consumed > 0.05)
    .sort((a, b) => b.produced - a.produced);

  return (
    <section className="panel stats-panel scroll">
      <div className="panel-head">
        生产统计
        <div className="seg" style={{ marginLeft: 'auto', scale: '0.9' }}>
          <button className={win === 60 ? 'on' : ''} onClick={() => setWin(60)}>
            1m
          </button>
          <button className={win === 300 ? 'on' : ''} onClick={() => setWin(300)}>
            5m
          </button>
        </div>
        <span className="x" onClick={onClose}>
          ✕
        </span>
      </div>
      <div className="panel-body">
        <div className="muted" style={{ marginBottom: 4 }}>
          电网供给 / 需求 / 储能（÷200）
        </div>
        <LineChart
          height={110}
          unit=""
          series={[
            { label: '供给', color: '#5fe3ff', values: powerSeries.sup },
            { label: '需求', color: '#ffb84d', values: powerSeries.dem, dashed: true },
            { label: '储能', color: '#9d7bff', values: powerSeries.sto },
          ]}
          xLabels={[`-${span}s`, `-${Math.round(span / 2)}s`, '现在']}
        />
        <div className="kv" style={{ marginTop: 2 }}>
          <span>当前</span>
          <span>
            {fmtPower(sim.metrics.supply)} / {fmtPower(sim.metrics.demand)} · 储能{' '}
            {fmtEnergy(sim.metrics.stored)}
          </span>
        </div>

        <div className="row" style={{ marginTop: 10, marginBottom: 3 }}>
          <span className="lab" style={{ minWidth: 44 }}>
            物品曲线
          </span>
          <select value={item} onChange={(e) => setItem(e.target.value as ItemId)} style={{ flex: 1 }}>
            {ITEM_IDS.map((id) => (
              <option key={id} value={id}>
                {ITEM_DEFS[id].name}
              </option>
            ))}
          </select>
        </div>
        <LineChart
          height={104}
          unit="/m"
          series={[
            { label: '产出', color: '#4ef0a0', values: itemSeries.prod },
            { label: '消耗', color: '#ff6b7d', values: itemSeries.cons, dashed: true },
          ]}
          xLabels={[`-${span}s`, `-${Math.round(span / 2)}s`, '现在']}
        />

        <div className="muted" style={{ margin: '8px 0 3px' }}>
          各物品速率（items/min，{win === 60 ? '1 分钟' : '5 分钟'}窗口）
        </div>
        <div style={{ maxHeight: 190, overflowY: 'auto' }} className="scroll">
          {rows.length === 0 && <div className="muted">暂无产出</div>}
          {rows.map((r) => (
            <div
              key={r.id}
              className="kv"
              style={{ cursor: 'pointer', padding: '2px 4px', borderRadius: 4 }}
              onClick={() => setItem(r.id)}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <ItemIcon item={r.id} size={13} />
                {ITEM_DEFS[r.id].name}
              </span>
              <span>
                <b style={{ color: '#4ef0a0' }}>{r.produced.toFixed(1)}</b>
                <span style={{ color: 'var(--text-dim)' }}> / </span>
                <b style={{ color: '#ff6b7d' }}>{r.consumed.toFixed(1)}</b>
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
