/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Procedural multi-layered Web Audio synthesizer for all materials, movements, fluids, weather, and mobs.
export class SoundManager {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastPlayed: Record<string, number> = {};
  public masterVolume: number = 0.8;
  public weatherVolume: number = 0.6;
  public isMuted: boolean = false;

  public setMuted(muted: boolean) {
    this.isMuted = muted;
  }

  public setVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
  }

  public isSilent(): boolean {
    return this.isMuted || this.masterVolume <= 0.01;
  }

  private initCtx() {
    if (this.isMuted || this.masterVolume <= 0) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.noiseBuffer) {
      // Shared 2-second white noise buffer to avoid per-step buffer allocation
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
  }

  private canPlay(key: string, minIntervalMs: number): boolean {
    const now = performance.now();
    if (now - (this.lastPlayed[key] || 0) < minIntervalMs) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  private pitchJitter(spread: number = 0.14): number {
    return 1 + (Math.random() - 0.5) * spread;
  }

  private playFilteredNoise(
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    vol: number,
    q: number = 1.0,
    delay: number = 0
  ) {
    if (!this.ctx || !this.noiseBuffer || this.isSilent()) return;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = this.pitchJitter(0.2);

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(40, freqStart), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

    const gain = this.ctx.createGain();
    const peak = Math.max(0.001, vol * this.masterVolume);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.012, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);

    const offset = Math.random() * 1.2;
    src.start(now, offset, duration + 0.02);
  }

  private playTone(
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    duration: number,
    vol: number,
    delay: number = 0
  ) {
    if (!this.ctx || this.isSilent()) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);

    const peak = Math.max(0.001, vol * this.masterVolume);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  public playPop() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('sine', 480 * this.pitchJitter(0.1), 920, 0.08, 0.14);
  }

  public playDig(type: string = 'grass') {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    const p = this.pitchJitter(0.18);
    if (type === 'stone') {
      this.playFilteredNoise(0.09, 'bandpass', 1450 * p, 620, 0.24, 1.8);
      this.playTone('triangle', 260 * p, 110, 0.06, 0.14);
    } else if (type === 'wood') {
      this.playFilteredNoise(0.09, 'bandpass', 700 * p, 320, 0.22, 2.2);
      this.playTone('triangle', 190 * p, 95, 0.07, 0.18);
    } else if (type === 'sand' || type === 'gravel' || type === 'snow') {
      this.playFilteredNoise(0.11, 'highpass', 1600 * p, 900, 0.2, 0.9);
    } else if (type === 'glass' || type === 'ice') {
      this.playTone('sine', 1900 * p, 1200, 0.08, 0.16);
      this.playTone('triangle', 2700 * p, 1600, 0.06, 0.1);
    } else if (type === 'slime') {
      this.playTone('sine', 240 * p, 480, 0.11, 0.2);
    } else {
      this.playFilteredNoise(0.09, 'bandpass', 480 * p, 240, 0.22, 1.1);
    }
  }

  public playBlockPlace(type: string = 'wood') {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playDig(type);
    this.playTone('sine', 160 * this.pitchJitter(0.1), 100, 0.05, 0.1);
  }

  public playFootstep(material: string = 'grass', isSprinting: boolean = false, isSneaking: boolean = false) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('step', isSprinting ? 230 : 330)) return;

    const volScale = isSneaking ? 0.35 : isSprinting ? 1.15 : 0.8;
    const p = this.pitchJitter(0.18);

    switch (material) {
      case 'water':
        this.playFilteredNoise(0.14, 'bandpass', 950 * p, 420, 0.18 * volScale, 1.4);
        this.playTone('sine', 340 * p, 620, 0.07, 0.08 * volScale);
        break;
      case 'stone':
        this.playFilteredNoise(0.05, 'bandpass', 1400 * p, 700, 0.14 * volScale, 2.0);
        this.playTone('triangle', 210 * p, 95, 0.04, 0.09 * volScale);
        break;
      case 'wood':
        this.playTone('triangle', 175 * p, 85, 0.055, 0.14 * volScale);
        this.playFilteredNoise(0.05, 'bandpass', 650 * p, 320, 0.1 * volScale, 1.8);
        break;
      case 'sand':
        this.playFilteredNoise(0.085, 'bandpass', 2200 * p, 1200, 0.12 * volScale, 0.8);
        break;
      case 'gravel':
        this.playFilteredNoise(0.08, 'highpass', 1800 * p, 950, 0.15 * volScale, 1.4);
        break;
      case 'snow':
        this.playFilteredNoise(0.09, 'bandpass', 2600 * p, 1500, 0.11 * volScale, 1.2);
        break;
      case 'ice':
        this.playTone('sine', 1450 * p, 980, 0.045, 0.08 * volScale);
        this.playFilteredNoise(0.04, 'highpass', 2800 * p, 2200, 0.06 * volScale);
        break;
      case 'slime':
        this.playTone('sine', 180 * p, 320, 0.08, 0.13 * volScale);
        break;
      case 'honey':
        this.playTone('sine', 140 * p, 95, 0.09, 0.12 * volScale);
        break;
      case 'glass':
        this.playTone('sine', 2100 * p, 1650, 0.04, 0.08 * volScale);
        break;
      default: // grass / dirt
        this.playFilteredNoise(0.065, 'lowpass', 520 * p, 240, 0.14 * volScale, 1.0);
        break;
    }
  }

  public playJump(material: string = 'grass') {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('jump', 120)) return;
    const p = this.pitchJitter(0.12);
    this.playTone('sine', 170 * p, 310, 0.1, 0.11);
    this.playFilteredNoise(0.08, 'bandpass', material === 'stone' ? 1100 : 520, 260, 0.11, 1.2);
  }

  public playLand(material: string = 'grass', impactSpeed: number = 6) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('land', 100)) return;
    const intensity = Math.min(1.5, Math.max(0.35, impactSpeed / 12));
    this.playTone('sine', 130, 48, 0.14, 0.22 * intensity);
    this.playFilteredNoise(
      0.12,
      'lowpass',
      material === 'stone' ? 900 : 480,
      140,
      0.24 * intensity,
      1.1
    );
  }

  public playSplash(intensity: number = 1.0) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('splash', 140)) return;
    const clamped = Math.max(0.25, Math.min(1.6, intensity));
    this.playFilteredNoise(0.34, 'bandpass', 1400, 380, 0.26 * clamped, 1.1);
    this.playFilteredNoise(0.22, 'highpass', 2200, 1100, 0.14 * clamped, 0.8, 0.03);
    this.playTone('sine', 260, 620, 0.12, 0.12 * clamped, 0.04);
    this.playTone('sine', 420, 880, 0.09, 0.08 * clamped, 0.1);
  }

  public playSwimStroke() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('swim', 380)) return;
    const p = this.pitchJitter(0.16);
    this.playFilteredNoise(0.2, 'bandpass', 620 * p, 280, 0.15, 1.5);
    this.playTone('sine', 220 * p, 390, 0.1, 0.07);
  }

  public playUnderwaterBubble() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('bubble', 650)) return;
    const base = 300 + Math.random() * 240;
    this.playTone('sine', base, base * 2.1, 0.11, 0.09);
  }

  public playFlightWhoosh(speedFactor: number = 1.0) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('whoosh', 420)) return;
    const vol = Math.min(0.12, 0.04 * speedFactor);
    this.playFilteredNoise(0.28, 'bandpass', 420 + speedFactor * 180, 220, vol, 1.6);
  }

  public playSlimeBounce() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('sine', 160, 520, 0.18, 0.24);
    this.playTone('triangle', 220, 640, 0.14, 0.12, 0.02);
  }

  public playEat() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(0.07, 'bandpass', 1500, 750, 0.18, 1.6, 0);
    this.playFilteredNoise(0.07, 'bandpass', 1750, 850, 0.18, 1.6, 0.09);
    this.playTone('sine', 300, 480, 0.06, 0.1, 0.17);
  }

  public playHurt() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('hurt', 120)) return;
    this.playTone('sawtooth', 260, 80, 0.2, 0.28);
    this.playFilteredNoise(0.1, 'lowpass', 600, 180, 0.2, 1.2);
  }

  public playShieldBlock() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('square', 460, 210, 0.12, 0.22);
    this.playTone('sine', 920, 480, 0.18, 0.16);
  }

  public playSwing() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(0.1, 'bandpass', 900, 350, 0.1, 1.8);
    this.playTone('triangle', 340 * this.pitchJitter(0.1), 120, 0.11, 0.1);
  }

  public playArrowShoot() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('triangle', 820, 190, 0.14, 0.22);
    this.playFilteredNoise(0.08, 'highpass', 1800, 900, 0.12);
  }

  public playArrowHit() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('sine', 340 * this.pitchJitter(0.1), 100, 0.08, 0.26);
    this.playFilteredNoise(0.05, 'bandpass', 1600, 800, 0.16);
  }

  public playCreeperHiss() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(1.1, 'highpass', 2400, 3400, 0.24, 1.2);
  }

  public playExplosion() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(0.95, 'lowpass', 850, 55, 0.5, 0.9);
    this.playTone('sawtooth', 110, 32, 0.55, 0.35);
  }

  public playThunder() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('thunder', 2000)) return;
    const wVol = Math.max(0.2, this.weatherVolume);
    this.playFilteredNoise(1.6, 'lowpass', 320, 48, 0.42 * wVol, 0.8);
    this.playTone('sawtooth', 95, 36, 0.8, 0.22 * wVol, 0.08);
  }

  public playMobSound(type: string) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay(`mob_${type}`, 1200)) return;
    const p = this.pitchJitter(0.15);
    switch (type) {
      case 'zombie':
        this.playTone('sawtooth', 120 * p, 82 * p, 0.32, 0.1);
        break;
      case 'skeleton':
        this.playFilteredNoise(0.07, 'bandpass', 2400 * p, 1400, 0.12, 3.0);
        this.playFilteredNoise(0.06, 'bandpass', 2100 * p, 1200, 0.1, 3.0, 0.09);
        break;
      case 'spider':
        this.playFilteredNoise(0.14, 'highpass', 3200 * p, 2200, 0.1, 2.0);
        break;
      case 'cow':
        this.playTone('sawtooth', 135 * p, 105 * p, 0.45, 0.09);
        break;
      case 'pig':
        this.playTone('triangle', 280 * p, 190 * p, 0.16, 0.1);
        break;
      case 'sheep':
        this.playTone('sawtooth', 240 * p, 210 * p, 0.28, 0.08);
        break;
      case 'chicken':
        this.playTone('sine', 640 * p, 480 * p, 0.09, 0.08);
        break;
      case 'enderman':
        this.playTone('sawtooth', 520 * p, 190 * p, 0.35, 0.14);
        break;
      case 'ender_dragon':
        this.playTone('sawtooth', 90, 42, 0.65, 0.22);
        break;
      case 'wither':
        this.playTone('sawtooth', 75, 36, 0.72, 0.24);
        this.playTone('square', 148, 92, 0.35, 0.12, 0.06);
        break;
      case 'warden':
        this.playTone('sine', 58, 28, 0.75, 0.26);
        this.playTone('triangle', 120, 62, 0.45, 0.16);
        break;
      case 'iron_golem':
        this.playTone('square', 110, 68, 0.22, 0.16);
        break;
    }
  }

  public playLevelUp() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.playTone('triangle', freq, freq, 0.2, 0.17, idx * 0.08);
    });
  }

  public playFizz() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (!this.canPlay('fizz', 120)) return;
    this.playFilteredNoise(0.42, 'highpass', 2600, 1400, 0.22, 1.3);
    this.playFilteredNoise(0.28, 'bandpass', 3800, 1900, 0.14, 1.8, 0.06);
  }

  public playBucketFill(isLava: boolean = false) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (isLava) {
      this.playFilteredNoise(0.22, 'lowpass', 650, 220, 0.22, 1.5);
      this.playTone('sine', 150, 230, 0.14, 0.15);
    } else {
      this.playFilteredNoise(0.22, 'bandpass', 1100, 520, 0.22, 1.2);
      this.playTone('sine', 340, 680, 0.11, 0.13);
    }
  }

  public playBucketEmpty(isLava: boolean = false) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    if (isLava) {
      this.playFilteredNoise(0.26, 'lowpass', 520, 180, 0.24, 1.3);
      this.playTone('triangle', 180, 110, 0.16, 0.14);
    } else {
      this.playSplash(0.65);
    }
  }

  public playCraft() {
    this.playPop();
  }

  public playLightningStrike() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(0.32, 'highpass', 2800, 900, 0.38, 1.0);
    this.playFilteredNoise(1.4, 'lowpass', 420, 45, 0.45, 0.85, 0.04);
    this.playTone('sawtooth', 980, 75, 0.26, 0.24);
  }

  public playFireballCast() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(0.28, 'bandpass', 950, 280, 0.28, 1.2);
    this.playTone('sawtooth', 320, 110, 0.2, 0.18);
  }

  public playSonicBoom() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('sine', 680, 90, 0.45, 0.34);
    this.playFilteredNoise(0.4, 'bandpass', 1800, 320, 0.26, 1.6);
  }

  public playGrapple() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('triangle', 520, 1280, 0.12, 0.22);
    this.playFilteredNoise(0.14, 'highpass', 2000, 1200, 0.14);
  }

  public playDash() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playFilteredNoise(0.22, 'bandpass', 780, 1650, 0.22, 1.4);
    this.playTone('sine', 240, 520, 0.14, 0.14);
  }

  public playCritHit() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('triangle', 680, 260, 0.11, 0.26);
    this.playTone('sine', 1240, 1620, 0.1, 0.18, 0.03);
  }

  public playTotemSave() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((f, idx) => {
      this.playTone('triangle', f, f * 1.02, 0.36, 0.22, idx * 0.055);
    });
  }

  public playWarp() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('sine', 260, 1180, 0.24, 0.24);
    this.playTone('triangle', 520, 210, 0.28, 0.14, 0.08);
  }

  public playDoor(open: boolean, isIron: boolean = false) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    const p = this.pitchJitter(0.12);
    if (isIron) {
      this.playTone('square', (open ? 220 : 180) * p, (open ? 340 : 120) * p, 0.14, 0.18);
      this.playFilteredNoise(0.12, 'bandpass', 1800, 900, 0.18, 2.5);
    } else {
      this.playTone('triangle', (open ? 160 : 210) * p, (open ? 240 : 110) * p, 0.12, 0.2);
      this.playFilteredNoise(0.09, 'bandpass', 540, 280, 0.16, 1.8);
    }
  }

  public playTrapdoor(open: boolean, isIron: boolean = false) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    const p = this.pitchJitter(0.14);
    this.playTone(isIron ? 'square' : 'triangle', (open ? 240 : 290) * p, (open ? 380 : 140) * p, 0.09, 0.17);
  }

  public playFenceGate(open: boolean) {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    const p = this.pitchJitter(0.15);
    this.playTone('triangle', (open ? 190 : 240) * p, (open ? 270 : 130) * p, 0.1, 0.18);
  }

  public playBell() {
    this.initCtx();
    if (!this.ctx || this.isSilent()) return;
    this.playTone('sine', 880, 875, 1.2, 0.28);
    this.playTone('sine', 1320, 1315, 0.9, 0.16, 0.01);
    this.playTone('triangle', 440, 438, 1.1, 0.18);
  }

  public playDecorPlace() {
    this.playBlockPlace('wood');
  }
}

export const sounds = new SoundManager();
