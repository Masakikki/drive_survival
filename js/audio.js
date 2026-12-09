import { CONFIG } from './config.js';

/**
 * Web Audio API シンセサイザー効果音＆エンジン音エンジン（音声ファイル不要）
 *
 * スマホブラウザの自動再生制限に対応し、ユーザー操作（ゲームスタート／ミュートボタン）で
 * AudioContext を解禁する。ミュート状態は localStorage に永続化する。
 */
export class SoundEngine {
  constructor(config = CONFIG) {
    this.config = config;
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;

    this._engineOsc1 = null;
    this._engineOsc2 = null;
    this._engineFilter = null;
    this._engineGain = null;

    this._lastWarnAt = 0;
    this.muted = this._loadMuted();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx || !this.masterGain) return;
        const now = this.ctx.currentTime;
        if (document.hidden) {
          this.masterGain.gain.setTargetAtTime(0, now, 0.03);
        } else {
          this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, now, 0.05);
        }
      });
    }
  }

  _loadMuted() {
    try {
      return localStorage.getItem(this.config.storageMuteKey) === '1';
    } catch {
      return false;
    }
  }

  _saveMuted(val) {
    try {
      localStorage.setItem(this.config.storageMuteKey, val ? '1' : '0');
    } catch {
      // プライベートモード等では無視
    }
  }

  get isMuted() {
    return this.muted;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    this._saveMuted(this.muted);
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, now, 0.03);
    }
    return this.muted;
  }

  toggleMute() {
    this.unlock();
    return this.setMuted(!this.muted);
  }

  /**
   * ユーザー操作内で呼び出して AudioContext を生成・再開する
   */
  unlock() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(this.ctx.destination);

      // 衝突音などに再利用する 0.25秒 ホワイトノイズバッファ
      const sampleCount = Math.floor(this.ctx.sampleRate * 0.25);
      this.noiseBuffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this._initEngineNodes();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  _initEngineNodes() {
    const ctx = this.ctx;
    this._engineFilter = ctx.createBiquadFilter();
    this._engineFilter.type = 'lowpass';
    this._engineFilter.frequency.value = 220;
    this._engineFilter.Q.value = 1.6;

    this._engineGain = ctx.createGain();
    this._engineGain.gain.value = 0;

    this._engineOsc1 = ctx.createOscillator();
    this._engineOsc1.type = 'sawtooth';
    this._engineOsc1.frequency.value = 54;

    this._engineOsc2 = ctx.createOscillator();
    this._engineOsc2.type = 'triangle';
    this._engineOsc2.frequency.value = 108;

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.45;

    this._engineOsc1.connect(this._engineFilter);
    this._engineOsc2.connect(osc2Gain);
    osc2Gain.connect(this._engineFilter);

    this._engineFilter.connect(this._engineGain);
    this._engineGain.connect(this.masterGain);

    this._engineOsc1.start();
    this._engineOsc2.start();
  }

  _ready() {
    return Boolean(this.ctx && this.masterGain && !this.muted && this.ctx.state === 'running');
  }

  /**
   * エンジン音を速度・状態に応じて連続更新する
   */
  updateEngine(speed, maxSpeed, mode = 'idle') {
    if (!this.ctx || !this._engineGain) return;
    const now = this.ctx.currentTime;

    if (this.muted || mode === 'idle' || (typeof document !== 'undefined' && document.hidden)) {
      this._engineGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    if (mode === 'parked') {
      // アイドリング音（低回転で静か）
      this._engineOsc1.frequency.setTargetAtTime(44, now, 0.08);
      this._engineOsc2.frequency.setTargetAtTime(88, now, 0.08);
      this._engineFilter.frequency.setTargetAtTime(160, now, 0.08);
      this._engineGain.gain.setTargetAtTime(0.035, now, 0.08);
      return;
    }

    const ratio = Math.max(0, Math.min(1, speed / Math.max(1, maxSpeed)));
    const baseHz = 50 + ratio * 66;
    this._engineOsc1.frequency.setTargetAtTime(baseHz, now, 0.05);
    this._engineOsc2.frequency.setTargetAtTime(baseHz * 2.01, now, 0.05);
    this._engineFilter.frequency.setTargetAtTime(190 + ratio * 290, now, 0.05);
    this._engineGain.gain.setTargetAtTime(0.05 + ratio * 0.055, now, 0.06);
  }

  _playTone(freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.25, delay = 0) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const t1 = t0 + duration;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t0);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t1);
    }

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + Math.min(0.014, duration * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t1);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t1 + 0.01);
  }

  /**
   * UIボタン等のクリック音
   */
  playClick() {
    this._playTone(620, 920, 0.045, 'triangle', 0.16);
  }

  /**
   * 車線変更音
   */
  playLaneChange() {
    this._playTone(280, 440, 0.08, 'triangle', 0.18);
  }

  /**
   * 衝突・追突音
   */
  playCollision(kind = 'rear') {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 重低音インパクト
    this._playTone(kind === 'rear' ? 155 : 190, 42, 0.22, 'sawtooth', 0.42);

    // 金属・タイヤ擦過ノイズバースト
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(950, now);
      filter.Q.value = 1.4;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.22);
    }
  }

  /**
   * 施設接近チャイム
   */
  playFacilityApproach() {
    this._playTone(659.25, 659.25, 0.11, 'sine', 0.18, 0);
    this._playTone(880.0, 880.0, 0.18, 'sine', 0.2, 0.1);
  }

  /**
   * 施設停車ジングル
   */
  playStopJingle() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._playTone(freq, freq, 0.14, 'triangle', 0.22, idx * 0.08);
    });
  }

  /**
   * ゲージ危険域の警告音（2.2秒間隔で間引き）
   */
  playDangerWarn() {
    const nowMs = performance.now();
    if (nowMs - this._lastWarnAt < 2200) return;
    this._lastWarnAt = nowMs;
    this._playTone(880, 880, 0.075, 'square', 0.09, 0);
    this._playTone(880, 880, 0.075, 'square', 0.09, 0.11);
  }

  /**
   * ゲームオーバー音
   */
  playGameOver() {
    this._playTone(392.0, 369.99, 0.18, 'sawtooth', 0.22, 0);
    this._playTone(329.63, 311.13, 0.18, 'sawtooth', 0.22, 0.17);
    this._playTone(261.63, 196.0, 0.38, 'sawtooth', 0.25, 0.34);
  }

  /**
   * 結果画面（称号獲得）ファンファーレ
   */
  playResultFanfare(isHighlight = false) {
    const notes = isHighlight
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [440.0, 554.37, 659.25, 880.0];
    notes.forEach((freq, idx) => {
      const dur = idx === notes.length - 1 ? 0.34 : 0.11;
      this._playTone(freq, freq, dur, 'triangle', 0.2, idx * 0.09);
    });
  }
}
