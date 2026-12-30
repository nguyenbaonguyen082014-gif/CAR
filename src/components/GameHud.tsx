import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bike,
  Car,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Crown,
  Eye,
  Flame,
  LogOut,
  MapPin,
  Plane,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Ship,
  Skull,
  Star,
  Swords,
  User as UserIcon,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { AIRCRAFT, AMUSEMENT_CENTER, AMUSEMENT_RADIUS, AMUSEMENT_UX, AMUSEMENT_UZ, BOATS, CARS, CHARACTERS, LOBBY_ROOMS, MOTORBIKES, UTILITIES, WEAPONS, ZONES } from '../game/data';
import { DrawerTab, HudSnapshot, MultiplayerMode, MultiplayerSnapshot, PropDisguiseKind, ZoneId } from '../game/types';

interface GameHudProps {
  hud: HudSnapshot;
  onStart: () => void;
  onTeleport: (z: ZoneId) => void;
  onSelectCharacter: (idx: number) => void;
  onSelectCar: (idx: number) => void;
  onSelectBike: (idx: number) => void;
  onSelectBoat: (idx: number) => void;
  onSelectAircraft: (idx: number) => void;
  onEquipWeapon: (slot: number) => void;
  onCycleUtility: () => void;
  onTriggerUtility: () => void;
  onToggleVehicle: () => void;
  onAircraftAction: (action: 'cannon' | 'bomb' | 'missile' | 'cluster' | 'napalm' | 'rocket' | 'laser') => void;
  onToggleFirstPerson: () => void;
  onToggleMute: () => void;
  onRespawn: (atHub?: boolean) => void;
  onSkipDeathAnim: () => void;
  username: string;
  onSignOut: () => void;
  multiplayer: MultiplayerSnapshot;
  onToggleMultiplayer: () => void;
  onStartSingleplayer: (zone: ZoneId) => void;
  onSelectMultiplayerMode: (mode: MultiplayerMode) => void;
  onJoinFfaMap: (zone: ZoneId) => void;
  onStartLobbyMatch: () => void;
  onLeaveLobby: () => void;
  onCreateTeam: (name: string) => void;
  onLeaveTeam: () => void;
  onRespondTeamInvite: (teamId: string, accept: boolean) => void;
  onTeleportToTeammate: (targetId: string) => void;
  onDismissAttackAlert: (alertId: string) => void;
  onCycleSpectate: () => void;
  onSelectProp: (prop: PropDisguiseKind | 'human') => void;
  onPropMenuToggle: (open: boolean) => void;
}

type StartMenuStep = 'root' | 'sp_map' | 'mp_modes' | 'ffa_map' | 'mp_lobby';

const MP_MENU_MODES: Array<{
  id: MultiplayerMode;
  name: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
  color: string;
}> = [
  { id: 'foa', name: 'FFA', desc: 'Free-for-all · each map is its own server', icon: Flame, color: 'text-amber-400' },
  { id: 'battle_royale', name: 'Battle Royale', desc: 'Shrinking storm circle · lobby match', icon: ShieldAlert, color: 'text-purple-400' },
  { id: 'last_man_standing', name: 'Last Man Standing', desc: '1 life · lobby match', icon: Crown, color: 'text-emerald-400' },
  { id: 'sniper_wars', name: 'Sniper Wars', desc: 'Snipers only · lobby match', icon: Crosshair, color: 'text-sky-400' },
  { id: 'prop_hunt', name: 'Prop Hunt', desc: '2m hide · 5m search · H for props', icon: Eye, color: 'text-rose-400' },
  { id: 'infection', name: 'Infection', desc: '1 infected vs server · survive 5:00', icon: Skull, color: 'text-lime-400' },
];

const PROP_CHOICES: Array<{ id: PropDisguiseKind; label: string; desc: string }> = [
  { id: 'crate', label: 'Crate', desc: 'Wooden cargo box' },
  { id: 'barrel', label: 'Barrel', desc: 'Red oil drum' },
  { id: 'rock', label: 'Rock', desc: 'Gray boulder' },
  { id: 'tree', label: 'Tree', desc: 'Pine tree' },
  { id: 'cone', label: 'Cone', desc: 'Orange traffic cone' },
  { id: 'car_prop', label: 'Parked Car', desc: 'Blue compact sedan' },
];

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  onStart,
  onTeleport,
  onSelectCharacter,
  onSelectCar,
  onSelectBike,
  onSelectBoat,
  onSelectAircraft,
  onEquipWeapon,
  onCycleUtility,
  onTriggerUtility,
  onToggleVehicle,
  onAircraftAction,
  onToggleFirstPerson,
  onToggleMute,
  onRespawn,
  onSkipDeathAnim,
  username,
  onSignOut,
  multiplayer,
  onToggleMultiplayer,
  onStartSingleplayer,
  onSelectMultiplayerMode,
  onJoinFfaMap,
  onStartLobbyMatch,
  onLeaveLobby,
  onCreateTeam,
  onLeaveTeam,
  onRespondTeamInvite,
  onTeleportToTeammate,
  onDismissAttackAlert,
  onCycleSpectate,
  onSelectProp,
  onPropMenuToggle,
}) => {
  const [drawer, setDrawer] = useState<DrawerTab>('none');
  const [hudHidden, setHudHidden] = useState(false);
  const [propMenuOpen, setPropMenuOpen] = useState(false);
  const [menuStep, setMenuStep] = useState<StartMenuStep>('root');
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [teamNameDraft, setTeamNameDraft] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasActiveTimers = multiplayer.pvpLockUntil > nowMs || multiplayer.attackAlerts.length > 0;
  useEffect(() => {
    if (!hasActiveTimers) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [hasActiveTimers, multiplayer.pvpLockUntil, multiplayer.attackAlerts.length]);

  const pvpLockSec = Math.max(0, Math.ceil((multiplayer.pvpLockUntil - nowMs) / 1000));

  useEffect(() => {
    // Keep lobby step in sync if server places us into a non-FFA lobby before match start
    if (!hud.started && multiplayer.inMatch && multiplayer.mode !== 'foa' && multiplayer.status === 'lobby') {
      setMenuStep('mp_lobby');
    }
  }, [hud.started, multiplayer.inMatch, multiplayer.mode, multiplayer.status]);

  useEffect(() => {
    if (!hud.vehiclesEnabled && (drawer === 'cars' || drawer === 'bikes' || drawer === 'boats' || drawer === 'aircraft')) {
      setDrawer('none');
    }
  }, [hud.vehiclesEnabled, drawer]);

  const isPropHuntHider =
    multiplayer.inMatch &&
    multiplayer.mode === 'prop_hunt' &&
    multiplayer.status === 'active' &&
    multiplayer.myRole === 'prop' &&
    !hud.dead;

  useEffect(() => {
    if (!isPropHuntHider && propMenuOpen) {
      setPropMenuOpen(false);
    }
  }, [isPropHuntHider, propMenuOpen]);

  useEffect(() => {
    onPropMenuToggle(propMenuOpen);
  }, [propMenuOpen, onPropMenuToggle]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH') {
        if (isPropHuntHider) {
          e.preventDefault();
          setPropMenuOpen((v) => !v);
        } else {
          setHudHidden((v) => !v);
        }
      } else if (e.code === 'Escape') {
        setDrawer('none');
        setPropMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPropHuntHider]);

  const currentZone = ZONES.find((z) => z.id === hud.zone) ?? ZONES[0];
  const activeUtil = UTILITIES[hud.activeUtilityIndex];
  const utilCd = hud.utilityCooldowns[hud.activeUtilityIndex] ?? 0;
  const activeCar = CARS[hud.selectedCarIndex];
  const activeBike = MOTORBIKES[hud.selectedBikeIndex];
  const activeBoat = BOATS[hud.selectedBoatIndex];
  const activeChar = CHARACTERS[hud.selectedCharacterIndex];
  const activeJet = AIRCRAFT[hud.selectedAircraftIndex];
  const speedPct = Math.min(100, (hud.speedMph / Math.max(1, hud.maxSpeedMph)) * 100);

  // Start Overlay over live sunlit 3D scene
  if (!hud.started) {
    const ffaTotalPlayers = ZONES.reduce((sum, z) => sum + (multiplayer.counts[`foa:${z.id}`] ?? 0), 0);
    const activeLobbyMode = MP_MENU_MODES.find((m) => m.id === multiplayer.mode) ?? MP_MENU_MODES[1];
    const modeCountFor = (modeId: MultiplayerMode) => {
      if (modeId === 'foa') return ffaTotalPlayers;
      return multiplayer.counts[`${modeId}:lobby`] ?? 0;
    };

    return (
      <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10 bg-gradient-to-r from-[#090e16]/88 via-[#090e16]/35 to-transparent">
        {/* Header Row */}
        <div className="flex items-start justify-between gap-4">
          <div className="pointer-events-auto">
            <h1
              className="text-3xl md:text-5xl font-bold tracking-tight text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Apex Proving Grounds
            </h1>
            <p className="mt-1 text-sm text-slate-200/90 max-w-xl">
              9 ocean-ringed islands · 8 hypercars · 10 motorbikes · 5 boats · 5 multiplayer modes
            </p>
          </div>
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg bg-[#0c121b]/88 border border-white/15 px-3 py-2 text-xs">
            <span className="font-semibold text-amber-300 truncate max-w-[140px]">{username}</span>
            <button
              onClick={onSignOut}
              className="cursor-pointer inline-flex items-center gap-1 text-slate-300 hover:text-rose-400 transition-colors"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        {/* Left-Aligned Menu / Map Server Picker / Multiplayer Lobby */}
        <div className="pointer-events-auto my-auto py-4 max-w-md w-full">
          {menuStep === 'root' && (
            <div className="flex flex-col gap-3 max-w-xs">
              <button
                onClick={() => setMenuStep('sp_map')}
                className="cursor-pointer flex items-center justify-between gap-3 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] px-6 py-4 text-left text-lg font-bold text-slate-950 transition-all shadow-lg"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <span className="flex items-center gap-3">
                  <UserIcon className="w-5 h-5" />
                  Singleplayer
                </span>
                <span className="text-xs font-semibold opacity-80">9 Maps</span>
              </button>
              <button
                onClick={() => setMenuStep('mp_modes')}
                className="cursor-pointer flex items-center justify-between gap-3 rounded-xl border border-white/25 bg-[#0c121b]/90 hover:bg-[#162030]/95 active:scale-[0.98] px-6 py-4 text-left text-lg font-bold text-white transition-all shadow-lg"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <span className="flex items-center gap-3">
                  <Swords className="w-5 h-5 text-amber-400" />
                  Multiplayer
                </span>
                <span className="text-xs font-semibold text-amber-300">5 Modes</span>
              </button>
            </div>
          )}

          {menuStep === 'sp_map' && (
            <div className="rounded-2xl border border-white/15 bg-[#0c121b]/94 p-4 shadow-2xl">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-base font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
                    Choose a Map
                  </h2>
                  <p className="text-[11px] text-slate-400">Singleplayer · pick where to spawn</p>
                </div>
                <button
                  onClick={() => setMenuStep('root')}
                  className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[52vh] overflow-y-auto hud-scroll pr-0.5">
                {ZONES.map((z) => (
                  <button
                    key={z.id}
                    onClick={() => onStartSingleplayer(z.id)}
                    className="cursor-pointer flex items-start gap-2.5 rounded-lg border border-white/10 bg-white/5 hover:border-amber-400 hover:bg-amber-500/18 px-3 py-2.5 text-left transition-colors"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                      style={{ backgroundColor: z.accent }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{z.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{z.subtitle}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {menuStep === 'mp_modes' && (
            <div className="rounded-2xl border border-white/15 bg-[#0c121b]/94 p-4 shadow-2xl">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-base font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
                    Choose a Game
                  </h2>
                  <p className="text-[11px] text-slate-400">Multiplayer · join a lobby or FFA map server</p>
                </div>
                <button
                  onClick={() => setMenuStep('root')}
                  className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
              </div>
              <div className="flex flex-col gap-2">
                {MP_MENU_MODES.map((m) => {
                  const Icon = m.icon;
                  const count = modeCountFor(m.id);
                  return (
                    <button
                      key={m.id}
                      onClick={() => {
                        if (m.id === 'foa') {
                          setMenuStep('ffa_map');
                        } else {
                          onSelectMultiplayerMode(m.id);
                          setMenuStep('mp_lobby');
                        }
                      }}
                      className="cursor-pointer flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/5 hover:border-amber-400 hover:bg-amber-500/18 px-3.5 py-2.5 text-left transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${m.color}`} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white">{m.name}</div>
                          <div className="text-[11px] text-slate-400 truncate">{m.desc}</div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono tabular-nums text-[10px] text-slate-300 bg-white/5 border border-white/10 rounded px-2 py-0.5">
                        {count} online
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {menuStep === 'ffa_map' && (
            <div className="rounded-2xl border border-white/15 bg-[#0c121b]/94 p-4 shadow-2xl">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-base font-bold text-white" style={{ fontFamily: 'var(--font-display)' }}>
                    FFA Map Servers
                  </h2>
                  <p className="text-[11px] text-slate-400">Everyone who picks the same map joins the same server</p>
                </div>
                <button
                  onClick={() => setMenuStep('mp_modes')}
                  className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[52vh] overflow-y-auto hud-scroll pr-0.5">
                {ZONES.map((z) => {
                  const count = multiplayer.counts[`foa:${z.id}`] ?? 0;
                  return (
                    <button
                      key={z.id}
                      onClick={() => onJoinFfaMap(z.id)}
                      className="cursor-pointer flex flex-col gap-1 rounded-lg border border-white/10 bg-white/5 hover:border-amber-400 hover:bg-amber-500/18 px-3 py-2.5 text-left transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: z.accent }}
                          />
                          <span className="text-xs font-bold text-white truncate">{z.name}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-emerald-300 shrink-0">
                          {count}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{z.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {menuStep === 'mp_lobby' && (
            <div className="rounded-2xl border border-white/15 bg-[#0c121b]/95 p-4 shadow-2xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}>
                    <Users className="w-4 h-4 text-amber-400" />
                    {activeLobbyMode.name} Lobby
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {multiplayer.players.length} player{multiplayer.players.length === 1 ? '' : 's'} waiting · starts for everyone together
                  </p>
                </div>
                <button
                  onClick={() => {
                    onLeaveLobby();
                    setMenuStep('mp_modes');
                  }}
                  className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Leave
                </button>
              </div>

              <div className="rounded-lg border border-white/10 bg-white/5 max-h-48 overflow-y-auto hud-scroll divide-y divide-white/5">
                {multiplayer.players.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-slate-400">
                    Connecting to {activeLobbyMode.name} lobby...
                  </div>
                ) : (
                  multiplayer.players.map((p) => (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between px-3 py-2 text-xs ${
                        p.id === multiplayer.myId ? 'bg-amber-500/12' : ''
                      }`}
                    >
                      <span className="flex items-center gap-2 text-white font-medium truncate">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                        {p.username}
                        {p.id === multiplayer.myId && (
                          <span className="text-[10px] text-amber-300">(you)</span>
                        )}
                      </span>
                      <span className="text-[10px] uppercase tracking-wide text-slate-400">Ready</span>
                    </div>
                  ))
                )}
              </div>

              <button
                onClick={onStartLobbyMatch}
                disabled={!multiplayer.inMatch || multiplayer.players.length < 3}
                className="w-full cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 py-3 text-sm font-bold text-slate-950 transition-colors"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <Play className="w-4 h-4" />
                {multiplayer.players.length < 3
                  ? `Need 3 Players (${multiplayer.players.length}/3)`
                  : `Start Match (${multiplayer.players.length})`}
              </button>
            </div>
          )}
        </div>

        {/* Compact Controls Row */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-w-2xl text-xs text-slate-200">
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2">
              <div className="font-semibold text-amber-400">Move & Camera</div>
              <div className="mt-0.5 text-slate-300">WASD · Ctrl Sprint · - 1st/3rd</div>
            </div>
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2">
              <div className="font-semibold text-sky-400">Land, Sea & Air</div>
              <div className="mt-0.5 text-slate-300">E Enter · C Car · K Bike · U Boat · X Air</div>
            </div>
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2">
              <div className="font-semibold text-emerald-400">Weapons 1–9</div>
              <div className="mt-0.5 text-slate-300">Click Fire · RMB Aim · Shift/0 Util</div>
            </div>
            <div className="rounded-lg bg-[#0d121b]/82 border border-white/15 px-3 py-2">
              <div className="font-semibold text-rose-400">Air Combat</div>
              <div className="mt-0.5 text-slate-300">LMB/L/V · B/G/N Bombs · M Missile</div>
            </div>
          </div>
          {/* Keep onStart referenced cleanly for fallback compatibility */}
          <button onClick={onStart} className="hidden" aria-hidden="true" tabIndex={-1} />
        </div>
      </div>
    );
  }

  // Prop Hunt Seeker holding overlay during the 2-minute hiding phase
  if (
    hud.inLobby &&
    multiplayer.inMatch &&
    multiplayer.mode === 'prop_hunt' &&
    multiplayer.status === 'active' &&
    multiplayer.myRole === 'hunter' &&
    multiplayer.propHuntPhase === 'hiding'
  ) {
    const mins = Math.floor(multiplayer.roundTimer / 60);
    const secs = String(multiplayer.roundTimer % 60).padStart(2, '0');
    return (
      <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center p-6">
        <div className="pointer-events-auto rounded-2xl border border-rose-400/55 bg-[#0c121b]/92 px-8 py-6 text-center shadow-2xl max-w-md">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-rose-400">
            <Eye className="w-4 h-4" />
            Prop Hunt · Seeker Holding
          </div>
          <h2
            className="mt-2 text-2xl font-bold text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Hiders Are Hiding
          </h2>
          <p className="mt-2 text-sm text-slate-300">
            You will be released onto the map with vehicles, guns, and utilities in:
          </p>
          <div className="mt-3 font-mono text-4xl font-black tabular-nums text-amber-300">
            {mins}:{secs}
          </div>
        </div>
      </div>
    );
  }

  // Live 3D off-map waiting lobby room overlay (player can walk, jump & look around inside the room)
  if (hud.inLobby && hud.lobbyMode) {
    const lobbyDef = LOBBY_ROOMS[hud.lobbyMode] ?? LOBBY_ROOMS.battle_royale;
    const activeLobbyMode = MP_MENU_MODES.find((m) => m.id === hud.lobbyMode) ?? MP_MENU_MODES[1];
    return (
      <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="pointer-events-auto w-full max-w-xs rounded-2xl border border-white/15 bg-[#0c121b]/88 p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2
                  className="text-base font-bold text-white flex items-center gap-2 truncate"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  <Users className="w-4 h-4 shrink-0" style={{ color: lobbyDef.accentHex }} />
                  {activeLobbyMode.name} Lobby
                </h2>
                <p className="text-[11px] text-slate-400">
                  {multiplayer.players.length} player{multiplayer.players.length === 1 ? '' : 's'} waiting · Off-map room
                </p>
              </div>
              <button
                onClick={() => {
                  onLeaveLobby();
                  setMenuStep('mp_modes');
                }}
                className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1.5 text-xs text-slate-200 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Leave
              </button>
            </div>

            <div className="rounded-lg border border-white/10 bg-white/5 max-h-44 overflow-y-auto hud-scroll divide-y divide-white/5">
              {multiplayer.players.length === 0 ? (
                <div className="px-3 py-3 text-center text-xs text-slate-400">
                  Connecting to {activeLobbyMode.name} lobby...
                </div>
              ) : (
                multiplayer.players.map((p) => (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between px-3 py-1.5 text-xs ${
                      p.id === multiplayer.myId ? 'bg-amber-500/12' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2 text-white font-medium truncate">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                      {p.username}
                      {p.id === multiplayer.myId && <span className="text-[10px] text-amber-300">(you)</span>}
                    </span>
                    <span className="text-[10px] uppercase tracking-wide text-emerald-300">Ready</span>
                  </div>
                ))
              )}
            </div>

            <button
              onClick={onStartLobbyMatch}
              disabled={!multiplayer.inMatch || multiplayer.players.length < 3}
              className="w-full cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 py-2.5 text-sm font-bold text-slate-950 transition-colors"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <Play className="w-4 h-4" />
              {multiplayer.players.length < 3
                ? `Need 3 Players (${multiplayer.players.length}/3)`
                : `Start Match (${multiplayer.players.length})`}
            </button>
          </div>

          <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg bg-[#0c121b]/82 border border-white/15 px-3 py-2 text-xs">
            <span className="font-semibold text-amber-300 truncate max-w-[140px]">{username}</span>
            <button
              onClick={onSignOut}
              className="cursor-pointer inline-flex items-center gap-1 text-slate-300 hover:text-rose-400 transition-colors"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-end justify-between gap-4">
          <div className="rounded-lg bg-[#0d121b]/78 border border-white/15 px-3 py-2 text-xs text-slate-200">
            <span className="font-semibold" style={{ color: lobbyDef.accentHex }}>Lobby Controls</span>
            <span className="ml-2 text-slate-300">Click to look · WASD Move · Space Jump · Ctrl Sprint · - 1st/3rd</span>
          </div>
        </div>
      </div>
    );
  }

  // Ghost Spectator Mode Overlay (non-FFA elimination): fly around freely and watch living players
  if (hud.dead && hud.spectating) {
    const aliveCount = multiplayer.players.filter((p) => p.alive).length;
    return (
      <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between p-4 sm:p-6">
        <div className="flex items-start justify-center">
          <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-2xl border border-cyan-400/35 bg-[#0a131f]/86 px-5 py-3 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <Eye className="w-5 h-5 text-cyan-300" />
              <div>
                <div
                  className="text-sm font-bold uppercase tracking-wider text-cyan-200"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Ghost Spectator
                </div>
                <div className="text-[11px] text-slate-300">
                  {hud.spectateTargetName
                    ? `Watching ${hud.spectateTargetName} · ${aliveCount} alive`
                    : `${aliveCount} player${aliveCount === 1 ? '' : 's'} still alive`}
                  {hud.deathCause ? ` · Eliminated: ${hud.deathCause}` : ''}
                </div>
              </div>
            </div>
            <button
              onClick={onCycleSpectate}
              className="cursor-pointer rounded-lg border border-cyan-400/40 bg-cyan-500/20 hover:bg-cyan-500/35 px-3 py-1.5 text-xs font-semibold text-cyan-100 transition-colors"
            >
              Next Player (Tab)
            </button>
            <button
              onClick={onLeaveLobby}
              className="cursor-pointer rounded-lg border border-white/15 bg-white/10 hover:bg-rose-500/30 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors"
            >
              Leave
            </button>
          </div>
        </div>

        <div className="flex justify-center">
          <div className="rounded-lg bg-[#0c121b]/78 border border-white/15 px-3.5 py-2 text-xs text-slate-200">
            <span className="font-semibold text-cyan-300">Ghost Flight</span>
            <span className="ml-2 text-slate-300">Click Look · WASD Fly · Space Up · Q/C Down · Ctrl Fast · Tab Watch Player</span>
          </div>
        </div>
      </div>
    );
  }

  // Death Screen Overlay: 5-second unobstructed replay of exact spot & cause, then full respawn screen
  if (hud.dead) {
    if (hud.deathAnimTimer > 0) {
      const pct = Math.max(0, Math.min(100, (hud.deathAnimTimer / Math.max(0.1, hud.deathAnimDuration)) * 100));
      return (
        <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-end items-center p-5 sm:p-8">
          {/* Crisp red edge framing so the center view stays completely clear */}
          <div className="fixed inset-0 border-[6px] border-rose-500/45 pointer-events-none" />
          <div className="pointer-events-auto w-full max-w-xl rounded-2xl border border-rose-500/50 bg-[#12090d]/92 px-6 py-4 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-rose-500/55 bg-rose-500/20 text-rose-400">
                  <Skull className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="text-xl font-bold uppercase tracking-wider text-rose-400"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      You Died
                    </span>
                    <span className="font-mono tabular-nums text-xs text-rose-200/80">
                      {hud.deathAnimTimer.toFixed(1)}s
                    </span>
                  </div>
                  {hud.deathCause && (
                    <div className="truncate text-sm font-semibold text-white">
                      {hud.deathCause}
                    </div>
                  )}
                  {hud.deathLocation && (
                    <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-slate-300">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="truncate">{hud.deathLocation}</span>
                    </div>
                  )}
                </div>
              </div>
              <button
                onClick={onSkipDeathAnim}
                className="shrink-0 cursor-pointer rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors"
              >
                Skip
              </button>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-rose-500 transition-[width] duration-75 ease-linear"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0d0608]/78 p-6">
        <div
          className="pointer-events-auto w-full max-w-md rounded-2xl border border-rose-500/45 bg-[#120b0f]/95 p-8 text-center shadow-2xl"
        >
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-rose-500/50 bg-rose-500/15 text-rose-400">
            <Skull className="h-9 w-9" />
          </div>
          <h2
            className="text-4xl font-bold tracking-wider uppercase text-rose-400"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            You Died
          </h2>
          {hud.deathCause && (
            <p className="mt-2 text-sm font-medium text-rose-100/90">
              {hud.deathCause}
            </p>
          )}
          {hud.deathLocation && (
            <p className="mt-1.5 inline-flex items-center justify-center gap-1.5 text-xs text-slate-300">
              <MapPin className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span>{hud.deathLocation}</span>
            </p>
          )}

          <div className="mt-6 grid grid-cols-2 gap-3 text-left">
            <div className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Score</div>
              <div className="mt-0.5 font-mono tabular-nums text-lg font-bold text-amber-400">
                {hud.score.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Targets</div>
              <div className="mt-0.5 font-mono tabular-nums text-lg font-bold text-white">
                {hud.targetsDestroyed}/{hud.targetsTotal}
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-col sm:flex-row gap-2.5">
            <button
              onClick={() => onRespawn(false)}
              className="flex-1 cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg bg-rose-500 hover:bg-rose-400 active:scale-[0.98] px-5 py-3 text-sm font-bold text-white transition-all"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <RotateCcw className="h-4 w-4" />
              Respawn
            </button>
            <button
              onClick={() => onRespawn(true)}
              className="cursor-pointer inline-flex items-center justify-center rounded-lg border border-white/15 bg-white/10 hover:bg-white/18 px-4 py-3 text-sm font-semibold text-slate-100 transition-colors whitespace-nowrap"
            >
              Return to Hub
            </button>
          </div>
          <div className="mt-3 text-[11px] text-slate-400">
            Press <span className="font-mono text-slate-200">Space</span> or <span className="font-mono text-slate-200">Enter</span> to respawn
          </div>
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
      {/* Infection 10s Stun Overlay */}
      {(hud.infectionStunSec ?? 0) > 0 && (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-cyan-950/35">
          <div className="rounded-2xl border-2 border-cyan-400 bg-[#08121f]/92 px-8 py-5 text-center shadow-2xl">
            <div className="text-3xl font-black tracking-wide text-cyan-300" style={{ fontFamily: 'var(--font-display)' }}>
              STUNNED · {hud.infectionStunSec}s
            </div>
            <div className="mt-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Cannot move or use weapons
            </div>
          </div>
        </div>
      )}
      {/* Center Crosshair / Right-Click ADS Aim / Sniper Scope Reticle */}
      {hud.isAiming && hud.activeWeaponSlot === 6 ? (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center">
          <div className="w-full h-full relative" style={{ background: 'radial-gradient(circle at center, transparent 190px, rgba(6,10,16,0.92) 260px)' }}>
            <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-black/85" />
            <div className="absolute top-1/2 left-0 right-0 h-[1.5px] -translate-y-1/2 bg-black/85" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[380px] h-[380px] rounded-full border-2 border-white/40" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-rose-500" />
            <div className="absolute left-1/2 top-[calc(50%+36px)] -translate-x-1/2 w-5 h-[1.5px] bg-white/70" />
            <div className="absolute left-1/2 top-[calc(50%+72px)] -translate-x-1/2 w-8 h-[1.5px] bg-white/70" />
            <div className="absolute left-1/2 top-[calc(50%-36px)] -translate-x-1/2 w-5 h-[1.5px] bg-white/70" />
          </div>
        </div>
      ) : (
        <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
          {hud.isAiming ? (
            <div className="relative w-12 h-12 flex items-center justify-center">
              <div className="w-1.5 h-1.5 rounded-full bg-cyan-300" />
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[2px] h-3.5 bg-white/95" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[2px] h-3.5 bg-white/95" />
              <div className="absolute left-0 top-1/2 -translate-y-1/2 h-[2px] w-3.5 bg-white/95" />
              <div className="absolute right-0 top-1/2 -translate-y-1/2 h-[2px] w-3.5 bg-white/95" />
              <div className="absolute inset-2 rounded-full border border-cyan-300/60" />
            </div>
          ) : (
            <div className="relative w-5 h-5 flex items-center justify-center">
              <div className="w-1.5 h-1.5 rounded-full bg-white/85" />
              <div className="absolute w-5 h-[1.5px] bg-white/45" />
              <div className="absolute h-5 w-[1.5px] bg-white/45" />
            </div>
          )}
        </div>
      )}

      {/* TOP BAR */}
      <div className="flex items-start justify-between gap-3 p-3 md:p-4">
        {/* Top-Left: Live Tactical Minimap, Wanted Stars, Hit Indicator & Zone Controls */}
        <div className="flex items-start gap-2.5">
          {!hudHidden && (
            <div className="pointer-events-auto flex flex-col gap-1.5 shrink-0">
              {/* Minimap Frame */}
              <div className="relative w-[138px] h-[138px] sm:w-[154px] sm:h-[154px] rounded-xl overflow-hidden border border-white/20 bg-[#08192b]/92 shadow-lg">
                {(() => {
                  const size = 154;
                  const half = size / 2;
                  const range = 10400;
                  const scale = (half - 6) / range;
                  const toMapX = (wx: number) => half + (wx - hud.playerX) * scale;
                  const toMapY = (wz: number) => half + (wz - hud.playerZ) * scale;
                  const arrowDeg = 180 - hud.headingDeg;
                  return (
                    <svg viewBox={`0 0 ${size} ${size}`} className="w-full h-full block">
                      {/* Ocean grid */}
                      <circle cx={half} cy={half} r={half - 2} fill="none" stroke="rgba(148,163,184,0.14)" strokeWidth="1" />
                      {/* Perimeter Ring Highway Circle */}
                      <circle
                        cx={toMapX(0)}
                        cy={toMapY(0)}
                        r={6000 * scale}
                        fill="none"
                        stroke="rgba(245,158,11,0.45)"
                        strokeWidth="1.5"
                        strokeDasharray="3 2"
                      />
                      {/* Baseplate Island (North) */}
                      <rect
                        x={toMapX(-2300)}
                        y={toMapY(-8300)}
                        width={4600 * scale}
                        height={4600 * scale}
                        rx="2"
                        fill="#475569"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="0.6"
                      />
                      {/* City Island (East) */}
                      <rect
                        x={toMapX(3550)}
                        y={toMapY(-2450)}
                        width={4900 * scale}
                        height={4900 * scale}
                        rx="2"
                        fill="#0e7490"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="0.6"
                      />
                      {/* Airport Island (South) */}
                      <rect
                        x={toMapX(-3150)}
                        y={toMapY(4200)}
                        width={6300 * scale}
                        height={4300 * scale}
                        rx="2"
                        fill="#334155"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="0.6"
                      />
                      {/* Desert Island (West) */}
                      <rect
                        x={toMapX(-8450)}
                        y={toMapY(-2450)}
                        width={4900 * scale}
                        height={4900 * scale}
                        rx="2"
                        fill="#b45309"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="0.6"
                      />
                      {/* Glacier Island (NW) */}
                      <rect
                        x={toMapX(-8900)}
                        y={toMapY(-8900)}
                        width={4200 * scale}
                        height={4200 * scale}
                        rx="2"
                        fill="#bae6fd"
                        stroke="rgba(255,255,255,0.28)"
                        strokeWidth="0.6"
                      />
                      {/* Volcano Island (NE) */}
                      <rect
                        x={toMapX(4700)}
                        y={toMapY(-8900)}
                        width={4200 * scale}
                        height={4200 * scale}
                        rx="2"
                        fill="#7f1d1d"
                        stroke="rgba(249,115,22,0.5)"
                        strokeWidth="0.6"
                      />
                      {/* Jungle Island (SW) */}
                      <rect
                        x={toMapX(-8900)}
                        y={toMapY(4700)}
                        width={4200 * scale}
                        height={4200 * scale}
                        rx="2"
                        fill="#166534"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="0.6"
                      />
                      {/* Cyber Island (SE) */}
                      <rect
                        x={toMapX(4700)}
                        y={toMapY(4700)}
                        width={4200 * scale}
                        height={4200 * scale}
                        rx="2"
                        fill="#312e81"
                        stroke="rgba(34,211,238,0.6)"
                        strokeWidth="0.6"
                      />
                      {/* Amusement Park Mini Island & Speedway Bridge (opposite Cyber Island) */}
                      <line
                        x1={toMapX(AMUSEMENT_CENTER[0] + AMUSEMENT_UX * (AMUSEMENT_RADIUS - 20))}
                        y1={toMapY(AMUSEMENT_CENTER[1] + AMUSEMENT_UZ * (AMUSEMENT_RADIUS - 20))}
                        x2={toMapX(AMUSEMENT_UX * 6000)}
                        y2={toMapY(AMUSEMENT_UZ * 6000)}
                        stroke="#f43f5e"
                        strokeWidth={Math.max(1.2, 34 * scale)}
                      />
                      <circle
                        cx={toMapX(AMUSEMENT_CENTER[0])}
                        cy={toMapY(AMUSEMENT_CENTER[1])}
                        r={Math.max(2.4, AMUSEMENT_RADIUS * scale)}
                        fill="#be123c"
                        stroke="#fde047"
                        strokeWidth="0.7"
                      />
                      {/* Freeway Hub Island (Center) */}
                      <circle
                        cx={toMapX(0)}
                        cy={toMapY(0)}
                        r={450 * scale}
                        fill="#4d7c0f"
                        stroke="rgba(255,255,255,0.3)"
                        strokeWidth="0.7"
                      />
                      {/* Battle Royale Storm Circle */}
                      {multiplayer.inMatch && multiplayer.mode === 'battle_royale' && multiplayer.status === 'active' && (
                        <circle
                          cx={toMapX(multiplayer.stormX)}
                          cy={toMapY(multiplayer.stormZ)}
                          r={Math.max(4, multiplayer.stormRadius * scale)}
                          fill="none"
                          stroke="#c084fc"
                          strokeWidth="1.4"
                          strokeDasharray="3 2"
                        />
                      )}
                      {/* Remote Multiplayer & Vehicle Blips (hidden for disguised props) */}
                      {multiplayer.players.map((rp) => {
                        if (rp.id === multiplayer.myId || !rp.alive || rp.role === 'prop' || rp.ridingWithId) return null;
                        let px = toMapX(rp.x);
                        let py = toMapY(rp.z);
                        const dx = px - half;
                        const dy = py - half;
                        const d = Math.hypot(dx, dy);
                        const maxR = half - 6;
                        if (d > maxR) {
                          px = half + (dx / d) * maxR;
                          py = half + (dy / d) * maxR;
                        }
                        const isMate = Boolean(multiplayer.myTeam && rp.teamId === multiplayer.myTeam.id);
                        const isInf = multiplayer.mode === 'infection' && rp.role === 'infected';
                        const fill = isInf ? '#84cc16' : isMate ? '#22c55e' : rp.color;
                        if (rp.vehicleKind) {
                          const rotDeg = 180 - (((rp.vehicleYaw * 180) / Math.PI) % 360);
                          return (
                            <g key={rp.id} transform={`translate(${px}, ${py}) rotate(${rotDeg})`}>
                              <polygon
                                points={
                                  rp.vehicleKind === 'aircraft'
                                    ? '0,-5.5 4.2,3.5 0,1.5 -4.2,3.5'
                                    : '0,-4.4 3.4,0 3.4,3.8 -3.4,3.8 -3.4,0'
                                }
                                fill={fill}
                                stroke="#ffffff"
                                strokeWidth="0.85"
                              />
                            </g>
                          );
                        }
                        return (
                          <circle
                            key={rp.id}
                            cx={px}
                            cy={py}
                            r="3"
                            fill={fill}
                            stroke="#ffffff"
                            strokeWidth="0.8"
                          />
                        );
                      })}
                      {/* Police Blips */}
                      {hud.minimapCops.map((c, idx) => {
                        let cx = toMapX(c.x);
                        let cy = toMapY(c.z);
                        const dx = cx - half;
                        const dy = cy - half;
                        const d = Math.hypot(dx, dy);
                        const maxR = half - 6;
                        if (d > maxR) {
                          cx = half + (dx / d) * maxR;
                          cy = half + (dy / d) * maxR;
                        }
                        if (c.kind === 'jet' || c.kind === 'heli') {
                          return (
                            <polygon
                              key={idx}
                              points={`${cx},${cy - 4.2} ${cx + 3.6},${cy} ${cx},${cy + 4.2} ${cx - 3.6},${cy}`}
                              fill={c.kind === 'jet' ? '#f97316' : '#f43f5e'}
                              stroke="#ffffff"
                              strokeWidth="0.8"
                            />
                          );
                        }
                        return (
                          <circle
                            key={idx}
                            cx={cx}
                            cy={cy}
                            r={c.kind === 'boat' ? 3.2 : 3.0}
                            fill={c.kind === 'boat' ? '#38bdf8' : '#ef4444'}
                            stroke="#ffffff"
                            strokeWidth="0.8"
                          />
                        );
                      })}
                      {/* Player Directional Arrow */}
                      <g transform={`translate(${half}, ${half}) rotate(${arrowDeg})`}>
                        <polygon points="0,-6.5 4.8,5.5 0,2.8 -4.8,5.5" fill="#facc15" stroke="#0f172a" strokeWidth="1" />
                      </g>
                    </svg>
                  );
                })()}
                <div className="absolute top-1 left-1.5 text-[9px] font-mono font-bold text-slate-300/80 pointer-events-none">
                  N
                </div>
                {hud.hitMarkerTimer > 0 && (
                  <div className="absolute top-1 right-1.5 rounded bg-amber-500 px-1.5 py-0.5 text-[9px] font-mono font-extrabold tracking-wider text-slate-950 shadow">
                    HIT
                  </div>
                )}
              </div>

              {/* Wanted Stars + 30s Decay Timer Bar (hidden in minigames) */}
              {!(multiplayer.inMatch && multiplayer.mode !== 'foa') && (
                <div className="rounded-lg bg-[#0c121b]/88 border border-white/15 px-2 py-1.5 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => {
                        const active = n <= hud.wantedStars;
                        const armed = active && hud.wantedStars >= 3;
                        return (
                          <Star
                            key={n}
                            className={`w-3.5 h-3.5 transition-colors ${
                              armed
                                ? 'text-rose-400 fill-rose-500'
                                : active
                                ? 'text-amber-300 fill-amber-400'
                                : 'text-slate-600'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <span className="font-mono tabular-nums text-[10px] font-bold text-slate-300">
                      {hud.wantedStars > 0 ? `${Math.ceil(hud.wantedDecayTimer)}s` : `${hud.wantedKills % 10}/10`}
                    </span>
                  </div>
                  {hud.wantedStars > 0 && (
                    <div className="h-1 w-full rounded-sm bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-100 ease-linear ${
                          hud.wantedStars >= 3 ? 'bg-rose-500' : 'bg-amber-400'
                        }`}
                        style={{ width: `${Math.max(0, Math.min(100, (hud.wantedDecayTimer / 30) * 100))}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* FFA Team Status Label (directly underneath wanted stars) */}
              {multiplayer.inMatch && multiplayer.mode === 'foa' && (
                <div className="w-[138px] sm:w-[154px] rounded-lg bg-[#0c121b]/90 border border-white/15 px-2 py-1.5 flex flex-col gap-1.5 text-[10px]">
                  {multiplayer.myTeam ? (
                    <>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-emerald-400 truncate">
                          Team: {multiplayer.myTeam.name}
                        </span>
                        <span className="font-mono text-slate-400 shrink-0">
                          {multiplayer.myTeam.members.length}
                        </span>
                      </div>
                      {multiplayer.myTeam.members.some((m) => m.wantedStars > 0) && (
                        <div className="rounded bg-rose-500/20 border border-rose-500/40 px-1.5 py-0.5 text-[9px] font-bold text-rose-300 text-center">
                          PROTECT WANTED MATE!
                        </div>
                      )}
                      {pvpLockSec > 0 && (
                        <div className="rounded bg-amber-500/20 border border-amber-400/50 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 text-center font-mono tabular-nums">
                          PvP Mode · No TP ({pvpLockSec}s)
                        </div>
                      )}
                      {multiplayer.myTeam.members.filter((m) => m.id !== multiplayer.myId).length > 0 && (
                        <div className="flex flex-col gap-1 border-t border-white/10 pt-1">
                          {multiplayer.myTeam.members
                            .filter((m) => m.id !== multiplayer.myId)
                            .map((m) => (
                              <div key={m.id} className="flex items-center justify-between gap-1">
                                <span className="flex items-center gap-1 min-w-0 truncate text-[9px] text-emerald-200">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      m.alive ? 'bg-emerald-400' : 'bg-slate-500'
                                    }`}
                                  />
                                  <span className="truncate">{m.username}</span>
                                </span>
                                <button
                                  onClick={() => onTeleportToTeammate(m.id)}
                                  disabled={!m.alive || pvpLockSec > 0 || hud.dead}
                                  className="cursor-pointer shrink-0 rounded bg-emerald-500/25 hover:bg-emerald-500/45 disabled:opacity-35 disabled:cursor-not-allowed border border-emerald-400/40 px-1.5 py-0.5 text-[8px] font-bold text-emerald-200 transition-colors"
                                  title={
                                    pvpLockSec > 0
                                      ? `Cannot teleport in PvP mode (${pvpLockSec}s)`
                                      : !m.alive
                                      ? 'Teammate is down'
                                      : `Teleport to ${m.username}`
                                  }
                                >
                                  TP
                                </button>
                              </div>
                            ))}
                        </div>
                      )}
                      <button
                        onClick={onLeaveTeam}
                        className="cursor-pointer w-full rounded bg-white/10 hover:bg-rose-500/30 border border-white/15 py-0.5 text-[9px] font-semibold text-slate-200 transition-colors"
                      >
                        Leave Team
                      </button>
                    </>
                  ) : creatingTeam ? (
                    <div className="flex flex-col gap-1">
                      <input
                        type="text"
                        value={teamNameDraft}
                        onChange={(e) => setTeamNameDraft(e.target.value)}
                        placeholder="Team name"
                        maxLength={16}
                        className="w-full rounded border border-white/15 bg-white/5 px-1.5 py-1 text-[10px] text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                      />
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          onClick={() => {
                            onCreateTeam(teamNameDraft.trim());
                            setCreatingTeam(false);
                            setTeamNameDraft('');
                          }}
                          disabled={hud.score < 100000}
                          className="cursor-pointer rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 py-0.5 text-[9px] font-bold text-slate-950"
                        >
                          $100k
                        </button>
                        <button
                          onClick={() => {
                            setCreatingTeam(false);
                            setTeamNameDraft('');
                          }}
                          className="cursor-pointer rounded bg-white/10 hover:bg-white/20 py-0.5 text-[9px] font-semibold text-slate-200"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-300">No Team</span>
                        <span className="font-mono text-[9px] text-amber-300">$100k</span>
                      </div>
                      {pvpLockSec > 0 && (
                        <div className="rounded bg-amber-500/20 border border-amber-400/50 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 text-center font-mono tabular-nums">
                          PvP Mode ({pvpLockSec}s)
                        </div>
                      )}
                      <button
                        onClick={() => setCreatingTeam(true)}
                        className="cursor-pointer w-full rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 py-0.5 text-[9px] font-bold text-amber-300 transition-colors"
                      >
                        Create Team
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Incoming Team Invite Request (from punch!) */}
              {multiplayer.inMatch && multiplayer.mode === 'foa' && multiplayer.pendingInvite && (
                <div className="w-[138px] sm:w-[154px] rounded-lg bg-[#0d1f18]/95 border border-emerald-400/55 px-2 py-1.5 flex flex-col gap-1 text-[10px] shadow-lg">
                  <div className="font-bold text-emerald-300 leading-tight">
                    {multiplayer.pendingInvite.fromUsername} invited you to{' '}
                    <span className="text-white">{multiplayer.pendingInvite.teamName}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      onClick={() => onRespondTeamInvite(multiplayer.pendingInvite!.teamId, true)}
                      className="cursor-pointer rounded bg-emerald-500 hover:bg-emerald-400 py-0.5 text-[9px] font-bold text-slate-950"
                    >
                      Accept
                    </button>
                    <button
                      onClick={() => onRespondTeamInvite(multiplayer.pendingInvite!.teamId, false)}
                      className="cursor-pointer rounded bg-white/10 hover:bg-rose-500/30 py-0.5 text-[9px] font-semibold text-slate-200"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              )}

              {/* Teammate Under Attack Alerts with instant Teleport button */}
              {multiplayer.inMatch &&
                multiplayer.mode === 'foa' &&
                multiplayer.attackAlerts
                  .filter((a) => nowMs - a.createdAt < 15000)
                  .map((alert) => (
                    <div
                      key={alert.id}
                      className="w-[168px] sm:w-[186px] rounded-lg bg-[#241016]/95 border border-rose-500/65 px-2.5 py-2 flex flex-col gap-1.5 text-[10px] shadow-xl"
                    >
                      <div className="font-bold text-rose-300 leading-tight">
                        <span className="text-emerald-300">{alert.victimName}</span> is under attack by{' '}
                        <span className="text-white">{alert.attackerName}</span>!
                      </div>
                      <div className="grid grid-cols-[1fr_auto] gap-1">
                        <button
                          onClick={() => onTeleportToTeammate(alert.victimId)}
                          disabled={pvpLockSec > 0 || hud.dead}
                          className="cursor-pointer rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed py-1 px-2 text-[9px] font-bold text-slate-950 transition-colors"
                        >
                          {pvpLockSec > 0 ? `PvP (${pvpLockSec}s)` : `TP to ${alert.victimName}`}
                        </button>
                        <button
                          onClick={() => onDismissAttackAlert(alert.id)}
                          className="cursor-pointer rounded bg-white/10 hover:bg-white/20 py-1 px-2 text-[9px] font-semibold text-slate-200"
                        >
                          X
                        </button>
                      </div>
                    </div>
                  ))}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <div className="pointer-events-auto flex items-center gap-3 rounded-lg bg-[#0c121b]/84 border border-white/15 px-3 py-2">
              <span
                className="text-sm font-bold tracking-wide text-white whitespace-nowrap"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {currentZone.name}
              </span>
              <span className="text-white/25">·</span>
              <span className="text-xs text-slate-300 whitespace-nowrap hidden xl:inline">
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
            {multiplayer.inMatch && multiplayer.status === 'ended' && (
              <div className="pointer-events-none w-fit flex items-center gap-2 rounded-lg border border-amber-400/60 bg-[#0c121b]/92 px-3.5 py-2 text-xs font-bold text-amber-300 shadow-lg whitespace-nowrap">
                <span>Match Over</span>
                <span className="text-slate-500">·</span>
                <span className="text-white">Winner: {multiplayer.winner ?? 'Draw'}</span>
              </div>
            )}
            {multiplayer.inMatch && multiplayer.mode === 'prop_hunt' && multiplayer.status === 'active' && (
              <div className="pointer-events-none w-fit flex flex-wrap items-center gap-2.5 rounded-lg border border-rose-400/50 bg-[#0c121b]/88 px-3.5 py-1.5 text-xs shadow-lg whitespace-nowrap">
                <span className="font-black uppercase tracking-wider text-rose-300">
                  {multiplayer.propHuntPhase === 'hiding' ? 'HIDE PHASE' : 'SEARCH PHASE'}
                </span>
                <span className="text-slate-500">|</span>
                <span className="font-bold text-white">
                  {multiplayer.myRole === 'prop'
                    ? multiplayer.myPropDisguised
                      ? `Prop: ${multiplayer.myPropKind}`
                      : 'Human (Press H for Props)'
                    : 'Seeker'}
                </span>
                <span className="text-slate-500">|</span>
                <span className="font-mono font-bold text-sky-300">
                  Hiders: {multiplayer.players.filter((p) => p.role === 'prop' && p.alive).length}
                </span>
                <span className="text-slate-500">|</span>
                <span className="font-mono font-bold tabular-nums text-amber-300">
                  {Math.floor(multiplayer.roundTimer / 60)}:{String(multiplayer.roundTimer % 60).padStart(2, '0')}
                </span>
              </div>
            )}
            {multiplayer.inMatch && multiplayer.mode === 'infection' && multiplayer.status === 'active' && (
              <div className="pointer-events-none w-fit flex flex-wrap items-center gap-2.5 rounded-lg border border-lime-400/50 bg-[#0c121b]/88 px-3.5 py-1.5 text-xs shadow-lg whitespace-nowrap">
                <span
                  className={`font-black uppercase tracking-wider ${
                    hud.infectionRole === 'infected' ? 'text-lime-400' : 'text-sky-300'
                  }`}
                >
                  {hud.infectionRole === 'infected' ? '☠ INFECTED' : '🛡 SURVIVOR'}
                </span>
                <span className="text-slate-500">|</span>
                <span className="font-mono font-bold text-lime-400">
                  INF {multiplayer.infectedCount ?? 0}
                </span>
                <span className="text-[10px] text-slate-400">VS</span>
                <span className="font-mono font-bold text-sky-300">
                  SUR {multiplayer.survivorCount ?? 0}
                </span>
                <span className="text-slate-500">|</span>
                <span className="font-mono font-bold tabular-nums text-amber-300">
                  {Math.floor(multiplayer.roundTimer / 60)}:{String(multiplayer.roundTimer % 60).padStart(2, '0')}
                </span>
              </div>
            )}
          </div>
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
                    className={`h-full transition-all ${
                      hud.shieldActive
                        ? 'bg-cyan-400'
                        : hud.hp / hud.maxHp <= 0.25
                        ? 'bg-rose-500'
                        : hud.hp / hud.maxHp <= 0.5
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100))}%` }}
                  />
                </div>
                <span className="font-mono tabular-nums text-[11px] text-slate-200 min-w-[26px] text-right">
                  {hud.hp}
                </span>
              </div>
              <button
                onClick={onToggleMute}
                className="cursor-pointer ml-1 text-slate-300 hover:text-white transition-colors"
                aria-label="Toggle Sound"
              >
                {hud.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <span className="text-white/20 hidden md:inline">|</span>
              <span className="hidden md:inline font-semibold text-amber-300 truncate max-w-[100px]">
                {username}
              </span>
              <button
                onClick={onSignOut}
                className="cursor-pointer text-slate-400 hover:text-rose-400 transition-colors"
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="pointer-events-auto flex flex-wrap justify-end items-center gap-1 rounded-lg bg-[#0c121b]/84 border border-white/15 p-1">
              <button
                onClick={() => setDrawer((d) => (d === 'characters' ? 'none' : 'characters'))}
                className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  drawer === 'characters' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Chars ({CHARACTERS.length})</span>
              </button>
              {hud.vehiclesEnabled && (
                <>
                  <button
                    onClick={() => setDrawer((d) => (d === 'cars' ? 'none' : 'cars'))}
                    className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      drawer === 'cars' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Car className="w-3.5 h-3.5" />
                    <span>Cars ({CARS.length})</span>
                  </button>
                  <button
                    onClick={() => setDrawer((d) => (d === 'bikes' ? 'none' : 'bikes'))}
                    className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      drawer === 'bikes' ? 'bg-orange-400 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Bike className="w-3.5 h-3.5" />
                    <span>Bikes ({MOTORBIKES.length})</span>
                  </button>
                  <button
                    onClick={() => setDrawer((d) => (d === 'boats' ? 'none' : 'boats'))}
                    className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      drawer === 'boats' ? 'bg-teal-400 text-slate-950 font-semibold' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Ship className="w-3.5 h-3.5" />
                    <span>Boats ({BOATS.length})</span>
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
                </>
              )}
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
              <span className="w-px h-4 bg-white/15 mx-0.5" />
              <button
                onClick={onToggleMultiplayer}
                className={`cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  multiplayer.inMatch
                    ? 'bg-purple-500 text-white'
                    : 'bg-white/10 text-amber-300 hover:bg-white/20'
                }`}
              >
                <Swords className="w-3.5 h-3.5" />
                <span>{multiplayer.inMatch ? `MP (${multiplayer.players.length})` : 'Multiplayer'}</span>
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
              {drawer === 'cars' && 'Select 2× Hypercar Model (100 – 1,500 MPH)'}
              {drawer === 'bikes' && 'Select Motorbike (10 Models · 750 – 1,250 MPH)'}
              {drawer === 'boats' && 'Select Ocean Speedcraft (5 Models · 500 – 1,000 MPH)'}
              {drawer === 'aircraft' && 'Airport Fleet — 8 Airplanes & 6 Helicopters (Rooftop Helipads)'}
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

          {drawer === 'bikes' && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {MOTORBIKES.map((bike, idx) => {
                const selected = idx === hud.selectedBikeIndex && hud.mode === 'bike';
                return (
                  <button
                    key={bike.id}
                    onClick={() => {
                      onSelectBike(idx);
                      setDrawer('none');
                    }}
                    className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                      selected
                        ? 'bg-orange-500/20 border-orange-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="w-5 h-5 rounded-sm border border-white/25 shrink-0"
                        style={{ backgroundColor: hexToCss(bike.primary) }}
                      />
                      <span className="font-mono tabular-nums text-xs font-bold text-orange-400">
                        {bike.topSpeedMph} MPH
                      </span>
                    </div>
                    <div className="mt-2 text-xs font-semibold truncate">{bike.name}</div>
                    <div className="text-[11px] text-slate-400 capitalize">{bike.tierLabel} · {bike.style}</div>
                  </button>
                );
              })}
            </div>
          )}

          {drawer === 'boats' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {BOATS.map((boat, idx) => {
                const selected = idx === hud.selectedBoatIndex && hud.mode === 'boat';
                return (
                  <button
                    key={boat.id}
                    onClick={() => {
                      onSelectBoat(idx);
                      setDrawer('none');
                    }}
                    className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                      selected
                        ? 'bg-teal-500/20 border-teal-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="w-6 h-6 rounded-sm border border-white/25 shrink-0 flex items-center justify-center"
                        style={{ backgroundColor: hexToCss(boat.primary) }}
                      >
                        <Ship className="w-3.5 h-3.5 text-white" />
                      </span>
                      <span className="font-mono tabular-nums text-xs font-bold text-teal-300">
                        {boat.topSpeedMph} MPH
                      </span>
                    </div>
                    <div className="mt-2 text-xs font-semibold truncate">{boat.name}</div>
                    <div className="text-[11px] text-slate-400 capitalize">{boat.tierLabel} · {boat.style} hull</div>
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
                {hud.mode === 'foot'
                  ? activeChar.name
                  : hud.mode === 'car'
                  ? activeCar.name
                  : hud.mode === 'bike'
                  ? activeBike.name
                  : hud.mode === 'boat'
                  ? activeBoat.name
                  : activeJet.name}
              </span>
              {hud.boostActive && <span className="text-amber-300">· Boost</span>}
              {hud.inWater && hud.mode === 'foot' && <span className="text-teal-300">· Swimming</span>}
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
                  : hud.inWater
                  ? hud.vehiclesEnabled ? 'SINKING! You must use a boat on ocean water' : 'Stay on land!'
                  : hud.vehiclesEnabled
                  ? 'WASD Move · Ctrl Sprint · Space Jump · RMB Aim · - 1st/3rd · E Enter · K Bike · U Boat'
                  : 'WASD Move · Ctrl Sprint · Space Jump · RMB Aim · - 1st/3rd')}
              {hud.mode === 'car' && 'WASD Drive · LMB/F Fire · RMB Aim · 1-9 Weapons · Space Hop · - 1st/3rd · E Exit'}
              {hud.mode === 'bike' && 'WASD Ride · A/D Lean · LMB/F Fire · RMB Aim · 1-9 Weapons · Space Hop · E Exit'}
              {hud.mode === 'boat' && 'WASD Pilot · A/D Carve · LMB/F Fire · RMB Aim · 1-9 Weapons · - 1st/3rd · E Exit'}
              {hud.mode === 'aircraft' &&
                (hud.aircraftIsHelicopter
                  ? hud.aircraftGrounded
                    ? 'VTOL GUNSHIP · Hold Space to Lift Off! · Armed with Miniguns, Rockets, Hellfires & Personal Weapons'
                    : 'HELI · W/S Speed · A/D Turn · LMB Cannon (1) / Weapon (2-9) · RMB Aim · F Weapon · L/V/M/B/G/N · E Bail Out'
                  : hud.aircraftGrounded
                  ? hud.speedMph >= hud.aircraftTakeoffMph
                    ? 'READY TO ROTATE · Press Space or ↑ to Lift Off! · A/D Steer · S Brake'
                    : `RUN-UP (${hud.speedMph}/${hud.aircraftTakeoffMph} MPH) · Hold W down the runway to take off`
                  : 'W/S Speed · ↑↓ Pitch · ←→ Roll · LMB Cannon (1) / Weapon (2-9) · RMB Aim · F Weapon · L/V/M/B/G/N · E Bail Out')}
            </div>
          </div>

          {/* Bottom-Center: Weapons 1–9 + Shift-cycled Utility Slot (OR Aircraft Weapons!) */}
          <div className="pointer-events-auto flex flex-col sm:flex-row items-center gap-2 mx-auto">
            {isPropHuntHider ? (
              <div className="flex items-center gap-2 rounded-xl bg-[#0c121b]/88 border border-rose-400/45 px-3 py-2">
                <button
                  onClick={() => setPropMenuOpen((v) => !v)}
                  className="cursor-pointer inline-flex items-center gap-2 rounded-lg bg-purple-500/30 border border-purple-400/60 hover:bg-purple-500/45 px-3 py-1.5 text-xs font-bold text-purple-100 whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{multiplayer.myPropDisguised ? `Prop: ${multiplayer.myPropKind} (H)` : 'Choose Prop (H)'}</span>
                </button>
                <span className="text-[11px] text-slate-300 whitespace-nowrap">No weapons · Utils ready</span>
              </div>
            ) : hud.mode === 'aircraft' ? (
              <div className="flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-1 rounded-xl bg-[#0c121b]/88 border border-white/15 p-1 max-w-[94vw] overflow-x-auto hud-scroll">
                  {WEAPONS.map((w) => {
                    const active = w.slot === hud.activeWeaponSlot;
                    return (
                      <button
                        key={w.id}
                        onClick={() => onEquipWeapon(w.slot)}
                        className={`cursor-pointer flex items-center gap-1 rounded-md px-2 py-1 text-[10px] transition-colors shrink-0 ${
                          active
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                        title={w.slot === 1 ? 'Plane Cannon / Minigun' : w.name}
                      >
                        <span className="font-mono opacity-80">{w.slot}</span>
                        <span className="whitespace-nowrap">{w.slot === 1 ? 'Jet Gun' : w.shortName}</span>
                      </button>
                    );
                  })}
                </div>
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

          {/* Bottom-Right: Angular Speedometer (0–1500 MPH) */}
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
                ? `CAR · MAX ${hud.maxSpeedMph} MPH`
                : hud.mode === 'bike'
                ? `BIKE · MAX ${hud.maxSpeedMph} MPH`
                : hud.mode === 'boat'
                ? `BOAT · MAX ${hud.maxSpeedMph} MPH`
                : hud.parachuting
                ? `CHUTE · ALT ${hud.altitudeFt} FT`
                : hud.freefalling
                ? `FREEFALL · ALT ${hud.altitudeFt} FT`
                : hud.inWater
                ? 'SINKING!'
                : hud.isSprinting
                ? 'SPRINT (CTRL)'
                : 'ON FOOT'}
            </div>
          </div>
        </div>
      )}

      {/* Prop Hunt Disguise Menu (press H while playing as a Hider) */}
      {isPropHuntHider && propMenuOpen && (
        <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-md rounded-2xl border border-purple-400/55 bg-[#0c121b]/95 p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div>
                <h3
                  className="text-base font-bold text-white flex items-center gap-2"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  <Eye className="w-4 h-4 text-purple-300" />
                  Props Disguise Menu
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Pick a prop to hide completely inside it · Press H or Esc to close
                </p>
              </div>
              <button
                onClick={() => setPropMenuOpen(false)}
                className="cursor-pointer rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 px-2.5 py-1 text-xs font-semibold text-slate-300"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {PROP_CHOICES.map((p) => {
                const selected = multiplayer.myPropDisguised && multiplayer.myPropKind === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      onSelectProp(p.id);
                      setPropMenuOpen(false);
                    }}
                    className={`cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-purple-400 bg-purple-500/30 text-white'
                        : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/12 hover:border-purple-400/50'
                    }`}
                  >
                    <div className="text-sm font-bold">{p.label}</div>
                    <div className="text-[11px] text-slate-400">{p.desc}</div>
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => {
                onSelectProp('human');
                setPropMenuOpen(false);
              }}
              className={`mt-3 w-full cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                !multiplayer.myPropDisguised
                  ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/12'
              }`}
            >
              Return to Human Form
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
