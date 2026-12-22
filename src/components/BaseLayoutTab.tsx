import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { resolveRealWorldSizeSpec } from '../sim/glbHeroLoader';
import { isAirborneAssetName } from '../sim/tacDslCompiler';

export type CardinalDir = 'N' | 'E' | 'S' | 'W';
export type StampBrushAsset = 'chain_link_fence' | 'concrete_t_wall';
export type PlacementCategoryId = 'air' | 'armor' | 'ad' | 'structures' | 'props';
export type GhostPlacementState = 'valid' | 'nesting' | 'invalid';

interface CatalogItem {
  asset: string;
  label: string;
  prefix: string;
  team: 'blue' | 'red' | 'prop';
  category: PlacementCategoryId;
}

const PLACEMENT_CATEGORIES: { id: PlacementCategoryId; label: string; items: CatalogItem[] }[] = [
  {
    id: 'air',
    label: 'Jets/Air',
    items: [
      { asset: 'f16_lowpoly', label: 'F-16', prefix: 'F16', team: 'blue', category: 'air' },
      { asset: 'dassault_rafale', label: 'Rafale', prefix: 'RAF', team: 'blue', category: 'air' },
      { asset: 'j_20_model', label: 'J-20', prefix: 'J20', team: 'red', category: 'air' },
      { asset: 'ac130u_gunship', label: 'AC-130U', prefix: 'AC130', team: 'blue', category: 'air' },
      { asset: 'fpv_drone', label: 'FPV Drone', prefix: 'DRN', team: 'blue', category: 'air' },
      { asset: 'parked_jet', label: 'Parked Jet', prefix: 'PJET', team: 'blue', category: 'air' },
    ],
  },
  {
    id: 'armor',
    label: 'Armor/Ground',
    items: [
      { asset: 't90_tank', label: 'T-90 Tank', prefix: 'T90', team: 'red', category: 'armor' },
      { asset: 'sherman_tank', label: 'Sherman', prefix: 'SHM', team: 'blue', category: 'armor' },
      { asset: 'bradley', label: 'Bradley IFV', prefix: 'BRAD', team: 'blue', category: 'armor' },
      { asset: 'apc', label: 'APC', prefix: 'APC', team: 'blue', category: 'armor' },
      { asset: 'artillery_gun_from_fps_creator_classic', label: 'Artillery', prefix: 'ART', team: 'blue', category: 'armor' },
    ],
  },
  {
    id: 'ad',
    label: 'Air Defense',
    items: [
      { asset: 's400_tel', label: 'S-400 TEL', prefix: 'S400', team: 'red', category: 'ad' },
      { asset: 'patriot', label: 'Patriot', prefix: 'PAT', team: 'blue', category: 'ad' },
      { asset: 'ciws', label: 'CIWS', prefix: 'CIWS', team: 'blue', category: 'ad' },
      { asset: 'flak_88', label: 'Flak 88', prefix: 'FLAK', team: 'red', category: 'ad' },
      { asset: 'radome', label: 'Radome', prefix: 'RAD', team: 'blue', category: 'ad' },
    ],
  },
  {
    id: 'structures',
    label: 'Structures/Walls',
    items: [
      { asset: 'hangar_shelter', label: 'HAS Hangar', prefix: 'HAS', team: 'prop', category: 'structures' },
      { asset: 'bunker_trench', label: 'Bunker', prefix: 'BNK', team: 'prop', category: 'structures' },
      { asset: 'guard_tower_from_fps_creator_classic', label: 'Guard Tower', prefix: 'TWR', team: 'prop', category: 'structures' },
      { asset: 'concrete_t_wall', label: 'T-Wall', prefix: 'TW', team: 'prop', category: 'structures' },
      { asset: 'chain_link_fence', label: 'Chain Fence', prefix: 'FNC', team: 'prop', category: 'structures' },
      { asset: 'city_buildings_lowpoly', label: 'Building', prefix: 'BLD', team: 'prop', category: 'structures' },
    ],
  },
  {
    id: 'props',
    label: 'Props/Units',
    items: [
      { asset: 'counter_strike_source_counter_terrorist', label: 'CT Operator', prefix: 'CT', team: 'blue', category: 'props' },
      { asset: 'css_terrorist', label: 'OpFor Unit', prefix: 'OPF', team: 'red', category: 'props' },
      { asset: 'soldier_squad', label: 'Squad', prefix: 'SQD', team: 'blue', category: 'props' },
      { asset: 'equipment_b_from_fps_creator_classic', label: 'Equipment', prefix: 'EQP', team: 'prop', category: 'props' },
      { asset: 'table_e_from_fps_creator_classic', label: 'Field Table', prefix: 'TBL', team: 'prop', category: 'props' },
      { asset: 'rocks_stylized_pack', label: 'Rocks', prefix: 'RCK', team: 'prop', category: 'props' },
    ],
  },
];

const STAMP_BRUSH_META: Record<
  StampBrushAsset,
  { label: string; prefix: string; spacingM: number; lengthM: number; widthM: number }
> = {
  chain_link_fence: {
    label: 'Chain Fence (4.0m)',
    prefix: 'FNC',
    spacingM: 4.0,
    lengthM: 4.0,
    widthM: 0.6,
  },
  concrete_t_wall: {
    label: 'T-Wall (3.5m)',
    prefix: 'TW',
    spacingM: 3.5,
    lengthM: 3.5,
    widthM: 1.0,
  },
};

export interface LayoutNode {
  key: string;
  kind: 'spawn' | 'fly_to' | 'stamped' | 'placed';
  lineIdx: number;
  actorId: string;
  asset: string;
  team: 'blue' | 'red' | 'prop';
  label: string;
  x: number;
  y: number;
  z: number;
  dir: CardinalDir;
  /** Real-world footprint along facing axis (length) and perpendicular axis (width) in meters */
  lengthM: number;
  widthM: number;
}

const DIR_ORDER: readonly CardinalDir[] = ['E', 'S', 'W', 'N'];
const ARENA_HALF_M = 80;
const SNAP_GRID_M = 2;

const AIRCRAFT_RE = /f16|f-16|su27|su-27|f22|f35|mig|rafale|j_?20|parked_jet|jet|ac130|c130|drone|fighter|biplane/;
const SHELTER_RE = /shelter|hangar|\bhas\b/;
const INFANTRY_RE = /infantry|soldier|rifleman|trooper|counter_terrorist|terrorist|swat|marine|guerilla|\bct\b|opfor|squad/;
const BUNKER_RE = /bunker|trench|shelter|hangar|guard_tower|watchtower|casemate|building/;
const SMALL_PROP_RE = /equipment_b|table_e|ciws|phalanx|radome/;
const WALL_RE = /chain_link_fence|concrete_t_wall|t_wall|\bwall\b|fence/;

function normalizeCardinal(raw: string | undefined): CardinalDir {
  const up = (raw ?? 'E').trim().toUpperCase();
  if (up.startsWith('N')) return 'N';
  if (up.startsWith('S')) return 'S';
  if (up.startsWith('W')) return 'W';
  return 'E';
}

function dirToYawRad(dir: CardinalDir): number {
  if (dir === 'E') return 0;
  if (dir === 'S') return -Math.PI * 0.5;
  if (dir === 'W') return Math.PI;
  return Math.PI * 0.5;
}

function isWallAsset(asset: string): boolean {
  return WALL_RE.test(asset.toLowerCase());
}

function getDefenseRangeSpec(actorId: string, asset: string): { radiusM: number; color: string; tag: string } | null {
  const combined = `${actorId} ${asset}`.toLowerCase();
  if (/\bs400\b|s-400/.test(combined)) {
    return { radiusM: 32, color: '#38bdf8', tag: '32m SAM' };
  }
  if (/\bpat1\b|patriot/.test(combined)) {
    return { radiusM: 26, color: '#60a5fa', tag: '26m SAM' };
  }
  if (/\bciws\d*\b|phalanx/.test(combined)) {
    return { radiusM: 14, color: '#f59e0b', tag: '14m CIWS' };
  }
  if (/\brad1\b|radar|satcom/.test(combined)) {
    return { radiusM: 28, color: '#34d399', tag: '28m RADAR' };
  }
  if (/watchtower_steel|watchtower|guard_tower/.test(combined)) {
    return { radiusM: 18, color: '#94a3b8', tag: '18m LOS' };
  }
  return null;
}

function estimateFootprintM(asset: string): { lengthM: number; widthM: number } {
  const lc = asset.toLowerCase();
  if (lc.includes('chain_link_fence')) return { lengthM: 4.0, widthM: 0.6 };
  if (lc.includes('concrete_t_wall')) return { lengthM: 3.5, widthM: 1.0 };
  if (lc.includes('hangar_shelter') || lc.includes('shelter') || lc.includes('hangar')) {
    return { lengthM: 18.0, widthM: 13.0 };
  }
  if (lc.includes('bunker_trench') || lc.includes('bunker')) {
    return { lengthM: 9.0, widthM: 6.0 };
  }
  if (lc.includes('guard_tower') || lc.includes('watchtower') || lc.includes('tower')) {
    return { lengthM: 4.2, widthM: 4.2 };
  }
  if (lc.includes('equipment_b') || lc.includes('table_e')) {
    return { lengthM: 2.0, widthM: 1.4 };
  }
  if (lc.includes('rocks_stylized')) {
    return { lengthM: 4.0, widthM: 3.5 };
  }
  if (lc.includes('city_buildings')) {
    return { lengthM: 10.0, widthM: 8.0 };
  }
  if (lc.includes('fpv_drone') || lc.includes('drone')) {
    return { lengthM: 1.6, widthM: 1.6 };
  }
  if (lc.includes('artillery_gun')) {
    return { lengthM: 5.2, widthM: 2.8 };
  }
  if (lc.includes('soldier_squad')) {
    return { lengthM: 3.2, widthM: 2.6 };
  }
  const spec = resolveRealWorldSizeSpec(asset);
  const size = spec.sizeM;

  if (INFANTRY_RE.test(lc)) {
    return { lengthM: 1.2, widthM: 1.2 };
  }
  if (/radome|satcom/.test(lc)) {
    return { lengthM: 6.0, widthM: 6.0 };
  }
  if (/ciws|phalanx/.test(lc)) {
    return { lengthM: 3.4, widthM: 3.2 };
  }
  if (/s400|s-400|patriot|himars/.test(lc)) {
    return { lengthM: size, widthM: Number((size * 0.28).toFixed(1)) };
  }
  if (/t90|t-90|abrams|leopard|sherman|tank|mbt/.test(lc)) {
    return { lengthM: size, widthM: Number((size * 0.4).toFixed(1)) };
  }
  if (/bradley|bmp|ifv|apc|radar|soc|command_van/.test(lc)) {
    return { lengthM: size, widthM: Number((size * 0.42).toFixed(1)) };
  }
  if (/frigate|ship|vessel|destroyer|sub/.test(lc)) {
    return { lengthM: Math.max(8, size), widthM: Math.max(2.6, Number((size * 0.22).toFixed(1))) };
  }
  if (AIRCRAFT_RE.test(lc)) {
    return { lengthM: size, widthM: Number((size * 0.68).toFixed(1)) };
  }
  if (spec.axis === 'height') {
    const base = Math.max(2.0, Math.min(8.0, size * 0.48));
    return { lengthM: Number(base.toFixed(1)), widthM: Number(base.toFixed(1)) };
  }
  return { lengthM: Math.max(2.0, size), widthM: Math.max(2.0, Number((size * 0.48).toFixed(1))) };
}

function getWorldAabb(node: LayoutNode): { minX: number; maxX: number; minZ: number; maxZ: number } {
  // E/W runs along X; N/S runs along Z
  const halfX = node.dir === 'E' || node.dir === 'W' ? node.lengthM * 0.5 : node.widthM * 0.5;
  const halfZ = node.dir === 'E' || node.dir === 'W' ? node.widthM * 0.5 : node.lengthM * 0.5;
  return {
    minX: node.x - halfX,
    maxX: node.x + halfX,
    minZ: node.z - halfZ,
    maxZ: node.z + halfZ,
  };
}

function aabbsOverlap(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
): boolean {
  return a.minX < b.maxX - 0.05 && a.maxX > b.minX + 0.05 && a.minZ < b.maxZ - 0.05 && a.maxZ > b.minZ + 0.05;
}

export function isIntentionalNesting(aAsset: string, bAsset: string): boolean {
  const a = aAsset.toLowerCase();
  const b = bAsset.toLowerCase();
  const pairMatch = (re1: RegExp, re2: RegExp) => (re1.test(a) && re2.test(b)) || (re1.test(b) && re2.test(a));

  if (pairMatch(AIRCRAFT_RE, SHELTER_RE)) return true;
  if (pairMatch(INFANTRY_RE, BUNKER_RE)) return true;
  if (pairMatch(SMALL_PROP_RE, BUNKER_RE)) return true;
  return false;
}

export function evaluatePlacementState(
  candidate: LayoutNode,
  existing: LayoutNode[],
  arenaHalf = ARENA_HALF_M,
): GhostPlacementState {
  const cBox = getWorldAabb(candidate);
  if (
    cBox.minX < -arenaHalf ||
    cBox.maxX > arenaHalf ||
    cBox.minZ < -arenaHalf ||
    cBox.maxZ > arenaHalf
  ) {
    return 'invalid';
  }
  let hasNesting = false;
  for (const other of existing) {
    if (other.key === candidate.key) continue;
    const oBox = getWorldAabb(other);
    if (!aabbsOverlap(cBox, oBox)) continue;
    if (isIntentionalNesting(candidate.asset, other.asset)) {
      hasNesting = true;
    } else {
      return 'invalid';
    }
  }
  return hasNesting ? 'nesting' : 'valid';
}

function parseVec3Simple(token: string): { x: number; y: number; z: number } | null {
  const parts = token.replace(/[()[\]]/g, '').trim().split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return { x: parts[0], y: parts[1], z: parts[2] };
}

function snapHalf(v: number): number {
  return Math.round(v * 2) / 2;
}

function snapToStep(v: number, step: number): number {
  return Math.round(v / step) * step;
}

function fmtCoord(v: number): string {
  const s = Math.round(v * 100) / 100;
  return Number.isInteger(s) ? String(s) : Number(s.toFixed(2)).toString();
}

function makeUniqueActorId(prefix: string, existingIds: Set<string>): string {
  let seq = 1;
  let id = `${prefix}${seq}`;
  while (existingIds.has(id)) {
    seq++;
    id = `${prefix}${seq}`;
  }
  existingIds.add(id);
  return id;
}

function buildLineStampSegments(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  brush: StampBrushAsset,
  existingIds: Set<string>,
): LayoutNode[] {
  const meta = STAMP_BRUSH_META[brush];
  const dx = bx - ax;
  const dz = bz - az;
  const totalDist = Math.hypot(dx, dz);
  if (totalDist < 0.8) return [];
  const count = Math.max(1, Math.floor(totalDist / meta.spacingM) + 1);
  const ux = dx / totalDist;
  const uz = dz / totalDist;
  const dir: CardinalDir =
    Math.abs(dx) >= Math.abs(dz) ? (dx >= 0 ? 'E' : 'W') : dz >= 0 ? 'S' : 'N';

  const result: LayoutNode[] = [];
  for (let i = 0; i < count; i++) {
    const dist = i * meta.spacingM;
    const x = snapHalf(ax + ux * dist);
    const z = snapHalf(az + uz * dist);
    const actorId = makeUniqueActorId(meta.prefix, existingIds);
    result.push({
      key: `stamped_${actorId}_${Date.now()}_${i}`,
      kind: 'stamped',
      lineIdx: -1,
      actorId,
      asset: brush,
      team: 'prop',
      label: actorId,
      x,
      y: 0,
      z,
      dir,
      lengthM: meta.lengthM,
      widthM: meta.widthM,
    });
  }
  return result;
}

/** Build a sealed 0.00m-gap 4-sided perimeter box around the selected unit or current base footprint. */
export function buildAutoWallBoxNodes(
  nodes: LayoutNode[],
  selectedNode: LayoutNode | null,
  brush: StampBrushAsset,
): LayoutNode[] {
  const meta = STAMP_BRUSH_META[brush];
  const wallW = meta.widthM;
  const baseLen = meta.lengthM;
  const existingIds = new Set(nodes.map((n) => n.actorId));

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const targetNodes =
    selectedNode && !isWallAsset(selectedNode.asset)
      ? [selectedNode]
      : nodes.filter((n) => !isWallAsset(n.asset));
  const source = targetNodes.length > 0 ? targetNodes : nodes;

  if (source.length === 0) {
    minX = -8;
    maxX = 8;
    minZ = -8;
    maxZ = 8;
  } else {
    for (const n of source) {
      const b = getWorldAabb(n);
      minX = Math.min(minX, b.minX);
      maxX = Math.max(maxX, b.maxX);
      minZ = Math.min(minZ, b.minZ);
      maxZ = Math.max(maxZ, b.maxZ);
    }
    const pad = 4.0;
    minX = Math.floor((minX - pad) / SNAP_GRID_M) * SNAP_GRID_M;
    maxX = Math.ceil((maxX + pad) / SNAP_GRID_M) * SNAP_GRID_M;
    minZ = Math.floor((minZ - pad) / SNAP_GRID_M) * SNAP_GRID_M;
    maxZ = Math.ceil((maxZ + pad) / SNAP_GRID_M) * SNAP_GRID_M;
  }

  minX = Math.max(-ARENA_HALF_M + wallW, minX);
  maxX = Math.min(ARENA_HALF_M - wallW, maxX);
  minZ = Math.max(-ARENA_HALF_M + wallW, minZ);
  maxZ = Math.min(ARENA_HALF_M - wallW, maxZ);

  const result: LayoutNode[] = [];
  const now = Date.now();

  // North & South run full outer X span [minX - wallW, maxX + wallW] to flushly cap E/W corners (0.00m gap)
  const nsStart = minX - wallW;
  const nsEnd = maxX + wallW;
  const nsSpan = Math.max(baseLen, nsEnd - nsStart);
  const nsCount = Math.max(1, Math.ceil(nsSpan / baseLen));
  const nsSegLen = nsSpan / nsCount;

  const pushEdgeSeg = (x: number, z: number, dir: CardinalDir, lengthM: number, idxTag: string) => {
    const actorId = makeUniqueActorId(meta.prefix, existingIds);
    result.push({
      key: `stamped_box_${actorId}_${now}_${idxTag}`,
      kind: 'stamped',
      lineIdx: -1,
      actorId,
      asset: brush,
      team: 'prop',
      label: actorId,
      x: Math.round(x * 100) / 100,
      y: 0,
      z: Math.round(z * 100) / 100,
      dir,
      lengthM: Math.round(lengthM * 100) / 100,
      widthM: wallW,
    });
  };

  for (let i = 0; i < nsCount; i++) {
    const cx = nsStart + (i + 0.5) * nsSegLen;
    pushEdgeSeg(cx, minZ - wallW * 0.5, 'E', nsSegLen, `N${i}`);
    pushEdgeSeg(cx, maxZ + wallW * 0.5, 'W', nsSegLen, `S${i}`);
  }

  // East & West run exact inner Z span [minZ, maxZ], meeting N/S inner faces with 0.00m gap
  const ewStart = minZ;
  const ewEnd = maxZ;
  const ewSpan = Math.max(baseLen * 0.5, ewEnd - ewStart);
  const ewCount = Math.max(1, Math.ceil(ewSpan / baseLen));
  const ewSegLen = ewSpan / ewCount;

  for (let i = 0; i < ewCount; i++) {
    const cz = ewStart + (i + 0.5) * ewSegLen;
    pushEdgeSeg(minX - wallW * 0.5, cz, 'N', ewSegLen, `W${i}`);
    pushEdgeSeg(maxX + wallW * 0.5, cz, 'S', ewSegLen, `E${i}`);
  }

  return result;
}

export function parseLayoutNodesFromScript(script: string): LayoutNode[] {
  const lines = script.split(/\r?\n/);
  const nodes: LayoutNode[] = [];
  const spawnInfo = new Map<string, { asset: string; team: 'blue' | 'red' | 'prop' }>();

  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/(?:^|\s)#.*$/, '').trim();
    if (!clean) continue;

    if (/^SPAWN\s+/i.test(clean)) {
      const segs = clean.split('|').map((s) => s.trim());
      if (segs.length < 3) continue;
      const actorId = segs[0].replace(/^SPAWN\s+/i, '').trim();
      const asset = segs[1];
      const vec = parseVec3Simple(segs[2]);
      if (!actorId || !vec) continue;
      const teamRaw = (segs[3] ?? 'blue').toLowerCase();
      const team: 'blue' | 'red' | 'prop' =
        teamRaw === 'red' ? 'red' : teamRaw === 'prop' ? 'prop' : 'blue';
      spawnInfo.set(actorId, { asset, team });

      if (Math.abs(vec.y) > 1.5 && isAirborneAssetName(asset)) continue;
      if (vec.y > 4.0) continue;

      const dir = normalizeCardinal(segs[4]);
      const fp = estimateFootprintM(asset);
      nodes.push({
        key: `spawn_${i}_${actorId}`,
        kind: 'spawn',
        lineIdx: i,
        actorId,
        asset,
        team,
        label: actorId,
        x: snapHalf(vec.x),
        y: vec.y,
        z: snapHalf(vec.z),
        dir,
        lengthM: fp.lengthM,
        widthM: fp.widthM,
      });
    } else if (/^@[\d.]+\s+\S+\s+FLY_TO\s+/i.test(clean)) {
      const segs = clean.split('|').map((s) => s.trim());
      const match = segs[0].match(/^@([\d.]+)\s+(\S+)\s+FLY_TO\s+(\S+)/i);
      if (!match) continue;
      const tStr = match[1];
      const actorId = match[2];
      const vec = parseVec3Simple(match[3]);
      if (!vec || Math.abs(vec.y) > 1.5) continue;
      const info = spawnInfo.get(actorId);
      const asset = info?.asset ?? 'f16';
      const team = info?.team ?? 'blue';
      const fp = estimateFootprintM(asset);
      nodes.push({
        key: `fly_${i}_${actorId}`,
        kind: 'fly_to',
        lineIdx: i,
        actorId,
        asset,
        team,
        label: `${actorId}@${tStr}s`,
        x: snapHalf(vec.x),
        y: vec.y,
        z: snapHalf(vec.z),
        dir: 'E',
        lengthM: fp.lengthM,
        widthM: fp.widthM,
      });
    }
  }

  return nodes;
}

export function applyLayoutNodesToScript(
  script: string,
  nodes: LayoutNode[],
  deletedLineIdxs: Set<number> = new Set(),
): string {
  const lines = script.split(/\r?\n/);
  const stampedSpawns: string[] = [];
  const stampedFlyTos: string[] = [];
  const placedSpawns: string[] = [];

  for (const node of nodes) {
    if (node.kind === 'stamped') {
      const coord = `${fmtCoord(node.x)},0,${fmtCoord(node.z)}`;
      stampedSpawns.push(`SPAWN ${node.actorId} | ${node.asset} | ${coord} | ${node.team} | ${node.dir}`);
      stampedFlyTos.push(`@0.0 ${node.actorId} FLY_TO ${coord} | speed=24`);
      continue;
    }
    if (node.kind === 'placed') {
      const coord = `${fmtCoord(node.x)},${fmtCoord(node.y)},${fmtCoord(node.z)}`;
      placedSpawns.push(`SPAWN ${node.actorId} | ${node.asset} | ${coord} | ${node.team} | ${node.dir}`);
      continue;
    }

    const rawLine = lines[node.lineIdx];
    if (rawLine === undefined) continue;
    const commentMatch = rawLine.match(/(\s#.*)$/);
    const commentSuffix = commentMatch ? commentMatch[1] : '';
    const body = commentMatch ? rawLine.slice(0, commentMatch.index) : rawLine;

    if (node.kind === 'spawn') {
      const segs = body.split('|');
      if (segs.length >= 3) {
        segs[2] = ` ${fmtCoord(node.x)},${node.y},${fmtCoord(node.z)} `;
        if (segs.length >= 5) {
          segs[4] = ` ${node.dir}${segs.length > 5 ? ' ' : ''}`;
        } else {
          segs.push(` ${node.dir}`);
        }
        lines[node.lineIdx] = `${segs.join('|').trimEnd()}${commentSuffix}`;
      }
    } else if (node.kind === 'fly_to') {
      const updated = body.replace(
        /(FLY_TO\s+)([^\s|]+)/i,
        `$1${fmtCoord(node.x)},${node.y},${fmtCoord(node.z)}`,
      );
      lines[node.lineIdx] = `${updated}${commentSuffix}`;
    }
  }

  const filtered =
    deletedLineIdxs.size > 0 ? lines.filter((_, idx) => !deletedLineIdxs.has(idx)) : lines;

  const newSpawns = [...placedSpawns, ...stampedSpawns];
  if (newSpawns.length > 0) {
    let lastSpawnIdx = -1;
    for (let i = 0; i < filtered.length; i++) {
      if (/^\s*SPAWN\s+/i.test(filtered[i])) lastSpawnIdx = i;
    }
    const insertAt = lastSpawnIdx >= 0 ? lastSpawnIdx + 1 : 0;
    filtered.splice(insertAt, 0, ...newSpawns);
    if (stampedFlyTos.length > 0) {
      filtered.push(...stampedFlyTos);
    }
  }

  return filtered.join('\n');
}

// -----------------------------------------------------------------------------
// 3D Proxy Mesh Builder (Distinct Silhouettes, Hollow Shelters & Ghost Mode)
// -----------------------------------------------------------------------------

function detectSoftwareGl(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (!dbg) return false;
    const str = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    return /swiftshader|llvmpipe|software|mesa offscreen/i.test(str);
  } catch {
    return false;
  }
}

function teamBaseColor(team: 'blue' | 'red' | 'prop', asset: string): number {
  const lc = asset.toLowerCase();
  if (lc.includes('concrete_t_wall')) return 0x94a3b8;
  if (lc.includes('chain_link_fence')) return 0x64748b;
  if (SHELTER_RE.test(lc)) return 0x526071;
  if (lc.includes('bunker') || lc.includes('trench')) return 0x6b7280;
  if (lc.includes('rocks')) return 0x78716c;
  if (lc.includes('city_buildings')) return 0x475569;
  if (team === 'red') return 0xd9465f;
  if (team === 'prop') return 0x7c8b9c;
  return 0x3b82f6;
}

function makeProxyMesh(
  asset: string,
  team: 'blue' | 'red' | 'prop',
  lengthM: number,
  widthM: number,
  options?: { ghostColor?: number; isOverlap?: boolean; isNested?: boolean; isSelected?: boolean },
): THREE.Group {
  const group = new THREE.Group();
  const isGhost = options?.ghostColor !== undefined;
  const colorHex = isGhost
    ? options!.ghostColor!
    : options?.isOverlap
      ? 0xef4444
      : options?.isNested
        ? 0x38bdf8
        : teamBaseColor(team, asset);

  const primaryMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: isGhost ? 0.35 : 0.62,
    metalness: isGhost ? 0.1 : 0.25,
    transparent: isGhost,
    opacity: isGhost ? 0.56 : 1,
    emissive: isGhost ? new THREE.Color(colorHex) : new THREE.Color(0x000000),
    emissiveIntensity: isGhost ? 0.32 : 0,
    depthWrite: !isGhost,
  });

  const accentColor = isGhost ? colorHex : 0x1e293b;
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    roughness: 0.45,
    metalness: 0.4,
    transparent: isGhost,
    opacity: isGhost ? 0.42 : 1,
    depthWrite: !isGhost,
  });

  const addBox = (
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material = primaryMat,
    ry = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(px, py, pz);
    if (ry) m.rotation.y = ry;
    if (!isGhost) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    group.add(m);
    return m;
  };

  const lc = asset.toLowerCase();

  if (lc.includes('chain_link_fence')) {
    const h = 2.6;
    const postGeo = new THREE.BoxGeometry(0.18, h, 0.18);
    for (const px of [-lengthM * 0.48, 0, lengthM * 0.48]) {
      const p = new THREE.Mesh(postGeo, accentMat);
      p.position.set(px, h * 0.5, 0);
      group.add(p);
    }
    const fenceMat = new THREE.MeshStandardMaterial({
      color: isGhost ? colorHex : 0x94a3b8,
      roughness: 0.4,
      metalness: 0.7,
      transparent: true,
      opacity: isGhost ? 0.45 : 0.42,
      wireframe: !isGhost,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(lengthM, h * 0.9, Math.max(0.12, widthM * 0.25)), fenceMat);
    mesh.position.set(0, h * 0.48, 0);
    group.add(mesh);
    addBox(lengthM, 0.14, 0.18, 0, h, 0, accentMat);
  } else if (lc.includes('concrete_t_wall')) {
    // T-Wall barrier with wide base footing
    addBox(lengthM, 0.45, Math.max(0.95, widthM), 0, 0.225, 0);
    addBox(lengthM, 2.8, Math.max(0.38, widthM * 0.42), 0, 1.85, 0);
  } else if (SHELTER_RE.test(lc)) {
    // Hollow open-front HAS hangar so nested aircraft inside are clearly visible
    const wallH = 4.6;
    const t = 0.55;
    addBox(lengthM, 0.18, widthM, 0, 0.09, 0, accentMat); // floor pad
    addBox(lengthM, wallH, t, 0, wallH * 0.5, -widthM * 0.5 + t * 0.5); // side A
    addBox(lengthM, wallH, t, 0, wallH * 0.5, widthM * 0.5 - t * 0.5); // side B
    addBox(t, wallH, widthM, -lengthM * 0.5 + t * 0.5, wallH * 0.5, 0); // back wall
    addBox(lengthM, 0.55, widthM, 0, wallH + 0.25, 0); // roof slab (front +X open)
  } else if (lc.includes('bunker') || lc.includes('trench')) {
    // Low sandbagged open bunker ring so soldiers inside remain visible
    const h = 1.65;
    const t = 0.65;
    addBox(lengthM, 0.14, widthM, 0, 0.07, 0, accentMat);
    addBox(lengthM, h, t, 0, h * 0.5, -widthM * 0.5 + t * 0.5);
    addBox(lengthM, h, t, 0, h * 0.5, widthM * 0.5 - t * 0.5);
    addBox(t, h, widthM, -lengthM * 0.5 + t * 0.5, h * 0.5, 0);
    addBox(t, h * 0.55, widthM * 0.55, lengthM * 0.5 - t * 0.5, h * 0.275, -widthM * 0.22);
  } else if (lc.includes('guard_tower') || lc.includes('watchtower') || lc.includes('tower')) {
    const legH = 5.4;
    const offX = lengthM * 0.36;
    const offZ = widthM * 0.36;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(0.32, legH, 0.32, sx * offX, legH * 0.5, sz * offZ, accentMat);
      }
    }
    addBox(lengthM * 0.92, 0.4, widthM * 0.92, 0, legH, 0);
    addBox(lengthM * 0.78, 1.8, widthM * 0.78, 0, legH + 1.1, 0, accentMat);
    addBox(lengthM, 0.35, widthM, 0, legH + 2.2, 0);
  } else if (AIRCRAFT_RE.test(lc)) {
    const fuselageH = Math.max(0.8, Math.min(2.2, lengthM * 0.14));
    const liftY = fuselageH * 0.95;
    // Fuselage pointing +X
    addBox(lengthM, fuselageH * 0.85, Math.max(1.0, widthM * 0.2), 0, liftY, 0);
    // Main swept wings
    addBox(lengthM * 0.36, fuselageH * 0.22, widthM, -lengthM * 0.06, liftY - 0.1, 0);
    // Tail stabilizers & vertical fin
    addBox(lengthM * 0.16, fuselageH * 0.18, widthM * 0.45, -lengthM * 0.4, liftY + 0.05, 0);
    addBox(lengthM * 0.18, fuselageH * 1.45, 0.22, -lengthM * 0.38, liftY + fuselageH * 0.95, 0);
    // Cockpit canopy
    addBox(lengthM * 0.22, fuselageH * 0.52, Math.max(0.65, widthM * 0.13), lengthM * 0.18, liftY + fuselageH * 0.52, 0, accentMat);
  } else if (/s400|s-400|patriot|himars/.test(lc)) {
    addBox(lengthM, 1.5, widthM, 0, 0.95, 0);
    addBox(lengthM * 0.26, 1.65, widthM * 0.92, lengthM * 0.35, 1.8, 0, accentMat);
    const tube = new THREE.Mesh(
      new THREE.BoxGeometry(lengthM * 0.62, 1.15, widthM * 0.8),
      accentMat,
    );
    tube.position.set(-lengthM * 0.14, 2.75, 0);
    tube.rotation.z = 0.55;
    if (!isGhost) {
      tube.castShadow = true;
      tube.receiveShadow = true;
    }
    group.add(tube);
  } else if (/ciws|phalanx/.test(lc)) {
    addBox(widthM, 1.1, widthM, 0, 0.55, 0, accentMat);
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(widthM * 0.28, widthM * 0.32, 1.8, 12), primaryMat);
    dome.position.set(0, 1.9, 0);
    group.add(dome);
    addBox(widthM * 0.72, 0.26, 0.26, widthM * 0.4, 1.6, 0, accentMat);
  } else if (/radome|satcom/.test(lc)) {
    addBox(lengthM * 0.8, 1.8, widthM * 0.8, 0, 0.9, 0, accentMat);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(Math.min(lengthM, widthM) * 0.42, 16, 12), primaryMat);
    sphere.position.set(0, 3.1, 0);
    if (!isGhost) {
      sphere.castShadow = true;
      sphere.receiveShadow = true;
    }
    group.add(sphere);
  } else if (/t90|t-90|abrams|leopard|sherman|tank|mbt|bradley|bmp|ifv|apc/.test(lc)) {
    addBox(lengthM * 0.92, 1.25, widthM, 0, 0.75, 0);
    addBox(lengthM * 0.46, 0.85, widthM * 0.66, -lengthM * 0.04, 1.75, 0, accentMat);
    addBox(lengthM * 0.62, 0.22, 0.22, lengthM * 0.36, 1.82, 0, accentMat);
  } else if (INFANTRY_RE.test(lc)) {
    const count = lc.includes('squad') ? 3 : 1;
    for (let i = 0; i < count; i++) {
      const offX = count === 1 ? 0 : (i - 1) * 0.95;
      const offZ = count === 1 ? 0 : (i % 2 === 0 ? -0.45 : 0.45);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 1.25, 10), primaryMat);
      body.position.set(offX, 0.625, offZ);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), accentMat);
      head.position.set(offX, 1.5, offZ);
      if (!isGhost) {
        body.castShadow = true;
        head.castShadow = true;
      }
      group.add(body, head);
    }
  } else if (lc.includes('city_buildings')) {
    const h = 8.5;
    addBox(lengthM, h, widthM, 0, h * 0.5, 0);
    addBox(lengthM * 0.82, 1.2, widthM * 0.82, 0, h + 0.6, 0, accentMat);
  } else if (lc.includes('rocks')) {
    const r1 = new THREE.Mesh(new THREE.DodecahedronGeometry(Math.min(lengthM, widthM) * 0.42, 0), primaryMat);
    r1.position.set(-lengthM * 0.14, 1.0, 0);
    r1.scale.set(1.2, 0.8, 1.0);
    const r2 = new THREE.Mesh(new THREE.DodecahedronGeometry(Math.min(lengthM, widthM) * 0.28, 0), accentMat);
    r2.position.set(lengthM * 0.2, 0.7, widthM * 0.14);
    group.add(r1, r2);
  } else {
    const h = Math.max(1.2, Math.min(3.5, Math.min(lengthM, widthM) * 0.65));
    addBox(lengthM, h, widthM, 0, h * 0.5, 0);
  }

  // Forward facing tick arrow on ground (+X)
  if (!isGhost && !isWallAsset(asset)) {
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.75, 4),
      new THREE.MeshBasicMaterial({ color: options?.isSelected ? 0xfde047 : 0xe2e8f0 }),
    );
    arrow.rotation.z = -Math.PI * 0.5;
    arrow.position.set(lengthM * 0.5 + 0.48, 0.25, 0);
    group.add(arrow);
  }

  // Selection highlight frame
  if (options?.isSelected && !isGhost) {
    const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(lengthM + 0.6, 0.25, widthM + 0.6));
    const ring = new THREE.LineSegments(
      ringGeo,
      new THREE.LineBasicMaterial({ color: 0xfde047 }),
    );
    ring.position.y = 0.16;
    group.add(ring);
  }

  return group;
}

function disposeObject3D(obj: THREE.Object3D) {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  });
}

// -----------------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------------

interface BaseLayoutTabProps {
  scriptText: string;
  onApplyScript: (nextScript: string) => void;
}

export const BaseLayoutTab: React.FC<BaseLayoutTabProps> = ({
  scriptText,
  onApplyScript,
}) => {
  const initialNodes = useMemo(() => parseLayoutNodesFromScript(scriptText), [scriptText]);
  const [nodes, setNodes] = useState<LayoutNode[]>(initialNodes);
  const [deletedLineIdxs, setDeletedLineIdxs] = useState<Set<number>>(() => new Set());
  const [selectedKey, setSelectedKey] = useState<string | null>(initialNodes[0]?.key ?? null);
  const [dirty, setDirty] = useState(false);

  // View mode: default to new 3D Builder while preserving 2D Plan SVG view
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showRangeRings, setShowRangeRings] = useState<boolean>(true);

  // Line-stamp brush mode (preserved)
  const [stampMode, setStampMode] = useState<boolean>(false);
  const [stampBrush, setStampBrush] = useState<StampBrushAsset>('concrete_t_wall');
  const [stampDraft, setStampDraft] = useState<{
    ax: number;
    az: number;
    bx: number;
    bz: number;
  } | null>(null);

  // 5-category bottom bar placement state
  const [activeCategory, setActiveCategory] = useState<PlacementCategoryId>('air');
  const [placingItem, setPlacingItem] = useState<CatalogItem | null>(null);
  const [placingDir, setPlacingDir] = useState<CardinalDir>('E');
  const [ghostStatus, setGhostStatus] = useState<{
    state: GhostPlacementState;
    x: number;
    z: number;
  } | null>(null);

  // Projected screen-space position of selected unit for compact 3-button popup
  const [popupPos, setPopupPos] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  // Sync if underlying script changes externally
  const lastScriptRef = useRef(scriptText);
  if (lastScriptRef.current !== scriptText) {
    lastScriptRef.current = scriptText;
    setNodes(initialNodes);
    setDeletedLineIdxs(new Set());
    setSelectedKey(initialNodes[0]?.key ?? null);
    setDirty(false);
    setStampDraft(null);
  }

  // Keep fresh refs for Three.js pointer event handlers
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const selectedKeyRef = useRef(selectedKey);
  selectedKeyRef.current = selectedKey;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const placingItemRef = useRef(placingItem);
  placingItemRef.current = placingItem;
  const placingDirRef = useRef(placingDir);
  placingDirRef.current = placingDir;

  // Nested vs true overlap computation
  const { overlapKeys, nestedKeys } = useMemo(() => {
    const overlapping = new Set<string>();
    const nested = new Set<string>();
    const boxes = nodes.map((n) => ({ node: n, box: getWorldAabb(n) }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (!aabbsOverlap(boxes[i].box, boxes[j].box)) continue;
        if (isIntentionalNesting(boxes[i].node.asset, boxes[j].node.asset)) {
          nested.add(boxes[i].node.key);
          nested.add(boxes[j].node.key);
        } else {
          overlapping.add(boxes[i].node.key);
          overlapping.add(boxes[j].node.key);
        }
      }
    }
    return { overlapKeys: overlapping, nestedKeys: nested };
  }, [nodes]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.key === selectedKey) ?? null,
    [nodes, selectedKey],
  );

  // Unit actions (shared by 3D popup & header controls)
  const setNodeDir = useCallback((key: string, dir: CardinalDir) => {
    setNodes((prev) => prev.map((n) => (n.key === key ? { ...n, dir } : n)));
    setDirty(true);
  }, []);

  const handleRotateSelected90 = useCallback(() => {
    if (!selectedNode) return;
    const nextDir = DIR_ORDER[(DIR_ORDER.indexOf(selectedNode.dir) + 1) % DIR_ORDER.length];
    setNodeDir(selectedNode.key, nextDir);
  }, [selectedNode, setNodeDir]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedNode) return;
    const existingIds = new Set(nodes.map((n) => n.actorId));
    const prefix = selectedNode.actorId.replace(/\d+$/, '') || 'UNIT';
    const actorId = makeUniqueActorId(prefix, existingIds);
    const offset = showGrid ? SNAP_GRID_M : 2;
    const dup: LayoutNode = {
      ...selectedNode,
      key: `placed_dup_${actorId}_${Date.now()}`,
      kind: isWallAsset(selectedNode.asset) ? 'stamped' : 'placed',
      lineIdx: -1,
      actorId,
      label: actorId,
      x: Math.min(ARENA_HALF_M - 2, selectedNode.x + offset),
      z: Math.min(ARENA_HALF_M - 2, selectedNode.z + offset),
    };
    setNodes((prev) => [...prev, dup]);
    setSelectedKey(dup.key);
    setDirty(true);
  }, [selectedNode, nodes, showGrid]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedNode) return;
    if (selectedNode.lineIdx >= 0) {
      setDeletedLineIdxs((prev) => {
        const next = new Set(prev);
        next.add(selectedNode.lineIdx);
        return next;
      });
    }
    setNodes((prev) => prev.filter((n) => n.key !== selectedNode.key));
    setSelectedKey(null);
    setDirty(true);
  }, [selectedNode]);

  const handleAutoWallBox = useCallback(() => {
    const added = buildAutoWallBoxNodes(nodes, selectedNode, stampBrush);
    if (added.length === 0) return;
    setNodes((prev) => [...prev, ...added]);
    setDirty(true);
  }, [nodes, selectedNode, stampBrush]);

  const handleApply = () => {
    const nextScript = applyLayoutNodesToScript(scriptText, nodes, deletedLineIdxs);
    onApplyScript(nextScript);
    setDirty(false);
    setDeletedLineIdxs(new Set());
  };

  // Escape key exits placement mode; R rotates ghost while placing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlacingItem(null);
        setGhostStatus(null);
      } else if ((e.key === 'r' || e.key === 'R') && placingItemRef.current) {
        setPlacingDir((d) => DIR_ORDER[(DIR_ORDER.indexOf(d) + 1) % DIR_ORDER.length]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ---------------------------------------------------------------------------
  // 3D Three.js Builder Viewport
  // ---------------------------------------------------------------------------
  const mount3dRef = useRef<HTMLDivElement | null>(null);
  const scene3dRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    grid: THREE.GridHelper;
    groundPlane: THREE.Mesh;
    unitsGroup: THREE.Group;
    ringsGroup: THREE.Group;
    ghostGroup: THREE.Group;
    ghostState: GhostPlacementState;
    ghostPos: THREE.Vector2;
    unitKeyByObject: Map<string, string>;
    lastGhostSig: string;
    isSoftwareGl: boolean;
  } | null>(null);

  const rebuildUnits3d = useCallback(() => {
    const ctx = scene3dRef.current;
    if (!ctx) return;

    // Clear old meshes & rings cleanly
    while (ctx.unitsGroup.children.length > 0) {
      const child = ctx.unitsGroup.children[0];
      ctx.unitsGroup.remove(child);
      disposeObject3D(child);
    }
    while (ctx.ringsGroup.children.length > 0) {
      const child = ctx.ringsGroup.children[0];
      ctx.ringsGroup.remove(child);
      disposeObject3D(child);
    }
    ctx.unitKeyByObject.clear();

    for (const node of nodes) {
      const mesh = makeProxyMesh(node.asset, node.team, node.lengthM, node.widthM, {
        isOverlap: overlapKeys.has(node.key),
        isNested: nestedKeys.has(node.key) && !overlapKeys.has(node.key),
        isSelected: node.key === selectedKey,
      });
      mesh.position.set(node.x, Math.max(0, node.y), node.z);
      mesh.rotation.y = dirToYawRad(node.dir);
      mesh.traverse((o) => {
        o.userData.layoutKey = node.key;
      });
      ctx.unitsGroup.add(mesh);
      ctx.unitKeyByObject.set(node.key, node.key);

      if (showRangeRings) {
        const rng = getDefenseRangeSpec(node.actorId, node.asset);
        if (rng) {
          const ringGeo = new THREE.RingGeometry(rng.radiusM - 0.18, rng.radiusM + 0.18, 64);
          const ringMat = new THREE.MeshBasicMaterial({
            color: rng.color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.42,
            depthWrite: false,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.rotation.x = -Math.PI * 0.5;
          ring.position.set(node.x, 0.05, node.z);
          ctx.ringsGroup.add(ring);
        }
      }
    }
  }, [nodes, overlapKeys, nestedKeys, selectedKey, showRangeRings]);

  useEffect(() => {
    if (viewMode !== '3d') return;
    const container = mount3dRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const isSoftwareGl = detectSoftwareGl(renderer);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 640, Math.max(1, container.clientHeight || 420));
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1520);
    scene.fog = new THREE.Fog(0x0b1520, 110, 260);

    const camera = new THREE.PerspectiveCamera(
      46,
      (container.clientWidth || 640) / Math.max(1, container.clientHeight || 420),
      0.5,
      500,
    );
    camera.position.set(0, 42, 52);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 8;
    controls.maxDistance = 165;
    controls.target.set(0, 0, 0);
    controls.update();

    // Warm key + cool fill/rim lighting
    const hemi = new THREE.HemisphereLight(0xc8dcf2, 0x26323f, 0.9);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.55);
    keyLight.position.set(42, 68, 36);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 200;
      const d = 64;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x7cc4f5, 0.55);
    rimLight.position.set(-40, 28, -36);
    scene.add(rimLight);

    // 160m × 160m ground plane
    const groundGeo = new THREE.PlaneGeometry(ARENA_HALF_M * 2, ARENA_HALF_M * 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x162230,
      roughness: 0.92,
      metalness: 0.05,
    });
    const groundPlane = new THREE.Mesh(groundGeo, groundMat);
    groundPlane.rotation.x = -Math.PI * 0.5;
    groundPlane.receiveShadow = true;
    scene.add(groundPlane);

    // Toggleable exact 2m × 2m snap grid (160m / 80 divisions = 2m per cell)
    const grid = new THREE.GridHelper(ARENA_HALF_M * 2, (ARENA_HALF_M * 2) / SNAP_GRID_M, 0x38bdf8, 0x243447);
    grid.position.y = 0.025;
    grid.visible = showGridRef.current;
    scene.add(grid);

    const unitsGroup = new THREE.Group();
    const ringsGroup = new THREE.Group();
    const ghostGroup = new THREE.Group();
    ghostGroup.visible = false;
    scene.add(ringsGroup, unitsGroup, ghostGroup);

    const ctx = {
      renderer,
      scene,
      camera,
      controls,
      grid,
      groundPlane,
      unitsGroup,
      ringsGroup,
      ghostGroup,
      ghostState: 'valid' as GhostPlacementState,
      ghostPos: new THREE.Vector2(0, 0),
      unitKeyByObject: new Map<string, string>(),
      lastGhostSig: '',
      isSoftwareGl,
    };
    scene3dRef.current = ctx;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const projVec = new THREE.Vector3();

    let pointerDownX = 0;
    let pointerDownY = 0;
    let pointerDownButton = 0;

    const updateGhostAtPointer = (clientX: number, clientY: number) => {
      const item = placingItemRef.current;
      if (!item) {
        ctx.ghostGroup.visible = false;
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(groundPlane, false);
      if (hits.length === 0) {
        ctx.ghostGroup.visible = false;
        return;
      }
      const step = showGridRef.current ? SNAP_GRID_M : 0.5;
      const sx = snapToStep(hits[0].point.x, step);
      const sz = snapToStep(hits[0].point.z, step);
      const fp = estimateFootprintM(item.asset);
      const candidate: LayoutNode = {
        key: '__ghost__',
        kind: isWallAsset(item.asset) ? 'stamped' : 'placed',
        lineIdx: -1,
        actorId: item.prefix,
        asset: item.asset,
        team: item.team,
        label: item.label,
        x: sx,
        y: 0,
        z: sz,
        dir: placingDirRef.current,
        lengthM: fp.lengthM,
        widthM: fp.widthM,
      };
      const state = evaluatePlacementState(candidate, nodesRef.current, ARENA_HALF_M);
      ctx.ghostState = state;
      ctx.ghostPos.set(sx, sz);

      const sig = `${item.asset}|${placingDirRef.current}|${state}`;
      if (ctx.lastGhostSig !== sig) {
        while (ctx.ghostGroup.children.length > 0) {
          const ch = ctx.ghostGroup.children[0];
          ctx.ghostGroup.remove(ch);
          disposeObject3D(ch);
        }
        const ghostHex = state === 'valid' ? 0x22c55e : state === 'nesting' ? 0x38bdf8 : 0xef4444;
        const mesh = makeProxyMesh(item.asset, item.team, fp.lengthM, fp.widthM, {
          ghostColor: ghostHex,
        });
        ctx.ghostGroup.add(mesh);
        ctx.lastGhostSig = sig;
      }
      ctx.ghostGroup.position.set(sx, 0.04, sz);
      ctx.ghostGroup.rotation.y = dirToYawRad(placingDirRef.current);
      ctx.ghostGroup.visible = true;
      setGhostStatus({ state, x: sx, z: sz });
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      pointerDownButton = e.button;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (placingItemRef.current) {
        updateGhostAtPointer(e.clientX, e.clientY);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (dist > 6 || pointerDownButton !== 0) return;

      const item = placingItemRef.current;
      if (item) {
        updateGhostAtPointer(e.clientX, e.clientY);
        if (ctx.ghostState === 'invalid') return; // block invalid overlap / OOB
        const fp = estimateFootprintM(item.asset);
        const existingIds = new Set(nodesRef.current.map((n) => n.actorId));
        const actorId = makeUniqueActorId(item.prefix, existingIds);
        const newNode: LayoutNode = {
          key: `${isWallAsset(item.asset) ? 'stamped' : 'placed'}_${actorId}_${Date.now()}`,
          kind: isWallAsset(item.asset) ? 'stamped' : 'placed',
          lineIdx: -1,
          actorId,
          asset: item.asset,
          team: item.team,
          label: actorId,
          x: ctx.ghostPos.x,
          y: 0,
          z: ctx.ghostPos.y,
          dir: placingDirRef.current,
          lengthM: fp.lengthM,
          widthM: fp.widthM,
        };
        setNodes((prev) => [...prev, newNode]);
        setSelectedKey(newNode.key);
        setDirty(true);
        return;
      }

      // Selection raycast on placed units
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(ctx.unitsGroup.children, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        let foundKey: string | null = null;
        while (obj) {
          if (typeof obj.userData?.layoutKey === 'string') {
            foundKey = obj.userData.layoutKey;
            break;
          }
          obj = obj.parent;
        }
        if (foundKey) {
          setSelectedKey(foundKey);
          return;
        }
      }
      setSelectedKey(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      const w = container.clientWidth || 640;
      const h = Math.max(1, container.clientHeight || 420);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(container);

    let rafId = 0;
    let lastPx = -999;
    let lastPy = -999;
    let lastVis = false;

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);

      const selKey = selectedKeyRef.current;
      const selNode = selKey ? nodesRef.current.find((n) => n.key === selKey) : null;
      if (selNode && !placingItemRef.current) {
        const w = container.clientWidth || 640;
        const h = Math.max(1, container.clientHeight || 420);
        projVec.set(selNode.x, Math.max(2.2, selNode.y + 3.2), selNode.z);
        projVec.project(camera);
        const vis = projVec.z >= -1 && projVec.z <= 1;
        const sx = Math.max(116, Math.min(w - 116, (projVec.x * 0.5 + 0.5) * w));
        const sy = Math.max(36, Math.min(h - 36, (-projVec.y * 0.5 + 0.5) * h - 18));
        if (Math.abs(sx - lastPx) > 0.7 || Math.abs(sy - lastPy) > 0.7 || vis !== lastVis) {
          lastPx = sx;
          lastPy = sy;
          lastVis = vis;
          setPopupPos({ x: sx, y: sy, visible: vis });
        }
      } else if (lastVis) {
        lastVis = false;
        setPopupPos((p) => (p.visible ? { ...p, visible: false } : p));
      }
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposeObject3D(ctx.unitsGroup);
      disposeObject3D(ctx.ringsGroup);
      disposeObject3D(ctx.ghostGroup);
      groundGeo.dispose();
      groundMat.dispose();
      renderer.dispose();
      scene3dRef.current = null;
    };
  }, [viewMode]);

  // Sync grid visibility
  useEffect(() => {
    const ctx = scene3dRef.current;
    if (ctx) ctx.grid.visible = showGrid;
  }, [showGrid]);

  // Hide ghost when exiting placement mode
  useEffect(() => {
    const ctx = scene3dRef.current;
    if (ctx && !placingItem) {
      ctx.ghostGroup.visible = false;
      ctx.lastGhostSig = '';
      setGhostStatus(null);
    }
  }, [placingItem]);

  // Sync 3D unit meshes & range rings on state changes
  useEffect(() => {
    if (viewMode === '3d') {
      rebuildUnits3d();
    }
  }, [viewMode, rebuildUnits3d]);

  // ---------------------------------------------------------------------------
  // Legacy 2D SVG Top-Down View (Preserved behind 2D Plan toggle)
  // ---------------------------------------------------------------------------
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    key: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origZ: number;
    moved: boolean;
  } | null>(null);

  const view = useMemo(() => {
    let minX = -26;
    let maxX = 26;
    let minZ = -20;
    let maxZ = 20;
    for (const n of nodes) {
      const b = getWorldAabb(n);
      minX = Math.min(minX, b.minX - 8);
      maxX = Math.max(maxX, b.maxX + 8);
      minZ = Math.min(minZ, b.minZ - 8);
      maxZ = Math.max(maxZ, b.maxZ + 8);
    }
    const w = Math.max(44, maxX - minX);
    const h = Math.max(32, maxZ - minZ);
    return { minX, minZ, w, h };
  }, [nodes]);

  const previewStampNodes = useMemo(() => {
    if (!stampDraft) return [];
    const existing = new Set(nodes.map((n) => n.actorId));
    return buildLineStampSegments(
      stampDraft.ax,
      stampDraft.az,
      stampDraft.bx,
      stampDraft.bz,
      stampBrush,
      existing,
    );
  }, [stampDraft, stampBrush, nodes]);

  const clientToWorld = (clientX: number, clientY: number): { x: number; z: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, z: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, z: 0 };
    const mapped = pt.matrixTransform(ctm.inverse());
    return { x: mapped.x, z: mapped.y };
  };

  const handlePointerDownSvg = (e: React.PointerEvent) => {
    if (!stampMode) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const pt = clientToWorld(e.clientX, e.clientY);
    const ax = snapHalf(pt.x);
    const az = snapHalf(pt.z);
    setStampDraft({ ax, az, bx: ax, bz: az });
  };

  const handlePointerDownNode = (e: React.PointerEvent, node: LayoutNode) => {
    if (stampMode) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const worldStart = clientToWorld(e.clientX, e.clientY);
    dragRef.current = {
      key: node.key,
      startClientX: worldStart.x,
      startClientY: worldStart.z,
      origX: node.x,
      origZ: node.z,
      moved: false,
    };
    setSelectedKey(node.key);
  };

  const handlePointerMoveSvg = (e: React.PointerEvent) => {
    if (stampMode && stampDraft) {
      const curr = clientToWorld(e.clientX, e.clientY);
      setStampDraft({
        ...stampDraft,
        bx: snapHalf(curr.x),
        bz: snapHalf(curr.z),
      });
      return;
    }

    const d = dragRef.current;
    if (!d) return;
    const curr = clientToWorld(e.clientX, e.clientY);
    const dx = curr.x - d.startClientX;
    const dz = curr.z - d.startClientY;
    if (Math.hypot(dx, dz) > 0.35) {
      d.moved = true;
    }
    const step = showGrid ? SNAP_GRID_M : 0.5;
    const nx = snapToStep(d.origX + dx, step);
    const nz = snapToStep(d.origZ + dz, step);
    setNodes((prev) =>
      prev.map((n) => (n.key === d.key ? { ...n, x: nx, z: nz } : n)),
    );
    setDirty(true);
  };

  const handlePointerUpSvg = () => {
    if (stampMode && stampDraft) {
      const existing = new Set(nodes.map((n) => n.actorId));
      const added = buildLineStampSegments(
        stampDraft.ax,
        stampDraft.az,
        stampDraft.bx,
        stampDraft.bz,
        stampBrush,
        existing,
      );
      setStampDraft(null);
      if (added.length > 0) {
        setNodes((prev) => [...prev, ...added]);
        setSelectedKey(added[added.length - 1].key);
        setDirty(true);
      }
      return;
    }

    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    if (!d.moved) {
      const target = nodes.find((n) => n.key === d.key);
      if (target && target.kind !== 'fly_to') {
        const nextDir = DIR_ORDER[(DIR_ORDER.indexOf(target.dir) + 1) % DIR_ORDER.length];
        setNodes((prev) =>
          prev.map((n) => (n.key === target.key ? { ...n, dir: nextDir } : n)),
        );
        setDirty(true);
      }
    }
  };

  const gridLines = useMemo(() => {
    const lines: React.ReactElement[] = [];
    const step = view.w > 90 ? 5 : view.w > 45 ? 2 : 1;
    const xStart = Math.floor(view.minX / step) * step;
    const xEnd = Math.ceil((view.minX + view.w) / step) * step;
    const zStart = Math.floor(view.minZ / step) * step;
    const zEnd = Math.ceil((view.minZ + view.h) / step) * step;

    for (let x = xStart; x <= xEnd; x += step) {
      const major = x % (step * 5) === 0 || x === 0;
      lines.push(
        <line
          key={`gx_${x}`}
          x1={x}
          y1={view.minZ}
          x2={x}
          y2={view.minZ + view.h}
          stroke={x === 0 ? '#334155' : major ? '#1e293b' : '#111827'}
          strokeWidth={x === 0 ? 0.25 : 0.12}
        />,
      );
    }
    for (let z = zStart; z <= zEnd; z += step) {
      const major = z % (step * 5) === 0 || z === 0;
      lines.push(
        <line
          key={`gz_${z}`}
          x1={view.minX}
          y1={z}
          x2={view.minX + view.w}
          y2={z}
          stroke={z === 0 ? '#334155' : major ? '#1e293b' : '#111827'}
          strokeWidth={z === 0 ? 0.25 : 0.12}
        />,
      );
    }
    return lines;
  }, [view]);

  const stampedCount = nodes.filter((n) => n.kind === 'stamped' || n.kind === 'placed').length;
  const currentCategoryObj = PLACEMENT_CATEGORIES.find((c) => c.id === activeCategory) ?? PLACEMENT_CATEGORIES[0];

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-[#060d14] text-slate-100">
      {/* Compact Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-slate-950 shrink-0">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded border border-slate-700 overflow-hidden bg-slate-900 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`px-2 py-1 transition ${
                viewMode === '3d' ? 'bg-cyan-700 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              3D Builder
            </button>
            <button
              type="button"
              onClick={() => {
                setPlacingItem(null);
                setViewMode('2d');
              }}
              className={`px-2 py-1 border-l border-slate-700 transition ${
                viewMode === '2d' ? 'bg-cyan-700 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              2D Plan
            </button>
          </div>
          <span className="font-mono text-[11px] text-slate-400">
            {nodes.length} unit{nodes.length === 1 ? '' : 's'}
            {stampedCount > 0 ? ` (+${stampedCount} added)` : ''}
          </span>
          {overlapKeys.size > 0 ? (
            <span className="px-1.5 py-0.5 rounded bg-rose-950 border border-rose-500 text-rose-200 text-[10px] font-bold">
              {overlapKeys.size} OVERLAPPING
            </span>
          ) : nestedKeys.size > 0 ? (
            <span className="px-1.5 py-0.5 rounded bg-sky-950 border border-sky-500 text-sky-200 text-[10px] font-semibold">
              {nestedKeys.size} Nested
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/60 text-emerald-200 text-[10px] font-semibold">
              Clear
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Toggleable 2m × 2m Snap Grid */}
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`px-2 py-1 rounded text-[11px] font-semibold border transition ${
              showGrid
                ? 'bg-cyan-900/70 text-cyan-100 border-cyan-400/70'
                : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
            }`}
          >
            {showGrid ? '2m Grid: ON' : '2m Grid: OFF'}
          </button>

          {/* Range Rings Toggle */}
          <button
            type="button"
            onClick={() => setShowRangeRings((v) => !v)}
            className={`px-2 py-1 rounded text-[11px] font-semibold border transition ${
              showRangeRings
                ? 'bg-sky-900/70 text-sky-100 border-sky-400/70'
                : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
            }`}
          >
            Range Rings
          </button>

          {/* One-tap Auto-Wall / Box */}
          <button
            type="button"
            onClick={handleAutoWallBox}
            title="Spawn a sealed 0.00m-gap perimeter box around selected unit or base footprint"
            className="px-2 py-1 rounded text-[11px] font-semibold border border-amber-400/70 bg-amber-900/70 text-amber-100 hover:bg-amber-800 transition"
          >
            Auto-Wall / Box
          </button>

          {/* Wall Brush Selector + Line-Stamp Brush Controls */}
          <button
            type="button"
            onClick={() => {
              setStampMode((v) => {
                const next = !v;
                if (next) {
                  setPlacingItem(null);
                  setViewMode('2d');
                }
                return next;
              });
              setStampDraft(null);
            }}
            className={`px-2 py-1 rounded text-[11px] font-semibold border transition ${
              stampMode
                ? 'bg-amber-600 text-white border-amber-300'
                : 'bg-slate-900 text-amber-200 border-amber-500/50 hover:bg-slate-800'
            }`}
          >
            {stampMode ? 'Stamp Line: ON' : 'Stamp Line'}
          </button>
          <select
            value={stampBrush}
            onChange={(e) => setStampBrush(e.target.value as StampBrushAsset)}
            aria-label="Perimeter wall type"
            className="px-1.5 py-1 rounded bg-slate-950 border border-amber-500/50 text-[11px] text-amber-100"
          >
            <option value="concrete_t_wall">{STAMP_BRUSH_META.concrete_t_wall.label}</option>
            <option value="chain_link_fence">{STAMP_BRUSH_META.chain_link_fence.label}</option>
          </select>

          {selectedNode && selectedNode.kind !== 'fly_to' && (
            <div className="inline-flex rounded border border-slate-700 overflow-hidden text-[11px] font-mono">
              {DIR_ORDER.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setNodeDir(selectedNode.key, d)}
                  className={`px-2 py-1 font-semibold transition ${
                    selectedNode.dir === d
                      ? 'bg-cyan-600 text-white'
                      : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          )}
          {selectedNode && (
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="px-2 py-1 rounded text-[11px] font-semibold border border-rose-700 bg-rose-950 text-rose-200 hover:bg-rose-900"
            >
              Remove
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const parsed = parseLayoutNodesFromScript(scriptText);
              setNodes(parsed);
              setDeletedLineIdxs(new Set());
              setSelectedKey(parsed[0]?.key ?? null);
              setDirty(false);
              setStampDraft(null);
            }}
            className="px-2.5 py-1 rounded text-xs font-semibold border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={handleApply}
            className={`px-3 py-1 rounded text-xs font-semibold border transition ${
              dirty
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400'
                : 'bg-slate-800 text-slate-300 border-slate-600 hover:bg-slate-700'
            }`}
          >
            Apply to Script
          </button>
        </div>
      </div>

      {/* Main Interactive Viewport */}
      {viewMode === '3d' ? (
        <div className="relative flex-1 min-h-[300px] overflow-hidden select-none bg-[#0b1520]">
          <div ref={mount3dRef} className="w-full h-full" />

          {/* Ghost Preview Status Readout */}
          {placingItem && (
            <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-2 rounded border border-slate-700 bg-slate-950/95 px-2.5 py-1 text-[11px] font-mono">
              <span
                className={`inline-block h-2.5 w-2.5 rounded-sm ${
                  ghostStatus?.state === 'invalid'
                    ? 'bg-red-500'
                    : ghostStatus?.state === 'nesting'
                      ? 'bg-sky-400'
                      : 'bg-emerald-500'
                }`}
              />
              <span className="text-slate-100 font-semibold">
                Placing {placingItem.label} [{placingDir}]
              </span>
              <span className="text-slate-400">
                {ghostStatus?.state === 'invalid'
                  ? 'Blocked (overlap/bounds)'
                  : ghostStatus?.state === 'nesting'
                    ? 'Valid Nesting'
                    : 'Open Ground'}
              </span>
              <span className="text-slate-500">R=rotate · Esc=done</span>
            </div>
          )}

          {/* Compact 3-Button Popup on Clicking Any Placed Unit */}
          {selectedNode && !placingItem && popupPos.visible && (
            <div
              className="absolute z-10 -translate-x-1/2 -translate-y-full flex items-center gap-1 rounded border border-slate-600 bg-slate-950/95 px-1.5 py-1 shadow-lg"
              style={{ left: popupPos.x, top: popupPos.y }}
            >
              <button
                type="button"
                onClick={handleRotateSelected90}
                className="px-2 py-1 rounded text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 whitespace-nowrap"
              >
                Rotate 90°
              </button>
              <button
                type="button"
                onClick={handleDuplicateSelected}
                className="px-2 py-1 rounded text-[11px] font-semibold bg-cyan-900 hover:bg-cyan-800 text-cyan-100 border border-cyan-500/70 whitespace-nowrap"
              >
                Duplicate
              </button>
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="px-2 py-1 rounded text-[11px] font-semibold bg-rose-950 hover:bg-rose-900 text-rose-200 border border-rose-500/70 whitespace-nowrap"
              >
                Delete
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="relative flex-1 min-h-[280px] overflow-hidden touch-none select-none">
          {nodes.length === 0 && !stampMode ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              No ground SPAWN or low FLY_TO x,0,z units in the active script.
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`${view.minX} ${view.minZ} ${view.w} ${view.h}`}
              preserveAspectRatio="xMidYMid meet"
              onPointerDown={handlePointerDownSvg}
              onPointerMove={handlePointerMoveSvg}
              onPointerUp={handlePointerUpSvg}
              onPointerCancel={handlePointerUpSvg}
              className={`w-full h-full bg-[#07111b] ${stampMode ? 'cursor-cell' : 'cursor-crosshair'}`}
            >
              {gridLines}

              {showRangeRings &&
                nodes.map((node) => {
                  const rng = getDefenseRangeSpec(node.actorId, node.asset);
                  if (!rng) return null;
                  return (
                    <g key={`rng_${node.key}`} pointerEvents="none">
                      <circle
                        cx={node.x}
                        cy={node.z}
                        r={rng.radiusM}
                        fill={rng.color}
                        fillOpacity={0.04}
                        stroke={rng.color}
                        strokeOpacity={0.34}
                        strokeWidth={0.22}
                        strokeDasharray="1.4 1.1"
                      />
                      <text
                        x={node.x}
                        y={node.z - rng.radiusM + 1.4}
                        textAnchor="middle"
                        fontSize={1.05}
                        fill={rng.color}
                        fillOpacity={0.7}
                        fontFamily="monospace"
                      >
                        {`${node.actorId} ${rng.tag}`}
                      </text>
                    </g>
                  );
                })}

              <text
                x={view.minX + view.w * 0.5}
                y={view.minZ + 2.2}
                textAnchor="middle"
                fontSize={1.6}
                fill="#64748b"
                fontFamily="monospace"
              >
                N (-Z)
              </text>
              <text
                x={view.minX + view.w - 3.2}
                y={view.minZ + view.h * 0.5}
                textAnchor="end"
                fontSize={1.6}
                fill="#64748b"
                fontFamily="monospace"
              >
                E (+X)
              </text>

              {nodes.map((node) => {
                const box = getWorldAabb(node);
                const w = box.maxX - box.minX;
                const h = box.maxZ - box.minZ;
                const isSelected = node.key === selectedKey;
                const isOverlap = overlapKeys.has(node.key);
                const isNested = nestedKeys.has(node.key) && !isOverlap;

                const fill = isOverlap
                  ? 'rgba(239, 68, 68, 0.35)'
                  : isNested
                    ? 'rgba(56, 189, 248, 0.28)'
                    : node.kind === 'stamped'
                      ? 'rgba(251, 191, 36, 0.28)'
                      : node.kind === 'fly_to'
                        ? 'rgba(245, 158, 11, 0.25)'
                        : node.team === 'red'
                          ? 'rgba(244, 63, 94, 0.25)'
                          : node.team === 'prop'
                            ? 'rgba(148, 163, 184, 0.28)'
                            : 'rgba(56, 189, 248, 0.26)';
                const stroke = isOverlap
                  ? '#ef4444'
                  : isSelected
                    ? '#fde047'
                    : isNested
                      ? '#38bdf8'
                      : node.kind === 'stamped'
                        ? '#fbbf24'
                        : node.kind === 'fly_to'
                          ? '#f59e0b'
                          : node.team === 'red'
                            ? '#fb7185'
                            : '#38bdf8';

                const arrowLen = Math.max(0.7, Math.min(w, h) * 0.42);
                let ax = node.x;
                let ay = node.z;
                if (node.dir === 'E') ax += arrowLen;
                else if (node.dir === 'W') ax -= arrowLen;
                else if (node.dir === 'N') ay -= arrowLen;
                else ay += arrowLen;

                return (
                  <g
                    key={node.key}
                    onPointerDown={(e) => handlePointerDownNode(e, node)}
                    style={{ cursor: stampMode ? 'cell' : 'grab' }}
                  >
                    <rect
                      x={box.minX}
                      y={box.minZ}
                      width={w}
                      height={h}
                      rx={0.28}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isSelected || isOverlap ? 0.4 : 0.24}
                      strokeDasharray={node.kind === 'fly_to' ? '0.8 0.5' : undefined}
                    />
                    {node.kind !== 'fly_to' && (
                      <line
                        x1={node.x}
                        y1={node.z}
                        x2={ax}
                        y2={ay}
                        stroke={stroke}
                        strokeWidth={0.3}
                        strokeLinecap="round"
                      />
                    )}
                    <text
                      x={node.x}
                      y={node.z - 0.1}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={Math.max(0.85, Math.min(1.65, Math.min(w, h) * 0.36))}
                      fill="#f8fafc"
                      fontWeight="bold"
                      fontFamily="monospace"
                      pointerEvents="none"
                    >
                      {node.label}
                    </text>
                    {node.kind !== 'stamped' && (
                      <text
                        x={node.x}
                        y={box.maxZ + 1.25}
                        textAnchor="middle"
                        fontSize={0.95}
                        fill="#94a3b8"
                        fontFamily="monospace"
                        pointerEvents="none"
                      >
                        {`${fmtCoord(node.x)},${fmtCoord(node.z)} (${w.toFixed(1)}×${h.toFixed(1)}m)`}
                      </text>
                    )}
                  </g>
                );
              })}

              {stampDraft && (
                <g pointerEvents="none">
                  <line
                    x1={stampDraft.ax}
                    y1={stampDraft.az}
                    x2={stampDraft.bx}
                    y2={stampDraft.bz}
                    stroke="#fbbf24"
                    strokeWidth={0.35}
                    strokeDasharray="1.1 0.7"
                  />
                  {previewStampNodes.map((pn) => {
                    const box = getWorldAabb(pn);
                    return (
                      <rect
                        key={`pv_${pn.key}`}
                        x={box.minX}
                        y={box.minZ}
                        width={box.maxX - box.minX}
                        height={box.maxZ - box.minZ}
                        rx={0.22}
                        fill="rgba(251, 191, 36, 0.32)"
                        stroke="#fde047"
                        strokeWidth={0.3}
                      />
                    );
                  })}
                  <text
                    x={(stampDraft.ax + stampDraft.bx) * 0.5}
                    y={Math.min(stampDraft.az, stampDraft.bz) - 1.6}
                    textAnchor="middle"
                    fontSize={1.2}
                    fill="#fde68a"
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    {`${previewStampNodes.length} × ${stampBrush} (${STAMP_BRUSH_META[stampBrush].spacingM}m)`}
                  </text>
                </g>
              )}
            </svg>
          )}
        </div>
      )}

      {/* Consolidated 1-Bar 5-Category Placement Dock */}
      <div className="flex flex-col gap-1.5 px-3 py-2 border-t border-slate-800 bg-slate-950 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Unit placement categories"
            className="flex flex-wrap items-center gap-1"
          >
            {PLACEMENT_CATEGORIES.map((cat) => {
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveCategory(cat.id);
                    setStampMode(false);
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition ${
                    active
                      ? 'bg-cyan-700 text-white border-cyan-400'
                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-emerald-500" />
              Open
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-sky-400" />
              Nest
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-red-500" />
              Blocked
            </span>
            {selectedNode && (
              <span className="text-cyan-300 ml-1">
                {selectedNode.label}: ({fmtCoord(selectedNode.x)}, {fmtCoord(selectedNode.z)}) [{selectedNode.dir}]
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {currentCategoryObj.items.map((item) => {
            const selected = placingItem?.asset === item.asset;
            return (
              <button
                key={item.asset}
                type="button"
                onClick={() => {
                  if (selected) {
                    setPlacingItem(null);
                  } else {
                    setViewMode('3d');
                    setStampMode(false);
                    setPlacingItem(item);
                  }
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition ${
                  selected
                    ? 'bg-emerald-600 text-white border-emerald-300'
                    : 'bg-slate-900 text-slate-200 border-slate-700 hover:bg-slate-800 hover:border-slate-500'
                }`}
              >
                {selected ? `✓ ${item.label}` : item.label}
              </button>
            );
          })}
          {placingItem && (
            <button
              type="button"
              onClick={() => setPlacingItem(null)}
              className="ml-auto px-2 py-1 rounded text-[11px] font-semibold border border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700"
            >
              Done Placing
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
