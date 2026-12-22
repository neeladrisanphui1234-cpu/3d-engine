import * as THREE from 'three';

export type StylizedHumanRole = 'operator' | 'guard' | 'neighbor' | 'crew';
export type StylizedHumanPoseState = 'idle' | 'run' | 'point' | 'cover';

export interface StylizedHumanRig {
  role: StylizedHumanRole;
  group: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Mesh;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  dispose: () => void;
}

const ROLE_PALETTES: Record<
  StylizedHumanRole,
  { uniform: number; vest: number; gear: number; pants: number; skin: number; headTop?: number }
> = {
  operator: {
    uniform: 0x334155,
    vest: 0x0f172a,
    gear: 0x38bdf8,
    pants: 0x1e293b,
    skin: 0xd9b38c,
    headTop: 0x1f2937,
  },
  guard: {
    uniform: 0x4b5d3f,
    vest: 0x36432d,
    gear: 0x262e20,
    pants: 0x3b4832,
    skin: 0xd6ac84,
    headTop: 0x2e3b26,
  },
  neighbor: {
    uniform: 0x5f6c7b,
    vest: 0x7c8a99,
    gear: 0x475569,
    pants: 0x334155,
    skin: 0xdeb992,
  },
  crew: {
    uniform: 0x2f3b4c,
    vest: 0xf59e0b,
    gear: 0x1e293b,
    pants: 0x1f2937,
    skin: 0xdab089,
    headTop: 0xfbbf24,
  },
};

export function inferStylizedHumanRole(asset: string): StylizedHumanRole | null {
  const a = asset.trim().toLowerCase();
  if (!a) return null;
  if (a.includes('neighbor') || a.includes('civilian') || a.includes('bystander')) return 'neighbor';
  if (a.includes('crew') || a.includes('mechanic') || a.includes('tech') || a.includes('deck')) return 'crew';
  if (a.includes('guard') || a.includes('sentry') || a.includes('patrol')) return 'guard';
  if (
    a.includes('operator') ||
    a.includes('specops') ||
    a.includes('commando') ||
    a.includes('swat') ||
    a.includes('stylized_human') ||
    a === 'human'
  ) {
    return 'operator';
  }
  return null;
}

/**
 * Lightweight 2–3 joint stylized low-poly human rig (mobile-safe, ~10 primitives).
 * Faces +X forward with feet grounded flush at y = 0.
 */
export function createStylizedHumanRig(
  role: StylizedHumanRole,
  team: 'blue' | 'red' | 'prop' = 'blue',
): StylizedHumanRig {
  const pal = ROLE_PALETTES[role];
  const teamAccent = team === 'red' ? 0xef4444 : team === 'prop' ? pal.gear : 0x38bdf8;

  const group = new THREE.Group();
  group.name = `stylized_human_${role}`;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const trackMat = (m: THREE.MeshStandardMaterial) => {
    mats.push(m);
    return m;
  };
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };

  const uniformMat = trackMat(new THREE.MeshStandardMaterial({ color: pal.uniform, roughness: 0.78, metalness: 0.08 }));
  const vestMat = trackMat(new THREE.MeshStandardMaterial({ color: pal.vest, roughness: 0.65, metalness: 0.18 }));
  const pantsMat = trackMat(new THREE.MeshStandardMaterial({ color: pal.pants, roughness: 0.85, metalness: 0.05 }));
  const skinMat = trackMat(new THREE.MeshStandardMaterial({ color: pal.skin, roughness: 0.72, metalness: 0.02 }));
  const accentMat = trackMat(new THREE.MeshStandardMaterial({ color: teamAccent, roughness: 0.4, metalness: 0.35 }));

  // Hips root (y = 0.84m above ground)
  const hips = new THREE.Group();
  hips.position.set(0, 0.84, 0);
  group.add(hips);

  // Legs (pivoted at hip joint)
  const legGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.82, 0.17));
  const legL = new THREE.Group();
  legL.position.set(0, 0, -0.13);
  const legLMesh = new THREE.Mesh(legGeo, pantsMat);
  legLMesh.position.y = -0.41;
  legLMesh.castShadow = true;
  legL.add(legLMesh);

  const legR = new THREE.Group();
  legR.position.set(0, 0, 0.13);
  const legRMesh = new THREE.Mesh(legGeo, pantsMat);
  legRMesh.position.y = -0.41;
  legRMesh.castShadow = true;
  legR.add(legRMesh);
  hips.add(legL, legR);

  // Torso (pivoted at waist)
  const torso = new THREE.Group();
  torso.position.set(0, 0.02, 0);
  hips.add(torso);

  const torsoMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.56, 0.44)), uniformMat);
  torsoMesh.position.y = 0.28;
  torsoMesh.castShadow = true;
  torso.add(torsoMesh);

  // Vest / chest harness silhouette
  const vestMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.38, 0.46)), vestMat);
  vestMesh.position.y = 0.31;
  vestMesh.castShadow = true;
  torso.add(vestMesh);

  // Compact team/role shoulder stripe
  const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.12, 0.48)), accentMat);
  stripe.position.set(0.06, 0.46, 0);
  torso.add(stripe);

  // Head
  const head = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.27, 0.26)), skinMat);
  head.position.set(0, 0.72, 0);
  head.castShadow = true;
  torso.add(head);

  if (pal.headTop !== undefined) {
    const hatMat = trackMat(new THREE.MeshStandardMaterial({ color: pal.headTop, roughness: 0.52, metalness: 0.25 }));
    const hat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.3, 0.14, 0.3)), hatMat);
    hat.position.set(0, 0.1, 0);
    hat.castShadow = true;
    head.add(hat);
  }
  if (role === 'operator') {
    const visor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.08, 0.24)), accentMat);
    visor.position.set(0.13, 0.01, 0);
    head.add(visor);
  }

  // Arms (pivoted at shoulders)
  const armGeo = trackGeo(new THREE.BoxGeometry(0.15, 0.54, 0.14));
  const armL = new THREE.Group();
  armL.position.set(0, 0.5, -0.29);
  const armLMesh = new THREE.Mesh(armGeo, uniformMat);
  armLMesh.position.y = -0.24;
  armLMesh.castShadow = true;
  armL.add(armLMesh);

  const armR = new THREE.Group();
  armR.position.set(0, 0.5, 0.29);
  const armRMesh = new THREE.Mesh(armGeo, uniformMat);
  armRMesh.position.y = -0.24;
  armRMesh.castShadow = true;
  armR.add(armRMesh);
  torso.add(armL, armR);

  // Subtle role prop attached to right arm
  if (role === 'operator' || role === 'guard') {
    const propMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.45, metalness: 0.65 }));
    const rifle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.58, 0.09, 0.06)), propMat);
    rifle.position.set(0.24, -0.34, 0.02);
    rifle.castShadow = true;
    armR.add(rifle);
  }

  const rig: StylizedHumanRig = {
    role,
    group,
    hips,
    torso,
    head,
    armL,
    armR,
    legL,
    legR,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };

  group.userData.stylizedHumanRig = rig;
  return rig;
}

/** Pure deterministic pose solver for idle, run, point, and cover states. */
export function updateStylizedHumanPose(
  rig: StylizedHumanRig,
  state: StylizedHumanPoseState,
  t: number,
): void {
  rig.hips.position.y = 0.84;
  rig.torso.rotation.set(0, 0, 0);
  rig.head.rotation.set(0, 0, 0);
  rig.armL.rotation.set(0, 0, 0);
  rig.armR.rotation.set(0, 0, 0);
  rig.legL.rotation.set(0, 0, 0);
  rig.legR.rotation.set(0, 0, 0);

  if (state === 'idle') {
    const breath = Math.sin(t * 2.1);
    rig.torso.position.y = 0.02 + breath * 0.014;
    rig.armL.rotation.z = -0.06 + breath * 0.02;
    rig.armR.rotation.z = 0.08 - breath * 0.02;
    rig.head.rotation.y = Math.sin(t * 0.8) * 0.14;
  } else if (state === 'run') {
    const cyc = Math.sin(t * 10.5);
    rig.hips.position.y = 0.84 + Math.abs(cyc) * 0.06;
    rig.torso.rotation.z = -0.22;
    rig.legL.rotation.z = cyc * 0.68;
    rig.legR.rotation.z = -cyc * 0.68;
    rig.armL.rotation.z = -cyc * 0.56;
    rig.armR.rotation.z = cyc * 0.56 + 0.35;
  } else if (state === 'point') {
    rig.torso.rotation.z = -0.08;
    rig.armR.rotation.z = 1.48;
    rig.armR.rotation.y = -0.06;
    rig.armL.rotation.z = 0.45;
    rig.armL.rotation.x = 0.18;
  } else if (state === 'cover') {
    const brace = Math.sin(t * 4.5) * 0.03;
    rig.hips.position.y = 0.56;
    rig.torso.rotation.z = -0.46 + brace;
    rig.legL.rotation.z = 0.65;
    rig.legR.rotation.z = -0.35;
    rig.armL.rotation.z = 1.05;
    rig.armR.rotation.z = 0.92;
    rig.head.rotation.z = 0.22;
  }
}
