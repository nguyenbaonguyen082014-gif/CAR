import { WeaponId } from './types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  public muted = false;

  public unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.setupEngineHum();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 1.2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private setupEngineHum() {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 55;
    filter.type = 'lowpass';
    filter.frequency.value = 280;
    gain.gain.value = 0;
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    this.engineOsc = osc;
    this.engineGain = gain;
  }

  public updateEngine(active: boolean, speedRatio: number, isJet: boolean) {
    if (!this.ctx || !this.engineOsc || !this.engineGain || this.muted) return;
    const t = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.1);
      return;
    }
    const clamped = Math.max(0, Math.min(1.4, speedRatio));
    const baseFreq = isJet ? 95 : 52;
    const targetFreq = baseFreq + clamped * (isJet ? 310 : 210);
    this.engineOsc.type = isJet ? 'triangle' : 'sawtooth';
    this.engineOsc.frequency.setTargetAtTime(targetFreq, t, 0.06);
    this.engineGain.gain.setTargetAtTime(0.025 + Math.min(0.055, clamped * 0.05), t, 0.08);
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number
  ) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + duration);
  }

  private playNoise(duration: number, filterFreq: number, volume: number, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(filterFreq, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, filterFreq * 0.25), t + duration);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.ctx.destination);
    src.start(t);
    src.stop(t + duration);
  }

  public playWeapon(id: WeaponId) {
    switch (id) {
      case 'fist':
        this.playNoise(0.11, 420, 0.14);
        this.playTone(130, 55, 0.11, 'sine', 0.16);
        break;
      case 'pistol':
        this.playNoise(0.12, 1600, 0.14);
        this.playTone(320, 90, 0.08, 'triangle', 0.1);
        break;
      case 'rpg':
        this.playNoise(0.42, 600, 0.2, 'lowpass');
        this.playTone(160, 48, 0.35, 'sawtooth', 0.12);
        break;
      case 'shotgun':
        this.playNoise(0.24, 900, 0.24, 'lowpass');
        this.playTone(140, 42, 0.18, 'square', 0.11);
        break;
      case 'grenade':
        this.playTone(460, 220, 0.14, 'triangle', 0.1);
        break;
      case 'sniper':
        this.playNoise(0.28, 2600, 0.2);
        this.playTone(620, 75, 0.18, 'sawtooth', 0.12);
        break;
      case 'assault_rifle':
        this.playNoise(0.07, 1900, 0.11);
        this.playTone(250, 95, 0.06, 'square', 0.05);
        break;
      case 'laser_gun':
        this.playTone(1250, 240, 0.13, 'sawtooth', 0.09);
        break;
      case 'flamethrower':
        this.playNoise(0.14, 520, 0.09, 'lowpass');
        break;
    }
  }

  public playExplosion(scale = 1) {
    this.playNoise(0.55 * Math.min(1.5, scale), 360, Math.min(0.32, 0.24 * scale), 'lowpass');
    this.playTone(120, 28, 0.45 * Math.min(1.5, scale), 'sine', Math.min(0.28, 0.22 * scale));
  }

  public playMissile() {
    this.playNoise(0.38, 1200, 0.16, 'bandpass');
    this.playTone(300, 700, 0.22, 'sawtooth', 0.06);
  }

  public playBombDrop() {
    this.playTone(720, 140, 0.55, 'sine', 0.08);
  }

  public playJump() {
    this.playTone(170, 420, 0.16, 'sine', 0.11);
  }

  public playTeleport() {
    this.playTone(220, 880, 0.26, 'triangle', 0.11);
    this.playTone(440, 1120, 0.22, 'sine', 0.07);
  }

  public playUtility() {
    this.playTone(360, 720, 0.18, 'triangle', 0.11);
    this.playTone(540, 980, 0.2, 'sine', 0.08);
  }

  public playHit() {
    this.playTone(980, 1340, 0.055, 'square', 0.06);
  }

  public playCycle() {
    this.playTone(520, 680, 0.05, 'sine', 0.05);
  }

  public playLaser() {
    this.playTone(1500, 180, 0.22, 'sawtooth', 0.14);
    this.playTone(900, 120, 0.24, 'triangle', 0.08);
  }

  public playRocket() {
    this.playNoise(0.22, 1100, 0.14, 'bandpass');
    this.playTone(210, 640, 0.16, 'sawtooth', 0.07);
  }

  public playClusterSplit() {
    this.playNoise(0.28, 700, 0.18, 'lowpass');
    this.playTone(520, 140, 0.18, 'square', 0.1);
  }

  public playParachute() {
    this.playNoise(0.32, 320, 0.18, 'lowpass');
    this.playTone(140, 260, 0.18, 'sine', 0.09);
  }

  public dispose() {
    if (this.engineOsc) {
      try { this.engineOsc.stop(); } catch {}
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
