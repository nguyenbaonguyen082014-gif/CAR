import { useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { GameEngine } from './game/engine';
import { HudSnapshot } from './game/types';
import { UTILITIES } from './game/data';

const INITIAL_HUD: HudSnapshot = {
  started: false,
  mode: 'foot',
  zone: 'freeway',
  speedMph: 0,
  maxSpeedMph: 30,
  altitudeFt: 0,
  headingDeg: 180,
  hp: 100,
  maxHp: 100,
  shieldActive: false,
  boostActive: false,
  score: 0,
  targetsDestroyed: 0,
  targetsTotal: 30,
  activeWeaponSlot: 1,
  activeUtilityIndex: 0,
  utilityCooldowns: UTILITIES.map(() => 0),
  selectedCharacterIndex: 0,
  selectedCarIndex: 2,
  selectedAircraftIndex: 0,
  nearbyInteractPrompt: null,
  hitMarkerTimer: 0,
  bombCooldown: 0,
  missileCooldown: 0,
  clusterCooldown: 0,
  napalmCooldown: 0,
  rocketCooldown: 0,
  laserCooldown: 0,
  aircraftGrounded: true,
  aircraftTakeoffMph: 185,
  aircraftIsHelicopter: false,
  parachuting: false,
  freefalling: false,
  isSprinting: false,
  isAiming: false,
  firstPerson: false,
  damageFlash: 0,
  killFeed: null,
  muted: false,
  ammoNote: 'LMB / F Fire',
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new GameEngine(el, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0b1017]">
      <div ref={mountRef} className="w-full h-full" />
      <GameHud
        hud={hud}
        onStart={() => engineRef.current?.startGame()}
        onTeleport={(z) => engineRef.current?.teleportToZone(z)}
        onSelectCharacter={(i) => engineRef.current?.selectCharacter(i)}
        onSelectCar={(i) => engineRef.current?.selectCar(i, true)}
        onSelectAircraft={(i) => engineRef.current?.summonAndEnterAircraft(i)}
        onEquipWeapon={(slot) => engineRef.current?.equipWeapon(slot)}
        onCycleUtility={() => engineRef.current?.cycleUtility(1)}
        onTriggerUtility={() => engineRef.current?.triggerUtility()}
        onToggleVehicle={() => engineRef.current?.toggleEnterExitVehicle()}
        onAircraftAction={(a) => engineRef.current?.triggerAircraftAction(a)}
        onToggleFirstPerson={() => engineRef.current?.toggleFirstPerson()}
        onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
      />
    </div>
  );
}
