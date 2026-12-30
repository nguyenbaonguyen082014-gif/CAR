import * as THREE from 'three';
import {
  AIRCRAFT,
  AMUSEMENT_BRIDGE_WIDTH,
  AMUSEMENT_CENTER,
  AMUSEMENT_RADIUS,
  AMUSEMENT_UX,
  AMUSEMENT_UZ,
  CITY_AVENUE_WIDTH,
  DESERT_ROAD_WIDTH,
  DESERT_VILLAGE_CENTER,
  ROAD_WIDTH,
  TAXIWAY_MAIN_WIDTH,
  TAXIWAY_SIDE_WIDTH,
  WATER_LEVEL,
  WORLD_RING_RADIUS,
} from './data';
import { AmusementParkHandle, buildAmusementPark } from './amusementPark';
import { ProceduralTextures } from './textures';
import { ZoneId } from './types';

export interface TargetEntity {
  id: number;
  mesh: THREE.Group;
  position: THREE.Vector3;
  basePosition: THREE.Vector3;
  radius: number;
  hp: number;
  maxHp: number;
  points: number;
  kind: 'ground' | 'balloon' | 'fuel' | 'radar' | 'crate';
  alive: boolean;
  respawnTimer: number;
  zone: ZoneId;
}

export interface RampDef {
  x: number;
  z: number;
  halfW: number;
  halfL: number;
  height: number;
  dir: 'N' | 'S' | 'E' | 'W';
}

export interface ObstacleBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  topY: number;
  shape?: 'box' | 'cylinder';
  cx?: number;
  cz?: number;
  radius?: number;
  topRadius?: number;
}

export interface WorldHandles {
  root: THREE.Group;
  targets: TargetEntity[];
  ramps: RampDef[];
  obstacles: ObstacleBox[];
  radarDish: THREE.Object3D;
  groundHeightAt: (x: number, z: number) => number;
  rampSlopeAt: (x: number, z: number, fx: number, fz: number) => number;
  isWaterAt: (x: number, z: number) => boolean;
  isIslandLandAt: (x: number, z: number) => boolean;
  getZoneAt: (x: number, z: number) => ZoneId;
  aircraftSpawns: Array<{ x: number; y: number; z: number; yaw: number; defIndex: number }>;
  skyMesh: THREE.Mesh;
  oceanMesh: THREE.Mesh;
  amusementPark: AmusementParkHandle;
}

function makeGantrySign(text: string, sub: string, colorHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f3d2e';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);
  ctx.fillStyle = colorHex;
  ctx.fillRect(14, 14, 18, 100);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 48px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, 266, 62);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(sub, 266, 98);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Strictly layered elevation constants (no Z-fighting or swallowed roads when looking down):
 * - Outer meadow ground top: -0.80
 * - Zone slabs (Baseplate, City, Airport, Desert) top: -0.15
 * - Ring freeway slab top: +0.08
 * - City secondary avenues & Airport taxiways top: +0.12
 * - Expressways (N-S / E-W) & City main avenues top: +0.15
 * - Airport 4 parallel mega runways top: +0.17
 * - Central freeway hub plaza top: +0.19
 * - Lane dashes / markings top: +0.22
 */
const ZONE_SLAB_TOP = -0.15;
const ZONE_SLAB_THICKNESS = 0.7;

export const AIRPORT_RUNWAY_ZS = [5900, 6250, 6650, 7050];

// Exact City Island fountain & park pond basins that pedestrians and benches must stay out of
export const CITY_WATER_FEATURES: ReadonlyArray<{ x: number; z: number; r: number }> = [
  { x: 6210, z: 0, r: 80 }, // Grand Central Fountain (shifted clear of r=6000 ring freeway!)
  { x: 6250, z: -250, r: 90 }, // Central Park Pond
  { x: 4250, z: 1750, r: 90 }, // Southwest Park Pond
];

// Simple deterministic pseudo-random helper so layouts stay consistent and intentional
function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

export function buildWorld(tex: ProceduralTextures): WorldHandles {
  const root = new THREE.Group();
  const targets: TargetEntity[] = [];
  const ramps: RampDef[] = [];
  const obstacles: ObstacleBox[] = [];
  let nextTargetId = 1;

  // Keep the 360° Perimeter Ring Freeway completely clear of buildings, props, trees & cliffs
  const RING_CLEAR_HALF = ROAD_WIDTH / 2 + 28;
  const overlapsRingRoad = (cx: number, cz: number, pad = 0): boolean => {
    return Math.abs(Math.hypot(cx, cz) - WORLD_RING_RADIUS) < RING_CLEAR_HALF + pad;
  };

  // Vast Ocean water plane covering the entire archipelago world
  const oceanTex = tex.ocean.clone();
  oceanTex.needsUpdate = true;
  oceanTex.repeat.set(200, 200);
  const oceanMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(34000, 34000),
    new THREE.MeshStandardMaterial({
      map: oceanTex,
      color: 0x0ea5e9,
      roughness: 0.16,
      metalness: 0.35,
    })
  );
  oceanMesh.rotation.x = -Math.PI / 2;
  oceanMesh.position.y = WATER_LEVEL;
  oceanMesh.receiveShadow = true;
  oceanMesh.frustumCulled = false;
  root.add(oceanMesh);

  // Dark deep seabed far underneath so ocean edges never reveal sky underneath
  const seabed = new THREE.Mesh(
    new THREE.PlaneGeometry(36000, 36000),
    new THREE.MeshBasicMaterial({ color: 0x06233a })
  );
  seabed.rotation.x = -Math.PI / 2;
  seabed.position.y = WATER_LEVEL - 28;
  seabed.frustumCulled = false;
  root.add(seabed);

  // Helper to build raised rocky/sandy coastal island cliff bases dropping cleanly into the ocean
  const cliffMat = new THREE.MeshStandardMaterial({ color: 0x9c8265, roughness: 0.94, metalness: 0.02 });
  const beachMat = new THREE.MeshStandardMaterial({ color: 0xd9be8c, roughness: 0.92, metalness: 0.0 });
  const addIslandBase = (cx: number, cz: number, w: number, d: number, topY = ZONE_SLAB_TOP, tint = 0x9c8265) => {
    const h = topY - (WATER_LEVEL - 14);
    const mat = tint === 0x9c8265 ? cliffMat : new THREE.MeshStandardMaterial({ color: tint, roughness: 0.94, metalness: 0.02 });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 55, h, d + 55), mat);
    plinth.position.set(cx, topY - h / 2 - 0.35, cz);
    plinth.receiveShadow = true;
    plinth.frustumCulled = false;
    root.add(plinth);
    // Subtle wider sandy shoal ledge right at waterline
    const shoal = new THREE.Mesh(new THREE.BoxGeometry(w + 135, 3.2, d + 135), beachMat);
    shoal.position.set(cx, WATER_LEVEL - 0.8, cz);
    shoal.receiveShadow = true;
    shoal.frustumCulled = false;
    root.add(shoal);
  };

  // Central Freeway Hub Island (lush meadow island around showroom & plaza)
  const hubGrassTex = tex.grass.clone();
  hubGrassTex.needsUpdate = true;
  hubGrassTex.repeat.set(22, 22);
  const hubIsland = new THREE.Mesh(
    new THREE.CylinderGeometry(420, 480, 18, 40),
    [beachMat, new THREE.MeshStandardMaterial({ map: hubGrassTex, roughness: 0.92 }), cliffMat]
  );
  hubIsland.position.set(0, -9.15, 0);
  hubIsland.receiveShadow = true;
  hubIsland.frustumCulled = false;
  root.add(hubIsland);
  const hubShoal = new THREE.Mesh(new THREE.CylinderGeometry(515, 560, 4.0, 40), beachMat);
  hubShoal.position.set(0, WATER_LEVEL - 0.8, 0);
  hubShoal.frustumCulled = false;
  root.add(hubShoal);

  // Sky gradient dome covering the full expanded world
  const skyGeo = new THREE.SphereGeometry(22000, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x2e6bc6) },
      midColor: { value: new THREE.Color(0x7eb3e8) },
      horizonColor: { value: new THREE.Color(0xe6eff7) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        float t1 = smoothstep(-0.04, 0.28, h);
        float t2 = smoothstep(0.22, 0.88, h);
        vec3 col = mix(horizonColor, midColor, t1);
        col = mix(col, topColor, t2);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  root.add(skyMesh);

  // Distant colossal mountain horizon ring around the perimeter
  const mtnGeo = new THREE.ConeGeometry(820, 1250, 7);
  const mtnMat = new THREE.MeshStandardMaterial({ color: 0x6b7c8d, roughness: 0.94, metalness: 0.02 });
  const mtnCount = 84;
  const mtnInst = new THREE.InstancedMesh(mtnGeo, mtnMat, mtnCount);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < mtnCount; i++) {
    const a = (i / mtnCount) * Math.PI * 2;
    const dist = 10800 + (i % 3) * 780 + Math.sin(i * 2.1) * 420;
    const sx = 1.15 + (i % 4) * 0.42;
    const sy = 0.72 + Math.abs(Math.cos(i * 1.7)) * 1.2;
    dummy.position.set(Math.cos(a) * dist, 420 * sy - 110, Math.sin(a) * dist);
    dummy.rotation.set(0, a + i, 0);
    dummy.scale.set(sx, sy, sx * 0.95);
    dummy.updateMatrix();
    mtnInst.setMatrixAt(i, dummy.matrix);
    const isWest = Math.cos(a) < -0.35;
    cTmp.setHex(isWest ? 0xa36c4e : 0x6b7f8e).offsetHSL(0, 0, (seeded(i) - 0.5) * 0.08);
    mtnInst.setColorAt(i, cTmp);
  }
  mtnInst.computeBoundingSphere();
  mtnInst.frustumCulled = false;
  root.add(mtnInst);

  // Helper to create thick solid raised roadbed slabs that never disappear or Z-fight
  const addRoadSlab = (
    x: number,
    z: number,
    width: number,
    length: number,
    topY: number,
    map: THREE.Texture,
    sideColor = 0x2d343f
  ) => {
    const thickness = 0.36;
    const geo = new THREE.BoxGeometry(width, thickness, length);
    const topMat = new THREE.MeshStandardMaterial({
      map,
      roughness: 0.85,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: sideColor,
      roughness: 0.9,
      metalness: 0.05,
    });
    const mesh = new THREE.Mesh(geo, [edgeMat, edgeMat, topMat, edgeMat, edgeMat, edgeMat]);
    mesh.position.set(x, topY - thickness / 2, z);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    return mesh;
  };

  // Helper to add a ramp visually and logically
  const hazardMat = new THREE.MeshStandardMaterial({ map: tex.hazard, roughness: 0.75 });
  const rampSideMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 });
  const addRamp = (x: number, z: number, width: number, length: number, height: number, dir: RampDef['dir']) => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(length, 0);
    shape.lineTo(length, height);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    geo.translate(-length / 2, 0, -width / 2);
    const mesh = new THREE.Mesh(geo, [rampSideMat, hazardMat]);
    mesh.position.set(x, 0.02, z);
    if (dir === 'E') mesh.rotation.y = 0;
    else if (dir === 'W') mesh.rotation.y = Math.PI;
    else if (dir === 'N') mesh.rotation.y = Math.PI / 2;
    else if (dir === 'S') mesh.rotation.y = -Math.PI / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    const isNS = dir === 'N' || dir === 'S';
    ramps.push({
      x,
      z,
      halfW: (isNS ? width : length) / 2,
      halfL: (isNS ? length : width) / 2,
      height,
      dir,
    });
  };

  // Helper to spawn destructible targets
  const targetBullMat = new THREE.MeshStandardMaterial({ map: tex.bullseye, roughness: 0.55 });
  const targetRimMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
  const fuelMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4, metalness: 0.35 });
  const crateMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.72 });
  const balloonMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35, emissive: 0x7c2d12, emissiveIntensity: 0.2 });

  const addTarget = (
    x: number,
    y: number,
    z: number,
    kind: TargetEntity['kind'],
    zone: ZoneId
  ) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let radius = 3.2;
    let hp = 80;
    let points = 150;

    if (kind === 'ground') {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.6, 16), targetBullMat);
      pad.position.y = 0.3;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 5.8, 8), targetRimMat);
      post.position.y = 2.9;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 0.5, 16), targetBullMat);
      disc.rotation.x = Math.PI / 2;
      disc.position.y = 5.2;
      disc.castShadow = true;
      g.add(pad, post, disc);
      radius = 4.6;
      hp = 70;
      points = 200;
    } else if (kind === 'fuel') {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 5.8, 12), fuelMat);
      tank.position.y = 2.9;
      tank.castShadow = true;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(2.28, 2.28, 0.55, 12), targetRimMat);
      band.position.y = 4.0;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, 1.0, 12), fuelMat);
      cap.position.y = 6.3;
      g.add(tank, band, cap);
      radius = 3.2;
      hp = 50;
      points = 250;
    } else if (kind === 'radar') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(4.0, 3.6, 4.0), targetRimMat);
      base.position.y = 1.8;
      const dish = new THREE.Mesh(
        new THREE.ConeGeometry(3.2, 2.0, 10),
        new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.35, metalness: 0.6 })
      );
      dish.position.y = 4.9;
      dish.rotation.x = Math.PI / 3;
      g.add(base, dish);
      radius = 4.0;
      hp = 100;
      points = 350;
    } else if (kind === 'balloon') {
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(9.0, 14, 12), balloonMat);
      sphere.castShadow = true;
      const stripe = new THREE.Mesh(new THREE.TorusGeometry(9.1, 0.72, 8, 18), targetRimMat);
      stripe.rotation.x = Math.PI / 2;
      const basket = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.0, 2.4), crateMat);
      basket.position.y = -11.4;
      g.add(sphere, stripe, basket);
      radius = 10.2;
      hp = 60;
      points = 400;
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.6, 3.6), crateMat);
      box.position.y = 1.8;
      box.castShadow = true;
      const mark = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.8, 3.75), targetBullMat);
      mark.position.y = 1.8;
      g.add(box, mark);
      radius = 3.0;
      hp = 45;
      points = 120;
    }

    root.add(g);
    targets.push({
      id: nextTargetId++,
      mesh: g,
      position: new THREE.Vector3(x, y + (kind === 'balloon' ? 0 : 2.9), z),
      basePosition: new THREE.Vector3(x, y, z),
      radius,
      hp,
      maxHp: hp,
      points,
      kind,
      alive: true,
      respawnTimer: 0,
      zone,
    });
  };

  // Shared structural materials
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.38, metalness: 0.78 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 });
  const asphaltFlatMat = new THREE.MeshStandardMaterial({
    map: tex.asphalt,
    roughness: 0.88,
    metalness: 0.04,
  });

  // Shared Reusable Helipad Builder (deck + crisp yellow/white H marking + perimeter beacons + optional windsock)
  const heliPadTopMat = new THREE.MeshStandardMaterial({
    map: tex.helipad,
    roughness: 0.8,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const heliRimMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.35 });
  const heliBeaconMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
  const heliAmberMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  const sockMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7 });

  const addHelipad = (x: number, y: number, z: number, radius = 23, withWindsock = false) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius + 1.2, 0.7, 24),
      [heliRimMat, heliPadTopMat, heliRimMat]
    );
    deck.position.y = 0.1;
    deck.receiveShadow = true;
    g.add(deck);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const bulb = new THREE.Mesh(
        new THREE.CylinderGeometry(0.65, 0.8, 0.5, 6),
        i % 2 === 0 ? heliBeaconMat : heliAmberMat
      );
      bulb.position.set(Math.cos(a) * (radius - 1.2), 0.55, Math.sin(a) * (radius - 1.2));
      g.add(bulb);
    }

    if (withWindsock) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 9.5, 6), steelMat);
      mast.position.set(radius + 3.2, 4.75, 0);
      const sock = new THREE.Mesh(new THREE.ConeGeometry(1.1, 4.6, 8), sockMat);
      sock.rotation.z = -Math.PI / 2 - 0.12;
      sock.position.set(radius + 5.6, 9.1, 0);
      g.add(mast, sock);
    }

    root.add(g);
  };

  // =========================================================================
  // 1. FREEWAY NETWORK (12,000-unit expressways + 6,000-radius ring highway)
  // =========================================================================
  const nsTex = tex.roadStripe.clone();
  nsTex.needsUpdate = true;
  nsTex.repeat.set(1, 180);
  addRoadSlab(0, 0, ROAD_WIDTH, 11800, 0.15, nsTex);

  const ewTex = tex.roadStripe.clone();
  ewTex.needsUpdate = true;
  ewTex.repeat.set(1, 180);
  const ewRoad = addRoadSlab(0, 0, ROAD_WIDTH, 11800, 0.155, ewTex);
  ewRoad.rotation.y = Math.PI / 2;

  // Central Freeway Interchange Plaza (showroom hub!)
  const hubPad = new THREE.Mesh(new THREE.CylinderGeometry(118, 124, 0.38, 40), asphaltFlatMat);
  hubPad.position.set(0, 0, 0);
  hubPad.receiveShadow = true;
  hubPad.frustumCulled = false;
  root.add(hubPad);

  // Instanced concrete bridge piers supporting the over-ocean expressways & ring highway
  const pierGeo = new THREE.CylinderGeometry(2.8, 3.6, Math.abs(WATER_LEVEL) + 12, 8);
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85, metalness: 0.1 });
  const pierPts: Array<[number, number]> = [];
  for (let d = 560; d <= 3600; d += 380) {
    for (const s of [-16, 16]) {
      pierPts.push([s, -d], [s, d], [-d, s], [d, s]);
    }
  }
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    const rx = Math.cos(a) * WORLD_RING_RADIUS;
    const rz = Math.sin(a) * WORLD_RING_RADIUS;
    if (rz < -3700 && Math.abs(rx) < 2300) continue;
    if (rz > 4200 && Math.abs(rx) < 3150) continue;
    if (rx > 3550 && Math.abs(rz) < 2450) continue;
    if (rx < -3550 && Math.abs(rz) < 2450) continue;
    pierPts.push([rx, rz]);
  }
  const pierInst = new THREE.InstancedMesh(pierGeo, pierMat, pierPts.length);
  pierPts.forEach(([px, pz], i) => {
    dummy.position.set(px, WATER_LEVEL / 2 - 4, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    pierInst.setMatrixAt(i, dummy.matrix);
    // Accurate pillar hitbox underneath elevated bridges so boats glide cleanly between piers!
    obstacles.push({
      minX: px - 3.6,
      maxX: px + 3.6,
      minZ: pz - 3.6,
      maxZ: pz + 3.6,
      minY: WATER_LEVEL - 4,
      topY: 0,
      shape: 'cylinder',
      cx: px,
      cz: pz,
      radius: 3.6,
      topRadius: 2.8,
    });
  });
  pierInst.computeBoundingSphere();
  pierInst.frustumCulled = false;
  root.add(pierInst);

  // Colossal Circular Perimeter Freeway Ring (r = 6000)
  const ringShape = new THREE.Shape();
  ringShape.absarc(0, 0, WORLD_RING_RADIUS + ROAD_WIDTH / 2, 0, Math.PI * 2, false);
  const ringHole = new THREE.Path();
  ringHole.absarc(0, 0, WORLD_RING_RADIUS - ROAD_WIDTH / 2, 0, Math.PI * 2, true);
  ringShape.holes.push(ringHole);
  const ringExtrude = new THREE.ExtrudeGeometry(ringShape, {
    depth: 0.32,
    bevelEnabled: false,
    curveSegments: 160,
  });
  ringExtrude.rotateX(-Math.PI / 2);
  const ringMesh = new THREE.Mesh(ringExtrude, asphaltFlatMat);
  ringMesh.position.y = -0.24; // top strictly at +0.08
  ringMesh.receiveShadow = true;
  ringMesh.frustumCulled = false;
  root.add(ringMesh);

  // Instanced dashed amber lane markings along the 37km ring highway
  const dashCount = 420;
  const dashGeo = new THREE.BoxGeometry(1.6, 0.08, 36);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const dashInst = new THREE.InstancedMesh(dashGeo, dashMat, dashCount);
  for (let i = 0; i < dashCount; i++) {
    const a = (i / dashCount) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * WORLD_RING_RADIUS, 0.11, Math.sin(a) * WORLD_RING_RADIUS);
    dummy.rotation.set(0, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    dashInst.setMatrixAt(i, dummy.matrix);
  }
  dashInst.computeBoundingSphere();
  dashInst.frustumCulled = false;
  root.add(dashInst);

  // White edge curbs along perimeter ring shoulders
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ee, roughness: 0.75 });
  const makeRingCurb = (r: number) => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r + 1.4, 0, Math.PI * 2, false);
    const h = new THREE.Path();
    h.absarc(0, 0, r - 1.4, 0, Math.PI * 2, true);
    s.holes.push(h);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.45, bevelEnabled: false, curveSegments: 128 });
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, curbMat);
    m.position.y = -0.22;
    m.frustumCulled = false;
    root.add(m);
  };
  makeRingCurb(WORLD_RING_RADIUS - ROAD_WIDTH / 2 - 1);
  makeRingCurb(WORLD_RING_RADIUS + ROAD_WIDTH / 2 + 1);

  // Highway Gantry Arches pointing to all 4 mega-zones
  const addGantry = (x: number, z: number, ry: number, title: string, sub: string, accent: string) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    const pL = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.0, 19, 10), steelMat);
    pL.position.set(-23.5, 9.5, 0);
    const pR = pL.clone();
    pR.position.x = 23.5;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(50, 1.6, 1.6), steelMat);
    beam.position.set(0, 18.2, 0);
    const signTex = makeGantrySign(title, sub, accent);
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(28, 6.4, 0.65),
      [
        steelMat,
        steelMat,
        steelMat,
        steelMat,
        new THREE.MeshBasicMaterial({ map: signTex }),
        new THREE.MeshBasicMaterial({ map: signTex }),
      ]
    );
    sign.position.set(0, 19.8, 0);
    pL.castShadow = true;
    pR.castShadow = true;
    beam.castShadow = true;
    g.add(pL, pR, beam, sign);
    root.add(g);

    const cosR = Math.cos(ry);
    const sinR = Math.sin(ry);
    for (const side of [-23.5, 23.5]) {
      const px = x + side * cosR;
      const pz = z - side * sinR;
      obstacles.push({ minX: px - 1.4, maxX: px + 1.4, minZ: pz - 1.4, maxZ: pz + 1.4, topY: 19 });
    }
  };
  addGantry(0, -165, 0, 'BASEPLATE ISLAND', 'NORTH · ALL RAMPS & TARGETS', '#94A3B8');
  addGantry(0, 165, Math.PI, 'AIRPORT ISLAND', 'SOUTH · 4 MEGA RUNWAYS', '#38BDF8');
  addGantry(165, 0, -Math.PI / 2, 'CITY ISLAND', 'EAST · 100x TRAFFIC & CROWDS', '#06B6D4');
  addGantry(-165, 0, Math.PI / 2, 'DESERT ISLAND', 'WEST · RED ROCK CANYON', '#EA580C');

  // Streetlight poles along expressways (instanced out to ±3400)
  const poleGeo = new THREE.CylinderGeometry(0.28, 0.38, 16, 6);
  const polePositions: Array<[number, number]> = [];
  for (let d = 260; d <= 3400; d += 260) {
    polePositions.push([-24, -d], [24, -d], [-24, d], [24, d], [-d, -24], [-d, 24], [d, -24], [d, 24]);
  }
  const poleInst = new THREE.InstancedMesh(poleGeo, steelMat, polePositions.length);
  const lampHeadGeo = new THREE.BoxGeometry(1.6, 0.45, 1.6);
  const lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const lampInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMat, polePositions.length);
  polePositions.forEach(([px, pz], i) => {
    dummy.position.set(px, 8, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);
    dummy.position.set(px, 16.1, pz);
    dummy.updateMatrix();
    lampInst.setMatrixAt(i, dummy.matrix);
  });
  poleInst.computeBoundingSphere();
  lampInst.computeBoundingSphere();
  root.add(poleInst, lampInst);

  // (All ramps & targets have been moved exclusively to Baseplate Island!)

  // =========================================================================
  // 2. BASEPLATE ISLAND (0, 0, -6000) — Gigantic 4600×4600 Proving Ground
  //    Hosts ALL ramps and ALL destructible targets in the entire game!
  // =========================================================================
  addIslandBase(0, -6000, 4600, 4600, ZONE_SLAB_TOP, 0x64748b);
  const bpTex = tex.baseplate.clone();
  bpTex.needsUpdate = true;
  bpTex.repeat.set(240, 240);
  const bpSlab = new THREE.Mesh(
    new THREE.BoxGeometry(4600, ZONE_SLAB_THICKNESS, 4600),
    new THREE.MeshStandardMaterial({ map: bpTex, roughness: 0.72, metalness: 0.08 })
  );
  bpSlab.position.set(0, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, -6000);
  bpSlab.receiveShadow = true;
  bpSlab.frustumCulled = false;
  root.add(bpSlab);

  // ALL stunt ramps across the entire game consolidated inside Baseplate Island!
  const bpRamps: Array<[number, number, number, number, number, RampDef['dir']]> = [
    [-220, -5200, 28, 44, 13.5, 'N'],
    [220, -5200, 28, 44, 13.5, 'S'],
    [0, -5450, 38, 56, 17.0, 'N'],
    [-650, -5600, 30, 46, 14.0, 'E'],
    [650, -5600, 30, 46, 14.0, 'W'],
    [0, -6000, 44, 62, 19.5, 'N'],
    [-1200, -5200, 30, 48, 15.0, 'N'],
    [1200, -5200, 30, 48, 15.0, 'N'],
    [-1100, -6300, 36, 54, 18.0, 'E'],
    [1100, -6300, 36, 54, 18.0, 'W'],
    [-550, -6900, 32, 50, 16.0, 'S'],
    [550, -6900, 32, 50, 16.0, 'S'],
    [0, -7300, 42, 60, 21.0, 'S'],
    [-1650, -6000, 34, 50, 16.5, 'N'],
    [1650, -6000, 34, 50, 16.5, 'S'],
    [-1450, -7400, 32, 48, 15.0, 'E'],
    [1450, -7400, 32, 48, 15.0, 'W'],
    [0, -4550, 32, 48, 14.0, 'N'],
    // Relocated ramps formerly on Freeway, Airport & Desert:
    [-380, -4450, 24, 38, 9.5, 'N'],
    [380, -4450, 24, 38, 9.5, 'N'],
    [-760, -4600, 26, 42, 11.5, 'E'],
    [760, -4600, 26, 42, 11.5, 'W'],
    [-920, -5850, 28, 44, 13.0, 'N'],
    [920, -5850, 28, 44, 13.0, 'S'],
    [-1850, -5300, 30, 46, 14.5, 'E'],
    [1850, -5300, 30, 46, 14.5, 'W'],
    [-1900, -6750, 32, 48, 15.5, 'N'],
    [1900, -6750, 32, 48, 15.5, 'S'],
    [-420, -7750, 34, 52, 16.5, 'E'],
    [420, -7750, 34, 52, 16.5, 'W'],
    [-1080, -7750, 30, 46, 14.0, 'N'],
    [1080, -7750, 30, 46, 14.0, 'N'],
    [0, -6600, 36, 54, 17.5, 'N'],
    [-1500, -4300, 28, 44, 12.5, 'S'],
    [1500, -4300, 28, 44, 12.5, 'S'],
    [-480, -6150, 30, 44, 13.5, 'W'],
    [480, -6150, 30, 44, 13.5, 'E'],
  ];
  for (const [rx, rz, rw, rl, rh, dir] of bpRamps) addRamp(rx, rz, rw, rl, rh, dir);

  // Giant neon stunt rings across the mega course
  const stuntRingMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.45,
    roughness: 0.3,
  });
  for (const [rx, ry, rz, rad] of [
    [-220, 26, -5400, 22],
    [0, 34, -5650, 28],
    [220, 26, -5020, 22],
    [0, 42, -6250, 32],
    [-1200, 30, -5450, 24],
    [1200, 30, -5450, 24],
    [-900, 36, -6300, 26],
    [900, 36, -6300, 26],
    [0, 44, -7100, 32],
    [-1650, 34, -6250, 24],
    [1650, 34, -5750, 24],
  ]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rad, 1.4, 10, 30), stuntRingMat);
    ring.position.set(rx, ry, rz);
    root.add(ring);
  }

  // 80 colorful modular proving-ground towers & obstacle blocks (instanced + solid collision!)
  const bpBlockGeo = new THREE.BoxGeometry(1, 1, 1);
  const bpBlockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.1 });
  const bpBlockColors = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0x6366f1, 0xec4899, 0x06b6d4];
  const bpBlocks: Array<[number, number, number, number, number, number]> = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 16; col++) {
      const idx = row * 16 + col;
      const bx = -1950 + col * 260;
      const bz = -4300 - row * 820;
      // Leave clear entry corridor straight down x=0 from Freeway
      if (Math.abs(bx) < 220 && row < 2) continue;
      const bw = 42 + seeded(idx * 3) * 48;
      const bd = 42 + seeded(idx * 5) * 48;
      const bh = 22 + seeded(idx * 7) * 95;
      if (overlapsRingRoad(bx, bz, Math.hypot(bw, bd) * 0.5 + 10)) continue;
      bpBlocks.push([bx, bz, bw, bh, bd, bpBlockColors[idx % bpBlockColors.length]]);
    }
  }
  const bpInst = new THREE.InstancedMesh(bpBlockGeo, bpBlockMat, bpBlocks.length);
  bpBlocks.forEach(([bx, bz, bw, bh, bd, col], i) => {
    dummy.position.set(bx, bh / 2, bz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(bw, bh, bd);
    dummy.updateMatrix();
    bpInst.setMatrixAt(i, dummy.matrix);
    cTmp.setHex(col);
    bpInst.setColorAt(i, cTmp);
    obstacles.push({ minX: bx - bw / 2, maxX: bx + bw / 2, minZ: bz - bd / 2, maxZ: bz + bd / 2, topY: bh });
  });
  bpInst.castShadow = false;
  bpInst.receiveShadow = true;
  bpInst.computeBoundingSphere();
  bpInst.frustumCulled = false;
  root.add(bpInst);

  // ALL destructible targets across the entire game consolidated in Baseplate Island!
  const bpTargetSpots: Array<[number, number, number, TargetEntity['kind']]> = [
    [-160, 0, -5100, 'ground'],
    [160, 0, -5100, 'ground'],
    [0, 0, -5780, 'fuel'],
    [-650, 0, -5300, 'crate'],
    [650, 0, -5300, 'crate'],
    [-1250, 0, -5950, 'radar'],
    [1250, 0, -5950, 'fuel'],
    [-900, 0, -7200, 'ground'],
    [900, 0, -7200, 'ground'],
    [0, 0, -7600, 'radar'],
    [-1750, 0, -6800, 'fuel'],
    [1750, 0, -6800, 'fuel'],
    [0, 62, -5600, 'balloon'],
    [-850, 74, -6400, 'balloon'],
    [850, 78, -6400, 'balloon'],
    [0, 92, -7400, 'balloon'],
    [-1450, 68, -5050, 'balloon'],
    [1450, 68, -5050, 'balloon'],
    // Consolidated targets from Freeway, City, Airport & Desert:
    [-320, 0, -4600, 'crate'],
    [320, 0, -4600, 'crate'],
    [-580, 0, -4820, 'ground'],
    [580, 0, -4820, 'ground'],
    [-980, 0, -4780, 'fuel'],
    [980, 0, -4780, 'fuel'],
    [-1520, 0, -4760, 'radar'],
    [1520, 0, -4760, 'radar'],
    [-420, 0, -5520, 'fuel'],
    [420, 0, -5520, 'ground'],
    [-880, 0, -5550, 'crate'],
    [880, 0, -5550, 'radar'],
    [-1420, 0, -5580, 'ground'],
    [1420, 0, -5580, 'fuel'],
    [-360, 0, -6380, 'radar'],
    [360, 0, -6380, 'fuel'],
    [-760, 0, -6620, 'ground'],
    [760, 0, -6620, 'ground'],
    [-1320, 0, -6650, 'crate'],
    [1320, 0, -6650, 'radar'],
    [-1880, 0, -6220, 'fuel'],
    [1880, 0, -6220, 'fuel'],
    [-480, 0, -7420, 'ground'],
    [480, 0, -7420, 'fuel'],
    [-1220, 0, -7640, 'radar'],
    [1220, 0, -7640, 'ground'],
    [-1820, 0, -7640, 'crate'],
    [1820, 0, -7640, 'fuel'],
    [-260, 0, -4250, 'ground'],
    [260, 0, -4250, 'fuel'],
    [-780, 0, -4250, 'crate'],
    [780, 0, -4250, 'crate'],
    [-1280, 0, -4250, 'radar'],
    [1280, 0, -4250, 'radar'],
    [-1950, 0, -4950, 'ground'],
    [1950, 0, -4950, 'ground'],
    [-1950, 0, -5720, 'fuel'],
    [1950, 0, -5720, 'fuel'],
    [-640, 0, -7920, 'radar'],
    [640, 0, -7920, 'radar'],
    [0, 0, -7950, 'fuel'],
    [-1560, 0, -7920, 'ground'],
    [1560, 0, -7920, 'ground'],
    [-280, 0, -6850, 'crate'],
    [280, 0, -6850, 'crate'],
    [-520, 82, -4900, 'balloon'],
    [520, 86, -4900, 'balloon'],
    [-1120, 96, -5400, 'balloon'],
    [1120, 98, -5400, 'balloon'],
    [-460, 112, -6200, 'balloon'],
    [460, 116, -6200, 'balloon'],
    [-1680, 108, -6400, 'balloon'],
    [1680, 114, -6400, 'balloon'],
    [-920, 128, -7150, 'balloon'],
    [920, 132, -7150, 'balloon'],
    [-1540, 140, -7520, 'balloon'],
    [1540, 142, -7520, 'balloon'],
    [0, 124, -4680, 'balloon'],
    [0, 148, -6700, 'balloon'],
  ];
  for (const [tx, ty, tz, kind] of bpTargetSpots) addTarget(tx, ty, tz, kind, 'baseplate');

  // =========================================================================
  // 3. CITY ISLAND (6000, 0, 0) — Sprawling 4900×4900 Metropolis
  // =========================================================================
  addIslandBase(6000, 0, 4900, 4900, ZONE_SLAB_TOP, 0x6b7280);
  const cityTex = tex.concrete.clone();
  cityTex.needsUpdate = true;
  cityTex.repeat.set(140, 140);
  const cityGround = new THREE.Mesh(
    new THREE.BoxGeometry(4900, ZONE_SLAB_THICKNESS, 4900),
    new THREE.MeshStandardMaterial({ map: cityTex, roughness: 0.84 })
  );
  cityGround.position.set(6000, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, 0);
  cityGround.receiveShadow = true;
  cityGround.frustumCulled = false;
  root.add(cityGround);

  // 9 N-S + 9 E-W thick raised city avenues (3/4 width = 33 units, every 500 units!)
  const aveTex = tex.roadStripe.clone();
  aveTex.needsUpdate = true;
  aveTex.repeat.set(1, 90);
  for (let offset = -2000; offset <= 2000; offset += 500) {
    addRoadSlab(6000 + offset, 0, CITY_AVENUE_WIDTH, 4800, 0.12, aveTex);
    const ewAve = addRoadSlab(6000, offset, CITY_AVENUE_WIDTH, 4800, 0.14, aveTex);
    ewAve.rotation.y = Math.PI / 2;
  }

  // Dense 10×10 Manhattan-style metropolis (4 buildings packed per block + setbacks + podiums + penthouses!)
  const bldgMatA = new THREE.MeshStandardMaterial({ map: tex.cityWindowA, roughness: 0.3, metalness: 0.58 });
  const bldgMatB = new THREE.MeshStandardMaterial({ map: tex.cityWindowB, roughness: 0.38, metalness: 0.45 });
  const bldgMatC = new THREE.MeshStandardMaterial({ map: tex.cityWindowC, roughness: 0.56, metalness: 0.18 });
  const podiumMat = new THREE.MeshStandardMaterial({ color: 0x3b4454, roughness: 0.68, metalness: 0.22 });
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const spireGeo = new THREE.CylinderGeometry(0.8, 2.6, 56, 6);
  const beaconGeo = new THREE.SphereGeometry(2.2, 8, 8);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

  type BldgRec = { cx: number; cz: number; w: number; h: number; d: number; tint: number; baseY?: number };
  const towersA: BldgRec[] = [];
  const towersB: BldgRec[] = [];
  const towersC: BldgRec[] = [];
  const podiums: BldgRec[] = [];
  const setbacks: BldgRec[] = [];
  const penthouses: BldgRec[] = [];
  const spires: Array<{ x: number; y: number; z: number }> = [];
  const cityHelipads: Array<{ x: number; y: number; z: number }> = [];
  const tintCool = [0xffffff, 0xc7e2f8, 0xdbeafe, 0xa7d3e8, 0xe2e8f0];
  const tintSlate = [0xffffff, 0xd1d5db, 0xcbd5e1, 0x9fb3c8, 0xe5e0d8];
  const tintWarm = [0xffffff, 0xe6d5c3, 0xd9b89c, 0xc8a48c, 0xded3c1];

  // Park block definitions (carve lush green spaces right inside the 10×10 skyscraper grid!)
  const isParkBlock = (bi: number, bj: number): boolean => {
    if (bi === 2 && (bj === 4 || bj === 5)) return true; // Entrance Welcome Park (near City spawn 4850,0)
    if ((bi === 4 || bi === 5) && (bj === 4 || bj === 5)) return true; // Grand Central Metropolis Park
    if (bi === 1 && bj === 1) return true; // NW Grove Park
    if (bi === 7 && bj === 1) return true; // NE Skyline Park
    if (bi === 1 && bj === 8) return true; // SW Lake Park
    if (bi === 7 && bj === 8) return true; // SE Botanical Park
    if (bi === 8 && bj === 4) return true; // Eastside Recreation Commons
    return false;
  };

  // Shared park geometry & material buckets for instanced trees, flowers & benches
  const parkGrassTex = tex.grass.clone();
  parkGrassTex.needsUpdate = true;
  parkGrassTex.repeat.set(8, 8);
  const parkLawnMat = new THREE.MeshStandardMaterial({ map: parkGrassTex, color: 0x65a34e, roughness: 0.92 });
  const parkPathMat = new THREE.MeshStandardMaterial({ color: 0xd6d3c9, roughness: 0.88 });
  const pondWaterMat = new THREE.MeshPhysicalMaterial({ color: 0x0ea5e9, roughness: 0.12, metalness: 0.15, clearcoat: 1 });
  const gazeboMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
  const gazeboRoofMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.6 });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.78 });
  const pitchLineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });

  const treePositions: Array<{ x: number; z: number; s: number; tint: number }> = [];
  const flowerPositions: Array<{ x: number; z: number; col: number }> = [];
  const benchPositions: Array<{ x: number; z: number; ry: number }> = [];
  const treeTints = [0x2f855a, 0x38a169, 0x4d7c0f, 0x15803d, 0x65a30d];
  const flowerColors = [0xef4444, 0xfacc15, 0xec4899, 0xf97316, 0xa855f7, 0xf8fafc];

  const addParkLawn = (cx: number, cz: number, w: number, d: number, style: 'fountain' | 'pond' | 'gazebo' | 'flowers' | 'pitch' | 'grove') => {
    // Lush lawn slab strictly between cityGround (-0.15) and city avenues (+0.12)
    const lawn = new THREE.Mesh(new THREE.BoxGeometry(w, 0.24, d), parkLawnMat);
    lawn.position.set(cx, -0.14, cz);
    lawn.receiveShadow = true;
    root.add(lawn);

    // Cross walking paths
    if (style !== 'pitch') {
      const pNS = new THREE.Mesh(new THREE.BoxGeometry(16, 0.06, d - 10), parkPathMat);
      pNS.position.set(cx, 0.01, cz);
      const pEW = new THREE.Mesh(new THREE.BoxGeometry(w - 10, 0.06, 16), parkPathMat);
      pEW.position.set(cx, 0.015, cz);
      root.add(pNS, pEW);
    }

    if (style === 'pond') {
      const pond = new THREE.Mesh(new THREE.CylinderGeometry(86, 86, 0.14, 28), pondWaterMat);
      pond.position.set(cx, 0.01, cz);
      const rim = new THREE.Mesh(new THREE.RingGeometry(85, 92, 28), parkPathMat);
      rim.rotation.x = -Math.PI / 2;
      rim.position.set(cx, 0.04, cz);
      root.add(pond, rim);
    } else if (style === 'gazebo') {
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(28, 30, 1.4, 8), gazeboMat);
      deck.position.set(cx, 0.7, cz);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(34, 16, 8), gazeboRoofMat);
      roof.position.set(cx, 20, cz);
      root.add(deck, roof);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const px = cx + Math.cos(a) * 24;
        const pz = cz + Math.sin(a) * 24;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 13, 6), gazeboMat);
        post.position.set(px, 7.5, pz);
        root.add(post);
        obstacles.push({
          minX: px - 1,
          maxX: px + 1,
          minZ: pz - 1,
          maxZ: pz + 1,
          minY: 1,
          topY: 14,
          shape: 'cylinder',
          cx: px,
          cz: pz,
          radius: 1.0,
        });
      }
      // Circular deck & elevated cone roof (open interior underneath!)
      obstacles.push({
        minX: cx - 30,
        maxX: cx + 30,
        minZ: cz - 30,
        maxZ: cz + 30,
        minY: 0,
        topY: 1.4,
        shape: 'cylinder',
        cx,
        cz,
        radius: 30,
        topRadius: 28,
      });
      obstacles.push({
        minX: cx - 34,
        maxX: cx + 34,
        minZ: cz - 34,
        maxZ: cz + 34,
        minY: 12,
        topY: 28,
        shape: 'cylinder',
        cx,
        cz,
        radius: 34,
        topRadius: 1.5,
      });
    } else if (style === 'pitch') {
      // Green recreation sports field with crisp white boundary & center circle
      const border = new THREE.Mesh(new THREE.PlaneGeometry(280, 180), pitchLineMat);
      border.rotation.x = -Math.PI / 2;
      border.position.set(cx, 0.03, cz);
      const inner = new THREE.Mesh(new THREE.PlaneGeometry(272, 172), parkLawnMat);
      inner.rotation.x = -Math.PI / 2;
      inner.position.set(cx, 0.04, cz);
      const midLine = new THREE.Mesh(new THREE.PlaneGeometry(3, 172), pitchLineMat);
      midLine.rotation.x = -Math.PI / 2;
      midLine.position.set(cx, 0.05, cz);
      const midCircle = new THREE.Mesh(new THREE.RingGeometry(24, 26.5, 28), pitchLineMat);
      midCircle.rotation.x = -Math.PI / 2;
      midCircle.position.set(cx, 0.05, cz);
      root.add(border, inner, midLine, midCircle);
    }

    // Scatter lush shade trees around the perimeter & park quadrants (never blocking pond/pitch center)
    const count = style === 'grove' ? 26 : style === 'pitch' ? 14 : 18;
    for (let i = 0; i < count; i++) {
      const rx = (seeded(cx + i * 17.3) - 0.5) * (w - 50);
      const rz = (seeded(cz + i * 29.7) - 0.5) * (d - 50);
      if (style === 'pond' && Math.hypot(rx, rz) < 102) continue;
      if (style === 'gazebo' && Math.hypot(rx, rz) < 52) continue;
      if (style === 'pitch' && Math.abs(rx) < 152 && Math.abs(rz) < 102) continue;
      if (style === 'fountain' && Math.hypot(rx, rz) < 95) continue;
      if (style !== 'pitch' && (Math.abs(rx) < 18 || Math.abs(rz) < 18)) continue;
      treePositions.push({
        x: cx + rx,
        z: cz + rz,
        s: 1.0 + seeded(cx * 0.1 + i * 7.1) * 0.95,
        tint: treeTints[i % treeTints.length],
      });
    }

    // Park benches along the outer stone walking paths (well clear of fountains, ponds & gazebos)
    if (style !== 'pitch') {
      const benchCandidates: Array<{ x: number; z: number; ry: number }> = [];
      for (const side of [-1, 1]) {
        benchCandidates.push({ x: cx + side * 124, z: cz + 14, ry: 0 });
        benchCandidates.push({ x: cx + side * 124, z: cz - 14, ry: Math.PI });
        benchCandidates.push({ x: cx + 14, z: cz + side * 124, ry: Math.PI / 2 });
        benchCandidates.push({ x: cx - 14, z: cz + side * 124, ry: -Math.PI / 2 });
      }
      for (const b of benchCandidates) {
        if (Math.hypot(b.x - 6000, b.z) < 96) continue; // Keep strictly clear of Grand Central Fountain
        if (style === 'pond' && Math.hypot(b.x - cx, b.z - cz) < 102) continue;
        if (style === 'gazebo' && Math.hypot(b.x - cx, b.z - cz) < 46) continue;
        if (CITY_WATER_FEATURES.some((wf) => Math.hypot(b.x - wf.x, b.z - wf.z) < wf.r + 8)) continue;
        benchPositions.push(b);
      }
    }

    // Colorful botanical flowerbeds
    const fCount = style === 'flowers' ? 38 : style === 'pitch' ? 0 : 14;
    for (let i = 0; i < fCount; i++) {
      const ang = (i / fCount) * Math.PI * 2;
      const dist = style === 'flowers' ? 36 + (i % 3) * 44 : 112 + (i % 2) * 32;
      const fx = cx + Math.cos(ang) * dist;
      const fz = cz + Math.sin(ang) * dist;
      if (Math.abs(fx - cx) > w / 2 - 22 || Math.abs(fz - cz) > d / 2 - 22) continue;
      if (CITY_WATER_FEATURES.some((wf) => Math.hypot(fx - wf.x, fz - wf.z) < wf.r + 6)) continue;
      flowerPositions.push({ x: fx, z: fz, col: flowerColors[i % flowerColors.length] });
    }
  };

  for (let bi = 0; bi < 10; bi++) {
    for (let bj = 0; bj < 10; bj++) {
      const bxOff = -2250 + bi * 500;
      const bzOff = -2250 + bj * 500;
      const blockX = 6000 + bxOff;
      const blockZ = bzOff;

      if (isParkBlock(bi, bj)) {
        // Grand Central Metropolis Park (fountain basin at center + 4 lush lawn quadrants!)
        if ((bi === 4 || bi === 5) && (bj === 4 || bj === 5)) {
          addParkLawn(blockX, blockZ, 444, 444, bi === 4 && bj === 4 ? 'fountain' : bi === 5 && bj === 5 ? 'gazebo' : bi === 4 && bj === 5 ? 'flowers' : 'pond');
          if (bi === 4 && bj === 4) {
            const fx = 6210;
            const basin = new THREE.Mesh(new THREE.CylinderGeometry(72, 76, 2.6, 32), roofMat);
            basin.position.set(fx, 1.3, 0);
            const water = new THREE.Mesh(
              new THREE.CylinderGeometry(66, 66, 0.35, 32),
              new THREE.MeshPhysicalMaterial({ color: 0x06b6d4, roughness: 0.1, metalness: 0.15, clearcoat: 1 })
            );
            water.position.set(fx, 2.65, 0);
            root.add(basin, water);
            obstacles.push({
              minX: fx - 76,
              maxX: fx + 76,
              minZ: -76,
              maxZ: 76,
              minY: 0,
              topY: 2.75,
              shape: 'cylinder',
              cx: fx,
              cz: 0,
              radius: 76,
              topRadius: 72,
            });
          }
        } else if (bi === 2 && bj === 4) {
          addParkLawn(blockX, blockZ, 444, 444, 'flowers');
        } else if (bi === 2 && bj === 5) {
          addParkLawn(blockX, blockZ, 444, 444, 'gazebo');
        } else if (bi === 1 && bj === 1) {
          addParkLawn(blockX, blockZ, 444, 444, 'grove');
        } else if (bi === 7 && bj === 1) {
          addParkLawn(blockX, blockZ, 444, 444, 'gazebo');
        } else if (bi === 1 && bj === 8) {
          addParkLawn(blockX, blockZ, 444, 444, 'pond');
        } else if (bi === 7 && bj === 8) {
          addParkLawn(blockX, blockZ, 444, 444, 'flowers');
        } else if (bi === 8 && bj === 4) {
          addParkLawn(blockX, blockZ, 444, 444, 'pitch');
        }
        continue;
      }

      // Distance from downtown core shapes the dramatic Manhattan skyline silhouette!
      const distFromCore = Math.hypot(bxOff, bzOff) / 2600;
      const seed = bi * 31 + bj * 17;

      // Pack 4 distinct buildings into every 456×456 city block (tight street walls + varied heights!)
      const isCornerTower = (bi + bj) % 3 === 0;
      const subLayout: Array<[number, number, number, number, boolean]> = isCornerTower
        ? [
            [-116, -112, 178, 172, true],
            [116, -112, 166, 162, false],
            [-116, 112, 168, 166, false],
            [116, 112, 176, 172, true],
          ]
        : [
            [-118, -116, 158, 158, false],
            [118, -116, 164, 156, true],
            [-118, 116, 162, 160, true],
            [118, 116, 158, 158, false],
          ];

      subLayout.forEach(([ox, oz, baseW, baseD, preferTall], si) => {
        const s = seeded(seed * 7 + si * 13);
        const s2 = seeded(seed * 11 + si * 19);
        const s3 = seeded(seed * 17 + si * 23);
        const cx = blockX + ox;
        const cz = blockZ + oz;
        const w = Math.round(baseW * (0.82 + s * 0.24));
        const d = Math.round(baseD * (0.82 + s2 * 0.24));
        if (overlapsRingRoad(cx, cz, Math.hypot(w, d) * 0.5 + 16)) return;

        // Mix towering skyscrapers, mid-rise offices, and brick apartments in every block
        const coreBoost = Math.pow(1 - Math.min(0.72, distFromCore * 0.72), 1.05);
        let h: number;
        if (preferTall || s3 > 0.68) {
          h = Math.round(coreBoost * (220 + s * 280) + 75);
        } else if (s3 > 0.28) {
          h = Math.round(coreBoost * (120 + s * 135) + 48);
        } else {
          // Low/mid-rise street-wall infill building so blocks feel completely filled!
          h = Math.round(38 + s * 56 + coreBoost * 34);
        }

        const bucket = (bi * 3 + bj * 5 + si) % 3;
        const rec: BldgRec = {
          cx,
          cz,
          w,
          h,
          d,
          tint:
            bucket === 0
              ? tintCool[(bi + si) % tintCool.length]
              : bucket === 1
              ? tintSlate[(bj + si) % tintSlate.length]
              : tintWarm[(bi + bj + si) % tintWarm.length],
        };
        if (bucket === 0) towersA.push(rec);
        else if (bucket === 1) towersB.push(rec);
        else towersC.push(rec);

        // Wide architectural street-level podium anchoring corner skyscrapers to the sidewalk
        if (h > 95) {
          const podH = 14 + Math.round(s2 * 10);
          const podW = w + 18;
          const podD = d + 18;
          podiums.push({
            cx,
            cz,
            w: podW,
            h: podH,
            d: podD,
            tint: 0x3b4454,
          });
          obstacles.push({
            minX: cx - podW / 2,
            maxX: cx + podW / 2,
            minZ: cz - podD / 2,
            maxZ: cz + podD / 2,
            minY: 0,
            topY: podH,
          });
        }

        // Main tower shaft + roof cap overhang (matches rendered roof slab at y = h + 4.4)
        const roofCapY = h + 4.4;
        obstacles.push({
          minX: cx - w / 2,
          maxX: cx + w / 2,
          minZ: cz - d / 2,
          maxZ: cz + d / 2,
          minY: 0,
          topY: h,
        });
        obstacles.push({
          minX: cx - (w + 4) / 2,
          maxX: cx + (w + 4) / 2,
          minZ: cz - (d + 4) / 2,
          maxZ: cz + (d + 4) / 2,
          minY: h,
          topY: roofCapY,
        });

        // Stepped setback crown tier on tall skyscrapers (exact stacked hitbox, zero invisible ledges!)
        const hasSetback = h > 190 && s2 > 0.35;
        const nearParkEdge = Math.abs(bxOff) <= 750 && Math.abs(bzOff) <= 750 && si === 0 && h > 170;
        if (hasSetback && cityHelipads.length < 8 && nearParkEdge) {
          // Reserve flat wide skyscraper roof for an iconic City rooftop helipad!
          cityHelipads.push({ x: cx, y: roofCapY, z: cz });
        } else if (hasSetback) {
          const tierW = Math.round(w * 0.62);
          const tierD = Math.round(d * 0.62);
          const tierH = Math.round(40 + s * 55);
          setbacks.push({ cx, cz, w: tierW, h: tierH, d: tierD, tint: rec.tint, baseY: roofCapY });
          obstacles.push({
            minX: cx - tierW / 2,
            maxX: cx + tierW / 2,
            minZ: cz - tierD / 2,
            maxZ: cz + tierD / 2,
            minY: roofCapY,
            topY: roofCapY + tierH,
          });
          const crownTop = roofCapY + tierH;
          if (crownTop > 290) {
            spires.push({ x: cx, y: crownTop, z: cz });
            obstacles.push({
              minX: cx - 2.6,
              maxX: cx + 2.6,
              minZ: cz - 2.6,
              maxZ: cz + 2.6,
              minY: crownTop,
              topY: crownTop + 56,
              shape: 'cylinder',
              cx,
              cz,
              radius: 2.6,
              topRadius: 0.9,
            });
          }
        } else if (h > 70 && s > 0.25) {
          // Rooftop mechanical / HVAC penthouse box with matching hitbox
          const phX = cx + (s2 - 0.5) * w * 0.25;
          const phZ = cz + (s3 - 0.5) * d * 0.25;
          const phW = Math.max(20, Math.round(w * 0.28));
          const phH = 10 + Math.round(s * 8);
          const phD = Math.max(20, Math.round(d * 0.28));
          penthouses.push({
            cx: phX,
            cz: phZ,
            w: phW,
            h: phH,
            d: phD,
            tint: 0x475569,
            baseY: roofCapY,
          });
          obstacles.push({
            minX: phX - phW / 2,
            maxX: phX + phW / 2,
            minZ: phZ - phD / 2,
            maxZ: phZ + phD / 2,
            minY: roofCapY,
            topY: roofCapY + phH,
          });
        }
      });

      // Add a bonus slender centerpiece tower inside busy downtown blocks so streets feel truly stacked!
      if (distFromCore < 0.72 && seeded(seed * 23) > 0.35 && !overlapsRingRoad(blockX, blockZ, 72)) {
        const s = seeded(seed * 29);
        const h = Math.round((1 - distFromCore * 0.45) * (150 + s * 170) + 65);
        const w = 78;
        const d = 78;
        const roofCapY = h + 4.4;
        const rec: BldgRec = {
          cx: blockX,
          cz: blockZ,
          w,
          h,
          d,
          tint: tintCool[(bi + bj) % tintCool.length],
        };
        if (seeded(seed * 31) > 0.5) towersA.push(rec);
        else towersB.push(rec);
        obstacles.push({
          minX: blockX - w / 2,
          maxX: blockX + w / 2,
          minZ: blockZ - d / 2,
          maxZ: blockZ + d / 2,
          minY: 0,
          topY: h,
        });
        obstacles.push({
          minX: blockX - (w + 4) / 2,
          maxX: blockX + (w + 4) / 2,
          minZ: blockZ - (d + 4) / 2,
          maxZ: blockZ + (d + 4) / 2,
          minY: h,
          topY: roofCapY,
        });
        if (h > 250) {
          spires.push({ x: blockX, y: roofCapY, z: blockZ });
          obstacles.push({
            minX: blockX - 2.6,
            maxX: blockX + 2.6,
            minZ: blockZ - 2.6,
            maxZ: blockZ + 2.6,
            minY: roofCapY,
            topY: roofCapY + 56,
            shape: 'cylinder',
            cx: blockX,
            cz: blockZ,
            radius: 2.6,
            topRadius: 0.9,
          });
        }
      }
    }
  }

  // Street-lining shade trees along every major City avenue (outside intersections, ring freeway & narrower 3/4 road!)
  for (let offset = -2000; offset <= 2000; offset += 500) {
    for (let z = -2250; z <= 2250; z += 500) {
      const tx1 = 6000 + offset + 27;
      const tz1 = z + 150;
      const tx2 = 6000 + offset - 27;
      const tz2 = z - 150;
      if (!overlapsRingRoad(tx1, tz1, 10)) {
        treePositions.push({ x: tx1, z: tz1, s: 0.95, tint: treeTints[Math.abs(offset + z) % treeTints.length] });
      }
      if (!overlapsRingRoad(tx2, tz2, 10)) {
        treePositions.push({ x: tx2, z: tz2, s: 0.95, tint: treeTints[Math.abs(offset - z) % treeTints.length] });
      }
    }
  }

  // Render all park & street trees efficiently via 2 InstancedMeshes (trunk + leafy canopy)
  if (treePositions.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.95, 1.35, 10, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
    const canopyGeo = new THREE.DodecahedronGeometry(6.8, 1);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, treePositions.length);
    treePositions.forEach((tr, i) => {
      dummy.position.set(tr.x, 5 * tr.s, tr.z);
      dummy.rotation.set(0, tr.x * 0.13, 0);
      dummy.scale.set(tr.s, tr.s, tr.s);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tr.x, 12.6 * tr.s, tr.z);
      dummy.scale.set(tr.s * 1.15, tr.s * 0.95, tr.s * 1.15);
      dummy.updateMatrix();
      canopyInst.setMatrixAt(i, dummy.matrix);
      cTmp.setHex(tr.tint);
      canopyInst.setColorAt(i, cTmp);
    });
    trunkInst.computeBoundingSphere();
    canopyInst.computeBoundingSphere();
    trunkInst.frustumCulled = false;
    canopyInst.frustumCulled = false;
    root.add(trunkInst, canopyInst);
  }

  // Instanced botanical flowerbeds across the city parks
  if (flowerPositions.length > 0) {
    const flowerGeo = new THREE.CylinderGeometry(6.5, 7.2, 0.9, 10);
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 });
    const flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerPositions.length);
    flowerPositions.forEach((fl, i) => {
      dummy.position.set(fl.x, 0.42, fl.z);
      dummy.rotation.set(0, i, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      flowerInst.setMatrixAt(i, dummy.matrix);
      cTmp.setHex(fl.col);
      flowerInst.setColorAt(i, cTmp);
    });
    flowerInst.computeBoundingSphere();
    flowerInst.frustumCulled = false;
    root.add(flowerInst);
  }

  // Instanced park benches along stone walking paths
  if (benchPositions.length > 0) {
    const benchGeo = new THREE.BoxGeometry(5.5, 1.3, 2.0);
    const benchInst = new THREE.InstancedMesh(benchGeo, benchMat, benchPositions.length);
    benchPositions.forEach((b, i) => {
      dummy.position.set(b.x, 0.65, b.z);
      dummy.rotation.set(0, b.ry, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      benchInst.setMatrixAt(i, dummy.matrix);
    });
    benchInst.computeBoundingSphere();
    benchInst.frustumCulled = false;
    root.add(benchInst);
  }

  const buildTowerBatch = (list: BldgRec[], mat: THREE.Material, yBase = 0, useTint = true) => {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(unitBox, mat, list.length);
    list.forEach((b, i) => {
      dummy.position.set(b.cx, yBase + b.h / 2, b.cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      if (useTint) {
        cTmp.setHex(b.tint);
        inst.setColorAt(i, cTmp);
      }
    });
    inst.receiveShadow = true;
    inst.computeBoundingSphere();
    inst.frustumCulled = false;
    root.add(inst);
  };
  buildTowerBatch(towersA, bldgMatA, 0, true);
  buildTowerBatch(towersB, bldgMatB, 0, true);
  buildTowerBatch(towersC, bldgMatC, 0, true);
  buildTowerBatch(podiums, podiumMat, 0, false);

  // Stepped setback upper tiers on skyscrapers (sits cleanly on top of roof cap)
  if (setbacks.length > 0) {
    const sbInst = new THREE.InstancedMesh(unitBox, bldgMatA, setbacks.length);
    setbacks.forEach((b, i) => {
      const baseTop = b.baseY ?? 0;
      dummy.position.set(b.cx, baseTop + b.h / 2, b.cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      sbInst.setMatrixAt(i, dummy.matrix);
      cTmp.setHex(b.tint);
      sbInst.setColorAt(i, cTmp);
    });
    sbInst.computeBoundingSphere();
    sbInst.frustumCulled = false;
    root.add(sbInst);
  }

  // Roof caps for all buildings in 1 instanced draw call
  const allTowers = [...towersA, ...towersB, ...towersC];
  const capInst = new THREE.InstancedMesh(unitBox, roofMat, allTowers.length);
  allTowers.forEach((b, i) => {
    dummy.position.set(b.cx, b.h + 2.2, b.cz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w + 4, 4.4, b.d + 4);
    dummy.updateMatrix();
    capInst.setMatrixAt(i, dummy.matrix);
  });
  capInst.computeBoundingSphere();
  capInst.frustumCulled = false;
  root.add(capInst);

  // Rooftop mechanical penthouses / HVAC housings for rich aerial detail
  if (penthouses.length > 0) {
    const phInst = new THREE.InstancedMesh(unitBox, podiumMat, penthouses.length);
    penthouses.forEach((p, i) => {
      const baseTop = p.baseY ?? 0;
      dummy.position.set(p.cx, baseTop + p.h / 2, p.cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(p.w, p.h, p.d);
      dummy.updateMatrix();
      phInst.setMatrixAt(i, dummy.matrix);
    });
    phInst.computeBoundingSphere();
    phInst.frustumCulled = false;
    root.add(phInst);
  }

  // City Rooftop Helipads on prime skyscrapers around Grand Central Park
  for (const hp of cityHelipads) {
    addHelipad(hp.x, hp.y, hp.z, 26, true);
  }

  // Spires & red aviation beacons on supertall towers
  if (spires.length > 0) {
    const spireInst = new THREE.InstancedMesh(spireGeo, steelMat, spires.length);
    const beaconInst = new THREE.InstancedMesh(beaconGeo, beaconMat, spires.length);
    spires.forEach((sp, i) => {
      dummy.position.set(sp.x, sp.y + 28, sp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      spireInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(sp.x, sp.y + 56, sp.z);
      dummy.updateMatrix();
      beaconInst.setMatrixAt(i, dummy.matrix);
    });
    spireInst.computeBoundingSphere();
    beaconInst.computeBoundingSphere();
    spireInst.frustumCulled = false;
    beaconInst.frustumCulled = false;
    root.add(spireInst, beaconInst);
  }

  // (City targets moved to Baseplate Island!)

  // =========================================================================
  // 4. AIRPORT ISLAND (0, 0, 6350) — International 6300×4300 Mega-Airport
  // =========================================================================
  addIslandBase(0, 6350, 6300, 4300, ZONE_SLAB_TOP, 0x71717a);
  const airTex = tex.concrete.clone();
  airTex.needsUpdate = true;
  airTex.repeat.set(180, 130);
  const airportApron = new THREE.Mesh(
    new THREE.BoxGeometry(6300, ZONE_SLAB_THICKNESS, 4300),
    new THREE.MeshStandardMaterial({ map: airTex, roughness: 0.88 })
  );
  airportApron.position.set(0, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, 6350);
  airportApron.receiveShadow = true;
  airportApron.frustumCulled = false;
  root.add(airportApron);

  // 4 massive parallel East-West international runways (4600 long × 88 wide!)
  for (const rz of AIRPORT_RUNWAY_ZS) {
    const rw = addRoadSlab(0, rz, 88, 4600, 0.17, tex.runway);
    rw.rotation.y = Math.PI / 2;
  }

  // Main apron taxiway + 3 north-south connector taxiways (3/4 width!)
  const mainTaxi = addRoadSlab(0, 5300, TAXIWAY_MAIN_WIDTH, 4800, 0.125, tex.asphalt);
  mainTaxi.rotation.y = Math.PI / 2;
  for (const tx of [-1850, 0, 1850]) {
    addRoadSlab(tx, 6200, TAXIWAY_SIDE_WIDTH, 2000, 0.12, tex.asphalt);
  }

  // Grand International Terminal Building & Glass Concourses
  const termMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.18 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0ea5e9, roughness: 0.12, metalness: 0.5, clearcoat: 1 });
  const mainTerm = new THREE.Mesh(new THREE.BoxGeometry(820, 42, 130), termMat);
  mainTerm.position.set(0, 21, 5020);
  mainTerm.castShadow = true;
  const termGlass = new THREE.Mesh(new THREE.BoxGeometry(824, 24, 134), glassMat);
  termGlass.position.set(0, 22, 5020);
  root.add(mainTerm, termGlass);
  obstacles.push({ minX: -412, maxX: 412, minZ: 4953, maxZ: 5087, topY: 42 });

  // Concourse piers extending onto the tarmac
  for (const px of [-260, 260]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(46, 22, 210), termMat);
    pier.position.set(px, 11, 5180);
    root.add(pier);
    obstacles.push({ minX: px - 23, maxX: px + 23, minZ: 5075, maxZ: 5285, topY: 22 });
  }

  // Rooftop Helipads on Main Terminal (3 pads!) & Concourse Piers (2 pads!)
  addHelipad(-270, 42, 5020, 26, false);
  addHelipad(0, 42, 5020, 28, true);
  addHelipad(270, 42, 5020, 26, false);
  addHelipad(-260, 22, 5235, 19, false);
  addHelipad(260, 22, 5235, 19, false);

  // Main Airport Control Tower (160 units tall with spinning radar + cantilevered sky-helipad!)
  const towerShaft = new THREE.Mesh(new THREE.BoxGeometry(34, 130, 34), termMat);
  towerShaft.position.set(620, 65, 5020);
  towerShaft.castShadow = true;
  const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(32, 24, 20, 8), glassMat);
  towerCab.position.set(620, 140, 5020);
  const towerRoof = new THREE.Mesh(new THREE.CylinderGeometry(36, 36, 4.5, 8), roofMat);
  towerRoof.position.set(620, 152, 5020);
  const radarDish = new THREE.Group();
  radarDish.position.set(620, 162, 5020);
  const rMast = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 12, 8), steelMat);
  const rBar = new THREE.Mesh(new THREE.BoxGeometry(34, 4.8, 2.4), new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 }));
  rBar.position.y = 6.5;
  radarDish.add(rMast, rBar);
  root.add(towerShaft, towerCab, towerRoof, radarDish);
  obstacles.push({ minX: 603, maxX: 637, minZ: 5003, maxZ: 5037, minY: 0, topY: 130 });
  obstacles.push({
    minX: 588, maxX: 652, minZ: 4988, maxZ: 5052, minY: 130, topY: 150,
    shape: 'cylinder', cx: 620, cz: 5020, radius: 24, topRadius: 32,
  });
  obstacles.push({
    minX: 584, maxX: 656, minZ: 4984, maxZ: 5056, minY: 150, topY: 154.25,
    shape: 'cylinder', cx: 620, cz: 5020, radius: 36, topRadius: 36,
  });

  // Cantilevered Sky-Helipad Platform attached beside the Main Control Tower
  const towerArm = new THREE.Mesh(new THREE.BoxGeometry(48, 3.6, 16), steelMat);
  towerArm.position.set(658, 126, 5020);
  const towerStrut = new THREE.Mesh(new THREE.BoxGeometry(42, 2.4, 10), steelMat);
  towerStrut.position.set(654, 114, 5020);
  towerStrut.rotation.z = 0.48;
  root.add(towerArm, towerStrut);
  addHelipad(684, 128, 5020, 24, true);
  obstacles.push({ minX: 634, maxX: 682, minZ: 5012, maxZ: 5028, minY: 124.2, topY: 127.8 });
  obstacles.push({
    minX: 659, maxX: 709, minZ: 4995, maxZ: 5045, minY: 127.7, topY: 128.45,
    shape: 'cylinder', cx: 684, cz: 5020, radius: 25, topRadius: 24,
  });

  // Secondary West Cargo Control Tower
  const tower2Shaft = new THREE.Mesh(new THREE.BoxGeometry(26, 95, 26), termMat);
  tower2Shaft.position.set(-1400, 47.5, 5020);
  const tower2Cab = new THREE.Mesh(new THREE.CylinderGeometry(24, 18, 16, 8), glassMat);
  tower2Cab.position.set(-1400, 102, 5020);
  const tower2Roof = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 4.0, 8), roofMat);
  tower2Roof.position.set(-1400, 112, 5020);
  root.add(tower2Shaft, tower2Cab, tower2Roof);
  obstacles.push({ minX: -1413, maxX: -1387, minZ: 5007, maxZ: 5033, minY: 0, topY: 95 });
  obstacles.push({
    minX: -1424, maxX: -1376, minZ: 4996, maxZ: 5044, minY: 94, topY: 110,
    shape: 'cylinder', cx: -1400, cz: 5020, radius: 18, topRadius: 24,
  });
  obstacles.push({
    minX: -1428, maxX: -1372, minZ: 4992, maxZ: 5048, minY: 110, topY: 114,
    shape: 'cylinder', cx: -1400, cz: 5020, radius: 28, topRadius: 28,
  });
  addHelipad(-1400, 114, 5020, 22, false);

  // Airport Fire & Rescue Station (with rooftop helipad for Bell Rescue Chopper!)
  const fireMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55, metalness: 0.2 });
  const bayDoorMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.6 });
  const fireBldg = new THREE.Mesh(new THREE.BoxGeometry(132, 22, 86), termMat);
  fireBldg.position.set(-480, 11, 5440);
  fireBldg.castShadow = true;
  const fireBand = new THREE.Mesh(new THREE.BoxGeometry(134, 4.2, 88), fireMat);
  fireBand.position.set(-480, 19, 5440);
  root.add(fireBldg, fireBand);
  for (let b = -1; b <= 1; b++) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(26, 13, 1.5), bayDoorMat);
    door.position.set(-480 + b * 36, 6.5, 5483.5);
    root.add(door);
  }
  obstacles.push({ minX: -546, maxX: -414, minZ: 5397, maxZ: 5483, topY: 22 });
  addHelipad(-480, 22, 5440, 25, true);

  // VIP Executive Aviation Lounge (with rooftop helipad for SkyLiner VIP Heli!)
  const vipBldg = new THREE.Mesh(new THREE.BoxGeometry(142, 26, 86), termMat);
  vipBldg.position.set(520, 13, 5440);
  vipBldg.castShadow = true;
  const vipGlass = new THREE.Mesh(new THREE.BoxGeometry(145, 14, 89), glassMat);
  vipGlass.position.set(520, 14, 5440);
  root.add(vipBldg, vipGlass);
  obstacles.push({ minX: 449, maxX: 591, minZ: 5397, maxZ: 5483, topY: 26 });
  addHelipad(520, 26, 5440, 25, true);

  // West Air Base Command HQ (with rooftop helipad for AH-64 Apache Gunship!)
  const milMat = new THREE.MeshStandardMaterial({ color: 0x3f4f46, roughness: 0.68, metalness: 0.25 });
  const westHQ = new THREE.Mesh(new THREE.BoxGeometry(210, 34, 140), milMat);
  westHQ.position.set(-1850, 17, 5020);
  westHQ.castShadow = true;
  const westTrim = new THREE.Mesh(new THREE.BoxGeometry(214, 4, 144), roofMat);
  westTrim.position.set(-1850, 32.5, 5020);
  root.add(westHQ, westTrim);
  obstacles.push({ minX: -1955, maxX: -1745, minZ: 4950, maxZ: 5090, topY: 34 });
  addHelipad(-1850, 34, 5020, 28, true);

  // East Cargo Operations Center (with twin rooftop helipads for UH-60 Blackhawk!)
  const cargoMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.62, metalness: 0.28 });
  const eastOps = new THREE.Mesh(new THREE.BoxGeometry(240, 32, 145), cargoMat);
  eastOps.position.set(1850, 16, 5020);
  eastOps.castShadow = true;
  const eastTrim = new THREE.Mesh(new THREE.BoxGeometry(244, 4, 149), bayDoorMat);
  eastTrim.position.set(1850, 28, 5020);
  root.add(eastOps, eastTrim);
  obstacles.push({ minX: 1730, maxX: 1970, minZ: 4947, maxZ: 5093, topY: 32 });
  addHelipad(1850, 32, 5020, 27, true);
  addHelipad(1775, 32, 5020, 20, false);

  // South Heliport & Maintenance Complex (fills the open expanse behind Runway 4!)
  for (const [sx, w, h, d] of [
    [-680, 180, 24, 110],
    [0, 240, 30, 125],
    [680, 180, 24, 110],
  ]) {
    const bldg = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), sx === 0 ? termMat : cargoMat);
    bldg.position.set(sx, h / 2, 7680);
    bldg.castShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 3, 5, d + 3), sx === 0 ? glassMat : roofMat);
    band.position.set(sx, h * 0.6, 7680);
    root.add(bldg, band);
    obstacles.push({ minX: sx - w / 2, maxX: sx + w / 2, minZ: 7680 - d / 2, maxZ: 7680 + d / 2, topY: h });
    addHelipad(sx, h, 7680, 25, sx === 0);
  }

  // Ground-Level Apron Heliport Pads (front & center for quick walk-up access!)
  addHelipad(-140, 0.14, 5390, 22, false);
  addHelipad(0, 0.14, 5390, 25, true);
  addHelipad(140, 0.14, 5390, 22, false);

  // 8 Colossal Arched Hangars (west & east cargo maintenance bays!)
  const hangarMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.55, metalness: 0.45, side: THREE.DoubleSide });
  const addHangar = (x: number, z: number) => {
    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(58, 58, 130, 22, 1, false, 0, Math.PI),
      hangarMat
    );
    arch.rotation.z = Math.PI / 2;
    arch.rotation.y = Math.PI / 2;
    arch.position.set(x, 0, z);
    arch.castShadow = true;
    arch.receiveShadow = true;
    root.add(arch);
    // 5 stepped slices closely matching the curved Quonset arch profile
    const archSlices = [
      [-58, -36, 36],
      [-36, -16, 51],
      [-16, 16, 58],
      [16, 36, 51],
      [36, 58, 36],
    ];
    for (const [dz0, dz1, sliceH] of archSlices) {
      obstacles.push({
        minX: x - 65,
        maxX: x + 65,
        minZ: z + dz0,
        maxZ: z + dz1,
        minY: 0,
        topY: sliceH,
      });
    }
  };
  for (const hx of [-1150, -960, -770, -580]) addHangar(hx, 4980);
  for (const hx of [960, 1150, 1340, 1530]) addHangar(hx, 4980);

  // Aviation Fuel Farm (West side: 12 cylindrical white tanks + yellow containment berm)
  const fuelTankGeo = new THREE.CylinderGeometry(16, 16, 22, 16);
  const fuelTankMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.35 });
  const fuelInst = new THREE.InstancedMesh(fuelTankGeo, fuelTankMat, 12);
  let fti = 0;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      const fx = -2380 + col * 62;
      const fz = 5480 + row * 64;
      dummy.position.set(fx, 11, fz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fuelInst.setMatrixAt(fti++, dummy.matrix);
      obstacles.push({
        minX: fx - 16,
        maxX: fx + 16,
        minZ: fz - 16,
        maxZ: fz + 16,
        minY: 0,
        topY: 22,
        shape: 'cylinder',
        cx: fx,
        cz: fz,
        radius: 16,
        topRadius: 16,
      });
    }
  }
  fuelInst.computeBoundingSphere();
  fuelInst.frustumCulled = false;
  root.add(fuelInst);

  // East Cargo Container Yard (36 vibrant stacked shipping containers via InstancedMesh!)
  const contGeo = new THREE.BoxGeometry(28, 10.5, 11);
  const contMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0.25 });
  const contColors = [0xef4444, 0x0284c7, 0xf59e0b, 0x10b981, 0x475569, 0xea580c];
  const contInst = new THREE.InstancedMesh(contGeo, contMat, 36);
  let cti = 0;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      const cx = 2050 + col * 42;
      const cz = 5420 + row * 34;
      const stack = (row + col) % 3 === 0 ? 2 : 1;
      for (let s = 0; s < stack && cti < 36; s++) {
        dummy.position.set(cx, 5.25 + s * 10.6, cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        contInst.setMatrixAt(cti, dummy.matrix);
        cTmp.setHex(contColors[cti % contColors.length]);
        contInst.setColorAt(cti, cTmp);
        cti++;
      }
      obstacles.push({ minX: cx - 14, maxX: cx + 14, minZ: cz - 5.5, maxZ: cz + 5.5, topY: stack * 10.6 });
    }
  }
  contInst.count = cti;
  contInst.computeBoundingSphere();
  contInst.frustumCulled = false;
  root.add(contInst);

  // Instanced Runway Edge Beacon Lights along all 4 parallel runways
  const edgeGeo = new THREE.CylinderGeometry(0.65, 0.85, 1.1, 6);
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  const edgePts: Array<[number, number]> = [];
  for (const rz of AIRPORT_RUNWAY_ZS) {
    for (let lx = -2200; lx <= 2200; lx += 220) {
      edgePts.push([lx, rz - 46], [lx, rz + 46]);
    }
  }
  const edgeInst = new THREE.InstancedMesh(edgeGeo, edgeMat, edgePts.length);
  edgePts.forEach(([ex, ez], i) => {
    dummy.position.set(ex, 0.65, ez);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    edgeInst.setMatrixAt(i, dummy.matrix);
  });
  edgeInst.computeBoundingSphere();
  edgeInst.frustumCulled = false;
  root.add(edgeInst);

  // Landscaped Green Median Strips along the Airport terminal boulevard
  for (const lx of [-240, 240]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(110, 0.24, 340), parkLawnMat);
    strip.position.set(lx, -0.02, 4680);
    strip.receiveShadow = true;
    root.add(strip);
  }
  // Airport entrance shade trees
  const airTrunkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.95, 1.35, 10, 6), new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 }), 24);
  const airCanopyInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(6.8, 1), new THREE.MeshStandardMaterial({ color: 0x2f855a, roughness: 0.85 }), 24);
  let ati = 0;
  for (const lx of [-240, 240]) {
    for (let z = 4540; z <= 4820; z += 56) {
      dummy.position.set(lx, 5, z);
      dummy.rotation.set(0, z * 0.1, 0);
      dummy.scale.set(1.05, 1.05, 1.05);
      dummy.updateMatrix();
      airTrunkInst.setMatrixAt(ati, dummy.matrix);
      dummy.position.set(lx, 12.6, z);
      dummy.scale.set(1.2, 0.95, 1.2);
      dummy.updateMatrix();
      airCanopyInst.setMatrixAt(ati, dummy.matrix);
      ati++;
    }
  }
  airTrunkInst.count = ati;
  airCanopyInst.count = ati;
  airTrunkInst.computeBoundingSphere();
  airCanopyInst.computeBoundingSphere();
  root.add(airTrunkInst, airCanopyInst);

  // All Aircraft Spawn Pads (8 airplanes on the apron + 6 helicopters on rooftop/tarmac helipads!)
  let planeIdx = 0;
  const aircraftSpawns = AIRCRAFT.map((def, defIndex) => {
    if (def.kind === 'helicopter') {
      const [sx, sy, sz] = def.spawnOffset;
      return { x: sx, y: sy + 0.45, z: sz, yaw: def.yaw, defIndex };
    }
    const sx = -840 + planeIdx * 240;
    const sz = 5560;
    planeIdx++;
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(18, 21, 28),
      new THREE.MeshBasicMaterial({ color: def.accent, side: THREE.DoubleSide })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(sx, 0.2, sz);
    root.add(pad);
    return { x: sx, y: 0, z: sz, yaw: def.yaw, defIndex };
  });

  // (Airport targets and ramps moved to Baseplate Island!)

  // =========================================================================
  // 5. DESERT ISLAND (-6000, 0, 0) — Vast 4900×4900 Red Rock Canyon
  // =========================================================================
  addIslandBase(-6000, 0, 4900, 4900, ZONE_SLAB_TOP, 0xa85532);
  const desertTex = tex.desertSand.clone();
  desertTex.needsUpdate = true;
  desertTex.repeat.set(180, 180);
  const desertSlab = new THREE.Mesh(
    new THREE.BoxGeometry(4900, ZONE_SLAB_THICKNESS, 4900),
    new THREE.MeshStandardMaterial({ map: desertTex, roughness: 0.96, metalness: 0.0 })
  );
  desertSlab.position.set(-6000, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, 0);
  desertSlab.receiveShadow = true;
  desertSlab.frustumCulled = false;
  root.add(desertSlab);

  // North-South Desert Canyon Highway crossing the valley (3/4 width!)
  const desertRoad = addRoadSlab(-6000, 0, DESERT_ROAD_WIDTH, 4800, 0.125, tex.asphalt, 0x7c2d12);
  void desertRoad;

  // 28 Colossal Red Rock Mesas & Buttes (all solid collision + grappleable cliffs!)
  const mesaMat = new THREE.MeshStandardMaterial({ color: 0xb4532a, roughness: 0.94, metalness: 0.02 });
  const mesas: Array<[number, number, number, number]> = [
    [-7400, -1600, 220, 285],
    [-7500, 1500, 245, 310],
    [-4650, -1600, 165, 195],
    [-4700, 1650, 185, 225],
    [-7950, 0, 210, 295],
    [-6000, -1950, 175, 215],
    [-6000, 1950, 195, 240],
    [-7100, -780, 145, 190],
    [-7150, 820, 160, 220],
    [-5150, -860, 130, 165],
    [-5200, 860, 140, 180],
    [-6550, -1250, 155, 205],
    [-6550, 1250, 150, 200],
    [-4150, -900, 115, 145],
    [-4150, 950, 125, 160],
    [-7750, -820, 160, 240],
    [-7800, 840, 175, 255],
    [-5600, -1450, 125, 165],
    [-5600, 1450, 135, 175],
    [-6400, -560, 110, 150],
    [-6400, 560, 115, 155],
    [-4450, -1980, 150, 185],
    [-4450, 1980, 160, 195],
    [-7350, -2100, 180, 245],
    [-7350, 2100, 185, 260],
  ];
  for (const [mx, mz, mr, mh] of mesas) {
    if (overlapsRingRoad(mx, mz, mr + 14)) continue;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(mr * 0.68, mr, mh, 9), mesaMat);
    m.position.set(mx, mh / 2, mz);
    m.receiveShadow = true;
    root.add(m);
    obstacles.push({
      minX: mx - mr,
      maxX: mx + mr,
      minZ: mz - mr,
      maxZ: mz + mr,
      minY: 0,
      topY: mh,
      shape: 'cylinder',
      cx: mx,
      cz: mz,
      radius: mr,
      topRadius: mr * 0.68,
    });
  }

  // 6 Giant Natural Sandstone Arches (wide enough to fly fighter jets right through!)
  for (const [ax, az, radius, tube, rot] of [
    [-6100, -780, 125, 22, Math.PI / 2],
    [-6850, 740, 115, 20, Math.PI / 3],
    [-5350, -450, 95, 16, Math.PI / 6],
    [-7450, -280, 135, 24, 0],
    [-5550, 1150, 105, 18, Math.PI / 4],
    [-6750, -1500, 120, 21, -Math.PI / 3],
  ]) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 10, 26, Math.PI), mesaMat);
    arch.position.set(ax, 0, az);
    arch.rotation.y = rot;
    root.add(arch);
  }

  // (Desert ramps & targets moved to Baseplate Island!)

  // Desert Village: adobe houses, central oasis well, bazaar stalls, palms & lanterns
  const [vx, vz] = DESERT_VILLAGE_CENTER;
  const plazaMat = new THREE.MeshStandardMaterial({ color: 0xd6b48a, roughness: 0.94 });
  const adobePalette = [0xd99b66, 0xc98856, 0xe4b888, 0xb8764a, 0xd4a373];
  const timberMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.88 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.82 });
  const awningPalette = [0xdc2626, 0x0284c7, 0xf59e0b, 0x059669];
  const palmLeafMat = new THREE.MeshStandardMaterial({ color: 0x3f7a2e, roughness: 0.85, side: THREE.DoubleSide });
  const wellStoneMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.86 });
  const oasisWaterMat = new THREE.MeshPhysicalMaterial({ color: 0x0ea5e9, roughness: 0.12, metalness: 0.15, clearcoat: 1 });
  const villageGlowMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

  // Village packed-sand plaza + dirt trail straight to the Desert Island highway
  const vPlaza = new THREE.Mesh(new THREE.BoxGeometry(260, 0.14, 240), plazaMat);
  vPlaza.position.set(vx, -0.09, vz);
  vPlaza.receiveShadow = true;
  root.add(vPlaza);
  const vPath = new THREE.Mesh(new THREE.BoxGeometry(22, 0.12, 340), plazaMat);
  vPath.position.set(vx, -0.1, vz - 180);
  vPath.receiveShadow = true;
  root.add(vPath);

  // Central Oasis Well / Fountain (cylindrical hitbox)
  const wellBase = new THREE.Mesh(new THREE.CylinderGeometry(16, 17.5, 2.2, 16), wellStoneMat);
  wellBase.position.set(vx, 1.1, vz);
  wellBase.receiveShadow = true;
  const wellWater = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 13.5, 0.4, 16), oasisWaterMat);
  wellWater.position.set(vx, 2.15, vz);
  const wellRim = new THREE.Mesh(new THREE.CylinderGeometry(17.5, 18.2, 1.0, 16), wellStoneMat);
  wellRim.position.set(vx, 0.5, vz);
  root.add(wellBase, wellWater, wellRim);
  obstacles.push({
    minX: vx - 17.5,
    maxX: vx + 17.5,
    minZ: vz - 17.5,
    maxZ: vz + 17.5,
    minY: 0,
    topY: 2.3,
    shape: 'cylinder',
    cx: vx,
    cz: vz,
    radius: 17.5,
    topRadius: 16,
  });

  // 10 Adobe Desert Houses ringing the village plaza (accurate solid hitboxes)
  const villageHouses: Array<[number, number, number, number, number, number]> = [
    [-86, -78, 34, 15, 24, 0],
    [-26, -86, 28, 12, 22, 1],
    [42, -84, 36, 18, 26, 2],
    [92, -64, 26, 13, 28, 3],
    [-98, -14, 28, 14, 32, 4],
    [98, 4, 30, 16, 30, 0],
    [-92, 58, 32, 13, 24, 2],
    [-34, 82, 34, 17, 26, 1],
    [34, 84, 28, 13, 22, 3],
    [88, 72, 32, 15, 26, 4],
  ];
  for (let hi = 0; hi < villageHouses.length; hi++) {
    const [ox, oz, w, h, d, pal] = villageHouses[hi];
    const hx = vx + ox;
    const hz = vz + oz;
    const wallMat = new THREE.MeshStandardMaterial({ color: adobePalette[pal], roughness: 0.92 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    body.position.set(hx, h / 2, hz);
    body.castShadow = true;
    body.receiveShadow = true;
    // Slight rooftop parapet lip for authentic adobe silhouette
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(w + 1.4, 1.4, d + 1.4), wallMat);
    parapet.position.set(hx, h + 0.7, hz);
    // Wooden roof vigas (protruding log beams)
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w + 3.2, 0.7, 1.0), timberMat);
    beam.position.set(hx, h - 1.1, hz);
    // Recessed door facing toward plaza center
    const doorZ = oz < 0 ? hz + d / 2 + 0.15 : hz - d / 2 - 0.15;
    const door = new THREE.Mesh(new THREE.BoxGeometry(4.2, 6.2, 0.4), doorMat);
    door.position.set(hx, 3.1, doorZ);
    root.add(body, parapet, beam, door);

    // Warm desert lantern post outside alternating doorways
    if (hi % 2 === 0) {
      const lpX = hx + (w * 0.25);
      const lpZ = oz < 0 ? hz + d / 2 + 4.5 : hz - d / 2 - 4.5;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 7, 6), timberMat);
      post.position.set(lpX, 3.5, lpZ);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.9), villageGlowMat);
      lamp.position.set(lpX, 7.2, lpZ);
      root.add(post, lamp);
    }

    obstacles.push({
      minX: hx - w / 2,
      maxX: hx + w / 2,
      minZ: hz - d / 2,
      maxZ: hz + d / 2,
      minY: 0,
      topY: h + 1.4,
    });
  }

  // 4 Colorful Bazaar Market Stalls around the central oasis well
  const stallOffsets: Array<[number, number, number]> = [
    [-44, -22, 0],
    [44, -22, 1],
    [-44, 28, 2],
    [44, 28, 3],
  ];
  for (const [ox, oz, ci2] of stallOffsets) {
    const sx = vx + ox;
    const sz = vz + oz;
    const awningMat = new THREE.MeshStandardMaterial({ color: awningPalette[ci2], roughness: 0.72 });
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(14, 0.6, 10), awningMat);
    canopy.position.set(sx, 7.6, sz);
    canopy.rotation.x = oz < 0 ? 0.14 : -0.14;
    const counter = new THREE.Mesh(new THREE.BoxGeometry(12, 2.2, 4.2), timberMat);
    counter.position.set(sx, 1.1, sz);
    root.add(canopy, counter);
    for (const pxOff of [-6.2, 6.2]) {
      for (const pzOff of [-4.2, 4.2]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 7.6, 6), timberMat);
        pole.position.set(sx + pxOff, 3.8, sz + pzOff);
        root.add(pole);
      }
    }
    obstacles.push({
      minX: sx - 6.2,
      maxX: sx + 6.2,
      minZ: sz - 2.3,
      maxZ: sz + 2.3,
      minY: 0,
      topY: 2.3,
    });
  }

  // Oasis Date Palm Trees framing the well & village corners
  const palmSpots: Array<[number, number]> = [
    [-26, -26], [26, -26], [-26, 26], [26, 26],
    [-116, -98], [118, -94], [-116, 98], [118, 96],
    [0, -108], [0, 108],
  ];
  for (let pi = 0; pi < palmSpots.length; pi++) {
    const [ox, oz] = palmSpots[pi];
    const px = vx + ox;
    const pz = vz + oz;
    const pH = 14 + (pi % 3) * 3;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.95, pH, 7), timberMat);
    trunk.position.set(px, pH / 2, pz);
    trunk.rotation.z = (pi % 2 === 0 ? 1 : -1) * 0.08;
    root.add(trunk);
    for (let f = 0; f < 6; f++) {
      const a = (f / 6) * Math.PI * 2;
      const frond = new THREE.Mesh(new THREE.ConeGeometry(1.9, 9.5, 5), palmLeafMat);
      frond.position.set(px + Math.cos(a) * 3.8, pH - 0.2, pz + Math.sin(a) * 3.8);
      frond.rotation.order = 'YXZ';
      frond.rotation.y = -a + Math.PI / 2;
      frond.rotation.x = Math.PI * 0.36;
      root.add(frond);
    }
  }

  // 420 Instanced Saguaro Cacti scattered across the vast valley (kept clear of Desert Village!)
  const cactusMat = new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.85 });
  const cactusTrunkGeo = new THREE.CylinderGeometry(0.95, 1.25, 12, 7);
  const cactusCount = 420;
  const cactusInst = new THREE.InstancedMesh(cactusTrunkGeo, cactusMat, cactusCount);
  let ci = 0;
  for (let i = 0; i < cactusCount; i++) {
    const cx = -3700 - seeded(i * 3.1) * 4600;
    const cz = -2300 + seeded(i * 7.3) * 4600;
    if (Math.abs(cz) < 60 || Math.abs(cx + 6000) < 55) continue;
    if (Math.abs(cx - vx) < 165 && Math.abs(cz - vz) < 165) continue;
    const s = 0.8 + seeded(i * 11.7) * 0.9;
    dummy.position.set(cx, 5.8 * s, cz);
    dummy.rotation.set(0, seeded(i) * Math.PI * 2, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    cactusInst.setMatrixAt(ci, dummy.matrix);
    cTmp.setHex(0x3f6212).offsetHSL(0, 0, (seeded(i * 13.3) - 0.5) * 0.12);
    cactusInst.setColorAt(ci, cTmp);
    ci++;
  }
  cactusInst.count = ci;
  cactusInst.computeBoundingSphere();
  cactusInst.frustumCulled = false;
  root.add(cactusInst);

  // =========================================================================
  // 6. GLACIER ISLAND (-6800, 0, -6800) — Frozen Tundra & Ice Research Base
  // =========================================================================
  addIslandBase(-6800, -6800, 4200, 4200, ZONE_SLAB_TOP, 0xcbd5e1);
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.72, metalness: 0.05 });
  const iceMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.18, metalness: 0.35 });
  const glacierSlab = new THREE.Mesh(new THREE.BoxGeometry(4200, ZONE_SLAB_THICKNESS, 4200), snowMat);
  glacierSlab.position.set(-6800, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, -6800);
  glacierSlab.receiveShadow = true;
  glacierSlab.frustumCulled = false;
  root.add(glacierSlab);
  addRoadSlab(-6800, -6800, ROAD_WIDTH * 0.8, 3900, 0.14, tex.asphalt, 0x94a3b8);
  const glacierCross = addRoadSlab(-6800, -6800, ROAD_WIDTH * 0.8, 3900, 0.145, tex.asphalt, 0x94a3b8);
  glacierCross.rotation.y = Math.PI / 2;
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    const rad = 650 + (i % 3) * 440;
    const gx = -6800 + Math.cos(ang) * rad;
    const gz = -6800 + Math.sin(ang) * rad;
    const gr = 90 + (i % 4) * 38;
    const gh = 110 + (i % 5) * 65;
    const peak = new THREE.Mesh(new THREE.ConeGeometry(gr, gh, 7), i % 2 === 0 ? iceMat : snowMat);
    peak.position.set(gx, gh / 2, gz);
    root.add(peak);
    obstacles.push({ minX: gx - gr, maxX: gx + gr, minZ: gz - gr, maxZ: gz + gr, minY: 0, topY: gh, shape: 'cylinder', cx: gx, cz: gz, radius: gr, topRadius: 6 });
  }
  const arcticBase = new THREE.Mesh(new THREE.BoxGeometry(280, 48, 220), new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.35 }));
  arcticBase.position.set(-6800, 24, -6800);
  root.add(arcticBase);
  obstacles.push({ minX: -6940, maxX: -6660, minZ: -6910, maxZ: -6690, minY: 0, topY: 48 });
  addHelipad(-6800, 48, -6800, 32, true);

  // Glacier: Ice Tribe Igloo Villages, Research Domes, Radar Towers, Ice Arches & Snow Pines
  const iglooMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.65 });
  const glacierTimberMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.88 });
  const fireGlowMat = new THREE.MeshBasicMaterial({ color: 0xfb923c });
  const steelBlueMat = new THREE.MeshStandardMaterial({ color: 0x0369a1, roughness: 0.35, metalness: 0.45 });
  const iglooCoords: Array<[number, number, number]> = [
    [-6420, -6420, 22], [-6340, -6490, 18], [-6480, -6330, 19],
    [-6290, -6380, 20], [-7180, -6420, 22], [-7260, -6510, 18],
    [-7120, -6310, 19], [-6360, -7180, 21], [-6450, -7260, 18],
  ];
  iglooCoords.forEach(([ix, iz, r]) => {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), iglooMat);
    dome.position.set(ix, 0, iz);
    const door = new THREE.Mesh(new THREE.BoxGeometry(r * 0.65, r * 0.65, r * 0.7), iglooMat);
    door.position.set(ix, r * 0.32, iz + r * 0.85);
    const hole = new THREE.Mesh(new THREE.BoxGeometry(r * 0.36, r * 0.42, 1.5), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
    hole.position.set(ix, r * 0.21, iz + r * 1.2);
    root.add(dome, door, hole);
    obstacles.push({ minX: ix - r, maxX: ix + r, minZ: iz - r, maxZ: iz + r, minY: 0, topY: r * 0.9, shape: 'cylinder', cx: ix, cz: iz, radius: r });
  });
  // Village campfire rings & ice tribe totem poles
  const glacierFires: Array<[number, number]> = [[-6385, -6400], [-7180, -6410], [-6410, -7210]];
  glacierFires.forEach(([fx, fz]) => {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(8, 9, 1.6, 10), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 }));
    ring.position.set(fx, 0.8, fz);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(4.2, 10, 7), fireGlowMat);
    flame.position.set(fx, 6, fz);
    const totem = new THREE.Mesh(new THREE.BoxGeometry(4, 28, 4), glacierTimberMat);
    totem.position.set(fx + 22, 14, fz - 14);
    const totemCap = new THREE.Mesh(new THREE.BoxGeometry(14, 3.5, 3.5), iceMat);
    totemCap.position.set(fx + 22, 23, fz - 14);
    root.add(ring, flame, totem, totemCap);
    obstacles.push({ minX: fx + 20, maxX: fx + 24, minZ: fz - 16, maxZ: fz - 12, minY: 0, topY: 28 });
  });
  // Arctic research domes & hangar bays
  const arcticDomes: Array<[number, number, number]> = [
    [-7220, -7220, 68], [-7460, -7140, 48], [-6420, -7560, 52], [-7580, -6420, 50],
  ];
  arcticDomes.forEach(([dx, dz, r]) => {
    const dMesh = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), steelBlueMat);
    dMesh.position.set(dx, 0, dz);
    const band = new THREE.Mesh(new THREE.TorusGeometry(r * 0.96, 2.2, 8, 24), iceMat);
    band.rotation.x = Math.PI / 2;
    band.position.set(dx, 4, dz);
    root.add(dMesh, band);
    obstacles.push({ minX: dx - r, maxX: dx + r, minZ: dz - r, maxZ: dz + r, minY: 0, topY: r * 0.92, shape: 'cylinder', cx: dx, cz: dz, radius: r });
  });
  // Snow hangar + twin radar towers
  const glacierHangar = new THREE.Mesh(new THREE.BoxGeometry(180, 44, 110), steelBlueMat);
  glacierHangar.position.set(-7060, 22, -7080);
  root.add(glacierHangar);
  obstacles.push({ minX: -7150, maxX: -6970, minZ: -7135, maxZ: -7025, minY: 0, topY: 44 });
  [[-6600, -7060], [-7060, -6600]].forEach(([rx, rz]) => {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(4, 9, 95, 8), steelBlueMat);
    mast.position.set(rx, 47.5, rz);
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(24, 6, 10, 12), snowMat);
    dish.position.set(rx, 98, rz);
    dish.rotation.x = Math.PI / 3;
    root.add(mast, dish);
    obstacles.push({ minX: rx - 9, maxX: rx + 9, minZ: rz - 9, maxZ: rz + 9, minY: 0, topY: 102, shape: 'cylinder', cx: rx, cz: rz, radius: 9 });
  });
  // Glacier: Dedicated Ice Tribe Village (-6180, -6220) with Chief's Hall, 12 Igloos, Hearth & Totems
  const gVilX = -6180;
  const gVilZ = -6220;
  const gVilPlaza = new THREE.Mesh(
    new THREE.CylinderGeometry(188, 192, 0.35, 28),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.85 })
  );
  gVilPlaza.position.set(gVilX, 0.12, gVilZ);
  root.add(gVilPlaza);
  const gChiefHall = new THREE.Mesh(
    new THREE.SphereGeometry(34, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    iglooMat
  );
  gChiefHall.position.set(gVilX, 0, gVilZ - 148);
  const gChiefDoor = new THREE.Mesh(new THREE.BoxGeometry(18, 16, 18), iglooMat);
  gChiefDoor.position.set(gVilX, 8, gVilZ - 118);
  const gChiefHole = new THREE.Mesh(new THREE.BoxGeometry(10, 11, 2), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
  gChiefHole.position.set(gVilX, 5.5, gVilZ - 109);
  root.add(gChiefHall, gChiefDoor, gChiefHole);
  obstacles.push({ minX: gVilX - 34, maxX: gVilX + 34, minZ: gVilZ - 182, maxZ: gVilZ - 114, minY: 0, topY: 32, shape: 'cylinder', cx: gVilX, cz: gVilZ - 148, radius: 34 });
  for (let i = 0; i < 12; i++) {
    const ang = -Math.PI * 0.25 + (i / 11) * (Math.PI * 1.5);
    if (Math.abs(Math.sin(ang) + 1) < 0.22) continue;
    const rad = i % 2 === 0 ? 142 : 162;
    const ix = gVilX + Math.cos(ang) * rad;
    const iz = gVilZ + Math.sin(ang) * rad;
    const ir = 16 + (i % 3) * 3;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(ir, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), iglooMat);
    dome.position.set(ix, 0, iz);
    const doorDirX = (gVilX - ix) / rad;
    const doorDirZ = (gVilZ - iz) / rad;
    const door = new THREE.Mesh(new THREE.BoxGeometry(ir * 0.55, ir * 0.55, ir * 0.6), iglooMat);
    door.position.set(ix + doorDirX * ir * 0.82, ir * 0.28, iz + doorDirZ * ir * 0.82);
    door.rotation.y = Math.atan2(doorDirX, doorDirZ);
    root.add(dome, door);
    obstacles.push({ minX: ix - ir, maxX: ix + ir, minZ: iz - ir, maxZ: iz + ir, minY: 0, topY: ir * 0.9, shape: 'cylinder', cx: ix, cz: iz, radius: ir });
  }
  const gVilRing = new THREE.Mesh(new THREE.CylinderGeometry(11, 12, 1.8, 12), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 }));
  gVilRing.position.set(gVilX, 0.9, gVilZ);
  const gVilFlame = new THREE.Mesh(new THREE.ConeGeometry(5.8, 14, 7), fireGlowMat);
  gVilFlame.position.set(gVilX, 8, gVilZ);
  root.add(gVilRing, gVilFlame);
  for (const ox of [-36, 36]) {
    const totem = new THREE.Mesh(new THREE.BoxGeometry(4.5, 34, 4.5), glacierTimberMat);
    totem.position.set(gVilX + ox, 17, gVilZ - 28);
    const crystal = new THREE.Mesh(new THREE.ConeGeometry(5, 10, 5), iceMat);
    crystal.position.set(gVilX + ox, 38, gVilZ - 28);
    root.add(totem, crystal);
    obstacles.push({ minX: gVilX + ox - 2.5, maxX: gVilX + ox + 2.5, minZ: gVilZ - 30.5, maxZ: gVilZ - 25.5, minY: 0, topY: 36 });
  }

  // Snow-capped evergreen pine grove
  const gPineTrunkGeo = new THREE.CylinderGeometry(2.4, 3.6, 28, 6);
  const gPineConeGeo = new THREE.ConeGeometry(16, 42, 7);
  const gPineMat = new THREE.MeshStandardMaterial({ color: 0x1e4d3b, roughness: 0.9 });
  const gPineCapMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.8 });
  const gPines: Array<[number, number, number]> = [];
  for (let i = 0; i < 60; i++) {
    const ang = seeded(i * 41 + 7) * Math.PI * 2;
    const r = 420 + seeded(i * 23 + 3) * 1450;
    const px = -6800 + Math.cos(ang) * r;
    const pz = -6800 + Math.sin(ang) * r;
    if (Math.abs(px + 6800) < 62 || Math.abs(pz + 6800) < 62) continue;
    if (Math.hypot(px + 6385, pz + 6400) < 120 || Math.hypot(px + 7180, pz + 6410) < 120) continue;
    if (Math.hypot(px - gVilX, pz - gVilZ) < 250) continue;
    gPines.push([px, pz, 0.8 + seeded(i * 19) * 0.7]);
  }
  const gTrunkInst = new THREE.InstancedMesh(gPineTrunkGeo, timberMat, gPines.length);
  const gLeafInst = new THREE.InstancedMesh(gPineConeGeo, gPineMat, gPines.length);
  const gCapInst = new THREE.InstancedMesh(new THREE.ConeGeometry(10, 18, 7), gPineCapMat, gPines.length);
  gPines.forEach(([px, pz, s], idx) => {
    dummy.position.set(px, 14 * s, pz);
    dummy.rotation.set(0, idx * 0.8, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    gTrunkInst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(px, 34 * s, pz);
    dummy.updateMatrix();
    gLeafInst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(px, 49 * s, pz);
    dummy.updateMatrix();
    gCapInst.setMatrixAt(idx, dummy.matrix);
  });
  gTrunkInst.computeBoundingSphere();
  gLeafInst.computeBoundingSphere();
  gCapInst.computeBoundingSphere();
  root.add(gTrunkInst, gLeafInst, gCapInst);

  // =========================================================================
  // 7. VOLCANO ISLAND (6800, 0, -6800) — Magma Caldera & Obsidian Towers (Uninhabited!)
  // =========================================================================
  addIslandBase(6800, -6800, 4200, 4200, ZONE_SLAB_TOP, 0x3f3f46);
  const basaltMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.9, metalness: 0.12 });
  const obsidianMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.25, metalness: 0.55 });
  const lavaMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  const emberCrystalMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xea580c, emissiveIntensity: 0.9, roughness: 0.2 });
  const volcanoSlab = new THREE.Mesh(new THREE.BoxGeometry(4200, ZONE_SLAB_THICKNESS, 4200), basaltMat);
  volcanoSlab.position.set(6800, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, -6800);
  volcanoSlab.receiveShadow = true;
  volcanoSlab.frustumCulled = false;
  root.add(volcanoSlab);
  addRoadSlab(6800, -6800, ROAD_WIDTH * 0.8, 3900, 0.14, tex.asphalt, 0x52525b);
  const volcCross = addRoadSlab(6800, -6800, ROAD_WIDTH * 0.8, 3900, 0.145, tex.asphalt, 0x52525b);
  volcCross.rotation.y = Math.PI / 2;
  // Towering Central Volcano Cone + Glowing Lava Caldera
  const volcanoCone = new THREE.Mesh(new THREE.CylinderGeometry(230, 620, 360, 14), basaltMat);
  volcanoCone.position.set(6800, 180, -6800);
  const caldera = new THREE.Mesh(new THREE.CylinderGeometry(210, 210, 8, 16), lavaMat);
  caldera.position.set(6800, 358, -6800);
  root.add(volcanoCone, caldera);
  obstacles.push({ minX: 6180, maxX: 7420, minZ: -7420, maxZ: -6180, minY: 0, topY: 360, shape: 'cylinder', cx: 6800, cz: -6800, radius: 620, topRadius: 230 });
  for (let i = 0; i < 4; i++) {
    const lr = new THREE.Mesh(new THREE.BoxGeometry(58, 0.25, 1650), lavaMat);
    lr.rotation.y = (i * Math.PI) / 4;
    lr.position.set(6800, 0.04, -6800);
    root.add(lr);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const tx = 6800 + Math.cos(a) * 1280;
    const tz = -6800 + Math.sin(a) * 1280;
    const h = 68 + (i % 4) * 32;
    const sp = new THREE.Mesh(new THREE.BoxGeometry(64, h, 64), basaltMat);
    sp.position.set(tx, h / 2, tz);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(70, 6, 70), lavaMat);
    cap.position.set(tx, h + 2, tz);
    root.add(sp, cap);
    obstacles.push({ minX: tx - 32, maxX: tx + 32, minZ: tz - 32, maxZ: tz + 32, minY: 0, topY: h });
  }
  // Volcano: Obsidian arches, ruined temples, watchtowers & glowing crystal spires (NO people!)
  [
    { x: 6800, z: -5780, rotY: 0 },
    { x: 6800, z: -7820, rotY: 0 },
    { x: 5780, z: -6800, rotY: Math.PI / 2 },
    { x: 7820, z: -6800, rotY: Math.PI / 2 },
  ].forEach(({ x, z, rotY }) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.rotation.y = rotY;
    const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(28, 92, 28), obsidianMat);
    leftPillar.position.set(-68, 46, 0);
    const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(28, 92, 28), obsidianMat);
    rightPillar.position.set(68, 46, 0);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(176, 22, 34), obsidianMat);
    lintel.position.set(0, 96, 0);
    const vein = new THREE.Mesh(new THREE.BoxGeometry(150, 4, 36), lavaMat);
    vein.position.set(0, 96, 0);
    grp.add(leftPillar, rightPillar, lintel, vein);
    root.add(grp);
    if (rotY === 0) {
      obstacles.push({ minX: x - 82, maxX: x - 54, minZ: z - 14, maxZ: z + 14, minY: 0, topY: 92 });
      obstacles.push({ minX: x + 54, maxX: x + 82, minZ: z - 14, maxZ: z + 14, minY: 0, topY: 92 });
      obstacles.push({ minX: x - 88, maxX: x + 88, minZ: z - 17, maxZ: z + 17, minY: 85, topY: 107 });
    } else {
      obstacles.push({ minX: x - 14, maxX: x + 14, minZ: z - 82, maxZ: z - 54, minY: 0, topY: 92 });
      obstacles.push({ minX: x - 14, maxX: x + 14, minZ: z + 54, maxZ: z + 82, minY: 0, topY: 92 });
      obstacles.push({ minX: x - 17, maxX: x + 17, minZ: z - 88, maxZ: z + 88, minY: 85, topY: 107 });
    }
  });
  // Ruined volcanic shrines in the 4 outer quadrants
  [[5650, -5650], [7950, -5650], [5650, -7950], [7950, -7950]].forEach(([sx, sz], idx) => {
    const base = new THREE.Mesh(new THREE.BoxGeometry(180, 14, 180), basaltMat);
    base.position.set(sx, 7, sz);
    const keep = new THREE.Mesh(new THREE.BoxGeometry(110, 88 + (idx % 2) * 32, 110), obsidianMat);
    keep.position.set(sx, (88 + (idx % 2) * 32) / 2 + 14, sz);
    const glowBand = new THREE.Mesh(new THREE.BoxGeometry(116, 6, 116), lavaMat);
    glowBand.position.set(sx, 58, sz);
    const spire = new THREE.Mesh(new THREE.ConeGeometry(28, 72, 6), emberCrystalMat);
    spire.position.set(sx, 14 + 88 + (idx % 2) * 32 + 34, sz);
    root.add(base, keep, glowBand, spire);
    obstacles.push({ minX: sx - 90, maxX: sx + 90, minZ: sz - 90, maxZ: sz + 90, minY: 0, topY: 14 });
    obstacles.push({ minX: sx - 55, maxX: sx + 55, minZ: sz - 55, maxZ: sz + 55, minY: 14, topY: 102 + (idx % 2) * 32 });
  });
  // Scattered jagged magma crystal formations & basalt rocks
  for (let i = 0; i < 24; i++) {
    const ang = seeded(i * 53 + 11) * Math.PI * 2;
    const rad = 760 + seeded(i * 29 + 5) * 1120;
    const cx = 6800 + Math.cos(ang) * rad;
    const cz = -6800 + Math.sin(ang) * rad;
    if (Math.abs(cx - 6800) < 75 || Math.abs(cz + 6800) < 75) continue;
    const cr = 18 + (i % 4) * 10;
    const ch = 46 + (i % 5) * 28;
    const crys = new THREE.Mesh(new THREE.ConeGeometry(cr, ch, 6), i % 3 === 0 ? emberCrystalMat : obsidianMat);
    crys.position.set(cx, ch / 2, cz);
    root.add(crys);
    obstacles.push({ minX: cx - cr, maxX: cx + cr, minZ: cz - cr, maxZ: cz + cr, minY: 0, topY: ch, shape: 'cylinder', cx, cz, radius: cr, topRadius: 4 });
  }

  // =========================================================================
  // 8. JUNGLE ISLAND (-6800, 0, 6800) — Ancient Pyramid, Village & Emerald Canopy
  // =========================================================================
  addIslandBase(-6800, 6800, 4200, 4200, ZONE_SLAB_TOP, 0x166534);
  const jungleMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.92 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.9 });
  const thatchMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.92 });
  const jungleSlab = new THREE.Mesh(new THREE.BoxGeometry(4200, ZONE_SLAB_THICKNESS, 4200), jungleMat);
  jungleSlab.position.set(-6800, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, 6800);
  jungleSlab.receiveShadow = true;
  jungleSlab.frustumCulled = false;
  root.add(jungleSlab);
  addRoadSlab(-6800, 6800, ROAD_WIDTH * 0.8, 3900, 0.14, tex.asphalt, 0x854d0e);
  const junCross = addRoadSlab(-6800, 6800, ROAD_WIDTH * 0.8, 3900, 0.145, tex.asphalt, 0x854d0e);
  junCross.rotation.y = Math.PI / 2;
  // Stepped Ancient Stone Pyramid Temple
  for (let tier = 0; tier < 5; tier++) {
    const size = 340 - tier * 58;
    const ty = tier * 24 + 12;
    const tMesh = new THREE.Mesh(new THREE.BoxGeometry(size, 24, size), stoneMat);
    tMesh.position.set(-6800, ty, 6800);
    root.add(tMesh);
    obstacles.push({
      minX: -6800 - size / 2,
      maxX: -6800 + size / 2,
      minZ: 6800 - size / 2,
      maxZ: 6800 + size / 2,
      minY: tier * 24,
      topY: (tier + 1) * 24,
    });
  }
  addHelipad(-6800, 120, 6800, 28, true);
  // Indigenous village stilt-huts, campfires, watchtowers & ancient stone gates
  const hutCoords: Array<[number, number]> = [
    [-6460, 6460], [-6370, 6420], [-6520, 6340], [-6340, 6540],
    [-7160, 6460], [-7250, 6390], [-7120, 6330], [-6420, 7180],
  ];
  hutCoords.forEach(([hx, hz]) => {
    const stilts = new THREE.Mesh(new THREE.CylinderGeometry(16, 18, 8, 8), timberMat);
    stilts.position.set(hx, 4, hz);
    const walls = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 18, 8), new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.9 }));
    walls.position.set(hx, 17, hz);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(28, 18, 8), thatchMat);
    roof.position.set(hx, 34, hz);
    root.add(stilts, walls, roof);
    obstacles.push({ minX: hx - 18, maxX: hx + 18, minZ: hz - 18, maxZ: hz + 18, minY: 0, topY: 36, shape: 'cylinder', cx: hx, cz: hz, radius: 18 });
  });
  [[-6430, 6450], [-7180, 6420]].forEach(([fx, fz]) => {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(8, 9, 1.5, 10), stoneMat);
    ring.position.set(fx, 0.75, fz);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(4.2, 10, 7), fireGlowMat);
    flame.position.set(fx, 6, fz);
    const totem = new THREE.Mesh(new THREE.BoxGeometry(5, 32, 5), timberMat);
    totem.position.set(fx + 26, 16, fz - 16);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(18, 4, 4), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.6 }));
    wing.position.set(fx + 26, 26, fz - 16);
    root.add(ring, flame, totem, wing);
    obstacles.push({ minX: fx + 23.5, maxX: fx + 28.5, minZ: fz - 18.5, maxZ: fz - 13.5, minY: 0, topY: 32 });
  });
  // Ancient ruined stone shrines in the 4 outer corners
  [[-5650, 5650], [-7950, 5650], [-5650, 7950], [-7950, 7950]].forEach(([rx, rz]) => {
    for (let t = 0; t < 3; t++) {
      const sz = 130 - t * 30;
      const tier = new THREE.Mesh(new THREE.BoxGeometry(sz, 18, sz), stoneMat);
      tier.position.set(rx, t * 18 + 9, rz);
      root.add(tier);
      obstacles.push({ minX: rx - sz / 2, maxX: rx + sz / 2, minZ: rz - sz / 2, maxZ: rz + sz / 2, minY: t * 18, topY: (t + 1) * 18 });
    }
    const pillarL = new THREE.Mesh(new THREE.BoxGeometry(16, 42, 16), stoneMat);
    pillarL.position.set(rx - 22, 75, rz);
    const pillarR = new THREE.Mesh(new THREE.BoxGeometry(16, 42, 16), stoneMat);
    pillarR.position.set(rx + 22, 75, rz);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(66, 10, 22), stoneMat);
    cap.position.set(rx, 98, rz);
    root.add(pillarL, pillarR, cap);
  });
  // Jungle: Dedicated Indigenous Village (-6180, 6220) with Chief's Longhouse, 12 Stilt Huts, Council Fire & Totems
  const jVilX = -6180;
  const jVilZ = 6220;
  const jVilPlaza = new THREE.Mesh(
    new THREE.CylinderGeometry(188, 192, 0.35, 28),
    new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.95 })
  );
  jVilPlaza.position.set(jVilX, 0.12, jVilZ);
  root.add(jVilPlaza);
  const jWallMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.9 });
  const jChiefBase = new THREE.Mesh(new THREE.BoxGeometry(62, 10, 34), timberMat);
  jChiefBase.position.set(jVilX, 5, jVilZ - 148);
  const jChiefWall = new THREE.Mesh(new THREE.BoxGeometry(58, 22, 30), jWallMat);
  jChiefWall.position.set(jVilX, 21, jVilZ - 148);
  const jChiefRoof = new THREE.Mesh(new THREE.ConeGeometry(44, 24, 4), thatchMat);
  jChiefRoof.rotation.y = Math.PI / 4;
  jChiefRoof.scale.set(1.25, 1, 0.72);
  jChiefRoof.position.set(jVilX, 44, jVilZ - 148);
  root.add(jChiefBase, jChiefWall, jChiefRoof);
  obstacles.push({ minX: jVilX - 31, maxX: jVilX + 31, minZ: jVilZ - 165, maxZ: jVilZ - 131, minY: 0, topY: 36 });
  for (let i = 0; i < 12; i++) {
    const ang = -Math.PI * 0.25 + (i / 11) * (Math.PI * 1.5);
    if (Math.abs(Math.sin(ang) + 1) < 0.22) continue;
    const rad = i % 2 === 0 ? 142 : 164;
    const hx = jVilX + Math.cos(ang) * rad;
    const hz = jVilZ + Math.sin(ang) * rad;
    const stilts = new THREE.Mesh(new THREE.CylinderGeometry(14, 16, 7, 8), timberMat);
    stilts.position.set(hx, 3.5, hz);
    const walls = new THREE.Mesh(new THREE.CylinderGeometry(16, 16, 16, 8), jWallMat);
    walls.position.set(hx, 15, hz);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(25, 17, 8), thatchMat);
    roof.position.set(hx, 31, hz);
    root.add(stilts, walls, roof);
    obstacles.push({ minX: hx - 16, maxX: hx + 16, minZ: hz - 16, maxZ: hz + 16, minY: 0, topY: 33, shape: 'cylinder', cx: hx, cz: hz, radius: 16 });
  }
  const jVilRing = new THREE.Mesh(new THREE.CylinderGeometry(11, 12, 1.8, 12), stoneMat);
  jVilRing.position.set(jVilX, 0.9, jVilZ);
  const jVilFlame = new THREE.Mesh(new THREE.ConeGeometry(5.8, 14, 7), fireGlowMat);
  jVilFlame.position.set(jVilX, 8, jVilZ);
  root.add(jVilRing, jVilFlame);
  const jGoldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 });
  for (const ox of [-38, 38]) {
    const totem = new THREE.Mesh(new THREE.BoxGeometry(5, 34, 5), timberMat);
    totem.position.set(jVilX + ox, 17, jVilZ - 26);
    const wings = new THREE.Mesh(new THREE.BoxGeometry(20, 4.5, 4.5), jGoldMat);
    wings.position.set(jVilX + ox, 27, jVilZ - 26);
    root.add(totem, wings);
    obstacles.push({ minX: jVilX + ox - 2.5, maxX: jVilX + ox + 2.5, minZ: jVilZ - 28.5, maxZ: jVilZ - 23.5, minY: 0, topY: 34 });
  }

  // Dense instanced emerald canopy trees
  const jTrunkGeo = new THREE.CylinderGeometry(3.2, 4.5, 42, 6);
  const jLeafGeo = new THREE.DodecahedronGeometry(26, 1);
  const jTrees: Array<[number, number, number]> = [];
  for (let i = 0; i < 180; i++) {
    const ang = seeded(i * 17) * Math.PI * 2;
    const r = 360 + seeded(i * 31) * 1650;
    const tx = -6800 + Math.cos(ang) * r;
    const tz = 6800 + Math.sin(ang) * r;
    if (Math.abs(tx + 6800) < 58 || Math.abs(tz - 6800) < 58) continue;
    if (Math.hypot(tx + 6430, tz - 6450) < 110 || Math.hypot(tx + 7180, tz - 6420) < 110) continue;
    if (Math.hypot(tx - jVilX, tz - jVilZ) < 250) continue;
    jTrees.push([tx, tz, 0.75 + seeded(i * 13) * 0.75]);
  }
  const jTrunkInst = new THREE.InstancedMesh(jTrunkGeo, new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.92 }), jTrees.length);
  const jLeafInst = new THREE.InstancedMesh(jLeafGeo, new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.85 }), jTrees.length);
  jTrees.forEach(([tx, tz, s], idx) => {
    dummy.position.set(tx, 21 * s, tz);
    dummy.rotation.set(0, idx * 0.7, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    jTrunkInst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(tx, 46 * s, tz);
    dummy.updateMatrix();
    jLeafInst.setMatrixAt(idx, dummy.matrix);
  });
  jTrunkInst.computeBoundingSphere();
  jLeafInst.computeBoundingSphere();
  root.add(jTrunkInst, jLeafInst);

  // =========================================================================
  // 9. CYBER ISLAND (6800, 0, 6800) — Neon Monoliths, Sky-Bridges & Data District
  // =========================================================================
  addIslandBase(6800, 6800, 4200, 4200, ZONE_SLAB_TOP, 0x1e1b4b);
  const cyberGroundMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.65 });
  const cyberSlab = new THREE.Mesh(new THREE.BoxGeometry(4200, ZONE_SLAB_THICKNESS, 4200), cyberGroundMat);
  cyberSlab.position.set(6800, ZONE_SLAB_TOP - ZONE_SLAB_THICKNESS / 2, 6800);
  cyberSlab.receiveShadow = true;
  cyberSlab.frustumCulled = false;
  root.add(cyberSlab);
  const neonCyan = new THREE.MeshBasicMaterial({ color: 0x06b6d4 });
  const neonPink = new THREE.MeshBasicMaterial({ color: 0xd946ef });
  const neonGreen = new THREE.MeshBasicMaterial({ color: 0x22c55e });
  addRoadSlab(6800, 6800, ROAD_WIDTH * 0.85, 3900, 0.14, tex.asphalt, 0x22d3ee);
  const cybCross = addRoadSlab(6800, 6800, ROAD_WIDTH * 0.85, 3900, 0.145, tex.asphalt, 0xe879f9);
  cybCross.rotation.y = Math.PI / 2;
  for (let gx = -1; gx <= 1; gx++) {
    for (let gz = -1; gz <= 1; gz++) {
      if (gx === 0 && gz === 0) continue;
      const bx = 6800 + gx * 980;
      const bz = 6800 + gz * 980;
      const bw = 180;
      const bd = 180;
      const bh = 160 + ((gx + gz + 4) % 3) * 110;
      const mono = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), cyberGroundMat);
      mono.position.set(bx, bh / 2, bz);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(bw + 6, 6, bd + 6), (gx + gz) % 2 === 0 ? neonCyan : neonPink);
      trim.position.set(bx, bh - 8, bz);
      const midTrim = new THREE.Mesh(new THREE.BoxGeometry(bw + 5, 4, bd + 5), (gx + gz) % 2 === 0 ? neonPink : neonCyan);
      midTrim.position.set(bx, bh * 0.5, bz);
      root.add(mono, trim, midTrim);
      obstacles.push({ minX: bx - bw / 2, maxX: bx + bw / 2, minZ: bz - bd / 2, maxZ: bz + bd / 2, minY: 0, topY: bh });
      addHelipad(bx, bh, bz, 30, (gx + gz) % 2 === 0);
    }
  }
  const cyberCore = new THREE.Mesh(new THREE.CylinderGeometry(75, 110, 420, 8), cyberGroundMat);
  cyberCore.position.set(6800, 210, 6800);
  const cyberHalo = new THREE.Mesh(new THREE.TorusGeometry(130, 6, 12, 40), neonCyan);
  cyberHalo.rotation.x = Math.PI / 2;
  cyberHalo.position.set(6800, 310, 6800);
  const cyberHalo2 = new THREE.Mesh(new THREE.TorusGeometry(165, 5, 12, 40), neonPink);
  cyberHalo2.rotation.x = Math.PI / 2;
  cyberHalo2.position.set(6800, 180, 6800);
  root.add(cyberCore, cyberHalo, cyberHalo2);
  obstacles.push({ minX: 6690, maxX: 6910, minZ: 6690, maxZ: 6910, minY: 0, topY: 420, shape: 'cylinder', cx: 6800, cz: 6800, radius: 110, topRadius: 75 });

  // Cyber: High-altitude Sky-Bridges connecting outer monoliths
  [
    { x: 6800, z: 5820, y: 120, rotY: 0, len: 1960 },
    { x: 6800, z: 7780, y: 120, rotY: 0, len: 1960 },
    { x: 5820, z: 6800, y: 120, rotY: Math.PI / 2, len: 1960 },
    { x: 7780, z: 6800, y: 120, rotY: Math.PI / 2, len: 1960 },
  ].forEach(({ x, z, y, rotY, len }) => {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 8, 36), cyberGroundMat);
    deck.position.set(x, y, z);
    deck.rotation.y = rotY;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 3, 40), neonCyan);
    rail.position.set(x, y + 4, z);
    rail.rotation.y = rotY;
    root.add(deck, rail);
  });
  // Cyber: Neon Arch Gates over all 4 avenues
  [
    { x: 6800, z: 5300, rotY: 0, mat: neonCyan },
    { x: 6800, z: 8300, rotY: 0, mat: neonPink },
    { x: 5300, z: 6800, rotY: Math.PI / 2, mat: neonPink },
    { x: 8300, z: 6800, rotY: Math.PI / 2, mat: neonCyan },
  ].forEach(({ x, z, rotY, mat }) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const p1 = new THREE.Mesh(new THREE.BoxGeometry(16, 76, 16), cyberGroundMat);
    p1.position.set(-72, 38, 0);
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(16, 76, 16), cyberGroundMat);
    p2.position.set(72, 38, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(164, 14, 18), cyberGroundMat);
    bar.position.set(0, 78, 0);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(156, 4, 20), mat);
    strip.position.set(0, 78, 0);
    g.add(p1, p2, bar, strip);
    root.add(g);
  });
  // Cyber: Ground-level server banks, neon data pylons & plaza pods
  const cyberPodCoords: Array<[number, number, number, number]> = [
    [6360, 6360, 68, 42], [6520, 6280, 48, 74], [6280, 6520, 52, 58],
    [7240, 6360, 72, 50], [7120, 6260, 44, 88], [7320, 6540, 58, 46],
    [6360, 7240, 66, 62], [6260, 7100, 48, 82], [7240, 7240, 74, 54],
    [7340, 7080, 46, 94], [6480, 7360, 54, 48], [7080, 7360, 60, 64],
  ];
  cyberPodCoords.forEach(([px, pz, w, h], idx) => {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), cyberGroundMat);
    pod.position.set(px, h / 2, pz);
    const glowMat = idx % 3 === 0 ? neonCyan : idx % 3 === 1 ? neonPink : neonGreen;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w + 4, 4, w + 4), glowMat);
    crown.position.set(px, h - 3, pz);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(4, h * 0.8, w + 3), glowMat);
    fin.position.set(px, h * 0.45, pz);
    root.add(pod, crown, fin);
    obstacles.push({ minX: px - w / 2, maxX: px + w / 2, minZ: pz - w / 2, maxZ: pz + w / 2, minY: 0, topY: h });
  });

  // Cyber: 4 Robot Recharge Stations with glowing charge pads, arch pylons & queue lanes
  const cyberRechargeStations: Array<{ x: number; z: number; queueDirZ: number; accent: THREE.Material }> = [
    { x: 6580, z: 6520, queueDirZ: -1, accent: neonGreen },
    { x: 7020, z: 6520, queueDirZ: -1, accent: neonCyan },
    { x: 6580, z: 7080, queueDirZ: 1, accent: neonCyan },
    { x: 7020, z: 7080, queueDirZ: 1, accent: neonPink },
  ];
  cyberRechargeStations.forEach(({ x, z, queueDirZ, accent }) => {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(11, 12, 0.5, 24), cyberGroundMat);
    pad.position.set(x, 0.25, z);
    const padRing = new THREE.Mesh(new THREE.TorusGeometry(10.5, 0.55, 8, 32), accent);
    padRing.rotation.x = Math.PI / 2;
    padRing.position.set(x, 0.55, z);
    const archL = new THREE.Mesh(new THREE.BoxGeometry(2.6, 20, 3.2), cyberGroundMat);
    archL.position.set(x - 10, 10, z);
    const archR = new THREE.Mesh(new THREE.BoxGeometry(2.6, 20, 3.2), cyberGroundMat);
    archR.position.set(x + 10, 10, z);
    const archTop = new THREE.Mesh(new THREE.BoxGeometry(24, 3.2, 4.4), cyberGroundMat);
    archTop.position.set(x, 20, z);
    const glowBar = new THREE.Mesh(new THREE.BoxGeometry(20, 1.4, 5.0), accent);
    glowBar.position.set(x, 20, z);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 16, 12), accent);
    core.position.set(x, 8.5, z - queueDirZ * 5.2);
    const coreCap = new THREE.Mesh(new THREE.OctahedronGeometry(2.2, 0), accent);
    coreCap.position.set(x, 16.5, z - queueDirZ * 5.2);
    // Floor queue lane extending behind the station for 5 waiting robots
    const lane = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.22, 34), cyberGroundMat);
    lane.position.set(x, 0.14, z + queueDirZ * 24);
    const laneEdgeL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.3, 34), accent);
    laneEdgeL.position.set(x - 3.6, 0.2, z + queueDirZ * 24);
    const laneEdgeR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.3, 34), accent);
    laneEdgeR.position.set(x + 3.6, 0.2, z + queueDirZ * 24);
    root.add(pad, padRing, archL, archR, archTop, glowBar, core, coreCap, lane, laneEdgeL, laneEdgeR);
    obstacles.push({ minX: x - 11.3, maxX: x - 8.7, minZ: z - 1.6, maxZ: z + 1.6, minY: 0, topY: 20 });
    obstacles.push({ minX: x + 8.7, maxX: x + 11.3, minZ: z - 1.6, maxZ: z + 1.6, minY: 0, topY: 20 });
  });

  // =========================================================================
  // 10. AMUSEMENT PARK MINI ISLAND (opposite Cyber Island, next to speedway)
  // =========================================================================
  const amusementPark = buildAmusementPark(tex, obstacles);
  root.add(amusementPark.group);

  // Helper: check if (x, z) lies on the Amusement Park mini island or its bridge to the speedway
  const [amusCx, amusCz] = AMUSEMENT_CENTER;
  const amusCenterDist = Math.hypot(amusCx, amusCz);
  const isOnAmusementArea = (x: number, z: number): boolean => {
    const dx = x - amusCx;
    const dz = z - amusCz;
    if (dx * dx + dz * dz <= (AMUSEMENT_RADIUS + 4) * (AMUSEMENT_RADIUS + 4)) return true;
    // Connecting bridge corridor from island rim straight to speedway (ring highway r = 6000)
    const proj = dx * AMUSEMENT_UX + dz * AMUSEMENT_UZ;
    const perp = Math.abs(dx * AMUSEMENT_UZ - dz * AMUSEMENT_UX);
    const bridgeMax = WORLD_RING_RADIUS - amusCenterDist + 20;
    if (proj >= AMUSEMENT_RADIUS - 40 && proj <= bridgeMax && perp <= AMUSEMENT_BRIDGE_WIDTH / 2 + 1.5) {
      return true;
    }
    return false;
  };

  // Solid raised island land check (EXCLUDES elevated bridges so boats can glide freely underneath!)
  const isIslandLandAt = (x: number, z: number): boolean => {
    // Central hub island
    if (x * x + z * z <= 425 * 425) return true;
    // Baseplate Island
    if (Math.abs(x) <= 2328 && z >= -8328 && z <= -3672) return true;
    // Airport Island
    if (Math.abs(x) <= 3178 && z >= 4172 && z <= 8528) return true;
    // City Island
    if (x >= 3522 && x <= 8478 && Math.abs(z) <= 2478) return true;
    // Desert Island
    if (x >= -8478 && x <= -3522 && Math.abs(z) <= 2478) return true;
    // 4 New World-Sized Diagonal Islands
    if (x >= -8920 && x <= -4680 && z >= -8920 && z <= -4680) return true; // Glacier
    if (x >= 4680 && x <= 8920 && z >= -8920 && z <= -4680) return true; // Volcano
    if (x >= -8920 && x <= -4680 && z >= 4680 && z <= 8920) return true; // Jungle
    if (x >= 4680 && x <= 8920 && z >= 4680 && z <= 8920) return true; // Cyber
    // Amusement Park Mini Island & Speedway Bridge
    if (isOnAmusementArea(x, z)) return true;
    return false;
  };

  // Determine whether a world coordinate sits over open ocean water (off all 9 islands & bridges)
  const isWaterAt = (x: number, z: number): boolean => {
    if (isIslandLandAt(x, z)) return false;
    // N-S / E-W expressway bridges (3/4 width + tiny curb margin)
    const halfBridge = ROAD_WIDTH / 2 + 1.5;
    if (Math.abs(x) <= halfBridge && Math.abs(z) <= 5900) return false;
    if (Math.abs(z) <= halfBridge && Math.abs(x) <= 5900) return false;
    // Perimeter ring highway bridge
    const dist = Math.hypot(x, z);
    if (Math.abs(dist - WORLD_RING_RADIUS) <= halfBridge) return false;
    return true;
  };

  // Directional ramp slope (dy/ds along vehicle heading (fx, fz)) for realistic ballistic liftoff
  const rampSlopeAt = (x: number, z: number, fx: number, fz: number): number => {
    let bestSlope = 0;
    for (const r of ramps) {
      const dx = x - r.x;
      const dz = z - r.z;
      if (Math.abs(dx) <= r.halfW && Math.abs(dz) <= r.halfL) {
        let dirX = 0;
        let dirZ = 0;
        let len = r.halfW * 2;
        if (r.dir === 'E') { dirX = 1; len = r.halfW * 2; }
        else if (r.dir === 'W') { dirX = -1; len = r.halfW * 2; }
        else if (r.dir === 'S') { dirZ = 1; len = r.halfL * 2; }
        else if (r.dir === 'N') { dirZ = -1; len = r.halfL * 2; }
        const grade = r.height / Math.max(1, len);
        const align = fx * dirX + fz * dirZ;
        const slope = align * grade;
        if (Math.abs(slope) > Math.abs(bestSlope)) bestSlope = slope;
      }
    }
    return bestSlope;
  };

  // Dynamic ground height check (ramps + islands/bridges + ocean floor)
  const groundHeightAt = (x: number, z: number): number => {
    if (isWaterAt(x, z)) return WATER_LEVEL;
    let y = 0;
    for (const r of ramps) {
      const dx = x - r.x;
      const dz = z - r.z;
      if (Math.abs(dx) <= r.halfW && Math.abs(dz) <= r.halfL) {
        let t = 0;
        if (r.dir === 'E') t = (dx + r.halfW) / (r.halfW * 2);
        else if (r.dir === 'W') t = (r.halfW - dx) / (r.halfW * 2);
        else if (r.dir === 'S') t = (dz + r.halfL) / (r.halfL * 2);
        else if (r.dir === 'N') t = (r.halfL - dz) / (r.halfL * 2);
        y = Math.max(y, THREE.MathUtils.clamp(t, 0, 1) * r.height);
      }
    }
    if (isOnAmusementArea(x, z)) {
      y = Math.max(y, amusementPark.getSurfaceHeightAt(x, z));
    }
    return y;
  };

  const getZoneAt = (x: number, z: number): ZoneId => {
    if (isOnAmusementArea(x, z)) return 'amusement';
    if (x < -4400 && z < -4400) return 'glacier';
    if (x > 4400 && z < -4400) return 'volcano';
    if (x < -4400 && z > 4400) return 'jungle';
    if (x > 4400 && z > 4400) return 'cyber';
    if (z < -3500 && Math.abs(x) < 2600) return 'baseplate';
    if (z > 3900 && Math.abs(x) < 3400) return 'airport';
    if (x > 3400 && Math.abs(z) < 2600) return 'city';
    if (x < -3400 && Math.abs(z) < 2600) return 'desert';
    return 'freeway';
  };

  return {
    root,
    targets,
    ramps,
    obstacles,
    radarDish,
    groundHeightAt,
    rampSlopeAt,
    isWaterAt,
    isIslandLandAt,
    getZoneAt,
    aircraftSpawns,
    skyMesh,
    oceanMesh,
    amusementPark,
  };
}
