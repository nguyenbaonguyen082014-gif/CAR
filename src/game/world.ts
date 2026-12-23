import * as THREE from 'three';
import { AIRCRAFT, ROAD_WIDTH, WORLD_RING_RADIUS } from './data';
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
  topY: number;
}

export interface WorldHandles {
  root: THREE.Group;
  targets: TargetEntity[];
  ramps: RampDef[];
  obstacles: ObstacleBox[];
  radarDish: THREE.Object3D;
  groundHeightAt: (x: number, z: number) => number;
  getZoneAt: (x: number, z: number) => ZoneId;
  aircraftSpawns: Array<{ x: number; y: number; z: number; yaw: number; defIndex: number }>;
  skyMesh: THREE.Mesh;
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

  // Vast outer meadow ground covering the full 25x-area world
  const outerTex = tex.grass.clone();
  outerTex.needsUpdate = true;
  outerTex.repeat.set(220, 220);
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(28000, 28000),
    new THREE.MeshStandardMaterial({
      map: outerTex,
      roughness: 0.96,
      metalness: 0.0,
    })
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.8;
  outerGround.receiveShadow = true;
  outerGround.frustumCulled = false;
  root.add(outerGround);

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
  const hubPad = new THREE.Mesh(new THREE.CylinderGeometry(78, 82, 0.38, 40), asphaltFlatMat);
  hubPad.position.set(0, 0, 0);
  hubPad.receiveShadow = true;
  hubPad.frustumCulled = false;
  root.add(hubPad);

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
    pL.position.set(-31, 9.5, 0);
    const pR = pL.clone();
    pR.position.x = 31;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(66, 1.6, 1.6), steelMat);
    beam.position.set(0, 18.2, 0);
    const signTex = makeGantrySign(title, sub, accent);
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(30, 6.8, 0.65),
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
    for (const side of [-31, 31]) {
      const px = x + side * cosR;
      const pz = z - side * sinR;
      obstacles.push({ minX: px - 1.4, maxX: px + 1.4, minZ: pz - 1.4, maxZ: pz + 1.4, topY: 19 });
    }
  };
  addGantry(0, -145, 0, 'BASEPLATE', 'NORTH · 4.6KM STUNT GRID', '#94A3B8');
  addGantry(0, 145, Math.PI, 'AIRPORT', 'SOUTH · 4 MEGA RUNWAYS', '#38BDF8');
  addGantry(145, 0, -Math.PI / 2, 'CITY METROPOLIS', 'EAST · 100+ SKYSCRAPERS', '#06B6D4');
  addGantry(-145, 0, Math.PI / 2, 'DESERT CANYON', 'WEST · RED ROCK VALLEY', '#EA580C');

  // Streetlight poles along expressways (instanced out to ±3400)
  const poleGeo = new THREE.CylinderGeometry(0.28, 0.38, 16, 6);
  const polePositions: Array<[number, number]> = [];
  for (let d = 260; d <= 3400; d += 260) {
    polePositions.push([-32, -d], [32, -d], [-32, d], [32, d], [-d, -32], [-d, 32], [d, -32], [d, 32]);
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

  // Freeway ramps & mid-highway aerial targets
  addRamp(0, -450, 22, 36, 8.2, 'N');
  addRamp(0, 450, 22, 36, 8.2, 'S');
  addRamp(480, 0, 22, 36, 8.2, 'E');
  addRamp(-480, 0, 22, 36, 8.2, 'W');
  addRamp(0, -2100, 24, 42, 10.5, 'N');
  addRamp(0, 2100, 24, 42, 10.5, 'S');
  addRamp(2100, 0, 24, 42, 10.5, 'E');
  addRamp(-2100, 0, 24, 42, 10.5, 'W');
  addTarget(44, 0, 0, 'crate', 'freeway');
  addTarget(-44, 0, 0, 'crate', 'freeway');
  addTarget(0, 48, -900, 'balloon', 'freeway');
  addTarget(0, 52, 900, 'balloon', 'freeway');
  addTarget(1200, 54, 0, 'balloon', 'freeway');
  addTarget(-1200, 54, 0, 'balloon', 'freeway');

  // =========================================================================
  // 2. BASEPLATE ZONE (0, 0, -6000) — Gigantic 4600×4600 (25× area!)
  // =========================================================================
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

  // Stunt grid ramps spread across the giant 4.6km proving ground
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

  // Baseplate targets distributed across the 4.6km course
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
  ];
  for (const [tx, ty, tz, kind] of bpTargetSpots) addTarget(tx, ty, tz, kind, 'baseplate');

  // =========================================================================
  // 3. CITY ZONE (6000, 0, 0) — Sprawling 4900×4900 Metropolis (25× area!)
  // =========================================================================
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

  // 9 N-S + 9 E-W thick raised city avenues (every 500 units!)
  const aveTex = tex.roadStripe.clone();
  aveTex.needsUpdate = true;
  aveTex.repeat.set(1, 90);
  for (let offset = -2000; offset <= 2000; offset += 500) {
    addRoadSlab(6000 + offset, 0, 44, 4800, 0.12, aveTex);
    const ewAve = addRoadSlab(6000, offset, 44, 4800, 0.14, aveTex);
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

  type BldgRec = { cx: number; cz: number; w: number; h: number; d: number; tint: number };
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
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 13, 6), gazeboMat);
        post.position.set(cx + Math.cos(a) * 24, 7.5, cz + Math.sin(a) * 24);
        root.add(post);
      }
      obstacles.push({ minX: cx - 28, maxX: cx + 28, minZ: cz - 28, maxZ: cz + 28, topY: 20 });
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

    // Park benches along the stone walking paths
    if (style !== 'pitch') {
      for (const side of [-1, 1]) {
        benchPositions.push({ x: cx + side * 62, z: cz + 14, ry: 0 });
        benchPositions.push({ x: cx + side * 62, z: cz - 14, ry: Math.PI });
        benchPositions.push({ x: cx + 14, z: cz + side * 62, ry: Math.PI / 2 });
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
            const basin = new THREE.Mesh(new THREE.CylinderGeometry(72, 76, 2.6, 32), roofMat);
            basin.position.set(6000, 1.3, 0);
            const water = new THREE.Mesh(
              new THREE.CylinderGeometry(66, 66, 0.35, 32),
              new THREE.MeshPhysicalMaterial({ color: 0x06b6d4, roughness: 0.1, metalness: 0.15, clearcoat: 1 })
            );
            water.position.set(6000, 2.65, 0);
            root.add(basin, water);
            obstacles.push({ minX: 6000 - 74, maxX: 6000 + 74, minZ: -74, maxZ: 74, topY: 2.8 });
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
          podiums.push({
            cx,
            cz,
            w: w + 18,
            h: podH,
            d: d + 18,
            tint: 0x3b4454,
          });
        }

        // Stepped setback crown tier on tall skyscrapers (no spire/crown collision gap!)
        let topH = h;
        const hasSetback = h > 190 && s2 > 0.35;
        const nearParkEdge = Math.abs(bxOff) <= 750 && Math.abs(bzOff) <= 750 && si === 0 && h > 170;
        if (hasSetback && cityHelipads.length < 8 && nearParkEdge) {
          // Reserve flat wide skyscraper roof for an iconic City rooftop helipad!
          cityHelipads.push({ x: cx, y: h + 4.4, z: cz });
        } else if (hasSetback) {
          const tierW = Math.round(w * 0.62);
          const tierD = Math.round(d * 0.62);
          const tierH = Math.round(40 + s * 55);
          setbacks.push({ cx, cz, w: tierW, h: tierH, d: tierD, tint: rec.tint });
          topH = h + tierH;
          if (topH > 290) {
            spires.push({ x: cx, y: topH, z: cz });
          }
        } else if (h > 70 && s > 0.25) {
          // Rooftop mechanical / HVAC penthouse box for crisp aerial silhouette
          penthouses.push({
            cx: cx + (s2 - 0.5) * w * 0.25,
            cz: cz + (s3 - 0.5) * d * 0.25,
            w: Math.max(20, Math.round(w * 0.28)),
            h: 10 + Math.round(s * 8),
            d: Math.max(20, Math.round(d * 0.28)),
            tint: 0x475569,
          });
        }

        obstacles.push({
          minX: cx - w / 2,
          maxX: cx + w / 2,
          minZ: cz - d / 2,
          maxZ: cz + d / 2,
          topY: topH,
        });
      });

      // Add a bonus slender centerpiece tower inside busy downtown blocks so streets feel truly stacked!
      if (distFromCore < 0.72 && seeded(seed * 23) > 0.35) {
        const s = seeded(seed * 29);
        const h = Math.round((1 - distFromCore * 0.45) * (150 + s * 170) + 65);
        const w = 78;
        const d = 78;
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
        if (h > 250) spires.push({ x: blockX, y: h, z: blockZ });
        obstacles.push({
          minX: blockX - w / 2,
          maxX: blockX + w / 2,
          minZ: blockZ - d / 2,
          maxZ: blockZ + d / 2,
          topY: h,
        });
      }
    }
  }

  // Street-lining shade trees along every major City avenue (outside intersections!)
  for (let offset = -2000; offset <= 2000; offset += 500) {
    for (let z = -2250; z <= 2250; z += 500) {
      treePositions.push({ x: 6000 + offset + 33, z: z + 150, s: 0.95, tint: treeTints[Math.abs(offset + z) % treeTints.length] });
      treePositions.push({ x: 6000 + offset - 33, z: z - 150, s: 0.95, tint: treeTints[Math.abs(offset - z) % treeTints.length] });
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

  // Stepped setback upper tiers on skyscrapers (offset slightly above main roof)
  if (setbacks.length > 0) {
    const sbInst = new THREE.InstancedMesh(unitBox, bldgMatA, setbacks.length);
    setbacks.forEach((b, i) => {
      const baseTop = obstacles.find((o) => b.cx > o.minX && b.cx < o.maxX && b.cz > o.minZ && b.cz < o.maxZ)?.topY ?? b.h;
      dummy.position.set(b.cx, baseTop - b.h / 2, b.cz);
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
      const host = allTowers.find((t) => Math.abs(p.cx - t.cx) <= t.w / 2 && Math.abs(p.cz - t.cz) <= t.d / 2);
      const baseTop = host ? host.h + 4.4 : 0;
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

  // City targets spread across downtown plazas & high above skyscrapers
  const cityTargetSpots: Array<[number, number, number, TargetEntity['kind']]> = [
    [4950, 0, 120, 'crate'],
    [5500, 0, -250, 'ground'],
    [6000, 0, 260, 'fuel'],
    [6500, 0, 0, 'radar'],
    [7000, 0, -500, 'ground'],
    [7500, 0, 500, 'fuel'],
    [5500, 0, 1000, 'radar'],
    [6500, 0, -1000, 'crate'],
    [4500, 0, -1500, 'fuel'],
    [7500, 0, -1500, 'radar'],
    [6000, 92, 0, 'balloon'],
    [5200, 145, -600, 'balloon'],
    [6800, 160, 600, 'balloon'],
    [7400, 150, -900, 'balloon'],
    [4700, 125, 1100, 'balloon'],
    [6200, 195, -1400, 'balloon'],
  ];
  for (const [tx, ty, tz, kind] of cityTargetSpots) addTarget(tx, ty, tz, kind, 'city');

  // =========================================================================
  // 4. AIRPORT ZONE (0, 0, 6350) — International 6300×4300 Mega-Airport!
  // =========================================================================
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

  // Main apron taxiway + 3 north-south connector taxiways
  const mainTaxi = addRoadSlab(0, 5300, 62, 4800, 0.125, tex.asphalt);
  mainTaxi.rotation.y = Math.PI / 2;
  for (const tx of [-1850, 0, 1850]) {
    addRoadSlab(tx, 6200, 56, 2000, 0.12, tex.asphalt);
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
  obstacles.push({ minX: 600, maxX: 640, minZ: 5000, maxZ: 5040, topY: 155 });

  // Cantilevered Sky-Helipad Platform attached beside the Main Control Tower
  const towerArm = new THREE.Mesh(new THREE.BoxGeometry(48, 3.6, 16), steelMat);
  towerArm.position.set(658, 126, 5020);
  const towerStrut = new THREE.Mesh(new THREE.BoxGeometry(42, 2.4, 10), steelMat);
  towerStrut.position.set(654, 114, 5020);
  towerStrut.rotation.z = 0.48;
  root.add(towerArm, towerStrut);
  addHelipad(684, 128, 5020, 24, true);
  obstacles.push({ minX: 660, maxX: 708, minZ: 4996, maxZ: 5044, topY: 128.4 });

  // Secondary West Cargo Control Tower
  const tower2Shaft = new THREE.Mesh(new THREE.BoxGeometry(26, 95, 26), termMat);
  tower2Shaft.position.set(-1400, 47.5, 5020);
  const tower2Cab = new THREE.Mesh(new THREE.CylinderGeometry(24, 18, 16, 8), glassMat);
  tower2Cab.position.set(-1400, 102, 5020);
  const tower2Roof = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 4.0, 8), roofMat);
  tower2Roof.position.set(-1400, 112, 5020);
  root.add(tower2Shaft, tower2Cab, tower2Roof);
  obstacles.push({ minX: -1415, maxX: -1385, minZ: 5005, maxZ: 5035, topY: 114 });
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
    obstacles.push({ minX: x - 66, maxX: x + 66, minZ: z - 58, maxZ: z + 58, topY: 58 });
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
      obstacles.push({ minX: fx - 16, maxX: fx + 16, minZ: fz - 16, maxZ: fz + 16, topY: 22 });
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

  // Expansive Airport Bombing & Aerial Target Range (east end + overhead!)
  const rangeSpots: Array<[number, number, number, TargetEntity['kind']]> = [
    [1450, 0, 5900, 'ground'],
    [1750, 0, 6250, 'fuel'],
    [2050, 0, 5900, 'radar'],
    [2350, 0, 6250, 'ground'],
    [1550, 0, 6650, 'fuel'],
    [1950, 0, 6650, 'ground'],
    [2250, 0, 7050, 'radar'],
    [2550, 0, 6650, 'fuel'],
    [1600, 0, 7450, 'crate'],
    [2000, 0, 7450, 'fuel'],
    [2400, 0, 7450, 'ground'],
    [-2100, 0, 7550, 'radar'],
    [-1650, 0, 7650, 'fuel'],
    [1200, 88, 6000, 'balloon'],
    [1900, 110, 6350, 'balloon'],
    [2400, 95, 6800, 'balloon'],
    [600, 118, 6500, 'balloon'],
    [-900, 102, 6500, 'balloon'],
    [-1900, 96, 6100, 'balloon'],
    [0, 140, 7300, 'balloon'],
  ];
  for (const [tx, ty, tz, kind] of rangeSpots) addTarget(tx, ty, tz, kind, 'airport');

  // Airport stunt ramps
  addRamp(0, 7350, 34, 52, 16.0, 'E');
  addRamp(950, 5420, 28, 42, 11.5, 'S');
  addRamp(-950, 5420, 28, 42, 11.5, 'S');

  // =========================================================================
  // 5. DESERT ZONE (-6000, 0, 0) — Vast 4900×4900 Red Rock Canyon (25× area!)
  // =========================================================================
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

  // North-South Desert Canyon Highway crossing the valley
  const desertRoad = addRoadSlab(-6000, 0, 46, 4800, 0.125, tex.asphalt, 0x7c2d12);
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
    const m = new THREE.Mesh(new THREE.CylinderGeometry(mr * 0.68, mr, mh, 9), mesaMat);
    m.position.set(mx, mh / 2, mz);
    m.receiveShadow = true;
    root.add(m);
    obstacles.push({
      minX: mx - mr * 0.78,
      maxX: mx + mr * 0.78,
      minZ: mz - mr * 0.78,
      maxZ: mz + mr * 0.78,
      topY: mh,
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

  // Desert jump ramps across the canyon flats
  const desertRamps: Array<[number, number, number, number, number, RampDef['dir']]> = [
    [-5200, 260, 28, 44, 13.5, 'W'],
    [-5800, 420, 32, 48, 15.0, 'N'],
    [-6300, -260, 28, 44, 12.5, 'E'],
    [-7050, 180, 34, 52, 16.5, 'W'],
    [-6000, 1050, 30, 46, 14.0, 'S'],
    [-6000, -1050, 30, 46, 14.0, 'N'],
    [-4650, -320, 26, 40, 12.0, 'W'],
    [-7300, -1100, 32, 48, 15.0, 'E'],
  ];
  for (const [rx, rz, rw, rl, rh, dir] of desertRamps) addRamp(rx, rz, rw, rl, rh, dir);

  // 420 Instanced Saguaro Cacti scattered across the vast valley
  const cactusMat = new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.85 });
  const cactusTrunkGeo = new THREE.CylinderGeometry(0.95, 1.25, 12, 7);
  const cactusCount = 420;
  const cactusInst = new THREE.InstancedMesh(cactusTrunkGeo, cactusMat, cactusCount);
  let ci = 0;
  for (let i = 0; i < cactusCount; i++) {
    const cx = -3700 - seeded(i * 3.1) * 4600;
    const cz = -2300 + seeded(i * 7.3) * 4600;
    if (Math.abs(cz) < 60 || Math.abs(cx + 6000) < 55) continue;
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

  // Desert Outpost Targets scattered across the canyon
  const desertTargetSpots: Array<[number, number, number, TargetEntity['kind']]> = [
    [-5400, 0, 260, 'fuel'],
    [-5650, 0, -280, 'radar'],
    [-6100, 0, 320, 'ground'],
    [-6450, 0, -410, 'fuel'],
    [-6950, 0, 240, 'ground'],
    [-7250, 0, -340, 'crate'],
    [-5850, 0, 1280, 'radar'],
    [-6150, 0, -1350, 'fuel'],
    [-4650, 0, 520, 'crate'],
    [-7600, 0, 0, 'radar'],
    [-6200, 96, 0, 'balloon'],
    [-7050, 125, -450, 'balloon'],
    [-5150, 108, 700, 'balloon'],
    [-6850, 140, 950, 'balloon'],
    [-5650, 118, -1100, 'balloon'],
    [-7500, 155, -1050, 'balloon'],
  ];
  for (const [tx, ty, tz, kind] of desertTargetSpots) addTarget(tx, ty, tz, kind, 'desert');

  // Dynamic ground height check (ramps + flat ground)
  const groundHeightAt = (x: number, z: number): number => {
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
    return y;
  };

  const getZoneAt = (x: number, z: number): ZoneId => {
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
    getZoneAt,
    aircraftSpawns,
    skyMesh,
  };
}
