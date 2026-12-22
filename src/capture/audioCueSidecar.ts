import {
  type CompiledTacTimeline,
  evaluateTacAtTime,
  sampleGroundHeight,
} from '../sim/tacDslCompiler';
import type { SceneScriptTimeline } from '../sim/sceneScriptRunner';
import type { TacAttemptBadgeState } from '../components/TacCutsceneOverlay';

export interface AudioCueSidecarMeta {
  scene: string;
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  aspect: '9:16' | '16:9';
  mood: string;
  terrain: string;
}

export interface AudioCueSidecarShot {
  start: number;
  end: number;
  camType: string;
  targetId: string | null;
  distanceM: number;
  fov: number;
  blueprintMode: boolean;
}

export type AudioCueEventType =
  | 'DROP_IN'
  | 'SPAWN'
  | 'LOCK'
  | 'FIRE'
  | 'EVADE'
  | 'IMPACT'
  | 'WRECK'
  | 'PACK_UP'
  | 'SIGNAL_LOST'
  | 'EXPLODE'
  | 'HIT';

export interface AudioCueSidecarEvent {
  t: number;
  type: AudioCueEventType;
  unitId: string | null;
  secondaryId: string | null;
  weapon: string | null;
  speed: number | null;
  damage: number | null;
  camDistanceM: number;
  intensity: number;
}

export interface AudioCueSidecarHud {
  t: number;
  dur: number;
  kind: 'CALLOUT' | 'HUD_STAT' | 'ATTEMPT';
  label: string;
  value: number | null;
  prefix: string | null;
  suffix: string | null;
  unitId: string | null;
}

export interface AudioCueSidecarVo {
  start: number;
  end: number;
  text: string;
  speaker: string | null;
}

export interface AudioCueSidecarSfxHint {
  t: number;
  tag: string;
  gainDb: number;
}

export interface AudioCueSidecar {
  meta: AudioCueSidecarMeta;
  shots: AudioCueSidecarShot[];
  events: AudioCueSidecarEvent[];
  hud: AudioCueSidecarHud[];
  voAndCaptions: AudioCueSidecarVo[];
  sfxHints: AudioCueSidecarSfxHint[];
}

export interface AudioCueBuildOptions {
  aspect: '9:16' | '16:9';
  fps: number;
  width: number;
  height: number;
  moodOverride?: string | null;
  blueprintMode?: boolean;
  attemptBadge?: TacAttemptBadgeState | null;
  attemptBadgeEnabled?: boolean;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const dist3 = (
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Compute inverse-distance foley attenuation gain in dB (clamped [-18, +2] dB). */
function gainDbFromDistanceAndIntensity(camDistanceM: number, intensity: number): number {
  const refDist = 18;
  const distAtt = -10 * Math.log10(Math.max(1, camDistanceM / refDist));
  const intBoost = (Math.max(0.2, Math.min(2, intensity)) - 1) * 4.5;
  return r2(Math.max(-18, Math.min(2, distAtt + intBoost)));
}

function deriveSfxTag(ev: AudioCueSidecarEvent): string {
  switch (ev.type) {
    case 'DROP_IN':
      return 'metallic_drop';
    case 'SPAWN':
      return 'unit_deploy';
    case 'LOCK':
      return 'radar_lock_chirp';
    case 'FIRE': {
      const w = (ev.weapon ?? '').toLowerCase();
      if (w.includes('s400') || w.includes('sam') || w.includes('missile') || w.includes('patriot')) {
        return 'sam_launch';
      }
      if (w.includes('cannon') || w.includes('apfsds') || w.includes('shell') || w.includes('tank')) {
        return 'cannon_thump';
      }
      if (w.includes('rocket') || w.includes('s24')) {
        return 'rocket_whoosh';
      }
      return 'weapon_fire';
    }
    case 'EVADE':
      return 'jet_flyby';
    case 'IMPACT':
      return 'impact_boom';
    case 'EXPLODE':
    case 'WRECK':
      return 'heavy_explosion';
    case 'HIT':
      return 'armor_hit';
    case 'PACK_UP':
      return 'hydraulics_pack';
    case 'SIGNAL_LOST':
      return 'glitch_cut';
    default:
      return 'sfx_generic';
  }
}

export function slugifySceneName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'scene'
  );
}

/** Build a lightweight Batch E2 `<scene>_audio_cue.json` sidecar from a compiled TAC timeline. */
export function buildTacAudioCueSidecar(
  timeline: CompiledTacTimeline,
  opts: AudioCueBuildOptions,
): AudioCueSidecar {
  const aspectRatio = opts.aspect === '16:9' ? 16 / 9 : 9 / 16;
  const blueprintMode = Boolean(opts.blueprintMode);

  const meta: AudioCueSidecarMeta = {
    scene: timeline.sceneId || 'tac_scene',
    durationSec: r2(timeline.durationSec),
    fps: opts.fps,
    width: opts.width,
    height: opts.height,
    aspect: opts.aspect,
    mood: opts.moodOverride ?? timeline.mood,
    terrain: timeline.terrain,
  };

  // Safe cached camera sampler for accurate camDistanceM
  const camAt = (t: number) => {
    const safeT = Math.max(0, Math.min(timeline.durationSec, t));
    const f = evaluateTacAtTime(timeline, safeT, aspectRatio);
    return f.camera;
  };
  const unitPosAt = (id: string | null | undefined, t: number): { x: number; y: number; z: number } => {
    if (!id) return { x: 0, y: 0, z: 0 };
    const safeT = Math.max(0, Math.min(timeline.durationSec, t));
    const f = evaluateTacAtTime(timeline, safeT, aspectRatio);
    const live = f.units[id];
    if (live) return live.pos;
    const sp = timeline.spawnMap[id];
    if (!sp) return { x: 0, y: 0, z: 0 };
    return {
      x: sp.pos.x,
      y: sp.pos.y + sampleGroundHeight(timeline.terrain, sp.pos.x, sp.pos.z),
      z: sp.pos.z,
    };
  };

  // 1) Shots
  const sortedCams = [...timeline.cameras].sort((a, b) => a.t - b.t || a.seq - b.seq);
  const shots: AudioCueSidecarShot[] = sortedCams.map((cam, idx) => {
    const start = r2(cam.t);
    const end = r2(idx + 1 < sortedCams.length ? sortedCams[idx + 1].t : timeline.durationSec);
    const midT = Math.max(0, Math.min(timeline.durationSec, (start + end) * 0.5));
    const evalCam = camAt(midT);
    const targetId = cam.primaryId ?? cam.secondaryId ?? null;
    return {
      start,
      end,
      camType: cam.preset,
      targetId,
      distanceM: r2(dist3(evalCam.pos, evalCam.target)),
      fov: r2(evalCam.fov),
      blueprintMode,
    };
  });

  // 2) Events
  const events: AudioCueSidecarEvent[] = [];

  for (const sp of timeline.spawns) {
    if (sp.team === 'prop') continue;
    const t = r2(sp.spawnAt ?? 0);
    const cam = camAt(t);
    const pos = unitPosAt(sp.id, t);
    events.push({
      t,
      type: 'SPAWN',
      unitId: sp.id,
      secondaryId: null,
      weapon: null,
      speed: null,
      damage: null,
      camDistanceM: r2(dist3(cam.pos, pos)),
      intensity: 0.45,
    });
  }

  for (const lk of timeline.locks) {
    const t = r2(lk.t);
    const cam = camAt(t);
    const pos = unitPosAt(lk.targetId, t);
    events.push({
      t,
      type: 'LOCK',
      unitId: lk.targetId,
      secondaryId: null,
      weapon: null,
      speed: null,
      damage: null,
      camDistanceM: r2(dist3(cam.pos, pos)),
      intensity: 0.6,
    });
  }

  for (const ord of timeline.orders) {
    const t = r2(ord.t);
    const rawKind = String(ord.kind).toUpperCase();
    const mappedType: AudioCueEventType | null =
      ord.kind === 'DROP_IN'
        ? 'DROP_IN'
        : ord.kind === 'EVADE'
          ? 'EVADE'
          : ord.kind === 'FIRE'
            ? 'FIRE'
            : ord.kind === 'HIT'
              ? 'HIT'
              : ord.kind === 'EXPLODE'
                ? 'EXPLODE'
                : rawKind.includes('PACK')
                  ? 'PACK_UP'
                  : rawKind.includes('SIGNAL')
                    ? 'SIGNAL_LOST'
                    : null;
    if (!mappedType) continue;
    const cam = camAt(t);
    const pos = unitPosAt(ord.actorId, t);
    const dmg = ord.damage ?? null;
    const intensity =
      mappedType === 'EXPLODE'
        ? 1.4
        : mappedType === 'DROP_IN'
          ? 1.05
          : mappedType === 'FIRE'
            ? 1.0
            : mappedType === 'SIGNAL_LOST'
              ? 0.9
              : mappedType === 'EVADE'
                ? 0.85
                : mappedType === 'HIT'
                  ? Math.min(1.3, 0.55 + (dmg ?? 25) / 100)
                  : 0.7;
    events.push({
      t,
      type: mappedType,
      unitId: ord.actorId,
      secondaryId: ord.targetId ?? null,
      weapon: ord.weapon ?? ord.gun ?? null,
      speed: ord.speed !== undefined ? r2(ord.speed) : null,
      damage: dmg !== null ? r2(dmg) : null,
      camDistanceM: r2(dist3(cam.pos, pos)),
      intensity: r2(intensity),
    });
  }

  for (const imp of timeline.derivedImpacts) {
    const t = r2(imp.tImpact);
    const cam = camAt(t);
    events.push({
      t,
      type: 'IMPACT',
      unitId: imp.attackerId,
      secondaryId: imp.targetId,
      weapon: imp.weapon || imp.gun || imp.weaponKind,
      speed: r2(imp.speed),
      damage: r2(imp.damage),
      camDistanceM: r2(dist3(cam.pos, imp.impactPos)),
      intensity: r2(Math.min(1.6, 0.85 + imp.damage / 120)),
    });
  }

  for (const [unitId, d] of Object.entries(timeline.unitDestructions)) {
    const t = r2(d.crashGroundAt ?? d.destroyedAt);
    const pos = d.crashGroundPos ?? d.destroyPos;
    const cam = camAt(t);
    events.push({
      t,
      type: 'WRECK',
      unitId,
      secondaryId: null,
      weapon: null,
      speed: null,
      damage: null,
      camDistanceM: r2(dist3(cam.pos, pos)),
      intensity: d.isAirCrash ? 1.35 : 1.15,
    });
  }

  // Emit explicit @<t> SIGNAL_LOST glitch-cut cues
  if (timeline.signalLosts && timeline.signalLosts.length > 0) {
    for (const sig of timeline.signalLosts) {
      const t = r2(sig.t);
      const cam = camAt(t);
      events.push({
        t,
        type: 'SIGNAL_LOST',
        unitId: null,
        secondaryId: null,
        weapon: sig.text,
        speed: null,
        damage: null,
        camDistanceM: r2(dist3(cam.pos, cam.target)),
        intensity: 1.0,
      });
    }
  }

  // Emit SIGNAL_LOST when transitioning into/out of FLIR/NVG glitch-style filters
  for (const flt of timeline.filters) {
    if (flt.mode === 'NONE') continue;
    const t = r2(flt.t);
    const cam = camAt(t);
    events.push({
      t,
      type: 'SIGNAL_LOST',
      unitId: null,
      secondaryId: null,
      weapon: flt.mode,
      speed: null,
      damage: null,
      camDistanceM: r2(dist3(cam.pos, cam.target)),
      intensity: 0.72,
    });
  }

  events.sort((a, b) => a.t - b.t || a.type.localeCompare(b.type));

  // 3) HUD entries (CALLOUT, HUD_STAT, and ATTEMPT badge)
  const hud: AudioCueSidecarHud[] = [];
  for (const co of timeline.callouts) {
    hud.push({
      t: r2(co.t),
      dur: r2(co.dur),
      kind: 'CALLOUT',
      label: co.text,
      value: null,
      prefix: null,
      suffix: null,
      unitId: co.unitId || null,
    });
  }
  for (const hs of timeline.hudStats) {
    if (hs.clear) continue;
    hud.push({
      t: r2(hs.t),
      dur: r2(hs.tickDur || 1.5),
      kind: 'HUD_STAT',
      label: hs.label,
      value: hs.value,
      prefix: hs.prefix || null,
      suffix: hs.suffix || null,
      unitId: null,
    });
  }
  if (opts.attemptBadgeEnabled && opts.attemptBadge) {
    hud.push({
      t: 0,
      dur: r2(timeline.durationSec),
      kind: 'ATTEMPT',
      label: `ATTEMPT ${opts.attemptBadge.attempt} ${opts.attemptBadge.passed ? 'PASS' : 'FAIL'}`,
      value: opts.attemptBadge.attempt,
      prefix: null,
      suffix: opts.attemptBadge.passed ? '✓' : '✕',
      unitId: null,
    });
  }
  hud.sort((a, b) => a.t - b.t || a.kind.localeCompare(b.kind));

  // 4) VO & captions (populated from SceneScript when available; kept empty-clean for pure TAC DSL)
  const voAndCaptions: AudioCueSidecarVo[] = [];

  // 5) SFX hints derived strictly from events
  const sfxHints: AudioCueSidecarSfxHint[] = events.map((ev) => ({
    t: ev.t,
    tag: deriveSfxTag(ev),
    gainDb: gainDbFromDistanceAndIntensity(ev.camDistanceM, ev.intensity),
  }));

  return {
    meta,
    shots,
    events,
    hud,
    voAndCaptions,
    sfxHints,
  };
}

/** Build a lightweight Batch E2 `<scene>_audio_cue.json` sidecar from a SceneScript timeline. */
export function buildScriptAudioCueSidecar(
  scriptTimeline: SceneScriptTimeline,
  opts: AudioCueBuildOptions,
): AudioCueSidecar {
  const meta: AudioCueSidecarMeta = {
    scene: scriptTimeline.script.title || 'scene_script',
    durationSec: r2(scriptTimeline.totalDurationSec),
    fps: opts.fps,
    width: opts.width,
    height: opts.height,
    aspect: opts.aspect,
    mood: opts.moodOverride ?? 'daylight_desert',
    terrain: scriptTimeline.scenes[0]?.resolvedTerrain ?? 'desert_dunes',
  };

  const shots: AudioCueSidecarShot[] = [];
  const events: AudioCueSidecarEvent[] = [];
  const hud: AudioCueSidecarHud[] = [];
  const voAndCaptions: AudioCueSidecarVo[] = [];

  for (const sc of scriptTimeline.scenes) {
    const start = r2(sc.startSec);
    const end = r2(sc.endSec);
    const rawTarget = sc.cameras?.[0]?.target;
    shots.push({
      start,
      end,
      camType: sc.cameras?.[0]?.mode ?? 'wide',
      targetId: typeof rawTarget === 'string' ? rawTarget : null,
      distanceM: 28,
      fov: sc.cameras?.[0]?.fov ?? 44,
      blueprintMode: Boolean(opts.blueprintMode),
    });

    if (sc.voText && sc.voText.trim()) {
      voAndCaptions.push({
        start,
        end,
        text: sc.voText.trim(),
        speaker: null,
      });
    }

    for (const proj of sc.projectiles) {
      events.push({
        t: r2(proj.launchT),
        type: 'FIRE',
        unitId: typeof proj.fromRef === 'string' ? proj.fromRef : null,
        secondaryId: typeof proj.toRef === 'string' ? proj.toRef : null,
        weapon: proj.weapon,
        speed: null,
        damage: null,
        camDistanceM: 26,
        intensity: proj.isMissile ? 1.15 : 0.95,
      });
    }

    for (const imp of sc.impacts) {
      events.push({
        t: r2(imp.t),
        type: imp.type === 'explode' ? 'EXPLODE' : 'IMPACT',
        unitId: typeof imp.posRef === 'string' ? imp.posRef : null,
        secondaryId: null,
        weapon: null,
        speed: null,
        damage: null,
        camDistanceM: 24,
        intensity: imp.type === 'explode' ? 1.35 : 0.95,
      });
    }

    for (const fb of sc.flybys) {
      events.push({
        t: r2(fb.t),
        type: 'EVADE',
        unitId: typeof fb.fromRef === 'string' ? fb.fromRef : null,
        secondaryId: typeof fb.toRef === 'string' ? fb.toRef : null,
        weapon: null,
        speed: null,
        damage: null,
        camDistanceM: 22,
        intensity: 0.9,
      });
    }
  }

  events.sort((a, b) => a.t - b.t || a.type.localeCompare(b.type));

  const sfxHints: AudioCueSidecarSfxHint[] = events.map((ev) => ({
    t: ev.t,
    tag: deriveSfxTag(ev),
    gainDb: gainDbFromDistanceAndIntensity(ev.camDistanceM, ev.intensity),
  }));

  return {
    meta,
    shots,
    events,
    hud,
    voAndCaptions,
    sfxHints,
  };
}

/** Build a minimal Batch E2 `<scene>_audio_cue.json` sidecar for Sandbox mode. */
export function buildSandboxAudioCueSidecar(
  sceneName: string,
  durationSec: number,
  terrain: string,
  opts: AudioCueBuildOptions,
): AudioCueSidecar {
  return {
    meta: {
      scene: sceneName || 'sandbox_battle',
      durationSec: r2(durationSec),
      fps: opts.fps,
      width: opts.width,
      height: opts.height,
      aspect: opts.aspect,
      mood: opts.moodOverride ?? 'daylight_desert',
      terrain,
    },
    shots: [
      {
        start: 0,
        end: r2(durationSec),
        camType: 'SANDBOX_AUTO',
        targetId: null,
        distanceM: 32,
        fov: 44,
        blueprintMode: Boolean(opts.blueprintMode),
      },
    ],
    events: [],
    hud: [],
    voAndCaptions: [],
    sfxHints: [],
  };
}

/** Build a Batch E2 `<scene>_audio_cue.json` sidecar directly from ProductionTab shots & events. */
export function buildProductionAudioCueSidecar(params: {
  scene: string;
  durationSec: number;
  terrain: string;
  aspect: '9:16' | '16:9';
  fps: number;
  width: number;
  height: number;
  mood?: string;
  shots: Array<{
    start: number;
    end: number;
    camType: string;
    targetId?: string | null;
    voText?: string;
    speaker?: string | null;
  }>;
  events: Array<{
    t: number;
    type: string;
    detail?: string;
    intensity?: number;
  }>;
}): AudioCueSidecar {
  const meta: AudioCueSidecarMeta = {
    scene: params.scene || 'production_export',
    durationSec: r2(params.durationSec),
    fps: params.fps,
    width: params.width,
    height: params.height,
    aspect: params.aspect,
    mood: params.mood ?? 'daylight_desert',
    terrain: params.terrain || 'desert_dunes',
  };
  const shots: AudioCueSidecarShot[] = params.shots.map((s) => ({
    start: r2(s.start),
    end: r2(s.end),
    camType: s.camType || 'WIDE',
    targetId: s.targetId ?? null,
    distanceM: 28,
    fov: 44,
    blueprintMode: false,
  }));
  const voAndCaptions: AudioCueSidecarVo[] = params.shots
    .filter((s) => s.voText && s.voText.trim())
    .map((s) => ({
      start: r2(s.start),
      end: r2(s.end),
      text: s.voText!.trim(),
      speaker: s.speaker ?? null,
    }));
  const mapEvtType = (raw: string): AudioCueEventType => {
    const u = raw.toUpperCase();
    if (u.includes('DROP')) return 'DROP_IN';
    if (u.includes('PACK')) return 'PACK_UP';
    if (u.includes('SIGNAL') || u.includes('GLITCH')) return 'SIGNAL_LOST';
    if (u.includes('LOCK')) return 'LOCK';
    if (u.includes('EVADE') || u.includes('FLYBY')) return 'EVADE';
    if (u.includes('WRECK')) return 'WRECK';
    if (u.includes('EXPLODE') || u.includes('BOOM')) return 'EXPLODE';
    if (u.includes('HIT')) return 'HIT';
    if (u.includes('IMPACT')) return 'IMPACT';
    if (u.includes('SPAWN')) return 'SPAWN';
    return 'FIRE';
  };
  const events: AudioCueSidecarEvent[] = params.events
    .map((e) => ({
      t: r2(e.t),
      type: mapEvtType(e.type),
      unitId: null,
      secondaryId: null,
      weapon: e.detail ?? null,
      speed: null,
      damage: null,
      camDistanceM: 24,
      intensity: r2(Math.max(0.2, Math.min(1.6, e.intensity ?? 0.9))),
    }))
    .sort((a, b) => a.t - b.t || a.type.localeCompare(b.type));
  const sfxHints: AudioCueSidecarSfxHint[] = events.map((ev) => ({
    t: ev.t,
    tag: deriveSfxTag(ev),
    gainDb: gainDbFromDistanceAndIntensity(ev.camDistanceM, ev.intensity),
  }));
  return { meta, shots, events, hud: [], voAndCaptions, sfxHints };
}

/** Trigger browser download of `<scene>_audio_cue.json`. */
export function downloadAudioCueSidecar(sidecar: AudioCueSidecar): string {
  const filename = `${slugifySceneName(sidecar.meta.scene)}_audio_cue.json`;
  const json = JSON.stringify(sidecar, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  return filename;
}
