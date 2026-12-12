import { useState } from 'react';
import { blueprintCost, serializeBlueprint, deserializeBlueprint, type Blueprint } from '../sim/blueprint';
import { BUILDING_DEFS } from '../sim/recipes';
import { BuildIcon } from './icons';

interface Props {
  blueprints: Blueprint[];
  selected: number;
  /** 是否处于"框选复制"状态 */
  selecting: boolean;
  onSelect(i: number): void;
  onClose(): void;
  onStartSelect(): void;
  onRotate(): void;
  onDelete(i: number): void;
  onAdd(bp: Blueprint): void;
  onToast(msg: string): void;
}

export function BlueprintPanel(props: Props) {
  const [json, setJson] = useState('');
  const bp = props.blueprints[props.selected];

  return (
    <section className="panel bp-panel scroll">
      <div className="panel-head">
        蓝图库
        <span className="x" onClick={props.onClose}>
          ✕
        </span>
      </div>
      <div className="panel-body">
        <div className="row" style={{ gap: 4 }}>
          <button className={`btn tiny ${props.selecting ? 'on' : ''}`} onClick={props.onStartSelect}>
            框选复制
          </button>
          <button className="btn tiny" onClick={props.onRotate} title="旋转选中蓝图 (R)">
            旋转 90°
          </button>
          {bp && (
            <button className="btn tiny" onClick={() => props.onDelete(props.selected)} style={{ color: 'var(--red)' }}>
              删除
            </button>
          )}
        </div>

        <div style={{ marginTop: 8 }}>
          {props.blueprints.map((b, i) => {
            const cost = blueprintCost(b);
            return (
              <div key={`${b.name}-${i}`} className={`bp-item ${i === props.selected ? 'on' : ''}`} onClick={() => props.onSelect(i)}>
                <div className="bname">
                  {b.name}
                  <span className="muted" style={{ marginLeft: 'auto' }}>
                    {b.w}×{b.h}
                  </span>
                </div>
                <div className="bmeta">
                  {b.items.length} 个建筑 ·{' '}
                  {[...cost.entries()]
                    .slice(0, 4)
                    .map(([k, n]) => `${BUILDING_DEFS[k].short}×${n}`)
                    .join(' ')}
                </div>
              </div>
            );
          })}
        </div>

        {bp && (
          <>
            <div className="muted" style={{ margin: '8px 0 4px' }}>
              预览（{bp.w}×{bp.h}）：
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.min(bp.w, 12)}, 1fr)`,
                gap: 1,
                background: 'rgba(0,0,0,0.35)',
                padding: 3,
                borderRadius: 6,
                marginBottom: 6,
              }}
            >
              {bp.items.slice(0, 144).map((it, i) => (
                <div
                  key={i}
                  style={{
                    aspectRatio: '1',
                    display: 'grid',
                    placeItems: 'center',
                    background: 'rgba(95,227,255,0.06)',
                    borderRadius: 2,
                  }}
                  title={BUILDING_DEFS[it.build].name}
                >
                  <BuildIcon build={it.build} size={14} />
                </div>
              ))}
            </div>
          </>
        )}

        <div className="row" style={{ marginTop: 8, gap: 4 }}>
          <button
            className="btn tiny"
            onClick={() => {
              if (!bp) return;
              const text = serializeBlueprint(bp);
              setJson(text);
              if (navigator.clipboard) {
                navigator.clipboard.writeText(text).then(
                  () => props.onToast('蓝图 JSON 已复制到剪贴板'),
                  () => props.onToast('已生成 JSON，请手动复制'),
                );
              } else {
                props.onToast('已生成 JSON');
              }
            }}
          >
            导出 JSON
          </button>
          <button
            className="btn tiny"
            onClick={() => {
              const parsed = deserializeBlueprint(json);
              if (!parsed) {
                props.onToast('JSON 解析失败');
                return;
              }
              props.onAdd(parsed);
              props.onToast(`已导入蓝图「${parsed.name}」`);
            }}
          >
            导入
          </button>
        </div>
        <textarea
          value={json}
          onChange={(e) => setJson(e.target.value)}
          placeholder="在此粘贴蓝图 JSON 后点击「导入」"
          spellCheck={false}
          style={{
            width: '100%',
            height: 74,
            marginTop: 6,
            background: 'rgba(0,0,0,0.4)',
            border: '1px solid var(--line)',
            borderRadius: 6,
            color: 'var(--text)',
            fontFamily: 'var(--mono)',
            fontSize: 10,
            padding: 6,
            resize: 'none',
          }}
        />
        <div className="muted" style={{ marginTop: 6, lineHeight: 1.6 }}>
          选择蓝图后在地图上点击即可放置，<b>R</b> 旋转虚影。框选复制：按住左键拖出矩形。
        </div>
      </div>
    </section>
  );
}
