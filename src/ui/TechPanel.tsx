import { TECH_DEFS } from '../sim/recipes';
import { recomputeModifiers } from '../sim/machines';
import { type Sim } from '../sim/types';

interface Props {
  sim: Sim;
  onClose(): void;
  onChange(): void;
}

export function TechPanel({ sim, onClose, onChange }: Props) {
  const completed = new Set(sim.research.completed);
  const active = sim.research.active;
  const activeDef = active ? TECH_DEFS.find((t) => t.id === active) : null;

  const setActive = (id: string) => {
    const def = TECH_DEFS.find((t) => t.id === id);
    if (!def || completed.has(id)) return;
    if (!def.requires.every((r) => completed.has(r))) return;
    sim.research.active = id;
    sim.research.invested = 0;
    sim.research.auto = false;
    onChange();
  };

  return (
    <section className="panel tech-panel scroll">
      <div className="panel-head">
        科技树 · 罗盘 {sim.research.completed.length}/{TECH_DEFS.length}
        <span className="muted" style={{ letterSpacing: 0, textTransform: 'none', marginLeft: 8 }}>
          累计研究点 {Math.round(sim.research.points)}
        </span>
        <button
          className={`btn tiny ${sim.research.auto ? 'on' : ''}`}
          style={{ marginLeft: 'auto' }}
          onClick={() => {
            sim.research.auto = !sim.research.auto;
            if (sim.research.auto) sim.research.invested = 0;
            onChange();
          }}
        >
          自动研究
        </button>
        <button
          className="btn tiny"
          onClick={() => {
            sim.research.completed = [];
            sim.research.active = null;
            sim.research.invested = 0;
            sim.research.points = 0;
            recomputeModifiers(sim);
            onChange();
          }}
          title="重置科技进度，便于反复演示"
        >
          重置
        </button>
        <span className="x" onClick={onClose}>
          ✕
        </span>
      </div>
      <div className="panel-body">
        {activeDef && (
          <div className="row" style={{ marginBottom: 10 }}>
            <span className="lab">当前</span>
            <span className="val" style={{ minWidth: 110 }}>
              {activeDef.name}
            </span>
            <div className="bar">
              <i style={{ width: `${Math.min(1, sim.research.invested / activeDef.cost) * 100}%` }} />
            </div>
            <span className="val" style={{ minWidth: 78, textAlign: 'right' }}>
              {Math.round(sim.research.invested)} / {activeDef.cost}
            </span>
          </div>
        )}
        <div className="tech-grid">
          {TECH_DEFS.map((t) => {
            const done = completed.has(t.id);
            const ready = t.requires.every((r) => completed.has(r));
            const isActive = active === t.id;
            return (
              <div
                key={t.id}
                className={`tech ${done ? 'done' : ''} ${isActive ? 'active' : ''} ${ready || done ? '' : 'locked'}`}
                onClick={() => setActive(t.id)}
                title={done ? '已解锁' : ready ? '点击设为当前研究目标' : `需要先完成：${t.requires.join(' / ')}`}
              >
                <div className="tname">
                  <span className="glyph">{t.glyph}</span>
                  {t.name}
                  {done && <span className="ok" style={{ marginLeft: 'auto', fontSize: 11 }}>✓</span>}
                </div>
                <div className="tdesc">{t.desc}</div>
                <div className="tcost">
                  <span>{t.cost} 研究点</span>
                  {!done && !ready && (
                    <span className="warn" style={{ marginLeft: 'auto' }}>
                      前置未解锁
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="muted" style={{ marginTop: 10, lineHeight: 1.6 }}>
          研究点由矩阵研究站消耗红/蓝矩阵获得（红 8 点 / 蓝 12 点）。解锁后立即对全厂生效。
        </div>
      </div>
    </section>
  );
}
