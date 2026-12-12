import { BUILDING_DEFS } from '../sim/recipes';
import { type BuildId } from '../sim/types';
import { BuildIcon } from './icons';

export const BUILD_ORDER: BuildId[] = [
  'belt',
  'fast-belt',
  'ug-belt',
  'splitter',
  'inserter',
  'fast-inserter',
  'chest',
  'miner',
  'furnace',
  'assembler',
  'lab',
  'generator',
  'solar',
  'battery',
  'pole',
];

interface Props {
  selected: BuildId | null;
  fastBeltUnlocked: boolean;
  fastInserterUnlocked: boolean;
  onSelect(b: BuildId | null): void;
  onRemove(): void;
}

export function BuildBar({ selected, fastBeltUnlocked, fastInserterUnlocked, onSelect, onRemove }: Props) {
  return (
    <div className="bottombar">
      {BUILD_ORDER.map((id, i) => {
        const locked = (id === 'fast-belt' && !fastBeltUnlocked) || (id === 'fast-inserter' && !fastInserterUnlocked);
        const def = BUILDING_DEFS[id];
        return (
          <div
            key={id}
            className={`slot ${selected === id ? 'on' : ''} ${locked ? 'locked' : ''}`}
            onClick={() => {
              if (locked) return;
              onSelect(selected === id ? null : id);
            }}
            title={`${def.name} · ${def.desc}${locked ? '（需要科技解锁）' : ''}`}
          >
            {i < 9 && <span className="key">{i + 1}</span>}
            <BuildIcon build={id} size={28} />
            <span className="name">{def.short}</span>
          </div>
        );
      })}
      <div className="slot" onClick={onRemove} title="拆除工具 (X)">
        <span style={{ fontSize: 20, color: 'var(--red)', lineHeight: 1 }}>✕</span>
        <span className="name">拆除</span>
      </div>
    </div>
  );
}
