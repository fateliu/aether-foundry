import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioEngine } from './audio/audio';
import { Renderer, type RenderOptions } from './render/renderer';
import { SimRunner } from './sim/engine';
import { forceRebuild } from './sim/engine';
import { createPresetSim, presetById, type PresetId } from './presets';
import { officialBlueprints } from './presets/blueprints';
import { extractBlueprint, pasteBlueprint, rotateBlueprint, type Blueprint } from './sim/blueprint';
import { entityAt, removeAt } from './sim/world';
import { BUILDING_DEFS, TECH_BY_ID } from './sim/recipes';
import { rotateDir, type BuildId, type Dir, type Sim } from './sim/types';
import { DRAGGABLE, computeBeltPath, computeGhost, doBuild, type Tool } from './game/buildActions';
import { TopBar, type PanelId } from './ui/TopBar';
import { BuildBar } from './ui/BuildBar';
import { Inspector } from './ui/Inspector';
import { StatsPanel } from './ui/StatsPanel';
import { TechPanel } from './ui/TechPanel';
import { BlueprintPanel } from './ui/BlueprintPanel';
import { readHud, type HudStats } from './ui/viewmodel';

interface Toast {
  id: number;
  text: string;
}

interface InteractionState {
  dragging: boolean;
  panning: boolean;
  startX: number;
  startY: number;
  startTile: { x: number; y: number } | null;
  moved: boolean;
  pointerId: number;
  button: number;
  bpStart: { x: number; y: number } | null;
  bpEnd: { x: number; y: number } | null;
}

const DEFAULT_HUD: HudStats = {
  supply: 0,
  demand: 0,
  satisfaction: 1,
  stored: 0,
  capacity: 0,
  spmRed: 0,
  spmBlue: 0,
  dayPhase: 0.3,
  solarFactor: 0.8,
  fps: 60,
  items: 0,
  entities: 0,
  tick: 0,
  tech: null,
};

const DIR_LABEL = ['北', '东', '南', '西'];

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const runnerRef = useRef<SimRunner | null>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const hudRef = useRef<HudStats>(DEFAULT_HUD);
  const toastSeq = useRef(1);
  const lastTechTick = useRef(-1);

  const [presetId, setPresetId] = useState<PresetId>('main');
  const [hud, setHud] = useState<HudStats>(DEFAULT_HUD);
  const [panel, setPanel] = useState<PanelId>('none');
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [alt, setAlt] = useState(false);
  const [tool, setTool] = useState<Tool>('select');
  const [buildId, setBuildId] = useState<BuildId | null>('belt');
  const [dir, setDir] = useState<Dir>(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [blueprints, setBlueprints] = useState<Blueprint[]>(() => [...officialBlueprints()]);
  const [bpIndex, setBpIndex] = useState(0);
  const [bpRot, setBpRot] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [revision, setRevision] = useState(0);
  const [booting, setBooting] = useState(true);

  /** 当前预设对应的仿真世界 */
  const loaded = useMemo(() => createPresetSim(presetId), [presetId]);
  const sim = loaded.sim;

  const stateRef = useRef({
    tool,
    buildId,
    dir,
    alt,
    panel,
    paused,
    speed,
    bpIndex,
    bpRot,
    blueprints,
    selectedId,
    soundEnabled: soundOn,
  });
  stateRef.current = {
    tool,
    buildId,
    dir,
    alt,
    panel,
    paused,
    speed,
    bpIndex,
    bpRot,
    blueprints,
    selectedId,
    soundEnabled: soundOn,
  };

  const hoverRef = useRef<{ x: number; y: number } | null>(null);
  const dragPathRef = useRef<{ x: number; y: number; dir: Dir }[]>([]);
  const interactionRef = useRef<InteractionState>({
    dragging: false,
    panning: false,
    startX: 0,
    startY: 0,
    startTile: null,
    moved: false,
    pointerId: -1,
    button: 0,
    bpStart: null,
    bpEnd: null,
  });

  const pushToast = useCallback((text: string) => {
    const id = toastSeq.current;
    toastSeq.current += 1;
    setToasts((prev) => [...prev.slice(-3), { id, text }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 2600);
  }, []);

  /** 音频引擎必须在首次用户手势里创建 / 恢复，否则浏览器会拒绝启动 AudioContext */
  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new AudioEngine({ enabled: stateRef.current.soundEnabled });
    }
    audioRef.current.init();
    return audioRef.current;
  }, []);

  useEffect(() => {
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setEnabled(soundOn);
  }, [soundOn]);

  // -----------------------------------------------------------------------
  // 主循环
  // -----------------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new Renderer(canvas, sim);
    rendererRef.current = renderer;
    const runner = new SimRunner(sim);
    runner.speed = stateRef.current.speed;
    runner.paused = stateRef.current.paused;
    runnerRef.current = runner;

    renderer.camera.jumpTo(sim.width / 2, presetId === 'sandbox' ? sim.height / 2 : 46);
    renderer.camera.setZoom(presetId === 'bus' ? 20 : 26);
    setBooting(false);
    lastTechTick.current = -1;

    // 供无头运行态检查脚本读取（正常游玩时无副作用）
    (window as unknown as { __af?: unknown }).__af = { sim, renderer, camera: renderer.camera };

    const opts: RenderOptions = {
      hover: null,
      selected: null,
      alt: false,
      showGrid: true,
      ghosts: [],
      blueprint: null,
      dragPath: [],
      paused: false,
    };

    let raf = 0;
    let last = performance.now();
    let hudTimer = 0;
    let miniTimer = 0;
    let fxTimer = 0;
    let fps = 60;

    const frame = (now: number) => {
      const dtRaw = (now - last) / 1000;
      last = now;
      const dt = Math.min(0.1, dtRaw);
      fps = fps * 0.92 + (1 / Math.max(0.001, dtRaw)) * 0.08;

      const st = stateRef.current;
      const r = runnerRef.current;
      if (r) {
        r.speed = st.speed;
        r.paused = st.paused;
        r.update(dt);
      }

      renderer.camera.clampToBounds(sim.width, sim.height);
      renderer.camera.update(dt);

      fxTimer += dt;
      if (fxTimer > 0.05) {
        fxTimer = 0;
        spawnAmbient(renderer, sim, dt);
      }

      const it = interactionRef.current;
      const ghost = computeGhost(sim, st, hoverRef.current, { start: it.bpStart, end: it.bpEnd });
      opts.hover = hoverRef.current;
      opts.selected = st.selectedId !== null ? sim.entities.get(st.selectedId) ?? null : null;
      opts.alt = st.alt;
      opts.ghosts = ghost.ghosts;
      opts.blueprint = ghost.blueprint;
      opts.dragPath = dragPathRef.current.length > 0 ? dragPathRef.current : ghost.dragPath;
      opts.showGrid = renderer.camera.zoom > 22;
      opts.paused = st.paused;
      renderer.render(dt, opts);

      // 小地图 4Hz（建筑基本不动，没必要每帧重绘）
      miniTimer += dt;
      if (minimapRef.current && miniTimer > 0.25) {
        miniTimer = 0;
        renderer.drawMinimap(minimapRef.current);
      }

      // HUD 刷新
      hudTimer += dt;
      if (hudTimer > 0.12) {
        hudTimer = 0;
        const next = readHud(sim, fps);
        const prev = hudRef.current;
        const changed =
          Math.abs(next.supply - prev.supply) > 0.5 ||
          Math.abs(next.demand - prev.demand) > 0.5 ||
          Math.abs(next.items - prev.items) > 1 ||
          Math.abs(next.fps - prev.fps) > 0.5 ||
          next.entities !== prev.entities ||
          next.tech?.progress !== prev.tech?.progress ||
          next.spmRed !== prev.spmRed ||
          next.spmBlue !== prev.spmBlue;
        hudRef.current = next;
        if (changed) setHud(next);

        if (sim.research.lastCompletedId && sim.research.lastCompletedTick !== lastTechTick.current) {
          lastTechTick.current = sim.research.lastCompletedTick;
          const def = TECH_BY_ID[sim.research.lastCompletedId];
          if (def) {
            pushToast(`科技解锁：${def.name}`);
            audioRef.current?.play('tech');
          }
        }
      }

      if (audioRef.current) {
        audioRef.current.setFactoryHum(Math.min(1, sim.metrics.satisfaction), Math.min(1, sim.metrics.itemCount / 2200));
        audioRef.current.setWind(renderer.night);
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [loaded, sim, presetId, pushToast]);

  // -----------------------------------------------------------------------
  // 交互
  // -----------------------------------------------------------------------
  const screenTile = useCallback((clientX: number, clientY: number) => {
    const renderer = rendererRef.current;
    const canvas = canvasRef.current;
    if (!renderer || !canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const w = renderer.camera.screenToWorld(clientX - rect.left, clientY - rect.top);
    return { x: Math.floor(w.x), y: Math.floor(w.y) };
  }, []);

  const onPointerDown = useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      ensureAudio().play('click');
      const tile = screenTile(ev.clientX, ev.clientY);
      hoverRef.current = tile;
      const it = interactionRef.current;
      it.dragging = true;
      it.moved = false;
      it.pointerId = ev.pointerId;
      it.button = ev.button;
      it.startX = ev.clientX;
      it.startY = ev.clientY;
      it.startTile = tile;
      it.panning = ev.button === 1; // 中键立即平移；右键按下先不判定，拖动后才变平移
      dragPathRef.current = [];
      (ev.target as HTMLCanvasElement).setPointerCapture(ev.pointerId);

      if (ev.button === 0 && stateRef.current.tool === 'bpSelect') {
        it.bpStart = tile;
        it.bpEnd = tile;
      }
    },
    [screenTile, ensureAudio],
  );

  const onPointerMove = useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const tile = screenTile(ev.clientX, ev.clientY);
      hoverRef.current = tile;
      const it = interactionRef.current;
      const renderer = rendererRef.current;
      if (!renderer) return;
      if (Math.abs(ev.clientX - it.startX) + Math.abs(ev.clientY - it.startY) > 3) it.moved = true;
      if (it.dragging && it.button >= 1 && it.moved) it.panning = true;
      if (it.dragging && it.panning) renderer.camera.panScreen(ev.movementX, ev.movementY);

      const st = stateRef.current;
      if (it.dragging && st.tool === 'bpSelect' && it.bpStart) it.bpEnd = tile;
      if (it.button === 0 && it.dragging && st.tool === 'build' && it.startTile && st.buildId && DRAGGABLE.has(st.buildId)) {
        dragPathRef.current = computeBeltPath(it.startTile, tile);
      }
    },
    [screenTile],
  );

  const onPointerUp = useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const it = interactionRef.current;
      const st = stateRef.current;
      const tile = it.startTile ?? screenTile(ev.clientX, ev.clientY);
      it.dragging = false;
      const wasPan = it.panning;
      it.panning = false;

      if (ev.button === 2 && !it.moved && !wasPan) {
        const e = entityAt(sim, tile.x, tile.y);
        if (e) {
          removeAt(sim, tile.x, tile.y);
          forceRebuild(sim);
          audioRef.current?.play('remove');
          setRevision((v) => v + 1);
          setSelectedId(null);
        }
        return;
      }
      if (wasPan) return;

      // 建造（含拖拽连铺）
      if (st.tool === 'build' && st.buildId) {
        if (it.moved && DRAGGABLE.has(st.buildId) && it.startTile) {
          const path = dragPathRef.current.length > 1 ? dragPathRef.current : computeBeltPath(it.startTile, tile);
          let placed = 0;
          for (const p of path) if (doBuild(sim, st.buildId, p.x, p.y, p.dir)) placed += 1;
          dragPathRef.current = [];
          if (placed > 0) {
            audioRef.current?.play('place');
            setRevision((v) => v + 1);
            forceRebuild(sim);
          } else {
            audioRef.current?.play('error');
          }
          return;
        }
        const ok = doBuild(sim, st.buildId, tile.x, tile.y, st.dir);
        dragPathRef.current = [];
        if (ok) {
          audioRef.current?.play('place');
          setRevision((v) => v + 1);
          forceRebuild(sim);
        } else {
          audioRef.current?.play('error');
        }
        return;
      }

      if (st.tool === 'bpSelect' && it.bpStart && it.bpEnd) {
        const bp = extractBlueprint(
          sim,
          it.bpStart.x,
          it.bpStart.y,
          it.bpEnd.x,
          it.bpEnd.y,
          `选区蓝图 ${st.blueprints.length + 1}`,
        );
        if (bp.items.length === 0) {
          pushToast('选区里没有建筑');
        } else {
          setBlueprints((prev) => [...prev, bp]);
          setBpIndex(st.blueprints.length);
          pushToast(`已保存蓝图：${bp.name}（${bp.items.length} 个建筑）`);
          audioRef.current?.play('blueprint');
        }
        it.bpStart = null;
        it.bpEnd = null;
        setTool('select');
        return;
      }

      if (st.tool === 'remove') {
        const e = entityAt(sim, tile.x, tile.y);
        if (e) {
          removeAt(sim, tile.x, tile.y);
          forceRebuild(sim);
          audioRef.current?.play('remove');
          setRevision((v) => v + 1);
          setSelectedId(null);
        }
        return;
      }

      if (st.tool === 'bpPaste') {
        const base = st.blueprints[st.bpIndex];
        if (!base) return;
        const bp = rotateBlueprint(base, st.bpRot);
        const res = pasteBlueprint(sim, bp, tile.x, tile.y);
        if (res.placed > 0) {
          pushToast(`已放置 ${res.placed} 个建筑${res.failed > 0 ? `，${res.failed} 个位置冲突` : ''}`);
          audioRef.current?.play('blueprint');
          setRevision((v) => v + 1);
          forceRebuild(sim);
        } else {
          pushToast('该位置无法放置（空间不足）');
          audioRef.current?.play('error');
        }
        return;
      }

      const e = entityAt(sim, tile.x, tile.y);
      setSelectedId(e ? e.id : null);
      if (e) audioRef.current?.play('click');
    },
    [pushToast, screenTile, sim],
  );

  const onWheel = useCallback((ev: React.WheelEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const rect = renderer.canvas.getBoundingClientRect();
    renderer.camera.zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, ev.deltaY);
  }, []);

  const onContextMenu = useCallback((ev: React.MouseEvent) => {
    ev.preventDefault();
  }, []);

  // -----------------------------------------------------------------------
  // 键盘
  // -----------------------------------------------------------------------
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
      const st = stateRef.current;
      const digit = Number(ev.key);
      if (digit >= 1 && digit <= 9) {
        const order: BuildId[] = [
          'belt',
          'fast-belt',
          'ug-belt',
          'splitter',
          'inserter',
          'fast-inserter',
          'chest',
          'miner',
          'furnace',
        ];
        const id = order[digit - 1];
        if (id) {
          const locked =
            (id === 'fast-belt' && !sim.modifiers.fastBeltUnlocked) ||
            (id === 'fast-inserter' && !sim.modifiers.fastInserterUnlocked);
          if (locked) {
            pushToast('该建筑需要科技解锁');
            return;
          }
          setBuildId(id);
          setTool('build');
          setDir(1);
        }
        return;
      }
      switch (ev.key.toLowerCase()) {
        case 'r':
          if (st.tool === 'bpPaste') setBpRot((v) => (v + 1) % 4);
          else setDir((d) => rotateDir(d, 1));
          audioRef.current?.play('rotate');
          ev.preventDefault();
          break;
        case 'q': {
          const tile = hoverRef.current;
          if (!tile) break;
          const e = entityAt(sim, tile.x, tile.y);
          if (e) {
            setBuildId(e.kind);
            setTool('build');
            setDir(e.dir);
            pushToast(`吸取：${BUILDING_DEFS[e.kind].name}`);
          }
          break;
        }
        case 'x':
          setTool('remove');
          break;
        case ' ':
          ev.preventDefault();
          setPaused((p) => !p);
          break;
        case 'alt':
          ev.preventDefault();
          setAlt((a) => !a);
          break;
        case 'p':
          setPanel((p) => (p === 'stats' ? 'none' : 'stats'));
          break;
        case 't':
          setPanel((p) => (p === 'tech' ? 'none' : 'tech'));
          break;
        case 'b':
          setPanel((p) => (p === 'blueprint' ? 'none' : 'blueprint'));
          setTool((t) => (t === 'select' ? 'bpPaste' : 'select'));
          break;
        case 'escape':
          setTool('select');
          setPanel('none');
          setSelectedId(null);
          break;
        case 'w':
        case 'a':
        case 's':
        case 'd': {
          const renderer = rendererRef.current;
          if (!renderer) break;
          const move = ev.shiftKey ? 12 : 3;
          const map: Record<string, [number, number]> = { w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] };
          const [dx, dy] = map[ev.key.toLowerCase()];
          renderer.camera.centerOn(renderer.camera.x + dx * move, renderer.camera.y + dy * move);
          break;
        }
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pushToast, sim]);

  useEffect(() => {
    const onResize = () => rendererRef.current?.resize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (panel === 'blueprint') setTool('bpPaste');
    else if (tool === 'bpPaste' || tool === 'bpSelect') setTool('select');
    // 只在面板开关时同步工具，避免与键盘交互打架
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel]);

  const selected = selectedId !== null ? sim.entities.get(selectedId) ?? null : null;
  const preset = presetById(presetId);
  const toolLabel =
    tool === 'build'
      ? `建造 ${buildId ? BUILDING_DEFS[buildId].name : ''}（朝向 ${DIR_LABEL[dir]}）`
      : tool === 'remove'
        ? '拆除'
        : tool === 'bpPaste'
          ? '蓝图放置'
          : tool === 'bpSelect'
            ? '框选复制'
            : '选择';

  return (
    <div className="app">
      <div className="stage">
        <canvas
          ref={canvasRef}
          className="world"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          onContextMenu={onContextMenu}
        />
      </div>

      {booting && <div className="loading">正在点炉 · BUILDING THE FOUNDRY</div>}

      <TopBar
        stats={hud}
        presetId={presetId}
        speed={speed}
        paused={paused}
        soundOn={soundOn}
        alt={alt}
        panel={panel}
        onPreset={(id) => {
          setPresetId(id);
          setSelectedId(null);
          setPanel('none');
          pushToast(`已加载：${presetById(id).name}`);
        }}
        onSpeed={setSpeed}
        onTogglePause={() => setPaused((p) => !p)}
        onToggleSound={() => setSoundOn((s) => !s)}
        onToggleAlt={() => setAlt((a) => !a)}
        onPanel={(p) => setPanel((cur) => (cur === p ? 'none' : p))}
      />

      <BuildBar
        selected={tool === 'build' ? buildId : null}
        fastBeltUnlocked={sim.modifiers.fastBeltUnlocked}
        fastInserterUnlocked={sim.modifiers.fastInserterUnlocked}
        onSelect={(b) => {
          setBuildId(b);
          setTool(b ? 'build' : 'select');
        }}
        onRemove={() => setTool('remove')}
      />

      {selected && (
        <Inspector
          sim={sim}
          entity={selected}
          onClose={() => setSelectedId(null)}
          onChange={() => setRevision((v) => v + 1)}
        />
      )}

      {panel === 'stats' && <StatsPanel sim={sim} onClose={() => setPanel('none')} />}
      {panel === 'tech' && (
        <TechPanel sim={sim} onClose={() => setPanel('none')} onChange={() => setRevision((v) => v + 1)} />
      )}
      {panel === 'blueprint' && (
        <BlueprintPanel
          blueprints={blueprints}
          selected={bpIndex}
          selecting={tool === 'bpSelect'}
          onSelect={(i) => {
            setBpIndex(i);
            setTool('bpPaste');
          }}
          onClose={() => setPanel('none')}
          onStartSelect={() => {
            setTool('bpSelect');
            setPanel('none');
            pushToast('按住左键拖出矩形区域');
          }}
          onRotate={() => setBpRot((v) => (v + 1) % 4)}
          onDelete={(i) => {
            setBlueprints((prev) => prev.filter((_, k) => k !== i));
            setBpIndex(0);
          }}
          onAdd={(bp) => {
            setBlueprints((prev) => [...prev, bp]);
            setBpIndex(blueprints.length);
            setTool('bpPaste');
          }}
          onToast={pushToast}
        />
      )}

      <div className="help">
        <div>
          <b>拖拽</b> 平移 · <b>滚轮</b> 缩放 · <b>WASD</b> 移动视角
        </div>
        <div>
          <b>1-9</b> 选建筑 · <b>R</b> 旋转 · <b>Q</b> 吸取 · <b>X</b>/右键 拆除
        </div>
        <div>
          <b>Space</b> 暂停 · <b>Alt</b> 透视 · <b>P</b> 统计 · <b>T</b> 科技 · <b>B</b> 蓝图
        </div>
        <div className="hint">
          {preset.desc}
          <br />
          当前工具：{toolLabel}
        </div>
      </div>

      <div
        className="minimap"
        onClick={(ev) => {
          const renderer = rendererRef.current;
          if (!renderer || !minimapRef.current) return;
          const rect = minimapRef.current.getBoundingClientRect();
          const fx = (ev.clientX - rect.left) / rect.width;
          const fy = (ev.clientY - rect.top) / rect.height;
          renderer.camera.centerOn(fx * sim.width, fy * sim.height);
        }}
      >
        <canvas ref={minimapRef} width={172} height={172} />
        <span className="tag">SECTOR MAP</span>
      </div>

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>
      <div style={{ display: 'none' }}>{revision}</div>
    </div>
  );
}

/** 根据仿真状态生成环境粒子（火星 / 青烟 / 研究脉冲 / 电弧） */
function spawnAmbient(renderer: Renderer, sim: Sim, dt: number): void {
  const r = renderer.camera.visibleRect(sim.width, sim.height);
  const k = Math.min(3, Math.max(0.35, dt * 60));
  for (const e of sim.entities.values()) {
    if (e.x + 3 < r.x0 || e.x > r.x1 || e.y + 3 < r.y0 || e.y > r.y1) continue;
    if (e.kind === 'furnace') {
      if (e.heat > 0.5 && Math.random() < 0.14 * k) {
        renderer.effects.spawnSpark(e.x + 1 + (Math.random() - 0.5) * 0.5, e.y + 1.6, e.heat);
      }
    } else if (e.kind === 'generator') {
      if (e.output > 1 && Math.random() < 0.1 * k) renderer.effects.spawnSmoke(e.x + 1.5, e.y + 0.4);
    } else if (e.kind === 'lab') {
      if (e.pulse > 0.9 && Math.random() < 0.4 * k) {
        renderer.effects.spawnResearch(
          e.x + 1,
          e.y + 1,
          sim.research.active ? 'rgba(120,235,255,0.9)' : 'rgba(160,160,180,0.6)',
        );
      }
    } else if (e.kind === 'assembler') {
      if (e.active && e.sat < 0.6 && Math.random() < 0.02 * k) renderer.effects.spawnArc(e.x + 1.5, e.y + 0.3);
    }
  }
}
