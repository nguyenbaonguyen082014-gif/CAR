import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoundEngine } from './audio';
import {
  AIRCRAFT,
  BOATS,
  CARS,
  CHARACTERS,
  CITY_AVENUE_WIDTH,
  DESERT_VILLAGE_CENTER,
  MOTORBIKES,
  MPH_TO_WORLD_SPEED,
  ROAD_WIDTH,
  TAXIWAY_MAIN_WIDTH,
  TAXIWAY_SIDE_WIDTH,
  UTILITIES,
  WATER_LEVEL,
  WEAPONS,
  WORLD_BOUND,
  WORLD_RING_RADIUS,
  ZONES,
} from './data';
import {
  AircraftRig,
  BikeRig,
  BoatRig,
  CarRig,
  CharacterRig,
  buildAircraftModel,
  buildBikeModel,
  buildBoatModel,
  buildCarModel,
  buildCharacterModel,
  buildWeaponViewModel,
} from './models';
import { createProceduralTextures, ProceduralTextures } from './textures';
import { HudSnapshot, PlayMode, PoliceUnitKind, PropDisguiseKind, RemotePlayerView, ZoneId } from './types';
import { AIRPORT_RUNWAY_ZS, CITY_WATER_FEATURES, ObstacleBox, TargetEntity, WorldHandles, buildWorld } from './world';

const VEHICLE_GRAVITY = 9.81; // Real Earth gravity (1 unit = 1m)
const MAX_RAMP_LAUNCH_VY = 38;
const calcRampLaunchVy = (speed: number, slope: number): number => {
  const raw = Math.max(0, speed) * Math.max(0, slope);
  return MAX_RAMP_LAUNCH_VY * Math.tanh(raw / MAX_RAMP_LAUNCH_VY);
};

// Keep pedestrians strictly on sidewalks, plazas & parks — never on City Island asphalt avenues
const CITY_ROAD_CLEAR = CITY_AVENUE_WIDTH * 0.5 + 4.5;
const isOnCityStreet = (x: number, z: number): boolean => {
  if (x < 3700 || x > 8300 || z < -2300 || z > 2300) return false;
  const rx = ((x - 6000) % 500 + 750) % 500 - 250;
  const rz = ((z % 500) + 750) % 500 - 250;
  const onNS = Math.abs(x - 6000) < 2050 && Math.abs(rx) < CITY_ROAD_CLEAR;
  const onEW = Math.abs(z) < 2050 && Math.abs(rz) < CITY_ROAD_CLEAR;
  return onNS || onEW;
};

// Keep pedestrians strictly off Airport Island taxiways & runways
const AIRPORT_MAIN_TAXI_CLEAR = TAXIWAY_MAIN_WIDTH * 0.5 + 5;
const AIRPORT_SIDE_TAXI_CLEAR = TAXIWAY_SIDE_WIDTH * 0.5 + 5;
const AIRPORT_SIDE_TAXI_XS = [-1850, 0, 1850] as const;
const isOnAirportRoad = (x: number, z: number): boolean => {
  if (x < -2500 || x > 2500 || z < 5150 || z > 7250) return false;
  if (Math.abs(x) <= 2420 && Math.abs(z - 5300) <= AIRPORT_MAIN_TAXI_CLEAR) return true;
  if (z >= 5190 && z <= 7210) {
    for (const tx of AIRPORT_SIDE_TAXI_XS) {
      if (Math.abs(x - tx) <= AIRPORT_SIDE_TAXI_CLEAR) return true;
    }
  }
  if (Math.abs(x) <= 2320) {
    for (const rz of AIRPORT_RUNWAY_ZS) {
      if (Math.abs(z - rz) <= 50) return true;
    }
  }
  return false;
};

interface Projectile {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  damage: number;
  radius: number;
  gravity: number;
  kind: 'bullet' | 'rpg' | 'grenade' | 'laser' | 'flame' | 'bomb' | 'missile' | 'cannon' | 'cluster' | 'napalm' | 'rocket';
  targetId?: number;
  splashRadius: number;
  color: number;
  bounces?: number;
  splitDone?: boolean;
  enemy?: boolean;
}

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scaleStart: number;
  scaleEnd: number;
  gravity: number;
}

interface BeamEffect {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

// Instanced traffic halved to 2,250: half on City/Airport roads, half strictly on the Ring circle highway
const NPC_CAR_COUNT = 2250;
const NPC_CAR_CITY_COUNT = 788;
const NPC_CAR_AIRPORT_COUNT = 337;
const NPC_PED_COUNT = 13000;
const NPC_PED_CITY_COUNT = 9075;
const NPC_PED_DESERT_COUNT = 25;
const CAR_ID_BASE = 100000;
const PED_ID_BASE = 200000;
const NPC_CAR_RADIUS = 5.6; // 2x original 2.8
const NPC_PED_RADIUS = 2.0; // 2x original 1.0

// Pre-allocated math helpers (zero GC inside animation loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class GameEngine {
  private container: HTMLElement;
  private onHudUpdate: (snap: HudSnapshot) => void;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private tex: ProceduralTextures;
  private world: WorldHandles;
  private sound = new SoundEngine();
  private sunLight: THREE.DirectionalLight;

  private frameId = 0;
  private disposed = false;
  private lastTime = performance.now();
  private hudTimer = 0;
  private elapsed = 0;

  // Game state
  private started = false;
  private mode: PlayMode = 'foot';
  private zone: ZoneId = 'freeway';
  private score = 0;
  private hp = 100;
  private maxHp = 100;
  private dead = false;
  private deathCause: string | null = null;
  private deathLocation = '';
  private deathAnimTimer = 0;
  private readonly deathAnimDuration = 5.0;
  private deathPos = new THREE.Vector3();
  private deathMarkerGroup: THREE.Group | null = null;
  private deathHudTick = 0;
  private selectedCharacterIndex = 0;
  private selectedCarIndex = 7;
  private selectedBikeIndex = 0;
  private selectedBoatIndex = 0;
  private selectedAircraftIndex = 0;
  private inWater = false;
  private sinking = false;
  private activeWeaponSlot = 1;
  private activeUtilityIndex = 0;
  private utilityCooldowns = UTILITIES.map(() => 0);

  // Timers & status
  private fireCooldown = 0;
  private bombCooldown = 0;
  private missileCooldown = 0;
  private clusterCooldown = 0;
  private napalmCooldown = 0;
  private rocketCooldown = 0;
  private laserCooldown = 0;
  private boostTimer = 0;
  private shieldTimer = 0;
  private hitMarkerTimer = 0;
  private punchAnim = 0;
  private screenShake = 0;
  private damageFlash = 0;
  private killFeed: string | null = null;
  private killFeedTimer = 0;
  private walkPhase = 0;

  // Grappling hook state & visuals
  private grappleActive = false;
  private grappleTimer = 0;
  private grappleTarget = new THREE.Vector3();
  private grappleLine!: THREE.Mesh;
  private grappleAnchor!: THREE.Mesh;

  // Parachute bailout state & 3D canopy
  private parachuteActive = false;
  private freefallingFromAir = false;
  private parachuteGroup = new THREE.Group();
  private parachuteSway = 0;

  // Entities
  private playerRig: CharacterRig;
  private playerPos = new THREE.Vector3(0, 0, 42);
  private playerVel = new THREE.Vector3();
  private playerYaw = Math.PI;
  private playerGrounded = true;
  private currentWeaponMesh: THREE.Group | null = null;
  private fpWeaponGroup = new THREE.Group();
  private fpWeaponMesh: THREE.Group | null = null;
  private fpWeaponBob = 0;
  private firstPerson = false;

  private carRigs: CarRig[] = [];
  private carStates: Array<{
    pos: THREE.Vector3;
    yaw: number;
    speedMph: number;
    velY: number;
    grounded: boolean;
    steer: number;
    crashed: boolean;
    pitch: number;
    lastSlope: number;
    squat: number;
  }> = [];
  private carShadows: THREE.Mesh[] = [];
  private activeCarIndex = -1;

  private bikeRigs: BikeRig[] = [];
  private bikeStates: Array<{
    pos: THREE.Vector3;
    yaw: number;
    speedMph: number;
    velY: number;
    grounded: boolean;
    steer: number;
    lean: number;
    pitch: number;
    lastSlope: number;
    squat: number;
  }> = [];
  private bikeShadows: THREE.Mesh[] = [];
  private activeBikeIndex = -1;

  private boatRigs: BoatRig[] = [];
  private boatStates: Array<{
    pos: THREE.Vector3;
    yaw: number;
    speedMph: number;
    steer: number;
    roll: number;
    pitch: number;
    wakeTimer: number;
  }> = [];
  private activeBoatIndex = -1;

  private aircraftRigs: AircraftRig[] = [];
  private aircraftStates: Array<{
    pos: THREE.Vector3;
    yaw: number;
    pitch: number;
    roll: number;
    speedMph: number;
    grounded: boolean;
    velY: number;
    pilotless: boolean;
    smokeTimer: number;
    crashed: boolean;
  }> = [];
  private activeAircraftIndex = -1;

  // Pooled FX & 100x InstancedMesh NPC crowds
  private projectiles: Projectile[] = [];
  private particles: Particle[] = [];
  private beams: BeamEffect[] = [];

  private npcCarBodyInst!: THREE.InstancedMesh;
  private npcCarCabinInst!: THREE.InstancedMesh;
  private npcCarX = new Float32Array(NPC_CAR_COUNT);
  private npcCarY = new Float32Array(NPC_CAR_COUNT);
  private npcCarZ = new Float32Array(NPC_CAR_COUNT);
  private npcCarYaw = new Float32Array(NPC_CAR_COUNT);
  private npcCarSpeed = new Float32Array(NPC_CAR_COUNT);
  private npcCarHp = new Float32Array(NPC_CAR_COUNT);
  private npcCarRespawn = new Float32Array(NPC_CAR_COUNT);
  private npcCarMin = new Float32Array(NPC_CAR_COUNT);
  private npcCarMax = new Float32Array(NPC_CAR_COUNT);
  private npcCarAxis = new Uint8Array(NPC_CAR_COUNT); // 0 = x, 1 = z, 2 = ring angle
  private npcCarDir = new Int8Array(NPC_CAR_COUNT);
  private npcCarAlive = new Uint8Array(NPC_CAR_COUNT);
  private npcCarMatSlice = 0;

  private npcPedTorsoInst!: THREE.InstancedMesh;
  private npcPedHeadInst!: THREE.InstancedMesh;
  private npcPedX = new Float32Array(NPC_PED_COUNT);
  private npcPedY = new Float32Array(NPC_PED_COUNT);
  private npcPedZ = new Float32Array(NPC_PED_COUNT);
  private npcPedHomeX = new Float32Array(NPC_PED_COUNT);
  private npcPedHomeZ = new Float32Array(NPC_PED_COUNT);
  private npcPedYaw = new Float32Array(NPC_PED_COUNT);
  private npcPedPhase = new Float32Array(NPC_PED_COUNT);
  private npcPedSpeed = new Float32Array(NPC_PED_COUNT);
  private npcPedSpan = new Float32Array(NPC_PED_COUNT);
  private npcPedHp = new Float32Array(NPC_PED_COUNT);
  private npcPedRespawn = new Float32Array(NPC_PED_COUNT);
  private npcPedPanic = new Float32Array(NPC_PED_COUNT);
  private npcPedAxis = new Uint8Array(NPC_PED_COUNT); // 0 = x, 1 = z
  private npcPedDir = new Int8Array(NPC_PED_COUNT);
  private npcPedAlive = new Uint8Array(NPC_PED_COUNT);
  private npcPedMatSlice = 0;

  private ambientHelis: Array<{
    rig: AircraftRig;
    cx: number;
    cz: number;
    radius: number;
    altitude: number;
    angle: number;
    speed: number;
  }> = [];

  // Wanted System & Police Pursuit Units
  private wantedKills = 0;
  private wantedStars = 0;
  private wantedDecayTimer = 0;
  private policeSpawnTimer = 0;
  private policeStrobeTime = 0;
  private policeUnits: Array<{
    id: number;
    kind: PoliceUnitKind;
    root: THREE.Group;
    lightRed: THREE.Mesh;
    lightBlue: THREE.Mesh;
    rotor?: THREE.Object3D;
    tailRotor?: THREE.Object3D;
    flame?: THREE.Object3D;
    pos: THREE.Vector3;
    yaw: number;
    pitch: number;
    roll: number;
    speedMph: number;
    hp: number;
    maxHp: number;
    fireCooldown: number;
    orbitSign: number;
    orbitRadius: number;
    altOffset: number;
    diveTimer: number;
  }> = [];
  private nextPoliceId = 1;

  // Multiplayer state & visuals
  private remotePlayers: RemotePlayerView[] = [];
  private remoteEntries = new Map<
    string,
    {
      root: THREE.Group;
      charRig: CharacterRig;
      propMesh: THREE.Group | null;
      propKind: PropDisguiseKind | null;
      tagSprite: THREE.Sprite;
      tagKey: string;
      targetPos: THREE.Vector3;
      targetYaw: number;
      color: string;
    }
  >();
  private onRemoteHit: ((targetId: string, damage: number, weapon: string) => void) | null = null;
  private weaponLock: number | null = null;
  private myRole: 'fighter' | 'hunter' | 'prop' = 'fighter';
  private myPropDisguise: PropDisguiseKind | null = null;
  private localPropMesh: THREE.Group | null = null;
  private localPropKind: PropDisguiseKind | null = null;
  private stormMesh: THREE.Mesh | null = null;
  private stormState = { active: false, x: 0, z: 0, radius: 9000 };

  // Shared geometries for FX
  private sphereGeo = new THREE.SphereGeometry(1, 10, 8);
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private cylGeo = new THREE.CylinderGeometry(1, 1, 1, 8);

  // Input state
  private keys = new Set<string>();
  private mouseDown = false;
  private rightMouseDown = false;
  private pointerLocked = false;
  private freeLookActive = false;
  private manualLookTimer = 0;
  private camYaw = Math.PI;
  private camPitch = 0.24;
  private camSmoothPos = new THREE.Vector3(0, 10, 50);
  private camSmoothLook = new THREE.Vector3(0, 2, 20);
  private lastPointerX = 0;
  private lastPointerY = 0;
  private hasLastPointer = false;
  private nearbyInteractPrompt: string | null = null;

  // Bound event listeners
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseDownBound: (e: MouseEvent) => void;
  private onMouseUpBound: (e: MouseEvent) => void;
  private onMouseMoveBound: (e: MouseEvent) => void;
  private onContextMenuBound: (e: MouseEvent) => void;
  private onPointerLockChangeBound: () => void;
  private onPointerLockErrorBound: () => void;

  constructor(container: HTMLElement, onHudUpdate: (snap: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareGl();

    // Renderer setup with software WebGL guard
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    container.appendChild(this.renderer.domElement);

    // WebGL context loss safety
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    // Scene & Fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xcfe2f3);
    this.scene.fog = new THREE.FogExp2(0xd8e8f5, 0.000048);

    // Mandatory RoomEnvironment PMREM reflection map (even on software WebGL)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Camera (raised near plane improves depth precision so roads never Z-fight when looking down)
    this.camera = new THREE.PerspectiveCamera(
      62,
      (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
      0.8,
      36000
    );
    // Attach camera to scene so the 1st-person weapon viewmodel renders as a child of the camera
    this.fpWeaponGroup.position.set(0.48, -0.36, -1.26);
    this.fpWeaponGroup.visible = false;
    this.camera.add(this.fpWeaponGroup);
    this.scene.add(this.camera);

    // Warm/Cool 3-point outdoor daylight rig (1 shadow caster)
    const hemi = new THREE.HemisphereLight(0x8ec5fc, 0x6b705c, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff4df, 1.95);
    this.sunLight.position.set(160, 240, 120);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const d = 140;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 650;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x9bd2ff, 0.55);
    rimLight.position.set(-140, 90, -160);
    this.scene.add(rimLight);

    // Procedural Textures & World
    this.tex = createProceduralTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.world = buildWorld(this.tex);
    this.scene.add(this.world.root);

    // Player Character
    this.playerRig = buildCharacterModel(CHARACTERS[this.selectedCharacterIndex]);
    this.playerRig.root.position.copy(this.playerPos);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.scene.add(this.playerRig.root);
    this.equipWeapon(this.activeWeaponSlot);

    // Spawn ALL 8 cars (2x scaled!) in a wide showcase lineup on Freeway Island hub
    this.selectedCarIndex = 7;
    const carShadowGeo = new THREE.PlaneGeometry(8.8, 15.2);
    const bikeShadowGeo = new THREE.PlaneGeometry(2.6, 5.8);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.tex.contactShadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    const makeSpeedLabel = (label: string, colorHex: number, w = 6.8, h = 2.1): THREE.Mesh => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 80;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = 'rgba(11, 16, 23, 0.88)';
      ctx.fillRect(4, 4, 248, 72);
      ctx.strokeStyle = `#${colorHex.toString(16).padStart(6, '0')}`;
      ctx.lineWidth = 5;
      ctx.strokeRect(4, 4, 248, 72);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 38px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 128, 42);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide })
      );
    };

    CARS.forEach((carDef, i) => {
      const sx = -56 + i * 16;
      const sz = 14;
      const sy = this.world.groundHeightAt(sx, sz);
      const rig = buildCarModel(carDef);
      rig.root.position.set(sx, sy, sz);
      rig.root.rotation.y = 0;
      this.scene.add(rig.root);

      const shadow = new THREE.Mesh(carShadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(sx, sy + 0.24, sz);
      this.scene.add(shadow);

      const plaque = makeSpeedLabel(`${carDef.topSpeedMph} MPH`, carDef.accent, 6.8, 2.1);
      plaque.position.set(sx, 6.8, sz - 9.0);
      this.scene.add(plaque);

      this.carRigs.push(rig);
      this.carShadows.push(shadow);
      this.carStates.push({
        pos: new THREE.Vector3(sx, sy, sz),
        yaw: 0,
        speedMph: 0,
        velY: 0,
        grounded: true,
        steer: 0,
        crashed: false,
        pitch: 0,
        lastSlope: 0,
        squat: 0,
      });
    });

    // Spawn ALL 10 motorbikes (1500 - 2500 MPH) in a clean lineup behind the cars
    MOTORBIKES.forEach((bikeDef, i) => {
      const sx = -45 + i * 10;
      const sz = -22;
      const sy = this.world.groundHeightAt(sx, sz);
      const rig = buildBikeModel(bikeDef);
      rig.root.position.set(sx, sy, sz);
      rig.root.rotation.y = 0;
      this.scene.add(rig.root);

      const shadow = new THREE.Mesh(bikeShadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(sx, sy + 0.24, sz);
      this.scene.add(shadow);

      const plaque = makeSpeedLabel(`${bikeDef.topSpeedMph} MPH`, bikeDef.accent, 4.6, 1.45);
      plaque.position.set(sx, 4.4, sz - 4.0);
      this.scene.add(plaque);

      this.bikeRigs.push(rig);
      this.bikeShadows.push(shadow);
      this.bikeStates.push({
        pos: new THREE.Vector3(sx, sy, sz),
        yaw: 0,
        speedMph: 0,
        velY: 0,
        grounded: true,
        steer: 0,
        lean: 0,
        pitch: 0,
        lastSlope: 0,
        squat: 0,
      });
    });

    // Spawn ALL 5 ocean boats (1000 - 2000 MPH) floating between the islands
    BOATS.forEach((boatDef) => {
      const [bx, bz] = boatDef.spawnPos;
      const rig = buildBoatModel(boatDef);
      rig.root.position.set(bx, WATER_LEVEL, bz);
      rig.root.rotation.y = boatDef.yaw;
      this.scene.add(rig.root);
      this.boatRigs.push(rig);
      this.boatStates.push({
        pos: new THREE.Vector3(bx, WATER_LEVEL, bz),
        yaw: boatDef.yaw,
        speedMph: 0,
        steer: 0,
        roll: 0,
        pitch: 0,
        wakeTimer: 0,
      });
    });

    // Build all flyable airplanes & helicopters parked at Airport Island!
    this.world.aircraftSpawns.forEach((sp) => {
      const rig = buildAircraftModel(AIRCRAFT[sp.defIndex]);
      rig.root.position.set(sp.x, sp.y, sp.z);
      rig.root.rotation.y = sp.yaw;
      this.scene.add(rig.root);
      this.aircraftRigs.push(rig);
      this.aircraftStates.push({
        pos: new THREE.Vector3(sp.x, sp.y, sp.z),
        yaw: sp.yaw,
        pitch: 0,
        roll: 0,
        speedMph: 0,
        grounded: true,
        velY: 0,
        pilotless: false,
        smokeTimer: 0,
        crashed: false,
      });
    });

    // Populate City & Airport with 100x instanced traffic cars (18,000) & pedestrians (26,000)
    this.spawnNpcTraffic();
    this.spawnNpcPeople();
    this.spawnAmbientHelicopters();

    // Grappling hook 3D cable & anchor claw (toggled visible while grappling)
    this.grappleLine = new THREE.Mesh(
      this.cylGeo,
      new THREE.MeshBasicMaterial({ color: 0xfacc15 })
    );
    this.grappleLine.visible = false;
    this.grappleLine.frustumCulled = false;
    this.scene.add(this.grappleLine);

    this.grappleAnchor = new THREE.Mesh(
      this.sphereGeo,
      new THREE.MeshBasicMaterial({ color: 0xfde047 })
    );
    this.grappleAnchor.scale.setScalar(0.55);
    this.grappleAnchor.visible = false;
    this.scene.add(this.grappleAnchor);

    // 3D Parachute canopy & suspension cords (visible when bailing out midair!)
    const canopyGeo = new THREE.SphereGeometry(4.4, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      roughness: 0.72,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.position.y = 4.6;
    canopy.scale.set(1.15, 0.72, 1.0);
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(4.45, 16, 8, 0, Math.PI * 2, 0.14, 0.42), stripeMat);
    stripe.position.y = 4.6;
    stripe.scale.set(1.15, 0.72, 1.0);
    this.parachuteGroup.add(canopy, stripe);

    const cordMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
    for (const [cx, cz] of [
      [-3.8, -2.1],
      [3.8, -2.1],
      [-3.8, 2.1],
      [3.8, 2.1],
    ]) {
      const start = new THREE.Vector3(cx * 0.12, 1.85, cz * 0.12);
      const end = new THREE.Vector3(cx, 5.2, cz);
      const dirVec = end.clone().sub(start);
      const len = dirVec.length();
      const cord = new THREE.Mesh(this.cylGeo, cordMat);
      cord.scale.set(0.035, len, 0.035);
      cord.position.copy(start).addScaledVector(dirVec, 0.5);
      cord.quaternion.setFromUnitVectors(_up, dirVec.normalize());
      this.parachuteGroup.add(cord);
    }
    this.parachuteGroup.visible = false;
    this.scene.add(this.parachuteGroup);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.onResizeBound = this.handleResize.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.onPointerLockChangeBound = () => {
      const locked = document.pointerLockElement === this.renderer.domElement;
      this.pointerLocked = locked;
      if (!locked) {
        this.freeLookActive = false;
      }
      this.hasLastPointer = false;
    };
    this.onPointerLockErrorBound = () => {
      this.pointerLocked = false;
      // Keep freeLookActive true so sandboxed iframes still get click-to-look without holding right click
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenuBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    document.addEventListener('pointerlockerror', this.onPointerLockErrorBound);

    // Initial HUD snapshot & start loop
    this.pushHudSnapshot();
    this.lastTime = performance.now();
    this.tick();
  }

  // Public API for React UI
  public startGame() {
    this.started = true;
    this.dead = false;
    this.deathCause = null;
    this.deathLocation = '';
    this.deathAnimTimer = 0;
    this.clearDeathMarker();
    this.hp = this.maxHp;
    this.sound.unlock();
    this.pushHudSnapshot();
  }

  public skipDeathAnim() {
    if (!this.dead) return;
    this.deathAnimTimer = 0;
    this.pushHudSnapshot();
  }

  private clearDeathMarker() {
    if (this.deathMarkerGroup) {
      this.scene.remove(this.deathMarkerGroup);
      this.deathMarkerGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mat = mesh.material as THREE.Material;
          mat.dispose();
        }
      });
      this.deathMarkerGroup = null;
    }
  }

  private spawnDeathMarker(pos: THREE.Vector3) {
    this.clearDeathMarker();
    const g = new THREE.Group();
    const baseY = this.world.isWaterAt(pos.x, pos.z)
      ? WATER_LEVEL + 0.35
      : Math.max(pos.y, this.world.groundHeightAt(pos.x, pos.z)) + 0.25;
    g.position.set(pos.x, baseY, pos.z);

    const beamGeo = new THREE.CylinderGeometry(0.45, 1.3, 180, 14, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = 90;
    g.add(beam);

    const ringGeo = new THREE.RingGeometry(4.0, 5.4, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfb7185,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.name = 'death_ring';
    g.add(ring);

    const innerGeo = new THREE.RingGeometry(1.6, 2.6, 28);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xfef2f2,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.position.y = 0.08;
    inner.name = 'death_inner';
    g.add(inner);

    this.scene.add(g);
    this.deathMarkerGroup = g;
  }

  private describeLocation(pos: THREE.Vector3): string {
    const x = Math.round(pos.x);
    const z = Math.round(pos.z);
    const alt = Math.round(Math.max(0, pos.y));
    let label = '';
    if (this.world.isWaterAt(pos.x, pos.z)) {
      label = 'Open Ocean';
      if (z < -2400 && x > 2000) label = 'Ocean between Baseplate & City';
      else if (z < -2400 && x < -2000) label = 'Ocean between Baseplate & Desert';
      else if (z > 2400 && x > 2000) label = 'Ocean between Airport & City';
      else if (z > 2400 && x < -2000) label = 'Ocean between Airport & Desert';
    } else if (Math.abs(Math.hypot(x, z) - WORLD_RING_RADIUS) <= ROAD_WIDTH) {
      label = 'Ring Highway Freeway';
    } else if (x * x + z * z <= 425 * 425) {
      label = 'Freeway Island — Central Hub';
    } else if (Math.abs(x) <= ROAD_WIDTH / 2 + 2 && Math.abs(z) <= 5900 && Math.abs(z) > 425) {
      label = z < 0 ? 'North Freeway Expressway' : 'South Freeway Expressway';
    } else if (Math.abs(z) <= ROAD_WIDTH / 2 + 2 && Math.abs(x) <= 5900 && Math.abs(x) > 425) {
      label = x > 0 ? 'East Freeway Expressway' : 'West Freeway Expressway';
    } else if (z < -3500 && Math.abs(x) < 2600) {
      label = 'Baseplate Island — Stunt Course';
    } else if (z > 3900 && Math.abs(x) < 3400) {
      label = Math.abs(z - 5300) < 420 ? 'Airport Island — Runways & Apron' : 'Airport Island — Outer Grounds';
    } else if (x > 3400 && Math.abs(z) < 2600) {
      label = alt > 24 ? `City Island — Rooftop (${Math.round(alt * 3.28)} ft)` : 'City Island — Downtown Streets';
    } else if (x < -3400 && Math.abs(z) < 2600) {
      const dVillage = Math.hypot(x - DESERT_VILLAGE_CENTER[0], z - DESERT_VILLAGE_CENTER[1]);
      label = dVillage < 210 ? 'Desert Island — Desert Village' : 'Desert Island — Red Rock Canyon';
    } else if (x <= -4500 && z <= -4500) {
      label = 'Glacier Island — Arctic Peaks';
    } else if (x >= 4500 && z <= -4500) {
      label = 'Volcano Island — Magma Caldera';
    } else if (x <= -4500 && z >= 4500) {
      label = 'Jungle Island — Lost Temple';
    } else if (x >= 4500 && z >= 4500) {
      label = 'Cyber Island — Neon Grid';
    } else {
      label = 'Freeway Bridge';
    }
    return `${label} (${x}, ${z})`;
  }

  public respawnPlayer(atHub = false) {
    const targetZone: ZoneId = atHub ? 'freeway' : this.zone;
    const z = ZONES.find((item) => item.id === targetZone) ?? ZONES[0];
    const [sx, , sz] = z.spawn;

    this.dead = false;
    this.deathCause = null;
    this.deathLocation = '';
    this.deathAnimTimer = 0;
    this.clearDeathMarker();
    this.hp = this.maxHp;
    this.damageFlash = 0;
    this.screenShake = 0;
    this.boostTimer = 0;
    this.shieldTimer = 2.0; // Brief spawn protection
    this.inWater = false;
    this.sinking = false;
    this.wantedKills = 0;
    this.wantedStars = 0;
    this.wantedDecayTimer = 0;
    this.clearPoliceUnits();
    this.keys.clear();
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.freeLookActive = false;
    this.stopGrapple(false);
    this.stowParachute();

    // Put player cleanly back on foot at zone spawn
    this.mode = 'foot';
    this.activeCarIndex = -1;
    this.activeBikeIndex = -1;
    this.activeBoatIndex = -1;
    this.activeAircraftIndex = -1;
    this.zone = targetZone;

    this.playerPos.set(sx, this.world.groundHeightAt(sx, sz), sz);
    this.playerVel.set(0, 0, 0);
    this.playerYaw = z.yaw;
    this.playerGrounded = true;
    this.playerRig.root.position.copy(this.playerPos);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.root.visible = !this.firstPerson;
    this.fpWeaponGroup.visible = this.firstPerson;
    this.camYaw = z.yaw + Math.PI;
    this.camPitch = 0.14;
    this.manualLookTimer = 0;

    this.sound.unlock();
    this.sound.playTeleport();
    this.setKillFeed(`Respawned at ${z.name}`);
    this.pushHudSnapshot();
  }

  private applyPlayerDamage(amount: number, cause: string, bypassShield = false) {
    if (this.dead) return;
    if (!bypassShield && this.shieldTimer > 0) {
      this.setKillFeed('Energy Shield Absorbed Impact!');
      this.damageFlash = Math.max(this.damageFlash, 0.25);
      return;
    }
    this.hp = Math.max(0, this.hp - amount);
    this.damageFlash = Math.max(this.damageFlash, Math.min(1, 0.45 + amount / 100));
    if (this.hp <= 0) {
      this.dead = true;
      this.deathCause = cause;
      this.deathPos.copy(this.getActivePosition());
      this.deathLocation = this.describeLocation(this.deathPos);
      this.deathAnimTimer = this.deathAnimDuration;
      this.deathHudTick = 0;
      this.spawnDeathMarker(this.deathPos);
      this.keys.clear();
      this.mouseDown = false;
      this.rightMouseDown = false;
      this.freeLookActive = false;
      this.stopGrapple(false);
      this.stowParachute();
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
      this.sound.updateEngine(false, 0, false);
      this.pushHudSnapshot();
    }
  }

  private triggerOceanSink(cause: string, pos: THREE.Vector3) {
    if (this.dead) return;
    this.inWater = true;
    this.sinking = true;
    this.spawnBurst(pos, 0xe0f2fe, 22, 16);
    this.sound.playExplosion(0.6);
    this.screenShake = Math.max(this.screenShake, 0.9);
    this.setKillFeed(cause);
    this.applyPlayerDamage(this.maxHp, cause, true);
  }

  public setMuted(muted: boolean) {
    this.sound.setMuted(muted);
    this.pushHudSnapshot();
  }

  public toggleFirstPerson() {
    this.firstPerson = !this.firstPerson;
    this.playerRig.root.visible = this.mode === 'foot' && !this.firstPerson;
    this.fpWeaponGroup.visible = this.firstPerson && this.mode === 'foot';
    if (this.firstPerson) {
      if (this.mode === 'foot') {
        this.camPitch = THREE.MathUtils.clamp(this.camPitch, -1.25, 1.25);
        this.playerYaw = Math.atan2(-Math.sin(this.camYaw), -Math.cos(this.camYaw));
      } else {
        this.camPitch = 0.04;
      }
      this.setKillFeed('1st Person View');
    } else {
      this.camPitch = THREE.MathUtils.clamp(this.camPitch, -0.58, 0.95);
      this.setKillFeed('3rd Person View');
    }
    this.sound.playCycle();
    this.pushHudSnapshot();
  }

  public selectCharacter(index: number) {
    const safe = ((index % CHARACTERS.length) + CHARACTERS.length) % CHARACTERS.length;
    this.selectedCharacterIndex = safe;
    const prevPos = this.playerRig.root.position.clone();
    const prevYaw = this.playerRig.root.rotation.y;
    const prevVisible = this.playerRig.root.visible;
    this.scene.remove(this.playerRig.root);
    this.playerRig = buildCharacterModel(CHARACTERS[safe]);
    this.playerRig.root.position.copy(prevPos);
    this.playerRig.root.rotation.y = prevYaw;
    this.playerRig.root.visible = prevVisible;
    this.scene.add(this.playerRig.root);
    this.equipWeapon(this.activeWeaponSlot);
    this.sound.playCycle();
    this.setKillFeed(`Character: ${CHARACTERS[safe].name}`);
    this.pushHudSnapshot();
  }

  public selectCar(index: number, enterImmediately = true) {
    if (this.dead) return;
    const safe = ((index % CARS.length) + CARS.length) % CARS.length;
    this.selectedCarIndex = safe;
    const st = this.carStates[safe];
    const rig = this.carRigs[safe];
    const shadow = this.carShadows[safe];

    if (enterImmediately) {
      const originPos = this.getActivePosition();
      const originYaw = this.getActiveYaw();
      const overWater = this.world.isWaterAt(originPos.x, originPos.z);
      const tx = overWater ? 0 : originPos.x;
      const tz = overWater ? 42 : originPos.z;
      if (this.mode !== 'foot' || overWater || originPos.distanceTo(st.pos) > 75) {
        st.pos.set(tx, this.world.groundHeightAt(tx, tz), tz);
        st.yaw = overWater ? Math.PI : originYaw;
        st.speedMph = 0;
        st.velY = 0;
        st.pitch = 0;
        st.lastSlope = 0;
        st.squat = 0;
        rig.root.position.copy(st.pos);
        rig.root.rotation.y = st.yaw;
        shadow.position.set(st.pos.x, st.pos.y + 0.24, st.pos.z);
      }
      st.crashed = false;
      rig.body.rotation.set(0, 0, 0);
      this.stopGrapple(false);
      this.stowParachute();
      this.exitAircraftInternal();
      this.activeBikeIndex = -1;
      this.activeBoatIndex = -1;
      this.activeCarIndex = safe;
      this.mode = 'car';
      this.inWater = false;
      this.playerRig.root.visible = false;
      this.fpWeaponGroup.visible = false;
      this.camYaw = st.yaw + Math.PI;
    }

    this.sound.playTeleport();
    this.setKillFeed(`${CARS[safe].name} (${CARS[safe].topSpeedMph} MPH)`);
    this.pushHudSnapshot();
  }

  public selectBike(index: number, enterImmediately = true) {
    if (this.dead) return;
    const safe = ((index % MOTORBIKES.length) + MOTORBIKES.length) % MOTORBIKES.length;
    this.selectedBikeIndex = safe;
    const st = this.bikeStates[safe];
    const rig = this.bikeRigs[safe];
    const shadow = this.bikeShadows[safe];

    if (enterImmediately) {
      const originPos = this.getActivePosition();
      const originYaw = this.getActiveYaw();
      const overWater = this.world.isWaterAt(originPos.x, originPos.z);
      const tx = overWater ? 0 : originPos.x;
      const tz = overWater ? 42 : originPos.z;
      if (this.mode !== 'foot' || overWater || originPos.distanceTo(st.pos) > 75) {
        st.pos.set(tx, this.world.groundHeightAt(tx, tz), tz);
        st.yaw = overWater ? Math.PI : originYaw;
        st.speedMph = 0;
        st.velY = 0;
        st.pitch = 0;
        st.lean = 0;
        st.lastSlope = 0;
        st.squat = 0;
        rig.root.position.copy(st.pos);
        rig.root.rotation.y = st.yaw;
        shadow.position.set(st.pos.x, st.pos.y + 0.24, st.pos.z);
      }
      this.stopGrapple(false);
      this.stowParachute();
      this.exitAircraftInternal();
      this.activeCarIndex = -1;
      this.activeBoatIndex = -1;
      this.activeBikeIndex = safe;
      this.mode = 'bike';
      this.inWater = false;
      this.playerRig.root.visible = false;
      this.fpWeaponGroup.visible = false;
      this.camYaw = st.yaw + Math.PI;
    }

    this.sound.playTeleport();
    this.setKillFeed(`${MOTORBIKES[safe].name} (${MOTORBIKES[safe].topSpeedMph} MPH)`);
    this.pushHudSnapshot();
  }

  public selectBoat(index: number, enterImmediately = true) {
    if (this.dead) return;
    const safe = ((index % BOATS.length) + BOATS.length) % BOATS.length;
    this.selectedBoatIndex = safe;
    const def = BOATS[safe];
    const st = this.boatStates[safe];
    const rig = this.boatRigs[safe];

    if (enterImmediately) {
      if (this.mode === 'foot' && this.world.isWaterAt(this.playerPos.x, this.playerPos.z)) {
        st.pos.set(this.playerPos.x, WATER_LEVEL, this.playerPos.z);
        st.yaw = this.playerYaw;
      } else if (!this.world.isWaterAt(st.pos.x, st.pos.z)) {
        st.pos.set(def.spawnPos[0], WATER_LEVEL, def.spawnPos[1]);
        st.yaw = def.yaw;
      } else {
        st.pos.y = WATER_LEVEL;
      }
      st.speedMph = 0;
      st.steer = 0;
      st.roll = 0;
      st.pitch = 0;
      rig.root.position.copy(st.pos);
      rig.root.rotation.set(0, st.yaw, 0);

      this.stopGrapple(false);
      this.stowParachute();
      this.exitAircraftInternal();
      this.activeCarIndex = -1;
      this.activeBikeIndex = -1;
      this.activeBoatIndex = safe;
      this.mode = 'boat';
      this.inWater = true;
      this.playerRig.root.visible = false;
      this.fpWeaponGroup.visible = false;
      this.camYaw = st.yaw + Math.PI;
    }

    this.sound.playTeleport();
    this.setKillFeed(`${def.name} (${def.topSpeedMph} MPH)`);
    this.pushHudSnapshot();
  }

  public summonAndEnterAircraft(index: number) {
    if (this.dead) return;
    const safe = ((index % AIRCRAFT.length) + AIRCRAFT.length) % AIRCRAFT.length;
    this.selectedAircraftIndex = safe;
    this.activeAircraftIndex = safe;
    this.activeCarIndex = -1;
    this.activeBikeIndex = -1;
    this.activeBoatIndex = -1;
    const def = AIRCRAFT[safe];
    const st = this.aircraftStates[safe];
    const isHeli = def.kind === 'helicopter';

    if (isHeli) {
      if (st.grounded || st.pilotless || st.crashed) {
        const sp = this.world.aircraftSpawns[safe];
        st.pos.set(sp.x, sp.y, sp.z);
        st.yaw = sp.yaw;
        st.pitch = 0;
        st.roll = 0;
        st.speedMph = 0;
        st.grounded = true;
        st.velY = 0;
        st.pilotless = false;
        st.smokeTimer = 0;
        st.crashed = false;
      }
    } else if (st.grounded || st.pos.y < 6 || st.pilotless || st.crashed) {
      st.pos.set(-2050, 0, AIRPORT_RUNWAY_ZS[safe % AIRPORT_RUNWAY_ZS.length]);
      st.yaw = Math.PI / 2;
      st.pitch = 0;
      st.roll = 0;
      st.speedMph = 0;
      st.grounded = true;
      st.velY = 0;
      st.pilotless = false;
      st.smokeTimer = 0;
      st.crashed = false;
    }
    this.stopGrapple(false);
    this.stowParachute();
    this.mode = 'aircraft';
    this.inWater = false;
    this.zone = 'airport';
    this.playerRig.root.visible = false;
    this.fpWeaponGroup.visible = false;
    this.camYaw = st.yaw + Math.PI;
    this.sound.playTeleport();
    this.setKillFeed(
      isHeli
        ? `${def.name} · Hold Space to lift off vertically (VTOL)`
        : `${def.name} · Hold W for run-up (Takeoff ${def.takeoffSpeedMph} MPH)`
    );
    this.pushHudSnapshot();
  }

  public teleportToZone(zoneId: ZoneId) {
    if (this.dead) return;
    const z = ZONES.find((item) => item.id === zoneId);
    if (!z) return;
    this.stopGrapple(false);
    this.stowParachute();
    this.sound.unlock();
    this.sound.playTeleport();
    this.zone = zoneId;
    const [sx, sy, sz] = z.spawn;

    if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
      const st = this.aircraftStates[this.activeAircraftIndex];
      st.pos.set(sx, Math.max(85, sy + 85), sz);
      st.yaw = z.yaw;
      st.pitch = 0;
      st.roll = 0;
      st.speedMph = Math.max(320, st.speedMph);
      st.grounded = false;
      st.crashed = false;
    } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
      const st = this.carStates[this.activeCarIndex];
      st.pos.set(sx, this.world.groundHeightAt(sx, sz), sz);
      st.yaw = z.yaw;
      st.speedMph = 0;
      st.velY = 0;
      st.crashed = false;
      this.carRigs[this.activeCarIndex].body.rotation.set(0, 0, 0);
      this.carRigs[this.activeCarIndex].root.position.copy(st.pos);
      this.carRigs[this.activeCarIndex].root.rotation.y = st.yaw;
      this.carShadows[this.activeCarIndex].position.set(sx, st.pos.y + 0.24, sz);
    } else if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
      const st = this.bikeStates[this.activeBikeIndex];
      st.pos.set(sx, this.world.groundHeightAt(sx, sz), sz);
      st.yaw = z.yaw;
      st.speedMph = 0;
      st.velY = 0;
      this.bikeRigs[this.activeBikeIndex].root.position.copy(st.pos);
      this.bikeRigs[this.activeBikeIndex].root.rotation.y = st.yaw;
      this.bikeShadows[this.activeBikeIndex].position.set(sx, st.pos.y + 0.24, sz);
    } else {
      if (this.mode === 'boat') {
        this.mode = 'foot';
        this.activeBoatIndex = -1;
        this.playerRig.root.visible = !this.firstPerson;
        this.fpWeaponGroup.visible = this.firstPerson;
      }
      this.playerPos.set(sx, this.world.groundHeightAt(sx, sz), sz);
      this.playerVel.set(0, 0, 0);
      this.playerYaw = z.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.rotation.y = this.playerYaw;
    }

    this.inWater = false;
    this.camYaw = z.yaw + Math.PI;
    this.setKillFeed(`Teleported to ${z.name}`);
    this.pushHudSnapshot();
  }

  public equipWeapon(slot: number) {
    const requested = Math.max(1, Math.min(9, slot));
    const clamped = this.weaponLock !== null ? this.weaponLock : requested;
    this.activeWeaponSlot = clamped;
    const def = WEAPONS[clamped - 1];
    if (this.currentWeaponMesh) {
      this.playerRig.weaponMount.remove(this.currentWeaponMesh);
    }
    this.currentWeaponMesh = buildWeaponViewModel(def.id);
    this.playerRig.weaponMount.add(this.currentWeaponMesh);

    if (this.fpWeaponMesh) {
      this.fpWeaponGroup.remove(this.fpWeaponMesh);
    }
    this.fpWeaponMesh = buildWeaponViewModel(def.id);
    // Rotate 180 deg so barrel built along +Z points away from camera along -Z
    this.fpWeaponMesh.rotation.y = Math.PI;
    this.fpWeaponMesh.scale.setScalar(1.12);
    this.fpWeaponGroup.add(this.fpWeaponMesh);

    this.sound.playCycle();
    this.pushHudSnapshot();
  }

  public cycleUtility(dir = 1) {
    this.activeUtilityIndex = (this.activeUtilityIndex + dir + UTILITIES.length) % UTILITIES.length;
    this.sound.playCycle();
    this.setKillFeed(`Utility: ${UTILITIES[this.activeUtilityIndex].name}`);
    this.pushHudSnapshot();
  }

  public triggerUtility() {
    if (this.dead) return;
    const idx = this.activeUtilityIndex;
    const util = UTILITIES[idx];
    if (this.utilityCooldowns[idx] > 0) return;
    this.utilityCooldowns[idx] = util.cooldown;
    this.sound.playUtility();

    const origin = this.getActivePosition();
    switch (util.id) {
      case 'speed_surge':
        this.boostTimer = 5.0;
        this.setKillFeed('Speed Surge Activated');
        this.spawnBurst(origin, 0xf59e0b, 14, 14);
        break;
      case 'medkit':
        this.hp = Math.min(this.maxHp, this.hp + 60);
        this.setKillFeed('Medkit +60 HP');
        this.spawnBurst(origin, 0x10b981, 12, 8);
        break;
      case 'jump_pack':
        if (this.mode === 'foot') {
          this.playerVel.y = 32;
          this.playerGrounded = false;
        } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
          this.carStates[this.activeCarIndex].velY = 28;
          this.carStates[this.activeCarIndex].grounded = false;
        } else if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
          this.bikeStates[this.activeBikeIndex].velY = 30;
          this.bikeStates[this.activeBikeIndex].grounded = false;
        } else if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
          this.aircraftStates[this.activeAircraftIndex].pos.y += 28;
        }
        this.spawnBurst(origin, 0x38bdf8, 16, 12);
        this.setKillFeed('Jump Pack Engaged');
        break;
      case 'shield_dome':
        this.shieldTimer = 6.0;
        this.setKillFeed('Energy Shield Active');
        break;
      case 'emp_blast':
        this.createExplosion(origin, 48, 220, 0x8b5cf6, 1.4);
        this.setKillFeed('EMP Shockwave!');
        break;
      case 'target_flare': {
        const yaw = this.getActiveYaw();
        this.setKillFeed('Airstrike Incoming!');
        for (let i = 0; i < 5; i++) {
          const dist = 28 + i * 18;
          const bx = origin.x + Math.sin(yaw) * dist + (Math.random() - 0.5) * 14;
          const bz = origin.z + Math.cos(yaw) * dist + (Math.random() - 0.5) * 14;
          const mesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: 0xef4444 }));
          mesh.scale.set(0.8, 1.6, 0.8);
          mesh.position.set(bx, 110 + i * 16, bz);
          this.scene.add(mesh);
          this.projectiles.push({
            mesh,
            vel: new THREE.Vector3(0, -18, 0),
            life: 6,
            maxLife: 6,
            damage: 200,
            radius: 1.5,
            gravity: 48,
            kind: 'bomb',
            splashRadius: 24,
            color: 0xef4444,
          });
        }
        break;
      }
      case 'grappling_hook': {
        if (this.grappleActive) {
          this.stopGrapple(false);
          this.utilityCooldowns[idx] = 0.25;
          break;
        }
        this.fireGrapple(idx);
        break;
      }
    }
    this.pushHudSnapshot();
  }

  private fireGrapple(utilIndex: number) {
    const camPos = this.camera.position;
    const dir = _fwd;
    this.camera.getWorldDirection(dir).normalize();
    const maxRange = 260;

    // 1. Check buildings / skyscrapers / hangars / mesas / blocks
    let bestDist = this.raycastObstacles(camPos, dir, maxRange);
    let found = bestDist < maxRange;

    // 2. Also allow grappling onto the ground/road ahead if aiming downward
    if (!found && dir.y < -0.05) {
      const tGround = -camPos.y / dir.y;
      if (tGround > 4 && tGround < maxRange) {
        bestDist = tGround;
        found = true;
      }
    }

    if (!found) {
      this.utilityCooldowns[utilIndex] = 0.15;
      this.setKillFeed('Aim at a building or road to grapple');
      return;
    }

    this.grappleTarget.copy(camPos).addScaledVector(dir, bestDist);
    this.grappleActive = true;
    this.grappleTimer = 1.65;
    this.grappleAnchor.position.copy(this.grappleTarget);
    this.grappleAnchor.visible = true;
    this.grappleLine.visible = true;
    this.playerGrounded = false;
    this.spawnBurst(this.grappleTarget, 0xfacc15, 8, 10);
    this.sound.playJump();
    this.setKillFeed('Grappled! Press Space to release');
  }

  private stopGrapple(withBoost = true) {
    this.grappleActive = false;
    this.grappleTimer = 0;
    this.grappleLine.visible = false;
    this.grappleAnchor.visible = false;
    if (withBoost && this.mode === 'foot') {
      this.playerVel.y = Math.max(this.playerVel.y, 16);
    }
  }

  private obstacleRadiusAtY(o: ObstacleBox, y: number): number {
    const r0 = o.radius ?? 0;
    const r1 = o.topRadius ?? r0;
    const minY = o.minY ?? 0;
    const h = Math.max(0.001, o.topY - minY);
    const t = THREE.MathUtils.clamp((y - minY) / h, 0, 1);
    return r0 + (r1 - r0) * t;
  }

  private roofSurfaceAt(x: number, z: number, currentY: number): number {
    let bestY = this.world.groundHeightAt(x, z);
    for (const o of this.world.obstacles) {
      if (o.topY > currentY + 1.8) continue;
      if (o.shape === 'cylinder' && o.cx !== undefined && o.cz !== undefined) {
        const topR = (o.topRadius ?? o.radius ?? 0) + 0.6;
        const dx = x - o.cx;
        const dz = z - o.cz;
        if (dx * dx + dz * dz <= topR * topR) {
          if (o.topY > bestY) bestY = o.topY;
        }
      } else if (x >= o.minX - 0.6 && x <= o.maxX + 0.6 && z >= o.minZ - 0.6 && z <= o.maxZ + 0.6) {
        if (o.topY > bestY) bestY = o.topY;
      }
    }
    return bestY;
  }

  private stowParachute() {
    this.parachuteActive = false;
    this.freefallingFromAir = false;
    this.parachuteGroup.visible = false;
  }

  public toggleEnterExitVehicle() {
    if (this.dead) return;
    if (this.mode === 'car' && this.activeCarIndex >= 0) {
      const st = this.carStates[this.activeCarIndex];
      this.mode = 'foot';
      this.stowParachute();
      const ex = st.pos.x + Math.cos(st.yaw) * 6.8;
      const ez = st.pos.z - Math.sin(st.yaw) * 6.8;
      this.playerPos.set(ex, this.world.groundHeightAt(ex, ez), ez);
      this.playerYaw = st.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.visible = !this.firstPerson;
      this.fpWeaponGroup.visible = this.firstPerson;
      this.activeCarIndex = -1;
      this.sound.playCycle();
      this.pushHudSnapshot();
      return;
    }

    if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
      const st = this.bikeStates[this.activeBikeIndex];
      this.mode = 'foot';
      this.stowParachute();
      const ex = st.pos.x + Math.cos(st.yaw) * 3.4;
      const ez = st.pos.z - Math.sin(st.yaw) * 3.4;
      this.playerPos.set(ex, this.world.groundHeightAt(ex, ez), ez);
      this.playerYaw = st.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.visible = !this.firstPerson;
      this.fpWeaponGroup.visible = this.firstPerson;
      this.activeBikeIndex = -1;
      this.sound.playCycle();
      this.pushHudSnapshot();
      return;
    }

    if (this.mode === 'boat' && this.activeBoatIndex >= 0) {
      const boatIdx = this.activeBoatIndex;
      const st = this.boatStates[boatIdx];
      this.mode = 'foot';
      this.stowParachute();
      // Search around the boat for the closest dry land so exiting near a shore places you on land
      let ex = st.pos.x + Math.cos(st.yaw) * 5.2;
      let ez = st.pos.z - Math.sin(st.yaw) * 5.2;
      let foundLand = !this.world.isWaterAt(ex, ez);
      if (!foundLand) {
        const radii = [5, 10, 16, 24, 34, 46, 60];
        const dirs = 16;
        outer: for (const rad of radii) {
          for (let d = 0; d < dirs; d++) {
            const ang = st.yaw + (d / dirs) * Math.PI * 2;
            const tx = st.pos.x + Math.cos(ang) * rad;
            const tz = st.pos.z + Math.sin(ang) * rad;
            if (!this.world.isWaterAt(tx, tz)) {
              ex = tx;
              ez = tz;
              foundLand = true;
              break outer;
            }
          }
        }
      }
      if (foundLand) {
        const landPos = new THREE.Vector3(ex, this.world.groundHeightAt(ex, ez), ez);
        this.resolveObstacles(landPos, 1.4);
        landPos.y = this.world.groundHeightAt(landPos.x, landPos.z);
        this.playerPos.copy(landPos);
        this.inWater = false;
        this.playerGrounded = true;
        this.playerVel.set(0, 0, 0);
        this.setKillFeed(`Stepped ashore from ${BOATS[boatIdx].name}`);
      } else {
        this.playerPos.set(ex, WATER_LEVEL - 1.1, ez);
      }
      this.playerYaw = st.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.visible = !this.firstPerson;
      this.fpWeaponGroup.visible = this.firstPerson;
      this.activeBoatIndex = -1;
      this.sound.playCycle();
      this.pushHudSnapshot();
      return;
    }

    if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
      const st = this.aircraftStates[this.activeAircraftIndex];
      const gY = this.roofSurfaceAt(st.pos.x, st.pos.z, st.pos.y);
      const midair = !st.grounded && st.pos.y > gY + 6;
      const rightX = Math.cos(st.yaw);
      const rightZ = -Math.sin(st.yaw);
      const exitX = st.pos.x + rightX * 8;
      const exitZ = st.pos.z + rightZ * 8;
      const exitFloor = this.roofSurfaceAt(exitX, exitZ, st.pos.y);
      this.playerPos.set(
        exitX,
        midair ? Math.max(exitFloor, st.pos.y + 2.5) : exitFloor,
        exitZ
      );
      this.playerYaw = st.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.visible = !this.firstPerson;
      this.fpWeaponGroup.visible = this.firstPerson;
      this.mode = 'foot';

      if (midair) {
        st.pilotless = true;
        st.grounded = false;
        st.velY = Math.min(-6, -Math.sin(st.pitch) * st.speedMph * MPH_TO_WORLD_SPEED * 0.45);
        st.smokeTimer = 0;

        const ejectSpeed = Math.min(45, st.speedMph * MPH_TO_WORLD_SPEED * 0.25);
        this.playerVel.set(
          Math.sin(st.yaw) * ejectSpeed + rightX * 14,
          4,
          Math.cos(st.yaw) * ejectSpeed + rightZ * 14
        );
        this.playerGrounded = false;
        this.parachuteActive = true;
        this.freefallingFromAir = true;
        this.parachuteGroup.visible = true;
        this.parachuteGroup.position.copy(this.playerPos);
        this.sound.playParachute();
        this.setKillFeed('Bailed Out! Parachute Deployed (Space cut/re-open)');
      } else {
        this.playerVel.set(0, 0, 0);
        this.stowParachute();
        this.sound.playCycle();
      }

      this.activeAircraftIndex = -1;
      this.pushHudSnapshot();
      return;
    }

    // On foot: check nearest aircraft
    for (let i = 0; i < this.aircraftStates.length; i++) {
      const st = this.aircraftStates[i];
      if (this.playerPos.distanceTo(st.pos) < 16) {
        this.selectedAircraftIndex = i;
        this.activeAircraftIndex = i;
        this.mode = 'aircraft';
        this.playerRig.root.visible = false;
        this.fpWeaponGroup.visible = false;
        this.stopGrapple(false);
        this.stowParachute();
        st.pilotless = false;
        this.camYaw = st.yaw + Math.PI;
        this.sound.playTeleport();
        const def = AIRCRAFT[i];
        this.setKillFeed(
          def.kind === 'helicopter'
            ? `${def.name} · Hold Space to lift off vertically (VTOL)`
            : st.grounded
            ? `${def.name} · Hold W for run-up (Takeoff ${def.takeoffSpeedMph} MPH)`
            : `Entered ${def.name}`
        );
        this.pushHudSnapshot();
        return;
      }
    }

    // Check nearest boat
    for (let i = 0; i < this.boatStates.length; i++) {
      if (this.playerPos.distanceTo(this.boatStates[i].pos) < 18) {
        this.selectBoat(i, true);
        return;
      }
    }

    // Check nearest motorbike
    let bestBikeIdx = -1;
    let bestBikeDist = 9;
    for (let i = 0; i < this.bikeStates.length; i++) {
      const d = this.playerPos.distanceTo(this.bikeStates[i].pos);
      if (d < bestBikeDist) {
        bestBikeDist = d;
        bestBikeIdx = i;
      }
    }
    if (bestBikeIdx >= 0) {
      this.selectedBikeIndex = bestBikeIdx;
      this.activeBikeIndex = bestBikeIdx;
      this.mode = 'bike';
      this.playerRig.root.visible = false;
      this.fpWeaponGroup.visible = false;
      this.camYaw = this.bikeStates[bestBikeIdx].yaw + Math.PI;
      this.sound.playCycle();
      this.setKillFeed(`Riding ${MOTORBIKES[bestBikeIdx].name} (${MOTORBIKES[bestBikeIdx].topSpeedMph} MPH)`);
      this.pushHudSnapshot();
      return;
    }

    // Check nearest 2x car
    let bestIdx = -1;
    let bestDist = 15;
    for (let i = 0; i < this.carStates.length; i++) {
      const d = this.playerPos.distanceTo(this.carStates[i].pos);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      this.selectedCarIndex = bestIdx;
      this.activeCarIndex = bestIdx;
      this.mode = 'car';
      this.playerRig.root.visible = false;
      this.fpWeaponGroup.visible = false;
      this.camYaw = this.carStates[bestIdx].yaw + Math.PI;
      this.sound.playCycle();
      this.setKillFeed(`Driving ${CARS[bestIdx].name} (${CARS[bestIdx].topSpeedMph} MPH)`);
      this.pushHudSnapshot();
    }
  }

  public triggerAircraftAction(action: 'cannon' | 'bomb' | 'missile' | 'cluster' | 'napalm' | 'rocket' | 'laser') {
    if (this.mode !== 'aircraft' || this.activeAircraftIndex < 0) return;
    if (action === 'cannon') this.fireAircraftCannon();
    else if (action === 'bomb') this.dropAircraftBomb();
    else if (action === 'cluster') this.dropClusterBomb();
    else if (action === 'napalm') this.dropNapalmStrip();
    else if (action === 'rocket') this.fireRocketBarrage();
    else if (action === 'laser') this.fireAircraftLaser();
    else this.fireAircraftMissile();
  }

  private exitAircraftInternal() {
    this.activeAircraftIndex = -1;
  }

  private getActivePosition(): THREE.Vector3 {
    if (this.mode === 'car' && this.activeCarIndex >= 0) return this.carStates[this.activeCarIndex].pos;
    if (this.mode === 'bike' && this.activeBikeIndex >= 0) return this.bikeStates[this.activeBikeIndex].pos;
    if (this.mode === 'boat' && this.activeBoatIndex >= 0) return this.boatStates[this.activeBoatIndex].pos;
    if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
      return this.aircraftStates[this.activeAircraftIndex].pos;
    }
    return this.playerPos;
  }

  private getActiveYaw(): number {
    if (this.mode === 'car' && this.activeCarIndex >= 0) return this.carStates[this.activeCarIndex].yaw;
    if (this.mode === 'bike' && this.activeBikeIndex >= 0) return this.bikeStates[this.activeBikeIndex].yaw;
    if (this.mode === 'boat' && this.activeBoatIndex >= 0) return this.boatStates[this.activeBoatIndex].yaw;
    if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
      return this.aircraftStates[this.activeAircraftIndex].yaw;
    }
    return this.playerYaw;
  }

  private setKillFeed(msg: string) {
    this.killFeed = msg;
    this.killFeedTimer = 2.6;
  }

  // Event handlers
  private handleResize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private handleKeyDown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    const code = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
      e.preventDefault();
    }

    const wasDown = this.keys.has(code);
    this.keys.add(code);

    if (!this.started) return;
    if (this.dead) {
      if ((code === 'Space' || code === 'Enter') && !wasDown) {
        if (this.deathAnimTimer > 0 && this.deathAnimTimer < this.deathAnimDuration - 0.5) {
          this.skipDeathAnim();
        } else if (this.deathAnimTimer <= 0) {
          this.respawnPlayer(false);
        }
      }
      return;
    }
    this.sound.unlock();

    if (code === 'Escape') {
      this.freeLookActive = false;
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
      return;
    }

    // Shift scrolls/cycles through utilities!
    if ((code === 'ShiftLeft' || code === 'ShiftRight') && !wasDown) {
      this.cycleUtility(1);
    }

    // Slots 1-9 weapons
    if (code.startsWith('Digit') && !wasDown) {
      const n = parseInt(code.replace('Digit', ''), 10);
      if (n >= 1 && n <= 9) {
        this.equipWeapon(n);
      }
    }

    if (code === 'KeyE' && !wasDown) {
      this.toggleEnterExitVehicle();
    }
    // Utility triggered with 0 key (shifted/cycled with Shift!)
    if (code === 'Digit0' && !wasDown) {
      this.triggerUtility();
    }
    if (code === 'KeyC' && !wasDown) {
      this.selectCar(this.selectedCarIndex, true);
    }
    if (code === 'KeyK' && !wasDown) {
      this.selectBike(this.selectedBikeIndex, true);
    }
    if (code === 'KeyU' && !wasDown) {
      this.selectBoat(this.selectedBoatIndex, true);
    }
    if (code === 'KeyX' && !wasDown) {
      this.summonAndEnterAircraft(this.selectedAircraftIndex);
    }
    if (code === 'KeyB' && !wasDown && this.mode === 'aircraft') {
      this.dropAircraftBomb();
    }
    if (code === 'KeyG' && !wasDown && this.mode === 'aircraft') {
      this.dropClusterBomb();
    }
    if (code === 'KeyN' && !wasDown && this.mode === 'aircraft') {
      this.dropNapalmStrip();
    }
    if (code === 'KeyV' && !wasDown && this.mode === 'aircraft') {
      this.fireRocketBarrage();
    }
    if (code === 'KeyL' && !wasDown && this.mode === 'aircraft') {
      this.fireAircraftLaser();
    }
    if ((code === 'KeyM' || code === 'KeyR') && !wasDown && this.mode === 'aircraft') {
      this.fireAircraftMissile();
    }
    // Toggle 1st / 3rd person view with "-" key
    if ((code === 'Minus' || code === 'NumpadSubtract' || e.key === '-') && !wasDown) {
      e.preventDefault();
      this.toggleFirstPerson();
    }

    // Jump with Spacebar on foot (or detach mid-grapple, or toggle parachute while airborne!)
    if (code === 'Space' && !wasDown) {
      if (this.grappleActive) {
        this.stopGrapple(true);
        this.sound.playJump();
      } else if (this.mode === 'foot' && this.freefallingFromAir && !this.playerGrounded) {
        this.parachuteActive = !this.parachuteActive;
        this.parachuteGroup.visible = this.parachuteActive;
        if (this.parachuteActive) {
          this.sound.playParachute();
          this.setKillFeed('Parachute Re-Deployed');
        } else {
          this.setKillFeed('Parachute Cut — Freefalling!');
        }
        this.pushHudSnapshot();
      } else if (this.mode === 'foot' && this.playerGrounded) {
        this.playerVel.y = this.boostTimer > 0 ? 22 : 16.5;
        this.playerGrounded = false;
        this.sound.playJump();
      } else if (this.mode === 'car' && this.activeCarIndex >= 0 && this.carStates[this.activeCarIndex].grounded) {
        this.carStates[this.activeCarIndex].velY = 6.5;
        this.carStates[this.activeCarIndex].grounded = false;
        this.sound.playJump();
      } else if (this.mode === 'bike' && this.activeBikeIndex >= 0 && this.bikeStates[this.activeBikeIndex].grounded) {
        this.bikeStates[this.activeBikeIndex].velY = 7.8;
        this.bikeStates[this.activeBikeIndex].grounded = false;
        this.sound.playJump();
      }
    }
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent) {
    if (!this.started || this.dead) return;
    this.sound.unlock();
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.hasLastPointer = true;
    if (e.button === 0) {
      // Enable click-to-look (Pointer Lock with seamless free-look fallback if blocked)
      this.freeLookActive = true;
      if (document.pointerLockElement !== this.renderer.domElement) {
        try {
          const req = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
          if (req && typeof req.catch === 'function') {
            req.catch(() => {});
          }
        } catch {
          // Fallback freeLookActive handles mouse look cleanly
        }
      }
      this.mouseDown = true;
      if (this.mode === 'foot') this.fireCurrentWeapon();
      else if (this.mode === 'aircraft') this.fireAircraftCannon();
    } else if (e.button === 2) {
      this.rightMouseDown = true;
      if (this.mode === 'aircraft') this.dropAircraftBomb();
    }
  }

  private handleMouseUp(e: MouseEvent) {
    if (e.button === 0) this.mouseDown = false;
    if (e.button === 2) this.rightMouseDown = false;
  }

  private handleMouseMove(e: MouseEvent) {
    if (!this.started || this.dead) return;
    if (!this.pointerLocked && !this.freeLookActive && !this.rightMouseDown) {
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.hasLastPointer = true;
      return;
    }

    let dx = 0;
    let dy = 0;
    if (this.pointerLocked) {
      dx = e.movementX || 0;
      dy = e.movementY || 0;
    } else if (this.hasLastPointer) {
      dx = e.clientX - this.lastPointerX;
      dy = e.clientY - this.lastPointerY;
      // Ignore giant jumps when re-entering the viewport
      if (Math.abs(dx) > 120 || Math.abs(dy) > 120) {
        dx = 0;
        dy = 0;
      }
    }

    if (dx !== 0 || dy !== 0) {
      const sens = this.mode === 'foot' && this.rightMouseDown && this.activeWeaponSlot === 6 ? 0.0022 : 0.0048;
      this.camYaw -= dx * sens;
      const minPitch = this.firstPerson ? -1.25 : -0.58;
      const maxPitch = this.firstPerson ? 1.25 : 0.95;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * (sens * 0.8), minPitch, maxPitch);
      this.manualLookTimer = 1.8;
    }

    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.hasLastPointer = true;
  }

  // Weapon & Combat Logic
  private fireCurrentWeapon() {
    if (this.fireCooldown > 0) return;
    const def = WEAPONS[this.activeWeaponSlot - 1];
    this.fireCooldown = def.fireRate;
    this.sound.playWeapon(def.id);

    const origin = _v1.copy(this.playerPos).add(_v2.set(0, 1.65, 0));
    let dir: THREE.Vector3;

    // Aim precisely through center crosshair (3D camera direction including vertical pitch!)
    if (this.firstPerson || this.pointerLocked || this.freeLookActive || this.rightMouseDown || this.manualLookTimer > 0) {
      this.camera.getWorldDirection(_fwd).normalize();
      this.playerYaw = Math.atan2(_fwd.x, _fwd.z);
      this.playerRig.root.rotation.y = this.playerYaw;
      dir = _fwd;
      if ((this.firstPerson || this.rightMouseDown) && def.id !== 'fist') {
        origin.copy(this.camera.position).addScaledVector(dir, 1.4);
      } else {
        origin.addScaledVector(dir, 1.2);
      }
    } else {
      dir = _fwd.set(Math.sin(this.playerYaw), 0, Math.cos(this.playerYaw)).normalize();
      origin.addScaledVector(dir, 1.2);
    }

    switch (def.id) {
      case 'fist': {
        this.punchAnim = 0.25;
        this.spawnBurst(origin, 0xf59e0b, 6, 8);
        // Hit check in front of player (static targets, people, and traffic cars)
        for (const t of this.world.targets) {
          if (!t.alive) continue;
          if (origin.distanceTo(t.position) < t.radius + 4.8) {
            this.damageTarget(t, def.damage);
            this.spawnBurst(t.position, 0xfbbf24, 10, 10);
          }
        }
        const pHitR = (NPC_PED_RADIUS + 4.5) * (NPC_PED_RADIUS + 4.5);
        for (let i = 0; i < NPC_PED_COUNT; i++) {
          if (!this.npcPedAlive[i]) continue;
          const dx = this.npcPedX[i] - origin.x;
          const dz = this.npcPedZ[i] - origin.z;
          if (dx * dx + dz * dz < pHitR) {
            const dy = this.npcPedY[i] + 2.0 - origin.y;
            if (dx * dx + dy * dy + dz * dz < pHitR) {
              this.damageNpcPersonIdx(i, def.damage, 'KO Punch');
              this.spawnBurst(_v3.set(this.npcPedX[i], this.npcPedY[i] + 2.0, this.npcPedZ[i]), 0xfbbf24, 6, 9);
            }
          }
        }
        const cHitR = (NPC_CAR_RADIUS + 4.8) * (NPC_CAR_RADIUS + 4.8);
        for (let i = 0; i < NPC_CAR_COUNT; i++) {
          if (!this.npcCarAlive[i]) continue;
          const dx = this.npcCarX[i] - origin.x;
          const dz = this.npcCarZ[i] - origin.z;
          if (dx * dx + dz * dz < cHitR) {
            this.damageNpcCarIdx(i, def.damage, 'Smashed Car');
            this.spawnBurst(_v3.set(this.npcCarX[i], this.npcCarY[i] + 1.5, this.npcCarZ[i]), 0xfbbf24, 8, 10);
          }
        }
        break;
      }
      case 'pistol': {
        this.spawnProjectile(origin, dir, 130, def.damage, 0.22, 0xfef08a, 'bullet', 0, 2.2);
        this.screenShake = Math.max(this.screenShake, 0.1);
        break;
      }
      case 'rpg': {
        this.spawnProjectile(origin, dir, 68, def.damage, 0.45, 0xef4444, 'rpg', 2.0, 18);
        this.screenShake = Math.max(this.screenShake, 0.4);
        break;
      }
      case 'shotgun': {
        for (let i = 0; i < 7; i++) {
          const spread = _v3.set(
            dir.x + (Math.random() - 0.5) * 0.24,
            (Math.random() - 0.5) * 0.1,
            dir.z + (Math.random() - 0.5) * 0.24
          ).normalize();
          this.spawnProjectile(origin, spread, 105, def.damage, 0.18, 0xf97316, 'bullet', 0, 1.6);
        }
        this.screenShake = Math.max(this.screenShake, 0.3);
        break;
      }
      case 'grenade': {
        const launch = dir.clone().multiplyScalar(34);
        launch.y = THREE.MathUtils.clamp(dir.y * 34 + 9.5, 4, 28);
        const mesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.4 }));
        mesh.scale.setScalar(0.38);
        mesh.position.copy(origin);
        this.scene.add(mesh);
        this.projectiles.push({
          mesh,
          vel: launch,
          life: 2.2,
          maxLife: 2.2,
          damage: def.damage,
          radius: 0.42,
          gravity: 36,
          kind: 'grenade',
          splashRadius: 19,
          color: 0x22c55e,
          bounces: 0,
        });
        break;
      }
      case 'sniper': {
        this.screenShake = Math.max(this.screenShake, 0.35);
        this.fireInstantBeam(origin, dir, 320, def.damage, 0x38bdf8, 0.16);
        break;
      }
      case 'assault_rifle': {
        const spread = _v3.set(dir.x + (Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.03, dir.z + (Math.random() - 0.5) * 0.05).normalize();
        this.spawnProjectile(origin, spread, 155, def.damage, 0.2, 0xfacc15, 'bullet', 0, 2.0);
        break;
      }
      case 'laser_gun': {
        this.fireInstantBeam(origin, dir, 210, def.damage, 0x06b6d4, 0.28);
        break;
      }
      case 'flamethrower': {
        const spread = new THREE.Vector3(
          dir.x + (Math.random() - 0.5) * 0.16,
          dir.y + 0.04 + (Math.random() - 0.5) * 0.08,
          dir.z + (Math.random() - 0.5) * 0.16
        ).normalize();
        const mesh = new THREE.Mesh(
          this.sphereGeo,
          new THREE.MeshBasicMaterial({ color: Math.random() > 0.4 ? 0xf97316 : 0xfacc15, transparent: true, opacity: 0.85 })
        );
        mesh.scale.setScalar(0.5);
        mesh.position.copy(origin);
        this.scene.add(mesh);
        this.projectiles.push({
          mesh,
          vel: spread.multiplyScalar(36),
          life: 0.65,
          maxLife: 0.65,
          damage: def.damage,
          radius: 1.5,
          gravity: -2.2,
          kind: 'flame',
          splashRadius: 3.5,
          color: 0xf97316,
        });
        break;
      }
    }
  }

  private fireInstantBeam(origin: THREE.Vector3, dir: THREE.Vector3, maxLen: number, damage: number, color: number, thickness: number) {
    let hitDist = this.raycastObstacles(origin, dir, maxLen);
    let hitKind: 'none' | 'wall' | 'target' | 'car' | 'person' = hitDist < maxLen ? 'wall' : 'none';
    let hitTarget: TargetEntity | null = null;
    let hitCarIdx = -1;
    let hitPedIdx = -1;
    const toT = new THREE.Vector3();

    for (const t of this.world.targets) {
      if (!t.alive) continue;
      toT.subVectors(t.position, origin);
      const proj = toT.dot(dir);
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = toT.lengthSq() - proj * proj;
      const r = t.radius + 1.8;
      if (perpSq <= r * r) {
        hitDist = proj;
        hitKind = 'target';
        hitTarget = t;
      }
    }

    const carRadSq = (NPC_CAR_RADIUS + 1.4) * (NPC_CAR_RADIUS + 1.4);
    for (let i = 0; i < NPC_CAR_COUNT; i++) {
      if (!this.npcCarAlive[i]) continue;
      const tx = this.npcCarX[i] - origin.x;
      const ty = this.npcCarY[i] + 2.0 - origin.y;
      const tz = this.npcCarZ[i] - origin.z;
      const proj = tx * dir.x + ty * dir.y + tz * dir.z;
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = tx * tx + ty * ty + tz * tz - proj * proj;
      if (perpSq <= carRadSq) {
        hitDist = proj;
        hitKind = 'car';
        hitCarIdx = i;
      }
    }

    const pedRadSq = (NPC_PED_RADIUS + 1.2) * (NPC_PED_RADIUS + 1.2);
    for (let i = 0; i < NPC_PED_COUNT; i++) {
      if (!this.npcPedAlive[i]) continue;
      const tx = this.npcPedX[i] - origin.x;
      const ty = this.npcPedY[i] + 2.2 - origin.y;
      const tz = this.npcPedZ[i] - origin.z;
      const proj = tx * dir.x + ty * dir.y + tz * dir.z;
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = tx * tx + ty * ty + tz * tz - proj * proj;
      if (perpSq <= pedRadSq) {
        hitDist = proj;
        hitKind = 'person';
        hitPedIdx = i;
      }
    }

    const policeRadSq = 10 * 10;
    let hitPoliceIdx = -1;
    for (let i = 0; i < this.policeUnits.length; i++) {
      const pu = this.policeUnits[i];
      const tx = pu.pos.x - origin.x;
      const ty = pu.pos.y + 1.5 - origin.y;
      const tz = pu.pos.z - origin.z;
      const proj = tx * dir.x + ty * dir.y + tz * dir.z;
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = tx * tx + ty * ty + tz * tz - proj * proj;
      const r2 = pu.kind === 'jet' ? 14 * 14 : pu.kind === 'heli' ? 12 * 12 : policeRadSq;
      if (perpSq <= r2) {
        hitDist = proj;
        hitKind = 'target';
        hitTarget = null;
        hitPoliceIdx = i;
      }
    }

    let hitRemoteId: string | null = null;
    for (const rp of this.remotePlayers) {
      if (!rp.alive) continue;
      const tx = rp.x - origin.x;
      const ty = rp.y + 2.1 - origin.y;
      const tz = rp.z - origin.z;
      const proj = tx * dir.x + ty * dir.y + tz * dir.z;
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = tx * tx + ty * ty + tz * tz - proj * proj;
      const rad = rp.mode === 'foot' ? 3.2 : 5.4;
      if (perpSq <= rad * rad) {
        hitDist = proj;
        hitRemoteId = rp.id;
        hitPoliceIdx = -1;
        hitTarget = null;
        hitCarIdx = -1;
        hitPedIdx = -1;
      }
    }

    const end = _v2.copy(origin).addScaledVector(dir, hitDist);
    const beamMesh = new THREE.Mesh(
      this.cylGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92 })
    );
    beamMesh.scale.set(thickness, hitDist, thickness);
    beamMesh.position.copy(origin).addScaledVector(dir, hitDist / 2);
    _q1.setFromUnitVectors(_up, dir);
    beamMesh.quaternion.copy(_q1);
    this.scene.add(beamMesh);
    this.beams.push({ mesh: beamMesh, life: 0.14, maxLife: 0.14 });

    if (hitRemoteId) {
      this.hitMarkerTimer = 0.25;
      this.onRemoteHit?.(hitRemoteId, damage, WEAPONS[this.activeWeaponSlot - 1]?.name ?? 'Weapon');
      this.spawnBurst(end, color, 12, 12);
    } else if (hitPoliceIdx >= 0) {
      this.damagePoliceUnit(hitPoliceIdx, damage);
      this.spawnBurst(end, color, 12, 12);
    } else if (hitKind === 'target' && hitTarget) {
      this.damageTarget(hitTarget, damage);
      this.spawnBurst(end, color, 12, 12);
    } else if (hitKind === 'car' && hitCarIdx >= 0) {
      this.damageNpcCarIdx(hitCarIdx, damage);
      this.spawnBurst(end, color, 12, 12);
    } else if (hitKind === 'person' && hitPedIdx >= 0) {
      this.damageNpcPersonIdx(hitPedIdx, damage);
      this.spawnBurst(end, 0xef4444, 10, 10);
    } else if (hitKind === 'wall') {
      this.spawnBurst(end, color, 8, 9);
    }
  }

  private getAircraftAimDir(isHeli: boolean): THREE.Vector3 {
    const st = this.aircraftStates[this.activeAircraftIndex];
    const euler = new THREE.Euler(st.pitch, st.yaw, st.roll, 'YXZ');
    const noseDir = new THREE.Vector3(0, 0, 1).applyEuler(euler).normalize();
    if (!isHeli) return noseDir;

    if (this.manualLookTimer > 0) {
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir).normalize();
      camDir.y = THREE.MathUtils.clamp(camDir.y, -0.82, 0.35);
      return camDir.normalize();
    }

    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    let bestScore = Infinity;
    let found = false;
    const considerXYZ = (px: number, py: number, pz: number) => {
      const dx = px - st.pos.x;
      const dy = py - st.pos.y;
      const dz = pz - st.pos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 520 * 520 || d2 < 36) return;
      const dist = Math.sqrt(d2);
      const dot = (dx * noseDir.x + dy * noseDir.y + dz * noseDir.z) / dist;
      if (dot > 0.62 && dist < bestScore) {
        bestScore = dist;
        bestX = dx / dist;
        bestY = dy / dist;
        bestZ = dz / dist;
        found = true;
      }
    };
    for (const t of this.world.targets) if (t.alive) considerXYZ(t.position.x, t.position.y, t.position.z);
    for (let i = 0; i < NPC_CAR_COUNT; i += 2) {
      if (this.npcCarAlive[i]) considerXYZ(this.npcCarX[i], this.npcCarY[i], this.npcCarZ[i]);
    }
    for (let i = 0; i < NPC_PED_COUNT; i += 4) {
      if (this.npcPedAlive[i]) considerXYZ(this.npcPedX[i], this.npcPedY[i], this.npcPedZ[i]);
    }
    if (found) {
      return new THREE.Vector3(bestX, bestY, bestZ).normalize();
    }

    const alt = Math.max(0, st.pos.y - this.world.groundHeightAt(st.pos.x, st.pos.z));
    const autoDip = alt > 6 ? THREE.MathUtils.clamp(-alt / 210, -0.36, -0.06) : 0;
    return new THREE.Vector3(noseDir.x, noseDir.y + autoDip, noseDir.z).normalize();
  }

  private fireAircraftCannon() {
    if (this.fireCooldown > 0 || this.activeAircraftIndex < 0) return;
    const def = AIRCRAFT[this.activeAircraftIndex];
    const isHeli = def.kind === 'helicopter';
    this.fireCooldown = isHeli ? 0.05 : 0.08;
    this.sound.playWeapon('assault_rifle');
    const st = this.aircraftStates[this.activeAircraftIndex];
    const rig = this.aircraftRigs[this.activeAircraftIndex];
    const euler = new THREE.Euler(st.pitch, st.yaw, st.roll, 'YXZ');
    const dir = this.getAircraftAimDir(isHeli);

    for (const mp of rig.muzzlePoints) {
      const origin = mp.clone().applyEuler(euler).add(st.pos);
      this.spawnProjectile(
        origin,
        dir,
        isHeli ? 420 : 310,
        isHeli ? 56 : 38,
        isHeli ? 0.44 : 0.36,
        isHeli ? 0xfb923c : 0xfde047,
        'cannon',
        0,
        isHeli ? 8.5 : 5.5
      );
    }
  }

  private dropAircraftBomb() {
    if (this.bombCooldown > 0 || this.activeAircraftIndex < 0) return;
    const st = this.aircraftStates[this.activeAircraftIndex];
    const isHeli = AIRCRAFT[this.activeAircraftIndex].kind === 'helicopter';
    if (st.grounded || st.pos.y < (isHeli ? 4 : 8)) {
      this.setKillFeed('Take off before dropping bombs');
      return;
    }
    this.bombCooldown = isHeli ? 0.42 : 0.55;
    this.sound.playBombDrop();
    const fwd = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, st.yaw, 0));
    const speed = st.speedMph * MPH_TO_WORLD_SPEED;
    const mesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.7, roughness: 0.3 }));
    mesh.scale.set(0.95, 1.85, 0.95);
    mesh.position.copy(st.pos).add(_v2.set(0, -1.5, 0));
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      vel: fwd.multiplyScalar(speed).add(_v3.set(0, -8, 0)),
      life: 8,
      maxLife: 8,
      damage: 250,
      radius: 2.0,
      gravity: 46,
      kind: 'bomb',
      splashRadius: isHeli ? 32 : 28,
      color: 0xf97316,
    });
  }

  private fireAircraftMissile() {
    if (this.missileCooldown > 0 || this.activeAircraftIndex < 0) return;
    const def = AIRCRAFT[this.activeAircraftIndex];
    const isHeli = def.kind === 'helicopter';
    this.missileCooldown = isHeli ? 0.62 : 0.9;
    this.sound.playMissile();
    const st = this.aircraftStates[this.activeAircraftIndex];
    const rig = this.aircraftRigs[this.activeAircraftIndex];
    const euler = new THREE.Euler(st.pitch, st.yaw, st.roll, 'YXZ');
    const dir = this.getAircraftAimDir(isHeli);
    const lockRange = isHeli ? 940 : 680;
    const lockRangeSq = lockRange * lockRange;
    const minDot = isHeli ? 0.05 : 0.25;

    const candidates: Array<{ id: number; dist: number }> = [];
    const considerLockXYZ = (id: number, px: number, py: number, pz: number) => {
      const dx = px - st.pos.x;
      const dy = py - st.pos.y;
      const dz = pz - st.pos.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < lockRangeSq && d2 > 16) {
        const dist = Math.sqrt(d2);
        const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
        if (dot > minDot) {
          candidates.push({ id, dist });
        }
      }
    };
    for (const t of this.world.targets) {
      if (t.alive) considerLockXYZ(t.id, t.position.x, t.position.y, t.position.z);
    }
    for (let i = 0; i < NPC_CAR_COUNT; i++) {
      if (this.npcCarAlive[i] && candidates.length < 40) {
        considerLockXYZ(CAR_ID_BASE + i, this.npcCarX[i], this.npcCarY[i], this.npcCarZ[i]);
      }
    }
    for (let i = 0; i < NPC_PED_COUNT; i += 2) {
      if (this.npcPedAlive[i] && candidates.length < 50) {
        considerLockXYZ(PED_ID_BASE + i, this.npcPedX[i], this.npcPedY[i], this.npcPedZ[i]);
      }
    }
    candidates.sort((a, b) => a.dist - b.dist);

    const volleyPoints = isHeli && rig.missilePoints.length > 0 ? rig.missilePoints : [new THREE.Vector3(0, -1.2, 5)];
    let lockedCount = 0;

    volleyPoints.forEach((mp, idx) => {
      const targetId = candidates[idx]?.id ?? candidates[0]?.id;
      if (targetId !== undefined) lockedCount++;
      const origin = isHeli
        ? mp.clone().applyEuler(euler).add(st.pos)
        : st.pos.clone().add(_v2.set(0, -1.2, 0)).addScaledVector(dir, 5);
      const mesh = new THREE.Mesh(this.cylGeo, new THREE.MeshBasicMaterial({ color: isHeli ? 0xf97316 : 0xfef08a }));
      mesh.scale.set(0.45, 3.2, 0.45);
      mesh.position.copy(origin);
      _q1.setFromUnitVectors(_up, dir);
      mesh.quaternion.copy(_q1);
      this.scene.add(mesh);

      this.projectiles.push({
        mesh,
        vel: dir.clone().multiplyScalar(isHeli ? 280 : 220),
        life: 5.5,
        maxLife: 5.5,
        damage: isHeli ? 290 : 240,
        radius: 2.5,
        gravity: 0,
        kind: 'missile',
        targetId,
        splashRadius: isHeli ? 28 : 24,
        color: 0xef4444,
      });
    });

    if (lockedCount > 0) {
      this.setKillFeed(isHeli ? 'Twin Hellfire Locked!' : 'Missile Locked!');
    }
  }

  private dropClusterBomb() {
    if (this.clusterCooldown > 0 || this.activeAircraftIndex < 0) return;
    const st = this.aircraftStates[this.activeAircraftIndex];
    const isHeli = AIRCRAFT[this.activeAircraftIndex].kind === 'helicopter';
    if (st.grounded || st.pos.y < (isHeli ? 4 : 8)) {
      this.setKillFeed('Take off before dropping cluster bombs');
      return;
    }
    this.clusterCooldown = isHeli ? 1.8 : 2.4;
    this.sound.playBombDrop();
    const fwd = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, st.yaw, 0));
    const speed = st.speedMph * MPH_TO_WORLD_SPEED;
    const mesh = new THREE.Mesh(
      this.sphereGeo,
      new THREE.MeshStandardMaterial({ color: 0x84cc16, metalness: 0.55, roughness: 0.35 })
    );
    mesh.scale.set(1.15, 2.05, 1.15);
    mesh.position.copy(st.pos).add(_v2.set(0, -1.8, 0));
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      vel: fwd.multiplyScalar(speed).add(new THREE.Vector3(0, -9, 0)),
      life: 7,
      maxLife: 7,
      damage: 180,
      radius: 1.9,
      gravity: 44,
      kind: 'cluster',
      splashRadius: 24,
      color: 0xa3e635,
      splitDone: false,
    });
    this.setKillFeed('Cluster Bomb Dropped!');
  }

  private dropNapalmStrip() {
    if (this.napalmCooldown > 0 || this.activeAircraftIndex < 0) return;
    const st = this.aircraftStates[this.activeAircraftIndex];
    const isHeli = AIRCRAFT[this.activeAircraftIndex].kind === 'helicopter';
    if (st.grounded || st.pos.y < (isHeli ? 4 : 8)) {
      this.setKillFeed('Take off before dropping napalm');
      return;
    }
    this.napalmCooldown = isHeli ? 2.2 : 3.0;
    this.sound.playBombDrop();
    const fwd = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, st.yaw, 0));
    const right = new THREE.Vector3(Math.cos(st.yaw), 0, -Math.sin(st.yaw));
    const speed = st.speedMph * MPH_TO_WORLD_SPEED;
    for (let i = -2; i <= 2; i++) {
      const mesh = new THREE.Mesh(
        this.sphereGeo,
        new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x7c2d12, roughness: 0.35 })
      );
      mesh.scale.set(0.85, 1.55, 0.85);
      mesh.position
        .copy(st.pos)
        .add(_v2.set(0, -1.8, 0))
        .addScaledVector(fwd, -i * 5)
        .addScaledVector(right, (i % 2 === 0 ? -1 : 1) * 1.8);
      this.scene.add(mesh);
      this.projectiles.push({
        mesh,
        vel: fwd
          .clone()
          .multiplyScalar(speed + i * 7)
          .add(new THREE.Vector3((Math.random() - 0.5) * 6, -8 - Math.abs(i) * 2, (Math.random() - 0.5) * 6)),
        life: 7,
        maxLife: 7,
        damage: 210,
        radius: 1.8,
        gravity: 44,
        kind: 'napalm',
        splashRadius: 26,
        color: 0xf97316,
      });
    }
    this.setKillFeed('Napalm Carpet Dropped!');
  }

  private fireRocketBarrage() {
    if (this.rocketCooldown > 0 || this.activeAircraftIndex < 0) return;
    const isHeli = AIRCRAFT[this.activeAircraftIndex].kind === 'helicopter';
    this.rocketCooldown = isHeli ? 1.4 : 2.1;
    const st = this.aircraftStates[this.activeAircraftIndex];
    const euler = new THREE.Euler(st.pitch, st.yaw, st.roll, 'YXZ');
    const dir = this.getAircraftAimDir(isHeli);
    const right = new THREE.Vector3(1, 0, 0).applyEuler(euler).normalize();
    this.sound.playRocket();

    const count = isHeli ? 8 : 6;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const spreadX = (Math.random() - 0.5) * (isHeli ? 0.06 : 0.045);
      const spreadY = (Math.random() - 0.5) * (isHeli ? 0.06 : 0.045);
      const rDir = dir.clone().add(new THREE.Vector3(spreadX, spreadY, 0)).normalize();
      const origin = st.pos
        .clone()
        .addScaledVector(right, side * ((isHeli ? 2.6 : 4.2) + (i % 3) * 0.75))
        .addScaledVector(dir, 3.5);
      origin.y -= 1.0;

      const mesh = new THREE.Mesh(this.cylGeo, new THREE.MeshBasicMaterial({ color: 0xfb923c }));
      mesh.scale.set(0.32, 2.3, 0.32);
      mesh.position.copy(origin);
      _q1.setFromUnitVectors(_up, rDir);
      mesh.quaternion.copy(_q1);
      this.scene.add(mesh);

      this.projectiles.push({
        mesh,
        vel: rDir.multiplyScalar((isHeli ? 320 : 275) + i * 10),
        life: 3.4,
        maxLife: 3.4,
        damage: isHeli ? 185 : 145,
        radius: 1.5,
        gravity: isHeli ? 2.5 : 3.5,
        kind: 'rocket',
        splashRadius: isHeli ? 21 : 17,
        color: 0xf97316,
      });
    }
    this.screenShake = Math.max(this.screenShake, 0.28);
    this.setKillFeed(isHeli ? 'Hydra 8× Rocket Pod Fired!' : 'Rocket Salvo Fired!');
  }

  private fireAircraftLaser() {
    if (this.laserCooldown > 0 || this.activeAircraftIndex < 0) return;
    const isHeli = AIRCRAFT[this.activeAircraftIndex].kind === 'helicopter';
    this.laserCooldown = isHeli ? 0.72 : 1.1;
    const st = this.aircraftStates[this.activeAircraftIndex];
    const euler = new THREE.Euler(st.pitch, st.yaw, st.roll, 'YXZ');
    const dir = this.getAircraftAimDir(isHeli);
    const right = new THREE.Vector3(1, 0, 0).applyEuler(euler).normalize();
    this.sound.playLaser();
    this.screenShake = Math.max(this.screenShake, 0.22);

    for (const side of [-1, 1]) {
      const origin = st.pos.clone().addScaledVector(right, side * (isHeli ? 2.6 : 4.5)).addScaledVector(dir, 3.8);
      origin.y -= 0.4;
      this.fireInstantBeam(origin, dir, isHeli ? 520 : 420, isHeli ? 210 : 160, 0x22d3ee, 0.48);
    }
    this.setKillFeed(isHeli ? 'Gunship Twin Laser!' : 'Twin Laser Cannon!');
  }

  private spawnProjectile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    damage: number,
    radius: number,
    color: number,
    kind: Projectile['kind'],
    gravity: number,
    splashRadius: number
  ) {
    const mesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color }));
    mesh.scale.setScalar(radius);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      vel: dir.clone().multiplyScalar(speed),
      life: kind === 'rpg' ? 4.0 : 1.6,
      maxLife: kind === 'rpg' ? 4.0 : 1.6,
      damage,
      radius,
      gravity,
      kind,
      splashRadius,
      color,
    });
  }

  private createExplosion(pos: THREE.Vector3, radius: number, damage: number, color: number, soundScale = 1) {
    this.sound.playExplosion(soundScale);
    this.screenShake = Math.max(this.screenShake, Math.min(1.2, 0.45 * soundScale));

    // Expanding shock sphere
    const blast = new THREE.Mesh(
      this.sphereGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.78 })
    );
    blast.position.copy(pos);
    this.scene.add(blast);
    this.particles.push({
      mesh: blast,
      vel: new THREE.Vector3(0, 2, 0),
      life: 0.48,
      maxLife: 0.48,
      scaleStart: 1.8,
      scaleEnd: radius * 0.72,
      gravity: 0,
    });

    this.spawnBurst(pos, 0xfacc15, 16, 26 * soundScale);
    this.spawnBurst(pos, 0x334155, 10, 14 * soundScale);

    // Splash damage to static targets, instanced traffic cars, and pedestrians
    for (const t of this.world.targets) {
      if (!t.alive) continue;
      if (pos.distanceTo(t.position) <= radius + t.radius) {
        this.damageTarget(t, damage);
      }
    }
    const carR2 = (radius + NPC_CAR_RADIUS) * (radius + NPC_CAR_RADIUS);
    for (let i = 0; i < NPC_CAR_COUNT; i++) {
      if (!this.npcCarAlive[i]) continue;
      const dx = this.npcCarX[i] - pos.x;
      const dy = this.npcCarY[i] - pos.y;
      const dz = this.npcCarZ[i] - pos.z;
      if (dx * dx + dy * dy + dz * dz <= carR2) {
        this.damageNpcCarIdx(i, damage);
      }
    }
    const pedR2 = (radius + NPC_PED_RADIUS) * (radius + NPC_PED_RADIUS);
    const panicR2 = (radius + 60) * (radius + 60);
    for (let i = 0; i < NPC_PED_COUNT; i++) {
      if (!this.npcPedAlive[i]) continue;
      const dx = this.npcPedX[i] - pos.x;
      const dz = this.npcPedZ[i] - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= pedR2) {
        this.damageNpcPersonIdx(i, damage);
      } else if (d2 < panicR2) {
        this.npcPedPanic[i] = 4.5;
      }
    }
    for (let i = this.policeUnits.length - 1; i >= 0; i--) {
      const pu = this.policeUnits[i];
      const rad = pu.kind === 'jet' ? 14 : pu.kind === 'heli' ? 12 : 10;
      if (pu.pos.distanceTo(pos) <= radius + rad) {
        this.damagePoliceUnit(i, damage);
      }
    }
    for (const rp of this.remotePlayers) {
      if (!rp.alive) continue;
      const dist = Math.hypot(rp.x - pos.x, rp.y - pos.y, rp.z - pos.z);
      if (dist <= radius + 4.0) {
        const falloff = Math.max(0.25, 1 - dist / (radius + 4.0));
        this.hitMarkerTimer = 0.25;
        this.onRemoteHit?.(rp.id, Math.round(damage * falloff), 'Explosion');
      }
    }
  }

  private spawnBurst(pos: THREE.Vector3, color: number, count: number, speed: number) {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
      const mesh = new THREE.Mesh(this.boxGeo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * speed * 2,
        Math.random() * speed * 1.4,
        (Math.random() - 0.5) * speed * 2
      );
      const life = 0.25 + Math.random() * 0.45;
      this.particles.push({
        mesh,
        vel,
        life,
        maxLife: life,
        scaleStart: 0.55 + Math.random() * 0.7,
        scaleEnd: 0.05,
        gravity: 22,
      });
    }
  }

  private damageTarget(t: TargetEntity, dmg: number) {
    if (!t.alive) return;
    t.hp -= dmg;
    this.hitMarkerTimer = 0.22;
    this.sound.playHit();
    if (t.hp <= 0) {
      t.alive = false;
      t.mesh.visible = false;
      t.respawnTimer = 14;
      this.score += t.points;
      this.setKillFeed(`Target Destroyed +${t.points}`);
      if (t.kind === 'fuel' || t.kind === 'radar' || t.kind === 'balloon') {
        this.createExplosion(t.position, 18, 80, 0xf97316, 1.0);
      } else {
        this.spawnBurst(t.position, 0xf59e0b, 14, 18);
      }
    }
  }

  private writeCarInstance(i: number) {
    const ba = this.npcCarBodyInst.instanceMatrix.array as Float32Array;
    const ca = this.npcCarCabinInst.instanceMatrix.array as Float32Array;
    const o = i * 16;
    if (!this.npcCarAlive[i]) {
      ba[o] = 0; ba[o + 5] = 0; ba[o + 10] = 0;
      ca[o] = 0; ca[o + 5] = 0; ca[o + 10] = 0;
      return;
    }
    const yaw = this.npcCarYaw[i];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const x = this.npcCarX[i];
    const y = this.npcCarY[i];
    const z = this.npcCarZ[i];

    ba[o] = c; ba[o + 1] = 0; ba[o + 2] = -s; ba[o + 3] = 0;
    ba[o + 4] = 0; ba[o + 5] = 1; ba[o + 6] = 0; ba[o + 7] = 0;
    ba[o + 8] = s; ba[o + 9] = 0; ba[o + 10] = c; ba[o + 11] = 0;
    ba[o + 12] = x; ba[o + 13] = y + 1.44; ba[o + 14] = z; ba[o + 15] = 1;

    ca[o] = c; ca[o + 1] = 0; ca[o + 2] = -s; ca[o + 3] = 0;
    ca[o + 4] = 0; ca[o + 5] = 1; ca[o + 6] = 0; ca[o + 7] = 0;
    ca[o + 8] = s; ca[o + 9] = 0; ca[o + 10] = c; ca[o + 11] = 0;
    ca[o + 12] = x - s * 0.4; ca[o + 13] = y + 2.72; ca[o + 14] = z - c * 0.4; ca[o + 15] = 1;
  }

  private writePedInstance(i: number) {
    const ta = this.npcPedTorsoInst.instanceMatrix.array as Float32Array;
    const ha = this.npcPedHeadInst.instanceMatrix.array as Float32Array;
    const o = i * 16;
    if (!this.npcPedAlive[i]) {
      ta[o] = 0; ta[o + 5] = 0; ta[o + 10] = 0;
      ha[o] = 0; ha[o + 5] = 0; ha[o + 10] = 0;
      return;
    }
    const yaw = this.npcPedYaw[i];
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const x = this.npcPedX[i];
    const bob = Math.abs(Math.sin(this.npcPedPhase[i])) * 0.24;
    const y = this.npcPedY[i] + bob;
    const z = this.npcPedZ[i];

    ta[o] = c; ta[o + 1] = 0; ta[o + 2] = -s; ta[o + 3] = 0;
    ta[o + 4] = 0; ta[o + 5] = 1; ta[o + 6] = 0; ta[o + 7] = 0;
    ta[o + 8] = s; ta[o + 9] = 0; ta[o + 10] = c; ta[o + 11] = 0;
    ta[o + 12] = x; ta[o + 13] = y + 1.56; ta[o + 14] = z; ta[o + 15] = 1;

    ha[o] = c; ha[o + 1] = 0; ha[o + 2] = -s; ha[o + 3] = 0;
    ha[o + 4] = 0; ha[o + 5] = 1; ha[o + 6] = 0; ha[o + 7] = 0;
    ha[o + 8] = s; ha[o + 9] = 0; ha[o + 10] = c; ha[o + 11] = 0;
    ha[o + 12] = x; ha[o + 13] = y + 3.45; ha[o + 14] = z; ha[o + 15] = 1;
  }

  private damageNpcCarIdx(i: number, dmg: number, label = 'Traffic Wreck') {
    if (!this.npcCarAlive[i]) return;
    this.npcCarHp[i] -= dmg;
    this.hitMarkerTimer = 0.22;
    this.sound.playHit();
    if (this.npcCarHp[i] <= 0) {
      this.npcCarAlive[i] = 0;
      this.npcCarRespawn[i] = 10;
      this.writeCarInstance(i);
      this.npcCarBodyInst.instanceMatrix.needsUpdate = true;
      this.npcCarCabinInst.instanceMatrix.needsUpdate = true;
      this.score += 300;
      this.setKillFeed(`${label} +300`);
      const boomPos = new THREE.Vector3(this.npcCarX[i], this.npcCarY[i] + 1.5, this.npcCarZ[i]);
      this.sound.playExplosion(0.95);
      this.screenShake = Math.max(this.screenShake, 0.35);
      if (this.particles.length < 220) {
        const blast = new THREE.Mesh(
          this.sphereGeo,
          new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.78 })
        );
        blast.position.copy(boomPos);
        this.scene.add(blast);
        this.particles.push({
          mesh: blast,
          vel: new THREE.Vector3(0, 2, 0),
          life: 0.42,
          maxLife: 0.42,
          scaleStart: 2.5,
          scaleEnd: 16,
          gravity: 0,
        });
        this.spawnBurst(boomPos, 0xfacc15, 10, 26);
        this.spawnBurst(boomPos, 0x334155, 7, 15);
      }
    }
  }

  private damageNpcPersonIdx(i: number, dmg: number, label = 'Target Down') {
    if (!this.npcPedAlive[i]) return;
    this.npcPedHp[i] -= dmg;
    this.npcPedPanic[i] = 4.0;
    this.hitMarkerTimer = 0.22;
    this.sound.playHit();
    if (this.npcPedHp[i] <= 0) {
      this.npcPedAlive[i] = 0;
      this.npcPedRespawn[i] = 12;
      this.writePedInstance(i);
      this.npcPedTorsoInst.instanceMatrix.needsUpdate = true;
      this.npcPedHeadInst.instanceMatrix.needsUpdate = true;
      const pts = label === 'Roadkill' ? 150 : 100;
      this.score += pts;
      this.registerWantedKill();
      this.setKillFeed(`${label} +${pts}`);
      if (this.particles.length < 220) {
        this.spawnBurst(
          _v3.set(this.npcPedX[i], this.npcPedY[i] + 2.0, this.npcPedZ[i]),
          0xef4444,
          6,
          14
        );
      }
    }
  }

  private registerWantedKill() {
    this.wantedKills++;
    this.wantedDecayTimer = 30;
    const newStars = Math.min(5, Math.floor(this.wantedKills / 10));
    if (newStars > this.wantedStars) {
      this.wantedStars = newStars;
      const starTxt = '★'.repeat(newStars);
      if (newStars >= 3) {
        this.setKillFeed(`WANTED ${starTxt} — Police Open Fire! Jets, Helis & Cop Boats Incoming!`);
      } else {
        this.setKillFeed(`WANTED ${starTxt} — Police Pursuit Active!`);
      }
      this.sound.playExplosion(0.3);
      this.pushHudSnapshot();
    }
  }

  private clearPoliceUnits() {
    for (const pu of this.policeUnits) {
      this.scene.remove(pu.root);
    }
    this.policeUnits = [];
  }

  private buildPoliceUnitMesh(kind: PoliceUnitKind): {
    root: THREE.Group;
    lightRed: THREE.Mesh;
    lightBlue: THREE.Mesh;
    rotor?: THREE.Object3D;
    tailRotor?: THREE.Object3D;
    flame?: THREE.Object3D;
  } {
    const root = new THREE.Group();
    const navyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.55 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.32, metalness: 0.35 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.8 });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const blueMat = new THREE.MeshBasicMaterial({ color: 0x3b82f6 });

    const lightRed = new THREE.Mesh(this.boxGeo, redMat);
    const lightBlue = new THREE.Mesh(this.boxGeo, blueMat);
    let rotor: THREE.Object3D | undefined;
    let tailRotor: THREE.Object3D | undefined;
    let flame: THREE.Object3D | undefined;

    if (kind === 'car') {
      const lower = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.5, 10.2), navyMat);
      lower.position.y = 1.05;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(4.0, 1.35, 5.0), whiteMat);
      cabin.position.set(0, 2.35, -0.3);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.85, 5.2), glassMat);
      visor.position.set(0, 2.3, -0.3);
      lightRed.scale.set(1.5, 0.5, 0.8);
      lightRed.position.set(-0.9, 3.25, -0.2);
      lightBlue.scale.set(1.5, 0.5, 0.8);
      lightBlue.position.set(0.9, 3.25, -0.2);
      root.add(lower, cabin, visor, lightRed, lightBlue);
    } else if (kind === 'boat') {
      const hull = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.8, 14.5), navyMat);
      hull.position.y = 0.8;
      const bow = new THREE.Mesh(new THREE.ConeGeometry(2.8, 5.2, 4), whiteMat);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.position.set(0, 0.9, 9.2);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.9, 5.8), whiteMat);
      deck.position.set(0, 2.4, -0.8);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.9, 3.6), glassMat);
      glass.position.set(0, 2.6, 0.6);
      lightRed.scale.set(1.3, 0.55, 0.9);
      lightRed.position.set(-0.9, 3.7, -0.5);
      lightBlue.scale.set(1.3, 0.55, 0.9);
      lightBlue.position.set(0.9, 3.7, -0.5);
      root.add(hull, bow, deck, glass, lightRed, lightBlue);
    } else if (kind === 'heli') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.0, 9.5), navyMat);
      body.position.y = 0;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 3.6), glassMat);
      canopy.position.set(0, 0.5, 3.2);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.75, 0.55, 9.6), whiteMat);
      stripe.position.y = -0.3;
      const boom = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 9.0), navyMat);
      boom.position.set(0, 0.5, -8.5);
      const rotorGroup = new THREE.Group();
      rotorGroup.position.set(0, 2.4, 0.5);
      const bladeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 });
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(17.0, 0.16, 0.7), bladeMat);
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.16, 17.0), bladeMat);
      rotorGroup.add(b1, b2);
      rotor = rotorGroup;
      const tRotorGroup = new THREE.Group();
      tRotorGroup.position.set(0.85, 0.8, -12.8);
      const tb1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.8, 0.35), bladeMat);
      tRotorGroup.add(tb1);
      tailRotor = tRotorGroup;
      lightRed.scale.set(0.85, 0.85, 0.85);
      lightRed.position.set(-1.95, 0.2, 0.5);
      lightBlue.scale.set(0.85, 0.85, 0.85);
      lightBlue.position.set(1.95, 0.2, 0.5);
      root.add(body, canopy, stripe, boom, rotorGroup, tRotorGroup, lightRed, lightBlue);
    } else {
      // Swept-wing Police Interceptor Fighter Jet
      const fus = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 14.5), navyMat);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(1.3, 4.8, 6), whiteMat);
      nose.rotation.x = Math.PI / 2;
      nose.position.set(0, 0, 9.5);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 4.2), glassMat);
      canopy.position.set(0, 1.05, 2.4);
      const wings = new THREE.Mesh(new THREE.BoxGeometry(16.5, 0.35, 4.4), whiteMat);
      wings.position.set(0, -0.1, -0.5);
      const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.8, 3.2), navyMat);
      tailL.position.set(-1.5, 1.4, -5.8);
      tailL.rotation.z = 0.28;
      const tailR = new THREE.Mesh(new THREE.BoxGeometry(0.35, 2.8, 3.2), navyMat);
      tailR.position.set(1.5, 1.4, -5.8);
      tailR.rotation.z = -0.28;
      const fMesh = new THREE.Mesh(
        new THREE.ConeGeometry(0.95, 6.2, 8),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
      );
      fMesh.rotation.x = -Math.PI / 2;
      fMesh.position.set(0, 0, -10.2);
      flame = fMesh;
      lightRed.scale.set(1.0, 0.65, 1.0);
      lightRed.position.set(-8.1, 0.15, -0.5);
      lightBlue.scale.set(1.0, 0.65, 1.0);
      lightBlue.position.set(8.1, 0.15, -0.5);
      root.add(fus, nose, canopy, wings, tailL, tailR, fMesh, lightRed, lightBlue);
    }

    return { root, lightRed, lightBlue, rotor, tailRotor, flame };
  }

  private damagePoliceUnit(index: number, dmg: number) {
    const pu = this.policeUnits[index];
    if (!pu) return;
    pu.hp -= dmg;
    this.hitMarkerTimer = 0.24;
    this.sound.playHit();
    if (pu.hp <= 0) {
      const pos = pu.pos.clone();
      const kind = pu.kind;
      this.scene.remove(pu.root);
      this.policeUnits.splice(index, 1);
      this.sound.playExplosion(kind === 'jet' ? 1.5 : 1.15);
      this.spawnBurst(pos, 0xf97316, 18, 28);
      this.spawnBurst(pos, 0x334155, 12, 18);
      const pts = kind === 'jet' ? 1200 : kind === 'heli' ? 800 : 500;
      const label =
        kind === 'jet'
          ? 'Police Fighter Jet Shot Down'
          : kind === 'heli'
          ? 'Police Helicopter Destroyed'
          : kind === 'boat'
          ? 'Police Boat Sunk'
          : 'Police Car Wrecked';
      this.score += pts;
      this.setKillFeed(`${label} +${pts}`);
    }
  }

  private spawnPoliceUnit(kind: PoliceUnitKind, ap: THREE.Vector3) {
    let sx = ap.x;
    let sy = ap.y;
    let sz = ap.z;

    if (kind === 'car') {
      let found = false;
      for (let a = 0; a < 14; a++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = 110 + Math.random() * 65;
        const tx = THREE.MathUtils.clamp(ap.x + Math.cos(ang) * dist, -WORLD_BOUND + 120, WORLD_BOUND - 120);
        const tz = THREE.MathUtils.clamp(ap.z + Math.sin(ang) * dist, -WORLD_BOUND + 120, WORLD_BOUND - 120);
        if (!this.world.isWaterAt(tx, tz)) {
          sx = tx;
          sz = tz;
          sy = this.world.groundHeightAt(tx, tz);
          found = true;
          break;
        }
      }
      if (!found) return;
    } else if (kind === 'boat') {
      let found = false;
      for (let a = 0; a < 18; a++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = 140 + Math.random() * 140;
        const tx = THREE.MathUtils.clamp(ap.x + Math.cos(ang) * dist, -WORLD_BOUND + 120, WORLD_BOUND - 120);
        const tz = THREE.MathUtils.clamp(ap.z + Math.sin(ang) * dist, -WORLD_BOUND + 120, WORLD_BOUND - 120);
        if (!this.world.isIslandLandAt(tx, tz)) {
          sx = tx;
          sz = tz;
          sy = WATER_LEVEL;
          found = true;
          break;
        }
      }
      if (!found) return;
    } else if (kind === 'heli') {
      const ang = Math.random() * Math.PI * 2;
      const dist = 150 + Math.random() * 90;
      sx = ap.x + Math.cos(ang) * dist;
      sz = ap.z + Math.sin(ang) * dist;
      sy = Math.max(this.world.groundHeightAt(sx, sz) + 48, ap.y + 42 + Math.random() * 32);
    } else {
      const ang = Math.random() * Math.PI * 2;
      const dist = 300 + Math.random() * 160;
      sx = ap.x + Math.cos(ang) * dist;
      sz = ap.z + Math.sin(ang) * dist;
      sy = Math.max(this.world.groundHeightAt(sx, sz) + 75, ap.y + 60 + Math.random() * 50);
    }

    const meshParts = this.buildPoliceUnitMesh(kind);
    const maxHp = kind === 'jet' ? 140 : kind === 'heli' ? 120 : kind === 'boat' ? 100 : 90;
    const yaw = Math.atan2(ap.x - sx, ap.z - sz);
    meshParts.root.position.set(sx, sy, sz);
    meshParts.root.rotation.order = 'YXZ';
    meshParts.root.rotation.y = yaw;
    this.scene.add(meshParts.root);

    this.policeUnits.push({
      id: this.nextPoliceId++,
      kind,
      ...meshParts,
      pos: new THREE.Vector3(sx, sy, sz),
      yaw,
      pitch: 0,
      roll: 0,
      speedMph: kind === 'jet' ? 220 : kind === 'heli' ? 85 : kind === 'boat' ? 95 : 65,
      hp: maxHp,
      maxHp,
      fireCooldown: 1.0 + Math.random() * 1.2,
      orbitSign: Math.random() > 0.5 ? 1 : -1,
      orbitRadius: kind === 'heli' ? 75 + Math.random() * 55 : 160,
      altOffset: kind === 'jet' ? 50 + Math.random() * 45 : 32 + Math.random() * 28,
      diveTimer: 0,
    });
  }

  private firePoliceShot(pu: (typeof this.policeUnits)[number], ap: THREE.Vector3, isHeavy: boolean) {
    const origin = pu.pos.clone();
    origin.y += pu.kind === 'car' || pu.kind === 'boat' ? 2.4 : -0.4;
    const aim = new THREE.Vector3(
      ap.x + (Math.random() - 0.5) * (pu.kind === 'jet' ? 14 : 9),
      ap.y + (this.mode === 'foot' ? 1.8 : 2.0) + (Math.random() - 0.5) * 4,
      ap.z + (Math.random() - 0.5) * (pu.kind === 'jet' ? 14 : 9)
    );
    const dir = aim.sub(origin).normalize();
    const speed = isHeavy ? 310 : 230;
    const color = pu.kind === 'boat' ? 0x38bdf8 : pu.kind === 'jet' ? 0xf97316 : 0xfef08a;
    const mesh = new THREE.Mesh(
      this.sphereGeo,
      new THREE.MeshBasicMaterial({ color })
    );
    mesh.scale.setScalar(isHeavy ? 0.85 : 0.58);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      vel: dir.multiplyScalar(speed),
      life: 2.2,
      maxLife: 2.2,
      damage: isHeavy ? 5 + this.wantedStars : 3 + this.wantedStars,
      radius: isHeavy ? 1.4 : 0.9,
      gravity: 0,
      kind: isHeavy ? 'cannon' : 'bullet',
      splashRadius: 0,
      color,
      enemy: true,
    });
  }

  private updatePolice(dt: number, ap: THREE.Vector3) {
    if (this.wantedStars <= 0) {
      if (this.policeUnits.length > 0) this.clearPoliceUnits();
      return;
    }

    // 30-second decay timer reduces wanted level by 1 until clear
    this.wantedDecayTimer -= dt;
    if (this.wantedDecayTimer <= 0) {
      this.wantedStars = Math.max(0, this.wantedStars - 1);
      this.wantedKills = this.wantedStars * 10;
      if (this.wantedStars > 0) {
        this.wantedDecayTimer = 30;
        this.setKillFeed(`Wanted level dropped to ${this.wantedStars} star${this.wantedStars === 1 ? '' : 's'}`);
      } else {
        this.wantedDecayTimer = 0;
        this.clearPoliceUnits();
        this.setKillFeed('Wanted Level Cleared — You Escaped!');
      }
      this.pushHudSnapshot();
      return;
    }

    // Desired counts by star level (3-5★ bring armed police, fighter jets, helicopters & cop boats!)
    const star = this.wantedStars;
    const desired: Record<PoliceUnitKind, number> = {
      car: star === 1 ? 2 : star === 2 ? 4 : star === 3 ? 5 : star === 4 ? 6 : 7,
      boat: star < 3 ? 0 : star === 3 ? 2 : star === 4 ? 3 : 4,
      heli: star < 3 ? 0 : star - 2,
      jet: star < 3 ? 0 : star - 2,
    };

    // Trim any excess units if stars decayed
    const counts: Record<PoliceUnitKind, number> = { car: 0, boat: 0, heli: 0, jet: 0 };
    for (let i = this.policeUnits.length - 1; i >= 0; i--) {
      const k = this.policeUnits[i].kind;
      if (counts[k] >= desired[k]) {
        this.scene.remove(this.policeUnits[i].root);
        this.policeUnits.splice(i, 1);
      } else {
        counts[k]++;
      }
    }

    // Periodically spawn missing police units near the player
    this.policeSpawnTimer -= dt;
    if (this.policeSpawnTimer <= 0) {
      this.policeSpawnTimer = 0.85;
      if (counts.car < desired.car && !this.world.isWaterAt(ap.x, ap.z)) {
        this.spawnPoliceUnit('car', ap);
      }
      if (counts.boat < desired.boat) {
        this.spawnPoliceUnit('boat', ap);
      }
      if (counts.heli < desired.heli) {
        this.spawnPoliceUnit('heli', ap);
      }
      if (counts.jet < desired.jet) {
        this.spawnPoliceUnit('jet', ap);
      }
    }

    this.policeStrobeTime += dt * 9.5;
    const redBright = Math.sin(this.policeStrobeTime) > 0;
    const canShoot = star >= 3;

    for (let i = this.policeUnits.length - 1; i >= 0; i--) {
      const pu = this.policeUnits[i];
      (pu.lightRed.material as THREE.MeshBasicMaterial).color.setHex(redBright ? 0xff2a2a : 0x450a0a);
      (pu.lightBlue.material as THREE.MeshBasicMaterial).color.setHex(redBright ? 0x0c1a40 : 0x3b82f6);
      pu.fireCooldown = Math.max(0, pu.fireCooldown - dt);

      const dx = ap.x - pu.pos.x;
      const dy = ap.y - pu.pos.y;
      const dz = ap.z - pu.pos.z;
      const horizDist = Math.hypot(dx, dz);
      const dist3d = Math.hypot(dx, dy, dz);

      // Relocate units left far behind
      if (dist3d > (pu.kind === 'jet' ? 1400 : 760)) {
        this.scene.remove(pu.root);
        this.policeUnits.splice(i, 1);
        continue;
      }

      if (pu.kind === 'car') {
        const targetYaw = Math.atan2(dx, dz);
        let diff = targetYaw - pu.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        pu.yaw += THREE.MathUtils.clamp(diff, -2.6 * dt, 2.6 * dt);
        const speed = (52 + star * 14) * MPH_TO_WORLD_SPEED;
        if (horizDist > 16) {
          const nx = pu.pos.x + Math.sin(pu.yaw) * speed * dt;
          const nz = pu.pos.z + Math.cos(pu.yaw) * speed * dt;
          if (!this.world.isWaterAt(nx, nz)) {
            pu.pos.x = nx;
            pu.pos.z = nz;
            this.resolveObstacles(pu.pos, 3.0);
          }
        }
        pu.pos.y = this.world.groundHeightAt(pu.pos.x, pu.pos.z);

        // Close contact = caught / bumped resets 30s escape timer
        if (dist3d < 13 && this.mode === 'foot') {
          this.wantedDecayTimer = 30;
          if (pu.fireCooldown <= 0) {
            pu.fireCooldown = 1.1;
            this.applyPlayerDamage(6, 'Caught by Police');
          }
        } else if (canShoot && dist3d < 240 && pu.fireCooldown <= 0) {
          pu.fireCooldown = Math.max(0.45, 1.35 - star * 0.14);
          this.firePoliceShot(pu, ap, false);
        }
      } else if (pu.kind === 'boat') {
        const targetYaw = Math.atan2(dx, dz);
        let diff = targetYaw - pu.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        pu.yaw += THREE.MathUtils.clamp(diff, -2.1 * dt, 2.1 * dt);
        const speed = (85 + star * 24) * MPH_TO_WORLD_SPEED;
        if (horizDist > 26) {
          const nx = pu.pos.x + Math.sin(pu.yaw) * speed * dt;
          const nz = pu.pos.z + Math.cos(pu.yaw) * speed * dt;
          if (!this.world.isIslandLandAt(nx, nz)) {
            pu.pos.x = nx;
            pu.pos.z = nz;
            this.resolveObstacles(pu.pos, 3.8);
          }
        }
        pu.pos.y = WATER_LEVEL + Math.sin(this.elapsed * 2.5 + pu.id) * 0.35;
        if (canShoot && dist3d < 340 && pu.fireCooldown <= 0) {
          pu.fireCooldown = Math.max(0.48, 1.25 - star * 0.12);
          this.firePoliceShot(pu, ap, false);
        } else if (dist3d < 24 && this.mode === 'boat') {
          this.wantedDecayTimer = 30;
        }
      } else if (pu.kind === 'heli') {
        // Orbit dynamically above the player
        const desiredAngle = Math.atan2(pu.pos.z - ap.z, pu.pos.x - ap.x) + pu.orbitSign * 0.72 * dt;
        const tx = ap.x + Math.cos(desiredAngle) * pu.orbitRadius;
        const tz = ap.z + Math.sin(desiredAngle) * pu.orbitRadius;
        const ty = Math.max(this.world.groundHeightAt(tx, tz) + 38, ap.y + pu.altOffset);
        const toX = tx - pu.pos.x;
        const toY = ty - pu.pos.y;
        const toZ = tz - pu.pos.z;
        const spd = (80 + star * 16) * MPH_TO_WORLD_SPEED;
        const len = Math.max(1, Math.hypot(toX, toY, toZ));
        const step = Math.min(len, spd * dt);
        pu.pos.x += (toX / len) * step;
        pu.pos.y += (toY / len) * step;
        pu.pos.z += (toZ / len) * step;
        pu.yaw = Math.atan2(dx, dz);
        pu.pitch = 0.14;
        pu.roll = -pu.orbitSign * 0.22;
        if (pu.rotor) pu.rotor.rotation.y += dt * 24;
        if (pu.tailRotor) pu.tailRotor.rotation.x += dt * 30;

        if (canShoot && dist3d < 380 && pu.fireCooldown <= 0) {
          pu.fireCooldown = Math.max(0.42, 1.15 - star * 0.12);
          this.firePoliceShot(pu, ap, true);
        }
      } else {
        // Dogfighting Police Fighter Jet!
        pu.diveTimer = Math.max(0, pu.diveTimer - dt);
        let targetX = ap.x;
        let targetY = Math.max(this.world.groundHeightAt(ap.x, ap.z) + 55, ap.y + 18);
        let targetZ = ap.z;
        if (pu.diveTimer > 0) {
          // Pull up & bank away briefly after a pass for authentic dogfight rhythm
          targetX = ap.x + pu.orbitSign * 260;
          targetY = ap.y + 120;
          targetZ = ap.z + Math.cos(pu.yaw) * 260;
        } else if (dist3d < 120) {
          pu.diveTimer = 2.6;
        }

        const tdx = targetX - pu.pos.x;
        const tdy = targetY - pu.pos.y;
        const tdz = targetZ - pu.pos.z;
        const tHoriz = Math.max(1, Math.hypot(tdx, tdz));
        const targetYaw = Math.atan2(tdx, tdz);
        let diff = targetYaw - pu.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        pu.yaw += THREE.MathUtils.clamp(diff, -1.6 * dt, 1.6 * dt);
        const targetPitch = THREE.MathUtils.clamp(-Math.atan2(tdy, tHoriz), -0.65, 0.55);
        pu.pitch = THREE.MathUtils.damp(pu.pitch, targetPitch, 3.2, dt);
        const targetRoll = THREE.MathUtils.clamp(-diff * 1.4, -0.95, 0.95);
        pu.roll = THREE.MathUtils.damp(pu.roll, targetRoll, 4.0, dt);

        const spd = (190 + star * 42) * MPH_TO_WORLD_SPEED;
        const fwd = _fwd.set(0, 0, 1).applyEuler(new THREE.Euler(pu.pitch, pu.yaw, 0, 'YXZ')).normalize();
        pu.pos.addScaledVector(fwd, spd * dt);
        const minAirY = this.world.groundHeightAt(pu.pos.x, pu.pos.z) + 28;
        if (pu.pos.y < minAirY) pu.pos.y = minAirY;
        if (pu.flame) {
          pu.flame.scale.set(1, 0.75 + Math.random() * 0.65, 1);
        }

        // Open fire on player when aligned during attack pass
        if (canShoot && pu.diveTimer <= 0 && dist3d < 560 && Math.abs(diff) < 0.55 && pu.fireCooldown <= 0) {
          pu.fireCooldown = Math.max(0.32, 0.95 - star * 0.1);
          this.firePoliceShot(pu, ap, true);
        }
      }

      // Check player vehicle ramming ground/water police units
      if ((this.mode === 'car' || this.mode === 'bike' || this.mode === 'boat') && (pu.kind === 'car' || pu.kind === 'boat')) {
        if (dist3d < 10.5) {
          this.damagePoliceUnit(i, 65);
          this.wantedDecayTimer = 30;
          continue;
        }
      }

      pu.root.position.copy(pu.pos);
      pu.root.rotation.order = 'YXZ';
      pu.root.rotation.set(pu.pitch, pu.yaw, pu.roll);
    }
  }

  private resolveObstacles(pos: THREE.Vector3, pad: number, minClearTop = 0.35): boolean {
    let hit = false;
    for (const o of this.world.obstacles) {
      const minY = o.minY ?? 0;
      if (pos.y >= o.topY - minClearTop || pos.y + 1.6 < minY) continue;
      if (o.shape === 'cylinder' && o.cx !== undefined && o.cz !== undefined) {
        const r = this.obstacleRadiusAtY(o, pos.y) + pad;
        const dx = pos.x - o.cx;
        const dz = pos.z - o.cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r) {
          hit = true;
          const dist = Math.sqrt(d2);
          if (dist > 0.001) {
            pos.x = o.cx + (dx / dist) * r;
            pos.z = o.cz + (dz / dist) * r;
          } else {
            pos.x = o.cx + r;
          }
        }
      } else if (pos.x > o.minX - pad && pos.x < o.maxX + pad && pos.z > o.minZ - pad && pos.z < o.maxZ + pad) {
        hit = true;
        const dL = Math.abs(pos.x - (o.minX - pad));
        const dR = Math.abs(o.maxX + pad - pos.x);
        const dB = Math.abs(pos.z - (o.minZ - pad));
        const dF = Math.abs(o.maxZ + pad - pos.z);
        const m = Math.min(dL, dR, dB, dF);
        if (m === dL) pos.x = o.minX - pad;
        else if (m === dR) pos.x = o.maxX + pad;
        else if (m === dB) pos.z = o.minZ - pad;
        else pos.z = o.maxZ + pad;
      }
    }
    return hit;
  }

  private pointHitsObstacle(pos: THREE.Vector3, pad: number): boolean {
    for (const o of this.world.obstacles) {
      const minY = o.minY ?? 0;
      if (pos.y > o.topY + pad || pos.y < minY - pad) continue;
      if (o.shape === 'cylinder' && o.cx !== undefined && o.cz !== undefined) {
        const r = this.obstacleRadiusAtY(o, pos.y) + pad;
        const dx = pos.x - o.cx;
        const dz = pos.z - o.cz;
        if (dx * dx + dz * dz < r * r) return true;
      } else if (pos.x > o.minX - pad && pos.x < o.maxX + pad && pos.z > o.minZ - pad && pos.z < o.maxZ + pad) {
        return true;
      }
    }
    return false;
  }

  private raycastObstacles(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
    let best = maxDist;
    const invX = Math.abs(dir.x) > 1e-6 ? 1 / dir.x : Infinity;
    const invY = Math.abs(dir.y) > 1e-6 ? 1 / dir.y : Infinity;
    const invZ = Math.abs(dir.z) > 1e-6 ? 1 / dir.z : Infinity;

    for (const o of this.world.obstacles) {
      const minY = o.minY ?? 0;
      const tx1 = (o.minX - origin.x) * invX;
      const tx2 = (o.maxX - origin.x) * invX;
      let tmin = Math.min(tx1, tx2);
      let tmax = Math.max(tx1, tx2);

      const ty1 = (minY - origin.y) * invY;
      const ty2 = (o.topY - origin.y) * invY;
      tmin = Math.max(tmin, Math.min(ty1, ty2));
      tmax = Math.min(tmax, Math.max(ty1, ty2));

      const tz1 = (o.minZ - origin.z) * invZ;
      const tz2 = (o.maxZ - origin.z) * invZ;
      tmin = Math.max(tmin, Math.min(tz1, tz2));
      tmax = Math.min(tmax, Math.max(tz1, tz2));

      if (tmax >= Math.max(0, tmin) && tmin < best) {
        if (o.shape === 'cylinder' && o.cx !== undefined && o.cz !== undefined) {
          const hitT = Math.max(0, tmin);
          const hx = origin.x + dir.x * hitT;
          const hy = origin.y + dir.y * hitT;
          const hz = origin.z + dir.z * hitT;
          const r = this.obstacleRadiusAtY(o, hy);
          if ((hx - o.cx) * (hx - o.cx) + (hz - o.cz) * (hz - o.cz) <= r * r + 4) {
            best = hitT;
          }
        } else {
          best = Math.max(0, tmin);
        }
      }
    }
    return best;
  }

  private spawnNpcTraffic() {
    const bodyGeo = new THREE.BoxGeometry(4.6, 1.44, 9.8); // Exact 2x scale!
    const cabinGeo = new THREE.BoxGeometry(3.8, 1.36, 4.7);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.42 });
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.16, metalness: 0.68 });

    this.npcCarBodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, NPC_CAR_COUNT);
    this.npcCarCabinInst = new THREE.InstancedMesh(cabinGeo, cabinMat, NPC_CAR_COUNT);
    this.npcCarBodyInst.frustumCulled = false;
    this.npcCarCabinInst.frustumCulled = false;

    const palette = [
      0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xf8fafc,
      0x8b5cf6, 0xf97316, 0x06b6d4, 0xeab308, 0xec4899,
      0x64748b, 0x14b8a6,
    ];
    const tmpColor = new THREE.Color();
    const halfLaneInner = CITY_AVENUE_WIDTH * 0.15; // ~5.0
    const halfLaneOuter = CITY_AVENUE_WIDTH * 0.34; // ~11.2
    let idx = 0;

    const registerCar = (
      axis: 0 | 1,
      fixed: number,
      min: number,
      max: number,
      dir: 1 | -1,
      ratio: number,
      speedMph: number
    ) => {
      if (idx >= NPC_CAR_COUNT) return;
      const t = min + ratio * (max - min);
      const x = axis === 0 ? t : fixed;
      const z = axis === 0 ? fixed : t;
      this.npcCarX[idx] = x;
      this.npcCarY[idx] = 0.15;
      this.npcCarZ[idx] = z;
      this.npcCarYaw[idx] = axis === 0 ? (dir === 1 ? Math.PI / 2 : -Math.PI / 2) : dir === 1 ? 0 : Math.PI;
      this.npcCarSpeed[idx] = speedMph * MPH_TO_WORLD_SPEED;
      this.npcCarHp[idx] = 85;
      this.npcCarRespawn[idx] = 0;
      this.npcCarMin[idx] = min;
      this.npcCarMax[idx] = max;
      this.npcCarAxis[idx] = axis;
      this.npcCarDir[idx] = dir;
      this.npcCarAlive[idx] = 1;

      tmpColor.setHex(palette[(idx * 7 + (axis * 3)) % palette.length]);
      this.npcCarBodyInst.setColorAt(idx, tmpColor);
      this.writeCarInstance(idx);
      idx++;
    };

    const registerRingCar = (
      radius: number,
      dir: 1 | -1,
      angle: number,
      speedMph: number
    ) => {
      if (idx >= NPC_CAR_COUNT) return;
      this.npcCarX[idx] = Math.cos(angle) * radius;
      this.npcCarY[idx] = 0.15;
      this.npcCarZ[idx] = Math.sin(angle) * radius;
      this.npcCarYaw[idx] = dir === 1 ? -angle : Math.PI - angle;
      this.npcCarSpeed[idx] = speedMph * MPH_TO_WORLD_SPEED;
      this.npcCarHp[idx] = 85;
      this.npcCarRespawn[idx] = 0;
      this.npcCarMin[idx] = angle;
      this.npcCarMax[idx] = radius;
      this.npcCarAxis[idx] = 2;
      this.npcCarDir[idx] = dir;
      this.npcCarAlive[idx] = 1;

      tmpColor.setHex(palette[(idx * 7 + 5) % palette.length]);
      this.npcCarBodyInst.setColorAt(idx, tmpColor);
      this.writeCarInstance(idx);
      idx++;
    };

    // 788 NPC cars on CITY ISLAND (halved from 1,575; 9 N-S + 9 E-W avenues × 4 lanes)
    for (let ai = 0; ai < 9; ai++) {
      const off = -2000 + ai * 500;
      // N-S avenue (axis = 1, x fixed)
      for (let lane = 0; lane < 4; lane++) {
        const dir: 1 | -1 = lane < 2 ? 1 : -1;
        const laneOff = lane === 0 ? halfLaneInner : lane === 1 ? halfLaneOuter : lane === 2 ? -halfLaneInner : -halfLaneOuter;
        const perLane = 11;
        for (let k = 0; k < perLane && idx < NPC_CAR_CITY_COUNT; k++) {
          const jitter = ((k * 37 + ai * 13 + lane * 19) % 100) * 0.002;
          const r = ((k / perLane) + jitter) % 1;
          const spdMph = 24 + ((k + ai * 3 + lane * 5) % 24);
          registerCar(1, 6000 + off + laneOff, -2340, 2340, dir, r, spdMph);
        }
      }
      // E-W avenue (axis = 0, z fixed)
      for (let lane = 0; lane < 4; lane++) {
        const dir: 1 | -1 = lane < 2 ? 1 : -1;
        const laneOff = lane === 0 ? halfLaneInner : lane === 1 ? halfLaneOuter : lane === 2 ? -halfLaneInner : -halfLaneOuter;
        const perLane = 11;
        for (let k = 0; k < perLane && idx < NPC_CAR_CITY_COUNT; k++) {
          const jitter = ((k * 29 + ai * 17 + lane * 11) % 100) * 0.002;
          const r = ((k / perLane) + jitter) % 1;
          const spdMph = 24 + ((k + ai * 5 + lane * 7) % 24);
          registerCar(0, off + laneOff, 3660, 8340, dir, r, spdMph);
        }
      }
    }

    // 337 NPC cars on AIRPORT ISLAND — strictly inside drawn asphalt taxiways (4 lanes each)
    const airportTargetEnd = idx + NPC_CAR_AIRPORT_COUNT;
    const mainTaxiLanes = [
      { off: 7.2, dir: 1 as const, count: 37 },
      { off: 15.8, dir: 1 as const, count: 37 },
      { off: -7.2, dir: -1 as const, count: 36 },
      { off: -15.8, dir: -1 as const, count: 36 },
    ];
    for (let li = 0; li < mainTaxiLanes.length && idx < airportTargetEnd; li++) {
      const lane = mainTaxiLanes[li];
      const fz = 5300 + lane.off;
      for (let k = 0; k < lane.count && idx < airportTargetEnd; k++) {
        const r = ((k / lane.count) + ((k * 19 + li * 7) % 100) * 0.002) % 1;
        registerCar(0, fz, -2360, 2360, lane.dir, r, 22 + ((k + li * 5) % 23));
      }
    }
    const sideTaxiOffsets = [
      { off: 6.2, dir: 1 as const },
      { off: 14.2, dir: 1 as const },
      { off: -6.2, dir: -1 as const },
      { off: -14.2, dir: -1 as const },
    ];
    for (let ti = 0; ti < AIRPORT_SIDE_TAXI_XS.length && idx < airportTargetEnd; ti++) {
      const tx = AIRPORT_SIDE_TAXI_XS[ti];
      for (let li = 0; li < sideTaxiOffsets.length && idx < airportTargetEnd; li++) {
        const lane = sideTaxiOffsets[li];
        const fx = tx + lane.off;
        const perLane = 16;
        for (let k = 0; k < perLane && idx < airportTargetEnd; k++) {
          const r = ((k / perLane) + ((k * 23 + ti * 13 + li * 11) % 100) * 0.002) % 1;
          registerCar(1, fx, 5230, 7170, lane.dir, r, 20 + ((k + ti * 3 + li * 5) % 21));
        }
      }
    }

    // Remaining half (2,250 cars) strictly on the 360° PERIMETER RING HIGHWAY circle!
    const fwyLaneInner = ROAD_WIDTH * 0.14;
    const fwyLaneOuter = ROAD_WIDTH * 0.34;
    const ringRemaining = NPC_CAR_COUNT - idx;
    const ringPerLane = Math.ceil(ringRemaining / 4);
    for (let lane = 0; lane < 4 && idx < NPC_CAR_COUNT; lane++) {
      const dir: 1 | -1 = lane < 2 ? 1 : -1;
      const radOff = lane === 0 ? fwyLaneInner : lane === 1 ? fwyLaneOuter : lane === 2 ? -fwyLaneInner : -fwyLaneOuter;
      const radius = WORLD_RING_RADIUS + radOff;
      for (let k = 0; k < ringPerLane && idx < NPC_CAR_COUNT; k++) {
        const angle = ((k / ringPerLane) + ((k * 17 + lane * 23) % 100) * 0.0008) * Math.PI * 2;
        registerRingCar(radius, dir, angle, 55 + ((k + lane * 9) % 36));
      }
    }

    // Ensure any unused slot is scaled down cleanly
    for (let i = idx; i < NPC_CAR_COUNT; i++) {
      this.npcCarAlive[i] = 0;
      this.writeCarInstance(i);
    }

    this.npcCarBodyInst.instanceMatrix.needsUpdate = true;
    this.npcCarCabinInst.instanceMatrix.needsUpdate = true;
    if (this.npcCarBodyInst.instanceColor) this.npcCarBodyInst.instanceColor.needsUpdate = true;
    this.npcCarBodyInst.computeBoundingSphere();
    this.npcCarCabinInst.computeBoundingSphere();
    this.scene.add(this.npcCarBodyInst, this.npcCarCabinInst);
  }

  private spawnNpcPeople() {
    const torsoGeo = new THREE.BoxGeometry(1.36, 2.75, 0.82); // Exact 2x scale!
    const headGeo = new THREE.BoxGeometry(0.92, 0.92, 0.92);
    const torsoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });

    this.npcPedTorsoInst = new THREE.InstancedMesh(torsoGeo, torsoMat, NPC_PED_COUNT);
    this.npcPedHeadInst = new THREE.InstancedMesh(headGeo, headMat, NPC_PED_COUNT);
    this.npcPedTorsoInst.frustumCulled = false;
    this.npcPedHeadInst.frustumCulled = false;

    const shirts = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0xa855f7, 0x06b6d4, 0xf97316, 0xec4899, 0xe2e8f0, 0x84cc16];
    const skins = [0xfde68a, 0xe5b887, 0xc68642, 0x8d5524, 0xf1c27d];
    const tmpColor = new THREE.Color();
    let idx = 0;

    const registerPed = (x: number, z: number, axis: 0 | 1, span: number) => {
      if (idx >= NPC_PED_COUNT) return;
      const dir: 1 | -1 = idx % 2 === 0 ? 1 : -1;
      this.npcPedX[idx] = x;
      this.npcPedY[idx] = 0;
      this.npcPedZ[idx] = z;
      this.npcPedHomeX[idx] = x;
      this.npcPedHomeZ[idx] = z;
      this.npcPedYaw[idx] = axis === 0 ? (dir === 1 ? Math.PI / 2 : -Math.PI / 2) : dir === 1 ? 0 : Math.PI;
      this.npcPedPhase[idx] = (idx * 1.37) % (Math.PI * 2);
      this.npcPedSpeed[idx] = (3.0 + (idx % 5) * 0.45) * MPH_TO_WORLD_SPEED; // Realistic 3-5 mph walk
      this.npcPedSpan[idx] = span;
      this.npcPedHp[idx] = 35;
      this.npcPedRespawn[idx] = 0;
      this.npcPedPanic[idx] = 0;
      this.npcPedAxis[idx] = axis;
      this.npcPedDir[idx] = dir;
      this.npcPedAlive[idx] = 1;

      tmpColor.setHex(shirts[(idx * 5) % shirts.length]);
      this.npcPedTorsoInst.setColorAt(idx, tmpColor);
      tmpColor.setHex(skins[(idx * 3) % skins.length]);
      this.npcPedHeadInst.setColorAt(idx, tmpColor);
      this.writePedInstance(idx);
      idx++;
    };

    // 9,075 Pedestrians spread EVENLY across the entire 10×10 City Island grid (halved from 18,150)
    const gridSide = 96; // 96 × 96 = 9,216 uniform cells covering [3750..8250] × [-2250..2250]
    const cellW = 4500 / gridSide;
    const cellD = 4500 / gridSide;
    const probe = new THREE.Vector3();
    for (let cellIdx = 0; idx < NPC_PED_CITY_COUNT && cellIdx < gridSide * gridSide; cellIdx++) {
      const gx = cellIdx % gridSide;
      const gz = Math.floor(cellIdx / gridSide);
      // Slight deterministic jitter inside each cell so crowds look natural yet completely uniform
      const jx = (((cellIdx * 37) % 19) / 18 - 0.5) * cellW * 0.72;
      const jz = (((cellIdx * 53) % 19) / 18 - 0.5) * cellD * 0.72;
      let px = 3750 + (gx + 0.5) * cellW + jx;
      let pz = -2250 + (gz + 0.5) * cellD + jz;

      // If cell lands inside a building footprint, nudge cleanly onto the nearest avenue sidewalk
      probe.set(px, 2.0, pz);
      if (this.pointHitsObstacle(probe, 2.5)) {
        const localX = ((px - 6000) % 500 + 750) % 500 - 250;
        const localZ = ((pz % 500) + 750) % 500 - 250;
        const sideSignX = localX >= 0 ? 1 : -1;
        const sideSignZ = localZ >= 0 ? 1 : -1;
        if (Math.abs(localX) > Math.abs(localZ)) {
          px = Math.round((px - 6000) / 500) * 500 + 6000 - sideSignX * 22;
        } else {
          pz = Math.round(pz / 500) * 500 - sideSignZ * 22;
        }
        // Final safety push out of any nearby obstacle
        probe.set(px, 2.0, pz);
        this.resolveObstacles(probe, 2.8);
        px = THREE.MathUtils.clamp(probe.x, 3720, 8280);
        pz = THREE.MathUtils.clamp(probe.z, -2280, 2280);
      }

      // Push pedestrians strictly off City Island streets onto the nearest sidewalk
      if (isOnCityStreet(px, pz)) {
        const aveX = Math.round((px - 6000) / 500) * 500 + 6000;
        const aveZ = Math.round(pz / 500) * 500;
        if (Math.abs(px - 6000) < 2050 && Math.abs(px - aveX) < CITY_ROAD_CLEAR) {
          px = aveX + (px >= aveX ? 1 : -1) * (CITY_ROAD_CLEAR + 2.5);
        }
        if (Math.abs(pz) < 2050 && Math.abs(pz - aveZ) < CITY_ROAD_CLEAR) {
          pz = aveZ + (pz >= aveZ ? 1 : -1) * (CITY_ROAD_CLEAR + 2.5);
        }
      }

      // Push pedestrians strictly outside the City fountain and park ponds
      for (const wf of CITY_WATER_FEATURES) {
        const wdx = px - wf.x;
        const wdz = pz - wf.z;
        const wDist = Math.hypot(wdx, wdz);
        const minR = wf.r + 5;
        if (wDist < minR) {
          const ang = wDist > 0.01 ? Math.atan2(wdz, wdx) : ((cellIdx * 0.6180339) % 1) * Math.PI * 2;
          px = wf.x + Math.cos(ang) * minR;
          pz = wf.z + Math.sin(ang) * minR;
        }
      }

      registerPed(px, pz, cellIdx % 2 === 0 ? 0 : 1, 28 + (cellIdx % 38));
    }

    // 50 Desert Village Pedestrians wandering around the oasis well, stalls & adobe houses
    const [dvx, dvz] = DESERT_VILLAGE_CENTER;
    for (let d = 0; d < NPC_PED_DESERT_COUNT && idx < NPC_PED_COUNT; d++) {
      const ang = (d / NPC_PED_DESERT_COUNT) * Math.PI * 2 + (d % 5) * 0.17;
      const rad = d < 18 ? 24 + (d % 4) * 5.5 : d < 36 ? 52 + (d % 3) * 10 : 72 + (d % 4) * 8;
      probe.set(dvx + Math.cos(ang) * rad, 2.0, dvz + Math.sin(ang) * rad);
      this.resolveObstacles(probe, 2.6);
      registerPed(probe.x, probe.z, d % 2 === 0 ? 0 : 1, 18 + (d % 16));
    }

    // Remaining Pedestrians (7,800) on AIRPORT ISLAND walkable plazas & aprons — strictly off all taxiways & runways
    const nudgeOffAirportRoad = (x: number, z: number, seed: number): [number, number] => {
      let rx = x;
      let rz = z;
      if (Math.abs(rx) <= 2420 && Math.abs(rz - 5300) <= AIRPORT_MAIN_TAXI_CLEAR) {
        rz = rz >= 5300 ? 5300 + AIRPORT_MAIN_TAXI_CLEAR + 10 : 5300 - AIRPORT_MAIN_TAXI_CLEAR - 10;
      }
      if (rz >= 5190 && rz <= 7210) {
        for (const tx of AIRPORT_SIDE_TAXI_XS) {
          if (Math.abs(rx - tx) <= AIRPORT_SIDE_TAXI_CLEAR) {
            rx = rx >= tx ? tx + AIRPORT_SIDE_TAXI_CLEAR + 12 : tx - AIRPORT_SIDE_TAXI_CLEAR - 12;
          }
        }
      }
      if (Math.abs(rx) <= 2320) {
        for (const rwz of AIRPORT_RUNWAY_ZS) {
          if (Math.abs(rz - rwz) <= 50) {
            rz = rz >= rwz ? rwz + 58 : rwz - 58;
          }
        }
      }
      // Keep out of parked aircraft lineup along z = 5560
      if (Math.abs(rx) < 960 && Math.abs(rz - 5560) < 42) {
        rz = rz >= 5560 ? 5608 : 5512;
      }
      probe.set(rx, 2.0, rz);
      this.resolveObstacles(probe, 2.6);
      rx = probe.x;
      rz = probe.z;
      if (isOnAirportRoad(rx, rz)) {
        // Fallback cleanly to the open entrance plaza south of all taxiways
        rx = -1950 + ((seed * 131) % 3900);
        rz = 4540 + ((seed * 29) % 340);
      }
      return [rx, rz];
    };
    while (idx < NPC_PED_COUNT) {
      const i = idx - NPC_PED_CITY_COUNT - NPC_PED_DESERT_COUNT;
      let ax: number;
      let az: number;
      let axis: 0 | 1;
      let span: number;
      if (i < 1500) {
        // Open apron promenade between main taxiway (z=5300) and runway 1 (z=5900)
        ax = -2150 + ((i * 83) % 4300);
        az = 5345 + ((i * 41) % 490);
        axis = i % 2 === 0 ? 0 : 1;
        span = 36 + (i % 34);
      } else if (i < 2400) {
        // North concourse side strips between terminal & main taxiway
        ax = -2200 + ((i * 113) % 4400);
        az = 5100 + ((i * 37) % 160);
        axis = 0;
        span = 40 + (i % 36);
      } else {
        // Airport entrance plaza south of terminal & clear of every road
        ax = -1950 + ((i * 131) % 3900);
        az = 4540 + ((i * 29) % 340);
        axis = i % 2 === 0 ? 0 : 1;
        span = 38 + (i % 34);
      }
      const [px, pz] = nudgeOffAirportRoad(ax, az, i);
      registerPed(px, pz, axis, span);
    }

    this.npcPedTorsoInst.instanceMatrix.needsUpdate = true;
    this.npcPedHeadInst.instanceMatrix.needsUpdate = true;
    if (this.npcPedTorsoInst.instanceColor) this.npcPedTorsoInst.instanceColor.needsUpdate = true;
    if (this.npcPedHeadInst.instanceColor) this.npcPedHeadInst.instanceColor.needsUpdate = true;
    this.npcPedTorsoInst.computeBoundingSphere();
    this.npcPedHeadInst.computeBoundingSphere();
    this.scene.add(this.npcPedTorsoInst, this.npcPedHeadInst);
  }

  private spawnAmbientHelicopters() {
    // 2 patrolling helicopters circling smoothly above the Airport skies!
    const configs = [
      {
        def: {
          id: 'ai_heli_patrol_1',
          name: 'Airport Patrol',
          kind: 'helicopter' as const,
          style: 'heli_rescue' as const,
          topSpeedMph: 200,
          takeoffSpeedMph: 0,
          color: 0x0ea5e9,
          accent: 0xf8fafc,
          spawnOffset: [0, 0, 0] as [number, number, number],
          yaw: 0,
        },
        cx: 0,
        cz: 5850,
        radius: 860,
        altitude: 165,
        angle: 0,
        speed: 0.14,
      },
      {
        def: {
          id: 'ai_heli_patrol_2',
          name: 'Security Chopper',
          kind: 'helicopter' as const,
          style: 'heli_blackhawk' as const,
          topSpeedMph: 200,
          takeoffSpeedMph: 0,
          color: 0x334155,
          accent: 0xfacc15,
          spawnOffset: [0, 0, 0] as [number, number, number],
          yaw: 0,
        },
        cx: 120,
        cz: 6550,
        radius: 1180,
        altitude: 215,
        angle: Math.PI,
        speed: -0.1,
      },
    ];
    for (const cfg of configs) {
      const rig = buildAircraftModel(cfg.def);
      this.scene.add(rig.root);
      this.ambientHelis.push({
        rig,
        cx: cfg.cx,
        cz: cfg.cz,
        radius: cfg.radius,
        altitude: cfg.altitude,
        angle: cfg.angle,
        speed: cfg.speed,
      });
    }
  }

  private updateNpcs(dt: number) {
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    const nearCarR2 = 1600 * 1600;
    const nearPedR2 = 1200 * 1200;

    let carDirty = false;
    const carSliceStart = this.npcCarMatSlice;
    const carSliceStep = this.isSoftwareGl ? 900 : 2200;
    const carSliceEnd = Math.min(NPC_CAR_COUNT, carSliceStart + carSliceStep);
    this.npcCarMatSlice = carSliceEnd >= NPC_CAR_COUNT ? 0 : carSliceEnd;

    for (let i = 0; i < NPC_CAR_COUNT; i++) {
      if (!this.npcCarAlive[i]) {
        this.npcCarRespawn[i] -= dt;
        if (this.npcCarRespawn[i] <= 0) {
          this.npcCarAlive[i] = 1;
          this.npcCarHp[i] = 85;
          this.writeCarInstance(i);
          carDirty = true;
        }
        continue;
      }

      const dir = this.npcCarDir[i];
      const delta = this.npcCarSpeed[i] * dir * dt;
      if (this.npcCarAxis[i] === 0) {
        let nx = this.npcCarX[i] + delta;
        if (nx > this.npcCarMax[i]) {
          nx = this.npcCarMax[i];
          this.npcCarDir[i] = -1;
          this.npcCarYaw[i] = -Math.PI / 2;
        } else if (nx < this.npcCarMin[i]) {
          nx = this.npcCarMin[i];
          this.npcCarDir[i] = 1;
          this.npcCarYaw[i] = Math.PI / 2;
        }
        this.npcCarX[i] = nx;
      } else if (this.npcCarAxis[i] === 1) {
        let nz = this.npcCarZ[i] + delta;
        if (nz > this.npcCarMax[i]) {
          nz = this.npcCarMax[i];
          this.npcCarDir[i] = -1;
          this.npcCarYaw[i] = Math.PI;
        } else if (nz < this.npcCarMin[i]) {
          nz = this.npcCarMin[i];
          this.npcCarDir[i] = 1;
          this.npcCarYaw[i] = 0;
        }
        this.npcCarZ[i] = nz;
      } else {
        const radius = this.npcCarMax[i];
        const ang = this.npcCarMin[i] + delta / Math.max(1, radius);
        this.npcCarMin[i] = ang;
        this.npcCarX[i] = Math.cos(ang) * radius;
        this.npcCarZ[i] = Math.sin(ang) * radius;
        this.npcCarYaw[i] = dir === 1 ? -ang : Math.PI - ang;
      }

      const dx = this.npcCarX[i] - camX;
      const dz = this.npcCarZ[i] - camZ;
      if (dx * dx + dz * dz < nearCarR2 || (i >= carSliceStart && i < carSliceEnd)) {
        this.writeCarInstance(i);
        carDirty = true;
      }
    }

    if (carDirty) {
      this.npcCarBodyInst.instanceMatrix.needsUpdate = true;
      this.npcCarCabinInst.instanceMatrix.needsUpdate = true;
    }

    let pedDirty = false;
    const pedSliceStart = this.npcPedMatSlice;
    const pedSliceStep = this.isSoftwareGl ? 1000 : 2600;
    const pedSliceEnd = Math.min(NPC_PED_COUNT, pedSliceStart + pedSliceStep);
    this.npcPedMatSlice = pedSliceEnd >= NPC_PED_COUNT ? 0 : pedSliceEnd;

    for (let i = 0; i < NPC_PED_COUNT; i++) {
      if (!this.npcPedAlive[i]) {
        this.npcPedRespawn[i] -= dt;
        if (this.npcPedRespawn[i] <= 0) {
          this.npcPedAlive[i] = 1;
          this.npcPedHp[i] = 35;
          this.npcPedPanic[i] = 0;
          this.npcPedX[i] = this.npcPedHomeX[i];
          this.npcPedZ[i] = this.npcPedHomeZ[i];
          this.writePedInstance(i);
          pedDirty = true;
        }
        continue;
      }

      const panic = this.npcPedPanic[i];
      if (panic > 0) this.npcPedPanic[i] = Math.max(0, panic - dt);
      const speedMult = panic > 0 ? 2.6 : 1;
      const dir = this.npcPedDir[i];
      const move = this.npcPedSpeed[i] * speedMult * dir * dt;
      if (this.npcPedAxis[i] === 0) {
        let nx = this.npcPedX[i] + move;
        const hx = this.npcPedHomeX[i];
        const sp = this.npcPedSpan[i];
        if (nx > hx + sp) {
          this.npcPedDir[i] = -1;
          this.npcPedYaw[i] = -Math.PI / 2;
        } else if (nx < hx - sp) {
          this.npcPedDir[i] = 1;
          this.npcPedYaw[i] = Math.PI / 2;
        }
        // Keep pedestrians from walking into the City fountain, park ponds, or onto the streets
        if (i < NPC_PED_CITY_COUNT) {
          const pz = this.npcPedZ[i];
          let blocked = isOnCityStreet(nx, pz);
          if (!blocked) {
            for (const wf of CITY_WATER_FEATURES) {
              const wdx = nx - wf.x;
              const wdz = pz - wf.z;
              const minR = wf.r + 2;
              if (wdx * wdx + wdz * wdz < minR * minR) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) {
            nx = this.npcPedX[i];
            this.npcPedDir[i] = (dir * -1) as 1 | -1;
            this.npcPedYaw[i] = this.npcPedDir[i] === 1 ? Math.PI / 2 : -Math.PI / 2;
          }
        } else if (i >= NPC_PED_CITY_COUNT + NPC_PED_DESERT_COUNT && isOnAirportRoad(nx, this.npcPedZ[i])) {
          nx = this.npcPedX[i];
          this.npcPedDir[i] = (dir * -1) as 1 | -1;
          this.npcPedYaw[i] = this.npcPedDir[i] === 1 ? Math.PI / 2 : -Math.PI / 2;
        }
        this.npcPedX[i] = nx;
      } else {
        let nz = this.npcPedZ[i] + move;
        const hz = this.npcPedHomeZ[i];
        const sp = this.npcPedSpan[i];
        if (nz > hz + sp) {
          this.npcPedDir[i] = -1;
          this.npcPedYaw[i] = Math.PI;
        } else if (nz < hz - sp) {
          this.npcPedDir[i] = 1;
          this.npcPedYaw[i] = 0;
        }
        if (i < NPC_PED_CITY_COUNT) {
          const px = this.npcPedX[i];
          let blocked = isOnCityStreet(px, nz);
          if (!blocked) {
            for (const wf of CITY_WATER_FEATURES) {
              const wdx = px - wf.x;
              const wdz = nz - wf.z;
              const minR = wf.r + 2;
              if (wdx * wdx + wdz * wdz < minR * minR) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) {
            nz = this.npcPedZ[i];
            this.npcPedDir[i] = (dir * -1) as 1 | -1;
            this.npcPedYaw[i] = this.npcPedDir[i] === 1 ? 0 : Math.PI;
          }
        } else if (i >= NPC_PED_CITY_COUNT + NPC_PED_DESERT_COUNT && isOnAirportRoad(this.npcPedX[i], nz)) {
          nz = this.npcPedZ[i];
          this.npcPedDir[i] = (dir * -1) as 1 | -1;
          this.npcPedYaw[i] = this.npcPedDir[i] === 1 ? 0 : Math.PI;
        }
        this.npcPedZ[i] = nz;
      }

      const dx = this.npcPedX[i] - camX;
      const dz = this.npcPedZ[i] - camZ;
      if (dx * dx + dz * dz < nearPedR2) {
        this.npcPedPhase[i] += dt * (panic > 0 ? 15 : 8.5);
        this.writePedInstance(i);
        pedDirty = true;
      } else if (i >= pedSliceStart && i < pedSliceEnd) {
        this.writePedInstance(i);
        pedDirty = true;
      }
    }

    if (pedDirty) {
      this.npcPedTorsoInst.instanceMatrix.needsUpdate = true;
      this.npcPedHeadInst.instanceMatrix.needsUpdate = true;
    }
  }

  // Main Simulation Step
  private update(dt: number) {
    this.elapsed += dt;

    // Cooldowns
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.bombCooldown = Math.max(0, this.bombCooldown - dt);
    this.missileCooldown = Math.max(0, this.missileCooldown - dt);
    this.clusterCooldown = Math.max(0, this.clusterCooldown - dt);
    this.napalmCooldown = Math.max(0, this.napalmCooldown - dt);
    this.rocketCooldown = Math.max(0, this.rocketCooldown - dt);
    this.laserCooldown = Math.max(0, this.laserCooldown - dt);
    this.boostTimer = Math.max(0, this.boostTimer - dt);
    this.shieldTimer = Math.max(0, this.shieldTimer - dt);
    this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
    this.punchAnim = Math.max(0, this.punchAnim - dt);
    this.screenShake = Math.max(0, this.screenShake - dt * 2.4);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2);
    this.manualLookTimer = Math.max(0, this.manualLookTimer - dt);
    if (this.killFeedTimer > 0) {
      this.killFeedTimer -= dt;
      if (this.killFeedTimer <= 0) this.killFeed = null;
    }
    for (let i = 0; i < this.utilityCooldowns.length; i++) {
      this.utilityCooldowns[i] = Math.max(0, this.utilityCooldowns[i] - dt);
    }

    // Rotate airport radar & bob aerial balloons
    this.world.radarDish.rotation.y += dt * 1.1;
    for (const t of this.world.targets) {
      if (!t.alive) {
        t.respawnTimer -= dt;
        if (t.respawnTimer <= 0) {
          t.alive = true;
          t.hp = t.maxHp;
          t.mesh.visible = true;
        }
        continue;
      }
      if (t.kind === 'balloon') {
        const yOff = Math.sin(this.elapsed * 1.4 + t.id) * 2.5;
        t.mesh.position.y = t.basePosition.y + yOff;
        t.position.y = t.basePosition.y + yOff;
      }
    }

    // Gently scroll ocean wave texture
    const oceanMat = this.world.oceanMesh.material as THREE.MeshStandardMaterial;
    if (oceanMat.map) {
      oceanMat.map.offset.x += dt * 0.015;
      oceanMat.map.offset.y += dt * 0.009;
    }

    // Keep world alive even on start screen showcase orbit
    this.updateNpcs(dt);
    for (const ah of this.ambientHelis) {
      ah.angle += ah.speed * dt;
      const x = ah.cx + Math.cos(ah.angle) * ah.radius;
      const z = ah.cz + Math.sin(ah.angle) * ah.radius;
      const bob = Math.sin(this.elapsed * 0.9 + ah.radius * 0.01) * 4.5;
      const dir = ah.speed >= 0 ? 1 : -1;
      const tx = -Math.sin(ah.angle) * dir;
      const tz = Math.cos(ah.angle) * dir;
      ah.rig.root.position.set(x, ah.altitude + bob, z);
      ah.rig.root.rotation.order = 'YXZ';
      ah.rig.root.rotation.set(0.14, Math.atan2(tx, tz), -dir * 0.16);
      if (ah.rig.mainRotor) ah.rig.mainRotor.rotation.y += dt * 18;
      if (ah.rig.mainRotorRear) ah.rig.mainRotorRear.rotation.y -= dt * 18;
      if (ah.rig.tailRotor) ah.rig.tailRotor.rotation.x += dt * 24;
    }

    // Gentle wave bob on all unoccupied ocean boats
    for (let i = 0; i < this.boatStates.length; i++) {
      if (this.mode === 'boat' && i === this.activeBoatIndex) continue;
      const bs = this.boatStates[i];
      this.boatRigs[i].root.position.set(bs.pos.x, WATER_LEVEL + Math.sin(this.elapsed * 1.6 + i * 1.3) * 0.35, bs.pos.z);
      this.boatRigs[i].root.rotation.order = 'YXZ';
      this.boatRigs[i].root.rotation.set(Math.sin(this.elapsed * 1.2 + i) * 0.03, bs.yaw, Math.cos(this.elapsed * 1.4 + i) * 0.04);
    }

    if (!this.started) {
      // Gentle scenic showcase orbit framing the 2x 8-car hypercar lineup & 10 motorbikes
      const angle = Math.sin(this.elapsed * 0.18) * 0.55;
      this.camera.position.set(
        Math.sin(angle) * 76,
        24 + Math.sin(this.elapsed * 0.35) * 2.2,
        14 + Math.cos(angle) * 62
      );
      this.fpWeaponGroup.visible = false;
      this.camera.lookAt(0, 3.5, 4);
      this.sound.updateEngine(false, 0, false);
      return;
    }

    // Dead state: 5-second cinematic animation focusing on exact location & cause, then keep orbiting behind death card
    if (this.dead) {
      if (this.deathAnimTimer > 0) {
        this.deathAnimTimer = Math.max(0, this.deathAnimTimer - dt);
        this.deathHudTick += dt;
        if (this.deathHudTick >= 0.05 || this.deathAnimTimer <= 0) {
          this.deathHudTick = 0;
          this.pushHudSnapshot();
        }
      }
      if (this.sinking) {
        const sinkFloor = WATER_LEVEL - 16;
        if (this.mode === 'foot' && this.playerPos.y > sinkFloor) {
          this.playerPos.y = Math.max(sinkFloor, this.playerPos.y - 5.5 * dt);
          this.playerRig.root.position.copy(this.playerPos);
        } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
          const cs = this.carStates[this.activeCarIndex];
          cs.pos.y = Math.max(sinkFloor, cs.pos.y - 6.0 * dt);
          this.carRigs[this.activeCarIndex].root.position.copy(cs.pos);
          this.carRigs[this.activeCarIndex].body.rotation.x = Math.min(0.45, this.carRigs[this.activeCarIndex].body.rotation.x + dt * 0.45);
        } else if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
          const bs = this.bikeStates[this.activeBikeIndex];
          bs.pos.y = Math.max(sinkFloor, bs.pos.y - 6.5 * dt);
          this.bikeRigs[this.activeBikeIndex].root.position.copy(bs.pos);
        } else if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
          const as = this.aircraftStates[this.activeAircraftIndex];
          as.pos.y = Math.max(sinkFloor, as.pos.y - 5.0 * dt);
          this.aircraftRigs[this.activeAircraftIndex].root.position.copy(as.pos);
        }
        if (Math.random() > 0.72 && this.particles.length < 180) {
          const ap0 = this.getActivePosition();
          const b = new THREE.Mesh(
            this.sphereGeo,
            new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.72 })
          );
          b.position.set(ap0.x + (Math.random() - 0.5) * 4, WATER_LEVEL + 0.3, ap0.z + (Math.random() - 0.5) * 4);
          this.scene.add(b);
          this.particles.push({
            mesh: b,
            vel: new THREE.Vector3((Math.random() - 0.5) * 4, 4 + Math.random() * 4, (Math.random() - 0.5) * 4),
            life: 0.7,
            maxLife: 0.7,
            scaleStart: 0.8,
            scaleEnd: 2.8,
            gravity: 0,
          });
        }
      }
      if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0 && !this.sinking) {
        const as = this.aircraftStates[this.activeAircraftIndex];
        if (as.crashed) {
          as.smokeTimer -= dt;
          if (as.smokeTimer <= 0) {
            as.smokeTimer = 0.055;
            this.emitAircraftFireAndSmoke(as.pos, 1.0);
          }
        }
      }
      if (this.deathMarkerGroup) {
        const ring = this.deathMarkerGroup.getObjectByName('death_ring');
        if (ring) {
          const pulse = 1 + 0.35 * Math.sin(this.elapsed * 5.0);
          ring.scale.set(pulse, 1, pulse);
        }
      }
      this.updateUnpilotedAircraft(dt);
      this.updateProjectiles(dt);
      this.updateParticles(dt);
      this.updateBeams(dt);

      const ap = this.getActivePosition();
      const progress = this.deathAnimTimer > 0 ? 1 - this.deathAnimTimer / this.deathAnimDuration : 1;
      const eased = 1 - Math.pow(1 - progress, 3);
      const orbitA = this.elapsed * 0.42;
      const baseDist = this.mode === 'aircraft' ? 56 : this.mode === 'car' ? 36 : 22;
      const camDist = this.deathAnimTimer > 0
        ? baseDist * (0.48 + 1.15 * eased)
        : baseDist * 1.45;
      const targetX = THREE.MathUtils.lerp(ap.x, this.deathPos.x, 0.6);
      const targetZ = THREE.MathUtils.lerp(ap.z, this.deathPos.z, 0.6);
      const focusY = this.sinking ? Math.max(ap.y, WATER_LEVEL - 3) : this.deathPos.y;
      const rise = this.deathAnimTimer > 0 ? 6 + 34 * eased : 34;
      const camY = this.sinking
        ? Math.max(WATER_LEVEL + 9, focusY + rise * 0.8)
        : Math.max(this.world.groundHeightAt(targetX, targetZ) + 6, focusY + rise);
      this.camera.position.set(
        targetX + Math.sin(orbitA) * camDist,
        camY,
        targetZ + Math.cos(orbitA) * camDist
      );
      this.camera.lookAt(targetX, focusY + 1.2, targetZ);
      this.world.skyMesh.position.copy(this.camera.position);
      this.sound.updateEngine(false, 0, false);
      return;
    }

    // Continuous auto-fire
    const curWeapon = WEAPONS[this.activeWeaponSlot - 1];
    if ((this.mouseDown || this.keys.has('KeyF'))) {
      if (this.mode === 'foot' && (curWeapon.auto || this.mouseDown || this.keys.has('KeyF'))) {
        this.fireCurrentWeapon();
      } else if (this.mode === 'aircraft') {
        this.fireAircraftCannon();
      }
    }

    // Mode updates
    if (this.mode === 'foot') this.updateFoot(dt);
    else if (this.mode === 'car') this.updateCar(dt);
    else if (this.mode === 'bike') this.updateBike(dt);
    else if (this.mode === 'boat') this.updateBoat(dt);
    else this.updateAircraft(dt);

    // Keep unpiloted airborne planes falling under gravity & crashing!
    this.updateUnpilotedAircraft(dt);

    // Update FX
    this.updateProjectiles(dt);
    this.updateParticles(dt);
    this.updateBeams(dt);

    // Update current zone indicator
    const ap = this.getActivePosition();
    this.zone = this.world.getZoneAt(ap.x, ap.z);

    // Wanted system & police pursuit AI (cars, boats, helicopters & fighter jets!)
    this.updatePolice(dt, ap);

    // Sync multiplayer remote players, Prop Hunt disguise & Battle Royale storm wall
    this.updateMultiplayerVisuals(dt);

    // Move directional sun shadow frustum smoothly around player
    this.sunLight.position.set(ap.x + 110, Math.max(160, ap.y + 150), ap.z + 90);
    this.sunLight.target.position.set(ap.x, Math.max(0, ap.y * 0.3), ap.z);

    // Keep sky dome centered on camera
    this.world.skyMesh.position.copy(this.camera.position);

    // Check nearby interact prompt when on foot (cars, bikes, boats, aircraft)
    this.nearbyInteractPrompt = null;
    if (this.mode === 'foot') {
      let foundPrompt: string | null = null;
      let bestCarDist = 15;
      for (let i = 0; i < this.carStates.length; i++) {
        const d = this.playerPos.distanceTo(this.carStates[i].pos);
        if (d < bestCarDist) {
          bestCarDist = d;
          foundPrompt = `Press E to drive ${CARS[i].name} (${CARS[i].topSpeedMph} MPH)`;
        }
      }
      if (!foundPrompt) {
        let bestBikeDist = 9;
        for (let i = 0; i < this.bikeStates.length; i++) {
          const d = this.playerPos.distanceTo(this.bikeStates[i].pos);
          if (d < bestBikeDist) {
            bestBikeDist = d;
            foundPrompt = `Press E to ride ${MOTORBIKES[i].name} (${MOTORBIKES[i].topSpeedMph} MPH)`;
          }
        }
      }
      if (!foundPrompt) {
        for (let i = 0; i < this.boatStates.length; i++) {
          if (this.playerPos.distanceTo(this.boatStates[i].pos) < 18) {
            foundPrompt = `Press E to pilot ${BOATS[i].name} (${BOATS[i].topSpeedMph} MPH)`;
            break;
          }
        }
      }
      if (!foundPrompt) {
        for (let i = 0; i < this.aircraftStates.length; i++) {
          if (this.playerPos.distanceTo(this.aircraftStates[i].pos) < 16) {
            foundPrompt = `Press E to fly ${AIRCRAFT[i].name}`;
            break;
          }
        }
      }
      if (!foundPrompt && this.inWater) {
        foundPrompt = 'Sinking! Use a boat on water';
      }
      this.nearbyInteractPrompt = foundPrompt;
    }

    // Camera choreography & FOV speed widening
    this.updateCamera(dt);
  }

  private updateFoot(dt: number) {
    const fwdInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const sideInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    const isSprinting = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    const overWater = this.world.isWaterAt(this.playerPos.x, this.playerPos.z);
    const inSwim = overWater && this.playerPos.y <= WATER_LEVEL + 0.35;
    this.inWater = inSwim;
    const speedMph = inSwim ? (isSprinting ? 10 : 5) : (isSprinting ? 30 : 10);
    const speed = speedMph * MPH_TO_WORLD_SPEED * (this.boostTimer > 0 ? 1.45 : 1);

    if (sideInput !== 0 && fwdInput === 0) {
      // Smooth strafe or turn
    }

    // Move relative to camera yaw
    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);
    const moveX = -sinY * fwdInput + cosY * sideInput;
    const moveZ = -cosY * fwdInput - sinY * sideInput;
    const len = Math.hypot(moveX, moveZ);

    if (len > 0.01) {
      const nx = moveX / len;
      const nz = moveZ / len;
      this.playerPos.x += nx * speed * dt;
      this.playerPos.z += nz * speed * dt;
      const targetYaw = Math.atan2(nx, nz);
      let diff = targetYaw - this.playerYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.playerYaw += diff * Math.min(1, dt * 12);
      this.walkPhase += dt * (isSprinting ? 14 : 9);
    } else {
      this.walkPhase = THREE.MathUtils.damp(this.walkPhase, 0, 6, dt);
    }

    // Active Grappling Hook zip pull & live 3D cable update
    if (this.grappleActive) {
      this.grappleTimer -= dt;
      const toAnchor = _v1.subVectors(this.grappleTarget, this.playerPos);
      const dist = toAnchor.length();
      if (dist < 4.5 || this.grappleTimer <= 0) {
        // Vault slightly upward so reaching a rooftop edge lands cleanly on top
        this.stopGrapple(true);
      } else {
        toAnchor.divideScalar(dist);
        const pullSpeed = 98;
        this.playerPos.addScaledVector(toAnchor, pullSpeed * dt);
        this.playerPos.y += Math.max(0, toAnchor.y * 12 + 4) * dt;
        this.playerVel.y = Math.max(this.playerVel.y, toAnchor.y * pullSpeed * 0.25);
        this.playerGrounded = false;

        // If near the top ledge of the hooked building, smoothly lift over it
        for (const o of this.world.obstacles) {
          if (this.playerPos.y < o.topY - 4.5 || this.playerPos.y > o.topY + 1.0) continue;
          if (o.shape === 'cylinder' && o.cx !== undefined && o.cz !== undefined) {
            const topR = (o.topRadius ?? o.radius ?? 0) + 1.6;
            const dx = this.playerPos.x - o.cx;
            const dz = this.playerPos.z - o.cz;
            if (dx * dx + dz * dz <= topR * topR) {
              this.playerPos.y = o.topY + 0.8;
            }
          } else if (
            this.playerPos.x >= o.minX - 1.6 &&
            this.playerPos.x <= o.maxX + 1.6 &&
            this.playerPos.z >= o.minZ - 1.6 &&
            this.playerPos.z <= o.maxZ + 1.6
          ) {
            this.playerPos.y = o.topY + 0.8;
          }
        }

        // Orient visible yellow grappling cable from player hand/eye to anchor
        const cableStart = _v2.set(this.playerPos.x, this.playerPos.y + 1.55, this.playerPos.z);
        const cableVec = _v3.subVectors(this.grappleTarget, cableStart);
        const cableLen = Math.max(0.2, cableVec.length());
        this.grappleLine.scale.set(0.09, cableLen, 0.09);
        this.grappleLine.position.copy(cableStart).addScaledVector(cableVec, 0.5);
        _q1.setFromUnitVectors(_up, cableVec.normalize());
        this.grappleLine.quaternion.copy(_q1);
      }
    } else if (this.parachuteActive) {
      // Smooth parachute glide physics: slow descent, wide air steering, canopy sway
      this.parachuteSway += dt * 2.2;
      this.playerVel.x = THREE.MathUtils.damp(this.playerVel.x, 0, 1.5, dt);
      this.playerVel.z = THREE.MathUtils.damp(this.playerVel.z, 0, 1.5, dt);
      this.playerPos.x += this.playerVel.x * dt;
      this.playerPos.z += this.playerVel.z * dt;
      if (len > 0.01) {
        const nx = moveX / len;
        const nz = moveZ / len;
        this.playerPos.x += nx * 16 * dt;
        this.playerPos.z += nz * 16 * dt;
      }

      this.playerVel.y = THREE.MathUtils.damp(this.playerVel.y, -11.5, 4.5, dt);
      this.playerPos.y += this.playerVel.y * dt;
      const gY = this.roofSurfaceAt(this.playerPos.x, this.playerPos.z, this.playerPos.y);
      if (this.playerPos.y <= gY) {
        this.playerPos.y = gY;
        this.playerVel.set(0, 0, 0);
        this.playerGrounded = true;
        this.stowParachute();
        this.setKillFeed('Safe Parachute Landing!');
      } else {
        this.playerGrounded = false;
        this.parachuteGroup.visible = true;
        this.parachuteGroup.position.copy(this.playerPos);
        this.parachuteGroup.rotation.y = this.playerYaw;
        this.parachuteGroup.rotation.z = Math.sin(this.parachuteSway) * 0.14 - sideInput * 0.12;
        this.parachuteGroup.rotation.x = fwdInput * 0.12;
      }
    } else {
      // Gravity & ground/ramp/rooftop collision (also handles freefall after cutting chute!)
      const gravity = this.freefallingFromAir ? 32 : 38;
      this.playerVel.y = Math.max(this.freefallingFromAir ? -56 : -95, this.playerVel.y - gravity * dt);
      if (this.freefallingFromAir) {
        this.playerVel.x = THREE.MathUtils.damp(this.playerVel.x, 0, 0.7, dt);
        this.playerVel.z = THREE.MathUtils.damp(this.playerVel.z, 0, 0.7, dt);
        this.playerPos.x += this.playerVel.x * dt;
        this.playerPos.z += this.playerVel.z * dt;
      }
      this.playerPos.y += this.playerVel.y * dt;
      const gY = this.roofSurfaceAt(this.playerPos.x, this.playerPos.z, this.playerPos.y);
      const floatFloor = this.world.isWaterAt(this.playerPos.x, this.playerPos.z) ? WATER_LEVEL - 1.1 : gY;
      if (this.playerPos.y <= floatFloor) {
        if (this.world.isWaterAt(this.playerPos.x, this.playerPos.z)) {
          this.playerPos.y = WATER_LEVEL - 1.5;
          this.playerVel.set(0, -6, 0);
          this.stowParachute();
          this.triggerOceanSink('Drowned in the Ocean (No Boat)', this.playerPos);
          return;
        } else if (this.freefallingFromAir && Math.abs(this.playerVel.y) > 34) {
          const impactVy = Math.abs(this.playerVel.y);
          const fallDmg = Math.min(100, Math.round((impactVy - 28) * 3.8));
          this.screenShake = Math.max(this.screenShake, 0.85);
          this.sound.playExplosion(0.5);
          this.setKillFeed('Hard Landing! Open chute with Space next time');
          this.applyPlayerDamage(fallDmg, 'Hard Fall Without Parachute');
        }
        this.playerPos.y = floatFloor;
        this.playerVel.set(0, 0, 0);
        this.playerGrounded = true;
        this.stowParachute();
      } else if (this.playerPos.y > floatFloor + 0.4) {
        this.playerGrounded = false;
      }
    }

    this.resolveObstacles(this.playerPos, 1.0);
    this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x, -WORLD_BOUND, WORLD_BOUND);
    this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z, -WORLD_BOUND, WORLD_BOUND);

    // Animate character rig
    this.playerRig.root.position.copy(this.playerPos);
    this.playerRig.root.rotation.y = this.playerYaw;
    const swing = len > 0.01 ? Math.sin(this.walkPhase) * (isSprinting ? 0.72 : 0.45) : 0;
    this.playerRig.leftLeg.rotation.x = swing;
    this.playerRig.rightLeg.rotation.x = -swing;
    this.playerRig.leftArm.rotation.x = -swing * 0.85;
    if (this.punchAnim > 0) {
      this.playerRig.rightArm.rotation.x = -1.45 - Math.sin(this.punchAnim * 20) * 0.4;
    } else if (this.activeWeaponSlot > 1) {
      this.playerRig.rightArm.rotation.x = -1.38;
    } else {
      this.playerRig.rightArm.rotation.x = swing * 0.85;
    }
    this.playerRig.body.rotation.x = this.inWater ? 0.45 : len > 0.01 && isSprinting ? 0.16 : 0;
    this.playerRig.shieldMesh.visible = this.shieldTimer > 0;
    if (this.shieldTimer > 0) {
      this.playerRig.shieldMesh.rotation.y += dt * 1.4;
    }

    this.sound.updateEngine(false, 0, false);
  }

  private crashActiveCar(impactMph: number, cause: 'building' | 'traffic' | 'car') {
    if (this.activeCarIndex < 0) return;
    const st = this.carStates[this.activeCarIndex];
    const rig = this.carRigs[this.activeCarIndex];
    if (st.crashed) return;

    const mphRounded = Math.round(Math.abs(impactMph));
    st.crashed = true;
    st.speedMph = 0;
    st.velY = 14;
    st.grounded = false;

    // Bounce slightly back off impact so the car isn't jammed into the wall
    st.pos.x -= Math.sin(st.yaw) * 3.5;
    st.pos.z -= Math.cos(st.yaw) * 3.5;

    // Visually tilt wrecked car body
    rig.body.rotation.x = 0.14;
    rig.body.rotation.z = (Math.random() > 0.5 ? 1 : -1) * 0.22;
    for (const fl of rig.flames) fl.visible = false;

    // Dramatic crash explosion + screen shake + red flash + real HP damage (can kill!)
    this.sound.playExplosion(1.35);
    this.screenShake = 1.25;
    this.createExplosion(st.pos, 18, 120, 0xf97316, 1.25);

    const causeLabel =
      cause === 'building' ? 'Building Crash' : cause === 'traffic' ? 'Head-On Crash' : 'Car Crash';
    const crashDmg = Math.min(100, Math.round(35 + Math.max(0, mphRounded - 250) / 18));
    this.setKillFeed(`${causeLabel} at ${mphRounded} MPH! Press C to Repair`);
    this.applyPlayerDamage(crashDmg, `${causeLabel} at ${mphRounded} MPH`);
    this.pushHudSnapshot();
  }

  private updateCar(dt: number) {
    if (this.activeCarIndex < 0) return;
    const carDef = CARS[this.activeCarIndex];
    const st = this.carStates[this.activeCarIndex];
    const rig = this.carRigs[this.activeCarIndex];
    const shadow = this.carShadows[this.activeCarIndex];

    if (st.crashed) {
      st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 4, dt);
      const prevGY = this.world.groundHeightAt(st.pos.x, st.pos.z);
      if (!st.grounded) {
        st.velY -= VEHICLE_GRAVITY * dt;
        st.pos.y += st.velY * dt;
        if (st.pos.y <= prevGY) {
          st.pos.y = prevGY;
          st.velY = 0;
          st.grounded = true;
        }
      } else {
        st.pos.y = prevGY;
      }
      this.resolveObstacles(st.pos, 4.4);
      rig.root.position.copy(st.pos);
      rig.root.rotation.y = st.yaw;
      shadow.position.set(st.pos.x, prevGY + 0.24, st.pos.z);
      shadow.rotation.z = -st.yaw;
      if (Math.random() > 0.72) {
        const sm = new THREE.Mesh(
          this.sphereGeo,
          new THREE.MeshBasicMaterial({ color: Math.random() > 0.35 ? 0x334155 : 0xf97316, transparent: true, opacity: 0.65 })
        );
        sm.position.set(st.pos.x + (Math.random() - 0.5) * 2.5, st.pos.y + 3.0, st.pos.z + (Math.random() - 0.5) * 2.5);
        this.scene.add(sm);
        this.particles.push({
          mesh: sm,
          vel: new THREE.Vector3((Math.random() - 0.5) * 3, 9 + Math.random() * 5, (Math.random() - 0.5) * 3),
          life: 0.85,
          maxLife: 0.85,
          scaleStart: 1.2,
          scaleEnd: 4.4,
          gravity: 0,
        });
      }
      this.sound.updateEngine(false, 0, false);
      return;
    }

    const throttle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const steerInput =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);

    const maxMph = carDef.topSpeedMph * (this.boostTimer > 0 ? 1.25 : 1);
    const carPace = THREE.MathUtils.clamp((carDef.accel / Math.max(1, carDef.topSpeedMph)) / 0.52, 0.85, 1.2);
    const baseThrust = (maxMph / 6.5) * 1.05 * carPace * (this.boostTimer > 0 ? 1.45 : 1);
    // Smooth progressive acceleration curve (~6.2s 0->top speed) with realistic tapering straight to 100%
    const vNorm = Math.min(1.0, Math.abs(st.speedMph) / Math.max(1, maxMph));
    if (throttle > 0) {
      const accel = baseThrust * (1.28 - 0.72 * vNorm * vNorm);
      st.speedMph = Math.min(maxMph, st.speedMph + accel * dt);
    } else if (throttle < 0) {
      if (st.speedMph > 5) {
        const brakeDecel = baseThrust * 1.45 + st.speedMph * 0.85;
        st.speedMph = Math.max(0, st.speedMph - brakeDecel * dt);
      } else {
        st.speedMph = Math.max(-maxMph * 0.25, st.speedMph - baseThrust * 0.75 * dt);
      }
    } else {
      const coastDrag = baseThrust * 0.16 + st.speedMph * Math.abs(st.speedMph) * (baseThrust * 0.35 / Math.max(1, maxMph * maxMph));
      if (Math.abs(st.speedMph) <= Math.abs(coastDrag * dt)) st.speedMph = 0;
      else st.speedMph -= Math.sign(st.speedMph) * coastDrag * dt;
    }

    st.steer = THREE.MathUtils.damp(st.steer, steerInput * 0.42, 10, dt);
    const speedFactor = Math.min(1, Math.abs(st.speedMph) / 35);
    const highSpeedDamp = 1 / (1 + Math.abs(st.speedMph) / 1400);
    const turnDir = st.speedMph >= -1 ? 1 : -1;
    st.yaw += steerInput * carDef.handling * speedFactor * highSpeedDamp * turnDir * dt;

    if (!this.rightMouseDown && this.manualLookTimer <= 0) {
      let diff = st.yaw + Math.PI - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * Math.min(1, dt * 6);
    }

    const fx = Math.sin(st.yaw);
    const fz = Math.cos(st.yaw);
    const worldSpeed = st.speedMph * MPH_TO_WORLD_SPEED;
    const totalDist = Math.abs(worldSpeed * dt);
    const steps = Math.max(1, Math.min(20, Math.ceil(totalDist / 8)));
    const subDt = dt / steps;
    let hitBuilding = false;
    let hitTrafficCrash = false;

    for (let s = 0; s < steps; s++) {
      const prevGY = this.world.groundHeightAt(st.pos.x, st.pos.z);
      const prevSlope = this.world.rampSlopeAt(st.pos.x, st.pos.z, fx, fz);
      st.pos.x += fx * worldSpeed * subDt;
      st.pos.z += fz * worldSpeed * subDt;
      const gY = this.world.groundHeightAt(st.pos.x, st.pos.z);
      const slope = this.world.rampSlopeAt(st.pos.x, st.pos.z, fx, fz);
      const movingSlope = worldSpeed >= 0 ? slope : -slope;
      const launchSlope = worldSpeed >= 0 ? Math.max(0, prevSlope) : Math.max(0, -prevSlope);

      if (st.grounded) {
        if (gY > prevGY + 0.01 && movingSlope > 0.01) {
          st.lastSlope = slope;
          st.pos.y = gY;
          st.velY = calcRampLaunchVy(Math.abs(worldSpeed), movingSlope);
        } else if (gY < st.pos.y - 0.35 && Math.abs(worldSpeed) > 12) {
          st.grounded = false;
          const prevSigned = worldSpeed >= 0 ? st.lastSlope : -st.lastSlope;
          const effSlope = launchSlope > 0.02 ? launchSlope : Math.max(0, prevSigned);
          st.velY = effSlope > 0.02 ? Math.max(st.velY, calcRampLaunchVy(Math.abs(worldSpeed), effSlope)) : 0;
          st.velY -= VEHICLE_GRAVITY * subDt;
          st.pos.y = Math.max(gY, st.pos.y + st.velY * subDt);
          st.lastSlope = 0;
        } else {
          st.pos.y = gY;
          st.velY = 0;
          st.lastSlope = Math.abs(slope) > 0.01 ? slope : 0;
        }
      } else {
        st.velY -= VEHICLE_GRAVITY * subDt;
        st.pos.y += st.velY * subDt;
        if (st.pos.y <= gY) {
          const impactVy = Math.abs(st.velY);
          st.pos.y = gY;
          if (this.world.isWaterAt(st.pos.x, st.pos.z)) {
            st.velY = 0;
            st.grounded = true;
            st.speedMph = 0;
            this.triggerOceanSink(`${carDef.name} Sank in the Ocean`, st.pos);
            return;
          }
          if (movingSlope > 0.02 && Math.abs(worldSpeed) > 12) {
            st.grounded = true;
            st.lastSlope = slope;
            st.velY = calcRampLaunchVy(Math.abs(worldSpeed), movingSlope);
          } else {
            st.velY = 0;
            st.grounded = true;
            st.lastSlope = Math.abs(slope) > 0.01 ? slope : 0;
          }
          st.squat = Math.min(0.18, impactVy * 0.008);
        }
      }

      if (this.resolveObstacles(st.pos, 4.4)) {
        hitBuilding = true;
        break;
      }
    }

    const impactSpeed = Math.abs(st.speedMph);
    if (hitBuilding && impactSpeed > 250) {
      this.crashActiveCar(st.speedMph, 'building');
      rig.root.position.copy(st.pos);
      rig.root.rotation.y = st.yaw;
      shadow.position.set(st.pos.x, this.world.groundHeightAt(st.pos.x, st.pos.z) + 0.24, st.pos.z);
      shadow.rotation.z = -st.yaw;
      return;
    } else if (hitBuilding && impactSpeed > 25) {
      this.sound.playHit();
      this.screenShake = Math.max(this.screenShake, Math.min(0.65, impactSpeed / 700));
      this.spawnBurst(st.pos, 0xfbbf24, 6, 12);
      st.speedMph *= -0.18;
    }
    st.pos.x = THREE.MathUtils.clamp(st.pos.x, -WORLD_BOUND, WORLD_BOUND);
    st.pos.z = THREE.MathUtils.clamp(st.pos.z, -WORLD_BOUND, WORLD_BOUND);

    const floorY = this.world.groundHeightAt(st.pos.x, st.pos.z);
    if (this.world.isWaterAt(st.pos.x, st.pos.z) && st.pos.y <= WATER_LEVEL + 0.5) {
      st.speedMph = 0;
      this.triggerOceanSink(`${carDef.name} Sank in the Ocean`, st.pos);
      return;
    } else {
      this.inWater = false;
    }

    const targetPitch = st.grounded
      ? -Math.atan(st.lastSlope) * 0.9 - (throttle > 0 ? 0.03 : throttle < 0 && st.speedMph > 5 ? -0.035 : 0)
      : THREE.MathUtils.clamp(-Math.atan2(st.velY, Math.max(20, Math.abs(worldSpeed))) * 0.75, -0.55, 0.55);
    st.pitch = THREE.MathUtils.damp(st.pitch, targetPitch, 9, dt);
    st.squat = THREE.MathUtils.damp(st.squat, 0, 10, dt);

    rig.root.position.set(st.pos.x, st.pos.y - st.squat * 2.2, st.pos.z);
    rig.root.rotation.y = st.yaw;
    rig.body.rotation.x = st.pitch;
    rig.body.rotation.z = THREE.MathUtils.damp(rig.body.rotation.z, -steerInput * 0.06 * speedFactor, 8, dt);

    for (const wp of rig.frontPivots) wp.rotation.y = st.steer;
    for (const w of rig.wheels) w.rotation.x += worldSpeed * dt * 0.55;
    for (const fl of rig.flames) {
      const show = (throttle > 0 && Math.abs(st.speedMph) > 125) || this.boostTimer > 0;
      fl.visible = show;
      if (show) {
        const sc = 0.8 + Math.random() * 0.6 + (Math.abs(st.speedMph) / 1500) * 1.6;
        fl.scale.set(1, sc, 1);
      }
    }
    shadow.position.set(st.pos.x, floorY + 0.24, st.pos.z);
    shadow.rotation.z = -st.yaw;

    // Fast flat-array hit checks against 100x crowds (2x radii!)
    if (Math.abs(st.speedMph) > 15) {
      const pR2 = (NPC_PED_RADIUS + 4.4) * (NPC_PED_RADIUS + 4.4);
      for (let i = 0; i < NPC_PED_COUNT; i++) {
        if (!this.npcPedAlive[i]) continue;
        const dx = this.npcPedX[i] - st.pos.x;
        const dz = this.npcPedZ[i] - st.pos.z;
        if (dx * dx + dz * dz < pR2 && Math.abs(this.npcPedY[i] - st.pos.y) < 6) {
          this.damageNpcPersonIdx(i, 200, 'Roadkill');
        }
      }
    }
    if (Math.abs(st.speedMph) > 25) {
      const cR2 = (NPC_CAR_RADIUS + 4.8) * (NPC_CAR_RADIUS + 4.8);
      for (let i = 0; i < NPC_CAR_COUNT; i++) {
        if (!this.npcCarAlive[i]) continue;
        const dx = this.npcCarX[i] - st.pos.x;
        const dz = this.npcCarZ[i] - st.pos.z;
        if (dx * dx + dz * dz < cR2 && Math.abs(this.npcCarY[i] - st.pos.y) < 7) {
          this.damageNpcCarIdx(i, 200, 'Traffic Ram');
          if (impactSpeed > 250) {
            hitTrafficCrash = true;
            break;
          }
          st.speedMph *= 0.82;
        }
      }
    }
    if (hitTrafficCrash) {
      this.crashActiveCar(st.speedMph, 'traffic');
      return;
    }
    if (impactSpeed > 250) {
      for (let i = 0; i < this.carStates.length; i++) {
        if (i === this.activeCarIndex) continue;
        if (st.pos.distanceTo(this.carStates[i].pos) < 8.4) {
          this.crashActiveCar(st.speedMph, 'car');
          return;
        }
      }
    }
    if (Math.abs(st.speedMph) > 50) {
      for (const t of this.world.targets) {
        if (!t.alive || t.kind === 'balloon') continue;
        if (st.pos.distanceTo(t.position) < t.radius + 5.2) {
          this.damageTarget(t, 200);
        }
      }
    }

    this.sound.updateEngine(true, Math.abs(st.speedMph) / Math.max(200, carDef.topSpeedMph), false);
  }

  private updateBike(dt: number) {
    if (this.activeBikeIndex < 0) return;
    const def = MOTORBIKES[this.activeBikeIndex];
    const st = this.bikeStates[this.activeBikeIndex];
    const rig = this.bikeRigs[this.activeBikeIndex];
    const shadow = this.bikeShadows[this.activeBikeIndex];

    const throttle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const steerInput =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);

    const maxMph = def.topSpeedMph * (this.boostTimer > 0 ? 1.2 : 1);
    const bikePace = THREE.MathUtils.clamp((def.accel / Math.max(1, def.topSpeedMph)) / 0.48, 0.9, 1.18);
    const baseThrust = (maxMph / 5.5) * 1.05 * bikePace * (this.boostTimer > 0 ? 1.4 : 1);
    const vNorm = Math.min(1.0, Math.abs(st.speedMph) / Math.max(1, maxMph));
    if (throttle > 0) {
      const accel = baseThrust * (1.32 - 0.74 * vNorm * vNorm);
      st.speedMph = Math.min(maxMph, st.speedMph + accel * dt);
    } else if (throttle < 0) {
      if (st.speedMph > 5) st.speedMph = Math.max(0, st.speedMph - (baseThrust * 1.6 + st.speedMph * 0.9) * dt);
      else st.speedMph = Math.max(-160, st.speedMph - baseThrust * 0.6 * dt);
    } else {
      const coastDrag = baseThrust * 0.14 + st.speedMph * Math.abs(st.speedMph) * (baseThrust * 0.35 / Math.max(1, maxMph * maxMph));
      if (Math.abs(st.speedMph) <= Math.abs(coastDrag * dt)) st.speedMph = 0;
      else st.speedMph -= Math.sign(st.speedMph) * coastDrag * dt;
    }

    st.steer = THREE.MathUtils.damp(st.steer, steerInput * 0.35, 12, dt);
    const speedFactor = Math.min(1, Math.abs(st.speedMph) / 28);
    const highSpeedDamp = 1 / (1 + Math.abs(st.speedMph) / 1350);
    st.yaw += steerInput * def.handling * speedFactor * highSpeedDamp * (st.speedMph >= -1 ? 1 : -1) * dt;
    st.lean = THREE.MathUtils.damp(st.lean, steerInput * 0.52 * speedFactor, 9, dt);

    if (!this.rightMouseDown && this.manualLookTimer <= 0) {
      let diff = st.yaw + Math.PI - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * Math.min(1, dt * 6.5);
    }

    const fx = Math.sin(st.yaw);
    const fz = Math.cos(st.yaw);
    const worldSpeed = st.speedMph * MPH_TO_WORLD_SPEED;
    const steps = Math.max(1, Math.min(20, Math.ceil(Math.abs(worldSpeed * dt) / 8)));
    const subDt = dt / steps;
    let hitBuilding = false;

    for (let s = 0; s < steps; s++) {
      const prevGY = this.world.groundHeightAt(st.pos.x, st.pos.z);
      const prevSlope = this.world.rampSlopeAt(st.pos.x, st.pos.z, fx, fz);
      st.pos.x += fx * worldSpeed * subDt;
      st.pos.z += fz * worldSpeed * subDt;
      const gY = this.world.groundHeightAt(st.pos.x, st.pos.z);
      const slope = this.world.rampSlopeAt(st.pos.x, st.pos.z, fx, fz);
      const movingSlope = worldSpeed >= 0 ? slope : -slope;
      const launchSlope = worldSpeed >= 0 ? Math.max(0, prevSlope) : Math.max(0, -prevSlope);

      if (st.grounded) {
        if (gY > prevGY + 0.01 && movingSlope > 0.01) {
          st.lastSlope = slope;
          st.pos.y = gY;
          st.velY = calcRampLaunchVy(Math.abs(worldSpeed), movingSlope);
        } else if (gY < st.pos.y - 0.35 && Math.abs(worldSpeed) > 12) {
          st.grounded = false;
          const prevSigned = worldSpeed >= 0 ? st.lastSlope : -st.lastSlope;
          const effSlope = launchSlope > 0.02 ? launchSlope : Math.max(0, prevSigned);
          st.velY = effSlope > 0.02 ? Math.max(st.velY, calcRampLaunchVy(Math.abs(worldSpeed), effSlope)) : 0;
          st.velY -= VEHICLE_GRAVITY * subDt;
          st.pos.y = Math.max(gY, st.pos.y + st.velY * subDt);
          st.lastSlope = 0;
        } else {
          st.pos.y = gY;
          st.velY = 0;
          st.lastSlope = Math.abs(slope) > 0.01 ? slope : 0;
        }
      } else {
        st.velY -= VEHICLE_GRAVITY * subDt;
        st.pos.y += st.velY * subDt;
        if (st.pos.y <= gY) {
          const impactVy = Math.abs(st.velY);
          st.pos.y = gY;
          if (movingSlope > 0.02 && Math.abs(worldSpeed) > 12) {
            st.grounded = true;
            st.lastSlope = slope;
            st.velY = calcRampLaunchVy(Math.abs(worldSpeed), movingSlope);
          } else {
            st.velY = 0;
            st.grounded = true;
            st.lastSlope = Math.abs(slope) > 0.01 ? slope : 0;
          }
          st.squat = Math.min(0.16, impactVy * 0.008);
        }
      }

      if (this.resolveObstacles(st.pos, 2.0)) {
        hitBuilding = true;
        break;
      }
    }

    if (hitBuilding && Math.abs(st.speedMph) > 30) {
      const impactMph = Math.round(Math.abs(st.speedMph));
      this.screenShake = Math.max(this.screenShake, Math.min(1.1, 0.45 + impactMph / 1200));
      this.spawnBurst(st.pos, 0xfbbf24, 10, 14);
      if (impactMph > 130) {
        this.sound.playExplosion(1.0);
        this.createExplosion(st.pos, 12, 80, 0xf97316, 1.0);
        const bikeDmg = Math.min(100, Math.round(25 + impactMph / 14));
        this.setKillFeed(`Bike Crash at ${impactMph} MPH!`);
        this.applyPlayerDamage(bikeDmg, `Bike Crash at ${impactMph} MPH`);
      } else {
        this.sound.playHit();
      }
      st.speedMph *= -0.22;
    }

    st.pos.x = THREE.MathUtils.clamp(st.pos.x, -WORLD_BOUND, WORLD_BOUND);
    st.pos.z = THREE.MathUtils.clamp(st.pos.z, -WORLD_BOUND, WORLD_BOUND);

    const floorY = this.world.groundHeightAt(st.pos.x, st.pos.z);
    if (this.world.isWaterAt(st.pos.x, st.pos.z) && st.pos.y <= WATER_LEVEL + 0.5) {
      st.speedMph = 0;
      this.triggerOceanSink(`${def.name} Sank in the Ocean`, st.pos);
      return;
    } else {
      this.inWater = false;
    }

    const wheeliePitch = throttle > 0 && st.grounded && st.speedMph < 225 ? -0.14 * (1 - st.speedMph / 225) : 0;
    const targetPitch = st.grounded
      ? -Math.atan(st.lastSlope) * 0.9 + wheeliePitch
      : THREE.MathUtils.clamp(-Math.atan2(st.velY, Math.max(20, Math.abs(worldSpeed))) * 0.78, -0.6, 0.6);
    st.pitch = THREE.MathUtils.damp(st.pitch, targetPitch, 10, dt);
    st.squat = THREE.MathUtils.damp(st.squat, 0, 10, dt);

    rig.root.position.set(st.pos.x, st.pos.y - st.squat * 1.4, st.pos.z);
    rig.root.rotation.y = st.yaw;
    rig.body.rotation.x = st.pitch;
    rig.body.rotation.z = st.lean;
    rig.frontForkPivot.rotation.y = st.steer;
    for (const w of rig.wheels) w.rotation.x += worldSpeed * dt * 1.15;
    for (const fl of rig.flames) {
      const show = (throttle > 0 && Math.abs(st.speedMph) > 100) || this.boostTimer > 0;
      fl.visible = show;
      if (show) fl.scale.set(1, 0.7 + Math.random() * 0.7 + (Math.abs(st.speedMph) / 1250) * 1.5, 1);
    }
    shadow.position.set(st.pos.x, floorY + 0.24, st.pos.z);
    shadow.rotation.z = -st.yaw;

    if (Math.abs(st.speedMph) > 15) {
      const pR2 = (NPC_PED_RADIUS + 2.4) * (NPC_PED_RADIUS + 2.4);
      for (let i = 0; i < NPC_PED_COUNT; i++) {
        if (!this.npcPedAlive[i]) continue;
        const dx = this.npcPedX[i] - st.pos.x;
        const dz = this.npcPedZ[i] - st.pos.z;
        if (dx * dx + dz * dz < pR2 && Math.abs(this.npcPedY[i] - st.pos.y) < 5) {
          this.damageNpcPersonIdx(i, 200, 'Roadkill');
        }
      }
      for (const t of this.world.targets) {
        if (!t.alive || t.kind === 'balloon') continue;
        if (st.pos.distanceTo(t.position) < t.radius + 3.2) {
          this.damageTarget(t, 200);
        }
      }
    }

    // Motorbike collisions against moving NPC traffic cars
    const bikeCarR = NPC_CAR_RADIUS + 2.2;
    const bikeCarR2 = bikeCarR * bikeCarR;
    const bikeImpactMph = Math.round(Math.abs(st.speedMph));
    for (let i = 0; i < NPC_CAR_COUNT; i++) {
      if (!this.npcCarAlive[i]) continue;
      const dx = st.pos.x - this.npcCarX[i];
      const dz = st.pos.z - this.npcCarZ[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < bikeCarR2 && Math.abs(this.npcCarY[i] - st.pos.y) < 6) {
        const d = Math.sqrt(d2) || 0.01;
        const push = bikeCarR - d + 0.6;
        st.pos.x += (dx / d) * push;
        st.pos.z += (dz / d) * push;
        this.damageNpcCarIdx(i, bikeImpactMph > 130 ? 200 : 95, 'Bike Collision');
        if (bikeImpactMph > 130) {
          this.sound.playExplosion(1.0);
          this.createExplosion(st.pos, 12, 80, 0xf97316, 1.0);
          this.screenShake = Math.max(this.screenShake, Math.min(1.1, 0.45 + bikeImpactMph / 1200));
          const bikeDmg = Math.min(100, Math.round(25 + bikeImpactMph / 14));
          this.setKillFeed(`Bike Crash into Car at ${bikeImpactMph} MPH!`);
          this.applyPlayerDamage(bikeDmg, `Bike Crash into Car at ${bikeImpactMph} MPH`);
          st.speedMph *= -0.25;
        } else {
          this.sound.playHit();
          this.spawnBurst(st.pos, 0xfbbf24, 8, 12);
          this.screenShake = Math.max(this.screenShake, 0.35);
          st.speedMph *= -0.35;
        }
        break;
      }
    }

    // Motorbike collisions against parked/spawned player cars
    for (let i = 0; i < this.carStates.length; i++) {
      const cp = this.carStates[i].pos;
      const dx = st.pos.x - cp.x;
      const dz = st.pos.z - cp.z;
      const d2 = dx * dx + dz * dz;
      const minR = 6.2;
      if (d2 < minR * minR && Math.abs(cp.y - st.pos.y) < 5) {
        const d = Math.sqrt(d2) || 0.01;
        const push = minR - d + 0.5;
        st.pos.x += (dx / d) * push;
        st.pos.z += (dz / d) * push;
        if (bikeImpactMph > 130) {
          this.sound.playExplosion(1.0);
          this.createExplosion(st.pos, 12, 80, 0xf97316, 1.0);
          this.screenShake = Math.max(this.screenShake, Math.min(1.1, 0.45 + bikeImpactMph / 1200));
          const bikeDmg = Math.min(100, Math.round(25 + bikeImpactMph / 14));
          this.setKillFeed(`Bike Crash into ${CARS[i].name} at ${bikeImpactMph} MPH!`);
          this.applyPlayerDamage(bikeDmg, `Bike Crash into ${CARS[i].name} at ${bikeImpactMph} MPH`);
          st.speedMph *= -0.25;
        } else {
          this.sound.playHit();
          this.spawnBurst(st.pos, 0xfbbf24, 7, 10);
          this.screenShake = Math.max(this.screenShake, 0.28);
          st.speedMph *= -0.35;
        }
        break;
      }
    }

    this.sound.updateEngine(true, Math.abs(st.speedMph) / Math.max(200, def.topSpeedMph), false);
  }

  private updateBoat(dt: number) {
    if (this.activeBoatIndex < 0) return;
    const def = BOATS[this.activeBoatIndex];
    const st = this.boatStates[this.activeBoatIndex];
    const rig = this.boatRigs[this.activeBoatIndex];

    const throttle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const steerInput =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);

    const maxMph = def.topSpeedMph * (this.boostTimer > 0 ? 1.25 : 1);
    const boatPace = THREE.MathUtils.clamp((def.accel / Math.max(1, def.topSpeedMph)) / 0.45, 0.9, 1.18);
    const baseThrust = (maxMph / 6.8) * 1.05 * boatPace * (this.boostTimer > 0 ? 1.4 : 1);
    const vNorm = Math.min(1.0, Math.abs(st.speedMph) / Math.max(1, maxMph));
    if (throttle > 0) {
      const accel = baseThrust * (1.18 - 0.62 * vNorm * vNorm + 0.12 * Math.sin(vNorm * Math.PI));
      st.speedMph = Math.min(maxMph, st.speedMph + accel * dt);
    } else if (throttle < 0) {
      if (st.speedMph > 5) st.speedMph = Math.max(0, st.speedMph - (baseThrust * 1.3 + st.speedMph * 0.7) * dt);
      else st.speedMph = Math.max(-220, st.speedMph - baseThrust * 0.55 * dt);
    } else {
      const waterDrag = baseThrust * 0.22 + st.speedMph * Math.abs(st.speedMph) * (baseThrust * 0.4 / Math.max(1, maxMph * maxMph));
      if (Math.abs(st.speedMph) <= Math.abs(waterDrag * dt)) st.speedMph = 0;
      else st.speedMph -= Math.sign(st.speedMph) * waterDrag * dt;
    }

    const speedFactor = Math.min(1, Math.abs(st.speedMph) / 40);
    const highSpeedDamp = 1 / (1 + Math.abs(st.speedMph) / 1100);
    st.yaw += steerInput * def.handling * speedFactor * highSpeedDamp * (st.speedMph >= -1 ? 1 : -1) * dt;

    if (!this.rightMouseDown && this.manualLookTimer <= 0) {
      let diff = st.yaw + Math.PI - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * Math.min(1, dt * 5.5);
    }

    const fx = Math.sin(st.yaw);
    const fz = Math.cos(st.yaw);
    const worldSpeed = st.speedMph * MPH_TO_WORLD_SPEED;
    const steps = Math.max(1, Math.min(8, Math.ceil(Math.abs(worldSpeed * dt) / 16)));
    const subDt = dt / steps;
    for (let s = 0; s < steps; s++) {
      const nx = THREE.MathUtils.clamp(st.pos.x + fx * worldSpeed * subDt, -WORLD_BOUND, WORLD_BOUND);
      const nz = THREE.MathUtils.clamp(st.pos.z + fz * worldSpeed * subDt, -WORLD_BOUND, WORLD_BOUND);
      if (!this.world.isIslandLandAt(nx, nz)) {
        st.pos.x = nx;
        st.pos.z = nz;
        // Let boats pass cleanly underneath elevated bridges, colliding only with concrete piers
        this.resolveObstacles(st.pos, 3.8);
      } else {
        // Bounce softly off island shoreline cliffs
        st.speedMph *= -0.25;
        this.screenShake = Math.max(this.screenShake, 0.28);
        this.spawnBurst(st.pos, 0xe0f2fe, 8, 12);
        break;
      }
    }

    const hydroLift = Math.min(1.6, vNorm * 1.4);
    const bob = Math.sin(this.elapsed * 2.4 + this.activeBoatIndex) * 0.3;
    st.pos.y = WATER_LEVEL + hydroLift + bob;
    st.pitch = THREE.MathUtils.damp(st.pitch, -(throttle > 0 ? 0.08 * (1 - vNorm * 0.35) : 0.0) - vNorm * 0.05, 6, dt);
    st.roll = THREE.MathUtils.damp(st.roll, steerInput * 0.24 * speedFactor, 7, dt);

    rig.root.position.copy(st.pos);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(st.pitch, st.yaw, st.roll);

    for (const fl of rig.flames) {
      const show = (throttle > 0 && Math.abs(st.speedMph) > 60) || this.boostTimer > 0;
      fl.visible = show;
      if (show) fl.scale.set(1, 0.8 + Math.random() * 0.6 + vNorm * 1.6, 1);
    }

    // Foam wake trail at speed
    st.wakeTimer -= dt;
    if (Math.abs(st.speedMph) > 40 && st.wakeTimer <= 0 && this.particles.length < 220) {
      st.wakeTimer = 0.05;
      const wakePos = rig.wakePoint.clone().applyEuler(new THREE.Euler(0, st.yaw, 0)).add(st.pos);
      wakePos.y = WATER_LEVEL + 0.5;
      const foam = new THREE.Mesh(
        this.sphereGeo,
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.72 })
      );
      foam.position.copy(wakePos);
      this.scene.add(foam);
      this.particles.push({
        mesh: foam,
        vel: new THREE.Vector3((Math.random() - 0.5) * 6, 2 + Math.random() * 3, (Math.random() - 0.5) * 6),
        life: 0.65,
        maxLife: 0.65,
        scaleStart: 1.4,
        scaleEnd: 5.5,
        gravity: 3,
      });
    }

    this.inWater = true;
    this.sound.updateEngine(true, Math.abs(st.speedMph) / Math.max(200, def.topSpeedMph), true);
  }

  private updateUnpilotedAircraft(dt: number) {
    for (let i = 0; i < this.aircraftStates.length; i++) {
      if (i === this.activeAircraftIndex) continue;
      const st = this.aircraftStates[i];
      if (st.grounded) continue;
      const rig = this.aircraftRigs[i];
      const def = AIRCRAFT[i];

      st.velY = Math.max(-105, st.velY - 28 * dt);
      st.speedMph = THREE.MathUtils.damp(st.speedMph, Math.max(90, def.takeoffSpeedMph * 0.75), 0.3, dt);
      const speedUnits = st.speedMph * MPH_TO_WORLD_SPEED;
      st.pos.x += Math.sin(st.yaw) * speedUnits * dt;
      st.pos.z += Math.cos(st.yaw) * speedUnits * dt;
      st.pos.y += st.velY * dt;

      st.pitch = THREE.MathUtils.damp(st.pitch, 0.72, 1.35, dt);
      st.roll = THREE.MathUtils.damp(st.roll, (i % 2 === 0 ? 1 : -1) * 0.65, 1.1, dt);
      st.yaw += (i % 2 === 0 ? 0.16 : -0.16) * dt;

      st.smokeTimer -= dt;
      if (st.smokeTimer <= 0) {
        st.smokeTimer = 0.08;
        const sm = new THREE.Mesh(
          this.sphereGeo,
          new THREE.MeshBasicMaterial({ color: Math.random() > 0.25 ? 0x334155 : 0xf97316, transparent: true, opacity: 0.72 })
        );
        sm.position.copy(st.pos);
        this.scene.add(sm);
        this.particles.push({
          mesh: sm,
          vel: new THREE.Vector3((Math.random() - 0.5) * 4, 3 + Math.random() * 4, (Math.random() - 0.5) * 4),
          life: 1.0,
          maxLife: 1.0,
          scaleStart: 1.4,
          scaleEnd: 4.8,
          gravity: 0,
        });
      }

      if (rig.propeller) rig.propeller.rotation.z += dt * (4 + Math.abs(st.speedMph) * 0.12);
      if (rig.mainRotor) rig.mainRotor.rotation.y += dt * 14;
      if (rig.mainRotorRear) rig.mainRotorRear.rotation.y -= dt * 14;
      if (rig.tailRotor) rig.tailRotor.rotation.x += dt * 20;

      const gY = this.roofSurfaceAt(st.pos.x, st.pos.z, st.pos.y);
      const hitBuilding = this.pointHitsObstacle(st.pos, 5.2);
      const hitGround = st.pos.y <= gY + 1.0;

      if (hitBuilding || hitGround) {
        const impactPos = st.pos.clone();
        if (hitGround) st.pos.y = gY;
        st.grounded = true;
        st.pilotless = false;
        st.velY = 0;
        st.speedMph = 0;
        st.pitch = 0.08;
        st.roll = 0.22;
        for (const fl of rig.flames) fl.visible = false;
        this.createExplosion(impactPos, 38, 300, 0xf97316, 1.85);
        this.setKillFeed(`${def.name} Crashed!`);
      }

      st.pos.x = THREE.MathUtils.clamp(st.pos.x, -WORLD_BOUND, WORLD_BOUND);
      st.pos.z = THREE.MathUtils.clamp(st.pos.z, -WORLD_BOUND, WORLD_BOUND);
      rig.root.position.copy(st.pos);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.set(st.pitch, st.yaw, st.roll);
    }
  }

  private emitAircraftFireAndSmoke(pos: THREE.Vector3, intensity = 1.0) {
    if (this.particles.length >= 260) return;
    const fireColors = [0xf97316, 0xef4444, 0xfacc15];
    const smokeColors = [0x0f172a, 0x1e293b, 0x334155];
    const fireCount = Math.max(1, Math.round(2 * intensity));
    const smokeCount = Math.max(1, Math.round(2 * intensity));

    for (let i = 0; i < fireCount && this.particles.length < 260; i++) {
      const fMat = new THREE.MeshBasicMaterial({
        color: fireColors[Math.floor(Math.random() * fireColors.length)],
        transparent: true,
        opacity: 0.92,
      });
      const flame = new THREE.Mesh(this.sphereGeo, fMat);
      flame.position.set(
        pos.x + (Math.random() - 0.5) * 7.5,
        pos.y + 0.6 + Math.random() * 2.4,
        pos.z + (Math.random() - 0.5) * 7.5
      );
      this.scene.add(flame);
      const life = 0.42 + Math.random() * 0.36;
      this.particles.push({
        mesh: flame,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 5.5,
          6.5 + Math.random() * 7.5,
          (Math.random() - 0.5) * 5.5
        ),
        life,
        maxLife: life,
        scaleStart: (2.2 + Math.random() * 1.4) * Math.min(1.4, intensity),
        scaleEnd: 0.4,
        gravity: 0,
      });
    }

    for (let i = 0; i < smokeCount && this.particles.length < 260; i++) {
      const sMat = new THREE.MeshBasicMaterial({
        color: smokeColors[Math.floor(Math.random() * smokeColors.length)],
        transparent: true,
        opacity: 0.78,
      });
      const smoke = new THREE.Mesh(this.sphereGeo, sMat);
      smoke.position.set(
        pos.x + (Math.random() - 0.5) * 8.5,
        pos.y + 2.0 + Math.random() * 3.0,
        pos.z + (Math.random() - 0.5) * 8.5
      );
      this.scene.add(smoke);
      const life = 1.6 + Math.random() * 0.95;
      this.particles.push({
        mesh: smoke,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 4.5 + 1.2,
          8.5 + Math.random() * 7.0,
          (Math.random() - 0.5) * 4.5
        ),
        life,
        maxLife: life,
        scaleStart: 2.4 + Math.random() * 1.4,
        scaleEnd: 9.5 + Math.random() * 3.5,
        gravity: 0,
      });
    }
  }

  private crashActiveAircraft(impactMph: number, cause: 'building' | 'rooftop' | 'ground' | 'landing') {
    if (this.activeAircraftIndex < 0) return;
    const st = this.aircraftStates[this.activeAircraftIndex];
    const rig = this.aircraftRigs[this.activeAircraftIndex];
    const def = AIRCRAFT[this.activeAircraftIndex];
    if (st.crashed) return;

    const mphRounded = Math.round(Math.abs(impactMph));
    const isHeli = def.kind === 'helicopter';
    st.crashed = true;
    st.grounded = true;
    st.speedMph = 0;
    st.velY = 0;
    st.smokeTimer = 0;

    // Step slightly back from wall so the wreck doesn't bury inside geometry
    if (cause === 'building') {
      st.pos.x -= Math.sin(st.yaw) * 4.5;
      st.pos.z -= Math.cos(st.yaw) * 4.5;
    }
    st.pitch = 0.24;
    st.roll = (Math.random() > 0.5 ? 1 : -1) * 0.42;
    for (const fl of rig.flames) fl.visible = false;

    rig.root.position.copy(st.pos);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(st.pitch, st.yaw, st.roll);

    this.sound.playExplosion(1.65);
    this.screenShake = 1.6;
    this.createExplosion(st.pos, 32, 220, 0xf97316, 1.75);

    const causeLabel =
      cause === 'building'
        ? `${def.name} Crashed into Building`
        : cause === 'landing'
        ? `${def.name} High-Speed Landing Crash`
        : cause === 'rooftop'
        ? `${def.name} Hard Rooftop Crash`
        : `${def.name} Ground Impact`;

    // High-speed crashes are fatal; slower bumps deal heavy damage
    const fatalThreshold = isHeli ? 60 : 75;
    const dmg = mphRounded >= fatalThreshold ? this.maxHp : Math.max(45, Math.round(35 + mphRounded * 0.85));
    this.setKillFeed(`${causeLabel} (${mphRounded} MPH)!`);
    this.applyPlayerDamage(dmg, `${causeLabel} at ${mphRounded} MPH`);
    if (this.dead) {
      // Erupt a dramatic plume of fire and thick dark smoke right on fatal crash
      this.emitAircraftFireAndSmoke(st.pos, 3.5);
    }
    this.pushHudSnapshot();
  }

  private updateAircraft(dt: number) {
    if (this.activeAircraftIndex < 0) return;
    const def = AIRCRAFT[this.activeAircraftIndex];
    const st = this.aircraftStates[this.activeAircraftIndex];
    const rig = this.aircraftRigs[this.activeAircraftIndex];

    // Wrecked aircraft smokes steadily until replaced or respawned
    if (st.crashed) {
      st.smokeTimer -= dt;
      if (st.smokeTimer <= 0) {
        st.smokeTimer = 0.08;
        const sm = new THREE.Mesh(
          this.sphereGeo,
          new THREE.MeshBasicMaterial({ color: Math.random() > 0.35 ? 0x334155 : 0xf97316, transparent: true, opacity: 0.72 })
        );
        sm.position.copy(st.pos);
        this.scene.add(sm);
        this.particles.push({
          mesh: sm,
          vel: new THREE.Vector3((Math.random() - 0.5) * 4, 4 + Math.random() * 5, (Math.random() - 0.5) * 4),
          life: 1.1,
          maxLife: 1.1,
          scaleStart: 1.8,
          scaleEnd: 6.2,
          gravity: 0,
        });
      }
      this.sound.updateEngine(false, 0, false);
      return;
    }

    const throttle =
      (this.keys.has('KeyW') ? 1 : 0) -
      (this.keys.has('KeyS') ? 1 : 0);
    const turnInput =
      (this.keys.has('KeyA') ? 1 : 0) -
      (this.keys.has('KeyD') ? 1 : 0);
    const arrowPitchInput =
      (this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('ArrowDown') ? 1 : 0);
    const arrowRollInput =
      (this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('ArrowLeft') ? 1 : 0);
    const climbInput =
      (this.keys.has('Space') ? 1 : 0) -
      (this.keys.has('KeyZ') ? 1 : 0);

    const maxMph = def.topSpeedMph * (this.boostTimer > 0 ? 1.28 : 1);
    const isHeli = def.kind === 'helicopter';
    const prevY = st.pos.y;
    const gY = this.roofSurfaceAt(st.pos.x, st.pos.z, prevY + 1.5);

    if (isHeli) {
      // Smooth VTOL Helicopter Flight with realistic rotor collective inertia
      if (st.grounded) {
        st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 5, dt);
        st.velY = THREE.MathUtils.damp(st.velY, 0, 6, dt);
        st.pitch = THREE.MathUtils.damp(st.pitch, 0, 8, dt);
        st.roll = THREE.MathUtils.damp(st.roll, 0, 8, dt);
        st.pos.y = gY + 0.45;
        if (this.keys.has('Space')) {
          st.grounded = false;
          st.velY = 12;
          st.pos.y = gY + 0.85;
          this.sound.playJump();
          this.setKillFeed(`${def.name} Hovering!`);
        }
      } else {
        const heliThrust = (maxMph / 5.0) * 1.05 * (this.boostTimer > 0 ? 1.4 : 1);
        const hvNorm = Math.min(1.0, Math.abs(st.speedMph) / Math.max(1, maxMph));
        if (throttle > 0) st.speedMph = Math.min(maxMph, st.speedMph + heliThrust * (1.25 - 0.7 * hvNorm * hvNorm) * dt);
        else if (throttle < 0) st.speedMph = Math.max(-110, st.speedMph - heliThrust * 1.3 * dt);
        else st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 1.35, dt);

        st.yaw += turnInput * 2.25 * dt;
        const targetPitch = throttle > 0 ? 0.22 : throttle < 0 ? -0.19 : 0;
        const targetRoll = -turnInput * 0.42;
        st.pitch = THREE.MathUtils.damp(st.pitch, targetPitch, 5.5, dt);
        st.roll = THREE.MathUtils.damp(st.roll, targetRoll, 5.5, dt);

        // Smooth collective vertical inertia
        st.velY = THREE.MathUtils.damp(st.velY, climbInput * 82, 3.6, dt);
        const moveUnits = st.speedMph * MPH_TO_WORLD_SPEED;
        st.pos.x += Math.sin(st.yaw) * moveUnits * dt;
        st.pos.z += Math.cos(st.yaw) * moveUnits * dt;
        st.pos.y += st.velY * dt;

        const floorNow = this.roofSurfaceAt(st.pos.x, st.pos.z, Math.max(prevY, st.pos.y) + 1.5);
        if (prevY >= floorNow - 1.2 && st.pos.y <= floorNow + 0.5 && climbInput <= 0) {
          if (this.world.isWaterAt(st.pos.x, st.pos.z) && floorNow <= WATER_LEVEL + 0.5) {
            st.speedMph = 0;
            this.triggerOceanSink(`${def.name} Sank in the Ocean`, st.pos);
            return;
          }
          if (Math.abs(st.speedMph) >= 300) {
            st.pos.y = floorNow + 0.45;
            this.crashActiveAircraft(st.speedMph, 'landing');
            return;
          }
          st.pos.y = floorNow + 0.45;
          st.grounded = true;
          st.speedMph = 0;
          st.velY = 0;
          st.pitch = 0;
          st.roll = 0;
          this.setKillFeed(floorNow > 2 ? 'Helipad Landed!' : 'Touchdown!');
        }
        if (st.pos.y > 760) st.pos.y = 760;
      }
    } else if (st.grounded) {
      // Realistic fixed-wing thrust minus quadratic drag runway / rooftop rollout!
      const vNorm = Math.min(1.2, Math.max(0, st.speedMph) / Math.max(1, maxMph));
      const baseThrust = Math.max(24, def.takeoffSpeedMph * 0.42) * (this.boostTimer > 0 ? 1.45 : 1);
      if (throttle > 0) {
        const accel = baseThrust * (1.0 - 0.42 * vNorm * vNorm);
        st.speedMph = Math.min(maxMph, st.speedMph + accel * dt);
      } else if (throttle < 0) {
        st.speedMph = Math.max(-15, st.speedMph - (75 + Math.abs(st.speedMph) * 0.45) * dt);
      } else {
        st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 0.9, dt);
      }

      const steerFactor = Math.min(1, Math.abs(st.speedMph) / 22);
      st.yaw += turnInput * 0.9 * steerFactor * (st.speedMph >= 0 ? 1 : -1) * dt;
      st.roll = THREE.MathUtils.damp(st.roll, 0, 8, dt);

      const speedUnits = st.speedMph * MPH_TO_WORLD_SPEED;
      st.pos.x += Math.sin(st.yaw) * speedUnits * dt;
      st.pos.z += Math.cos(st.yaw) * speedUnits * dt;

      // Check rooftop edge: if plane rolls off a building roof, transition smoothly to airborne!
      const floorNow = this.roofSurfaceAt(st.pos.x, st.pos.z, prevY + 1.5);
      if (floorNow < st.pos.y - 1.2) {
        st.grounded = false;
        st.velY = -2;
      } else {
        // Aerodynamic lift proportional to speed^2 — Space or Up Arrow lifts off!
        const liftRatio = st.speedMph / Math.max(1, def.takeoffSpeedMph);
        if (liftRatio >= 1.0) {
          const wantLift = this.keys.has('Space') || this.keys.has('ArrowUp') || liftRatio >= 1.32;
          if (wantLift) {
            st.pitch = THREE.MathUtils.damp(st.pitch, -0.18, 5, dt);
            st.velY = (liftRatio * liftRatio - 0.9) * 28;
            st.pos.y = floorNow + Math.max(0.25, st.velY * dt);
            if (st.pos.y > floorNow + 0.6) {
              st.grounded = false;
              this.sound.playJump();
              this.setKillFeed(`${def.name} Airborne!`);
            }
          } else {
            st.pos.y = floorNow;
            st.pitch = THREE.MathUtils.damp(st.pitch, -0.05, 5, dt);
            if (this.killFeedTimer <= 0.1) {
              this.setKillFeed('ROTATE! Hold Space to Lift Off');
            }
          }
        } else {
          st.pos.y = floorNow;
          st.velY = 0;
          const slightNose = this.keys.has('Space') ? -0.04 * liftRatio : 0;
          st.pitch = THREE.MathUtils.damp(st.pitch, slightNose, 7, dt);
          if (this.keys.has('Space') && this.killFeedTimer <= 0.1) {
            this.setKillFeed(`Need ${def.takeoffSpeedMph} MPH to take off (${Math.round(st.speedMph)} MPH)`);
          }
        }
      }
    } else {
      // Airborne fixed-wing flight: realistic thrust/drag + pitch-to-speed energy exchange + stall sink!
      const vNorm = Math.min(1.0, Math.max(0, st.speedMph) / Math.max(1, maxMph));
      const airThrust = (maxMph / 7.5) * 1.05 * (this.boostTimer > 0 ? 1.4 : 1);
      const climbExchange = Math.sin(st.pitch) * Math.min(55, maxMph * 0.055);
      if (throttle > 0) {
        const netAccel = airThrust * (1.1 + 0.35 * Math.sin(vNorm * Math.PI * 0.75) - 0.62 * vNorm * vNorm) + climbExchange;
        const diveCap = st.pitch > 0.05 ? maxMph * 1.12 : maxMph;
        st.speedMph = THREE.MathUtils.clamp(st.speedMph + netAccel * dt, 30, diveCap);
      } else if (throttle < 0) {
        st.speedMph = Math.max(35, st.speedMph - (airThrust * 0.9 + st.speedMph * 0.25) * dt + climbExchange * dt);
      } else {
        st.speedMph = THREE.MathUtils.damp(st.speedMph, Math.max(def.takeoffSpeedMph * 1.05, st.speedMph * 0.92), 0.2, dt);
        st.speedMph = THREE.MathUtils.clamp(st.speedMph + climbExchange * dt, 30, maxMph * 1.12);
      }

      // Dogfight Controls:
      // - ArrowUp / ArrowDown pitch the nose up & down (steep climbs & dives!)
      // - ArrowLeft / ArrowRight roll sideways (full 360° barrel rolls + banking turns!)
      // - A / D yaw rudder, Space / Z quick climb / descend pitch
      if (arrowRollInput !== 0) {
        st.roll += arrowRollInput * 2.9 * dt;
        while (st.roll > Math.PI) st.roll -= Math.PI * 2;
        while (st.roll < -Math.PI) st.roll += Math.PI * 2;
      } else if (turnInput !== 0) {
        st.roll = THREE.MathUtils.damp(st.roll, -turnInput * 0.62, 4.8, dt);
      } else {
        st.roll = THREE.MathUtils.damp(st.roll, 0, 2.2, dt);
      }

      const isStalling = st.speedMph < def.takeoffSpeedMph;
      const pullingUp = arrowPitchInput > 0 || climbInput > 0;

      if (arrowPitchInput !== 0) {
        // ArrowUp (+1) pitches nose UP (negative pitch), ArrowDown (-1) dives (positive pitch)
        st.pitch = THREE.MathUtils.clamp(st.pitch - arrowPitchInput * 1.95 * dt, -1.36, 1.36);
      } else if (climbInput !== 0) {
        st.pitch = THREE.MathUtils.damp(st.pitch, -climbInput * 0.55, 4.8, dt);
      } else if (isStalling) {
        // Below takeoff velocity: nose drops downward until crashing or player pulls up
        const stallSeverity = Math.min(1, (def.takeoffSpeedMph - st.speedMph) / Math.max(20, def.takeoffSpeedMph * 0.5));
        const noseDropRate = 0.55 + stallSeverity * 1.15;
        st.pitch = Math.min(1.18, st.pitch + noseDropRate * dt);
        if (this.killFeedTimer <= 0.1) {
          this.setKillFeed('STALL! Pull Up (↑) or Add Thrust (W)');
        }
      } else {
        st.pitch = THREE.MathUtils.damp(st.pitch, 0, 1.4, dt);
      }

      // Banked roll naturally carves tight dogfighting turns!
      st.yaw += (turnInput * 1.35 - Math.sin(st.roll) * 1.25) * dt;

      const speedUnits = st.speedMph * MPH_TO_WORLD_SPEED;
      const fwd = _fwd.set(0, 0, 1).applyEuler(new THREE.Euler(st.pitch, st.yaw, 0, 'YXZ')).normalize();
      st.pos.addScaledVector(fwd, speedUnits * dt);

      // Gentle stall sink when below takeoff velocity (reduced slightly while actively pulling up)
      const stallFactor = isStalling ? (def.takeoffSpeedMph - st.speedMph) * (pullingUp ? 0.16 : 0.28) : 0;
      st.pos.y -= stallFactor * dt;

      // Support smooth rooftop landings AND detect steep nose-dive rooftop crashes!
      const floorNow = this.roofSurfaceAt(st.pos.x, st.pos.z, Math.max(prevY, st.pos.y) + 2.2);
      const descendingOntoRoof = prevY >= floorNow - 1.5 && st.pos.y <= floorNow + 0.55;
      if (descendingOntoRoof) {
        if (this.world.isWaterAt(st.pos.x, st.pos.z) && floorNow <= WATER_LEVEL + 0.5) {
          st.speedMph = 0;
          this.triggerOceanSink(`${def.name} Crashed & Sank in the Ocean`, st.pos);
          return;
        }
        const isOnBuilding = floorNow > 2.0 && !this.world.isWaterAt(st.pos.x, st.pos.z);
        if (Math.abs(st.speedMph) >= 300) {
          st.pos.y = floorNow + 0.3;
          this.crashActiveAircraft(st.speedMph, 'landing');
          return;
        }
        if (st.pitch > 0.34) {
          st.pos.y = floorNow + 0.3;
          this.crashActiveAircraft(st.speedMph, isOnBuilding ? 'rooftop' : 'ground');
          return;
        }
        st.pos.y = floorNow;
        st.grounded = true;
        st.pitch = 0;
        st.roll = 0;
        st.velY = 0;
        this.setKillFeed(isOnBuilding ? 'Rooftop Landing!' : 'Touchdown!');
      }
      if (st.pos.y > 950) st.pos.y = 950;
    }

    // Accurate side-wall collision check (ignores roofs we are safely on top of!)
    const hitPad = isHeli ? 3.8 : 4.2;
    const hitWall = this.resolveObstacles(st.pos, hitPad, 2.2);
    if (hitWall) {
      const impactMph = Math.abs(st.speedMph);
      if (impactMph >= (isHeli ? 55 : 300)) {
        this.crashActiveAircraft(impactMph, 'building');
        return;
      } else {
        this.spawnBurst(st.pos, 0xf97316, 8, 14);
        this.sound.playHit();
        this.screenShake = Math.max(this.screenShake, 0.45);
        st.speedMph *= isHeli ? -0.15 : 0.35;
      }
    }
    st.pos.x = THREE.MathUtils.clamp(st.pos.x, -WORLD_BOUND, WORLD_BOUND);
    st.pos.z = THREE.MathUtils.clamp(st.pos.z, -WORLD_BOUND, WORLD_BOUND);

    rig.root.position.copy(st.pos);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(st.pitch, st.yaw, st.roll);

    if (rig.propeller) rig.propeller.rotation.z += dt * (6 + Math.abs(st.speedMph) * 0.25);
    if (rig.mainRotor) rig.mainRotor.rotation.y += dt * (st.grounded ? 5 : 22);
    if (rig.mainRotorRear) rig.mainRotorRear.rotation.y -= dt * (st.grounded ? 5 : 22);
    if (rig.tailRotor) rig.tailRotor.rotation.x += dt * (st.grounded ? 7 : 28);

    for (const fl of rig.flames) {
      const showFlame = !st.grounded || throttle > 0 || st.speedMph > 25;
      fl.visible = showFlame;
      if (showFlame) {
        fl.scale.set(1, 0.7 + Math.random() * 0.7 + (Math.abs(st.speedMph) / def.topSpeedMph) * 1.5, 1);
      }
    }

    if (!this.rightMouseDown && this.manualLookTimer <= 0) {
      let diff = st.yaw + Math.PI - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * Math.min(1, dt * 6);
    }

    this.sound.updateEngine(true, Math.abs(st.speedMph) / def.topSpeedMph, true);
  }

  private updateCamera(dt: number) {
    const shakeX = (Math.random() - 0.5) * this.screenShake * 1.6;
    const shakeY = (Math.random() - 0.5) * this.screenShake * 1.6;

    // 1st-Person View across Foot, Car, and Aircraft modes
    if (this.firstPerson) {
      let targetFov = 74;

      if (this.mode === 'foot') {
        const isAiming = this.rightMouseDown;
        const isSniper = this.activeWeaponSlot === 6;
        const isSprinting = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
        const moving =
          this.keys.has('KeyW') || this.keys.has('KeyA') || this.keys.has('KeyS') || this.keys.has('KeyD') ||
          this.keys.has('ArrowUp') || this.keys.has('ArrowDown') || this.keys.has('ArrowLeft') || this.keys.has('ArrowRight');

        this.playerRig.root.visible = false;
        this.playerYaw = Math.atan2(-Math.sin(this.camYaw), -Math.cos(this.camYaw));

        const eye = _camTarget.set(
          this.playerPos.x + shakeX * 0.14,
          this.playerPos.y + 2.38 + shakeY * 0.14,
          this.playerPos.z
        );
        const cosP = Math.cos(this.camPitch);
        _fwd.set(
          -Math.sin(this.camYaw) * cosP,
          -Math.sin(this.camPitch),
          -Math.cos(this.camYaw) * cosP
        );
        this.camera.position.copy(eye);
        this.camera.lookAt(_camDesired.copy(eye).add(_fwd));
        this.camSmoothPos.copy(eye);
        this.camSmoothLook.copy(_camDesired);

        targetFov = isAiming ? (isSniper ? 18 : 42) : isSprinting ? 82 : 76;

        // First-person weapon viewmodel kept strictly beyond camera.near (0.8) so it never clips
        this.fpWeaponGroup.visible = !(isSniper && isAiming);
        if (this.fpWeaponGroup.visible) {
          this.fpWeaponBob += dt * (moving ? (isSprinting ? 14 : 9) : 1.5);
          const bobAmp = moving && !isAiming ? (isSprinting ? 0.042 : 0.025) : 0.004;
          const bobX = Math.cos(this.fpWeaponBob) * bobAmp;
          const bobY = Math.abs(Math.sin(this.fpWeaponBob)) * bobAmp * 1.1;

          const recoil = this.punchAnim > 0
            ? Math.sin(this.punchAnim * 20) * 0.22
            : Math.min(0.11, this.fireCooldown * 0.35);

          const isShort = this.activeWeaponSlot === 1 || this.activeWeaponSlot === 2 || this.activeWeaponSlot === 5;
          const baseZ = isShort ? -1.08 : -1.26;
          const targetX = isAiming ? 0.0 : 0.48 + bobX;
          const targetY = isAiming ? -0.22 : -0.36 + bobY + recoil * 0.25;
          const targetZ = (isAiming ? baseZ + 0.08 : baseZ) + recoil * 0.45;
          const lerpAmt = 1 - Math.exp(-18 * dt);
          this.fpWeaponGroup.position.x = THREE.MathUtils.lerp(this.fpWeaponGroup.position.x, targetX, lerpAmt);
          this.fpWeaponGroup.position.y = THREE.MathUtils.lerp(this.fpWeaponGroup.position.y, targetY, lerpAmt);
          this.fpWeaponGroup.position.z = THREE.MathUtils.lerp(this.fpWeaponGroup.position.z, targetZ, lerpAmt);
          this.fpWeaponGroup.rotation.x = THREE.MathUtils.lerp(this.fpWeaponGroup.rotation.x, recoil * 0.55, lerpAmt);
        }
      } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
        const st = this.carStates[this.activeCarIndex];
        this.fpWeaponGroup.visible = false;
        if (this.manualLookTimer <= 0) {
          this.camPitch = THREE.MathUtils.damp(this.camPitch, 0.04, 6, dt);
        }
        const fwdX = Math.sin(st.yaw);
        const fwdZ = Math.cos(st.yaw);
        const eye = _camTarget.set(
          st.pos.x + fwdX * 1.0 + shakeX * 0.12,
          st.pos.y + 3.9 + shakeY * 0.12,
          st.pos.z + fwdZ * 1.0
        );
        const cosP = Math.cos(this.camPitch);
        _fwd.set(-Math.sin(this.camYaw) * cosP, -Math.sin(this.camPitch), -Math.cos(this.camYaw) * cosP);
        this.camera.position.copy(eye);
        this.camera.lookAt(_camDesired.copy(eye).add(_fwd));
        this.camSmoothPos.copy(eye);
        this.camSmoothLook.copy(_camDesired);
        targetFov = 74 + Math.min(1, Math.abs(st.speedMph) / 3000) * 38;
      } else if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
        const st = this.bikeStates[this.activeBikeIndex];
        this.fpWeaponGroup.visible = false;
        if (this.manualLookTimer <= 0) {
          this.camPitch = THREE.MathUtils.damp(this.camPitch, 0.03, 6, dt);
        }
        const eye = _camTarget.set(
          st.pos.x + Math.sin(st.yaw) * 0.5 + shakeX * 0.12,
          st.pos.y + 2.8 + shakeY * 0.12,
          st.pos.z + Math.cos(st.yaw) * 0.5
        );
        const cosP = Math.cos(this.camPitch);
        _fwd.set(-Math.sin(this.camYaw) * cosP, -Math.sin(this.camPitch), -Math.cos(this.camYaw) * cosP);
        this.camera.position.copy(eye);
        this.camera.lookAt(_camDesired.copy(eye).add(_fwd));
        this.camSmoothPos.copy(eye);
        this.camSmoothLook.copy(_camDesired);
        targetFov = 76 + Math.min(1, Math.abs(st.speedMph) / 2500) * 38;
      } else if (this.mode === 'boat' && this.activeBoatIndex >= 0) {
        const st = this.boatStates[this.activeBoatIndex];
        this.fpWeaponGroup.visible = false;
        if (this.manualLookTimer <= 0) {
          this.camPitch = THREE.MathUtils.damp(this.camPitch, 0.04, 6, dt);
        }
        const eye = _camTarget.set(
          st.pos.x + Math.sin(st.yaw) * 1.4 + shakeX * 0.14,
          st.pos.y + 4.1 + shakeY * 0.14,
          st.pos.z + Math.cos(st.yaw) * 1.4
        );
        const cosP = Math.cos(this.camPitch);
        _fwd.set(-Math.sin(this.camYaw) * cosP, -Math.sin(this.camPitch), -Math.cos(this.camYaw) * cosP);
        this.camera.position.copy(eye);
        this.camera.lookAt(_camDesired.copy(eye).add(_fwd));
        this.camSmoothPos.copy(eye);
        this.camSmoothLook.copy(_camDesired);
        targetFov = 75 + Math.min(1, Math.abs(st.speedMph) / 2000) * 34;
      } else if (this.activeAircraftIndex >= 0) {
        const st = this.aircraftStates[this.activeAircraftIndex];
        this.fpWeaponGroup.visible = false;
        const euler = new THREE.Euler(st.pitch, st.yaw, st.roll, 'YXZ');
        const offset = _v2.set(0, 3.72, 2.55).applyEuler(euler);
        const eye = _camTarget.copy(st.pos).add(offset);
        eye.x += shakeX * 0.15;
        eye.y += shakeY * 0.15;
        this.camera.position.copy(eye);

        if (this.manualLookTimer > 0) {
          const cosP = Math.cos(this.camPitch);
          _fwd.set(-Math.sin(this.camYaw) * cosP, -Math.sin(this.camPitch), -Math.cos(this.camYaw) * cosP);
          this.camera.lookAt(_camDesired.copy(eye).add(_fwd));
        } else {
          this.camPitch = THREE.MathUtils.damp(this.camPitch, 0.0, 6, dt);
          _fwd.set(0, 0, 1).applyEuler(euler).normalize();
          const upVec = _v3.set(0, 1, 0).applyEuler(euler).normalize();
          this.camera.up.copy(upVec);
          this.camera.lookAt(_camDesired.copy(eye).add(_fwd));
          this.camera.up.set(0, 1, 0);
        }
        this.camSmoothPos.copy(eye);
        this.camSmoothLook.copy(_camDesired);
        targetFov = 74 + (st.speedMph / 1600) * 18;
      }

      if (Math.abs(this.camera.fov - targetFov) > 0.1) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, this.rightMouseDown ? 12 : 6, dt);
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    // 3rd-Person Chase Camera
    this.fpWeaponGroup.visible = false;
    if (this.mode === 'foot') {
      this.playerRig.root.visible = true;
    }

    let dist = 12;
    let height = 5.4;
    let targetFov = 62;

    if (this.mode === 'foot') {
      const isAiming = this.rightMouseDown;
      const isSniper = this.activeWeaponSlot === 6;
      if (isAiming) {
        const rightX = Math.cos(this.camYaw) * (isSniper ? 0.1 : 1.05);
        const rightZ = -Math.sin(this.camYaw) * (isSniper ? 0.1 : 1.05);
        _camTarget.copy(this.playerPos).add(_v2.set(rightX, isSniper ? 2.15 : 2.05, rightZ));
        dist = isSniper ? 1.6 : 4.2;
        height = 0.4;
        targetFov = isSniper ? 18 : 38;
      } else {
        _camTarget.copy(this.playerPos).add(_v2.set(0, 2.2, 0));
        dist = 10.5;
        height = 4.6;
        targetFov = this.keys.has('ControlLeft') || this.keys.has('ControlRight') ? 68 : 62;
      }
    } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
      const st = this.carStates[this.activeCarIndex];
      _camTarget.copy(st.pos).add(_v2.set(0, 3.6, 0));
      const ratio = Math.min(1, Math.abs(st.speedMph) / 3000);
      dist = 22 + ratio * 7.5;
      height = 8.4 + ratio * 2.0;
      targetFov = 62 + ratio * 42;
    } else if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
      const st = this.bikeStates[this.activeBikeIndex];
      _camTarget.copy(st.pos).add(_v2.set(0, 2.4, 0));
      const ratio = Math.min(1, Math.abs(st.speedMph) / 2500);
      dist = 12 + ratio * 5.0;
      height = 4.8 + ratio * 1.4;
      targetFov = 65 + ratio * 40;
    } else if (this.mode === 'boat' && this.activeBoatIndex >= 0) {
      const st = this.boatStates[this.activeBoatIndex];
      _camTarget.copy(st.pos).add(_v2.set(0, 3.4, 0));
      const ratio = Math.min(1, Math.abs(st.speedMph) / 2000);
      dist = 26 + ratio * 8.0;
      height = 9.5 + ratio * 2.5;
      targetFov = 64 + ratio * 38;
    } else if (this.activeAircraftIndex >= 0) {
      const st = this.aircraftStates[this.activeAircraftIndex];
      _camTarget.copy(st.pos).add(_v2.set(0, 2.5, 0));
      dist = 28;
      height = 9.5;
      targetFov = 66 + (st.speedMph / 1600) * 18;
    }

    const minCamY = this.mode === 'boat' || this.inWater ? WATER_LEVEL + 1.5 : 1.2;
    _camDesired.set(
      _camTarget.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * dist + shakeX,
      Math.max(minCamY, _camTarget.y + Math.sin(this.camPitch) * dist + height * 0.45 + shakeY),
      _camTarget.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * dist
    );

    const lambda = this.mode === 'foot' && this.rightMouseDown ? 22 : this.mode === 'car' || this.mode === 'bike' ? 14 : 9;
    this.camSmoothPos.lerp(_camDesired, 1 - Math.exp(-lambda * dt));
    this.camSmoothLook.lerp(_camTarget, 1 - Math.exp(-18 * dt));
    this.camera.position.copy(this.camSmoothPos);
    this.camera.lookAt(this.camSmoothLook);

    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, this.rightMouseDown ? 12 : 5, dt);
      this.camera.updateProjectionMatrix();
    }
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;

      // Homing missile steering (O(1) lookup for static targets, 18,000 cars & 26,000 peds!)
      if (p.kind === 'missile' && p.targetId !== undefined) {
        let foundTgt = false;
        if (p.targetId >= PED_ID_BASE) {
          const pi = p.targetId - PED_ID_BASE;
          if (pi >= 0 && pi < NPC_PED_COUNT && this.npcPedAlive[pi]) {
            _v1.set(this.npcPedX[pi], this.npcPedY[pi] + 2.0, this.npcPedZ[pi]);
            foundTgt = true;
          }
        } else if (p.targetId >= CAR_ID_BASE) {
          const ci = p.targetId - CAR_ID_BASE;
          if (ci >= 0 && ci < NPC_CAR_COUNT && this.npcCarAlive[ci]) {
            _v1.set(this.npcCarX[ci], this.npcCarY[ci] + 1.8, this.npcCarZ[ci]);
            foundTgt = true;
          }
        } else {
          const stTgt = this.world.targets.find((t) => t.id === p.targetId && t.alive);
          if (stTgt) {
            _v1.copy(stTgt.position);
            foundTgt = true;
          }
        }
        if (foundTgt) {
          const desired = _v1.sub(p.mesh.position).normalize().multiplyScalar(230);
          p.vel.lerp(desired, Math.min(1, dt * 6));
          _q1.setFromUnitVectors(_up, _v2.copy(p.vel).normalize());
          p.mesh.quaternion.copy(_q1);
        }
      }

      const prevPos = _v3.copy(p.mesh.position);
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);

      // Grenade tumbling spin
      if (p.kind === 'grenade') {
        p.mesh.rotation.x += dt * 7;
        p.mesh.rotation.z += dt * 5;
      }

      // Flame expands as it drifts
      if (p.kind === 'flame') {
        const progress = 1 - p.life / p.maxLife;
        p.mesh.scale.setScalar(0.5 + progress * 2.2);
      }

      // Smoke trail for rockets, pods & missiles
      if ((p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'rocket') && Math.random() > 0.4) {
        const sm = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.5 }));
        sm.position.copy(p.mesh.position);
        this.scene.add(sm);
        this.particles.push({ mesh: sm, vel: new THREE.Vector3(), life: 0.35, maxLife: 0.35, scaleStart: 0.6, scaleEnd: 1.9, gravity: 0 });
      }

      const gY = this.world.groundHeightAt(p.mesh.position.x, p.mesh.position.z);
      let explode = false;

      // Mid-air Cluster Bomb split into 7 spreading bomblets!
      if (p.kind === 'cluster' && !p.splitDone && (p.maxLife - p.life >= 0.65 || (p.vel.y < 0 && p.mesh.position.y - gY < 45))) {
        p.splitDone = true;
        this.sound.playClusterSplit();
        this.spawnBurst(p.mesh.position, 0xa3e635, 10, 14);
        for (let j = 0; j < 7; j++) {
          const ang = (j / 7) * Math.PI * 2;
          const bMesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
          bMesh.scale.setScalar(0.65);
          bMesh.position.copy(p.mesh.position);
          this.scene.add(bMesh);
          this.projectiles.push({
            mesh: bMesh,
            vel: new THREE.Vector3(
              p.vel.x + Math.cos(ang) * 26,
              p.vel.y + 4,
              p.vel.z + Math.sin(ang) * 26
            ),
            life: 6,
            maxLife: 6,
            damage: 165,
            radius: 1.1,
            gravity: 48,
            kind: 'bomb',
            splashRadius: 19,
            color: 0xf97316,
          });
        }
        p.life = 0;
      }

      // Building / Obstacle wall & roof collision
      if (p.life > 0 && this.pointHitsObstacle(p.mesh.position, p.radius * 0.6)) {
        if (p.kind === 'grenade') {
          p.mesh.position.copy(prevPos);
          p.vel.x *= -0.48;
          p.vel.z *= -0.48;
          p.vel.y *= 0.6;
        } else if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
          explode = true;
        } else {
          this.spawnBurst(p.mesh.position, p.color, 4, 7);
          p.life = 0;
        }
      }

      if (p.life > 0 && p.mesh.position.y <= gY + p.radius * 0.5) {
        if (p.kind === 'grenade') {
          p.mesh.position.y = gY + p.radius * 0.5;
          p.vel.y = Math.abs(p.vel.y) * 0.46;
          p.vel.x *= 0.68;
          p.vel.z *= 0.68;
          p.bounces = (p.bounces ?? 0) + 1;
        } else if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
          explode = true;
        } else {
          p.life = 0;
        }
      }

      // Enemy police projectile collision against the player
      if (p.enemy && p.life > 0 && !this.dead) {
        const ap = this.getActivePosition();
        const hitR = this.mode === 'foot' ? 2.8 : 5.2;
        if (p.mesh.position.distanceTo(ap) <= hitR + p.radius) {
          this.wantedDecayTimer = 30;
          this.spawnBurst(p.mesh.position, p.color, 6, 10);
          this.applyPlayerDamage(p.damage, 'Shot by Police');
          p.life = 0;
        }
      }

      // Player projectile collision against remote multiplayer players
      if (!p.enemy && !explode && p.life > 0 && this.remotePlayers.length > 0) {
        for (const rp of this.remotePlayers) {
          if (!rp.alive) continue;
          const r = rp.mode === 'foot' ? 3.2 : 5.4;
          const dist = Math.hypot(p.mesh.position.x - rp.x, p.mesh.position.y - (rp.y + 2.0), p.mesh.position.z - rp.z);
          if (dist <= r + p.radius + 0.6) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.hitMarkerTimer = 0.25;
              this.onRemoteHit?.(rp.id, p.damage, WEAPONS[this.activeWeaponSlot - 1]?.name ?? 'Weapon');
              this.spawnBurst(p.mesh.position, p.color, 6, 9);
              p.life = 0;
            }
            break;
          }
        }
      }

      // Player projectile collision against Police units
      if (!p.enemy && !explode && p.life > 0 && this.policeUnits.length > 0) {
        for (let ui = this.policeUnits.length - 1; ui >= 0; ui--) {
          const pu = this.policeUnits[ui];
          const ur = pu.kind === 'jet' ? 12 : pu.kind === 'heli' ? 10 : 8.5;
          if (p.mesh.position.distanceTo(pu.pos) <= ur + p.radius + 1.0) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.damagePoliceUnit(ui, p.damage);
              this.spawnBurst(p.mesh.position, p.color, 5, 8);
              p.life = 0;
            }
            break;
          }
        }
      }

      // Target collision check (static targets, traffic cars, and pedestrians)
      if (!p.enemy && !explode && p.life > 0) {
        for (const t of this.world.targets) {
          if (!t.alive) continue;
          if (p.mesh.position.distanceTo(t.position) <= t.radius + p.radius + 1.0) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.damageTarget(t, p.damage);
              this.spawnBurst(p.mesh.position, p.color, 5, 8);
              p.life = 0;
            }
            break;
          }
        }
      }
      if (!p.enemy && !explode && p.life > 0) {
        const px = p.mesh.position.x;
        const py = p.mesh.position.y;
        const pz = p.mesh.position.z;
        const carRadSq = (NPC_CAR_RADIUS + p.radius + 1.0) * (NPC_CAR_RADIUS + p.radius + 1.0);
        for (let ci = 0; ci < NPC_CAR_COUNT; ci++) {
          if (!this.npcCarAlive[ci]) continue;
          const dx = px - this.npcCarX[ci];
          const dz = pz - this.npcCarZ[ci];
          if (dx * dx + dz * dz > carRadSq) continue;
          const dy = py - (this.npcCarY[ci] + 1.8);
          if (dx * dx + dy * dy + dz * dz <= carRadSq) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.damageNpcCarIdx(ci, p.damage);
              this.spawnBurst(p.mesh.position, p.color, 5, 8);
              p.life = 0;
            }
            break;
          }
        }
      }
      if (!p.enemy && !explode && p.life > 0) {
        const px = p.mesh.position.x;
        const py = p.mesh.position.y;
        const pz = p.mesh.position.z;
        const pedRadSq = (NPC_PED_RADIUS + p.radius + 1.0) * (NPC_PED_RADIUS + p.radius + 1.0);
        for (let pi = 0; pi < NPC_PED_COUNT; pi++) {
          if (!this.npcPedAlive[pi]) continue;
          const dx = px - this.npcPedX[pi];
          const dz = pz - this.npcPedZ[pi];
          if (dx * dx + dz * dz > pedRadSq) continue;
          const dy = py - (this.npcPedY[pi] + 2.0);
          if (dx * dx + dy * dy + dz * dz <= pedRadSq) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.damageNpcPersonIdx(pi, p.damage);
              this.spawnBurst(p.mesh.position, 0xef4444, 5, 8);
              p.life = 0;
            }
            break;
          }
        }
      }

      if (p.life <= 0 && p.kind === 'grenade') {
        explode = true;
      }

      if (explode) {
        const hitPos = p.mesh.position.clone();
        this.createExplosion(hitPos, p.splashRadius, p.damage, p.color, p.kind === 'bomb' || p.kind === 'napalm' ? 1.5 : 1.0);
        if (p.kind === 'napalm') {
          for (let f = 0; f < 6; f++) {
            const fm = new THREE.Mesh(
              this.sphereGeo,
              new THREE.MeshBasicMaterial({ color: f % 2 === 0 ? 0xf97316 : 0xfacc15, transparent: true, opacity: 0.85 })
            );
            fm.position.set(
              hitPos.x + (Math.random() - 0.5) * 18,
              hitPos.y + 0.8,
              hitPos.z + (Math.random() - 0.5) * 18
            );
            this.scene.add(fm);
            this.particles.push({
              mesh: fm,
              vel: new THREE.Vector3((Math.random() - 0.5) * 3, 6 + Math.random() * 6, (Math.random() - 0.5) * 3),
              life: 1.8 + Math.random() * 0.8,
              maxLife: 2.6,
              scaleStart: 2.8,
              scaleEnd: 5.2,
              gravity: 0,
            });
          }
        }
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      } else if (p.life <= 0) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.scene.remove(pt.mesh);
        (pt.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      pt.vel.y -= pt.gravity * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      const t = 1 - pt.life / pt.maxLife;
      const s = THREE.MathUtils.lerp(pt.scaleStart, pt.scaleEnd, t);
      pt.mesh.scale.setScalar(s);
      const m = pt.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = 1 - t;
    }
  }

  private updateBeams(dt: number) {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.scene.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        this.beams.splice(i, 1);
        continue;
      }
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = b.life / b.maxLife;
    }
  }

  private pushHudSnapshot() {
    const aliveCount = this.world.targets.filter((t) => t.alive).length;
    const destroyedCount = this.world.targets.length - aliveCount;
    let speedMph = 0;
    let maxSpeedMph = 3000;
    let altitudeFt = 0;
    const ap = this.getActivePosition();

    if (this.mode === 'foot') {
      const sprinting = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
      const moving =
        this.keys.has('KeyW') || this.keys.has('KeyA') || this.keys.has('KeyS') || this.keys.has('KeyD') ||
        this.keys.has('ArrowUp') || this.keys.has('ArrowDown') || this.keys.has('ArrowLeft') || this.keys.has('ArrowRight');
      const baseMph = this.inWater ? (sprinting ? 10 : 5) : (sprinting ? 30 : 10);
      speedMph = moving ? Math.round(baseMph * (this.boostTimer > 0 ? 1.45 : 1)) : 0;
      maxSpeedMph = 30;
      altitudeFt = Math.max(0, Math.round(ap.y * 3.28));
    } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
      speedMph = Math.round(Math.abs(this.carStates[this.activeCarIndex].speedMph));
      maxSpeedMph = CARS[this.activeCarIndex].topSpeedMph;
      altitudeFt = Math.max(0, Math.round(ap.y * 3.28));
    } else if (this.mode === 'bike' && this.activeBikeIndex >= 0) {
      speedMph = Math.round(Math.abs(this.bikeStates[this.activeBikeIndex].speedMph));
      maxSpeedMph = MOTORBIKES[this.activeBikeIndex].topSpeedMph;
      altitudeFt = Math.max(0, Math.round(ap.y * 3.28));
    } else if (this.mode === 'boat' && this.activeBoatIndex >= 0) {
      speedMph = Math.round(Math.abs(this.boatStates[this.activeBoatIndex].speedMph));
      maxSpeedMph = BOATS[this.activeBoatIndex].topSpeedMph;
      altitudeFt = 0;
    } else if (this.activeAircraftIndex >= 0) {
      const st = this.aircraftStates[this.activeAircraftIndex];
      speedMph = Math.round(st.speedMph);
      maxSpeedMph = AIRCRAFT[this.activeAircraftIndex].topSpeedMph;
      altitudeFt = Math.max(0, Math.round(st.pos.y * 3.28));
    }

    const yawDeg = (((this.getActiveYaw() * 180) / Math.PI) % 360 + 360) % 360;

    this.onHudUpdate({
      started: this.started,
      mode: this.mode,
      zone: this.zone,
      speedMph,
      maxSpeedMph,
      altitudeFt,
      headingDeg: Math.round(yawDeg),
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      shieldActive: this.shieldTimer > 0,
      boostActive: this.boostTimer > 0,
      score: this.score,
      targetsDestroyed: destroyedCount,
      targetsTotal: this.world.targets.length,
      activeWeaponSlot: this.activeWeaponSlot,
      activeUtilityIndex: this.activeUtilityIndex,
      utilityCooldowns: this.utilityCooldowns.slice(),
      selectedCharacterIndex: this.selectedCharacterIndex,
      selectedCarIndex: this.selectedCarIndex,
      selectedBikeIndex: this.selectedBikeIndex,
      selectedBoatIndex: this.selectedBoatIndex,
      selectedAircraftIndex: this.selectedAircraftIndex,
      nearbyInteractPrompt: this.nearbyInteractPrompt,
      hitMarkerTimer: this.hitMarkerTimer,
      bombCooldown: this.bombCooldown,
      missileCooldown: this.missileCooldown,
      clusterCooldown: this.clusterCooldown,
      napalmCooldown: this.napalmCooldown,
      rocketCooldown: this.rocketCooldown,
      laserCooldown: this.laserCooldown,
      aircraftGrounded: this.activeAircraftIndex >= 0 ? this.aircraftStates[this.activeAircraftIndex].grounded : true,
      aircraftTakeoffMph: this.activeAircraftIndex >= 0 ? AIRCRAFT[this.activeAircraftIndex].takeoffSpeedMph : 185,
      aircraftIsHelicopter: this.activeAircraftIndex >= 0 ? AIRCRAFT[this.activeAircraftIndex].kind === 'helicopter' : false,
      parachuting: this.parachuteActive,
      freefalling: this.freefallingFromAir && !this.parachuteActive && !this.playerGrounded,
      isSprinting: this.keys.has('ControlLeft') || this.keys.has('ControlRight'),
      isAiming: this.mode === 'foot' && this.rightMouseDown,
      firstPerson: this.firstPerson,
      inWater: this.inWater,
      damageFlash: this.damageFlash,
      killFeed: this.killFeed,
      muted: this.sound.muted,
      dead: this.dead,
      deathCause: this.deathCause,
      deathLocation: this.deathLocation,
      deathAnimTimer: this.deathAnimTimer,
      deathAnimDuration: this.deathAnimDuration,
      ammoNote: this.mode === 'aircraft' ? 'W/S Speed · Arrows Pitch/Roll · LMB/L/V/M Fire' : 'LMB Fire · RMB Aim',
      wantedStars: this.wantedStars,
      wantedKills: this.wantedKills,
      wantedDecayTimer: this.wantedDecayTimer,
      playerX: ap.x,
      playerZ: ap.z,
      minimapCops: this.policeUnits.map((pu) => ({ x: pu.pos.x, z: pu.pos.z, kind: pu.kind })),
    });
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    this.update(dt);
    this.renderer.render(this.scene, this.camera);

    this.hudTimer += dt;
    if (this.hudTimer >= 0.06) {
      this.hudTimer = 0;
      this.pushHudSnapshot();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public setOnRemoteHit(cb: (targetId: string, damage: number, weapon: string) => void) {
    this.onRemoteHit = cb;
  }

  public setWeaponLock(slot: number | null) {
    this.weaponLock = slot;
    if (slot !== null && this.activeWeaponSlot !== slot) {
      this.equipWeapon(slot);
    }
  }

  public getPlayerSyncState() {
    const p = this.getActivePosition();
    return {
      x: Number(p.x.toFixed(2)),
      y: Number(p.y.toFixed(2)),
      z: Number(p.z.toFixed(2)),
      yaw: Number((this.mode === 'foot' ? this.playerYaw : this.camYaw + Math.PI).toFixed(3)),
      pitch: Number(this.camPitch.toFixed(3)),
      mode: this.mode,
    };
  }

  public applyExternalDamage(amount: number, cause: string) {
    if (!this.started || this.dead) return;
    this.applyPlayerDamage(amount, cause);
  }

  public setMultiplayerHealth(hp: number, maxHp = 100) {
    this.maxHp = maxHp;
    this.hp = Math.max(0, Math.min(maxHp, hp));
  }

  public setRemotePlayers(
    players: RemotePlayerView[],
    storm: { active: boolean; x: number; z: number; radius: number },
    myRole: 'fighter' | 'hunter' | 'prop',
    myPropDisguise: PropDisguiseKind | null
  ) {
    this.remotePlayers = players;
    this.stormState = storm;
    this.myRole = myRole;
    this.myPropDisguise = myPropDisguise;

    // Remove departed players
    const aliveIds = new Set(players.map((p) => p.id));
    for (const [id, entry] of this.remoteEntries.entries()) {
      if (!aliveIds.has(id)) {
        this.scene.remove(entry.root);
        (entry.tagSprite.material as THREE.SpriteMaterial).map?.dispose();
        entry.tagSprite.material.dispose();
        this.remoteEntries.delete(id);
      }
    }

    // Create/update entries
    for (const rp of players) {
      let entry = this.remoteEntries.get(rp.id);
      if (!entry) {
        const root = new THREE.Group();
        const charIdx = Math.abs(rp.username.split('').reduce((a, c) => a + c.charCodeAt(0), 0)) % CHARACTERS.length;
        const charRig = buildCharacterModel(CHARACTERS[charIdx]);
        root.add(charRig.root);
        const tagKey = `${rp.username}|${rp.hp}|${rp.role}`;
        const tagSprite = this.makeNameTagSprite(rp.username, rp.hp, rp.role === 'prop' ? '#a855f7' : rp.color);
        tagSprite.position.set(0, 5.2, 0);
        root.add(tagSprite);
        root.position.set(rp.x, rp.y, rp.z);
        this.scene.add(root);
        entry = {
          root,
          charRig,
          propMesh: null,
          propKind: null,
          tagSprite,
          tagKey,
          targetPos: new THREE.Vector3(rp.x, rp.y, rp.z),
          targetYaw: rp.yaw,
          color: rp.color,
        };
        this.remoteEntries.set(rp.id, entry);
      }
      entry.targetPos.set(rp.x, rp.y, rp.z);
      entry.targetYaw = rp.yaw;
      entry.root.visible = rp.alive;

      const isProp = rp.role === 'prop';
      entry.charRig.root.visible = !isProp;
      entry.tagSprite.visible = !isProp; // Disguised props hide their floating nametag!
      if (isProp) {
        if (entry.propKind !== rp.propKind || !entry.propMesh) {
          if (entry.propMesh) entry.root.remove(entry.propMesh);
          entry.propMesh = this.buildPropDisguiseMesh(rp.propKind);
          entry.propKind = rp.propKind;
          entry.root.add(entry.propMesh);
        }
        entry.propMesh.visible = true;
      } else if (entry.propMesh) {
        entry.propMesh.visible = false;
      }

      const nextTagKey = `${rp.username}|${Math.round(rp.hp)}|${rp.role}`;
      if (!isProp && nextTagKey !== entry.tagKey) {
        entry.tagKey = nextTagKey;
        const nextSprite = this.makeNameTagSprite(rp.username, Math.round(rp.hp), rp.color);
        (entry.tagSprite.material as THREE.SpriteMaterial).map?.dispose();
        (entry.tagSprite.material as THREE.SpriteMaterial).map = (nextSprite.material as THREE.SpriteMaterial).map;
        entry.tagSprite.material.needsUpdate = true;
        nextSprite.material.dispose();
      }
    }
  }

  private buildPropDisguiseMesh(kind: PropDisguiseKind): THREE.Group {
    const g = new THREE.Group();
    if (kind === 'crate') {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 2.6, 2.6),
        new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.85 })
      );
      m.position.y = 1.3;
      g.add(m);
    } else if (kind === 'barrel') {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(1.1, 1.1, 2.9, 12),
        new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.4 })
      );
      m.position.y = 1.45;
      g.add(m);
    } else if (kind === 'rock') {
      const m = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1.8, 0),
        new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.92 })
      );
      m.position.y = 1.4;
      g.add(m);
    } else if (kind === 'tree') {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.65, 3.0, 8),
        new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 })
      );
      trunk.position.y = 1.5;
      g.add(trunk);
      const top = new THREE.Mesh(
        new THREE.ConeGeometry(2.2, 4.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 })
      );
      top.position.y = 4.5;
      g.add(top);
    } else if (kind === 'cone') {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.95, 2.2, 10),
        new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 })
      );
      cone.position.y = 1.1;
      g.add(cone);
    } else {
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 1.3, 4.8),
        new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.35, metalness: 0.5 })
      );
      body.position.y = 0.85;
      g.add(body);
      const cab = new THREE.Mesh(
        new THREE.BoxGeometry(2.2, 1.0, 2.2),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.4 })
      );
      cab.position.set(0, 1.85, -0.3);
      g.add(cab);
    }
    return g;
  }

  private makeNameTagSprite(username: string, hp: number, color: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(10, 15, 24, 0.82)';
      ctx.fillRect(10, 6, 236, 56);
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.strokeRect(10, 6, 236, 56);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(username, 128, 36);
      const pct = Math.max(0, Math.min(1, hp / 100));
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(28, 46, 200, 8);
      ctx.fillStyle = pct > 0.5 ? '#22c55e' : pct > 0.25 ? '#f59e0b' : '#ef4444';
      ctx.fillRect(28, 46, 200 * pct, 8);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(6.5, 1.85, 1);
    return sp;
  }

  private updateMultiplayerVisuals(dt: number) {
    const alpha = Math.min(1, dt * 14);
    for (const entry of this.remoteEntries.values()) {
      entry.root.position.lerp(entry.targetPos, alpha);
      entry.root.rotation.y = entry.targetYaw;
    }

    // Own local Prop Hunt disguise when playing as a Prop
    const showLocalProp = this.myRole === 'prop' && this.myPropDisguise !== null && this.mode === 'foot' && !this.dead;
    if (showLocalProp && this.myPropDisguise) {
      if (this.localPropKind !== this.myPropDisguise || !this.localPropMesh) {
        if (this.localPropMesh) this.scene.remove(this.localPropMesh);
        this.localPropMesh = this.buildPropDisguiseMesh(this.myPropDisguise);
        this.localPropKind = this.myPropDisguise;
        this.scene.add(this.localPropMesh);
      }
      this.localPropMesh.visible = true;
      this.localPropMesh.position.copy(this.playerPos);
      this.localPropMesh.rotation.y = this.playerYaw;
      this.playerRig.root.visible = false;
    } else if (this.localPropMesh && this.localPropMesh.visible) {
      this.localPropMesh.visible = false;
      this.playerRig.root.visible = this.mode === 'foot' && !this.firstPerson && !this.dead;
    }

    // Battle Royale storm cylinder
    if (this.stormState.active) {
      if (!this.stormMesh) {
        const geo = new THREE.CylinderGeometry(1, 1, 1600, 48, 1, true);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xa855f7,
          transparent: true,
          opacity: 0.24,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        this.stormMesh = new THREE.Mesh(geo, mat);
        this.scene.add(this.stormMesh);
      }
      this.stormMesh.visible = true;
      this.stormMesh.position.set(this.stormState.x, 420, this.stormState.z);
      this.stormMesh.scale.set(Math.max(10, this.stormState.radius), 1, Math.max(10, this.stormState.radius));
    } else if (this.stormMesh) {
      this.stormMesh.visible = false;
    }
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenuBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    document.removeEventListener('pointerlockerror', this.onPointerLockErrorBound);
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
    this.sound.dispose();
    this.tex.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
