import * as THREE from 'three';
import { AircraftDef, BikeDef, BoatDef, CarDef, CharacterDef, WeaponId } from './types';

export interface CharacterRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weaponMount: THREE.Group;
  shieldMesh: THREE.Mesh;
}

export interface CarRig {
  root: THREE.Group;
  body: THREE.Group;
  wheels: THREE.Group[];
  frontPivots: THREE.Group[];
  flames: THREE.Mesh[];
  brakeLights: THREE.Mesh[];
}

export interface AircraftRig {
  root: THREE.Group;
  body: THREE.Group;
  flames: THREE.Mesh[];
  muzzlePoints: THREE.Vector3[];
  bombPoint: THREE.Vector3;
  missilePoints: THREE.Vector3[];
  propeller?: THREE.Object3D;
  mainRotor?: THREE.Object3D;
  mainRotorRear?: THREE.Object3D;
  tailRotor?: THREE.Object3D;
}

export interface BikeRig {
  root: THREE.Group;
  body: THREE.Group;
  wheels: THREE.Group[];
  frontForkPivot: THREE.Group;
  flames: THREE.Mesh[];
  brakeLights: THREE.Mesh[];
}

export interface BoatRig {
  root: THREE.Group;
  body: THREE.Group;
  flames: THREE.Mesh[];
  wakePoint: THREE.Vector3;
}

function matStd(color: number, roughness = 0.55, metalness = 0.1, emissive = 0, emissiveIntensity = 0) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
  });
}

function matCarPaint(color: number, metalness = 0.72, roughness = 0.24) {
  return new THREE.MeshPhysicalMaterial({
    color,
    metalness,
    roughness,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
}

function matGlass(tint = 0x102030, opacity = 0.72) {
  return new THREE.MeshPhysicalMaterial({
    color: tint,
    metalness: 0.1,
    roughness: 0.08,
    transparent: true,
    opacity,
    clearcoat: 1.0,
  });
}

function addBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0
) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function buildCharacterModel(def: CharacterDef): CharacterRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const skinMat = matStd(def.skin, 0.65, 0.02);
  const priMat = matStd(def.primary, 0.42, 0.25);
  const secMat = matStd(def.secondary, 0.62, 0.18);
  const accMat = matStd(def.accent, 0.35, 0.55, def.glow ?? 0, def.glow ? 0.3 : 0);
  const hairMat = matStd(def.hair, 0.78, 0.05);
  const bootMat = matStd(0x18181b, 0.75, 0.2);

  const hScale = def.heightScale;
  const bScale = def.buildScale;

  // Legs pivoted at hip (y = 0.92)
  const makeLeg = (x: number) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.92, 0);
    addBox(leg, 0.3 * bScale, 0.72, 0.3 * bScale, secMat, 0, -0.36, 0);
    addBox(leg, 0.32 * bScale, 0.2, 0.4 * bScale, bootMat, 0, -0.82, 0.05);
    addBox(leg, 0.31 * bScale, 0.07, 0.31 * bScale, accMat, 0, -0.68, 0.01);
    return leg;
  };
  const leftLeg = makeLeg(-0.2 * bScale);
  const rightLeg = makeLeg(0.2 * bScale);
  body.add(leftLeg, rightLeg);

  // Pelvis & Torso
  addBox(body, 0.72 * bScale, 0.24, 0.4 * bScale, secMat, 0, 1.02, 0);
  addBox(body, 0.78 * bScale, 0.82, 0.44 * bScale, priMat, 0, 1.54, 0);
  // Chest trim / belt
  addBox(body, 0.81 * bScale, 0.11, 0.47 * bScale, accMat, 0, 1.13, 0);
  addBox(body, 0.46 * bScale, 0.34, 0.48 * bScale, accMat, 0, 1.62, 0.01);

  // Arms pivoted at shoulder
  const makeArm = (x: number) => {
    const arm = new THREE.Group();
    arm.position.set(x, 1.86, 0);
    addBox(arm, 0.25 * bScale, 0.62, 0.25 * bScale, priMat, 0, -0.28, 0);
    const hand = addBox(arm, 0.21 * bScale, 0.22, 0.21 * bScale, skinMat, 0, -0.66, 0);
    hand.castShadow = true;
    return arm;
  };
  const leftArm = makeArm(-0.54 * bScale);
  const rightArm = makeArm(0.54 * bScale);
  body.add(leftArm, rightArm);

  // Weapon mount on right hand
  const weaponMount = new THREE.Group();
  weaponMount.position.set(0, -0.64, 0.22);
  rightArm.add(weaponMount);

  // Head
  const head = new THREE.Group();
  head.position.set(0, 2.02, 0);
  addBox(head, 0.56, 0.56, 0.56, skinMat, 0, 0.28, 0);
  // Eyes
  const eyeMat = matStd(def.glow ?? 0x0f172a, 0.2, 0.4, def.glow ?? 0, def.glow ? 0.5 : 0);
  addBox(head, 0.09, 0.09, 0.05, eyeMat, -0.13, 0.3, 0.28);
  addBox(head, 0.09, 0.09, 0.05, eyeMat, 0.13, 0.3, 0.28);
  // Default hair cap (overridden visually for helmets/hats)
  if (!['helmet_pilot', 'visor', 'tank'].includes(def.accessory)) {
    addBox(head, 0.6, 0.18, 0.6, hairMat, 0, 0.55, -0.02);
    addBox(head, 0.58, 0.28, 0.14, hairMat, 0, 0.4, -0.24);
  }
  body.add(head);

  // Unique accessories for all 16 characters
  const glowMat = matStd(def.glow ?? def.accent, 0.2, 0.5, def.glow ?? def.accent, 0.85);
  switch (def.accessory) {
    case 'visor': {
      addBox(head, 0.62, 0.62, 0.62, priMat, 0, 0.31, -0.01);
      addBox(head, 0.54, 0.2, 0.09, matGlass(0x0ea5e9, 0.85), 0, 0.31, 0.31);
      addBox(head, 0.12, 0.18, 0.52, accMat, 0, 0.62, 0);
      break;
    }
    case 'helmet_pilot': {
      addBox(head, 0.63, 0.6, 0.63, priMat, 0, 0.3, 0);
      addBox(head, 0.52, 0.24, 0.12, matStd(0x111827, 0.15, 0.9), 0, 0.32, 0.31);
      addBox(head, 0.22, 0.16, 0.14, secMat, 0, 0.14, 0.32);
      addBox(body, 0.5, 0.52, 0.24, secMat, 0, 1.56, -0.32);
      break;
    }
    case 'shoulder_pads': {
      addBox(leftArm, 0.42 * bScale, 0.24, 0.44 * bScale, accMat, -0.04, 0.04, 0, 0, 0, 0.22);
      addBox(rightArm, 0.42 * bScale, 0.24, 0.44 * bScale, accMat, 0.04, 0.04, 0, 0, 0, -0.22);
      addBox(head, 0.6, 0.22, 0.62, secMat, 0, 0.5, 0);
      addBox(head, 0.48, 0.1, 0.08, glowMat, 0, 0.32, 0.3);
      break;
    }
    case 'tank': {
      addBox(head, 0.66, 0.66, 0.66, matStd(0xf8fafc, 0.28, 0.2), 0, 0.3, 0);
      addBox(head, 0.5, 0.38, 0.08, matStd(0xf59e0b, 0.12, 0.92), 0, 0.3, 0.33);
      const tL = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.72, 12), secMat);
      tL.position.set(-0.16, 1.58, -0.34);
      const tR = tL.clone();
      tR.position.x = 0.16;
      body.add(tL, tR);
      break;
    }
    case 'scarf': {
      addBox(head, 0.59, 0.18, 0.59, accMat, 0, 0.11, 0.01);
      addBox(body, 0.18, 0.68, 0.06, accMat, -0.08, 1.52, -0.28, 0.35, 0, 0.2);
      addBox(head, 0.6, 0.1, 0.6, accMat, 0, 0.44, 0);
      break;
    }
    case 'hat_police': {
      addBox(head, 0.66, 0.18, 0.68, priMat, 0, 0.58, 0.02);
      addBox(head, 0.58, 0.06, 0.32, secMat, 0, 0.49, 0.26);
      addBox(head, 0.14, 0.14, 0.06, accMat, 0, 0.6, 0.36);
      break;
    }
    case 'hat_cowboy': {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.58, 0.06, 18), secMat);
      brim.position.set(0, 0.54, 0);
      brim.castShadow = true;
      const crown = addBox(head, 0.46, 0.28, 0.52, secMat, 0, 0.68, 0);
      crown.castShadow = true;
      addBox(head, 0.48, 0.08, 0.54, accMat, 0, 0.58, 0);
      head.add(brim);
      break;
    }
    case 'crown': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.3, 0.14, 8), accMat);
      base.position.set(0, 0.6, 0);
      head.add(base);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 4), accMat);
        spike.position.set(Math.cos(a) * 0.25, 0.74, Math.sin(a) * 0.25);
        head.add(spike);
      }
      addBox(body, 0.72, 1.05, 0.08, matStd(0x991b1b, 0.85, 0.05), 0, 1.38, -0.28, 0.12);
      break;
    }
    case 'wings': {
      const wingMat = glowMat;
      addBox(body, 0.9, 0.24, 0.06, wingMat, -0.68, 1.72, -0.3, 0, -0.25, 0.38);
      addBox(body, 0.9, 0.24, 0.06, wingMat, 0.68, 1.72, -0.3, 0, 0.25, -0.38);
      addBox(body, 0.6, 0.16, 0.05, wingMat, -0.52, 1.48, -0.3, 0, -0.2, 0.15);
      addBox(body, 0.6, 0.16, 0.05, wingMat, 0.52, 1.48, -0.3, 0, 0.2, -0.15);
      addBox(head, 0.52, 0.1, 0.1, glowMat, 0, 0.32, 0.3);
      break;
    }
    case 'hat_wizard': {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.6, 0.06, 18), priMat);
      brim.position.set(0, 0.56, 0);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.75, 14), priMat);
      cone.position.set(0, 0.92, -0.04);
      cone.rotation.x = -0.15;
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.045, 8, 18), glowMat);
      band.position.set(0, 0.6, 0);
      band.rotation.x = Math.PI / 2;
      head.add(brim, cone, band);
      break;
    }
    case 'horns': {
      const hMat = matStd(0xf59e0b, 0.35, 0.45, 0xf97316, 0.35);
      const hL = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.44, 8), hMat);
      hL.position.set(-0.28, 0.68, 0.05);
      hL.rotation.set(0.2, 0, 0.45);
      const hR = hL.clone();
      hR.position.x = 0.28;
      hR.rotation.z = -0.45;
      head.add(hL, hR);
      addBox(leftArm, 0.38 * bScale, 0.28, 0.38 * bScale, secMat, -0.03, 0.02, 0);
      addBox(rightArm, 0.38 * bScale, 0.28, 0.38 * bScale, secMat, 0.03, 0.02, 0);
      break;
    }
    case 'cape': {
      const cape = addBox(body, 0.82 * bScale, 1.25, 0.07, matStd(0xdc2626, 0.82, 0.04), 0, 1.32, -0.28, 0.14);
      cape.castShadow = true;
      addBox(body, 0.92 * bScale, 0.12, 0.5, accMat, 0, 1.94, 0);
      break;
    }
    case 'backpack': {
      addBox(body, 0.56, 0.64, 0.3, secMat, 0, 1.56, -0.35);
      addBox(body, 0.26, 0.08, 0.06, accMat, 0, 1.58, -0.51);
      addBox(body, 0.08, 0.26, 0.06, accMat, 0, 1.58, -0.51);
      break;
    }
    case 'antenna': {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8), secMat);
      stalk.position.set(0.2, 0.72, 0);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 10), glowMat);
      tip.position.set(0.2, 0.94, 0);
      head.add(stalk, tip);
      addBox(head, 0.5, 0.16, 0.08, glowMat, 0, 0.31, 0.3);
      break;
    }
    case 'halo': {
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 10, 24), glowMat);
      halo.position.set(0, 0.82, 0);
      halo.rotation.x = Math.PI / 2;
      head.add(halo);
      addBox(body, 0.68, 0.9, 0.06, accMat, 0, 1.45, -0.28, 0.1);
      break;
    }
    case 'fins': {
      addBox(head, 0.08, 0.28, 0.42, glowMat, 0, 0.66, -0.05, -0.25);
      addBox(leftArm, 0.07, 0.36, 0.22, glowMat, -0.17, -0.3, -0.08);
      addBox(rightArm, 0.07, 0.36, 0.22, glowMat, 0.17, -0.3, -0.08);
      break;
    }
  }

  // Energy Shield Dome (toggled by Shield utility)
  const shieldMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.55, 20, 16),
    new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.22,
      wireframe: true,
      depthWrite: false,
    })
  );
  shieldMesh.position.y = 1.25;
  shieldMesh.visible = false;
  root.add(shieldMesh);

  body.scale.set(1, hScale, 1);
  // Match instanced NPC pedestrian height (~3.86 world units)
  root.scale.setScalar(1.44);

  return {
    root,
    body,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    weaponMount,
    shieldMesh,
  };
}

export function buildWeaponViewModel(id: WeaponId): THREE.Group {
  const g = new THREE.Group();
  const darkMetal = matStd(0x1f2937, 0.35, 0.82);
  const lightMetal = matStd(0x94a3b8, 0.28, 0.88);
  const wood = matStd(0x78350f, 0.72, 0.05);
  const accent = matStd(0xf59e0b, 0.3, 0.65);

  switch (id) {
    case 'fist': {
      addBox(g, 0.22, 0.22, 0.22, matStd(0xf59e0b, 0.45, 0.2), 0, 0, 0.02);
      break;
    }
    case 'pistol': {
      addBox(g, 0.12, 0.2, 0.14, darkMetal, 0, -0.08, 0);
      addBox(g, 0.1, 0.12, 0.42, lightMetal, 0, 0.04, 0.18);
      break;
    }
    case 'rpg': {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.25, 12), matStd(0x3f6212, 0.55, 0.35));
      tube.rotation.x = Math.PI / 2;
      tube.position.set(0, 0.06, 0.22);
      const warhead = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.34, 10), matStd(0xef4444, 0.35, 0.5));
      warhead.rotation.x = Math.PI / 2;
      warhead.position.set(0, 0.06, 0.92);
      g.add(tube, warhead);
      break;
    }
    case 'shotgun': {
      addBox(g, 0.11, 0.16, 0.45, wood, 0, -0.02, -0.06);
      addBox(g, 0.11, 0.12, 0.76, darkMetal, 0, 0.06, 0.38);
      addBox(g, 0.13, 0.1, 0.22, wood, 0, -0.01, 0.36);
      break;
    }
    case 'grenade': {
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 12), matStd(0x166534, 0.55, 0.35));
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), accent);
      pin.position.y = 0.16;
      g.add(body, pin);
      break;
    }
    case 'sniper': {
      addBox(g, 0.1, 0.16, 1.38, darkMetal, 0, 0.04, 0.46);
      addBox(g, 0.08, 0.08, 0.36, lightMetal, 0, 0.16, 0.24);
      addBox(g, 0.12, 0.16, 0.35, wood, 0, -0.02, -0.18);
      break;
    }
    case 'assault_rifle': {
      addBox(g, 0.11, 0.18, 0.92, darkMetal, 0, 0.04, 0.32);
      addBox(g, 0.08, 0.26, 0.14, accent, 0, -0.12, 0.22, 0.25);
      addBox(g, 0.06, 0.08, 0.18, lightMetal, 0, 0.15, 0.22);
      break;
    }
    case 'laser_gun': {
      const glow = matStd(0x06b6d4, 0.2, 0.5, 0x06b6d4, 1.2);
      addBox(g, 0.14, 0.2, 0.72, matStd(0xe2e8f0, 0.25, 0.75), 0, 0.05, 0.24);
      addBox(g, 0.16, 0.06, 0.55, glow, 0, 0.09, 0.32);
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.025, 8, 16), glow);
      coil.position.set(0, 0.05, 0.6);
      g.add(coil);
      break;
    }
    case 'flamethrower': {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.38, 12), matStd(0xea580c, 0.4, 0.55));
      tank.position.set(0, -0.12, 0.14);
      addBox(g, 0.12, 0.14, 0.85, darkMetal, 0, 0.06, 0.34);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.18, 10), matStd(0xf97316, 0.2, 0.7, 0xf97316, 0.8));
      tip.rotation.x = Math.PI / 2;
      tip.position.set(0, 0.06, 0.8);
      g.add(tank, tip);
      break;
    }
  }
  return g;
}

export function buildCarModel(def: CarDef): CarRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const paint = matCarPaint(def.primary);
  const trim = matStd(def.secondary, 0.45, 0.65);
  const accent = matStd(def.accent, 0.3, 0.7, def.topSpeedMph >= 1500 ? def.accent : 0, def.topSpeedMph >= 1500 ? 0.55 : 0);
  const glass = matGlass(0x0b1623, 0.78);
  const rubber = matStd(0x14171c, 0.88, 0.08);
  const rimMat = matStd(0xdbe3ee, 0.22, 0.92);
  const headMat = matStd(0xffffff, 0.15, 0.1, 0xfff7ed, 2.2);
  const tailMat = matStd(0xef4444, 0.2, 0.1, 0xef4444, 1.4);

  const wheels: THREE.Group[] = [];
  const frontPivots: THREE.Group[] = [];
  const flames: THREE.Mesh[] = [];
  const brakeLights: THREE.Mesh[] = [];

  const isLong = ['dragster', 'rocket', 'warp', 'wedge'].includes(def.style);
  const length = isLong ? 5.8 : def.style === 'track' ? 5.2 : 4.8;
  const width = def.style === 'dragster' ? 2.15 : 2.35;
  const wheelRadius = def.style === 'dragster' ? 0.46 : 0.42;

  // Chassis base
  addBox(body, width * 0.94, 0.32, length * 0.94, trim, 0, wheelRadius + 0.06, 0);

  // Main painted body silhouette per car style
  if (def.style === 'sedan') {
    addBox(body, width, 0.62, length, paint, 0, 0.82, 0);
    addBox(body, width * 0.84, 0.58, 2.25, glass, 0, 1.38, -0.15);
    addBox(body, width * 0.8, 0.12, 1.75, paint, 0, 1.7, -0.15);
  } else if (def.style === 'muscle') {
    addBox(body, width, 0.68, length + 0.1, paint, 0, 0.85, 0);
    // Supercharger scoop
    addBox(body, 0.56, 0.3, 0.85, rimMat, 0, 1.3, 1.2);
    addBox(body, width * 0.82, 0.5, 2.0, glass, 0, 1.38, -0.25);
    addBox(body, width * 0.78, 0.1, 1.5, paint, 0, 1.66, -0.25);
    // Racing stripe
    addBox(body, 0.46, 0.05, length + 0.02, accent, 0, 1.2, 0);
    // Lip spoiler
    addBox(body, width * 0.96, 0.12, 0.32, trim, 0, 1.28, -length / 2 + 0.15);
  } else if (def.style === 'supercar' || def.style === 'track') {
    addBox(body, width + 0.1, 0.5, length, paint, 0, 0.76, 0);
    addBox(body, width * 0.95, 0.36, 1.7, paint, 0, 0.95, 1.35, 0.12);
    addBox(body, width * 0.82, 0.44, 2.15, glass, 0, 1.24, 0.05);
    addBox(body, width * 0.74, 0.1, 1.25, paint, 0, 1.48, -0.15);
    // Side intakes
    addBox(body, width + 0.16, 0.34, 1.15, trim, 0, 0.82, -0.55);
    // Rear GT Wing
    const wingY = def.style === 'track' ? 1.52 : 1.34;
    addBox(body, 0.1, 0.46, 0.35, trim, -0.78, wingY - 0.22, -length / 2 + 0.22);
    addBox(body, 0.1, 0.46, 0.35, trim, 0.78, wingY - 0.22, -length / 2 + 0.22);
    addBox(body, width + 0.24, 0.08, 0.52, accent, 0, wingY, -length / 2 + 0.22, -0.12);
  } else if (def.style === 'dragster') {
    addBox(body, width * 0.85, 0.46, length, paint, 0, 0.78, 0);
    addBox(body, width * 0.55, 0.32, 2.2, paint, 0, 0.88, 1.65, 0.08);
    addBox(body, 0.8, 0.42, 1.1, rimMat, 0, 1.18, 0.9);
    addBox(body, width * 0.68, 0.48, 1.65, glass, 0, 1.24, -0.5);
    addBox(body, 0.08, 0.56, 0.65, trim, -0.72, 1.22, -length / 2 + 0.15);
    addBox(body, 0.08, 0.56, 0.65, trim, 0.72, 1.22, -length / 2 + 0.15);
    addBox(body, width * 0.95, 0.08, 0.48, accent, 0, 1.5, -length / 2 + 0.15);
  } else if (def.style === 'wedge') {
    addBox(body, width + 0.16, 0.42, length, paint, 0, 0.72, 0, 0.04);
    addBox(body, width * 0.82, 0.38, 2.45, glass, 0, 1.12, 0.25, 0.08);
    addBox(body, 0.18, 0.48, 2.6, accent, -0.95, 1.0, -1.1);
    addBox(body, 0.18, 0.48, 2.6, accent, 0.95, 1.0, -1.1);
    addBox(body, width + 0.3, 0.09, 0.62, trim, 0, 1.28, -length / 2 + 0.2);
  } else {
    // Rocket (2000 mph) and Warp Mach-3K (3000 mph)
    const fuselage = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.78, length + 0.6, 16),
      paint
    );
    fuselage.rotation.x = Math.PI / 2;
    fuselage.scale.set(1.5, 1, 0.68);
    fuselage.position.set(0, 0.84, 0.1);
    fuselage.castShadow = true;
    body.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.75, 16), accent);
    nose.rotation.x = Math.PI / 2;
    nose.scale.set(1.3, 1, 0.62);
    nose.position.set(0, 0.78, length / 2 + 0.9);
    nose.castShadow = true;
    body.add(nose);

    // Bubble fighter canopy
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.66, 16, 12), glass);
    canopy.scale.set(1.05, 0.65, 2.1);
    canopy.position.set(0, 1.22, 0.15);
    body.add(canopy);

    // Swept aero stabilizers
    addBox(body, width + 0.7, 0.09, 1.5, trim, 0, 0.72, -1.25);
    addBox(body, 0.12, 0.85, 1.65, accent, 0, 1.48, -2.05, -0.35);
    if (def.style === 'warp') {
      addBox(body, 0.12, 0.62, 1.5, accent, -1.25, 1.12, -1.65, -0.25, 0, 0.35);
      addBox(body, 0.12, 0.62, 1.5, accent, 1.25, 1.12, -1.65, -0.25, 0, -0.35);
    }

    // Twin / Triple jet exhaust nozzles + flames
    const nozzleOffsets = def.style === 'warp' ? [-0.62, 0, 0.62] : [-0.45, 0.45];
    for (const nx of nozzleOffsets) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.65, 14), trim);
      noz.rotation.x = Math.PI / 2;
      noz.position.set(nx, 0.84, -length / 2 - 0.1);
      body.add(noz);

      const flameMat = new THREE.MeshBasicMaterial({
        color: def.style === 'warp' ? 0x22d3ee : 0xf97316,
        transparent: true,
        opacity: 0.88,
      });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.6, 10), flameMat);
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(nx, 0.84, -length / 2 - 1.15);
      flame.visible = false;
      body.add(flame);
      flames.push(flame);
    }
  }

  // Headlights & Taillights
  addBox(body, 0.46, 0.14, 0.1, headMat, -width * 0.33, 0.82, length / 2 + 0.02);
  addBox(body, 0.46, 0.14, 0.1, headMat, width * 0.33, 0.82, length / 2 + 0.02);
  const tlL = addBox(body, 0.52, 0.15, 0.1, tailMat, -width * 0.32, 0.88, -length / 2 - 0.02);
  const tlR = addBox(body, 0.52, 0.15, 0.1, tailMat, width * 0.32, 0.88, -length / 2 - 0.02);
  brakeLights.push(tlL, tlR);

  // Wheels (4 wheels, bottom rests flush on y = 0!)
  const wheelX = width / 2 + 0.06;
  const wheelZFront = length * 0.32;
  const wheelZRear = -length * 0.32;
  const coords: Array<[number, number, boolean, boolean]> = [
    [-wheelX, wheelZFront, true, false],
    [wheelX, wheelZFront, true, false],
    [-wheelX, wheelZRear, false, true],
    [wheelX, wheelZRear, false, true],
  ];

  for (const [wx, wz, isFront, isRear] of coords) {
    const r = isRear && def.style === 'dragster' ? wheelRadius * 1.24 : wheelRadius;
    const wWidth = isRear && def.style === 'dragster' ? 0.54 : 0.38;
    const pivot = new THREE.Group();
    pivot.position.set(wx, r, wz);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, wWidth, 20), rubber);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, wWidth + 0.03, 12), rimMat);
    rim.rotation.z = Math.PI / 2;
    const spoke = addBox(spin, wWidth + 0.05, r * 1.08, 0.09, accent, 0, 0, 0);
    spoke.castShadow = false;
    spin.add(tire, rim);
    pivot.add(spin);
    body.add(pivot);
    wheels.push(spin);
    if (isFront) frontPivots.push(pivot);
  }

  // Scale cars 2x as big while keeping wheels flush at y = 0
  root.scale.setScalar(2);

  return { root, body, wheels, frontPivots, flames, brakeLights };
}

export function buildBikeModel(def: BikeDef): BikeRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const paint = matCarPaint(def.primary, 0.72, 0.22);
  const dark = matStd(def.secondary, 0.45, 0.68);
  const accent = matStd(def.accent, 0.28, 0.65, ['cyber', 'tron', 'rocket'].includes(def.style) ? def.accent : 0, ['cyber', 'tron', 'rocket'].includes(def.style) ? 0.8 : 0);
  const rubber = matStd(0x14171c, 0.88, 0.08);
  const rimMat = matStd(0xdbe3ee, 0.22, 0.92);
  const glass = matGlass(0x0b1623, 0.74);
  const headMat = matStd(0xffffff, 0.15, 0.1, 0xfff7ed, 2.2);
  const tailMat = matStd(0xef4444, 0.2, 0.1, 0xef4444, 1.5);

  const wheels: THREE.Group[] = [];
  const flames: THREE.Mesh[] = [];
  const brakeLights: THREE.Mesh[] = [];

  const isDrag = def.style === 'drag';
  const isTron = def.style === 'tron';
  const isDirt = def.style === 'dirt';
  const wheelR = isDirt ? 0.56 : isTron ? 0.68 : 0.48;
  const tireW = isTron ? 0.42 : isDrag ? 0.36 : 0.24;
  const frontZ = isDrag ? 1.55 : isTron ? 1.48 : 1.18;
  const rearZ = isDrag ? -1.62 : isTron ? -1.48 : -1.18;

  const makeWheel = (z: number, radius: number, width: number, isRear: boolean) => {
    const spin = new THREE.Group();
    const w = isRear && isDrag ? width * 1.35 : width;
    const tire = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.74, radius * 0.26, 10, 20), rubber);
    tire.rotation.y = Math.PI / 2;
    tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.6, radius * 0.6, w * 0.92, 14), isTron ? accent : rimMat);
    rim.rotation.z = Math.PI / 2;
    const spoke = addBox(spin, w + 0.04, radius * 1.12, 0.08, accent, 0, 0, 0);
    spoke.castShadow = false;
    spin.add(tire, rim);
    spin.position.set(0, radius, z);
    wheels.push(spin);
    return spin;
  };

  // Rear wheel & swingarm
  const rearWheel = makeWheel(rearZ, wheelR, tireW, true);
  body.add(rearWheel);
  addBox(body, 0.14, 0.18, Math.abs(rearZ) * 0.85, dark, -0.22, wheelR + 0.08, rearZ * 0.56);
  addBox(body, 0.14, 0.18, Math.abs(rearZ) * 0.85, dark, 0.22, wheelR + 0.08, rearZ * 0.56);

  // Front fork steering pivot + front wheel + handlebars
  const frontForkPivot = new THREE.Group();
  frontForkPivot.position.set(0, 0, frontZ * 0.78);
  const frontWheel = makeWheel(frontZ * 0.22, wheelR, tireW, false);
  frontForkPivot.add(frontWheel);
  addBox(frontForkPivot, 0.09, 0.92, 0.09, rimMat, -0.2, wheelR + 0.42, frontZ * 0.08, -0.32);
  addBox(frontForkPivot, 0.09, 0.92, 0.09, rimMat, 0.2, wheelR + 0.42, frontZ * 0.08, -0.32);
  addBox(frontForkPivot, 1.05, 0.09, 0.09, dark, 0, wheelR + 0.86, -0.08);
  addBox(frontForkPivot, 0.22, 0.1, 0.12, rubber, -0.48, wheelR + 0.86, -0.08);
  addBox(frontForkPivot, 0.22, 0.1, 0.12, rubber, 0.48, wheelR + 0.86, -0.08);
  const hl = addBox(frontForkPivot, 0.34, 0.22, 0.14, headMat, 0, wheelR + 0.65, frontZ * 0.26);
  hl.castShadow = false;
  body.add(frontForkPivot);

  // Central engine block, chassis frame, fuel tank & seat
  addBox(body, 0.56, 0.54, 1.08, dark, 0, wheelR + 0.28, -0.05);
  if (isTron) {
    // Sleek glowing lightcycle arch canopy fairing
    addBox(body, 0.68, 0.62, 2.35, paint, 0, wheelR + 0.56, 0.05);
    addBox(body, 0.72, 0.12, 2.45, accent, 0, wheelR + 0.68, 0.05);
    addBox(body, 0.6, 0.38, 1.45, glass, 0, wheelR + 0.95, 0.25, 0.22);
  } else {
    // Tank + rider seat + rear tail cowl
    addBox(body, 0.64, 0.44, 0.95, paint, 0, wheelR + 0.76, 0.32, 0.14);
    addBox(body, 0.52, 0.2, 0.95, dark, 0, wheelR + 0.64, -0.46);
    addBox(body, 0.46, 0.26, 0.68, paint, 0, wheelR + 0.78, -0.95, -0.2);
    // Front sport fairing / windshield
    if (!isDirt && def.style !== 'cruiser') {
      addBox(body, 0.62, 0.42, 0.68, paint, 0, wheelR + 0.78, 0.86, 0.28);
      addBox(body, 0.48, 0.36, 0.42, glass, 0, wheelR + 1.08, 0.82, -0.52);
    } else if (def.style === 'cruiser') {
      addBox(body, 0.22, 0.35, 0.55, accent, 0, wheelR + 0.85, -1.25, -0.3);
    }
    // Side stripe accent
    addBox(body, 0.68, 0.1, 0.98, accent, 0, wheelR + 0.66, 0.28);
  }

  // Twin exhaust pipes & boost flames
  for (const sx of [-0.34, 0.34]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 1.25, 10), rimMat);
    pipe.rotation.x = Math.PI / 2 - 0.16;
    pipe.position.set(sx, wheelR + 0.28, -0.78);
    body.add(pipe);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 1.45, 8),
      new THREE.MeshBasicMaterial({ color: isTron || def.style === 'cyber' ? 0x22d3ee : 0xf97316, transparent: true, opacity: 0.9 })
    );
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(sx, wheelR + 0.34, -1.95);
    flame.visible = false;
    body.add(flame);
    flames.push(flame);
  }

  const tl = addBox(body, 0.34, 0.12, 0.08, tailMat, 0, wheelR + 0.78, rearZ - 0.06);
  brakeLights.push(tl);

  // Subtle scale up so bikes look crisp next to 2x cars & NPCs
  root.scale.setScalar(1.45);

  return { root, body, wheels, frontForkPivot, flames, brakeLights };
}

export function buildBoatModel(def: BoatDef): BoatRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const hullMat = matCarPaint(def.primary, 0.55, 0.22);
  const deckMat = matStd(def.secondary, 0.48, 0.38);
  const accentMat = matStd(def.accent, 0.3, 0.65, def.topSpeedMph >= 1500 ? def.accent : 0, def.topSpeedMph >= 1500 ? 0.45 : 0);
  const glass = matGlass(0x0c4a6e, 0.78);
  const metal = matStd(0x94a3b8, 0.28, 0.86);
  const flames: THREE.Mesh[] = [];

  if (def.style === 'catamaran') {
    // Wide twin-hull racing catamaran
    for (const sx of [-2.4, 2.4]) {
      addBox(body, 1.5, 1.45, 14.2, hullMat, sx, 0.6, 0);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.95, 4.2, 4), accentMat);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.scale.set(1.1, 1, 0.7);
      bow.position.set(sx, 0.65, 9.0);
      body.add(bow);
    }
    addBox(body, 4.4, 0.65, 9.8, deckMat, 0, 1.35, -0.5);
    addBox(body, 3.2, 1.15, 4.8, glass, 0, 2.1, -0.2, 0.14);
    addBox(body, 5.4, 0.18, 1.4, accentMat, 0, 2.45, -5.8);
  } else if (def.style === 'hydrofoil') {
    // Elevated hydrofoil craft on twin submerged wing struts
    addBox(body, 3.2, 1.5, 12.6, hullMat, 0, 1.45, 0);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(1.85, 4.6, 6), hullMat);
    bow.rotation.x = Math.PI / 2;
    bow.scale.set(1.0, 0.48, 1.0);
    bow.position.set(0, 1.5, 8.5);
    body.add(bow);
    addBox(body, 2.4, 1.05, 4.5, glass, 0, 2.55, 0.4, 0.16);
    // Hydrofoil struts & underwater wing
    addBox(body, 0.25, 1.8, 0.6, metal, -1.6, 0.2, 2.2);
    addBox(body, 0.25, 1.8, 0.6, metal, 1.6, 0.2, 2.2);
    addBox(body, 6.4, 0.18, 1.1, accentMat, 0, -0.55, 2.2);
    addBox(body, 4.8, 0.18, 0.9, accentMat, 0, -0.55, -3.5);
  } else {
    // Monohull speedcraft / offshore / turbine superboat
    const len = def.style === 'turbine' ? 16.2 : def.style === 'offshore' ? 14.8 : 12.6;
    const wid = def.style === 'turbine' ? 4.4 : 3.8;
    addBox(body, wid, 1.65, len, hullMat, 0, 0.72, 0);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(wid * 0.56, 5.2, 4), accentMat);
    bow.rotation.x = Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.scale.set(1.0, 1.0, 0.52);
    bow.position.set(0, 0.85, len / 2 + 2.5);
    body.add(bow);
    addBox(body, wid * 0.82, 0.42, len * 0.88, deckMat, 0, 1.68, -0.2);
    addBox(body, wid * 0.68, 1.12, 4.8, glass, 0, 2.35, -0.1, 0.22);
    addBox(body, wid + 0.6, 0.16, 1.6, accentMat, 0, 2.05, -len * 0.35);
    if (def.style === 'turbine') {
      // Dorsal jet intake & tall fin
      addBox(body, 1.6, 1.15, 5.4, deckMat, 0, 2.6, -4.0);
      addBox(body, 0.22, 2.1, 3.2, accentMat, 0, 3.5, -5.6, -0.3);
    }
  }

  // Twin/triple jet thruster nozzles & afterburner plumes
  const nozzles = def.style === 'turbine' ? [-1.15, 0, 1.15] : def.style === 'catamaran' ? [-2.4, 2.4] : [-1.05, 1.05];
  for (const nx of nozzles) {
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 1.2, 12), metal);
    noz.rotation.x = Math.PI / 2;
    noz.position.set(nx, 1.15, -7.2);
    body.add(noz);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 4.4, 10),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
    );
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(nx, 1.15, -9.8);
    flame.visible = false;
    body.add(flame);
    flames.push(flame);
  }

  // Port & starboard marine navigation lights
  const navL = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  navL.position.set(-2.1, 2.1, 2.8);
  const navR = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
  navR.position.set(2.1, 2.1, 2.8);
  body.add(navL, navR);

  return { root, body, flames, wakePoint: new THREE.Vector3(0, 0.1, -8.2) };
}

export function buildAircraftModel(def: AircraftDef): AircraftRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const hull = matCarPaint(def.color, 0.58, 0.34);
  const dark = matStd(0x1e293b, 0.5, 0.68);
  const accent = matStd(def.accent, 0.35, 0.55);
  const canopy = matGlass(0xf59e0b, 0.62);
  const flames: THREE.Mesh[] = [];
  const muzzlePoints: THREE.Vector3[] = [];
  const missilePoints: THREE.Vector3[] = [];
  let propeller: THREE.Object3D | undefined;
  let mainRotor: THREE.Object3D | undefined;
  let mainRotorRear: THREE.Object3D | undefined;
  let tailRotor: THREE.Object3D | undefined;

  if (def.kind === 'helicopter') {
    const buildMainRotor = (span: number, blades: number, y: number, z: number): THREE.Group => {
      const rGroup = new THREE.Group();
      rGroup.position.set(0, y, z);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 0.45, 10), dark);
      rGroup.add(hub);
      for (let i = 0; i < blades; i++) {
        const ang = (i / blades) * Math.PI * 2;
        const bladeWrap = new THREE.Group();
        bladeWrap.rotation.y = ang;
        const blade = addBox(bladeWrap, 0.34, 0.08, span * 0.5, dark, 0, 0.04, span * 0.25);
        blade.castShadow = false;
        const tip = addBox(bladeWrap, 0.36, 0.09, 0.65, accent, 0, 0.04, span * 0.48);
        tip.castShadow = false;
        rGroup.add(bladeWrap);
      }
      body.add(rGroup);
      return rGroup;
    };

    const buildTailRotor = (x: number, y: number, z: number, span = 2.8) => {
      const tGroup = new THREE.Group();
      tGroup.position.set(x, y, z);
      const b1 = addBox(tGroup, 0.08, span, 0.22, accent, 0, 0, 0);
      const b2 = addBox(tGroup, 0.08, 0.22, span, dark, 0, 0, 0);
      b1.castShadow = false;
      b2.castShadow = false;
      body.add(tGroup);
      return tGroup;
    };

    const addSkids = (halfWidth: number, length: number, height = 1.15) => {
      const skidMat = matStd(0x1f2937, 0.65, 0.55);
      for (const sx of [-halfWidth, halfWidth]) {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, length, 8), skidMat);
        rail.rotation.x = Math.PI / 2;
        rail.position.set(sx, 0.16, 0.3);
        body.add(rail);
        addBox(body, 0.14, height, 0.18, skidMat, sx, height * 0.5 + 0.16, 1.5, 0, 0, sx > 0 ? 0.18 : -0.18);
        addBox(body, 0.14, height, 0.18, skidMat, sx, height * 0.5 + 0.16, -1.3, 0, 0, sx > 0 ? 0.18 : -0.18);
      }
    };

    const gunMat = matStd(0x111827, 0.72, 0.42);
    const steelMat = matStd(0x475569, 0.78, 0.34);
    const warheadMat = matStd(0xf97316, 0.35, 0.45);
    const mountGunshipLoadout = (wingSpan: number, mountY: number, mountZ: number, withStubWings: boolean, heavy = false) => {
      if (withStubWings) {
        addBox(body, wingSpan, 0.22, heavy ? 1.55 : 1.15, hull, 0, mountY + 0.16, mountZ);
      }
      const podX = wingSpan * 0.34;
      const railX = wingSpan * 0.48;
      for (const side of [-1, 1]) {
        // Multi-barrel rotary minigun pod
        const gunHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 1.35, 10), gunMat);
        gunHousing.rotation.x = Math.PI / 2;
        gunHousing.position.set(side * (podX * 0.65), mountY - 0.16, mountZ + 0.55);
        body.add(gunHousing);
        for (const [bx, by] of [[-0.08, 0.08], [0.08, 0.08], [-0.08, -0.08], [0.08, -0.08]]) {
          const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, heavy ? 2.5 : 1.9, 6), steelMat);
          barrel.rotation.x = Math.PI / 2;
          barrel.position.set(side * (podX * 0.65) + bx, mountY - 0.16 + by, mountZ + (heavy ? 1.9 : 1.6));
          body.add(barrel);
        }
        // Hydra 19-tube rocket pod
        const rPod = new THREE.Mesh(new THREE.CylinderGeometry(heavy ? 0.42 : 0.33, heavy ? 0.42 : 0.33, heavy ? 2.25 : 1.75, 12), accent);
        rPod.rotation.x = Math.PI / 2;
        rPod.position.set(side * podX, mountY - 0.24, mountZ + 0.3);
        body.add(rPod);
        const podFace = new THREE.Mesh(new THREE.CylinderGeometry(heavy ? 0.37 : 0.28, heavy ? 0.37 : 0.28, 0.16, 10), gunMat);
        podFace.rotation.x = Math.PI / 2;
        podFace.position.set(side * podX, mountY - 0.24, mountZ + (heavy ? 1.4 : 1.15));
        body.add(podFace);
        // Twin AGM Hellfire missile rail
        const railLen = heavy ? 2.4 : 1.85;
        addBox(body, 0.14, 0.16, railLen, gunMat, side * railX, mountY - 0.12, mountZ + 0.25);
        const missile = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, railLen, 8), steelMat);
        missile.rotation.x = Math.PI / 2;
        missile.position.set(side * railX, mountY - 0.32, mountZ + 0.35);
        body.add(missile);
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.35, 8), warheadMat);
        nose.rotation.x = Math.PI / 2;
        nose.position.set(side * railX, mountY - 0.32, mountZ + 0.35 + railLen * 0.5 + 0.16);
        body.add(nose);
      }
      // Chin turret cannon under cockpit nose for clear gunship silhouette
      const chinTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.42, 10), gunMat);
      chinTurret.position.set(0, mountY - 0.45, mountZ + (heavy ? 3.55 : 2.95));
      body.add(chinTurret);
      const chinBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, heavy ? 2.4 : 1.75, 8), steelMat);
      chinBarrel.rotation.x = Math.PI / 2;
      chinBarrel.position.set(0, mountY - 0.52, mountZ + (heavy ? 4.7 : 3.8));
      body.add(chinBarrel);
    };

    if (def.style === 'heli_chinook') {
      // CH-47 Tandem-Rotor Heavy Gunship Transport
      addBox(body, 3.2, 2.85, 13.8, hull, 0, 2.35, 0);
      addBox(body, 3.0, 2.1, 3.2, hull, 0, 2.1, 7.6);
      addBox(body, 2.85, 1.35, 2.2, canopy, 0, 2.55, 8.2, 0.28);
      addBox(body, 3.35, 0.26, 11.4, accent, 0, 2.0, 0);
      // Side sponsons / fuel pods
      addBox(body, 0.85, 1.15, 8.2, dark, -1.95, 1.45, -0.4);
      addBox(body, 0.85, 1.15, 8.2, dark, 1.95, 1.45, -0.4);
      // Front & rear rotor pylons
      addBox(body, 1.6, 1.6, 2.4, hull, 0, 4.35, 5.2);
      addBox(body, 1.9, 2.6, 3.0, accent, 0, 4.85, -6.2);
      // Rear cargo ramp
      addBox(body, 2.5, 0.25, 2.6, dark, 0, 1.35, -7.8, -0.2);
      mountGunshipLoadout(8.2, 1.85, 3.6, true, true);
      // 4 sturdy landing wheel struts flush on y=0
      const wGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.34, 10);
      wGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-1.95, 3.1], [1.95, 3.1], [-1.95, -4.4], [1.95, -4.4]]) {
        addBox(body, 0.2, 1.1, 0.2, dark, wx, 0.72, wz);
        const w = new THREE.Mesh(wGeo, dark);
        w.position.set(wx, 0.45, wz);
        body.add(w);
      }
      mainRotor = buildMainRotor(14.5, 3, 5.35, 5.2);
      mainRotorRear = buildMainRotor(14.5, 3, 6.35, -6.2);
      muzzlePoints.push(
        new THREE.Vector3(-1.82, 1.7, 6.4),
        new THREE.Vector3(1.82, 1.7, 6.4),
        new THREE.Vector3(0, 1.35, 8.8)
      );
      missilePoints.push(new THREE.Vector3(-3.95, 1.55, 4.2), new THREE.Vector3(3.95, 1.55, 4.2));
    } else if (def.style === 'heli_apache') {
      // AH-64 Apache Attack Gunship
      addBox(body, 1.75, 1.9, 7.6, hull, 0, 2.35, 0.5);
      addBox(body, 1.3, 1.4, 2.9, canopy, 0, 2.8, 3.2, 0.25);
      addBox(body, 0.9, 0.8, 1.8, dark, 0, 1.6, 4.7); // sensor turret
      // Full heavy attack stub wings + rotary miniguns + Hydra pods + Hellfire rails + chin turret
      mountGunshipLoadout(7.6, 2.02, 0.55, true, true);
      // Engine nacelles
      addBox(body, 0.95, 0.95, 3.2, dark, -1.25, 2.95, -0.4);
      addBox(body, 0.95, 0.95, 3.2, dark, 1.25, 2.95, -0.4);
      // Long tail boom + stabilizer fin
      addBox(body, 0.72, 0.78, 7.4, hull, 0, 2.65, -6.4);
      addBox(body, 0.22, 2.6, 1.5, accent, 0, 3.45, -9.8, -0.25);
      addBox(body, 2.8, 0.16, 0.85, dark, 0, 2.35, -9.5);
      addSkids(1.35, 5.6, 1.15);
      // Mast + 4-blade attack rotor + tail rotor
      addBox(body, 0.55, 1.0, 0.55, dark, 0, 3.65, 0.5);
      mainRotor = buildMainRotor(14.8, 4, 4.25, 0.5);
      tailRotor = buildTailRotor(0.45, 3.6, -10.1, 2.9);
      muzzlePoints.push(
        new THREE.Vector3(-1.68, 1.85, 3.5),
        new THREE.Vector3(1.68, 1.85, 3.5),
        new THREE.Vector3(0, 1.5, 6.1)
      );
      missilePoints.push(new THREE.Vector3(-3.65, 1.72, 1.6), new THREE.Vector3(3.65, 1.72, 1.6));
    } else if (def.style === 'heli_blackhawk') {
      // UH-60 Tactical Assault Blackhawk
      addBox(body, 2.55, 2.25, 8.6, hull, 0, 2.4, 0.4);
      addBox(body, 2.2, 1.45, 2.4, canopy, 0, 2.65, 4.5, 0.35);
      addBox(body, 2.68, 0.18, 5.4, accent, 0, 2.25, -0.2);
      // Side twin engine cowlings
      addBox(body, 0.85, 0.85, 3.4, dark, -1.2, 3.55, -0.2);
      addBox(body, 0.85, 0.85, 3.4, dark, 1.2, 3.55, -0.2);
      // ESSS weapon stub wings + miniguns + rockets + Hellfires
      mountGunshipLoadout(7.0, 1.98, 0.75, true, true);
      // Tapered tail boom & tall vertical fin
      addBox(body, 0.9, 1.0, 7.8, hull, 0, 2.7, -7.2);
      addBox(body, 0.24, 3.0, 1.7, hull, 0, 3.65, -10.8, -0.28);
      addBox(body, 3.6, 0.18, 1.0, accent, 0, 2.35, -10.6);
      // Wheeled landing gear
      const wGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.28, 10);
      wGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-1.65, 1.6], [1.65, 1.6], [0, -9.2]]) {
        addBox(body, 0.16, 1.25, 0.16, dark, wx, 0.95, wz);
        const w = new THREE.Mesh(wGeo, dark);
        w.position.set(wx, 0.4, wz);
        body.add(w);
      }
      mainRotor = buildMainRotor(15.2, 4, 4.35, 0.4);
      tailRotor = buildTailRotor(0.5, 4.05, -11.0, 3.0);
      muzzlePoints.push(
        new THREE.Vector3(-1.55, 1.82, 3.6),
        new THREE.Vector3(1.55, 1.82, 3.6),
        new THREE.Vector3(0, 1.46, 5.8)
      );
      missilePoints.push(new THREE.Vector3(-3.36, 1.66, 1.4), new THREE.Vector3(3.36, 1.66, 1.4));
    } else if (def.style === 'heli_executive') {
      // Armed SkyLiner VIP Tactical Helicopter
      const pod = new THREE.Mesh(new THREE.SphereGeometry(1.75, 16, 12), hull);
      pod.scale.set(0.95, 0.82, 2.2);
      pod.position.set(0, 2.3, 1.1);
      pod.castShadow = true;
      body.add(pod);
      const glass = new THREE.Mesh(new THREE.SphereGeometry(1.55, 16, 10), canopy);
      glass.scale.set(0.92, 0.72, 1.55);
      glass.position.set(0, 2.55, 2.75);
      body.add(glass);
      addBox(body, 3.2, 0.14, 1.2, accent, 0, 2.2, 0.2);
      mountGunshipLoadout(5.8, 1.88, 0.45, true, false);
      addBox(body, 0.62, 0.68, 7.2, hull, 0, 2.55, -5.8);
      addBox(body, 0.2, 2.35, 1.35, accent, 0, 3.1, -9.2, -0.2);
      addBox(body, 2.5, 0.14, 0.75, accent, 0, 2.45, -8.5);
      addSkids(1.38, 6.2, 1.15);
      mainRotor = buildMainRotor(13.6, 4, 4.15, 0.6);
      tailRotor = buildTailRotor(0.42, 3.25, -9.5, 2.4);
      muzzlePoints.push(
        new THREE.Vector3(-1.32, 1.72, 2.8),
        new THREE.Vector3(1.32, 1.72, 2.8),
        new THREE.Vector3(0, 1.36, 4.7)
      );
      missilePoints.push(new THREE.Vector3(-2.78, 1.56, 1.2), new THREE.Vector3(2.78, 1.56, 1.2));
    } else {
      // Armed Bell Rescue / Medevac Gunship
      addBox(body, 2.4, 2.1, 6.8, hull, 0, 2.35, 0.6);
      addBox(body, 2.25, 1.55, 2.2, canopy, 0, 2.55, 3.8, 0.3);
      addBox(body, 2.48, 0.36, 6.9, accent, 0, 2.1, 0.6);
      // Medical cross / stripe badge on sides
      addBox(body, 2.52, 0.9, 0.28, accent, 0, 2.55, 0.3);
      addBox(body, 2.52, 0.28, 0.9, accent, 0, 2.55, 0.3);
      // Searchlight pod under nose
      const light = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xfef08a })
      );
      light.position.set(0, 1.25, 3.7);
      body.add(light);
      mountGunshipLoadout(5.8, 1.9, 0.55, true, false);
      // Tail boom + fin
      addBox(body, 0.68, 0.72, 6.8, hull, 0, 2.6, -5.8);
      addBox(body, 0.2, 2.45, 1.2, accent, 0, 3.3, -9.0, -0.2);
      addBox(body, 2.4, 0.14, 0.7, accent, 0, 2.55, -8.0);
      addSkids(1.35, 6.0, 1.15);
      addBox(body, 0.55, 0.75, 0.55, dark, 0, 3.7, 0.5);
      mainRotor = buildMainRotor(13.8, 2, 4.15, 0.5);
      tailRotor = buildTailRotor(0.4, 3.45, -9.2, 2.5);
      muzzlePoints.push(
        new THREE.Vector3(-1.32, 1.74, 2.8),
        new THREE.Vector3(1.32, 1.74, 2.8),
        new THREE.Vector3(0, 1.38, 4.8)
      );
      missilePoints.push(new THREE.Vector3(-2.78, 1.58, 1.2), new THREE.Vector3(2.78, 1.58, 1.2));
    }

    // Port & starboard aviation nav lights
    const navL = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    navL.position.set(-1.55, 2.35, 0.8);
    const navR = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    navR.position.set(1.55, 2.35, 0.8);
    body.add(navL, navR);

    return {
      root,
      body,
      flames,
      muzzlePoints,
      bombPoint: new THREE.Vector3(0, 1.1, 0),
      missilePoints,
      mainRotor,
      mainRotorRear,
      tailRotor,
    };
  }

  if (def.style === 'prop') {
    // Skyhawk Prop trainer / stunt plane with spinning front propeller & high wing
    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 9.2), hull);
    fuselage.position.set(0, 2.25, 0);
    fuselage.castShadow = true;
    body.add(fuselage);

    const cowling = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.92, 1.8, 12), accent);
    cowling.rotation.x = Math.PI / 2;
    cowling.position.set(0, 2.22, 5.2);
    body.add(cowling);

    // Spinning front propeller hub + 2 blades
    const propGroup = new THREE.Group();
    propGroup.position.set(0, 2.22, 6.2);
    const hub = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.65, 10), dark);
    hub.rotation.x = Math.PI / 2;
    const blade1 = addBox(propGroup, 3.8, 0.24, 0.08, dark, 0, 0, 0);
    const blade2 = addBox(propGroup, 0.24, 3.8, 0.08, dark, 0, 0, 0);
    blade1.castShadow = false;
    blade2.castShadow = false;
    propGroup.add(hub);
    body.add(propGroup);
    propeller = propGroup;

    // Cabin windshield
    addBox(body, 1.48, 0.95, 2.4, canopy, 0, 3.15, 1.4);
    // High straight wing + struts
    addBox(body, 15.2, 0.22, 2.5, hull, 0, 3.62, 0.8);
    addBox(body, 0.14, 1.5, 0.14, accent, -3.2, 2.85, 0.9, 0, 0, -0.5);
    addBox(body, 0.14, 1.5, 0.14, accent, 3.2, 2.85, 0.9, 0, 0, 0.5);
    // Tail stabilizers
    addBox(body, 5.4, 0.16, 1.4, accent, 0, 2.4, -4.4);
    addBox(body, 0.2, 2.1, 1.6, accent, 0, 3.4, -4.4);
    muzzlePoints.push(new THREE.Vector3(-2.8, 3.4, 1.8), new THREE.Vector3(2.8, 3.4, 1.8));
    missilePoints.push(new THREE.Vector3(-4.0, 3.2, 0.8), new THREE.Vector3(4.0, 3.2, 0.8));
  } else if (def.style === 'blackbird') {
    // SR-71 Blackbird: ultra-sleek long fuselage & wide twin nacelles
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.95, 18.5, 14), hull);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.scale.set(1.4, 1, 0.58);
    fuselage.position.set(0, 2.35, 0);
    fuselage.castShadow = true;
    body.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.75, 5.2, 12), hull);
    nose.rotation.x = Math.PI / 2;
    nose.scale.set(1.25, 1, 0.55);
    nose.position.set(0, 2.32, 11.4);
    body.add(nose);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.6, 2.6), canopy);
    glass.position.set(0, 2.86, 5.2);
    body.add(glass);

    // Wide delta wing + twin huge engine nacelles
    addBox(body, 14.0, 0.18, 6.2, hull, 0, 2.24, -2.5);
    addBox(body, 10.6, 0.14, 2.4, accent, 0, 2.3, -5.8);
    for (const nx of [-3.6, 3.6]) {
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.86, 10.2, 14), dark);
      nac.rotation.x = Math.PI / 2;
      nac.position.set(nx, 2.32, -2.2);
      body.add(nac);

      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.58, 2.2, 10), accent);
      spike.rotation.x = Math.PI / 2;
      spike.position.set(nx, 2.32, 3.8);
      body.add(spike);

      const fin = addBox(body, 0.18, 2.7, 3.0, hull, nx, 3.7, -5.6, -0.18, 0, nx > 0 ? -0.18 : 0.18);
      fin.castShadow = true;

      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.55, 5.2, 10),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 })
      );
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(nx, 2.32, -9.8);
      body.add(flame);
      flames.push(flame);
    }
    muzzlePoints.push(new THREE.Vector3(-1.4, 2.0, 6.0), new THREE.Vector3(1.4, 2.0, 6.0));
    missilePoints.push(new THREE.Vector3(-5.2, 2.0, -1.0), new THREE.Vector3(5.2, 2.0, -1.0));
  } else if (def.style === 'cargo') {
    // Titan C-170 Heavy 4-engine transport jet with high T-tail
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.15, 16.5, 16), hull);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.position.set(0, 3.2, 0);
    fuselage.castShadow = true;
    body.add(fuselage);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(2.15, 14, 12), hull);
    nose.scale.set(1, 0.95, 1.35);
    nose.position.set(0, 3.0, 8.2);
    body.add(nose);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.75, 1.4), canopy);
    glass.position.set(0, 4.15, 8.4);
    glass.rotation.x = 0.25;
    body.add(glass);

    // Massive high wing + 4 underwing turbofan pods
    addBox(body, 22.8, 0.36, 4.0, hull, 0, 5.15, 0.6);
    for (const ex of [-8.2, -4.6, 4.6, 8.2]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.62, 3.2, 12), dark);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(ex, 4.25, 2.1);
      body.add(pod);
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.45, 2.8, 8),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.78 })
      );
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(ex, 4.25, -0.8);
      body.add(flame);
      flames.push(flame);
    }

    // Iconic tall T-tail
    addBox(body, 0.45, 5.2, 3.8, accent, 0, 6.2, -7.8, -0.25);
    addBox(body, 9.6, 0.32, 2.4, hull, 0, 8.7, -8.5);
    muzzlePoints.push(new THREE.Vector3(-2.6, 2.2, 5.0), new THREE.Vector3(2.6, 2.2, 5.0));
    missilePoints.push(new THREE.Vector3(-6.0, 4.0, 1.0), new THREE.Vector3(6.0, 4.0, 1.0));
  } else if (def.style === 'delta') {
    // Concorde SST supersonic white delta-wing airliner with needle nose
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.12, 19.2, 16), hull);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.position.set(0, 2.55, 0);
    fuselage.castShadow = true;
    body.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.05, 6.0, 14), hull);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 2.38, 12.6);
    nose.rotation.x = Math.PI / 2 + 0.08;
    body.add(nose);

    addBox(body, 1.4, 0.48, 2.2, canopy, 0, 3.25, 8.8);
    addBox(body, 2.2, 0.14, 15.2, accent, 0, 2.75, 0.2);

    // Swept ogival delta wings
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 7.2);
    wingShape.lineTo(8.8, -5.8);
    wingShape.lineTo(0, -6.4);
    wingShape.lineTo(-8.8, -5.8);
    wingShape.closePath();
    const wGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.24, bevelEnabled: false });
    wGeo.rotateX(Math.PI / 2);
    const wMesh = new THREE.Mesh(wGeo, hull);
    wMesh.position.y = 2.32;
    wMesh.castShadow = true;
    body.add(wMesh);

    addBox(body, 0.22, 3.4, 4.0, accent, 0, 4.2, -7.2, -0.35);
    for (const ex of [-2.8, -1.5, 1.5, 2.8]) {
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 3.8, 8),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 })
      );
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(ex, 2.15, -7.8);
      body.add(flame);
      flames.push(flame);
    }
    muzzlePoints.push(new THREE.Vector3(-2.0, 2.1, 6.0), new THREE.Vector3(2.0, 2.1, 6.0));
    missilePoints.push(new THREE.Vector3(-4.5, 2.0, -2.0), new THREE.Vector3(4.5, 2.0, -2.0));
  } else if (def.style === 'stealth') {
    // B-2 Flying Wing silhouette
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 6.2);
    wingShape.lineTo(9.8, -3.5);
    wingShape.lineTo(7.4, -4.8);
    wingShape.lineTo(4.2, -3.1);
    wingShape.lineTo(0, -4.5);
    wingShape.lineTo(-4.2, -3.1);
    wingShape.lineTo(-7.4, -4.8);
    wingShape.lineTo(-9.8, -3.5);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.55,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.18,
      bevelSegments: 2,
    });
    wingGeo.rotateX(Math.PI / 2);
    const wingMesh = new THREE.Mesh(wingGeo, hull);
    wingMesh.position.y = 2.4;
    wingMesh.castShadow = true;
    wingMesh.receiveShadow = true;
    body.add(wingMesh);

    // Cockpit ridge
    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.72, 2.2), canopy);
    glass.position.set(0, 2.7, 3.2);
    glass.rotation.x = 0.25;
    body.add(glass);

    // Accents
    addBox(body, 0.35, 0.12, 3.2, accent, -5.2, 2.55, -0.5, 0, -0.78);
    addBox(body, 0.35, 0.12, 3.2, accent, 5.2, 2.55, -0.5, 0, 0.78);

    // Exhaust flames
    for (const fx of [-2.1, 2.1]) {
      const f = new THREE.Mesh(
        new THREE.ConeGeometry(0.45, 3.4, 10),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
      );
      f.rotation.x = -Math.PI / 2;
      f.position.set(fx, 2.2, -5.4);
      body.add(f);
      flames.push(f);
    }

    muzzlePoints.push(new THREE.Vector3(-2.5, 2.0, 3.0), new THREE.Vector3(2.5, 2.0, 3.0));
    missilePoints.push(new THREE.Vector3(-4.5, 1.8, 0.5), new THREE.Vector3(4.5, 1.8, 0.5));
  } else {
    // Fighter Jets (F-22 Raptor, A-10 Striker, F-35 Viper)
    const fuselageLen = def.style === 'striker' ? 11.2 : 12.6;
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.05, fuselageLen, 14), hull);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.scale.set(1.35, 1, 0.72);
    fuselage.position.set(0, 2.35, 0);
    fuselage.castShadow = true;
    body.add(fuselage);

    // Nose cone
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.88, 3.8, 14), def.style === 'striker' ? accent : dark);
    nose.rotation.x = Math.PI / 2;
    nose.scale.set(1.15, 1, 0.72);
    nose.position.set(0, 2.32, fuselageLen / 2 + 1.7);
    nose.castShadow = true;
    body.add(nose);

    // Bubble cockpit
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.78, 14, 12), canopy);
    glass.scale.set(0.88, 0.78, 2.4);
    glass.position.set(0, 2.95, 2.8);
    body.add(glass);

    // Wings
    const wingSpan = def.style === 'striker' ? 14.4 : 11.6;
    const sweep = def.style === 'striker' ? 0 : -0.35;
    addBox(body, wingSpan, 0.18, def.style === 'viper' ? 3.8 : 2.8, hull, 0, 2.25, -0.5);
    if (sweep !== 0) {
      addBox(body, wingSpan * 0.42, 0.14, 2.2, accent, -wingSpan * 0.28, 2.28, -1.2, 0, -sweep);
      addBox(body, wingSpan * 0.42, 0.14, 2.2, accent, wingSpan * 0.28, 2.28, -1.2, 0, sweep);
    }

    // Horizontal rear stabilizers
    addBox(body, 6.2, 0.16, 1.9, dark, 0, 2.28, -5.2);

    // Vertical tail fins (twin canted for F-22/A-10, wide twin for F-35)
    addBox(body, 0.18, 2.35, 2.1, accent, -1.35, 3.3, -5.1, -0.22, 0, 0.24);
    addBox(body, 0.18, 2.35, 2.1, accent, 1.35, 3.3, -5.1, -0.22, 0, -0.24);

    // Intakes
    addBox(body, 0.85, 0.65, 3.4, dark, -1.15, 2.18, 1.8);
    addBox(body, 0.85, 0.65, 3.4, dark, 1.15, 2.18, 1.8);

    // Twin engine pods on A-10
    if (def.style === 'striker') {
      const podL = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.58, 3.2, 12), dark);
      podL.rotation.x = Math.PI / 2;
      podL.position.set(-1.55, 3.0, -3.2);
      const podR = podL.clone();
      podR.position.x = 1.55;
      body.add(podL, podR);
    }

    // Under-wing missiles & bombs (visual load!)
    for (const mx of [-3.6, 3.6]) {
      const msl = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.4, 8), matStd(0xf8fafc, 0.4, 0.3));
      msl.rotation.x = Math.PI / 2;
      msl.position.set(mx, 1.95, 0.2);
      body.add(msl);
      missilePoints.push(new THREE.Vector3(mx, 1.95, 0.8));
    }

    // Exhaust nozzles & flames
    for (const ex of [-0.62, 0.62]) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.9, 12), dark);
      noz.rotation.x = Math.PI / 2;
      noz.position.set(ex, 2.28, -fuselageLen / 2 - 0.1);
      body.add(noz);

      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.36, 4.2, 10),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.9 })
      );
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(ex, 2.28, -fuselageLen / 2 - 2.6);
      body.add(flame);
      flames.push(flame);
    }

    muzzlePoints.push(new THREE.Vector3(-1.1, 2.0, 5.2), new THREE.Vector3(1.1, 2.0, 5.2));
  }

  // Landing gear struts down to y = 0 so aircraft sits flush on the airport apron
  const gearMat = matStd(0x1f2937, 0.7, 0.5);
  const wheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const gearPositions: Array<[number, number]> = [
    [0, 3.8],
    [-2.4, -1.6],
    [2.4, -1.6],
  ];
  for (const [gx, gz] of gearPositions) {
    addBox(body, 0.16, 1.85, 0.16, gearMat, gx, 1.15, gz);
    const w = new THREE.Mesh(wheelGeo, gearMat);
    w.position.set(gx, 0.4, gz);
    body.add(w);
  }

  // Nav lights (red port, green starboard)
  const navL = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  navL.position.set(def.style === 'stealth' ? -9.5 : -5.6, 2.3, -1.2);
  const navR = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x22c55e })
  );
  navR.position.set(def.style === 'stealth' ? 9.5 : 5.6, 2.3, -1.2);
  body.add(navL, navR);

  return {
    root,
    body,
    flames,
    muzzlePoints,
    bombPoint: new THREE.Vector3(0, 1.1, 0),
    missilePoints,
    propeller,
  };
}
