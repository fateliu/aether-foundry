import { PRESETS, type PresetId } from '../presets';
import { dayLabel, fmtEnergy, fmtPower, type HudStats } from './viewmodel';

export type PanelId = 'none' | 'stats' | 'tech' | 'blueprint';

interface Props {
  stats: HudStats;
  presetId: PresetId;
  speed: number;
  paused: boolean;
  soundOn: boolean;
  alt: boolean;
  panel: PanelId;
  onPreset(id: PresetId): void;
  onSpeed(s: number): void;
  onTogglePause(): void;
  onToggleSound(): void;
  onToggleAlt(): void;
  onPanel(p: PanelId): void;
}

export function TopBar(props: Props) {
  const { stats } = props;
  const sat = Math.max(0, Math.min(1, stats.demand > 0 ? stats.supply / stats.demand : 1));
  const satClass = sat < 0.6 ? 'crit' : sat < 0.92 ? 'low' : '';
  const phase = stats.dayPhase;
  const isDay = stats.solarFactor > 0.25;
  const angle = phase * Math.PI * 2;
  const orbX = 50 + Math.cos(angle - Math.PI / 2) * 30;
  const orbY = 50 + Math.sin(angle - Math.PI / 2) * 30;

  return (
    <header className="topbar">
      <div className="brand">
        <b>星核产线</b>
        <span>AETHER FOUNDRY</span>
      </div>

      <div className="stat">
        <span className="k">电网供需</span>
        <span className="v">
          {fmtPower(stats.supply)} / {fmtPower(stats.demand)}
          <em style={{ fontStyle: 'normal', color: sat < 0.9 ? 'var(--amber)' : 'var(--green)' }}>
            {(sat * 100).toFixed(0)}%
          </em>
        </span>
        <div className={`power-bar ${satClass}`}>
          <i style={{ width: `${sat * 100}%` }} />
        </div>
      </div>

      <div className="stat" style={{ minWidth: 96 }}>
        <span className="k">储能</span>
        <span className="v">
          {fmtEnergy(stats.stored)}
          <em style={{ fontStyle: 'normal', color: 'var(--text-dim)' }}>/ {fmtEnergy(stats.capacity)}</em>
        </span>
        <div className="power-bar">
          <i
            style={{
              width: `${stats.capacity > 0 ? (stats.stored / stats.capacity) * 100 : 0}%`,
              background: 'linear-gradient(90deg,#3f7ad6,#8fd0ff)',
            }}
          />
        </div>
      </div>

      <div className="daynight" title={`昼夜：${dayLabel(phase)}`}>
        <svg viewBox="0 0 100 100" width="42" height="42" style={{ position: 'absolute', inset: 0 }}>
          <circle cx="50" cy="50" r="34" fill="none" stroke="rgba(95,227,255,0.16)" strokeDasharray="2 4" />
          <circle cx={orbX} cy={orbY} r="7" fill={isDay ? '#ffcf6a' : '#9fc6ff'} opacity="0.95" />
        </svg>
      </div>
      <div className="stat" style={{ minWidth: 62 }}>
        <span className="k">时段</span>
        <span className="v" style={{ fontSize: 11.5 }}>
          {dayLabel(phase)}
        </span>
        <span className="muted" style={{ fontSize: 9.5 }}>
          光伏 {(stats.solarFactor * 100).toFixed(0)}%
        </span>
      </div>

      <div className="stat" style={{ minWidth: 88 }}>
        <span className="k">科技矩阵 SPM</span>
        <span className="v" style={{ gap: 8 }}>
          <em style={{ fontStyle: 'normal', color: '#ff6b7d' }}>红 {stats.spmRed.toFixed(1)}</em>
          <em style={{ fontStyle: 'normal', color: '#6faeff' }}>蓝 {stats.spmBlue.toFixed(1)}</em>
        </span>
        {stats.tech && (
          <div className="power-bar" style={{ width: 108 }}>
            <i style={{ width: `${stats.tech.progress * 100}%`, background: 'linear-gradient(90deg,#2f7fe0,#8fd0ff)' }} />
          </div>
        )}
      </div>

      <div className="spacer" />

      <div className="seg" title="模拟速度">
        {[1, 2, 4].map((s) => (
          <button key={s} className={props.speed === s && !props.paused ? 'on' : ''} onClick={() => props.onSpeed(s)}>
            {s}×
          </button>
        ))}
        <button className={props.paused ? 'on' : ''} onClick={props.onTogglePause}>
          {props.paused ? '▶' : '❚❚'}
        </button>
      </div>

      <select value={props.presetId} onChange={(e) => props.onPreset(e.target.value as PresetId)} title="切换预设工厂">
        {PRESETS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>

      <button className={`btn ${props.panel === 'stats' ? 'on' : ''}`} onClick={() => props.onPanel('stats')} title="生产统计 (P)">
        统计
      </button>
      <button className={`btn ${props.panel === 'tech' ? 'on' : ''}`} onClick={() => props.onPanel('tech')} title="科技树 (T)">
        科技
      </button>
      <button
        className={`btn ${props.panel === 'blueprint' ? 'on' : ''}`}
        onClick={() => props.onPanel('blueprint')}
        title="蓝图库 (B)"
      >
        蓝图
      </button>
      <button className={`btn ${props.alt ? 'on' : ''}`} onClick={props.onToggleAlt} title="Alt 透视">
        Alt
      </button>
      <button className={`btn ${props.soundOn ? 'on' : ''}`} onClick={props.onToggleSound} title="音效开关">
        {props.soundOn ? '🔊' : '🔇'}
      </button>

      <div className="stat" style={{ minWidth: 74, textAlign: 'right' }}>
        <span className="k">FPS / 物品</span>
        <span className="v" style={{ fontSize: 11.5 }}>
          {stats.fps.toFixed(0)} / {stats.items}
        </span>
        <span className="muted" style={{ fontSize: 9.5 }}>
          {stats.entities} 建筑
        </span>
      </div>
    </header>
  );
}
