import type { FireworkType, MusicTrackId } from '../types/fireworks';

/**
 * Bộ tổng hợp âm thanh thời gian thực bằng Web Audio API:
 * - Không phụ thuộc file MP3 bên ngoài, chạy tức thì 100% offline/online.
 * - Tiếng pháo hoa đa lớp (phóng, rít, nổ sub-bass, crackle lách tách) có Stereo Panning theo không gian 3D.
 * - 3 bản nhạc nhẹ du dương (Piano ấm áp, Celesta ánh sao, Ambient ngân hà) với scheduler chính xác.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private sfxReverbSend: GainNode | null = null;
  private musicDelayL: DelayNode | null = null;
  private musicDelayR: DelayNode | null = null;

  private whiteNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;

  private isMuted = false;
  private sfxVolume = 0.8;
  private musicVolume = 0.55;
  private musicEnabled = true;
  private trackId: MusicTrackId = 'midnight-piano';

  private schedulerTimer: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private lastFountainTime = 0;

  public init(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master compressor để nhiều quả pháo nổ cùng lúc vẫn chắc khỏe, không bị méo tiếng
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4.5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.22;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.isMuted ? 0 : 1;
    this.masterGain = masterGain;

    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Kênh tiếng pháo hoa
    const sfxGain = ctx.createGain();
    sfxGain.gain.value = this.sfxVolume;
    sfxGain.connect(compressor);
    this.sfxGain = sfxGain;

    // Reverb không gian bầu trời đêm rộng lớn trên mặt nước
    const reverb = ctx.createConvolver();
    reverb.buffer = this.createNightSkyImpulse(ctx, 2.7, 2.4);
    this.reverbNode = reverb;

    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.42;
    reverb.connect(reverbWet);
    reverbWet.connect(compressor);

    const sfxReverbSend = ctx.createGain();
    sfxReverbSend.gain.value = 0.65;
    sfxReverbSend.connect(reverb);
    this.sfxReverbSend = sfxReverbSend;

    // Kênh nhạc nền nhẹ với stereo delay êm dịu
    const musicGain = ctx.createGain();
    musicGain.gain.value = this.musicEnabled ? this.musicVolume : 0;
    musicGain.connect(compressor);
    this.musicGain = musicGain;

    // Stereo ping-pong delay nhẹ cho tiếng đàn
    const delayL = ctx.createDelay(1.0);
    const delayR = ctx.createDelay(1.0);
    delayL.delayTime.value = 0.34;
    delayR.delayTime.value = 0.51;

    const delayFeedbackL = ctx.createGain();
    const delayFeedbackR = ctx.createGain();
    delayFeedbackL.gain.value = 0.24;
    delayFeedbackR.gain.value = 0.22;

    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 1700;

    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.24;

    delayL.connect(delayFeedbackL);
    delayFeedbackL.connect(delayR);
    delayR.connect(delayFeedbackR);
    delayFeedbackR.connect(delayL);

    delayL.connect(delayFilter);
    delayR.connect(delayFilter);
    delayFilter.connect(delayWet);
    delayWet.connect(musicGain);
    delayWet.connect(reverb);

    this.musicDelayL = delayL;
    this.musicDelayR = delayR;

    // Tạo sẵn buffer nhiễu để tái sử dụng liên tục ở 60fps không tốn CPU
    this.whiteNoiseBuffer = this.createNoiseBuffer(ctx, 2.2, 'white');
    this.brownNoiseBuffer = this.createNoiseBuffer(ctx, 2.2, 'brown');

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    if (this.musicEnabled) {
      this.startMusicLoop();
    }
  }

  public async resume(): Promise<void> {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.04);
    }
  }

  public setSfxVolume(vol: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.05);
    }
  }

  public setMusicVolume(vol: number): void {
    this.musicVolume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.musicGain && this.musicEnabled) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.08);
    }
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (!this.ctx) return;

    if (this.musicGain) {
      this.musicGain.gain.setTargetAtTime(
        enabled ? this.musicVolume : 0,
        this.ctx.currentTime,
        0.15
      );
    }

    if (enabled) {
      this.startMusicLoop();
    } else {
      this.stopMusicLoop();
    }
  }

  public setTrack(trackId: MusicTrackId): void {
    if (this.trackId === trackId) return;
    this.trackId = trackId;
    this.currentStep = 0;
    if (this.ctx) {
      this.nextStepTime = this.ctx.currentTime + 0.12;
    }
  }

  // ============================================================================
  // HIỆU ỨNG TIẾNG PHÁO HOA 3D
  // ============================================================================

  public playLaunch(worldX: number, worldZ: number, withWhistle = false): void {
    if (!this.ctx || !this.sfxGain || this.isMuted || this.sfxVolume <= 0.01) return;
    if (this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const distAtten = this.distanceAttenuation(worldZ);
    const pan = this.createPanner(worldX);
    pan.connect(this.sfxGain);
    if (this.sfxReverbSend) {
      const send = ctx.createGain();
      send.gain.value = 0.28;
      pan.connect(send);
      send.connect(this.sfxReverbSend);
    }

    // 1. Tiếng đẩy ống phóng "phụt" trầm ấm
    const thumpOsc = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thumpOsc.type = 'sine';
    thumpOsc.frequency.setValueAtTime(118, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(42, now + 0.15);

    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.24 * distAtten, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(pan);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.2);

    // 2. Luồng khí xé gió bay lên
    if (this.brownNoiseBuffer) {
      const air = ctx.createBufferSource();
      air.buffer = this.brownNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.6;
      filter.frequency.setValueAtTime(340, now);
      filter.frequency.exponentialRampToValueAtTime(1150, now + 0.35);

      const airGain = ctx.createGain();
      airGain.gain.setValueAtTime(0.001, now);
      airGain.gain.linearRampToValueAtTime(0.16 * distAtten, now + 0.03);
      airGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

      air.connect(filter);
      filter.connect(airGain);
      airGain.connect(pan);
      air.start(now, Math.random() * 0.5, 0.45);
    }

    // 3. Tiếng rít vút lên trời (whistle) cho một số quả đặc biệt
    if (withWhistle) {
      const whistle = ctx.createOscillator();
      const wGain = ctx.createGain();
      const baseFreq = 640 + Math.random() * 260;

      whistle.type = 'sine';
      whistle.frequency.setValueAtTime(baseFreq, now + 0.03);
      whistle.frequency.exponentialRampToValueAtTime(baseFreq * 1.95, now + 0.48);
      whistle.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, now + 0.88);

      wGain.gain.setValueAtTime(0.001, now + 0.03);
      wGain.gain.linearRampToValueAtTime(0.036 * distAtten, now + 0.14);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);

      whistle.connect(wGain);
      wGain.connect(pan);
      whistle.start(now + 0.03);
      whistle.stop(now + 0.95);
    }
  }

  public playExplosion(
    type: FireworkType,
    worldX: number,
    worldZ: number,
    intensity = 1
  ): void {
    if (!this.ctx || !this.sfxGain || this.isMuted || this.sfxVolume <= 0.01) return;
    if (this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime + Math.min(0.05, Math.abs(worldZ) * 0.0007);
    const atten = this.distanceAttenuation(worldZ) * intensity;

    const pan = this.createPanner(worldX);
    pan.connect(this.sfxGain);

    if (this.sfxReverbSend) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.72;
      pan.connect(revSend);
      revSend.connect(this.sfxReverbSend);
    }

    // Hệ số trầm / sắc theo loại pháo
    const isHeavy =
      type === 'brocade' || type === 'willow' || type === 'chrysanthemum' || type === 'palm';
    const isCrisp = type === 'crossette' || type === 'ring' || type === 'double_ring';

    // 1. Sub-bass Boom ("BÙM" sâu chắc)
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    const startFreq = isHeavy ? 115 : 138;
    const endFreq = isHeavy ? 27 : 34;
    const subDur = isHeavy ? 0.52 : 0.36;

    subOsc.frequency.setValueAtTime(startFreq, now);
    subOsc.frequency.exponentialRampToValueAtTime(endFreq, now + subDur);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime((isHeavy ? 0.58 : 0.44) * atten, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + subDur);

    subOsc.connect(subGain);
    subGain.connect(pan);
    subOsc.start(now);
    subOsc.stop(now + subDur + 0.03);

    // 2. Thân tiếng nổ dày ấm (Low-passed Brown Noise)
    if (this.brownNoiseBuffer) {
      const bodySrc = ctx.createBufferSource();
      bodySrc.buffer = this.brownNoiseBuffer;

      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.Q.value = 0.9;
      lpf.frequency.setValueAtTime(isCrisp ? 2200 : 1550, now);
      lpf.frequency.exponentialRampToValueAtTime(140, now + 0.55);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.001, now);
      bodyGain.gain.linearRampToValueAtTime(0.62 * atten, now + 0.006);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, now + (isHeavy ? 0.72 : 0.52));

      bodySrc.connect(lpf);
      lpf.connect(bodyGain);
      bodyGain.connect(pan);
      bodySrc.start(now, Math.random() * 0.4, 0.78);
    }

    // 3. Tiếng xé không khí sắc nét ("ĐOÀNG")
    if (this.whiteNoiseBuffer) {
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = this.whiteNoiseBuffer;

      const bpf = ctx.createBiquadFilter();
      bpf.type = 'bandpass';
      bpf.frequency.value = isCrisp ? 1850 : 1150;
      bpf.Q.value = 0.75;

      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.linearRampToValueAtTime((isCrisp ? 0.42 : 0.3) * atten, now + 0.003);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      crackSrc.connect(bpf);
      bpf.connect(crackGain);
      crackGain.connect(pan);
      crackSrc.start(now, Math.random() * 0.6, 0.25);
    }

    // 4. Chuỗi nổ lách tách (Crackle / Secondary pops)
    if (type === 'brocade' || type === 'crossette' || (type === 'chrysanthemum' && Math.random() < 0.45)) {
      const count = type === 'brocade' ? 22 : type === 'crossette' ? 14 : 12;
      const delayBase = type === 'crossette' ? 0.42 : 0.48;
      this.scheduleCrackles(worldX, worldZ, count, delayBase, atten);
    }
  }

  public playSecondaryPop(worldX: number, worldZ: number): void {
    if (!this.ctx || !this.sfxGain || this.isMuted || this.sfxVolume <= 0.01) return;
    if (this.ctx.state !== 'running' || !this.whiteNoiseBuffer) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const atten = this.distanceAttenuation(worldZ);
    const pan = this.createPanner(worldX);
    pan.connect(this.sfxGain);

    const src = ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;

    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = 1700 + Math.random() * 1400;
    bpf.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11 * atten, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    src.connect(bpf);
    bpf.connect(gain);
    gain.connect(pan);
    src.start(now, Math.random() * 1.1, 0.11);
  }

  public playFountainTick(worldX: number): void {
    if (!this.ctx || !this.sfxGain || this.isMuted || this.sfxVolume <= 0.01) return;
    if (this.ctx.state !== 'running' || !this.whiteNoiseBuffer) return;

    const now = this.ctx.currentTime;
    if (now - this.lastFountainTime < 0.07) return;
    this.lastFountainTime = now;

    const pan = this.createPanner(worldX);
    pan.connect(this.sfxGain);

    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;

    const hpf = this.ctx.createBiquadFilter();
    hpf.type = 'bandpass';
    hpf.frequency.value = 3200 + Math.random() * 1600;
    hpf.Q.value = 1.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.038, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    src.connect(hpf);
    hpf.connect(gain);
    gain.connect(pan);
    src.start(now, Math.random() * 1.2, 0.11);
  }

  private scheduleCrackles(
    worldX: number,
    _worldZ: number,
    count: number,
    delayBase: number,
    atten: number
  ): void {
    if (!this.ctx || !this.sfxGain || !this.whiteNoiseBuffer) return;
    const ctx = this.ctx;
    const baseTime = ctx.currentTime + delayBase;

    for (let i = 0; i < count; i++) {
      const t = baseTime + Math.random() * 1.05;
      const offsetX = worldX + (Math.random() - 0.5) * 26;
      const pan = this.createPanner(offsetX);
      pan.connect(this.sfxGain);
      if (this.sfxReverbSend) {
        const send = ctx.createGain();
        send.gain.value = 0.35;
        pan.connect(send);
        send.connect(this.sfxReverbSend);
      }

      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;

      const bpf = ctx.createBiquadFilter();
      bpf.type = 'bandpass';
      bpf.frequency.value = 2100 + Math.random() * 2400;
      bpf.Q.value = 1.8;

      const g = ctx.createGain();
      const peak = (0.045 + Math.random() * 0.065) * atten;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.045 + Math.random() * 0.035);

      src.connect(bpf);
      bpf.connect(g);
      g.connect(pan);
      src.start(t, Math.random() * 1.4, 0.09);
    }
  }

  // ============================================================================
  // TRÌNH PHÁT NHẠC NHẸ DU DƯƠNG (AMBIENT PIANO / CELESTA / PAD)
  // ============================================================================

  private startMusicLoop(): void {
    if (this.schedulerTimer !== null || !this.ctx) return;
    this.nextStepTime = this.ctx.currentTime + 0.15;
    this.schedulerTimer = window.setInterval(() => {
      this.scheduleMusicAhead();
    }, 80);
  }

  private stopMusicLoop(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private scheduleMusicAhead(): void {
    if (!this.ctx || !this.musicEnabled || this.ctx.state !== 'running') return;

    const lookahead = 0.25;
    while (this.nextStepTime < this.ctx.currentTime + lookahead) {
      this.triggerMusicStep(this.currentStep % 64, this.nextStepTime);
      const stepDur = this.getStepDuration();
      this.nextStepTime += stepDur;
      this.currentStep++;

      // Tự động luân chuyển êm ái qua 3 giai điệu nhẹ sau mỗi 2 vòng (128 bước)
      if (this.currentStep >= 128) {
        this.currentStep = 0;
        const order: MusicTrackId[] = ['midnight-piano', 'starlight-box', 'serene-pad'];
        const nextIdx = (order.indexOf(this.trackId) + 1) % order.length;
        this.trackId = order[nextIdx];
      }
    }
  }

  private getStepDuration(): number {
    // Mỗi step = 1 nốt móc đơn (eighth note)
    switch (this.trackId) {
      case 'midnight-piano':
        return 60 / 66 / 2;
      case 'starlight-box':
        return 60 / 74 / 2;
      case 'serene-pad':
        return 60 / 58 / 2;
    }
  }

  private triggerMusicStep(step: number, time: number): void {
    if (this.trackId === 'midnight-piano') {
      this.playMidnightPianoStep(step, time);
    } else if (this.trackId === 'starlight-box') {
      this.playStarlightBoxStep(step, time);
    } else {
      this.playSerenePadStep(step, time);
    }
  }

  // Bản 1: Đêm Giao Thừa Êm Đềm (Fmaj7 - G6 - Em7 - Am9 | Dm9 - G13 - Cmaj9 - Cmaj7)
  private playMidnightPianoStep(step: number, time: number): void {
    const bar = Math.floor(step / 8); // 0..7
    const beatInBar = step % 8;

    const chords: number[][] = [
      [53, 60, 64, 69], // Fmaj7: F3 C4 E4 A4
      [55, 62, 64, 71], // G6: G3 D4 E4 B4
      [52, 59, 62, 67], // Em7: E3 B3 D4 G4
      [57, 64, 67, 71], // Am9: A3 E4 G4 B4
      [50, 57, 60, 64], // Dm9: D3 A3 C4 E4
      [55, 62, 65, 69], // G13sus: G3 D4 F4 A4
      [48, 55, 59, 62], // Cmaj9: C3 G3 B3 D4
      [48, 55, 60, 64], // Cmaj7: C3 G3 C4 E4
    ];

    const chord = chords[bar];

    // Warm pad nhẹ nhàng giữ hợp âm ở đầu mỗi ô nhịp
    if (beatInBar === 0) {
      this.playWarmPad(
        chord.map((n) => this.midiToFreq(n)),
        this.getStepDuration() * 8.2,
        time,
        0.045
      );
    }

    // Tay trái rải nhẹ nhàng: 0, 2, 4, 6
    const arpMap: Record<number, number> = {
      0: chord[0],
      2: chord[1],
      4: chord[2],
      6: chord[3],
      7: chord[2],
    };
    if (arpMap[beatInBar] !== undefined) {
      const vel = beatInBar === 0 ? 0.14 : 0.09;
      this.playPianoNote(this.midiToFreq(arpMap[beatInBar]), time, 2.3, vel, -0.2);
    }

    // Giai điệu chính tinh tế (quãng cao ấm áp)
    const melody: Record<number, number> = {
      0: 76, // E5
      3: 79, // G5
      5: 76, // E5
      8: 74, // D5
      11: 76, // E5
      14: 79, // G5
      16: 83, // B5
      19: 79, // G5
      22: 76, // E5
      24: 74, // D5
      26: 72, // C5
      30: 71, // B4
      32: 72, // C5
      35: 76, // E5
      38: 77, // F5
      40: 76, // E5
      43: 74, // D5
      46: 72, // C5
      48: 74, // D5
      52: 76, // E5
      56: 79, // G5
      60: 76, // E5
    };

    if (melody[step] !== undefined) {
      this.playPianoNote(this.midiToFreq(melody[step]), time, 2.8, 0.15, 0.2);
    }
  }

  // Bản 2: Ánh Sao Bến Cảng (Celesta & Harp trên Cmaj9 - G/B - Am7 - Fmaj7)
  private playStarlightBoxStep(step: number, time: number): void {
    const bar = Math.floor(step / 8);
    const beatInBar = step % 8;

    const arps: number[][] = [
      [60, 67, 71, 74, 76, 74, 71, 67], // Cmaj9
      [59, 67, 71, 74, 79, 74, 71, 67], // G/B
      [57, 64, 67, 72, 76, 72, 67, 64], // Am7
      [53, 60, 64, 69, 72, 69, 64, 60], // Fmaj7
      [60, 67, 72, 76, 79, 76, 72, 67], // C
      [55, 62, 67, 71, 74, 71, 67, 62], // G
      [50, 57, 60, 65, 69, 65, 60, 57], // Dm7
      [55, 62, 65, 69, 72, 71, 67, 62], // G13 -> G
    ];

    if (beatInBar === 0) {
      const base = arps[bar][0] - 12;
      this.playWarmPad(
        [this.midiToFreq(base), this.midiToFreq(arps[bar][1]), this.midiToFreq(arps[bar][2])],
        this.getStepDuration() * 8.1,
        time,
        0.04
      );
    }

    const note = arps[bar][beatInBar];
    const pan = ((beatInBar - 3.5) / 3.5) * 0.45;
    this.playCelestaNote(this.midiToFreq(note), time, 1.9, 0.1, pan);

    // Điểm thêm tiếng chuông cao lấp lánh
    const sparkles: Record<number, number> = {
      0: 84,
      6: 83,
      12: 88,
      16: 86,
      22: 84,
      28: 81,
      32: 84,
      40: 83,
      48: 81,
      54: 79,
      58: 83,
    };
    if (sparkles[step] !== undefined) {
      this.playCelestaNote(this.midiToFreq(sparkles[step]), time, 2.6, 0.085, -0.25);
    }
  }

  // Bản 3: Tĩnh Lặng Ngân Hà (Ambient Pad chậm rãi & chuông ngũ cung)
  private playSerenePadStep(step: number, time: number): void {
    const bar = Math.floor(step / 16); // mỗi hợp âm kéo dài 2 ô nhịp (16 steps)
    const stepIn16 = step % 16;

    const ambientChords: number[][] = [
      [43, 55, 59, 62, 66], // Gmaj7
      [40, 52, 59, 64, 67], // Em9
      [48, 55, 60, 64, 71], // Cmaj7
      [45, 55, 60, 64, 69], // Am9
    ];

    if (stepIn16 === 0) {
      const chord = ambientChords[bar % ambientChords.length];
      this.playWarmPad(
        chord.map((n) => this.midiToFreq(n)),
        this.getStepDuration() * 16.5,
        time,
        0.055
      );
    }

    const pentatonicBells: Record<number, number> = {
      2: 79,
      7: 83,
      11: 78,
      18: 76,
      23: 79,
      28: 86,
      34: 83,
      41: 79,
      46: 76,
      51: 74,
      57: 79,
      62: 81,
    };
    if (pentatonicBells[step] !== undefined) {
      const pan = Math.sin(step * 0.7) * 0.45;
      this.playPianoNote(this.midiToFreq(pentatonicBells[step]), time, 3.6, 0.1, pan);
    }
  }

  private playPianoNote(
    freq: number,
    time: number,
    duration: number,
    velocity: number,
    panVal = 0
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const ctx = this.ctx;

    const panner = ctx.createStereoPanner();
    panner.pan.value = panVal;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.6;
    filter.frequency.setValueAtTime(Math.min(3400, freq * 5.2), time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(420, freq * 1.6), time + duration * 0.7);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.016);
    env.gain.exponentialRampToValueAtTime(0.0008, time + duration);

    // 3 hài âm giúp tiếng piano điện ấm và giàu nhạc tính
    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, time);

    const o2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2, time);
    g2.gain.setValueAtTime(0.28, time);
    g2.gain.exponentialRampToValueAtTime(0.04, time + duration * 0.5);

    const o3 = ctx.createOscillator();
    const g3 = ctx.createGain();
    o3.type = 'triangle';
    o3.frequency.setValueAtTime(freq * 3, time);
    g3.gain.setValueAtTime(0.08, time);
    g3.gain.exponentialRampToValueAtTime(0.005, time + 0.35);

    o1.connect(filter);
    o2.connect(g2);
    g2.connect(filter);
    o3.connect(g3);
    g3.connect(filter);

    filter.connect(env);
    env.connect(panner);
    panner.connect(this.musicGain);

    if (this.musicDelayL && this.musicDelayR) {
      const send = ctx.createGain();
      send.gain.value = 0.35;
      panner.connect(send);
      send.connect(panVal < 0 ? this.musicDelayL : this.musicDelayR);
    }

    o1.start(time);
    o2.start(time);
    o3.start(time);
    o1.stop(time + duration + 0.05);
    o2.stop(time + duration + 0.05);
    o3.stop(time + 0.4);
  }

  private playCelestaNote(
    freq: number,
    time: number,
    duration: number,
    velocity: number,
    panVal = 0
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const ctx = this.ctx;

    const panner = ctx.createStereoPanner();
    panner.pan.value = panVal;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0005, time + duration);

    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, time);

    const o2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2, time);
    g2.gain.setValueAtTime(0.22, time);
    g2.gain.exponentialRampToValueAtTime(0.02, time + duration * 0.45);

    const o4 = ctx.createOscillator();
    const g4 = ctx.createGain();
    o4.type = 'sine';
    o4.frequency.setValueAtTime(freq * 4, time);
    g4.gain.setValueAtTime(0.045, time);
    g4.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

    o1.connect(env);
    o2.connect(g2);
    g2.connect(env);
    o4.connect(g4);
    g4.connect(env);

    env.connect(panner);
    panner.connect(this.musicGain);

    if (this.musicDelayL && this.musicDelayR) {
      const send = ctx.createGain();
      send.gain.value = 0.42;
      panner.connect(send);
      send.connect(panVal < 0 ? this.musicDelayL : this.musicDelayR);
    }

    o1.start(time);
    o2.start(time);
    o4.start(time);
    o1.stop(time + duration + 0.05);
    o2.stop(time + duration + 0.05);
    o4.stop(time + 0.18);
  }

  private playWarmPad(freqs: number[], duration: number, time: number, level: number): void {
    if (!this.ctx || !this.musicGain) return;
    const ctx = this.ctx;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 540;
    filter.Q.value = 0.7;

    const env = ctx.createGain();
    const perNoteLevel = level / Math.max(1, freqs.length * 0.55);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(perNoteLevel, time + Math.min(1.1, duration * 0.3));
    env.gain.setValueAtTime(perNoteLevel * 0.85, time + duration * 0.68);
    env.gain.exponentialRampToValueAtTime(0.0005, time + duration);

    filter.connect(env);
    env.connect(this.musicGain);

    if (this.reverbNode) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.3;
      env.connect(revSend);
      revSend.connect(this.reverbNode);
    }

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(f, time);
      osc.detune.setValueAtTime(idx % 2 === 0 ? -4.5 : 4.5, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + duration + 0.05);
    });
  }

  // ============================================================================
  // HÀM TIỆN ÍCH AUDIO
  // ============================================================================

  private midiToFreq(midi: number): number {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  private createPanner(worldX: number): StereoPannerNode {
    const pan = this.ctx!.createStereoPanner();
    pan.pan.value = Math.max(-0.85, Math.min(0.85, worldX / 68));
    return pan;
  }

  private distanceAttenuation(worldZ: number): number {
    const dist = Math.max(15, Math.abs(worldZ) + 25);
    return Math.max(0.42, Math.min(1.05, 55 / dist));
  }

  private createNoiseBuffer(
    ctx: AudioContext,
    seconds: number,
    kind: 'white' | 'brown'
  ): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    if (kind === 'white') {
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    } else {
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.035 * white) / 1.035;
        data[i] = lastOut * 3.1;
      }
    }
    return buffer;
  }

  private createNightSkyImpulse(
    ctx: AudioContext,
    seconds: number,
    decay: number
  ): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const impulse = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        const raw = (Math.random() * 2 - 1) * env;
        // Làm mềm âm vang cao tần để nghe giống không gian rộng mở ngoài trời
        lp = lp * 0.72 + raw * 0.28;
        channelData[i] = lp;
      }
    }
    return impulse;
  }

  public dispose(): void {
    this.stopMusicLoop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
