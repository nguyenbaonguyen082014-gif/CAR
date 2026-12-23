import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SoundEngine } from './audio';
import {
  AIRCRAFT,
  CARS,
  CHARACTERS,
  MPH_TO_WORLD_SPEED,
  UTILITIES,
  WEAPONS,
  WORLD_BOUND,
  WORLD_RING_RADIUS,
  ZONES,
} from './data';
import {
  AircraftRig,
  CarRig,
  CharacterRig,
  buildAircraftModel,
  buildCarModel,
  buildCharacterModel,
  buildWeaponViewModel,
} from './models';
import { createProceduralTextures, ProceduralTextures } from './textures';
import { HudSnapshot, PlayMode, ZoneId } from './types';
import { AIRPORT_RUNWAY_ZS, TargetEntity, WorldHandles, buildWorld } from './world';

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

interface NpcCar {
  id: number;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  yaw: number;
  speed: number;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  route:
    | { kind: 'ring'; angle: number; radiusOffset: number; dir: 1 | -1 }
    | { kind: 'line'; axis: 'x' | 'z'; fixed: number; min: number; max: number; dir: 1 | -1 };
}

interface NpcPerson {
  id: number;
  mesh: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  pos: THREE.Vector3;
  homePos: THREE.Vector3;
  yaw: number;
  walkPhase: number;
  speed: number;
  radius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  axis: 'x' | 'z';
  span: number;
  dir: 1 | -1;
  panicTimer: number;
}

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
  private selectedCharacterIndex = 0;
  private selectedCarIndex = 7; // Default to thrilling Mach-3K showcase car! Wait: user can pick all 8!
  private selectedAircraftIndex = 0;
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
  private playerPos = new THREE.Vector3(0, 0, 26);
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
  }> = [];
  private carShadows: THREE.Mesh[] = [];
  private activeCarIndex = -1;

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
  }> = [];
  private activeAircraftIndex = -1;

  // Pooled FX & living NPC lists
  private projectiles: Projectile[] = [];
  private particles: Particle[] = [];
  private beams: BeamEffect[] = [];
  private npcCars: NpcCar[] = [];
  private npcPeople: NpcPerson[] = [];
  private ambientHelis: Array<{
    rig: AircraftRig;
    cx: number;
    cz: number;
    radius: number;
    altitude: number;
    angle: number;
    speed: number;
  }> = [];
  private nextNpcId = 10000;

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
      24000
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

    // Spawn ALL 8 cars physically in a gleaming showcase lineup right at the Freeway hub!
    this.selectedCarIndex = 7; // Default reference: 3000 mph Mach-3K!
    const shadowGeo = new THREE.PlaneGeometry(4.4, 7.6);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.tex.contactShadow,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    const makeSpeedLabel = (label: string, colorHex: number): THREE.Mesh => {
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
      ctx.font = 'bold 40px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 128, 42);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(4.6, 1.45),
        new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide })
      );
      return m;
    };

    CARS.forEach((carDef, i) => {
      const sx = -28 + i * 8;
      const sz = 16;
      const sy = this.world.groundHeightAt(sx, sz);
      const rig = buildCarModel(carDef);
      rig.root.position.set(sx, sy, sz);
      rig.root.rotation.y = 0; // Facing south toward player spawn!
      this.scene.add(rig.root);

      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(sx, sy + 0.22, sz);
      this.scene.add(shadow);

      // Clean parked showroom speed placard behind each car
      const plaque = makeSpeedLabel(`${carDef.topSpeedMph} MPH`, carDef.accent);
      plaque.position.set(sx, 3.6, sz - 4.4);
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
      });
    });

    // Build all 4 flyable fighter jets / aircraft parked at Airport apron!
    this.world.aircraftSpawns.forEach((sp, i) => {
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
      });
      void i;
    });

    // Populate roads with AI traffic cars, sidewalks/zones with walking pedestrians & patrolling airport choppers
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
    this.sound.unlock();
    this.pushHudSnapshot();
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
    const safe = ((index % CARS.length) + CARS.length) % CARS.length;
    this.selectedCarIndex = safe;
    const st = this.carStates[safe];
    const rig = this.carRigs[safe];
    const shadow = this.carShadows[safe];

    if (enterImmediately) {
      const originPos = this.mode === 'car' && this.activeCarIndex >= 0
        ? this.carStates[this.activeCarIndex].pos
        : this.playerPos;
      const originYaw = this.mode === 'car' && this.activeCarIndex >= 0
        ? this.carStates[this.activeCarIndex].yaw
        : this.playerYaw;
      if (this.mode === 'car' || originPos.distanceTo(st.pos) > 45) {
        st.pos.set(
          originPos.x + (this.mode === 'car' ? 0 : Math.sin(originYaw) * 0),
          this.world.groundHeightAt(originPos.x, originPos.z),
          originPos.z + (this.mode === 'car' ? 0 : Math.cos(originYaw) * 0)
        );
        st.yaw = originYaw;
        st.speedMph = 0;
        st.velY = 0;
        rig.root.position.copy(st.pos);
        rig.root.rotation.y = st.yaw;
        shadow.position.set(st.pos.x, st.pos.y + 0.22, st.pos.z);
      }
      st.crashed = false;
      rig.body.rotation.set(0, 0, 0);
      this.stopGrapple(false);
      this.stowParachute();
      this.exitAircraftInternal();
      this.activeCarIndex = safe;
      this.mode = 'car';
      this.playerRig.root.visible = false;
      this.fpWeaponGroup.visible = false;
      this.camYaw = st.yaw + Math.PI;
    }

    this.sound.playTeleport();
    this.setKillFeed(`${CARS[safe].name} (${CARS[safe].topSpeedMph} MPH)`);
    this.pushHudSnapshot();
  }

  public summonAndEnterAircraft(index: number) {
    const safe = ((index % AIRCRAFT.length) + AIRCRAFT.length) % AIRCRAFT.length;
    this.selectedAircraftIndex = safe;
    this.activeAircraftIndex = safe;
    const def = AIRCRAFT[safe];
    const st = this.aircraftStates[safe];
    const isHeli = def.kind === 'helicopter';

    if (isHeli) {
      if (st.grounded || st.pilotless) {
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
      }
    } else if (st.grounded || st.pos.y < 6 || st.pilotless) {
      // Position airplanes grounded at the west end of the 4 giant 4,600-unit runways for a real takeoff run-up!
      st.pos.set(-2050, 0, AIRPORT_RUNWAY_ZS[safe % AIRPORT_RUNWAY_ZS.length]);
      st.yaw = Math.PI / 2; // Facing East straight down the mega runway
      st.pitch = 0;
      st.roll = 0;
      st.speedMph = 0;
      st.grounded = true;
      st.velY = 0;
      st.pilotless = false;
      st.smokeTimer = 0;
    }
    this.stopGrapple(false);
    this.stowParachute();
    this.mode = 'aircraft';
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
      this.carShadows[this.activeCarIndex].position.set(sx, st.pos.y + 0.22, sz);
    } else {
      this.playerPos.set(sx, this.world.groundHeightAt(sx, sz), sz);
      this.playerVel.set(0, 0, 0);
      this.playerYaw = z.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.rotation.y = this.playerYaw;
    }

    this.camYaw = z.yaw + Math.PI;
    this.setKillFeed(`Teleported to ${z.name}`);
    this.pushHudSnapshot();
  }

  public equipWeapon(slot: number) {
    const clamped = Math.max(1, Math.min(9, slot));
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
          this.carStates[this.activeCarIndex].velY = 26;
          this.carStates[this.activeCarIndex].grounded = false;
        } else if (this.activeAircraftIndex >= 0) {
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

  private roofSurfaceAt(x: number, z: number, currentY: number): number {
    let bestY = this.world.groundHeightAt(x, z);
    for (const o of this.world.obstacles) {
      if (o.topY <= currentY + 1.8 && x >= o.minX - 0.6 && x <= o.maxX + 0.6 && z >= o.minZ - 0.6 && z <= o.maxZ + 0.6) {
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
    if (this.mode === 'car' && this.activeCarIndex >= 0) {
      const st = this.carStates[this.activeCarIndex];
      this.mode = 'foot';
      this.stowParachute();
      this.playerPos.set(
        st.pos.x + Math.cos(st.yaw) * 3.8,
        this.world.groundHeightAt(st.pos.x + Math.cos(st.yaw) * 3.8, st.pos.z - Math.sin(st.yaw) * 3.8),
        st.pos.z - Math.sin(st.yaw) * 3.8
      );
      this.playerYaw = st.yaw;
      this.playerRig.root.position.copy(this.playerPos);
      this.playerRig.root.visible = !this.firstPerson;
      this.fpWeaponGroup.visible = this.firstPerson;
      this.activeCarIndex = -1;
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
        // Aircraft loses pilot and enters a gravity dive toward the ground!
        st.pilotless = true;
        st.grounded = false;
        st.velY = Math.min(-6, -Math.sin(st.pitch) * st.speedMph * MPH_TO_WORLD_SPEED * 0.45);
        st.smokeTimer = 0;

        // Player ejects clear with slight momentum and deploys parachute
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

    // On foot: check nearest aircraft first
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

    // Otherwise check nearest of all 8 parked/driven cars!
    let bestIdx = -1;
    let bestDist = 11;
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
    if (this.mode === 'aircraft' && this.activeAircraftIndex >= 0) {
      return this.aircraftStates[this.activeAircraftIndex].pos;
    }
    return this.playerPos;
  }

  private getActiveYaw(): number {
    if (this.mode === 'car' && this.activeCarIndex >= 0) return this.carStates[this.activeCarIndex].yaw;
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
    const code = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
      e.preventDefault();
    }

    const wasDown = this.keys.has(code);
    this.keys.add(code);

    if (!this.started) return;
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
        this.carStates[this.activeCarIndex].velY = 12;
        this.carStates[this.activeCarIndex].grounded = false;
        this.sound.playJump();
      }
    }
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent) {
    if (!this.started) return;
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
    if (!this.started) return;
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
        for (const p of this.npcPeople) {
          if (!p.alive) continue;
          if (origin.distanceTo(p.pos) < p.radius + 4.5) {
            this.damageNpcPerson(p, def.damage, 'KO Punch');
            this.spawnBurst(p.pos, 0xfbbf24, 8, 9);
          }
        }
        for (const c of this.npcCars) {
          if (!c.alive) continue;
          if (origin.distanceTo(c.pos) < c.radius + 4.8) {
            this.damageNpcCar(c, def.damage, 'Smashed Car');
            this.spawnBurst(c.pos, 0xfbbf24, 10, 10);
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
    let hitCar: NpcCar | null = null;
    let hitPerson: NpcPerson | null = null;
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

    for (const c of this.npcCars) {
      if (!c.alive) continue;
      toT.set(c.pos.x - origin.x, c.pos.y + 1.2 - origin.y, c.pos.z - origin.z);
      const proj = toT.dot(dir);
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = toT.lengthSq() - proj * proj;
      const r = c.radius + 1.0;
      if (perpSq <= r * r) {
        hitDist = proj;
        hitKind = 'car';
        hitCar = c;
      }
    }

    for (const p of this.npcPeople) {
      if (!p.alive) continue;
      toT.set(p.pos.x - origin.x, p.pos.y + 1.35 - origin.y, p.pos.z - origin.z);
      const proj = toT.dot(dir);
      if (proj < 0 || proj > hitDist) continue;
      const perpSq = toT.lengthSq() - proj * proj;
      const r = p.radius + 0.9;
      if (perpSq <= r * r) {
        hitDist = proj;
        hitKind = 'person';
        hitPerson = p;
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

    if (hitKind === 'target' && hitTarget) {
      this.damageTarget(hitTarget, damage);
      this.spawnBurst(end, color, 12, 12);
    } else if (hitKind === 'car' && hitCar) {
      this.damageNpcCar(hitCar, damage);
      this.spawnBurst(end, color, 12, 12);
    } else if (hitKind === 'person' && hitPerson) {
      this.damageNpcPerson(hitPerson, damage);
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

    // Helicopter turret gimbal: aim down toward camera crosshair when looking,
    // or softly lock onto the nearest ground car/pedestrian/target in a forward cone!
    if (this.manualLookTimer > 0) {
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir).normalize();
      camDir.y = THREE.MathUtils.clamp(camDir.y, -0.82, 0.35);
      return camDir.normalize();
    }

    let bestTarget: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    const consider = (pos: THREE.Vector3) => {
      const dist = st.pos.distanceTo(pos);
      if (dist > 520 || dist < 6) return;
      const toT = _v2.subVectors(pos, st.pos).normalize();
      if (toT.dot(noseDir) > 0.62 && dist < bestScore) {
        bestScore = dist;
        bestTarget = pos;
      }
    };
    for (const t of this.world.targets) if (t.alive) consider(t.position);
    for (const c of this.npcCars) if (c.alive) consider(c.pos);
    for (const p of this.npcPeople) if (p.alive) consider(p.pos);
    if (bestTarget) {
      return (bestTarget as THREE.Vector3).clone().sub(st.pos).normalize();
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
    const speed = st.speedMph * MPH_TO_WORLD_SPEED * 0.6;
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

    // Lock onto nearest alive targets, traffic cars, or pedestrians!
    const candidates: Array<{ id: number; dist: number }> = [];
    const considerLock = (id: number, pos: THREE.Vector3) => {
      const dist = st.pos.distanceTo(pos);
      if (dist < lockRange) {
        const toT = _v2.subVectors(pos, st.pos).normalize();
        const dot = dir.dot(toT);
        if (dot > (isHeli ? 0.05 : 0.25)) {
          candidates.push({ id, dist });
        }
      }
    };
    for (const t of this.world.targets) {
      if (t.alive) considerLock(t.id, t.position);
    }
    for (const c of this.npcCars) {
      if (c.alive) considerLock(c.id, c.pos);
    }
    for (const p of this.npcPeople) {
      if (p.alive) considerLock(p.id, p.pos);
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
    const speed = st.speedMph * MPH_TO_WORLD_SPEED * 0.58;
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
    const speed = st.speedMph * MPH_TO_WORLD_SPEED * 0.55;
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

    // Splash damage to static targets, traffic cars, and pedestrians
    for (const t of this.world.targets) {
      if (!t.alive) continue;
      if (pos.distanceTo(t.position) <= radius + t.radius) {
        this.damageTarget(t, damage);
      }
    }
    for (const c of this.npcCars) {
      if (!c.alive) continue;
      if (pos.distanceTo(c.pos) <= radius + c.radius) {
        this.damageNpcCar(c, damage);
      }
    }
    for (const p of this.npcPeople) {
      if (!p.alive) continue;
      const d = pos.distanceTo(p.pos);
      if (d <= radius + p.radius) {
        this.damageNpcPerson(p, damage);
      } else if (d < radius + 55) {
        p.panicTimer = 4.5;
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

  private damageNpcCar(c: NpcCar, dmg: number, label = 'Traffic Wreck') {
    if (!c.alive) return;
    c.hp -= dmg;
    this.hitMarkerTimer = 0.22;
    this.sound.playHit();
    if (c.hp <= 0) {
      c.alive = false;
      c.mesh.visible = false;
      c.respawnTimer = 10;
      this.score += 300;
      this.setKillFeed(`${label} +300`);
      const boomPos = c.pos.clone();
      this.sound.playExplosion(0.95);
      this.screenShake = Math.max(this.screenShake, 0.35);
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
        scaleStart: 1.5,
        scaleEnd: 11,
        gravity: 0,
      });
      this.spawnBurst(boomPos, 0xfacc15, 14, 24);
      this.spawnBurst(boomPos, 0x334155, 10, 14);
    }
  }

  private damageNpcPerson(p: NpcPerson, dmg: number, label = 'Target Down') {
    if (!p.alive) return;
    p.hp -= dmg;
    p.panicTimer = 4.0;
    this.hitMarkerTimer = 0.22;
    this.sound.playHit();
    if (p.hp <= 0) {
      p.alive = false;
      p.mesh.visible = false;
      p.respawnTimer = 12;
      const pts = label === 'Roadkill' ? 150 : 100;
      this.score += pts;
      this.setKillFeed(`${label} +${pts}`);
      this.spawnBurst(p.pos, 0xef4444, 10, 14);
    }
  }

  private resolveObstacles(pos: THREE.Vector3, pad: number): boolean {
    let hit = false;
    for (const o of this.world.obstacles) {
      if (pos.y >= o.topY - 0.35) continue;
      if (pos.x > o.minX - pad && pos.x < o.maxX + pad && pos.z > o.minZ - pad && pos.z < o.maxZ + pad) {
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
      if (pos.y > o.topY + pad) continue;
      if (pos.x > o.minX - pad && pos.x < o.maxX + pad && pos.z > o.minZ - pad && pos.z < o.maxZ + pad) {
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
      const tx1 = (o.minX - origin.x) * invX;
      const tx2 = (o.maxX - origin.x) * invX;
      let tmin = Math.min(tx1, tx2);
      let tmax = Math.max(tx1, tx2);

      const ty1 = (0 - origin.y) * invY;
      const ty2 = (o.topY - origin.y) * invY;
      tmin = Math.max(tmin, Math.min(ty1, ty2));
      tmax = Math.min(tmax, Math.max(ty1, ty2));

      const tz1 = (o.minZ - origin.z) * invZ;
      const tz2 = (o.maxZ - origin.z) * invZ;
      tmin = Math.max(tmin, Math.min(tz1, tz2));
      tmax = Math.min(tmax, Math.max(tz1, tz2));

      if (tmax >= Math.max(0, tmin) && tmin < best) {
        best = Math.max(0, tmin);
      }
    }
    return best;
  }

  private spawnNpcTraffic() {
    const carColors = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xf8fafc, 0x8b5cf6, 0xf97316, 0x06b6d4, 0xeab308, 0xec4899];
    const paintMats = carColors.map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.45 })
    );
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.15, metalness: 0.65 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const bodyGeo = new THREE.BoxGeometry(2.3, 0.72, 4.9);
    const cabinGeo = new THREE.BoxGeometry(1.9, 0.68, 2.35);
    const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 8);
    wheelGeo.rotateZ(Math.PI / 2);
    const lightGeo = new THREE.BoxGeometry(0.45, 0.18, 0.08);

    const addCar = (route: NpcCar['route'], speed: number, startRatio?: number) => {
      const paint = paintMats[this.nextNpcId % paintMats.length];
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, paint);
      body.position.y = 0.72;
      const cabin = new THREE.Mesh(cabinGeo, glassMat);
      cabin.position.set(0, 1.36, -0.2);
      g.add(body, cabin);

      for (const [wx, wz] of [
        [-1.12, 1.45],
        [1.12, 1.45],
        [-1.12, -1.45],
        [1.12, -1.45],
      ]) {
        const w = new THREE.Mesh(wheelGeo, tireMat);
        w.position.set(wx, 0.42, wz);
        g.add(w);
      }
      for (const lx of [-0.72, 0.72]) {
        const hl = new THREE.Mesh(lightGeo, headMat);
        hl.position.set(lx, 0.76, 2.46);
        const tl = new THREE.Mesh(lightGeo, tailMat);
        tl.position.set(lx, 0.76, -2.46);
        g.add(hl, tl);
      }

      const pos = new THREE.Vector3();
      if (route.kind === 'ring') {
        const r = WORLD_RING_RADIUS + route.radiusOffset;
        pos.set(Math.cos(route.angle) * r, 0.15, Math.sin(route.angle) * r);
      } else {
        const t = startRatio !== undefined ? startRatio : Math.random();
        const startT = route.min + t * (route.max - route.min);
        if (route.axis === 'x') pos.set(startT, 0.15, route.fixed);
        else pos.set(route.fixed, 0.15, startT);
      }
      g.position.copy(pos);
      this.scene.add(g);

      this.npcCars.push({
        id: this.nextNpcId++,
        mesh: g,
        pos,
        yaw: 0,
        speed,
        radius: 2.8,
        hp: 85,
        maxHp: 85,
        alive: true,
        respawnTimer: 0,
        route,
      });
    };

    // 48 cars cruising both directions around the colossal 6000-radius Ring Freeway
    for (let i = 0; i < 48; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      addCar(
        {
          kind: 'ring',
          angle: (i / 48) * Math.PI * 2,
          radiusOffset: dir === 1 ? 13 : -13,
          dir,
        },
        48 + (i % 4) * 12
      );
    }

    // 32 Expressway cars staggered along all 4 approaches (clear of central showroom!)
    for (let i = 0; i < 4; i++) {
      const r = (i + 0.5) / 4;
      const spd = 50 + (i % 3) * 12;
      addCar({ kind: 'line', axis: 'z', fixed: 14, min: 150, max: 4650, dir: 1 }, spd, r);
      addCar({ kind: 'line', axis: 'z', fixed: -14, min: 150, max: 4650, dir: -1 }, spd + 4, (r + 0.12) % 1);
      addCar({ kind: 'line', axis: 'z', fixed: 14, min: -4650, max: -150, dir: 1 }, spd + 2, r);
      addCar({ kind: 'line', axis: 'z', fixed: -14, min: -4650, max: -150, dir: -1 }, spd + 6, (r + 0.12) % 1);
      addCar({ kind: 'line', axis: 'x', fixed: 14, min: 150, max: 4650, dir: 1 }, spd, r);
      addCar({ kind: 'line', axis: 'x', fixed: -14, min: 150, max: 4650, dir: -1 }, spd + 4, (r + 0.12) % 1);
      addCar({ kind: 'line', axis: 'x', fixed: 14, min: -4650, max: -150, dir: 1 }, spd + 2, r);
      addCar({ kind: 'line', axis: 'x', fixed: -14, min: -4650, max: -150, dir: -1 }, spd + 6, (r + 0.12) % 1);
    }

    // 72 City Avenue cars evenly distributed across all 9 N-S & 9 E-W avenues
    for (let off = -2000; off <= 2000; off += 500) {
      for (let k = 0; k < 2; k++) {
        const r = (k + 0.25 + (Math.abs(off) % 3) * 0.15) % 1;
        addCar({ kind: 'line', axis: 'z', fixed: 6000 + off + 9, min: -2300, max: 2300, dir: 1 }, 32 + ((off + k * 7) & 15), r);
        addCar({ kind: 'line', axis: 'z', fixed: 6000 + off - 9, min: -2300, max: 2300, dir: -1 }, 34 + ((off + k * 5) & 15), (r + 0.45) % 1);
        addCar({ kind: 'line', axis: 'x', fixed: off + 9, min: 3650, max: 8350, dir: 1 }, 32 + ((off + k * 9) & 15), r);
        addCar({ kind: 'line', axis: 'x', fixed: off - 9, min: 3650, max: 8350, dir: -1 }, 35 + ((off + k * 3) & 15), (r + 0.45) % 1);
      }
    }

    // 16 Airport apron taxiway & connector service cars
    for (let i = 0; i < 4; i++) {
      const r = (i + 0.5) / 4;
      addCar({ kind: 'line', axis: 'x', fixed: 5292, min: -2300, max: 2300, dir: 1 }, 28 + i * 3, r);
      addCar({ kind: 'line', axis: 'x', fixed: 5308, min: -2300, max: 2300, dir: -1 }, 26 + i * 3, (r + 0.15) % 1);
    }
    for (const tx of [-1850, 0, 1850]) {
      addCar({ kind: 'line', axis: 'z', fixed: tx + 10, min: 5280, max: 7150, dir: 1 }, 25, 0.25);
      addCar({ kind: 'line', axis: 'z', fixed: tx - 10, min: 5280, max: 7150, dir: -1 }, 25, 0.75);
    }
    addCar({ kind: 'line', axis: 'x', fixed: 5385, min: -1900, max: 1900, dir: 1 }, 24, 0.3);
    addCar({ kind: 'line', axis: 'x', fixed: 5400, min: -1900, max: 1900, dir: -1 }, 24, 0.7);

    // 12 Desert canyon highway cars
    for (let i = 0; i < 3; i++) {
      const r = (i + 0.4) / 3;
      addCar({ kind: 'line', axis: 'z', fixed: -6009, min: -2300, max: 2300, dir: 1 }, 44 + i * 5, r);
      addCar({ kind: 'line', axis: 'z', fixed: -5991, min: -2300, max: 2300, dir: -1 }, 42 + i * 5, (r + 0.2) % 1);
      addCar({ kind: 'line', axis: 'x', fixed: -11, min: -8350, max: -3650, dir: 1 }, 52 + i * 6, r);
      addCar({ kind: 'line', axis: 'x', fixed: 11, min: -8350, max: -3650, dir: -1 }, 50 + i * 6, (r + 0.2) % 1);
    }
  }

  private spawnNpcPeople() {
    const shirtMats = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0xa855f7, 0x06b6d4, 0xf97316, 0xec4899, 0xe2e8f0].map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.65 })
    );
    const pantMats = [0x1e293b, 0x334155, 0x1d4ed8, 0x3f6212, 0x451a03].map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.75 })
    );
    const skinMats = [0xfde68a, 0xe5b887, 0xc68642, 0x8d5524, 0xf1c27d].map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.7 })
    );

    const torsoGeo = new THREE.BoxGeometry(0.66, 0.78, 0.36);
    const headGeo = new THREE.BoxGeometry(0.46, 0.46, 0.46);
    const limbGeo = new THREE.BoxGeometry(0.22, 0.78, 0.22);

    const addPerson = (x: number, z: number, axis: 'x' | 'z', span: number) => {
      const idx = this.nextNpcId;
      const shirtMat = shirtMats[idx % shirtMats.length];
      const pantMat = pantMats[idx % pantMats.length];
      const skinMat = skinMats[idx % skinMats.length];

      const g = new THREE.Group();
      const torso = new THREE.Mesh(torsoGeo, shirtMat);
      torso.position.y = 1.24;
      const head = new THREE.Mesh(headGeo, skinMat);
      head.position.y = 1.88;

      const makeLimb = (ox: number, oy: number, mat: THREE.Material) => {
        const pivot = new THREE.Group();
        pivot.position.set(ox, oy, 0);
        const m = new THREE.Mesh(limbGeo, mat);
        m.position.y = -0.36;
        pivot.add(m);
        return pivot;
      };
      const leftLeg = makeLimb(-0.17, 0.85, pantMat);
      const rightLeg = makeLimb(0.17, 0.85, pantMat);
      const leftArm = makeLimb(-0.45, 1.56, shirtMat);
      const rightArm = makeLimb(0.45, 1.56, shirtMat);
      g.add(torso, head, leftLeg, rightLeg, leftArm, rightArm);

      const pos = new THREE.Vector3(x, 0, z);
      g.position.copy(pos);
      this.scene.add(g);

      this.npcPeople.push({
        id: this.nextNpcId++,
        mesh: g,
        leftLeg,
        rightLeg,
        leftArm,
        rightArm,
        pos,
        homePos: pos.clone(),
        yaw: 0,
        walkPhase: Math.random() * Math.PI * 2,
        speed: 4.5 + Math.random() * 2.5,
        radius: 1.0,
        hp: 35,
        maxHp: 35,
        alive: true,
        respawnTimer: 0,
        axis,
        span,
        dir: Math.random() > 0.5 ? 1 : -1,
        panicTimer: 0,
      });
    };

    // 18 Freeway hub pedestrians around spawn & sidewalks (clear of 8-car showroom!)
    for (const [x, z, ax, sp] of [
      [-38, 42, 'z', 26], [38, 42, 'z', 26], [-38, 72, 'z', 24], [38, 72, 'z', 24],
      [-24, 58, 'x', 22], [24, 58, 'x', 22], [-36, -65, 'z', 28], [36, -65, 'z', 28],
      [65, -36, 'x', 28], [-65, -36, 'x', 28], [-55, 62, 'x', 26], [55, 62, 'x', 26],
      [-42, 118, 'z', 34], [42, 118, 'z', 34], [-42, -118, 'z', 34], [42, -118, 'z', 34],
      [118, 42, 'x', 34], [-118, 42, 'x', 34],
    ] as Array<[number, number, 'x' | 'z', number]>) {
      addPerson(x, z, ax, sp);
    }

    // 120 City metropolis pedestrians along every avenue sidewalk, entrance plaza & central fountain park
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      addPerson(6000 + Math.cos(a) * 115, Math.sin(a) * 115, i % 2 === 0 ? 'x' : 'z', 65);
    }
    for (const [x, z, ax, sp] of [
      [4820, -45, 'z', 60], [4820, 45, 'z', 60], [4920, -38, 'x', 65], [4920, 38, 'x', 65],
      [4760, -85, 'x', 65], [4760, 85, 'x', 65], [4880, -140, 'z', 60], [4880, 140, 'z', 60],
    ] as Array<[number, number, 'x' | 'z', number]>) {
      addPerson(x, z, ax, sp);
    }
    // Grid sidewalk walkers across the 10×10 city blocks (96 more walkers!)
    let cityAdded = 0;
    for (let xi = -1500; xi <= 1500 && cityAdded < 96; xi += 500) {
      for (let zi = -1500; zi <= 1500 && cityAdded < 96; zi += 500) {
        addPerson(6000 + xi + 34, zi + 90, 'z', 110);
        addPerson(6000 + xi - 34, zi - 90, 'z', 110);
        cityAdded += 2;
      }
    }

    // 48 Airport tarmac crew, concourse walkers & terminal travelers
    for (let x = -1100; x <= 1100; x += 220) {
      addPerson(x, 4940, 'x', 75);
      addPerson(x, 5365, 'x', 80);
    }
    for (let i = 0; i < 8; i++) {
      const px = -840 + i * 240;
      addPerson(px + 28, 5525, 'z', 38);
      addPerson(px - 28, 5600, 'x', 42);
    }
    for (const [x, z, ax, sp] of [
      [-1450, 5200, 'x', 85], [1450, 5200, 'x', 85], [-1920, 5780, 'x', 90], [1920, 5780, 'x', 90],
      [-560, 5140, 'z', 65], [560, 5140, 'z', 65], [300, 5780, 'x', 75], [-300, 5780, 'x', 75],
      [1100, 5780, 'x', 80], [-1100, 5780, 'x', 80],
    ] as Array<[number, number, 'x' | 'z', number]>) {
      addPerson(x, z, ax, sp);
    }

    // 36 Baseplate testers spread across stunt rings, ramps & blocks
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 6; col++) {
        const bx = -1350 + col * 540;
        const bz = -4850 - row * 950;
        addPerson(bx - 42, bz, 'x', 70);
        addPerson(bx + 42, bz + 85, 'z', 70);
      }
    }

    // 38 Desert canyon scouts & outpost crews across the 4.9km valley
    for (let i = 0; i < 19; i++) {
      const a = (i / 19) * Math.PI * 2;
      const dist = 320 + (i % 4) * 380;
      const dx = Math.round(Math.cos(a) * dist);
      const dz = Math.round(Math.sin(a) * dist);
      addPerson(-6000 + dx, dz, i % 2 === 0 ? 'x' : 'z', 75);
      addPerson(-6000 + dx * 0.72 + 55, dz * 0.72 - 55, i % 2 === 0 ? 'z' : 'x', 70);
    }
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
    const camPos = this.camera.position;

    // Update AI road traffic cars
    for (const c of this.npcCars) {
      if (!c.alive) {
        c.respawnTimer -= dt;
        if (c.respawnTimer <= 0) {
          c.alive = true;
          c.hp = c.maxHp;
          c.mesh.visible = true;
        }
        continue;
      }

      if (c.route.kind === 'ring') {
        const r = WORLD_RING_RADIUS + c.route.radiusOffset;
        c.route.angle += (c.speed / r) * c.route.dir * dt;
        const x = Math.cos(c.route.angle) * r;
        const z = Math.sin(c.route.angle) * r;
        const tx = -Math.sin(c.route.angle) * c.route.dir;
        const tz = Math.cos(c.route.angle) * c.route.dir;
        c.pos.set(x, 0.15, z);
        c.yaw = Math.atan2(tx, tz);
      } else {
        const delta = c.speed * c.route.dir * dt;
        if (c.route.axis === 'x') {
          c.pos.x += delta;
          if (c.pos.x > c.route.max) {
            c.pos.x = c.route.max;
            c.route.dir = -1;
          } else if (c.pos.x < c.route.min) {
            c.pos.x = c.route.min;
            c.route.dir = 1;
          }
          c.yaw = c.route.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
        } else {
          c.pos.z += delta;
          if (c.pos.z > c.route.max) {
            c.pos.z = c.route.max;
            c.route.dir = -1;
          } else if (c.pos.z < c.route.min) {
            c.pos.z = c.route.min;
            c.route.dir = 1;
          }
          c.yaw = c.route.dir === 1 ? 0 : Math.PI;
        }
      }
      c.mesh.position.copy(c.pos);
      c.mesh.rotation.y = c.yaw;
    }

    // Update walking pedestrians (distance-culled limb swing & obstacle push keep 260+ people silky fast!)
    for (const p of this.npcPeople) {
      if (!p.alive) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.alive = true;
          p.hp = p.maxHp;
          p.panicTimer = 0;
          p.pos.copy(p.homePos);
          p.mesh.visible = true;
        }
        continue;
      }

      if (p.panicTimer > 0) p.panicTimer = Math.max(0, p.panicTimer - dt);
      const speedMult = p.panicTimer > 0 ? 2.6 : 1;
      const move = p.speed * speedMult * p.dir * dt;
      if (p.axis === 'x') {
        p.pos.x += move;
        if (p.pos.x > p.homePos.x + p.span) p.dir = -1;
        else if (p.pos.x < p.homePos.x - p.span) p.dir = 1;
        p.yaw = p.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        p.pos.z += move;
        if (p.pos.z > p.homePos.z + p.span) p.dir = -1;
        else if (p.pos.z < p.homePos.z - p.span) p.dir = 1;
        p.yaw = p.dir === 1 ? 0 : Math.PI;
      }

      const dx = p.pos.x - camPos.x;
      const dz = p.pos.z - camPos.z;
      if (dx * dx + dz * dz < 950 * 950) {
        this.resolveObstacles(p.pos, 0.8);
        p.pos.y = this.world.groundHeightAt(p.pos.x, p.pos.z);
        p.walkPhase += dt * (p.panicTimer > 0 ? 15 : 8);
        const swing = Math.sin(p.walkPhase) * (p.panicTimer > 0 ? 0.78 : 0.48);
        p.leftLeg.rotation.x = swing;
        p.rightLeg.rotation.x = -swing;
        p.leftArm.rotation.x = -swing * 0.9;
        p.rightArm.rotation.x = swing * 0.9;
      }

      p.mesh.position.copy(p.pos);
      p.mesh.rotation.y = p.yaw;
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

    if (!this.started) {
      // Gentle scenic showcase orbit framing the full 8-car showroom lineup (200 - 3000 MPH)
      const angle = Math.sin(this.elapsed * 0.2) * 0.55;
      this.camera.position.set(
        Math.sin(angle) * 46,
        13.5 + Math.sin(this.elapsed * 0.35) * 1.4,
        16 + Math.cos(angle) * 38
      );
      this.fpWeaponGroup.visible = false;
      this.camera.lookAt(0, 1.8, 16);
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

    // Move directional sun shadow frustum smoothly around player so shadows stay razor sharp everywhere!
    this.sunLight.position.set(ap.x + 110, Math.max(160, ap.y + 150), ap.z + 90);
    this.sunLight.target.position.set(ap.x, Math.max(0, ap.y * 0.3), ap.z);

    // Keep sky dome centered on camera
    this.world.skyMesh.position.copy(this.camera.position);

    // Check nearby interact prompt when on foot (checks ALL 8 cars + all 4 aircraft!)
    this.nearbyInteractPrompt = null;
    if (this.mode === 'foot') {
      let foundPrompt: string | null = null;
      let bestCarDist = 11;
      for (let i = 0; i < this.carStates.length; i++) {
        const d = this.playerPos.distanceTo(this.carStates[i].pos);
        if (d < bestCarDist) {
          bestCarDist = d;
          foundPrompt = `Press E to drive ${CARS[i].name} (${CARS[i].topSpeedMph} MPH)`;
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
    const speed = (isSprinting ? 32 : 16) * (this.boostTimer > 0 ? 1.65 : 1);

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
          if (
            this.playerPos.x >= o.minX - 1.6 &&
            this.playerPos.x <= o.maxX + 1.6 &&
            this.playerPos.z >= o.minZ - 1.6 &&
            this.playerPos.z <= o.maxZ + 1.6 &&
            this.playerPos.y >= o.topY - 4.5 &&
            this.playerPos.y <= o.topY + 1.0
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
      if (this.playerPos.y <= gY) {
        this.playerPos.y = gY;
        if (this.freefallingFromAir && Math.abs(this.playerVel.y) > 34) {
          this.damageFlash = 0.7;
          this.screenShake = Math.max(this.screenShake, 0.85);
          this.sound.playExplosion(0.5);
          this.setKillFeed('Hard Landing! Open chute with Space next time');
        }
        this.playerVel.set(0, 0, 0);
        this.playerGrounded = true;
        this.stowParachute();
      } else if (this.playerPos.y > gY + 0.4) {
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
    this.playerRig.body.rotation.x = len > 0.01 && isSprinting ? 0.16 : 0;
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

    // Dramatic crash explosion + screen shake + red flash + HP damage
    this.sound.playExplosion(1.35);
    this.screenShake = 1.25;
    this.damageFlash = 0.9;
    this.createExplosion(st.pos, 18, 120, 0xf97316, 1.25);

    if (this.shieldTimer <= 0) {
      this.hp -= 35;
      if (this.hp <= 0) {
        this.hp = this.maxHp;
      }
    }

    const causeLabel =
      cause === 'building' ? 'Building Crash' : cause === 'traffic' ? 'Head-On Crash' : 'Car Crash';
    this.setKillFeed(`${causeLabel} at ${mphRounded} MPH! Press C to Repair`);
    this.pushHudSnapshot();
  }

  private updateCar(dt: number) {
    if (this.activeCarIndex < 0) return;
    const carDef = CARS[this.activeCarIndex];
    const st = this.carStates[this.activeCarIndex];
    const rig = this.carRigs[this.activeCarIndex];
    const shadow = this.carShadows[this.activeCarIndex];

    // If crashed, lock throttle/steering, settle wreck, and billow smoke puffs until repaired (C) or exited (E)
    if (st.crashed) {
      st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 4, dt);
      const prevGY = this.world.groundHeightAt(st.pos.x, st.pos.z);
      if (!st.grounded) {
        st.velY -= 38 * dt;
        st.pos.y += st.velY * dt;
        if (st.pos.y <= prevGY) {
          st.pos.y = prevGY;
          st.velY = 0;
          st.grounded = true;
        }
      } else {
        st.pos.y = prevGY;
      }
      this.resolveObstacles(st.pos, 2.2);
      rig.root.position.copy(st.pos);
      rig.root.rotation.y = st.yaw;
      shadow.position.set(st.pos.x, prevGY + 0.22, st.pos.z);
      shadow.rotation.z = -st.yaw;
      if (Math.random() > 0.72) {
        const sm = new THREE.Mesh(
          this.sphereGeo,
          new THREE.MeshBasicMaterial({ color: Math.random() > 0.35 ? 0x334155 : 0xf97316, transparent: true, opacity: 0.65 })
        );
        sm.position.set(
          st.pos.x + (Math.random() - 0.5) * 1.4,
          st.pos.y + 1.5,
          st.pos.z + (Math.random() - 0.5) * 1.4
        );
        this.scene.add(sm);
        this.particles.push({
          mesh: sm,
          vel: new THREE.Vector3((Math.random() - 0.5) * 2, 7 + Math.random() * 4, (Math.random() - 0.5) * 2),
          life: 0.8,
          maxLife: 0.8,
          scaleStart: 0.7,
          scaleEnd: 2.8,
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
    const accelRate = carDef.accel * (this.boostTimer > 0 ? 1.6 : 1);

    if (throttle > 0) {
      st.speedMph = Math.min(maxMph, st.speedMph + accelRate * dt);
    } else if (throttle < 0) {
      st.speedMph = Math.max(-maxMph * 0.35, st.speedMph - accelRate * 1.4 * dt);
    } else {
      st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 1.35, dt);
    }

    st.steer = THREE.MathUtils.damp(st.steer, steerInput * 0.42, 10, dt);
    const speedFactor = Math.min(1, Math.abs(st.speedMph) / 40);
    const highSpeedDamp = 1 / (1 + Math.abs(st.speedMph) / 1400);
    const turnDir = st.speedMph >= -1 ? 1 : -1;
    st.yaw += steerInput * carDef.handling * speedFactor * highSpeedDamp * turnDir * dt;

    if (!this.rightMouseDown && this.manualLookTimer <= 0) {
      let diff = st.yaw + Math.PI - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * Math.min(1, dt * 6);
    }

    const worldSpeed = st.speedMph * MPH_TO_WORLD_SPEED;
    st.pos.x += Math.sin(st.yaw) * worldSpeed * dt;
    st.pos.z += Math.cos(st.yaw) * worldSpeed * dt;

    const oldY = st.pos.y;
    const prevGY = this.world.groundHeightAt(st.pos.x, st.pos.z);
    if (st.grounded) {
      if (prevGY > oldY + 0.05) {
        const slope = (prevGY - oldY) / Math.max(0.01, dt);
        st.velY = Math.min(58, slope * 0.72);
        st.pos.y = prevGY;
      } else if (prevGY < oldY - 0.35 && Math.abs(st.speedMph) > 35) {
        st.grounded = false;
        st.velY = Math.max(st.velY, 8);
      } else {
        st.pos.y = prevGY;
        st.velY = 0;
      }
    } else {
      st.velY -= 38 * dt;
      st.pos.y += st.velY * dt;
      if (st.pos.y <= prevGY) {
        st.pos.y = prevGY;
        st.velY = 0;
        st.grounded = true;
      }
    }

    const impactSpeed = Math.abs(st.speedMph);
    const hitBuilding = this.resolveObstacles(st.pos, 2.2);
    if (hitBuilding && impactSpeed > 500) {
      this.crashActiveCar(st.speedMph, 'building');
      rig.root.position.copy(st.pos);
      rig.root.rotation.y = st.yaw;
      shadow.position.set(st.pos.x, prevGY + 0.22, st.pos.z);
      shadow.rotation.z = -st.yaw;
      return;
    } else if (hitBuilding && impactSpeed > 25) {
      this.sound.playHit();
      this.screenShake = Math.max(this.screenShake, Math.min(0.65, impactSpeed / 1400));
      this.spawnBurst(st.pos, 0xfbbf24, 6, 12);
      st.speedMph *= -0.18;
    }
    st.pos.x = THREE.MathUtils.clamp(st.pos.x, -WORLD_BOUND, WORLD_BOUND);
    st.pos.z = THREE.MathUtils.clamp(st.pos.z, -WORLD_BOUND, WORLD_BOUND);

    rig.root.position.copy(st.pos);
    rig.root.rotation.y = st.yaw;
    rig.body.rotation.x = THREE.MathUtils.damp(rig.body.rotation.x, 0, 10, dt);
    rig.body.rotation.z = THREE.MathUtils.damp(rig.body.rotation.z, -steerInput * 0.06 * speedFactor, 8, dt);

    for (const wp of rig.frontPivots) wp.rotation.y = st.steer;
    for (const w of rig.wheels) w.rotation.x += worldSpeed * dt * 1.1;
    for (const fl of rig.flames) {
      const show = (throttle > 0 && Math.abs(st.speedMph) > 250) || this.boostTimer > 0;
      fl.visible = show;
      if (show) {
        const s = 0.8 + Math.random() * 0.6 + (Math.abs(st.speedMph) / 3000) * 1.6;
        fl.scale.set(1, s, 1);
      }
    }
    shadow.position.set(st.pos.x, prevGY + 0.22, st.pos.z);
    shadow.rotation.z = -st.yaw;

    if (Math.abs(st.speedMph) > 15) {
      for (const p of this.npcPeople) {
        if (!p.alive) continue;
        if (st.pos.distanceTo(p.pos) < p.radius + 2.8) {
          this.damageNpcPerson(p, 200, 'Roadkill');
        }
      }
    }
    if (Math.abs(st.speedMph) > 25) {
      for (const c of this.npcCars) {
        if (!c.alive) continue;
        if (st.pos.distanceTo(c.pos) < c.radius + 2.8) {
          this.damageNpcCar(c, 200, 'Traffic Ram');
          if (impactSpeed > 500) {
            this.crashActiveCar(st.speedMph, 'traffic');
            return;
          }
          st.speedMph *= 0.82;
        }
      }
    }
    // Check high-speed crash against any other parked showroom/player car (> 500 MPH)
    if (impactSpeed > 500) {
      for (let i = 0; i < this.carStates.length; i++) {
        if (i === this.activeCarIndex) continue;
        if (st.pos.distanceTo(this.carStates[i].pos) < 4.6) {
          this.crashActiveCar(st.speedMph, 'car');
          return;
        }
      }
    }
    if (Math.abs(st.speedMph) > 60) {
      for (const t of this.world.targets) {
        if (!t.alive || t.kind === 'balloon') continue;
        if (st.pos.distanceTo(t.position) < t.radius + 3.2) {
          this.damageTarget(t, 200);
        }
      }
    }

    this.sound.updateEngine(true, Math.abs(st.speedMph) / Math.max(200, carDef.topSpeedMph), false);
  }

  private updateUnpilotedAircraft(dt: number) {
    for (let i = 0; i < this.aircraftStates.length; i++) {
      if (i === this.activeAircraftIndex) continue;
      const st = this.aircraftStates[i];
      if (st.grounded) continue;
      const rig = this.aircraftRigs[i];
      const def = AIRCRAFT[i];

      // Gravity accelerates abandoned aircraft downward into a dramatic smoking dive!
      st.velY = Math.max(-105, st.velY - 28 * dt);
      st.speedMph = THREE.MathUtils.damp(st.speedMph, Math.max(90, def.takeoffSpeedMph * 0.75), 0.3, dt);
      const speedUnits = st.speedMph * MPH_TO_WORLD_SPEED * 0.58;
      st.pos.x += Math.sin(st.yaw) * speedUnits * dt;
      st.pos.z += Math.cos(st.yaw) * speedUnits * dt;
      st.pos.y += st.velY * dt;

      // Positive pitch = nose DOWN in YXZ forward +Z convention
      st.pitch = THREE.MathUtils.damp(st.pitch, 0.72, 1.35, dt);
      st.roll = THREE.MathUtils.damp(st.roll, (i % 2 === 0 ? 1 : -1) * 0.65, 1.1, dt);
      st.yaw += (i % 2 === 0 ? 0.16 : -0.16) * dt;

      // Trail dark smoke while spiraling down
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

      if (rig.propeller) {
        rig.propeller.rotation.z += dt * (4 + Math.abs(st.speedMph) * 0.12);
      }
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

  private updateAircraft(dt: number) {
    if (this.activeAircraftIndex < 0) return;
    const def = AIRCRAFT[this.activeAircraftIndex];
    const st = this.aircraftStates[this.activeAircraftIndex];
    const rig = this.aircraftRigs[this.activeAircraftIndex];

    const throttle =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const turnInput =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0);
    const climbInput =
      (this.keys.has('Space') ? 1 : 0) -
      (this.keys.has('KeyZ') ? 1 : 0);

    const maxMph = def.topSpeedMph * (this.boostTimer > 0 ? 1.3 : 1);
    const isHeli = def.kind === 'helicopter';
    const gY = isHeli
      ? this.roofSurfaceAt(st.pos.x, st.pos.z, st.pos.y)
      : this.world.groundHeightAt(st.pos.x, st.pos.z);

    if (isHeli) {
      // Smooth VTOL Helicopter Flight: vertical liftoff from any helipad, hover, agile banking & rooftop landings!
      if (st.grounded) {
        st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 5, dt);
        st.pitch = THREE.MathUtils.damp(st.pitch, 0, 8, dt);
        st.roll = THREE.MathUtils.damp(st.roll, 0, 8, dt);
        st.pos.y = gY + 0.45;
        if (this.keys.has('Space')) {
          st.grounded = false;
          st.pos.y = gY + 1.8;
          this.sound.playJump();
          this.setKillFeed(`${def.name} Hovering!`);
        }
      } else {
        const heliAccel = 520 * (this.boostTimer > 0 ? 1.45 : 1);
        if (throttle > 0) st.speedMph = Math.min(maxMph, st.speedMph + heliAccel * dt);
        else if (throttle < 0) st.speedMph = Math.max(-200, st.speedMph - heliAccel * dt);
        else st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 1.55, dt);

        st.yaw += turnInput * 2.45 * dt;
        const targetPitch = throttle > 0 ? 0.22 : throttle < 0 ? -0.19 : 0;
        const targetRoll = -turnInput * 0.42;
        st.pitch = THREE.MathUtils.damp(st.pitch, targetPitch, 6.5, dt);
        st.roll = THREE.MathUtils.damp(st.roll, targetRoll, 6.5, dt);

        const moveUnits = st.speedMph * MPH_TO_WORLD_SPEED * 1.15;
        st.pos.x += Math.sin(st.yaw) * moveUnits * dt;
        st.pos.z += Math.cos(st.yaw) * moveUnits * dt;
        st.pos.y += climbInput * 72 * dt;

        const floorNow = this.roofSurfaceAt(st.pos.x, st.pos.z, st.pos.y);
        if (st.pos.y <= floorNow + 0.5 && climbInput <= 0) {
          st.pos.y = floorNow + 0.45;
          st.grounded = true;
          st.speedMph = 0;
          st.pitch = 0;
          st.roll = 0;
          this.setKillFeed(floorNow > 2 ? 'Helipad Landed!' : 'Touchdown!');
        }
        if (st.pos.y > 720) st.pos.y = 720;
      }
    } else if (st.grounded) {
      // Real runway run-up acceleration, braking & nose-wheel steering
      const groundAccel = Math.max(55, def.takeoffSpeedMph * 0.62) * (this.boostTimer > 0 ? 1.5 : 1);
      if (throttle > 0) {
        st.speedMph = Math.min(maxMph, st.speedMph + groundAccel * dt);
      } else if (throttle < 0) {
        st.speedMph = Math.max(-25, st.speedMph - 160 * dt);
      } else {
        st.speedMph = THREE.MathUtils.damp(st.speedMph, 0, 1.15, dt);
      }

      const steerFactor = Math.min(1, Math.abs(st.speedMph) / 35);
      st.yaw += turnInput * 0.95 * steerFactor * (st.speedMph >= 0 ? 1 : -1) * dt;
      st.roll = THREE.MathUtils.damp(st.roll, 0, 8, dt);

      const speedUnits = st.speedMph * MPH_TO_WORLD_SPEED * 0.72;
      st.pos.x += Math.sin(st.yaw) * speedUnits * dt;
      st.pos.z += Math.cos(st.yaw) * speedUnits * dt;
      st.pos.y = gY;

      // Require reaching takeoffSpeedMph before lifting off!
      if (st.speedMph >= def.takeoffSpeedMph) {
        if (this.keys.has('Space') || st.speedMph >= def.takeoffSpeedMph * 1.25) {
          st.grounded = false;
          st.pitch = -0.18;
          st.pos.y = gY + 1.8;
          this.sound.playJump();
          this.setKillFeed(`${def.name} Airborne!`);
        } else {
          st.pitch = THREE.MathUtils.damp(st.pitch, -0.05, 6, dt);
          if (this.killFeedTimer <= 0.1) {
            this.setKillFeed(`ROTATE! Hold Space to Lift Off`);
          }
        }
      } else {
        st.pitch = THREE.MathUtils.damp(st.pitch, 0, 8, dt);
        if (this.keys.has('Space') && this.killFeedTimer <= 0.1) {
          this.setKillFeed(`Need ${def.takeoffSpeedMph} MPH to take off (${Math.round(st.speedMph)} MPH)`);
        }
      }
    } else {
      // Airborne fixed-wing flight physics
      if (throttle > 0) st.speedMph = Math.min(maxMph, st.speedMph + 420 * dt);
      else if (throttle < 0) st.speedMph = Math.max(85, st.speedMph - 340 * dt);
      else st.speedMph = THREE.MathUtils.damp(st.speedMph, Math.max(def.takeoffSpeedMph * 1.05, st.speedMph), 0.25, dt);

      st.yaw += turnInput * 1.45 * dt;
      const targetRoll = -turnInput * 0.58;
      const targetPitch = -climbInput * 0.42;
      st.roll = THREE.MathUtils.damp(st.roll, targetRoll, 5, dt);
      st.pitch = THREE.MathUtils.damp(st.pitch, targetPitch, 5, dt);

      const speedUnits = st.speedMph * MPH_TO_WORLD_SPEED * 0.72;
      const fwd = _fwd.set(0, 0, 1).applyEuler(new THREE.Euler(st.pitch, st.yaw, 0, 'YXZ')).normalize();
      st.pos.addScaledVector(fwd, speedUnits * dt);
      st.pos.y += climbInput * 52 * dt;

      // Smooth touchdown landing when descending gently onto the runway/ground!
      if (st.pos.y <= gY + 0.15) {
        st.pos.y = gY;
        st.grounded = true;
        st.pitch = 0;
        st.roll = 0;
        this.setKillFeed('Touchdown!');
      }
      if (st.pos.y > 820) st.pos.y = 820;
    }

    // Solid collision with skyscrapers, hangars & control tower (skips cleanly when resting above roof!)
    const jetHitBuilding = this.resolveObstacles(st.pos, 6.0);
    if (jetHitBuilding && !isHeli) {
      this.spawnBurst(st.pos, 0xf97316, 10, 18);
      this.sound.playExplosion(0.65);
      this.screenShake = Math.max(this.screenShake, 0.7);
      st.speedMph = Math.max(0, st.speedMph * 0.5);
      this.setKillFeed('Building Impact!');
    }
    st.pos.x = THREE.MathUtils.clamp(st.pos.x, -WORLD_BOUND, WORLD_BOUND);
    st.pos.z = THREE.MathUtils.clamp(st.pos.z, -WORLD_BOUND, WORLD_BOUND);

    rig.root.position.copy(st.pos);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.set(st.pitch, st.yaw, st.roll);

    if (rig.propeller) {
      rig.propeller.rotation.z += dt * (6 + Math.abs(st.speedMph) * 0.25);
    }
    if (rig.mainRotor) {
      const rSpeed = st.grounded ? 5 : 22;
      rig.mainRotor.rotation.y += dt * rSpeed;
    }
    if (rig.mainRotorRear) {
      const rSpeed = st.grounded ? 5 : 22;
      rig.mainRotorRear.rotation.y -= dt * rSpeed;
    }
    if (rig.tailRotor) {
      rig.tailRotor.rotation.x += dt * (st.grounded ? 7 : 28);
    }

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
          st.pos.x + fwdX * 0.55 + shakeX * 0.12,
          st.pos.y + 2.02 + shakeY * 0.12,
          st.pos.z + fwdZ * 0.55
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
        const ratio = Math.min(1, Math.abs(st.speedMph) / 3000);
        targetFov = 74 + ratio * 38;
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
          _fwd.set(
            -Math.sin(this.camYaw) * cosP,
            -Math.sin(this.camPitch),
            -Math.cos(this.camYaw) * cosP
          );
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
        // Right-click over-the-shoulder ADS zoom (with dramatic scope zoom on Sniper Rifle!)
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
      _camTarget.copy(st.pos).add(_v2.set(0, 1.8, 0));
      const ratio = Math.min(1, Math.abs(st.speedMph) / 3000);
      dist = 12 + ratio * 4.5;
      height = 4.8 + ratio * 1.2;
      targetFov = 62 + ratio * 42;
    } else if (this.activeAircraftIndex >= 0) {
      const st = this.aircraftStates[this.activeAircraftIndex];
      _camTarget.copy(st.pos).add(_v2.set(0, 2.5, 0));
      dist = 28;
      height = 9.5;
      targetFov = 66 + (st.speedMph / 1600) * 18;
    }

    _camDesired.set(
      _camTarget.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * dist + shakeX,
      Math.max(1.2, _camTarget.y + Math.sin(this.camPitch) * dist + height * 0.45 + shakeY),
      _camTarget.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * dist
    );

    const lambda = this.mode === 'foot' && this.rightMouseDown ? 22 : this.mode === 'car' ? 14 : 9;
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

      // Homing missile steering (supports static targets, traffic cars, and pedestrians!)
      if (p.kind === 'missile' && p.targetId !== undefined) {
        let tgtPos: THREE.Vector3 | null = null;
        const stTgt = this.world.targets.find((t) => t.id === p.targetId && t.alive);
        if (stTgt) tgtPos = stTgt.position;
        else {
          const carTgt = this.npcCars.find((c) => c.id === p.targetId && c.alive);
          if (carTgt) tgtPos = carTgt.pos;
          else {
            const pedTgt = this.npcPeople.find((pe) => pe.id === p.targetId && pe.alive);
            if (pedTgt) tgtPos = pedTgt.pos;
          }
        }
        if (tgtPos) {
          const desired = _v1.subVectors(tgtPos, p.mesh.position).normalize().multiplyScalar(230);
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

      // Target collision check (static targets, traffic cars, and pedestrians)
      if (!explode && p.life > 0) {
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
      if (!explode && p.life > 0) {
        for (const c of this.npcCars) {
          if (!c.alive) continue;
          const dx = p.mesh.position.x - c.pos.x;
          const dy = p.mesh.position.y - (c.pos.y + 1.1);
          const dz = p.mesh.position.z - c.pos.z;
          if (dx * dx + dy * dy + dz * dz <= (c.radius + p.radius + 0.8) ** 2) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.damageNpcCar(c, p.damage);
              this.spawnBurst(p.mesh.position, p.color, 5, 8);
              p.life = 0;
            }
            break;
          }
        }
      }
      if (!explode && p.life > 0) {
        for (const pe of this.npcPeople) {
          if (!pe.alive) continue;
          const dx = p.mesh.position.x - pe.pos.x;
          const dy = p.mesh.position.y - (pe.pos.y + 1.25);
          const dz = p.mesh.position.z - pe.pos.z;
          if (dx * dx + dy * dy + dz * dz <= (pe.radius + p.radius + 0.9) ** 2) {
            if (p.kind === 'bomb' || p.kind === 'rpg' || p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'napalm' || p.kind === 'rocket' || p.kind === 'cluster') {
              explode = true;
            } else {
              this.damageNpcPerson(pe, p.damage);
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
      speedMph = moving ? (sprinting ? 22 : 11) : 0;
      maxSpeedMph = 30;
      altitudeFt = Math.max(0, Math.round(ap.y * 3.28));
    } else if (this.mode === 'car' && this.activeCarIndex >= 0) {
      speedMph = Math.round(Math.abs(this.carStates[this.activeCarIndex].speedMph));
      maxSpeedMph = CARS[this.activeCarIndex].topSpeedMph;
      altitudeFt = Math.max(0, Math.round(ap.y * 3.28));
    } else if (this.activeAircraftIndex >= 0) {
      const st = this.aircraftStates[this.activeAircraftIndex];
      speedMph = Math.round(st.speedMph);
      maxSpeedMph = AIRCRAFT[this.activeAircraftIndex].topSpeedMph;
      altitudeFt = Math.max(0, Math.round(st.pos.y * 10));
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
      damageFlash: this.damageFlash,
      killFeed: this.killFeed,
      muted: this.sound.muted,
      ammoNote: this.mode === 'aircraft' ? 'LMB/L/V Fire · B/G/N Bombs · M Missile' : 'LMB Fire · RMB Aim',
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
