import { CONFIG } from './config.js';

/**
 * コアゲームロジック（描画・DOM・Three.jsから完全に独立）
 *
 * ゲージ増加、実距離ベースの施設スポーン・右車線限定停車判定・3フェーズ停車、
 * 衝突ペナルティ、ゲームオーバーを管理する。
 */
export class DriveSurvivalGame {
  constructor(config = CONFIG, rng = Math.random) {
    this.config = config;
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.distance = 0; // 表示用の走行距離 (km)
    this.worldZ = 0; // 3D空間上の走行距離 (m)
    this.playerLane = 0; // -1(左) / 0(中央) / 1(右)
    this.gauges = {
      toilet: 0,
      hunger: 0,
      sleepy: 0,
      fuel: 0,
    };
    this.state = 'driving'; // 'driving' | 'stopped' | 'gameover'
    this.stopPhase = null; // null | 'entering' | 'parked' | 'exiting'
    this.gameOverKey = null;
    this.stopTimer = 0;
    this.exitTimer = 0;
    this.stopTargetWorldZ = null;
    this.stoppedFacility = null;
    this.lastRecovery = null;
    this.collisionCount = 0;
    this.stopsCount = 0;
    this._enterElapsed = 0;

    this._lastFacilityType = null;
    this._nextFacilityId = 1;
    this.scheduledFacilities = [];

    // 最初の施設は開始後 ~4.5秒 で停車範囲に入る位置へ配置
    const firstWorldZ =
      4.5 * this.config.scrollSpeed + this.config.facilityStopStartDist;
    this._scheduleFacilityAt(firstWorldZ);
    this._fillFacilityQueue();
  }

  setPlayerLane(lane) {
    this.playerLane = Math.max(-1, Math.min(1, Math.round(lane)));
  }

  _randomIntervalSec() {
    const c = this.config;
    return (
      c.facilityIntervalMin +
      this.rng() * (c.facilityIntervalMax - c.facilityIntervalMin)
    );
  }

  _pickFacilityTemplate() {
    const list = this.config.facilities;
    if (list.length <= 1) return list[0];
    const candidates = list.filter((f) => f.type !== this._lastFacilityType);
    const picked = candidates[Math.floor(this.rng() * candidates.length)];
    this._lastFacilityType = picked.type;
    return picked;
  }

  _scheduleFacilityAt(worldZ) {
    const template = this._pickFacilityTemplate();
    this.scheduledFacilities.push({
      id: this._nextFacilityId++,
      ...template,
      worldZ,
      visited: false,
    });
  }

  _fillFacilityQueue() {
    const c = this.config;
    const horizon = this.worldZ + c.facilitySpawnDist + 240;
    while (true) {
      const last = this.scheduledFacilities[this.scheduledFacilities.length - 1];
      if (!last || last.worldZ >= horizon) break;
      const windowSpan = c.facilityStopStartDist - c.facilityStopEndDist;
      const gap = this._randomIntervalSec() * c.scrollSpeed;
      this._scheduleFacilityAt(last.worldZ + windowSpan + gap);
    }
  }

  _pruneOldFacilities() {
    const cullBefore = this.worldZ + this.config.facilityCullDist;
    while (
      this.scheduledFacilities.length > 0 &&
      this.scheduledFacilities[0].worldZ < cullBefore
    ) {
      this.scheduledFacilities.shift();
    }
  }

  /**
   * 施設に面した車線（一番右の車線 = +1）にいるか
   */
  get isInFacilityLane() {
    return Math.round(this.playerLane) === 1;
  }

  /**
   * 建物の横/進入レンジ内にいる未訪問の施設（車線に関わらず返す）
   */
  get facility() {
    if (this.state !== 'driving') return null;
    const c = this.config;
    for (const fac of this.scheduledFacilities) {
      if (fac.visited) continue;
      const relZ = fac.worldZ - this.worldZ;
      if (relZ <= c.facilityStopStartDist && relZ >= c.facilityStopEndDist) {
        return fac;
      }
    }
    return null;
  }

  /**
   * 実際に「止まる」ことができる状態か（建物横かつ右車線）
   */
  get canStop() {
    return Boolean(this.facility && this.isInFacilityLane);
  }

  /**
   * 視界内に接近中だが、まだ停車レンジ手前にある次の施設
   */
  get approachingFacility() {
    if (this.state !== 'driving') return null;
    const c = this.config;
    for (const fac of this.scheduledFacilities) {
      if (fac.visited) continue;
      const relZ = fac.worldZ - this.worldZ;
      if (relZ > c.facilityStopStartDist && relZ <= c.facilitySpawnDist) {
        return fac;
      }
    }
    return null;
  }

  /**
   * 停車可能ウィンドウの残り秒数（実距離ベース）
   */
  get facilityTimer() {
    const fac = this.facility;
    if (!fac) return 0;
    const relZ = fac.worldZ - this.worldZ;
    return Math.max(
      0,
      (relZ - this.config.facilityStopEndDist) / this.config.scrollSpeed
    );
  }

  /**
   * 停車可能または接近中の施設までの距離（m）
   */
  get facilityDistance() {
    const fac = this.facility || this.approachingFacility;
    if (!fac) return null;
    return Math.max(0, fac.worldZ - this.worldZ);
  }

  /**
   * シーン上で描画すべき可視範囲内の施設一覧
   */
  get visibleFacilities() {
    const c = this.config;
    return this.scheduledFacilities.filter((fac) => {
      const relZ = fac.worldZ - this.worldZ;
      return relZ >= c.facilityCullDist && relZ <= c.facilitySpawnDist + 20;
    });
  }

  /**
   * 施設に停車してゲージを回復する（右車線かつ施設横でのみ有効）
   */
  tryStop() {
    const target = this.facility;
    if (this.state !== 'driving' || !target || !this.isInFacilityLane) {
      return false;
    }

    const recovered = {};
    for (const key of Object.keys(this.gauges)) {
      const amount = target.recover[key] || 0;
      const prev = this.gauges[key];
      this.gauges[key] = Math.max(0, prev - amount);
      if (amount > 0) recovered[key] = Math.round(prev - this.gauges[key]);
    }

    target.visited = true;
    this.stoppedFacility = target;
    this.lastRecovery = recovered;
    this.stopsCount += 1;
    this.state = 'stopped';
    this.stopPhase = 'entering';
    this.stopTimer = this.config.stopDurationSec;
    this.exitTimer = 0;
    this._enterElapsed = 0;
    // 自車位置(worldZ + playerCarZ)より手前には戻らず、建物正面へ前進して停車する
    this.stopTargetWorldZ = Math.max(
      this.worldZ + this.config.playerCarZ + 3,
      target.worldZ
    );
    return true;
  }

  /**
   * 建物前への進入が完了し、停車休憩フェーズへ移る
   */
  completeFacilityEntry() {
    if (this.state === 'stopped' && this.stopPhase === 'entering') {
      this.stopPhase = 'parked';
    }
  }

  /**
   * 施設から本線右車線への合流が完了し、通常走行へ復帰する
   */
  completeFacilityExit() {
    if (this.state !== 'stopped') return;
    this.stopPhase = null;
    this.stopTimer = 0;
    this.exitTimer = 0;
    this.stopTargetWorldZ = null;
    this.stoppedFacility = null;
    this.playerLane = 1;
    this.state = 'driving';
  }

  /**
   * 他車接触時の全ゲージペナルティ
   */
  applyCollision() {
    if (this.state === 'gameover') return;
    this.collisionCount += 1;
    for (const key of Object.keys(this.gauges)) {
      this.gauges[key] = Math.min(
        this.config.gaugeMax,
        this.gauges[key] + this.config.collisionGaugePenalty
      );
      if (this.gauges[key] >= this.config.gaugeMax && this.state !== 'gameover') {
        this.state = 'gameover';
        this.gameOverKey = key;
      }
    }
  }

  /**
   * dt秒経過させる。deltaWorldZ を渡すと3Dシーンの実移動距離と完全に同期する。
   */
  update(dt, deltaWorldZ = null) {
    if (this.state === 'gameover') return;

    const dz =
      deltaWorldZ !== null
        ? deltaWorldZ
        : this.state === 'driving'
          ? this.config.scrollSpeed * dt
          : 0;
    if (dz > 0) {
      this.worldZ += dz;
    }

    if (this.state === 'stopped') {
      if (this.stopPhase === 'entering') {
        this._enterElapsed += dt;
        if (this._enterElapsed >= this.config.facilityEnterFallbackSec) {
          this.completeFacilityEntry();
        }
      } else if (this.stopPhase === 'parked') {
        this.stopTimer -= dt;
        if (this.stopTimer <= 0) {
          this.stopTimer = 0;
          this.stopPhase = 'exiting';
          this.exitTimer = this.config.facilityExitSec;
        }
      } else if (this.stopPhase === 'exiting') {
        this.exitTimer -= dt;
        if (this.exitTimer <= 0) {
          this.completeFacilityExit();
        }
      }
      this._pruneOldFacilities();
      this._fillFacilityQueue();
      return;
    }

    // 追突などで減速中は実速度に比例して距離が伸びる
    const kmGain =
      deltaWorldZ !== null
        ? this.config.speedKmPerSec * (Math.max(0, dz) / this.config.scrollSpeed)
        : this.config.speedKmPerSec * dt;
    this.distance += kmGain;

    const ramp = 1 + this.distance * this.config.rampPerKm;
    for (const key of Object.keys(this.gauges)) {
      this.gauges[key] += this.config.gaugeRates[key] * ramp * dt;
      if (this.gauges[key] >= this.config.gaugeMax) {
        this.gauges[key] = this.config.gaugeMax;
        this.state = 'gameover';
        this.gameOverKey = key;
        break;
      }
    }

    this._pruneOldFacilities();
    this._fillFacilityQueue();
  }
}
