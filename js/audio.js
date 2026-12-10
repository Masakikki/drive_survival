import { CONFIG } from './config.js';

/**
 * Web Audio API シンセサイザー効果音＆エンジン音エンジン（音声ファイル不要）
 *
 * スマホブラウザの自動再生制限・バックグラウンド中断（suspended / interrupted）に対応し、
 * 開始・リスタート共通の prepareForRun() で AudioContext 解禁とエンジン音ノード再構築を行う。
 */
export class SoundEngine {
  constructor(config = CONFIG, options = {}) {
    this.config = config;
    this._audioContextFactory = options.audioContextFactory || null;
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;

    this._engineOsc1 = null;
    this._engineOsc2 = null;
    this._engineOsc2Gain = null;
    this._engineFilter = null;
    this._engineGain = null;
    this._engineIdleApplied = false;
    this._resumePromise = null;

    this._lastWarnAt = 0;
    this._lastBrakeSfxAt = 0;
    this.muted = this._loadMuted();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx || !this.masterGain) return;
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        if (document.hidden) {
          this.masterGain.gain.setTargetAtTime(0, now, 0.03);
        } else {
          if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
            this.ctx.resume().catch(() => {});
          }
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
      if (this.muted && this._engineGain && !this._engineIdleApplied) {
        this._engineGain.gain.cancelScheduledValues(now);
        this._engineGain.gain.setTargetAtTime(0, now, 0.04);
        this._engineIdleApplied = true;
      }
    }
    return this.muted;
  }

  toggleMute() {
    this.unlock();
    return this.setMuted(!this.muted);
  }

  _createAudioContext() {
    if (this._audioContextFactory) {
      return this._audioContextFactory();
    }
    const g = typeof window !== 'undefined' ? window : globalThis;
    const AudioCtx = g.AudioContext || g.webkitAudioContext;
    return AudioCtx ? new AudioCtx() : null;
  }

  _playSilentUnlockPulse() {
    if (!this.ctx || !this.masterGain) return;
    try {
      const buf = this.ctx.createBuffer(1, 1, this.ctx.sampleRate || 44100);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.masterGain);
      src.start(0);
    } catch {
      // モック環境や再生不可タイミングは無視
    }
  }

  /**
   * ユーザー操作内で呼び出して AudioContext を生成・再開する
   */
  unlock() {
    if (this.ctx && this.ctx.state === 'closed') {
      this._teardownEngineNodes();
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }

    if (!this.ctx) {
      const created = this._createAudioContext();
      if (!created) return false;
      this.ctx = created;
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(this.ctx.destination);

      // 衝突音などに再利用する 0.25秒 ホワイトノイズバッファ
      const sampleRate = this.ctx.sampleRate || 44100;
      const sampleCount = Math.max(1, Math.floor(sampleRate * 0.25));
      this.noiseBuffer = this.ctx.createBuffer(1, sampleCount, sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this._initEngineNodes();
    }

    if (this.ctx.state !== 'running') {
      const res = this.ctx.resume();
      this._resumePromise =
        res && typeof res.catch === 'function' ? res.catch(() => {}) : null;
      this._playSilentUnlockPulse();
    }
    return true;
  }

  /**
   * 開始・リスタート共通の音初期化処理。
   * 再プレイ時に残留した AudioParam スケジュールや停止中オシレータを確実に復旧する。
   */
  prepareForRun() {
    if (!this.unlock() || !this.ctx || !this.masterGain) {
      return false;
    }
    const now = this.ctx.currentTime || 0;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.45, now);

    this._initEngineNodes();
    this._lastWarnAt = 0;
    this._engineIdleApplied = false;
    return true;
  }

  /**
   * 走行中のユーザー操作で割り込み停止した AudioContext を復帰させる
   */
  ensureRunning() {
    if (!this.ctx) return false;
    if (this.ctx.state === 'closed') {
      return this.prepareForRun();
    }
    if (this.ctx.state !== 'running') {
      const res = this.ctx.resume();
      this._resumePromise =
        res && typeof res.catch === 'function' ? res.catch(() => {}) : null;
      this._playSilentUnlockPulse();
    }
    return true;
  }

  _teardownEngineNodes() {
    for (const osc of [this._engineOsc1, this._engineOsc2]) {
      if (!osc) continue;
      try {
        osc.stop();
      } catch {
        // 既に停止済みなら無視
      }
      try {
        osc.disconnect();
      } catch {
        // 無視
      }
    }
    for (const node of [this._engineOsc2Gain, this._engineFilter, this._engineGain]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // 無視
      }
    }
    this._engineOsc1 = null;
    this._engineOsc2 = null;
    this._engineOsc2Gain = null;
    this._engineFilter = null;
    this._engineGain = null;
  }

  _initEngineNodes() {
    if (!this.ctx || !this.masterGain) return;
    this._teardownEngineNodes();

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

    this._engineOsc2Gain = ctx.createGain();
    this._engineOsc2Gain.gain.value = 0.45;

    this._engineOsc1.connect(this._engineFilter);
    this._engineOsc2.connect(this._engineOsc2Gain);
    this._engineOsc2Gain.connect(this._engineFilter);

    this._engineFilter.connect(this._engineGain);
    this._engineGain.connect(this.masterGain);

    this._engineOsc1.start();
    this._engineOsc2.start();
    this._engineIdleApplied = false;
  }

  _canEmitSound() {
    return Boolean(this.ctx && this.masterGain && !this.muted);
  }

  /**
   * エンジン音を速度・状態に応じて連続更新する
   */
  updateEngine(speed, maxSpeed, mode = 'idle') {
    if (!this.ctx || !this.masterGain) return;
    if (
      !this._engineGain ||
      !this._engineOsc1 ||
      !this._engineOsc2 ||
      !this._engineFilter
    ) {
      this._initEngineNodes();
    }
    const now = this.ctx.currentTime || 0;
    const hidden = typeof document !== 'undefined' && document.hidden;

    if (this.muted || mode === 'idle' || hidden) {
      // ゲームオーバー画面等で毎フレーム setTargetAtTime を連打しない（1回だけ減衰スケジュール）
      if (!this._engineIdleApplied) {
        this._engineGain.gain.cancelScheduledValues(now);
        this._engineGain.gain.setTargetAtTime(0, now, 0.06);
        this._engineIdleApplied = true;
      }
      return;
    }

    if (this._engineIdleApplied) {
      this._engineGain.gain.cancelScheduledValues(now);
      this._engineOsc1.frequency.cancelScheduledValues(now);
      this._engineOsc2.frequency.cancelScheduledValues(now);
      this._engineFilter.frequency.cancelScheduledValues(now);
      this._engineIdleApplied = false;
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

  _scheduleTone(freqStart, freqEnd, duration, type, gainPeak, delay) {
    if (!this._canEmitSound()) return;
    const ctx = this.ctx;
    const t0 = (ctx.currentTime || 0) + delay;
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

  _playTone(freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.25, delay = 0) {
    if (!this._canEmitSound()) return;
    if (this.ctx.state === 'running') {
      this._scheduleTone(freqStart, freqEnd, duration, type, gainPeak, delay);
      return;
    }
    const res = this.ctx.resume();
    if (res && typeof res.then === 'function') {
      res
        .then(() => {
          if (this._canEmitSound() && this.ctx.state === 'running') {
            this._scheduleTone(freqStart, freqEnd, duration, type, gainPeak, delay);
          }
        })
        .catch(() => {});
    }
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
   * ブレーキ踏み始めの軽い減速フィードバック音
   */
  playBrakeStart() {
    const nowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this._lastBrakeSfxAt < 220) return;
    this._lastBrakeSfxAt = nowMs;
    this._playTone(210, 125, 0.09, 'triangle', 0.07);
  }

  /**
   * 衝突・追突音
   */
  playCollision(kind = 'rear') {
    if (!this._canEmitSound()) return;

    // 重低音インパクト
    this._playTone(kind === 'rear' ? 155 : 190, 42, 0.22, 'sawtooth', 0.42);

    const emitNoise = () => {
      if (!this._canEmitSound() || this.ctx.state !== 'running' || !this.noiseBuffer) {
        return;
      }
      const ctx = this.ctx;
      const now = ctx.currentTime || 0;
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
    };

    if (this.ctx.state === 'running') {
      emitNoise();
    } else {
      const res = this.ctx.resume();
      if (res && typeof res.then === 'function') {
        res.then(emitNoise).catch(() => {});
      }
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
   * ご当地名物入手ジングル
   */
  playMeibutsuJingle() {
    const notes = [659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, idx) => {
      this._playTone(freq, freq, 0.12, 'sine', 0.2, idx * 0.07);
    });
  }

  /**
   * 日本縦断ゴール達成ファンファーレ
   */
  playGoalFanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    notes.forEach((freq, idx) => {
      const dur = idx === notes.length - 1 ? 0.42 : 0.12;
      this._playTone(freq, freq, dur, 'triangle', 0.24, idx * 0.085);
    });
  }

  /**
   * ゲージ危険域の警告音（2.2秒間隔で間引き）
   */
  playDangerWarn() {
    const nowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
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
