import * as THREE from 'three';
import {
  AMUSEMENT_BRIDGE_WIDTH,
  AMUSEMENT_CENTER,
  AMUSEMENT_RADIUS,
  AMUSEMENT_UX,
  AMUSEMENT_UZ,
  WATER_LEVEL,
  WORLD_RING_RADIUS,
} from './data';
import { ProceduralTextures } from './textures';
import { AmusementRideId, RideSyncMap } from './types';

export type { AmusementRideId };

export const RIDE_IDS: AmusementRideId[] = ['ferris', 'kiddie', 'coaster', 'mega', 'skytower'];

export const RIDE_DURATIONS_MS: Record<AmusementRideId, number> = {
  ferris: 21000,
  kiddie: 32000,
  coaster: 28000,
  mega: 20000,
  skytower: 12000,
};

export const RIDE_MAX_SEATS: Record<AmusementRideId, number> = {
  ferris: 12,
  kiddie: 12, // 6 cars x 2 seats
  coaster: 12, // 6 cars x 2 seats
  mega: 12, // 6 cars x 2 seats
  skytower: 8,
};

export const COASTER_CAR_COUNT = 6;

const RIDE_IDLE_NPC_SEC = 120; // Auto-start rides with NPCs after 2 minutes idle

export function isRideAtBottomByElapsed(id: AmusementRideId, state: 'idle' | 'running', elapsedSec: number): boolean {
  if (state === 'idle') return true;
  if (id === 'ferris') return elapsedSec <= 2.2 || elapsedSec >= 18.8;
  if (id === 'kiddie') return elapsedSec <= 2.4 || elapsedSec >= 29.6;
  if (id === 'coaster') return elapsedSec <= 1.8 || elapsedSec >= 26.2;
  if (id === 'mega') return elapsedSec <= 1.4 || elapsedSec >= 18.6;
  return elapsedSec <= 1.2 || elapsedSec >= 9.6;
}

export interface AmusementObstacle {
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

export interface NearbyRideInfo {
  id: AmusementRideId;
  name: string;
  dist: number;
  npcRunning: boolean;
  canBoard: boolean;
  isRunning: boolean;
  riderCount: number;
  maxSeats: number;
}

export interface AmusementParkHandle {
  group: THREE.Group;
  update: (
    dt: number,
    elapsed: number,
    playerRideId: AmusementRideId | null,
    npcsEnabled?: boolean
  ) => { finishedRideId: AmusementRideId | null; npcStartedRideName: string | null };
  applyServerRides: (
    rides: RideSyncMap | null,
    serverNowMs: number,
    localPlayerId: string | null
  ) => void;
  getLocalSeatIndex: (id: AmusementRideId) => number;
  getRemoteSeatIndex: (id: AmusementRideId, playerId: string) => number;
  getNearbyRide: (pos: THREE.Vector3) => NearbyRideInfo | null;
  getRideName: (id: AmusementRideId) => string;
  boardRide: (id: AmusementRideId) => boolean;
  leaveRide: (id: AmusementRideId) => void;
  getPlayerSeatPose: (
    id: AmusementRideId,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
    outEyeOffset: THREE.Vector3,
    seatIdx?: number
  ) => void;
  getSeatPoseForIndex: (
    id: AmusementRideId,
    seatIdx: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
    outEyeOffset?: THREE.Vector3
  ) => void;
  getExitPose: (id: AmusementRideId, outPos: THREE.Vector3) => number;
  getRideDynamics: (id: AmusementRideId) => { speedRatio: number; verticalG: number; onLift: boolean };
  isRideRunningWithNpcs: (id: AmusementRideId) => boolean;
  getSurfaceHeightAt: (x: number, z: number) => number;
}

// Pre-allocated math helpers (zero GC in render loop)
const _v1 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _tan = new THREE.Vector3();
const _prevTan = new THREE.Vector3();
const _left = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _quatB = new THREE.Quaternion();
const _dummy = new THREE.Object3D();

function makeSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  accentHex: string,
  width = 512,
  height = 160
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, width - 16, height - 16);

  ctx.fillStyle = '#fef08a';
  for (let x = 26; x <= width - 26; x += 32) {
    ctx.beginPath();
    ctx.arc(x, 18, 4.5, 0, Math.PI * 2);
    ctx.arc(x, height - 18, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px system-ui, -apple-system, sans-serif';
  ctx.fillText(title, width / 2, height * 0.43);

  ctx.fillStyle = accentHex;
  ctx.font = '800 21px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, width / 2, height * 0.72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeCheckeredPlazaTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const step = 32;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const alt = ((x + y) / step) % 2 === 0;
      ctx.fillStyle = alt ? '#f8fafc' : '#e2e8f0';
      ctx.fillRect(x, y, step, step);
    }
  }
  ctx.strokeStyle = 'rgba(244,63,94,0.18)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.needsUpdate = true;
  return tex;
}

function buildSeatedNpcMesh(shirtHex: number, skinHex: number, pantsHex: number): THREE.Group {
  const g = new THREE.Group();
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.65 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.68 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.78 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.4, 0.74), shirtMat);
  torso.position.set(0, 1.15, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.88, 0.88), skinMat);
  head.position.set(0, 2.32, 0);
  const armGeo = new THREE.BoxGeometry(0.38, 1.08, 0.38);
  const lArm = new THREE.Mesh(armGeo, shirtMat);
  lArm.position.set(-0.82, 1.42, 0.28);
  lArm.rotation.x = -0.85;
  const rArm = new THREE.Mesh(armGeo, shirtMat);
  rArm.position.set(0.82, 1.42, 0.28);
  rArm.rotation.x = -0.85;
  const legGeo = new THREE.BoxGeometry(0.44, 0.44, 1.04);
  const lLeg = new THREE.Mesh(legGeo, pantsMat);
  lLeg.position.set(-0.32, 0.36, 0.46);
  const rLeg = new THREE.Mesh(legGeo, pantsMat);
  rLeg.position.set(0.32, 0.36, 0.46);

  g.add(torso, head, lArm, rArm, lLeg, rLeg);
  return g;
}

interface WalkingNpc {
  root: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  waypoints: Array<[number, number]>;
  wpIdx: number;
  speed: number;
  phase: number;
}

function buildWalkingNpc(shirtHex: number, skinHex: number, pantsHex: number): Omit<WalkingNpc, 'waypoints' | 'wpIdx' | 'speed' | 'phase'> {
  const root = new THREE.Group();
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.68 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.68 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.78 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.48, 0.76), shirtMat);
  torso.position.set(0, 2.12, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), skinMat);
  head.position.set(0, 3.36, 0);

  const armGeo = new THREE.BoxGeometry(0.4, 1.32, 0.42);
  armGeo.translate(0, -0.62, 0);
  const leftArm = new THREE.Mesh(armGeo, shirtMat);
  leftArm.position.set(-0.88, 2.8, 0);
  const rightArm = new THREE.Mesh(armGeo, shirtMat);
  rightArm.position.set(0.88, 2.8, 0);

  const legGeo = new THREE.BoxGeometry(0.46, 1.36, 0.48);
  legGeo.translate(0, -0.68, 0);
  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.set(-0.34, 1.36, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.set(0.34, 1.36, 0);

  root.add(torso, head, leftArm, rightArm, leftLeg, rightLeg);
  return { root, leftArm, rightArm, leftLeg, rightLeg };
}

const NPC_SHIRTS = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0xa855f7, 0x06b6d4, 0xf97316, 0xec4899];
const NPC_SKINS = [0xfde68a, 0xe5b887, 0xc68642, 0x8d5524, 0xf1c27d];
const NPC_PANTS = [0x1e293b, 0x334155, 0x1e3a8a, 0x3f3f46];

const RIDE_NAMES: Record<AmusementRideId, string> = {
  ferris: 'Ferris Wheel',
  kiddie: 'Kiddie Coaster (1x)',
  coaster: 'Apex Coaster (3x)',
  mega: 'Mega Loop Coaster (6x)',
  skytower: 'Sky Drop Tower',
};

interface WalkableSurface {
  cx: number;
  cz: number;
  cosY: number;
  sinY: number;
  halfW: number;
  halfL: number;
  kind: 'flat' | 'ramp' | 'circle';
  yHigh: number;
  yLow: number;
  radius?: number;
  highAtNegZ?: boolean;
}

interface TrackFrame {
  pos: THREE.Vector3;
  tan: THREE.Vector3;
  up: THREE.Vector3;
  left: THREE.Vector3;
  quat: THREE.Quaternion;
}

/**
 * Computes a continuous, right-handed parallel-transport frame along a closed spline
 * with realistic centripetal inward banking on horizontal turns (smoothly transitioning
 * in/out like a B&M/Intamin heartline coaster while keeping 360° vertical loops pure).
 */
function computeTrackFrames(
  curve: THREE.CatmullRomCurve3,
  sampleCount: number,
  bankStrength = 0.72,
  maxBankRad = 0.78
): TrackFrame[] {
  const frames: TrackFrame[] = [];
  const length = curve.getLength();
  const dtArc = length / sampleCount;

  _tan.copy(curve.getTangentAt(0)).normalize();
  _left.crossVectors(_up, _tan).normalize();
  if (_left.lengthSq() < 0.001) _left.set(1, 0, 0);
  _normal.crossVectors(_tan, _left).normalize();
  if (_normal.y < 0) {
    _left.negate();
    _normal.negate();
  }

  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const pos = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();

    if (i > 0) {
      _axis.crossVectors(_prevTan, tan);
      const sinA = _axis.length();
      if (sinA > 1e-6) {
        _axis.divideScalar(sinA);
        const cosA = THREE.MathUtils.clamp(_prevTan.dot(tan), -1, 1);
        _quat.setFromAxisAngle(_axis, Math.atan2(sinA, cosA));
        _normal.applyQuaternion(_quat).normalize();
      }
      _left.crossVectors(_normal, tan).normalize();
      _normal.crossVectors(tan, _left).normalize();
    }

    _prevTan.copy(tan);
    frames.push({
      pos: pos.clone(),
      tan: tan.clone(),
      up: _normal.clone(),
      left: _left.clone(),
      quat: new THREE.Quaternion(),
    });
  }

  // Real-life heartline turn banking derived from lateral curvature × estimated speed²
  let maxY = 1;
  for (let i = 0; i < sampleCount; i++) {
    if (frames[i].pos.y > maxY) maxY = frames[i].pos.y;
  }
  const gEst = 18;
  const rawBank = new Float32Array(sampleCount);
  const dTan = new THREE.Vector3();
  for (let i = 0; i < sampleCount; i++) {
    const f = frames[i];
    // Fade banking smoothly to 0 on vertical loops / steeply inverted sections and inside the flat station
    const upWeight = THREE.MathUtils.smoothstep(f.up.y, 0.42, 0.88);
    const isFlatStation = f.pos.y < 6.0 && Math.abs(f.tan.y) < 0.08;
    if (upWeight <= 0.01 || isFlatStation) {
      rawBank[i] = 0;
      continue;
    }
    const prevF = frames[(i - 2 + sampleCount) % sampleCount];
    const nextF = frames[(i + 2) % sampleCount];
    dTan.subVectors(nextF.tan, prevF.tan).multiplyScalar(1 / (4 * Math.max(dtArc, 0.01)));
    const latCurv = dTan.dot(f.left); // + = turning LEFT, - = turning RIGHT
    const dropH = Math.max(4, maxY - f.pos.y);
    const vEstSq = 2 * gEst * dropH * 0.82;
    const bank = Math.atan2(vEstSq * latCurv * bankStrength, gEst);
    rawBank[i] = THREE.MathUtils.clamp(bank * upWeight, -maxBankRad, maxBankRad);
  }

  // Smooth bank angles cyclically (2-pass blur) for buttery entry/exit transitions
  let bankA = rawBank;
  let bankB = new Float32Array(sampleCount);
  const blurR = 5;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < sampleCount; i++) {
      let sum = 0;
      for (let k = -blurR; k <= blurR; k++) {
        sum += bankA[(i + k + sampleCount) % sampleCount];
      }
      bankB[i] = sum / (blurR * 2 + 1);
    }
    const tmp = bankA;
    bankA = bankB;
    bankB = tmp;
  }

  for (let i = 0; i < sampleCount; i++) {
    const f = frames[i];
    const roll = -bankA[i]; // Right-handed: rotate around +tan by -bank to tilt +up toward +left when turning left
    if (Math.abs(roll) > 1e-4) {
      _quat.setFromAxisAngle(f.tan, roll);
      f.up.applyQuaternion(_quat).normalize();
      f.left.crossVectors(f.up, f.tan).normalize();
      f.up.crossVectors(f.tan, f.left).normalize();
    }
    _mat.makeBasis(f.left, f.up, f.tan);
    f.quat.setFromRotationMatrix(_mat);
  }

  return frames;
}

function sampleFrame(frames: TrackFrame[], tNorm: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion, outTan?: THREE.Vector3) {
  const n = frames.length;
  const wrapped = (((tNorm % 1) + 1) % 1) * n;
  const i0 = Math.floor(wrapped) % n;
  const i1 = (i0 + 1) % n;
  const f = wrapped - Math.floor(wrapped);
  outPos.lerpVectors(frames[i0].pos, frames[i1].pos, f);
  outQuat.slerpQuaternions(frames[i0].quat, frames[i1].quat, f);
  if (outTan) outTan.lerpVectors(frames[i0].tan, frames[i1].tan, f).normalize();
}

interface CoasterPhysicsLUT {
  tLUT: Float32Array;
  speedLUT: Float32Array;
  gLUT: Float32Array;
  liftMaskLUT: Uint8Array;
  maxSimSpeed: number;
}

/**
 * Precomputes deterministic Newtonian physics lookup tables across all 6 cars'
 * center of mass:
 *   a = -g * sin(theta_cm) - mu * g * cos(theta_cm) - k_drag * v^2
 * Includes motorized chain lift on lap 1, LSM boost on multi-lap station pass,
 * floaty crest/loop hang-time slowdown, and progressive magnetic station braking.
 */
function buildCoasterTimeLUT(
  frames: TrackFrame[],
  length: number,
  stationT: number,
  carSpacing: number,
  carCount: number,
  speedMult: number,
  laps: number,
  lutSize = 512
): CoasterPhysicsLUT {
  // Detect the first lift-hill peak automatically within the first 40% of the track
  const n = frames.length;
  let peakIdx = Math.floor(stationT * n);
  let peakHeight = -Infinity;
  const searchSteps = Math.floor(n * 0.42);
  const startIdx = Math.floor(stationT * n);
  for (let s = 0; s < searchSteps; s++) {
    const idx = (startIdx + s) % n;
    if (frames[idx].pos.y > peakHeight) {
      peakHeight = frames[idx].pos.y;
      peakIdx = idx;
    }
  }
  const rawLiftEndRel = ((peakIdx - startIdx + n) % n) / n;
  const liftEndRel = THREE.MathUtils.clamp(rawLiftEndRel, 0.12, 0.36);

  // Per-coaster real-life physical constants (preserving 1x : 3x : 6x relative thrill!)
  const phys =
    speedMult >= 6
      ? { g: 78, chainSpeed: 30, launchSpeed: 108, maxSpeed: 215, minSpeed: 40, mu: 0.014, drag: 0.00018 }
      : speedMult >= 3
        ? { g: 46, chainSpeed: 20, launchSpeed: 72, maxSpeed: 140, minSpeed: 24, mu: 0.018, drag: 0.00026 }
        : { g: 16, chainSpeed: 11, launchSpeed: 24, maxSpeed: 54, minSpeed: 11, mu: 0.022, drag: 0.00052 };

  const spacingT = carSpacing / length;
  const targetDeltaT = laps;
  const dt = 0.012;
  const steps: Array<{ time: number; t: number; speed: number; gForce: number; onLift: number }> = [
    { time: 0, t: stationT, speed: 0, gForce: 1, onLift: 0 },
  ];

  let curT = stationT;
  let curTime = 0;
  let curSpeed = 4.0; // gentle dispatch roll out of station
  let maxSimSpeed = 1;
  let safety = 0;

  while (curT < stationT + targetDeltaT && safety < 25000) {
    safety++;
    const rel = curT - stationT;
    const normT = curT - Math.floor(curT);
    const lapIdx = Math.floor(rel);
    const isFirstLap = lapIdx === 0;
    const isLastLap = rel >= laps - 1;
    const relInLap = rel - lapIdx;

    // Sample all 6 articulated cars to compute exact center-of-mass slope & curvature!
    let sumSin = 0;
    let sumTanX = 0;
    let sumTanY = 0;
    let sumTanZ = 0;
    for (let c = 0; c < carCount; c++) {
      sampleFrame(frames, normT - c * spacingT, _v1, _quatB, _tan);
      sumSin += _tan.y;
      sumTanX += _tan.x;
      sumTanY += _tan.y;
      sumTanZ += _tan.z;
    }
    const sinCM = sumSin / carCount;
    const cosCM = Math.sqrt(Math.max(0, 1 - sinCM * sinCM));
    const tanLen = Math.hypot(sumTanX, sumTanY, sumTanZ) || 1;
    const ny = sumTanY / tanLen;

    // Estimate vertical curvature for real positive/airtime G-force feel
    sampleFrame(frames, normT + 0.008, _v1, _quatB, _tan);
    const nextTanY = _tan.y;
    sampleFrame(frames, normT - 0.008, _v1, _quatB, _tan);
    const prevTanY = _tan.y;
    const dTanYds = (nextTanY - prevTanY) / (0.016 * length);
    const centripVert = curSpeed * curSpeed * dTanYds;
    const verticalG = THREE.MathUtils.clamp((phys.g * cosCM + centripVert) / phys.g, -1.6, 5.2);

    let onLift = 0;
    let accel = 0;

    if (isFirstLap && relInLap < 0.025) {
      // Smooth dispatch drive tires into the chain lift
      accel = (phys.chainSpeed - curSpeed) * 3.5;
    } else if (isFirstLap && relInLap < liftEndRel) {
      // Motorized chain lift hill climb (steady mechanical pace until the train crests!)
      onLift = 1;
      accel = (phys.chainSpeed - curSpeed) * 5.0;
    } else if (!isFirstLap && relInLap < 0.08) {
      // Multi-lap magnetic LSM launch straight through the station to power lap 2!
      const boostTarget = Math.min(phys.maxSpeed, Math.max(phys.launchSpeed, curSpeed + 28));
      accel = (boostTarget - curSpeed) * 2.6 - phys.g * sinCM;
    } else if (isLastLap && relInLap > 0.91) {
      // Eddy-current magnetic final brake run gliding cleanly to rest at the station
      const u = (relInLap - 0.91) / 0.09;
      const targetBrake = Math.max(3.2, phys.chainSpeed * (1 - u * 0.85));
      accel = (targetBrake - curSpeed) * 4.8;
    } else {
      // PURE NEWTONIAN PHYSICS: tangential gravity + rolling friction + v² aerodynamic drag!
      const aGrav = -phys.g * (0.65 * sinCM + 0.35 * ny);
      const aRoll = -phys.mu * phys.g * cosCM;
      const aDrag = -phys.drag * curSpeed * curSpeed;
      accel = aGrav + aRoll + aDrag;
    }

    curSpeed += accel * dt;
    // Engineered crest safety floor (still lets hills & loop tops feel super floaty & slow!)
    const floorSpeed = isLastLap && relInLap > 0.95 ? 2.5 : phys.minSpeed;
    curSpeed = THREE.MathUtils.clamp(curSpeed, floorSpeed, phys.maxSpeed);
    if (curSpeed > maxSimSpeed) maxSimSpeed = curSpeed;

    curT += (curSpeed * dt) / length;
    curTime += dt;
    steps.push({
      time: curTime,
      t: Math.min(curT, stationT + targetDeltaT),
      speed: curSpeed,
      gForce: verticalG,
      onLift,
    });
  }

  const totalTime = Math.max(curTime, 0.001);
  const tLUT = new Float32Array(lutSize);
  const speedLUT = new Float32Array(lutSize);
  const gLUT = new Float32Array(lutSize);
  const liftMaskLUT = new Uint8Array(lutSize);
  let cursor = 0;
  for (let i = 0; i < lutSize; i++) {
    const targetTime = (i / (lutSize - 1)) * totalTime;
    while (cursor < steps.length - 2 && steps[cursor + 1].time < targetTime) {
      cursor++;
    }
    const a = steps[cursor];
    const b = steps[Math.min(cursor + 1, steps.length - 1)];
    const span = Math.max(b.time - a.time, 1e-6);
    const f = THREE.MathUtils.clamp((targetTime - a.time) / span, 0, 1);
    tLUT[i] = a.t + (b.t - a.t) * f;
    speedLUT[i] = a.speed + (b.speed - a.speed) * f;
    gLUT[i] = a.gForce + (b.gForce - a.gForce) * f;
    liftMaskLUT[i] = (f < 0.5 ? a.onLift : b.onLift) ? 1 : 0;
  }
  return { tLUT, speedLUT, gLUT, liftMaskLUT, maxSimSpeed };
}

function sampleFloatLUT(lut: Float32Array, uNorm: number): number {
  const u = THREE.MathUtils.clamp(uNorm, 0, 1);
  const fIdx = u * (lut.length - 1);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(i0 + 1, lut.length - 1);
  const frac = fIdx - i0;
  return lut[i0] + (lut[i1] - lut[i0]) * frac;
}

function getFerrisAngleAtElapsed(elapsedSec: number, durationSec: number): number {
  const u = THREE.MathUtils.clamp(elapsedSec / durationSec, 0, 1);
  const eased = u - (Math.sin(u * Math.PI * 2) / (Math.PI * 2)) * 0.45;
  return eased * Math.PI * 2;
}

function getSkyTowerPoseAtElapsed(elapsedSec: number, baseY: number, topY: number): { y: number; rotY: number } {
  const p = Math.max(0, elapsedSec);
  if (p < 6.5) {
    const u = p / 6.5;
    const eased = u * u * (3 - 2 * u);
    return {
      y: baseY + (topY - baseY) * eased,
      rotY: p * 0.96,
    };
  }
  if (p < 8.75) {
    return {
      y: topY,
      rotY: 6.5 * 0.96 + (p - 6.5) * 1.2,
    };
  }
  if (p < 9.85) {
    const u = (p - 8.75) / 1.1;
    const dropFrac =
      u < 0.78
        ? Math.pow(u / 0.78, 2.15) * 0.88
        : 0.88 + 0.12 * (1 - Math.pow(1 - (u - 0.78) / 0.22, 2.4));
    return {
      y: topY - (topY - baseY) * dropFrac,
      rotY: 6.5 * 0.96 + 2.25 * 1.2 + (p - 8.75) * 0.3,
    };
  }
  return {
    y: baseY,
    rotY: 6.5 * 0.96 + 2.25 * 1.2 + 1.1 * 0.3,
  };
}

interface RideRuntime {
  id: AmusementRideId;
  state: 'idle' | 'running';
  idleTimer: number;
  isNpcRun: boolean;
  playerOn: boolean;
  progress: number;
  duration: number;
  riders: string[];
  npcMeshes: THREE.Object3D[];
}

interface CoasterInstance {
  id: 'kiddie' | 'coaster' | 'mega';
  frames: TrackFrame[];
  length: number;
  stationT: number;
  t: number;
  physics: CoasterPhysicsLUT;
  speedRatio: number;
  verticalG: number;
  onLift: boolean;
  peakY: number;
  speedMult: number;
  laps: number;
  cars: THREE.Group[];
  carSpacing: number;
  npcMeshes: THREE.Object3D[];
  boardWorld: THREE.Vector3;
  exitWorld: THREE.Vector3;
  exitYaw: number;
  updateTrain: () => void;
}

export function buildAmusementPark(
  tex: ProceduralTextures,
  obstacles: AmusementObstacle[]
): AmusementParkHandle {
  const root = new THREE.Group();
  const [cx, cz] = AMUSEMENT_CENTER;
  root.position.set(cx, 0, cz);

  const walkableSurfaces: WalkableSurface[] = [];

  const addFlatDeckSurface = (lx: number, lz: number, yaw: number, halfW: number, halfL: number, y: number) => {
    walkableSurfaces.push({
      cx: cx + lx,
      cz: cz + lz,
      cosY: Math.cos(-yaw),
      sinY: Math.sin(-yaw),
      halfW,
      halfL,
      kind: 'flat',
      yHigh: y,
      yLow: y,
    });
  };
  const addRampSurface = (
    lx: number,
    lz: number,
    yaw: number,
    halfW: number,
    halfL: number,
    yLow: number,
    yHigh: number,
    highAtNegZ = true
  ) => {
    walkableSurfaces.push({
      cx: cx + lx,
      cz: cz + lz,
      cosY: Math.cos(-yaw),
      sinY: Math.sin(-yaw),
      halfW,
      halfL,
      kind: 'ramp',
      yHigh,
      yLow,
      highAtNegZ,
    });
  };
  const addCircleSurface = (lx: number, lz: number, radius: number, y: number) => {
    walkableSurfaces.push({
      cx: cx + lx,
      cz: cz + lz,
      cosY: 1,
      sinY: 0,
      halfW: radius,
      halfL: radius,
      kind: 'circle',
      yHigh: y,
      yLow: y,
      radius,
    });
  };

  const getSurfaceHeightAt = (wx: number, wz: number): number => {
    let best = 0;
    for (let i = 0; i < walkableSurfaces.length; i++) {
      const s = walkableSurfaces[i];
      const dx = wx - s.cx;
      const dz = wz - s.cz;
      if (s.kind === 'circle') {
        const r = s.radius ?? s.halfW;
        if (dx * dx + dz * dz <= r * r && s.yHigh > best) best = s.yHigh;
        continue;
      }
      const localX = dx * s.cosY - dz * s.sinY;
      const localZ = dx * s.sinY + dz * s.cosY;
      if (Math.abs(localX) <= s.halfW + 0.4 && Math.abs(localZ) <= s.halfL + 0.4) {
        if (s.kind === 'flat') {
          if (s.yHigh > best) best = s.yHigh;
        } else {
          const u = THREE.MathUtils.clamp((localZ + s.halfL) / (s.halfL * 2), 0, 1);
          const h = s.highAtNegZ ? s.yHigh + (s.yLow - s.yHigh) * u : s.yLow + (s.yHigh - s.yLow) * u;
          if (h > best) best = h;
        }
      }
    }
    return best;
  };

  const pushBoxObs = (lx: number, lz: number, hw: number, hd: number, topY: number, minY = 0) => {
    obstacles.push({
      minX: cx + lx - hw,
      maxX: cx + lx + hw,
      minZ: cz + lz - hd,
      maxZ: cz + lz + hd,
      minY,
      topY,
    });
  };
  const pushCylObs = (lx: number, lz: number, r: number, topY: number, minY = 0) => {
    obstacles.push({
      minX: cx + lx - r,
      maxX: cx + lx + r,
      minZ: cz + lz - r,
      maxZ: cz + lz + r,
      minY,
      topY,
      shape: 'cylinder',
      cx: cx + lx,
      cz: cz + lz,
      radius: r,
      topRadius: r,
    });
  };

  // Materials
  const grassTex = tex.grass.clone();
  grassTex.needsUpdate = true;
  grassTex.repeat.set(26, 26);
  const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, color: 0x86efac, roughness: 0.9 });
  const plazaMat = new THREE.MeshStandardMaterial({ map: makeCheckeredPlazaTexture(), roughness: 0.72 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.8 });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.95 });
  const steelWhite = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.34, metalness: 0.6 });
  const steelDark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.38, metalness: 0.76 });
  const steelGold = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.28, metalness: 0.75 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.32, metalness: 0.28 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.32, metalness: 0.28 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.2 });
  const purpleMat = new THREE.MeshStandardMaterial({ color: 0xa855f7, roughness: 0.35, metalness: 0.25 });
  const pinkMat = new THREE.MeshStandardMaterial({ color: 0xec4899, roughness: 0.35, metalness: 0.25 });
  const mintMat = new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.35, metalness: 0.25 });
  const limeMat = new THREE.MeshStandardMaterial({ color: 0x84cc16, roughness: 0.32, metalness: 0.2 });
  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.32, metalness: 0.25 });
  const warmGlow = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
  const pinkGlow = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.92 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.12,
    metalness: 0.2,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  // =========================================================================
  // 1. MINI ISLAND BASE, SEAWALL, PROMENADE & BRIDGE TO SPEEDWAY
  // =========================================================================
  const slabDepth = Math.abs(WATER_LEVEL) + 18;
  const beachBase = new THREE.Mesh(
    new THREE.CylinderGeometry(AMUSEMENT_RADIUS + 8, AMUSEMENT_RADIUS + 26, slabDepth, 56),
    sandMat
  );
  beachBase.position.y = -slabDepth / 2 - 0.5;
  beachBase.receiveShadow = true;
  beachBase.frustumCulled = false;
  root.add(beachBase);

  const islandSlab = new THREE.Mesh(
    new THREE.CylinderGeometry(AMUSEMENT_RADIUS, AMUSEMENT_RADIUS + 3, 2.2, 56),
    grassMat
  );
  islandSlab.position.y = -1.1;
  islandSlab.receiveShadow = true;
  islandSlab.frustumCulled = false;
  root.add(islandSlab);

  const seawallRing = new THREE.Mesh(
    new THREE.TorusGeometry(AMUSEMENT_RADIUS - 2, 2.6, 8, 72),
    concreteMat
  );
  seawallRing.rotation.x = Math.PI / 2;
  seawallRing.position.y = 0.1;
  seawallRing.frustumCulled = false;
  root.add(seawallRing);

  const centralPlaza = new THREE.Mesh(new THREE.CylinderGeometry(96, 98, 0.24, 40), plazaMat);
  centralPlaza.position.set(0, 0.04, 0);
  centralPlaza.receiveShadow = true;
  root.add(centralPlaza);

  const fountainBase = new THREE.Mesh(new THREE.CylinderGeometry(18, 20, 1.4, 24), concreteMat);
  fountainBase.position.set(0, 0.7, 0);
  const fountainWater = new THREE.Mesh(
    new THREE.CylinderGeometry(15.5, 15.5, 0.5, 24),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.12, metalness: 0.35 })
  );
  fountainWater.position.set(0, 1.35, 0);
  const fountainCol = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 4.2, 9.5, 12), steelWhite);
  fountainCol.position.set(0, 5.2, 0);
  const fountainBowl = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 2.6, 1.8, 16), steelGold);
  fountainBowl.position.set(0, 6.2, 0);
  const fountainStar = new THREE.Mesh(new THREE.OctahedronGeometry(3.2, 0), pinkGlow);
  fountainStar.position.set(0, 12.2, 0);
  root.add(fountainBase, fountainWater, fountainCol, fountainBowl, fountainStar);
  pushCylObs(0, 0, 19.2, 4.2);

  const bridgeAngle = Math.atan2(AMUSEMENT_UX, AMUSEMENT_UZ);
  const addWalkway = (x1: number, z1: number, x2: number, z2: number, width: number) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.2, len), plazaMat);
    slab.position.set((x1 + x2) / 2, 0.06, (z1 + z2) / 2);
    slab.rotation.y = Math.atan2(dx, dz);
    slab.receiveShadow = true;
    root.add(slab);
  };
  addWalkway(0, 0, AMUSEMENT_UX * 465, AMUSEMENT_UZ * 465, 34);
  addWalkway(0, 0, -175, 22, 22);
  addWalkway(0, 0, -135, 180, 22);
  addWalkway(0, 0, 60, 165, 20);
  addWalkway(0, 0, 130, -40, 22);
  addWalkway(0, 0, -125, -110, 22);

  const centerDistFromOrigin = Math.hypot(cx, cz);
  const bridgeInnerR = AMUSEMENT_RADIUS - 35;
  const bridgeOuterR = WORLD_RING_RADIUS - centerDistFromOrigin + 16;
  const bridgeLen = bridgeOuterR - bridgeInnerR;
  const bridgeMidR = (bridgeInnerR + bridgeOuterR) / 2;
  const bridgeGrp = new THREE.Group();
  bridgeGrp.position.set(AMUSEMENT_UX * bridgeMidR, 0, AMUSEMENT_UZ * bridgeMidR);
  bridgeGrp.rotation.y = bridgeAngle;

  const bridgeDeck = new THREE.Mesh(
    new THREE.BoxGeometry(AMUSEMENT_BRIDGE_WIDTH, 1.4, bridgeLen),
    new THREE.MeshStandardMaterial({ map: tex.asphalt, roughness: 0.85 })
  );
  bridgeDeck.position.y = -0.62;
  bridgeDeck.receiveShadow = true;
  bridgeGrp.add(bridgeDeck);

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.6, bridgeLen), concreteMat);
    rail.position.set(side * (AMUSEMENT_BRIDGE_WIDTH / 2 - 0.75), 0.7, 0);
    bridgeGrp.add(rail);
    for (let zOff = -bridgeLen / 2 + 16; zOff <= bridgeLen / 2 - 16; zOff += 32) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 9.5, 6), steelDark);
      post.position.set(side * (AMUSEMENT_BRIDGE_WIDTH / 2 - 0.8), 4.75, zOff);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), warmGlow);
      lamp.position.set(side * (AMUSEMENT_BRIDGE_WIDTH / 2 - 0.8), 9.8, zOff);
      bridgeGrp.add(post, lamp);
    }
  }
  root.add(bridgeGrp);

  const makeArch = (lx: number, lz: number, ry: number, title: string, sub: string, accentHex: string) => {
    const g = new THREE.Group();
    g.position.set(lx, 0, lz);
    g.rotation.y = ry;
    const pGeo = new THREE.CylinderGeometry(1.3, 1.8, 22, 10);
    const pL = new THREE.Mesh(pGeo, redMat);
    pL.position.set(-19, 11, 0);
    const pR = new THREE.Mesh(pGeo, blueMat);
    pR.position.set(19, 11, 0);
    const topCapL = new THREE.Mesh(new THREE.SphereGeometry(2.3, 10, 10), yellowMat);
    topCapL.position.set(-19, 22.8, 0);
    const topCapR = new THREE.Mesh(new THREE.SphereGeometry(2.3, 10, 10), yellowMat);
    topCapR.position.set(19, 22.8, 0);
    const archCurve = new THREE.Mesh(new THREE.TorusGeometry(19, 1.4, 8, 24, Math.PI), steelGold);
    archCurve.position.set(0, 18, 0);
    const signTex = makeSignTexture(title, sub, '#1e1b4b', accentHex);
    const signMesh = new THREE.Mesh(
      new THREE.BoxGeometry(34, 9.5, 1.2),
      [
        steelGold,
        steelGold,
        steelGold,
        steelGold,
        new THREE.MeshBasicMaterial({ map: signTex }),
        new THREE.MeshBasicMaterial({ map: signTex }),
      ]
    );
    signMesh.position.set(0, 22.5, 0);
    g.add(pL, pR, topCapL, topCapR, archCurve, signMesh);
    root.add(g);
  };
  makeArch(AMUSEMENT_UX * 425, AMUSEMENT_UZ * 425, bridgeAngle, 'APEX FUNLAND', '5 RIDES · 6-CAR MEGA COASTERS', '#f43f5e');
  makeArch(
    AMUSEMENT_UX * (bridgeOuterR + 10),
    AMUSEMENT_UZ * (bridgeOuterR + 10),
    bridgeAngle,
    'APEX FUNLAND →',
    'MINI ISLAND AMUSEMENT PARK',
    '#38bdf8'
  );

  const boothConfigs: Array<{ x: number; z: number; ry: number; color: THREE.Material }> = [
    { x: 64, z: 54, ry: -Math.PI * 0.75, color: redMat },
    { x: -58, z: -66, ry: Math.PI * 0.25, color: blueMat },
    { x: 190, z: 120, ry: -Math.PI * 0.65, color: purpleMat },
    { x: -240, z: 155, ry: Math.PI * 0.72, color: pinkMat },
    { x: 185, z: 265, ry: Math.PI * 0.9, color: yellowMat },
  ];
  for (const bc of boothConfigs) {
    const booth = new THREE.Group();
    booth.position.set(bc.x, 0, bc.z);
    booth.rotation.y = bc.ry;
    const base = new THREE.Mesh(new THREE.BoxGeometry(14, 4.5, 9), steelWhite);
    base.position.y = 2.25;
    const counter = new THREE.Mesh(new THREE.BoxGeometry(14.8, 0.7, 9.8), steelGold);
    counter.position.y = 4.6;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(10.5, 6.2, 8), bc.color);
    roof.position.y = 9.5;
    const topper = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 8), warmGlow);
    topper.position.y = 12.8;
    booth.add(base, counter, roof, topper);
    root.add(booth);
    pushBoxObs(bc.x, bc.z, 6.2, 6.2, 9.5);
  }

  const treePts: Array<[number, number, number]> = [];
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2;
    const tx = Math.cos(a) * (AMUSEMENT_RADIUS - 32 - (i % 3) * 14);
    const tz = Math.sin(a) * (AMUSEMENT_RADIUS - 32 - (i % 3) * 14);
    const proj = tx * AMUSEMENT_UX + tz * AMUSEMENT_UZ;
    const perp = Math.abs(tx * AMUSEMENT_UZ - tz * AMUSEMENT_UX);
    if (proj > 220 && perp < 50) continue;
    treePts.push([tx, tz, 0.85 + (i % 5) * 0.14]);
  }
  const trunkInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.7, 1.15, 11, 7),
    new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 }),
    treePts.length
  );
  const foliageInst = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(6.8, 0),
    new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.8 }),
    treePts.length
  );
  const foliageColor = new THREE.Color();
  treePts.forEach(([tx, tz, sc], i) => {
    _dummy.position.set(tx, 5.5 * sc, tz);
    _dummy.rotation.set(0, i * 1.1, 0);
    _dummy.scale.set(sc, sc, sc);
    _dummy.updateMatrix();
    trunkInst.setMatrixAt(i, _dummy.matrix);
    _dummy.position.set(tx, 12.6 * sc, tz);
    _dummy.scale.set(sc * 1.15, sc * 0.95, sc * 1.15);
    _dummy.updateMatrix();
    foliageInst.setMatrixAt(i, _dummy.matrix);
    foliageColor.setHSL(0.32 + (i % 5) * 0.015, 0.65, 0.36 + (i % 3) * 0.05);
    foliageInst.setColorAt(i, foliageColor);
  });
  trunkInst.computeBoundingSphere();
  foliageInst.computeBoundingSphere();
  if (foliageInst.instanceColor) foliageInst.instanceColor.needsUpdate = true;
  root.add(trunkInst, foliageInst);

  const lampPoleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.4, 11, 6), steelDark, 12);
  const lampBulbInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.85, 8, 8), warmGlow, 12);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const lx = Math.cos(a) * 86;
    const lz = Math.sin(a) * 86;
    _dummy.position.set(lx, 5.5, lz);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(1, 1, 1);
    _dummy.updateMatrix();
    lampPoleInst.setMatrixAt(i, _dummy.matrix);
    _dummy.position.set(lx, 11.4, lz);
    _dummy.updateMatrix();
    lampBulbInst.setMatrixAt(i, _dummy.matrix);
  }
  lampPoleInst.computeBoundingSphere();
  lampBulbInst.computeBoundingSphere();
  root.add(lampPoleInst, lampBulbInst);

  // =========================================================================
  // 2. RIDE 1: GIANT FERRIS WHEEL
  // =========================================================================
  const ferrisLocalX = -215;
  const ferrisLocalZ = 25;
  const ferrisYaw = Math.PI * 0.46;
  const ferrisHubY = 54;
  const ferrisRadius = 42;
  const ferrisGondolaCount = 12;
  const ferrisGroup = new THREE.Group();
  ferrisGroup.position.set(ferrisLocalX, 0, ferrisLocalZ);
  ferrisGroup.rotation.y = ferrisYaw;

  const fDeckY = 4.6;
  const fDeck = new THREE.Mesh(new THREE.BoxGeometry(34, fDeckY, 24), concreteMat);
  fDeck.position.set(0, fDeckY / 2, 13);
  fDeck.receiveShadow = true;
  const fDeckTrim = new THREE.Mesh(new THREE.BoxGeometry(35, 0.35, 25), redMat);
  fDeckTrim.position.set(0, fDeckY - 0.1, 13);
  const fRampLen = 16;
  const fRampHyp = Math.hypot(fRampLen, fDeckY);
  const fRamp = new THREE.Mesh(new THREE.BoxGeometry(14, 0.45, fRampHyp), steelGold);
  fRamp.position.set(0, fDeckY / 2, 25 + fRampLen / 2);
  fRamp.rotation.x = Math.atan2(fDeckY, fRampLen);
  const fSign = new THREE.Mesh(
    new THREE.BoxGeometry(20, 5.2, 0.8),
    new THREE.MeshBasicMaterial({ map: makeSignTexture('FERRIS WHEEL', 'PRESS E AT BOTTOM', '#7f1d1d', '#facc15', 384, 128) })
  );
  fSign.position.set(0, 12.2, 24.5);
  const fSignPostL = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 12, 8), steelWhite);
  fSignPostL.position.set(-9, 6, 24.5);
  const fSignPostR = fSignPostL.clone();
  fSignPostR.position.x = 9;
  ferrisGroup.add(fDeck, fDeckTrim, fRamp, fSign, fSignPostL, fSignPostR);

  const fDeckWorldOffset = _v1.set(0, 0, 13).applyAxisAngle(_up, ferrisYaw);
  addFlatDeckSurface(ferrisLocalX + fDeckWorldOffset.x, ferrisLocalZ + fDeckWorldOffset.z, ferrisYaw, 17, 12, fDeckY);
  const fRampWorldOffset = _v1.set(0, 0, 25 + fRampLen / 2).applyAxisAngle(_up, ferrisYaw);
  addRampSurface(ferrisLocalX + fRampWorldOffset.x, ferrisLocalZ + fRampWorldOffset.z, ferrisYaw, 7, fRampLen / 2, 0, fDeckY, true);

  const makeAFrame = (zPos: number) => {
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.85, 63, 10), steelWhite);
      leg.position.set(side * 16.5, 27, zPos);
      leg.rotation.z = side * 0.51;
      leg.castShadow = true;
      ferrisGroup.add(leg);
      const lp = _v1.set(side * 30, 0, zPos).applyAxisAngle(_up, ferrisYaw);
      pushCylObs(ferrisLocalX + lp.x, ferrisLocalZ + lp.z, 2.4, 18);
    }
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(24, 1.4, 1.4), steelGold);
    crossBar.position.set(0, 22, zPos);
    ferrisGroup.add(crossBar);
  };
  makeAFrame(-9.5);
  makeAFrame(9.5);

  const ferrisRotor = new THREE.Group();
  ferrisRotor.position.set(0, ferrisHubY, 0);
  const hubAxle = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 3.8, 22, 16), steelGold);
  hubAxle.rotation.x = Math.PI / 2;
  const hubDisc = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.2, 2.2, 16), redMat);
  hubDisc.rotation.x = Math.PI / 2;
  const hubGlowRing = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.55, 8, 24), cyanGlow);
  hubGlowRing.position.z = 1.6;
  const hubGlowRingBack = hubGlowRing.clone();
  hubGlowRingBack.position.z = -1.6;
  ferrisRotor.add(hubAxle, hubDisc, hubGlowRing, hubGlowRingBack);

  for (const zOff of [-5.2, 5.2]) {
    const outerRim = new THREE.Mesh(new THREE.TorusGeometry(ferrisRadius, 0.85, 8, 48), steelWhite);
    outerRim.position.z = zOff;
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(ferrisRadius * 0.72, 0.55, 8, 36), steelGold);
    innerRim.position.z = zOff;
    const lightRing = new THREE.Mesh(new THREE.TorusGeometry(ferrisRadius + 0.9, 0.25, 6, 48), warmGlow);
    lightRing.position.z = zOff;
    ferrisRotor.add(outerRim, innerRim, lightRing);
  }

  const gondolaColors = [redMat, blueMat, yellowMat, purpleMat, pinkMat, mintMat];
  const ferrisGondolas: THREE.Group[] = [];
  const ferrisNpcMeshes: THREE.Object3D[] = [];
  for (let i = 0; i < ferrisGondolaCount; i++) {
    const ang = (i / ferrisGondolaCount) * Math.PI * 2 - Math.PI / 2;
    const px = Math.cos(ang) * ferrisRadius;
    const py = Math.sin(ang) * ferrisRadius;
    for (const zOff of [-5.2, 5.2]) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, ferrisRadius, 6), steelWhite);
      spoke.position.set(px * 0.5, py * 0.5, zOff);
      spoke.rotation.z = ang - Math.PI / 2;
      ferrisRotor.add(spoke);
    }
    const gBar = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 10.6, 8), steelDark);
    gBar.rotation.x = Math.PI / 2;
    gBar.position.set(px, py, 0);
    ferrisRotor.add(gBar);

    const gCabin = new THREE.Group();
    gCabin.position.set(px, py, 0);
    const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 3.2, 6), steelDark);
    hanger.position.y = -1.6;
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.5, 0.65, 8), gondolaColors[i % gondolaColors.length]);
    roof.position.y = -2.1;
    const tub = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.2, 4.6), gondolaColors[i % gondolaColors.length]);
    tub.position.y = -4.6;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.35, 4.2), steelDark);
    floor.position.y = -5.5;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.22, 4.6), steelGold);
    rail.position.y = -3.45;
    gCabin.add(hanger, roof, tub, floor, rail);

    const npc = buildSeatedNpcMesh(
      NPC_SHIRTS[i % NPC_SHIRTS.length],
      NPC_SKINS[(i * 2) % NPC_SKINS.length],
      NPC_PANTS[(i * 3) % NPC_PANTS.length]
    );
    npc.position.set(1.15, -5.2, 0);
    npc.rotation.y = Math.PI * 0.5;
    npc.visible = true;
    gCabin.add(npc);
    ferrisNpcMeshes.push(npc);

    ferrisRotor.add(gCabin);
    ferrisGondolas.push(gCabin);
  }
  ferrisGroup.add(ferrisRotor);
  root.add(ferrisGroup);

  const ferrisBoardWorld = new THREE.Vector3(0, fDeckY, 18).applyAxisAngle(_up, ferrisYaw).add(new THREE.Vector3(cx + ferrisLocalX, 0, cz + ferrisLocalZ));
  const ferrisExitWorld = new THREE.Vector3(0, fDeckY, 21).applyAxisAngle(_up, ferrisYaw).add(new THREE.Vector3(cx + ferrisLocalX, 0, cz + ferrisLocalZ));

  // =========================================================================
  // 3. HELPER TO BUILD ALL 3 LONGER 6-CAR COASTERS
  // =========================================================================
  const buildCoaster = (cfg: {
    id: 'kiddie' | 'coaster' | 'mega';
    title: string;
    subtitle: string;
    points: THREE.Vector3[];
    spineMat: THREE.Material;
    tieMat: THREE.Material;
    carColors: THREE.Material[];
    signBg: string;
    signAccent: string;
    stationLocalX: number;
    stationLocalZ: number;
    stationYaw: number;
    peakY: number;
    speedMult: number;
    laps: number;
    stationT: number;
    trackSamples?: number;
  }): CoasterInstance => {
    const samples = cfg.trackSamples ?? 320;
    const curve = new THREE.CatmullRomCurve3(cfg.points, true, 'catmullrom', 0.42);
    const bankStrength = cfg.speedMult >= 6 ? 0.85 : cfg.speedMult >= 3 ? 0.72 : 0.45;
    const maxBankRad = cfg.speedMult >= 6 ? 0.86 : cfg.speedMult >= 3 ? 0.68 : 0.36;
    const frames = computeTrackFrames(curve, samples, bankStrength, maxBankRad);
    const length = curve.getLength();

    const spineMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, samples, 0.72, 8, true), cfg.spineMat);
    spineMesh.castShadow = true;
    spineMesh.frustumCulled = false;
    root.add(spineMesh);

    const railOffset = 1.65;
    const railPtsL: THREE.Vector3[] = [];
    const railPtsR: THREE.Vector3[] = [];
    const tieCount = Math.floor(samples / 2);
    const tieInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.8, 0.28, 0.46), cfg.tieMat, tieCount);
    const supportPts: Array<{ x: number; z: number; h: number }> = [];

    let tieIdx = 0;
    for (let i = 0; i < samples; i++) {
      const f = frames[i];
      railPtsL.push(f.pos.clone().addScaledVector(f.left, railOffset).addScaledVector(f.up, 0.95));
      railPtsR.push(f.pos.clone().addScaledVector(f.left, -railOffset).addScaledVector(f.up, 0.95));

      if (i % 2 === 0 && tieIdx < tieCount) {
        _dummy.position.copy(f.pos).addScaledVector(f.up, 0.45);
        _dummy.quaternion.copy(f.quat);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        tieInst.setMatrixAt(tieIdx++, _dummy.matrix);
      }
      if (i % 10 === 0 && f.pos.y > 3.2 && f.up.y > 0.35) {
        supportPts.push({ x: f.pos.x, z: f.pos.z, h: f.pos.y - 0.3 });
      }
    }
    tieInst.computeBoundingSphere();
    root.add(
      tieInst,
      new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsL, true), samples, 0.24, 6, true), railMat),
      new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPtsR, true), samples, 0.24, 6, true), railMat)
    );

    if (supportPts.length > 0) {
      const colInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.65, 0.95, 1, 8), steelWhite, supportPts.length);
      const footInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.6, 1.2, 3.6), concreteMat, supportPts.length);
      supportPts.forEach(({ x, z, h }, i) => {
        _dummy.position.set(x, h / 2, z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, h, 1);
        _dummy.updateMatrix();
        colInst.setMatrixAt(i, _dummy.matrix);
        _dummy.position.set(x, 0.6, z);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        footInst.setMatrixAt(i, _dummy.matrix);
      });
      colInst.computeBoundingSphere();
      footInst.computeBoundingSphere();
      root.add(colInst, footInst);
    }

    // Widened Covered Boarding Station (54u long to fit the full 6-car train!)
    const stY = 4.4;
    const stGrp = new THREE.Group();
    stGrp.position.set(cfg.stationLocalX, 0, cfg.stationLocalZ);
    stGrp.rotation.y = cfg.stationYaw;

    const stPlatform = new THREE.Mesh(new THREE.BoxGeometry(54, stY, 16), concreteMat);
    stPlatform.position.set(0, stY / 2, 6);
    stPlatform.receiveShadow = true;
    const stTrim = new THREE.Mesh(new THREE.BoxGeometry(55, 0.35, 17), cfg.spineMat);
    stTrim.position.set(0, stY - 0.1, 6);

    const rampLen = 15;
    const rampHyp = Math.hypot(rampLen, stY);
    const stRamp = new THREE.Mesh(new THREE.BoxGeometry(12, 0.45, rampHyp), steelGold);
    stRamp.position.set(0, stY / 2, 14 + rampLen / 2);
    stRamp.rotation.x = Math.atan2(stY, rampLen);

    const stRoof = new THREE.Mesh(new THREE.BoxGeometry(56, 1.3, 20), cfg.spineMat);
    stRoof.position.set(0, 15.6, 3);
    const stSign = new THREE.Mesh(
      new THREE.BoxGeometry(26, 5.4, 0.9),
      new THREE.MeshBasicMaterial({ map: makeSignTexture(cfg.title, cfg.subtitle, cfg.signBg, cfg.signAccent, 384, 128) })
    );
    stSign.position.set(0, 19.2, 12.6);
    for (const sx of [-24, 24]) {
      for (const sz of [-4.5, 11.5]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 11.2, 8), steelWhite);
        p.position.set(sx, stY + 5.6, sz);
        stGrp.add(p);
      }
    }
    stGrp.add(stPlatform, stTrim, stRamp, stRoof, stSign);
    root.add(stGrp);

    const dOff = _v1.set(0, 0, 6).applyAxisAngle(_up, cfg.stationYaw);
    addFlatDeckSurface(cfg.stationLocalX + dOff.x, cfg.stationLocalZ + dOff.z, cfg.stationYaw, 27, 8, stY);
    const rOff = _v1.set(0, 0, 14 + rampLen / 2).applyAxisAngle(_up, cfg.stationYaw);
    addRampSurface(cfg.stationLocalX + rOff.x, cfg.stationLocalZ + rOff.z, cfg.stationYaw, 6, rampLen / 2, 0, stY, true);

    const boardWorld = new THREE.Vector3(0, stY, 9).applyAxisAngle(_up, cfg.stationYaw).add(new THREE.Vector3(cx + cfg.stationLocalX, 0, cz + cfg.stationLocalZ));
    const exitWorld = new THREE.Vector3(0, stY, 11).applyAxisAngle(_up, cfg.stationYaw).add(new THREE.Vector3(cx + cfg.stationLocalX, 0, cz + cfg.stationLocalZ));

    // Build longer 6-car articulated train (12 passenger seats total!)
    const cars: THREE.Group[] = [];
    const npcMeshes: THREE.Object3D[] = [];
    for (let i = 0; i < COASTER_CAR_COUNT; i++) {
      const car = new THREE.Group();
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.0, 5.4), steelDark);
      chassis.position.set(0, 1.45, 0);
      const body = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.35, 5.0), cfg.carColors[i % cfg.carColors.length]);
      body.position.set(0, 2.25, 0);
      const seatBack = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.0, 0.55), steelDark);
      seatBack.position.set(0, 3.15, -1.9);
      const lapBar = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.25, 0.25), steelGold);
      lapBar.position.set(0, 2.95, 0.65);
      car.add(chassis, body, seatBack, lapBar);
      if (i === 0) {
        const nose = new THREE.Mesh(new THREE.ConeGeometry(1.9, 2.9, 8), cfg.carColors[0]);
        nose.rotation.x = Math.PI / 2;
        nose.scale.set(1, 1, 0.68);
        nose.position.set(0, 2.05, 3.7);
        const headlamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), warmGlow);
        headlamp.position.set(0, 2.2, 4.75);
        car.add(nose, headlamp);
      }
      for (const wx of [-1.65, 1.65]) {
        for (const wz of [-1.6, 1.6]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.35, 8), steelGold);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(wx, 1.0, wz);
          car.add(wheel);
        }
      }
      for (let s = 0; s < 2; s++) {
        const npc = buildSeatedNpcMesh(
          NPC_SHIRTS[(i * 2 + s + (cfg.id === 'mega' ? 3 : cfg.id === 'kiddie' ? 5 : 0)) % NPC_SHIRTS.length],
          NPC_SKINS[(i * 3 + s) % NPC_SKINS.length],
          NPC_PANTS[(i + s) % NPC_PANTS.length]
        );
        npc.position.set(s === 0 ? -0.85 : 0.85, 2.0, -0.35);
        npc.scale.setScalar(0.86);
        npc.visible = true;
        car.add(npc);
        npcMeshes.push(npc);
      }
      root.add(car);
      cars.push(car);
    }

    const physics = buildCoasterTimeLUT(frames, length, cfg.stationT, 6.8, COASTER_CAR_COUNT, cfg.speedMult, cfg.laps);

    const inst: CoasterInstance = {
      id: cfg.id,
      frames,
      length,
      stationT: cfg.stationT,
      t: cfg.stationT,
      physics,
      speedRatio: 0,
      verticalG: 1,
      onLift: false,
      peakY: cfg.peakY,
      speedMult: cfg.speedMult,
      laps: cfg.laps,
      cars,
      carSpacing: 6.8,
      npcMeshes,
      boardWorld,
      exitWorld,
      exitYaw: cfg.stationYaw,
      updateTrain: () => {
        const spacingT = inst.carSpacing / inst.length;
        for (let i = 0; i < inst.cars.length; i++) {
          sampleFrame(inst.frames, inst.t - i * spacingT, _v1, _quatB);
          inst.cars[i].position.copy(_v1);
          inst.cars[i].quaternion.copy(_quatB);
        }
      },
    };
    inst.updateTrain();
    return inst;
  };

  // --- COASTER A: LONGER KIDDIE COASTER (1x SPEED, 6-CAR TRAIN, 1 LONG LAP = 32s) ---
  const kiddiePts = [
    new THREE.Vector3(18, 5.2, 180),
    new THREE.Vector3(78, 5.2, 180),
    new THREE.Vector3(132, 14, 195),
    new THREE.Vector3(158, 22, 232),
    new THREE.Vector3(172, 10, 285),
    new THREE.Vector3(140, 24, 345),
    new THREE.Vector3(82, 9, 382),
    new THREE.Vector3(18, 20, 405),
    new THREE.Vector3(-42, 8.5, 378),
    new THREE.Vector3(-55, 19, 322),
    new THREE.Vector3(-22, 9, 278),
    new THREE.Vector3(32, 17, 255),
    new THREE.Vector3(62, 10, 222),
    new THREE.Vector3(-28, 13, 212),
    new THREE.Vector3(-20, 5.6, 182),
  ];
  const kiddieCoaster = buildCoaster({
    id: 'kiddie',
    title: 'KIDDIE COASTER',
    subtitle: '1x SPEED · 6 CARS · PRESS E',
    points: kiddiePts,
    spineMat: limeMat,
    tieMat: yellowMat,
    carColors: [limeMat, yellowMat, orangeMat, mintMat],
    signBg: '#14532d',
    signAccent: '#bef264',
    stationLocalX: 48,
    stationLocalZ: 170,
    stationYaw: Math.PI,
    peakY: 25,
    speedMult: 1,
    laps: 1,
    stationT: 0.04,
    trackSamples: 260,
  });

  // --- COASTER B: LONGER APEX COASTER (3x SPEED, 6-CAR TRAIN, 2 LONG LAPS = 28s) ---
  const apexPts = [
    new THREE.Vector3(135, 5.2, -40),
    new THREE.Vector3(215, 5.2, -40),
    new THREE.Vector3(292, 14, -36),
    new THREE.Vector3(358, 52, -10),
    new THREE.Vector3(410, 76, -64),
    new THREE.Vector3(400, 14, -158),
    new THREE.Vector3(350, 56, -245),
    new THREE.Vector3(270, 12, -312),
    new THREE.Vector3(178, 48, -345),
    new THREE.Vector3(86, 12, -315),
    new THREE.Vector3(46, 36, -242),
    new THREE.Vector3(78, 10, -160),
    new THREE.Vector3(155, 44, -135),
    new THREE.Vector3(240, 14, -135),
    new THREE.Vector3(258, 28, -96),
    new THREE.Vector3(170, 26, -98),
    new THREE.Vector3(95, 16, -92),
    new THREE.Vector3(76, 8, -56),
    new THREE.Vector3(105, 5.4, -40),
  ];
  const apexCoaster = buildCoaster({
    id: 'coaster',
    title: 'APEX COASTER',
    subtitle: '3x SPEED · 2 LAPS · 6 CARS',
    points: apexPts,
    spineMat: redMat,
    tieMat: steelWhite,
    carColors: [redMat, yellowMat, blueMat, pinkMat],
    signBg: '#0c4a6e',
    signAccent: '#facc15',
    stationLocalX: 175,
    stationLocalZ: -39,
    stationYaw: 0,
    peakY: 78,
    speedMult: 3,
    laps: 2,
    stationT: 0.035,
    trackSamples: 340,
  });

  // --- COASTER C: LONGER MEGA LOOP COASTER (6x SPEED, 6-CAR TRAIN, 2 LAPS = 20s + 360° LOOP!) ---
  const megaPts: THREE.Vector3[] = [
    new THREE.Vector3(-200, 5.2, -135),
    new THREE.Vector3(-120, 5.2, -135),
    new THREE.Vector3(-52, 8, -142),
    new THREE.Vector3(-18, 48, -205),
    new THREE.Vector3(-32, 118, -288),
    new THREE.Vector3(-62, 32, -342),
    new THREE.Vector3(-112, 10, -346),
  ];
  const loopCx = -158;
  const loopCy = 40;
  const loopR = 30;
  const loopSteps = 16;
  for (let i = 0; i <= loopSteps; i++) {
    const u = i / loopSteps;
    const ang = -Math.PI / 2 + u * Math.PI * 2;
    const lx = loopCx - Math.cos(ang) * loopR;
    const ly = loopCy + Math.sin(ang) * loopR;
    const lz = -346 - u * 22;
    megaPts.push(new THREE.Vector3(lx, ly, lz));
  }
  megaPts.push(
    new THREE.Vector3(-238, 14, -360),
    new THREE.Vector3(-312, 68, -298),
    new THREE.Vector3(-368, 16, -215),
    new THREE.Vector3(-388, 52, -118),
    new THREE.Vector3(-362, 18, -32),
    new THREE.Vector3(-306, 42, -62),
    new THREE.Vector3(-292, 14, -148),
    new THREE.Vector3(-322, 36, -218),
    new THREE.Vector3(-282, 16, -242),
    new THREE.Vector3(-252, 24, -172),
    new THREE.Vector3(-236, 6.0, -135)
  );
  const megaCoaster = buildCoaster({
    id: 'mega',
    title: 'MEGA LOOP COASTER',
    subtitle: '6x SPEED · 2 LOOPS · 6 CARS',
    points: megaPts,
    spineMat: purpleMat,
    tieMat: steelDark,
    carColors: [blueMat, purpleMat, pinkMat, steelGold],
    signBg: '#3b0764',
    signAccent: '#22d3ee',
    stationLocalX: -160,
    stationLocalZ: -134,
    stationYaw: 0,
    peakY: 120,
    speedMult: 6,
    laps: 2,
    stationT: 0.03,
    trackSamples: 420,
  });

  const coasters: Record<'kiddie' | 'coaster' | 'mega', CoasterInstance> = {
    kiddie: kiddieCoaster,
    coaster: apexCoaster,
    mega: megaCoaster,
  };

  // =========================================================================
  // 4. RIDE 5: TALLER & FASTER SKY DROP TOWER
  // =========================================================================
  const towerLocalX = -145;
  const towerLocalZ = 225;
  const towerHeight = 238;
  const towerTopY = 220;
  const towerBaseY = 4.6;
  const towerGrp = new THREE.Group();
  towerGrp.position.set(towerLocalX, 0, towerLocalZ);

  const tBaseY = 2.4;
  const tBase = new THREE.Mesh(new THREE.CylinderGeometry(24, 26, tBaseY, 32), concreteMat);
  tBase.position.y = tBaseY / 2;
  tBase.receiveShadow = true;
  const tRim = new THREE.Mesh(new THREE.TorusGeometry(23.5, 0.75, 8, 32), blueMat);
  tRim.rotation.x = Math.PI / 2;
  tRim.position.y = tBaseY;
  const tRampLen = 10;
  const tRamp = new THREE.Mesh(new THREE.BoxGeometry(14, 0.45, Math.hypot(tRampLen, tBaseY)), steelGold);
  tRamp.position.set(0, tBaseY / 2, -23 - tRampLen / 2);
  tRamp.rotation.x = -Math.atan2(tBaseY, tRampLen);

  const tSignTex = makeSignTexture('SKY DROP TOWER', '220M · PRESS E AT BOTTOM', '#1e1b4b', '#22d3ee', 384, 128);
  const tSign = new THREE.Mesh(
    new THREE.BoxGeometry(24, 5.4, 0.9),
    [steelGold, steelGold, steelGold, steelGold, new THREE.MeshBasicMaterial({ map: tSignTex }), new THREE.MeshBasicMaterial({ map: tSignTex })]
  );
  tSign.position.set(0, 12.2, -23);
  const tPostL = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.45, 12, 8), steelWhite);
  tPostL.position.set(-10.5, 6, -23);
  const tPostR = tPostL.clone();
  tPostR.position.x = 10.5;
  towerGrp.add(tBase, tRim, tRamp, tSign, tPostL, tPostR);

  addCircleSurface(towerLocalX, towerLocalZ, 24.5, tBaseY);
  addRampSurface(towerLocalX, towerLocalZ - 23 - tRampLen / 2, 0, 7, tRampLen / 2, 0, tBaseY, false);

  const tCore = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.4, towerHeight, 8), steelWhite);
  tCore.position.y = towerHeight / 2;
  tCore.castShadow = true;
  towerGrp.add(tCore);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.95, towerHeight, 0.95), steelDark);
    rail.position.set(Math.cos(a) * 5.3, towerHeight / 2, Math.sin(a) * 5.3);
    towerGrp.add(rail);
  }
  for (let y = 16; y <= towerHeight - 8; y += 18) {
    const collar = new THREE.Mesh(new THREE.TorusGeometry(5.8, 0.45, 6, 16), (y / 18) % 2 === 0 ? redMat : steelGold);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = y;
    towerGrp.add(collar);
  }
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 5.4, 7, 12), redMat);
  crown.position.y = towerHeight + 3.5;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.9, 26, 8), steelGold);
  spire.position.y = towerHeight + 20;
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 10), pinkGlow);
  beacon.position.y = towerHeight + 33.5;
  towerGrp.add(crown, spire, beacon);

  const towerGondola = new THREE.Group();
  towerGondola.position.y = towerBaseY;
  const gRingFloor = new THREE.Mesh(new THREE.TorusGeometry(11.5, 2.2, 10, 28), steelGold);
  gRingFloor.rotation.x = Math.PI / 2;
  gRingFloor.scale.set(1, 1, 0.42);
  const gUnderGlow = new THREE.Mesh(new THREE.TorusGeometry(12.2, 0.38, 6, 32), cyanGlow);
  gUnderGlow.rotation.x = Math.PI / 2;
  gUnderGlow.position.y = -0.8;
  const gCanopy = new THREE.Mesh(new THREE.TorusGeometry(11.5, 2.1, 8, 28), blueMat);
  gCanopy.rotation.x = Math.PI / 2;
  gCanopy.position.y = 4.8;
  gCanopy.scale.set(1, 1, 0.32);
  const gGlass = new THREE.Mesh(new THREE.CylinderGeometry(13.6, 13.6, 3.8, 24, 1, true), glassMat);
  gGlass.position.y = 2.4;
  towerGondola.add(gRingFloor, gUnderGlow, gCanopy, gGlass);

  const towerNpcMeshes: THREE.Object3D[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const seatGrp = new THREE.Group();
    seatGrp.position.set(Math.cos(a) * 11.4, 0.55, Math.sin(a) * 11.4);
    seatGrp.rotation.y = -a + Math.PI / 2;
    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.65, 2.2), redMat);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.6, 0.55), redMat);
    seatBack.position.set(0, 1.35, -0.9);
    const restraint = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.25, 0.25), steelGold);
    restraint.position.set(0, 1.9, 0.85);
    seatGrp.add(seatBase, seatBack, restraint);
    if (i % 2 === 0) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 4.6, 6), steelWhite);
      strut.position.set(0, 2.2, -1.5);
      seatGrp.add(strut);
    }
    const npc = buildSeatedNpcMesh(
      NPC_SHIRTS[(i * 3) % NPC_SHIRTS.length],
      NPC_SKINS[(i * 2) % NPC_SKINS.length],
      NPC_PANTS[i % NPC_PANTS.length]
    );
    npc.position.set(0, 0.35, -0.1);
    npc.visible = true;
    seatGrp.add(npc);
    towerNpcMeshes.push(npc);
    towerGondola.add(seatGrp);
  }
  towerGrp.add(towerGondola);
  root.add(towerGrp);
  pushCylObs(towerLocalX, towerLocalZ, 6.2, towerHeight);

  const towerBoardWorld = new THREE.Vector3(cx + towerLocalX, tBaseY, cz + towerLocalZ - 18);
  const towerExitWorld = new THREE.Vector3(cx + towerLocalX, tBaseY, cz + towerLocalZ - 21);

  // =========================================================================
  // 5. WANDERING FUNLAND NPCS
  // =========================================================================
  const walkingNpcs: WalkingNpc[] = [];
  const walkPaths: Array<Array<[number, number]>> = [
    Array.from({ length: 12 }, (_, k) => {
      const a = (k / 12) * Math.PI * 2;
      return [Math.cos(a) * 52, Math.sin(a) * 52] as [number, number];
    }),
    Array.from({ length: 12 }, (_, k) => {
      const a = (k / 12) * Math.PI * 2;
      return [Math.cos(a) * 78, Math.sin(a) * 78] as [number, number];
    }),
    [[AMUSEMENT_UX * 350, AMUSEMENT_UZ * 350], [AMUSEMENT_UX * 100, AMUSEMENT_UZ * 100]],
    [[-65, 8], [-162, 22]],
    [[-45, 70], [-140, 178]],
    [[25, 65], [52, 132]],
    [[75, -18], [132, -32]],
    [[-55, -55], [-152, -98]],
  ];
  for (let i = 0; i < 14; i++) {
    const path = walkPaths[i % walkPaths.length];
    const startIdx = (i * 3) % path.length;
    const npcBuilt = buildWalkingNpc(
      NPC_SHIRTS[i % NPC_SHIRTS.length],
      NPC_SKINS[(i * 2) % NPC_SKINS.length],
      NPC_PANTS[(i * 3) % NPC_PANTS.length]
    );
    const sx = path[startIdx][0] + ((i % 3) - 1) * 3.5;
    const sz = path[startIdx][1] + (((i + 1) % 3) - 1) * 3.5;
    npcBuilt.root.position.set(sx, 0, sz);
    root.add(npcBuilt.root);
    walkingNpcs.push({
      ...npcBuilt,
      waypoints: path,
      wpIdx: (startIdx + 1) % path.length,
      speed: 3.4 + (i % 4) * 0.75,
      phase: (i * 1.4) % (Math.PI * 2),
    });
  }

  // =========================================================================
  // 6. DETERMINISTIC RUNTIME STATE (SOLO + MULTIPLAYER SERVER-SYNCED!)
  // =========================================================================
  const rides: Record<AmusementRideId, RideRuntime> = {
    ferris: { id: 'ferris', state: 'idle', idleTimer: 0, isNpcRun: false, playerOn: false, progress: 0, duration: RIDE_DURATIONS_MS.ferris / 1000, riders: [], npcMeshes: ferrisNpcMeshes },
    kiddie: { id: 'kiddie', state: 'idle', idleTimer: 0, isNpcRun: false, playerOn: false, progress: 0, duration: RIDE_DURATIONS_MS.kiddie / 1000, riders: [], npcMeshes: kiddieCoaster.npcMeshes },
    coaster: { id: 'coaster', state: 'idle', idleTimer: 0, isNpcRun: false, playerOn: false, progress: 0, duration: RIDE_DURATIONS_MS.coaster / 1000, riders: [], npcMeshes: apexCoaster.npcMeshes },
    mega: { id: 'mega', state: 'idle', idleTimer: 0, isNpcRun: false, playerOn: false, progress: 0, duration: RIDE_DURATIONS_MS.mega / 1000, riders: [], npcMeshes: megaCoaster.npcMeshes },
    skytower: { id: 'skytower', state: 'idle', idleTimer: 0, isNpcRun: false, playerOn: false, progress: 0, duration: RIDE_DURATIONS_MS.skytower / 1000, riders: [], npcMeshes: towerNpcMeshes },
  };

  let serverSyncActive = false;
  let syncedLocalPlayerId: string | null = null;
  let serverStartedAtMs: Record<AmusementRideId, number> = {
    ferris: 0,
    kiddie: 0,
    coaster: 0,
    mega: 0,
    skytower: 0,
  };
  let lastServerNowMs = Date.now();
  let lastServerNowPerf = performance.now();

  const applyRideVisualAtElapsed = (id: AmusementRideId, elapsedSec: number) => {
    const r = rides[id];
    const clamped = r.state === 'running' ? THREE.MathUtils.clamp(elapsedSec, 0, r.duration) : 0;
    if (id === 'ferris') {
      const ang = r.state === 'running' ? getFerrisAngleAtElapsed(clamped, r.duration) : 0;
      ferrisRotor.rotation.z = ang;
      for (let i = 0; i < ferrisGondolas.length; i++) {
        ferrisGondolas[i].rotation.z = -ang;
      }
      return;
    }
    if (id === 'skytower') {
      if (r.state === 'running') {
        const pose = getSkyTowerPoseAtElapsed(clamped, towerBaseY, towerTopY);
        towerGondola.position.y = pose.y;
        towerGondola.rotation.y = pose.rotY;
      } else {
        towerGondola.position.y = towerBaseY;
      }
      return;
    }
    const c = coasters[id];
    if (r.state === 'running') {
      const uNorm = clamped / r.duration;
      c.t = sampleFloatLUT(c.physics.tLUT, uNorm);
      c.speedRatio = THREE.MathUtils.clamp(
        sampleFloatLUT(c.physics.speedLUT, uNorm) / Math.max(c.physics.maxSimSpeed, 1),
        0,
        1
      );
      c.verticalG = sampleFloatLUT(c.physics.gLUT, uNorm);
      const liftIdx = Math.min(
        c.physics.liftMaskLUT.length - 1,
        Math.floor(THREE.MathUtils.clamp(uNorm, 0, 1) * (c.physics.liftMaskLUT.length - 1))
      );
      c.onLift = c.physics.liftMaskLUT[liftIdx] === 1;
    } else {
      c.t = c.stationT;
      c.speedRatio = 0;
      c.verticalG = 1;
      c.onLift = false;
    }
    c.updateTrain();
  };

  const syncRideNpcVisibility = (ride: RideRuntime, showNpcs: boolean) => {
    for (let i = 0; i < ride.npcMeshes.length; i++) {
      const occupiedByRealPlayer = serverSyncActive
        ? i < ride.riders.length
        : ride.playerOn && i === 0;
      ride.npcMeshes[i].visible = showNpcs && !occupiedByRealPlayer;
    }
  };

  const applyServerRides = (
    serverRides: RideSyncMap | null,
    serverNowMs: number,
    localPlayerId: string | null
  ) => {
    syncedLocalPlayerId = localPlayerId;
    if (!serverRides) {
      serverSyncActive = false;
      for (const id of RIDE_IDS) {
        rides[id].riders = [];
      }
      return;
    }
    serverSyncActive = true;
    lastServerNowMs = serverNowMs;
    lastServerNowPerf = performance.now();
    for (const id of RIDE_IDS) {
      const item = serverRides[id];
      if (!item) continue;
      const r = rides[id];
      r.state = item.state;
      r.isNpcRun = Boolean(item.isNpcRun);
      r.riders = Array.isArray(item.riders) ? item.riders.slice(0, RIDE_MAX_SEATS[id]) : [];
      r.playerOn = Boolean(localPlayerId && r.riders.includes(localPlayerId));
      serverStartedAtMs[id] = Number(item.startedAt || 0);
      r.progress = r.state === 'running' ? Math.max(0, (serverNowMs - serverStartedAtMs[id]) / 1000) : 0;
      applyRideVisualAtElapsed(id, r.progress);
      syncRideNpcVisibility(r, true);
    }
  };

  const getLocalSeatIndex = (id: AmusementRideId): number => {
    if (!serverSyncActive || !syncedLocalPlayerId) return 0;
    const idx = rides[id].riders.indexOf(syncedLocalPlayerId);
    return idx >= 0 ? idx : 0;
  };

  const getRemoteSeatIndex = (id: AmusementRideId, playerId: string): number => {
    const idx = rides[id].riders.indexOf(playerId);
    return idx >= 0 ? idx : 0;
  };

  const isRideAtBottom = (id: AmusementRideId): boolean => {
    const r = rides[id];
    const elapsedSec = serverSyncActive
      ? r.state === 'running'
        ? Math.max(0, (lastServerNowMs + (performance.now() - lastServerNowPerf) - serverStartedAtMs[id]) / 1000)
        : 0
      : r.progress;
    return isRideAtBottomByElapsed(id, r.state, elapsedSec);
  };

  const boardRide = (id: AmusementRideId): boolean => {
    if (!isRideAtBottom(id)) return false;
    const r = rides[id];
    if (serverSyncActive) {
      // Server owns authoritative ride start & seat list; caller emits ride_board WS event
      return true;
    }
    r.playerOn = true;
    r.idleTimer = 0;
    if (r.state === 'idle') {
      r.state = 'running';
      r.isNpcRun = false;
      r.progress = 0;
      applyRideVisualAtElapsed(id, 0);
    }
    syncRideNpcVisibility(r, true);
    return true;
  };

  const leaveRide = (id: AmusementRideId) => {
    if (serverSyncActive) return;
    const r = rides[id];
    r.playerOn = false;
    r.idleTimer = 0;
    syncRideNpcVisibility(r, true);
  };

  const getNearbyRide = (pos: THREE.Vector3): NearbyRideInfo | null => {
    const checks: Array<{ id: AmusementRideId; pt: THREE.Vector3; rad: number }> = [
      { id: 'ferris', pt: ferrisBoardWorld, rad: 22 },
      { id: 'kiddie', pt: kiddieCoaster.boardWorld, rad: 28 },
      { id: 'coaster', pt: apexCoaster.boardWorld, rad: 28 },
      { id: 'mega', pt: megaCoaster.boardWorld, rad: 28 },
      { id: 'skytower', pt: towerBoardWorld, rad: 25 },
    ];
    let best: NearbyRideInfo | null = null;
    for (const ch of checks) {
      const d = Math.hypot(pos.x - ch.pt.x, pos.z - ch.pt.z);
      if (d < ch.rad && Math.abs(pos.y - ch.pt.y) < 10) {
        if (!best || d < best.dist) {
          const r = rides[ch.id];
          const maxSeats = RIDE_MAX_SEATS[ch.id];
          const riderCount = serverSyncActive ? r.riders.length : r.playerOn ? 1 : 0;
          best = {
            id: ch.id,
            name: RIDE_NAMES[ch.id],
            dist: d,
            npcRunning: r.state === 'running' && r.isNpcRun,
            canBoard: isRideAtBottom(ch.id) && riderCount < maxSeats,
            isRunning: r.state === 'running',
            riderCount,
            maxSeats,
          };
        }
      }
    }
    return best;
  };

  const update = (dt: number, elapsed: number, playerRideId: AmusementRideId | null, npcsEnabled = true) => {
    let finishedRideId: AmusementRideId | null = null;
    let npcStartedRideName: string | null = null;

    fountainStar.rotation.y = elapsed * 0.9;
    fountainStar.position.y = 12.2 + Math.sin(elapsed * 2.0) * 0.6;
    beacon.visible = Math.floor(elapsed * 2.0) % 2 === 0;

    // 1. Update wandering Funland NPCs
    for (let i = 0; i < walkingNpcs.length; i++) {
      const wn = walkingNpcs[i];
      wn.root.visible = npcsEnabled;
      if (!npcsEnabled) continue;
      const [tx, tz] = wn.waypoints[wn.wpIdx];
      const dx = tx - wn.root.position.x;
      const dz = tz - wn.root.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 3.0) {
        wn.wpIdx = (wn.wpIdx + 1) % wn.waypoints.length;
      } else {
        const vx = (dx / d) * wn.speed;
        const vz = (dz / d) * wn.speed;
        wn.root.position.x += vx * dt;
        wn.root.position.z += vz * dt;
        const targetYaw = Math.atan2(dx, dz);
        let diff = targetYaw - wn.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        wn.root.rotation.y += diff * Math.min(1, dt * 6);
        wn.phase += dt * wn.speed * 1.45;
        const swing = Math.sin(wn.phase) * 0.52;
        wn.leftArm.rotation.x = -swing;
        wn.rightArm.rotation.x = swing;
        wn.leftLeg.rotation.x = swing;
        wn.rightLeg.rotation.x = -swing;
      }
    }

    // 2. Multiplayer deterministic playback from synchronized server clock!
    if (serverSyncActive) {
      const estServerNowMs = lastServerNowMs + (performance.now() - lastServerNowPerf);
      for (let i = 0; i < RIDE_IDS.length; i++) {
        const id = RIDE_IDS[i];
        const r = rides[id];
        syncRideNpcVisibility(r, npcsEnabled);
        if (r.state === 'running') {
          const elapsedSec = Math.max(0, (estServerNowMs - serverStartedAtMs[id]) / 1000);
          r.progress = elapsedSec;
          applyRideVisualAtElapsed(id, elapsedSec);
        } else {
          r.progress = 0;
          applyRideVisualAtElapsed(id, 0);
        }
      }
      return { finishedRideId: null, npcStartedRideName: null };
    }

    // 3. Solo / offline mode playback (exact same deterministic curves!)
    for (let i = 0; i < RIDE_IDS.length; i++) {
      const id = RIDE_IDS[i];
      const r = rides[id];
      const hasPlayer = playerRideId === id;
      r.playerOn = hasPlayer;
      syncRideNpcVisibility(r, npcsEnabled);
      if (r.state === 'idle' && !hasPlayer) {
        r.idleTimer += dt;
        if (r.idleTimer >= RIDE_IDLE_NPC_SEC) {
          r.state = 'running';
          r.isNpcRun = true;
          r.idleTimer = 0;
          r.progress = 0;
          npcStartedRideName = RIDE_NAMES[id];
        }
      }
      if (r.state === 'running') {
        r.progress += dt;
        applyRideVisualAtElapsed(id, r.progress);
        if (r.progress >= r.duration) {
          r.state = 'idle';
          r.progress = 0;
          r.idleTimer = 0;
          applyRideVisualAtElapsed(id, 0);
          if (r.playerOn) {
            r.playerOn = false;
            finishedRideId = id;
          }
          r.isNpcRun = false;
        }
      }
    }

    return { finishedRideId, npcStartedRideName };
  };

  const getSeatPoseForIndex = (
    id: AmusementRideId,
    seatIdx: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
    outEyeOffset?: THREE.Vector3
  ) => {
    root.updateMatrixWorld(true);
    const s = Math.max(0, seatIdx);
    if (id === 'ferris') {
      const g = ferrisGondolas[s % ferrisGondolas.length];
      _v1.set(1.15, -5.2, 0);
      g.localToWorld(_v1);
      outPos.copy(_v1);
      g.getWorldQuaternion(outQuat);
      _quat.setFromAxisAngle(_up, Math.PI * 0.5);
      outQuat.multiply(_quat);
      if (outEyeOffset) outEyeOffset.set(0, 3.1, 0);
    } else if (id === 'kiddie' || id === 'coaster' || id === 'mega') {
      const c = coasters[id];
      const carIdx = Math.floor(s / 2) % c.cars.length;
      const side = s % 2 === 0 ? -0.85 : 0.85;
      const car = c.cars[carIdx];
      _v1.set(side, 1.95, -0.35);
      car.localToWorld(_v1);
      outPos.copy(_v1);
      car.getWorldQuaternion(outQuat);
      if (outEyeOffset) outEyeOffset.set(0, 2.8, 0.25);
    } else {
      const slot = s % 8;
      const a = (slot / 8) * Math.PI * 2;
      _v1.set(Math.cos(a) * 11.4, 0.9, Math.sin(a) * 11.4);
      towerGondola.localToWorld(_v1);
      outPos.copy(_v1);
      towerGondola.getWorldQuaternion(outQuat);
      _quat.setFromAxisAngle(_up, -a + Math.PI / 2);
      outQuat.multiply(_quat);
      if (outEyeOffset) outEyeOffset.set(0, 3.1, 0.2);
    }
  };

  const getPlayerSeatPose = (
    id: AmusementRideId,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
    outEyeOffset: THREE.Vector3,
    seatIdx?: number
  ) => {
    const resolvedIdx = seatIdx !== undefined ? seatIdx : getLocalSeatIndex(id);
    getSeatPoseForIndex(id, resolvedIdx, outPos, outQuat, outEyeOffset);
  };

  const getExitPose = (id: AmusementRideId, outPos: THREE.Vector3): number => {
    if (id === 'ferris') {
      outPos.copy(ferrisExitWorld);
      return ferrisYaw;
    }
    if (id === 'kiddie' || id === 'coaster' || id === 'mega') {
      outPos.copy(coasters[id].exitWorld);
      return coasters[id].exitYaw;
    }
    outPos.copy(towerExitWorld);
    return Math.PI;
  };

  return {
    group: root,
    update,
    applyServerRides,
    getLocalSeatIndex,
    getRemoteSeatIndex,
    getNearbyRide,
    getRideName: (id) => RIDE_NAMES[id],
    boardRide,
    leaveRide,
    getPlayerSeatPose,
    getSeatPoseForIndex,
    getExitPose,
    getRideDynamics: (id) => {
      if (id === 'kiddie' || id === 'coaster' || id === 'mega') {
        const c = coasters[id];
        return { speedRatio: c.speedRatio, verticalG: c.verticalG, onLift: c.onLift };
      }
      return { speedRatio: rides[id].state === 'running' ? 0.4 : 0, verticalG: 1, onLift: false };
    },
    isRideRunningWithNpcs: (id) => rides[id].state === 'running' && rides[id].isNpcRun,
    getSurfaceHeightAt,
  };
}
