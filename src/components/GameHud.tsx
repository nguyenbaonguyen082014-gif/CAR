import React, { useEffect, useState } from 'react';
import {
  Car,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  MapPin,
  Plane,
  Shield,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { AIRCRAFT, CARS, CHARACTERS, UTILITIES, WEAPONS, ZONES } from '../game/data';
import { DrawerTab, HudSnapshot, ZoneId } from '../game/types';

interface GameHudProps {
  hud: HudSnapshot;
  onStart: () => void;
  onTeleport: (z: ZoneId) => void;
  onSelectCharacter: (idx: number) => void;
  onSelectCar: (idx: number) => void;
  onSelectAircraft: (idx: number) => void;
  onEquipWeapon: (slot: number) => void;
  onCycleUtility: () => void;
  onTriggerUtility: () => void;
  onToggleVehicle: () => void;
  onAircraftAction: (action: 'cannon' | 'bomb' | 'missile' | 'cluster' | 'napalm' | 'rocket' | 'laser') => void;
  onToggleFirstPerson: () => void;
  onToggleMute: () => void;
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  onStart,
  onTeleport,
  onSelectCharacter,
  onSelectCar,
  onSelectAircraft,
  onEquipWeapon,
  onCycleUtility,
  onTriggerUtility,
  onToggleVehicle,
  onAircraftAction,
  onToggleFirstPerson,
  onToggleMute,
}) => {
  const [drawer, setDrawer] = useState<DrawerTab>('none');
  const [hudHidden, setHudHidden] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH') {
        setHudHidden((v) => !v);
      } else if (e.code === 'Escape') {
        setDrawer('none');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const currentZone = ZONES.find((z) => z.id === hud.zone) ?? ZONES[0];
  const activeUtil = UTILITIES[hud.activeUtilityIndex];
  const utilCd = hud.utilityCooldowns[hud.activeUtilityIndex] ?? 0;
  const activeCar = CARS[hud.selectedCarIndex];
  const activeChar = CHARACTERS[hud.selectedCharacterIndex];
  const activeJet = AIRCRAFT[hud.selectedAircraftIndex];
  const speedPct = Math.min(100, (hud.speedMph / Math.max(1, hud.maxSpeedMph)) * 100);

  // Start Overlay over live sunlit 3D scene
  if (!hud.started) {
    return (
      <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10 bg-gradient-to-t from-[#090e16]/85 via-transparent to-[#090e16]/45">
        <div className="flex items-center justify-between">
          <div className="pointer-events-auto">
            <h1
              className="text-3xl md:text-5xl font-bold tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Apex Proving Grounds
            </h1>
            <p className="mt-1 text-sm text-slate-200/90 max-w-xl">
              16 characters · 8 hypercars up to 3,000 mph · 5 connected zones · Flyable fighter jets · 9 weapons
            </p>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-2xl text-xs text-slate-200">
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2.5">
              <div className="font-semibold text-amber-400">Move & Camera</div>
              <div className="mt-0.5 text-slate-300">WASD · Ctrl Sprint · - 1st/3rd</div>
            </div>
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2.5">
              <div className="font-semibold text-sky-400">Vehicles & Jets</div>
              <div className="mt-0.5 text-slate-300">E Enter/Exit · C Car · X Jet</div>
            </div>
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2.5">
              <div className="font-semibold text-emerald-400">Weapons 1–9</div>
              <div className="mt-0.5 text-slate-300">Click Fire · RMB Aim · Shift/0 Util</div>
            </div>
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2.5">
              <div className="font-semibold text-rose-400">Air Combat</div>
              <div className="mt-0.5 text-slate-300">LMB/L/V · B/G/N Bombs · M Missile</div>
            </div>
          </div>

          <button
            onClick={onStart}
            className="pointer-events-auto cursor-pointer whitespace-nowrap shrink-0 rounded-lg bg-amber-500 hover:bg-amber-400 active:scale-[0.98] px-8 py-4 text-lg font-bold text-slate-950 transition-all shadow-lg"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Play Now
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
      {/* Red Impact / Crash Screen Flash */}
      {hud.damageFlash > 0.01 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            background: `radial-gradient(circle at center, transparent 35%, rgba(220,38,38,${Math.min(0.65, hud.damageFlash * 0.72)}) 100%)`,
          }}
        />
      )}
      {/* Center Crosshair / Right-Click ADS Aim / Sniper Scope Reticle */}
      {hud.mode === 'foot' && hud.isAiming && hud.activeWeaponSlot === 6 ? (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center">
          <div className="w-full h-full relative" style={{ background: 'radial-gradient(circle at center, transparent 190px, rgba(6,10,16,0.92) 260px)' }}>
            <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-black/85" />
            <div className="absolute top-1/2 left-0 right-0 h-[1.5px] -translate-y-1/2 bg-black/85" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[380px] h-[380px] rounded-full border-2 border-white/40" />
            <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full ${hud.hitMarkerTimer > 0 ? 'bg-amber-400' : 'bg-rose-500'}`} />
            <div className="absolute left-1/2 top-[calc(50%+36px)] -translate-x-1/2 w-5 h-[1.5px] bg-white/70" />
            <div className="absolute left-1/2 top-[calc(50%+72px)] -translate-x-1/2 w-8 h-[1.5px] bg-white/70" />
            <div className="absolute left-1/2 top-[calc(50%-36px)] -translate-x-1/2 w-5 h-[1.5px] bg-white/70" />
          </div>
        </div>
      ) : (hud.mode === 'foot' || hud.mode === 'aircraft') && (
        <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
          {hud.mode === 'foot' && hud.isAiming ? (
            <div className={`relative w-12 h-12 flex items-center justify-center transition-transform ${hud.hitMarkerTimer > 0 ? 'scale-115' : 'scale-100'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${hud.hitMarkerTimer > 0 ? 'bg-amber-400' : 'bg-cyan-300'}`} />
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[2px] h-3.5 bg-white/95" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[2px] h-3.5 bg-white/95" />
              <div className="absolute left-0 top-1/2 -translate-y-1/2 h-[2px] w-3.5 bg-white/95" />
              <div className="absolute right-0 top-1/2 -translate-y-1/2 h-[2px] w-3.5 bg-white/95" />
              <div className="absolute inset-2 rounded-full border border-cyan-300/60" />
            </div>
          ) : (
            <div className={`relative w-5 h-5 flex items-center justify-center transition-transform ${hud.hitMarkerTimer > 0 ? 'scale-125' : 'scale-100'}`}>
              <div className={`w-1.5 h-1.5 rounded-full ${hud.hitMarkerTimer > 0 ? 'bg-amber-400' : 'bg-white/85'}`} />
              <div className={`absolute w-5 h-[1.5px] ${hud.hitMarkerTimer > 0 ? 'bg-amber-400' : 'bg-white/45'}`} />
              <div className={`absolute h-5 w-[1.5px] ${hud.hitMarkerTimer > 0 ? 'bg-amber-400' : 'bg-white/45'}`} />
            </div>
          )}
        </div>
      )}

      {/* TOP BAR */}
      <div className="flex items-start justify-between gap-3 p-3 md:p-4">
        {/* Top-Left: Zone Title + 5 Teleport Buttons */}
        <div className="flex flex-col gap-2">
          <div className="pointer-events-auto flex items-center gap-3 rounded-lg bg-[#0c121b]/84 border border-white/15 px-3 py-2">
            <span
              className="text-sm font-bold tracking-wide text-white whitespace-nowrap"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {currentZone.name}
            </span>
            <span className="text-white/25">·</span>
            <span className="text-xs text-slate-300 whitespace-nowrap hidden sm:inline">
              {currentZone.subtitle}
            </span>
            <button
              onClick={() => setHudHidden((v) => !v)}
              className="ml-1 cursor-pointer text-xs text-slate-400 hover:text-white transition-colors whitespace-nowrap"
              title="Toggle HUD (H)"
            >
              {hudHidden ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
          </div>

          {!hudHidden && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg bg-[#0c121b]/84 border border-white/15 p-1">
              <MapPin className="w-3.5 h-3.5 text-amber-400 mx-1.5 shrink-0" />
              {ZONES.map((z) => {
                const active = z.id === hud.zone;
                return (
                  <button
                    key={z.id}
                    onClick={() => onTeleport(z.id)}
                    className={`cursor-pointer whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {z.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Top-Right: Score, HP & Garage / Character / Jet Selectors */}
        {!hudHidden && (
          <div className="flex flex-col items-end gap-2">
            <div className="pointer-events-auto flex items-center gap-3 rounded-lg bg-[#0c121b]/84 border border-white/15 px-3.5 py-2 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Score</span>
                <span className="font-mono tabular-nums font-bold text-amber-400 text-sm">
                  {hud.score.toLocaleString()}
                </span>
              </div>
              <span className="text-white/20">|</span>
              <div className="flex items-center gap-1.5">
                <Crosshair className="w-3.5 h-3.5 text-rose-400" />
                <span className="font-mono tabular-nums text-white">
                  {hud.targetsDestroyed}/{hud.targetsTotal}
                </span>
              </div>
              <span className="text-white/20 hidden sm:inline">|</span>
              <div className="hidden sm:flex items-center gap-1.5">
                <span className="text-slate-400">HP</span>
                <div className="w-16 h-2 rounded-sm bg-white/10 overflow-hidden">
                  <div
                    className={`h-full transition-all ${hud.shieldActive ? 'bg-cyan-400' : 'bg-emerald-400'}`}
                    style={{ width: `${(hud.hp / hud.maxHp) * 100}%` }}
                  />
                </div>
              </div>
              <button
                onClick={onToggleMute}
                className="cursor-pointer ml-1 text-slate-300 hover:text-white transition-colors"
                aria-label="Toggle Sound"
              >
                {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>

            <div className="pointer-events-auto flex items-center gap-1 rounded-lg bg-[#0c121b]/84 border border-white/15 p-1">
              <button
                onClick={() => setDrawer((d) => (d === 'characters' ? 'none' : 'characters'))}
                className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  drawer === 'characters' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Characters (16)</span>
              </button>
              <button
                onClick={() => setDrawer((d) => (d === 'cars' ? 'none' : 'cars'))}
                className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  drawer === 'cars' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Car className="w-3.5 h-3.5" />
                <span>Cars (8)</span>
              </button>
              <button
                onClick={() => setDrawer((d) => (d === 'aircraft' ? 'none' : 'aircraft'))}
                className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  drawer === 'aircraft' ? 'bg-sky-400 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Plane className="w-3.5 h-3.5" />
                <span>Air ({AIRCRAFT.length})</span>
              </button>
              <span className="w-px h-4 bg-white/15 mx-0.5" />
              <button
                onClick={onToggleFirstPerson}
                className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  hud.firstPerson ? 'bg-cyan-400 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                }`}
                title="Toggle 1st / 3rd Person View (-)"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{hud.firstPerson ? '1st (-)' : '3rd (-)'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Transient Event Toast / Interact Prompt */}
      <div className="flex flex-col items-center gap-2 pointer-events-none px-4">
        {hud.killFeed && (
          <div className="rounded-md bg-[#0c121b]/88 border border-amber-400/40 px-4 py-1.5 text-xs font-semibold text-amber-300">
            {hud.killFeed}
          </div>
        )}
        {hud.nearbyInteractPrompt && hud.mode === 'foot' && (
          <button
            onClick={onToggleVehicle}
            className="pointer-events-auto cursor-pointer rounded-md bg-amber-500 hover:bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-md"
          >
            {hud.nearbyInteractPrompt}
          </button>
        )}
      </div>

      {/* Selector Modal/Drawer above bottom dock */}
      {!hudHidden && drawer !== 'none' && (
        <div className="pointer-events-auto fixed bottom-[104px] left-1/2 -translate-x-1/2 w-[min(920px,95vw)] max-h-[48vh] overflow-y-auto hud-scroll rounded-xl bg-[#0c121b]/94 border border-white/15 p-4 shadow-2xl">
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
              {drawer === 'characters' && 'Select Character Model (16 Available)'}
              {drawer === 'cars' && 'Select Car Model (200 – 3,000 MPH)'}
              {drawer === 'aircraft' && `Airport Fleet — 8 Airplanes & 6 Helicopters (Rooftop Helipads)`}
            </div>
            <button
              onClick={() => setDrawer('none')}
              className="cursor-pointer text-xs text-slate-400 hover:text-white px-2 py-1 rounded hover:bg-white/10"
            >
              Close
            </button>
          </div>

          {drawer === 'characters' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CHARACTERS.map((ch, idx) => {
                const selected = idx === hud.selectedCharacterIndex;
                return (
                  <button
                    key={ch.id}
                    onClick={() => {
                      onSelectCharacter(idx);
                      setDrawer('none');
                    }}
                    className={`cursor-pointer flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? 'bg-amber-500/20 border-amber-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div
                      className="w-7 h-7 rounded-md shrink-0 border border-white/25"
                      style={{
                        background: `linear-gradient(135deg, ${hexToCss(ch.primary)} 55%, ${hexToCss(ch.accent)} 100%)`,
                      }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{ch.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{ch.role}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {drawer === 'cars' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {CARS.map((car, idx) => {
                const selected = idx === hud.selectedCarIndex && hud.mode === 'car';
                return (
                  <button
                    key={car.id}
                    onClick={() => {
                      onSelectCar(idx);
                      setDrawer('none');
                    }}
                    className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                      selected
                        ? 'bg-amber-500/20 border-amber-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="w-5 h-5 rounded-sm border border-white/25 shrink-0"
                        style={{ backgroundColor: hexToCss(car.primary) }}
                      />
                      <span
                        className="font-mono tabular-nums text-xs font-bold text-amber-400"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {car.topSpeedMph} MPH
                      </span>
                    </div>
                    <div className="mt-2 text-xs font-semibold truncate">{car.name}</div>
                    <div className="text-[11px] text-slate-400 capitalize">{car.style} class</div>
                  </button>
                );
              })}
            </div>
          )}

          {drawer === 'aircraft' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {AIRCRAFT.map((jet, idx) => {
                const selected = idx === hud.selectedAircraftIndex && hud.mode === 'aircraft';
                return (
                  <button
                    key={jet.id}
                    onClick={() => {
                      onSelectAircraft(idx);
                      setDrawer('none');
                    }}
                    className={`cursor-pointer flex items-center justify-between rounded-lg border p-3 text-left transition-colors ${
                      selected
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className="w-9 h-9 rounded-md flex items-center justify-center border border-white/20"
                        style={{ backgroundColor: hexToCss(jet.color) }}
                      >
                        <Plane className="w-5 h-5 text-white" />
                      </div>
                      <div>
                        <div className="text-xs font-bold flex items-center gap-1.5">
                          <span>{jet.name}</span>
                          {jet.kind === 'helicopter' && (
                            <span className="text-[10px] font-mono uppercase text-emerald-400">HELI · VTOL</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {jet.kind === 'helicopter'
                            ? 'VTOL Gunship · Miniguns · 8× Hydra Rockets · Twin Hellfires · Laser · Bombs'
                            : `Takeoff ${jet.takeoffSpeedMph} MPH · Cannon · Laser · Rockets · Bombs · Cluster · Napalm · Missiles`}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-xs font-bold text-sky-400">
                      {jet.topSpeedMph} MPH
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* BOTTOM HUD */}
      {!hudHidden && (
        <div className="flex items-end justify-between gap-3 p-3 md:p-4">
          {/* Bottom-Left: Active Mode & Minimal Keys */}
          <div className="hidden lg:flex flex-col gap-1.5 rounded-lg bg-[#0c121b]/84 border border-white/15 px-3 py-2 text-[11px] text-slate-300">
            <div className="flex items-center gap-2 text-white font-semibold">
              <span className="text-amber-400">
                {hud.mode === 'foot' ? activeChar.name : hud.mode === 'car' ? activeCar.name : activeJet.name}
              </span>
              {hud.boostActive && <span className="text-amber-300">· Boost</span>}
              {hud.shieldActive && (
                <span className="flex items-center gap-1 text-cyan-300">
                  <Shield className="w-3 h-3" /> Shield
                </span>
              )}
            </div>
            <div>
              {hud.mode === 'foot' &&
                (hud.parachuting
                  ? 'PARACHUTE OPEN · WASD Glide & Steer · Space Cut Chute · LMB Fire'
                  : hud.freefalling
                  ? 'FREEFALLING · Space Open Parachute · WASD Drift'
                  : 'WASD Move · Ctrl Sprint · Space Jump · RMB Aim · - 1st/3rd · Shift/0 Util · E Vehicle')}
              {hud.mode === 'car' && 'WASD Drive · Space Hop · Click Look · - 1st/3rd · E Exit · C Respawn'}
              {hud.mode === 'aircraft' &&
                (hud.aircraftIsHelicopter
                  ? hud.aircraftGrounded
                    ? 'VTOL GUNSHIP · Hold Space to Lift Off! · Armed with Miniguns, Rockets & Hellfires'
                    : 'HELI GUNSHIP · W/S Speed · A/D Turn · Space/Z Alt · LMB/L/V/M Fire · B/G/N Bombs · E Bail Out'
                  : hud.aircraftGrounded
                  ? hud.speedMph >= hud.aircraftTakeoffMph
                    ? 'READY TO ROTATE · Hold Space to Lift Off! · A/D Steer · S Brake'
                    : `RUN-UP (${hud.speedMph}/${hud.aircraftTakeoffMph} MPH) · Hold W down the runway to take off`
                  : 'WASD Fly · Space/Z Alt · LMB/L/V Fire · B/G/N Bombs · M Missile · E Bail Out (Chute)')}
            </div>
          </div>

          {/* Bottom-Center: Weapons 1–9 + Shift-cycled Utility Slot (OR Aircraft Weapons!) */}
          <div className="pointer-events-auto flex flex-col sm:flex-row items-center gap-2 mx-auto">
            {hud.mode === 'aircraft' ? (
              <div className="flex items-center gap-1 rounded-xl bg-[#0c121b]/88 border border-white/15 p-1 max-w-[94vw] overflow-x-auto hud-scroll">
                <button
                  onClick={() => onAircraftAction('cannon')}
                  className="cursor-pointer rounded-lg bg-amber-500/20 border border-amber-400/50 hover:bg-amber-500/35 px-2.5 py-2 text-[11px] font-bold text-amber-300 whitespace-nowrap shrink-0"
                >
                  {hud.aircraftIsHelicopter ? 'LMB Minigun' : 'LMB Cannon'}
                </button>
                <button
                  onClick={() => onAircraftAction('laser')}
                  className="cursor-pointer rounded-lg bg-cyan-500/20 border border-cyan-400/50 hover:bg-cyan-500/35 px-2.5 py-2 text-[11px] font-bold text-cyan-300 whitespace-nowrap shrink-0"
                >
                  L Laser {hud.laserCooldown > 0 ? `${hud.laserCooldown.toFixed(1)}s` : ''}
                </button>
                <button
                  onClick={() => onAircraftAction('rocket')}
                  className="cursor-pointer rounded-lg bg-orange-500/20 border border-orange-400/50 hover:bg-orange-500/35 px-2.5 py-2 text-[11px] font-bold text-orange-300 whitespace-nowrap shrink-0"
                >
                  {hud.aircraftIsHelicopter ? 'V 8× Hydra' : 'V Rockets'} {hud.rocketCooldown > 0 ? `${hud.rocketCooldown.toFixed(1)}s` : ''}
                </button>
                <button
                  onClick={() => onAircraftAction('bomb')}
                  className="cursor-pointer rounded-lg bg-rose-500/20 border border-rose-400/50 hover:bg-rose-500/35 px-2.5 py-2 text-[11px] font-bold text-rose-300 whitespace-nowrap shrink-0"
                >
                  B Bomb {hud.bombCooldown > 0 ? `${hud.bombCooldown.toFixed(1)}s` : ''}
                </button>
                <button
                  onClick={() => onAircraftAction('cluster')}
                  className="cursor-pointer rounded-lg bg-lime-500/20 border border-lime-400/50 hover:bg-lime-500/35 px-2.5 py-2 text-[11px] font-bold text-lime-300 whitespace-nowrap shrink-0"
                >
                  G Cluster {hud.clusterCooldown > 0 ? `${hud.clusterCooldown.toFixed(1)}s` : ''}
                </button>
                <button
                  onClick={() => onAircraftAction('napalm')}
                  className="cursor-pointer rounded-lg bg-red-500/25 border border-red-400/60 hover:bg-red-500/40 px-2.5 py-2 text-[11px] font-bold text-red-200 whitespace-nowrap shrink-0"
                >
                  N Napalm {hud.napalmCooldown > 0 ? `${hud.napalmCooldown.toFixed(1)}s` : ''}
                </button>
                <button
                  onClick={() => onAircraftAction('missile')}
                  className="cursor-pointer rounded-lg bg-sky-500/20 border border-sky-400/50 hover:bg-sky-500/35 px-2.5 py-2 text-[11px] font-bold text-sky-300 whitespace-nowrap shrink-0"
                >
                  {hud.aircraftIsHelicopter ? 'M 2× Hellfire' : 'M Missile'} {hud.missileCooldown > 0 ? `${hud.missileCooldown.toFixed(1)}s` : ''}
                </button>
                <button
                  onClick={onToggleVehicle}
                  className="cursor-pointer rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-2 text-[11px] font-semibold text-white whitespace-nowrap shrink-0"
                >
                  E Bail Out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 rounded-xl bg-[#0c121b]/88 border border-white/15 p-1 max-w-[94vw] overflow-x-auto hud-scroll">
                {WEAPONS.map((w) => {
                  const active = w.slot === hud.activeWeaponSlot;
                  return (
                    <button
                      key={w.id}
                      onClick={() => onEquipWeapon(w.slot)}
                      className={`cursor-pointer flex flex-col items-center justify-center rounded-lg px-2 py-1.5 min-w-[48px] transition-colors shrink-0 ${
                        active
                          ? 'bg-amber-500 text-slate-950 font-bold'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                      title={w.name}
                    >
                      <span className="font-mono text-[10px] leading-none opacity-80">{w.slot}</span>
                      <span className="text-[11px] leading-tight mt-0.5 whitespace-nowrap">{w.shortName}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Utility Selector (Cycle with Shift, Activate with 0 or Click) */}
            <div className="flex items-center gap-1 rounded-xl bg-[#0c121b]/88 border border-white/15 p-1 shrink-0">
              <button
                onClick={onCycleUtility}
                className="cursor-pointer rounded-lg px-2 py-1.5 text-[10px] font-mono text-slate-300 hover:text-white hover:bg-white/10 whitespace-nowrap"
                title="Cycle Utility (Shift)"
              >
                Shift ↻
              </button>
              <button
                onClick={onTriggerUtility}
                className={`cursor-pointer flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  utilCd > 0
                    ? 'bg-white/5 text-slate-400'
                    : 'bg-cyan-500/25 border border-cyan-400/60 text-cyan-200 hover:bg-cyan-500/40'
                }`}
                title={activeUtil.description}
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{activeUtil.shortName}</span>
                <span className="font-mono text-[10px] opacity-80">
                  {utilCd > 0 ? `${Math.ceil(utilCd)}s` : '0'}
                </span>
              </button>
            </div>
          </div>

          {/* Bottom-Right: Angular Speedometer (0–3000 MPH) */}
          <div className="rounded-xl bg-[#0c121b]/88 border border-white/15 px-4 py-2.5 min-w-[144px] text-right shrink-0">
            <div className="flex items-baseline justify-end gap-1.5">
              <span
                className="font-mono tabular-nums text-3xl font-bold leading-none text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {hud.speedMph}
              </span>
              <span className="text-[11px] font-semibold text-amber-400">MPH</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full rounded-sm bg-white/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-75 ${
                  hud.speedMph >= 2000
                    ? 'bg-cyan-400'
                    : hud.speedMph >= 1000
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
                }`}
                style={{ width: `${speedPct}%` }}
              />
            </div>
            <div className="mt-1 text-[10px] font-mono tabular-nums text-slate-400">
              {hud.mode === 'aircraft'
                ? hud.aircraftIsHelicopter
                  ? hud.aircraftGrounded
                    ? 'VTOL · HOLD SPACE'
                    : `HELI ALT ${hud.altitudeFt} FT · MAX ${hud.maxSpeedMph}`
                  : hud.aircraftGrounded
                  ? hud.speedMph >= hud.aircraftTakeoffMph
                    ? 'HOLD SPACE TO LIFT OFF'
                    : `TAKEOFF AT ${hud.aircraftTakeoffMph} MPH`
                  : `ALT ${hud.altitudeFt} FT · MAX ${hud.maxSpeedMph}`
                : hud.mode === 'car'
                ? `MAX ${hud.maxSpeedMph} MPH`
                : hud.parachuting
                ? `CHUTE · ALT ${hud.altitudeFt} FT`
                : hud.freefalling
                ? `FREEFALL · ALT ${hud.altitudeFt} FT`
                : hud.isSprinting
                ? 'SPRINT (CTRL)'
                : 'ON FOOT'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
