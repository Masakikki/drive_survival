import { CONFIG } from './config.js';

/**
 * コアゲームロジック（描画・DOM・Three.jsから完全に独立）
 *
 * ゲージ増加、実距離ベースの施設スポーン・停車判定、衝突ペナルティ、ゲームオーバーを管理する。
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
    this.gauges = {
      toilet: 0,
      hunger: 0,
      sleepy: 0,
      fuel: 0,
    };
    this.state = 'driving'; // 'driving' | 'stopped' | 'gameover'
    this.gameOverKey = null;
    this.stopTimer = 0;
    this.stoppedFacility = null;
    this.lastRecovery = null;
    this.collisionCount = 0;
    this.stopsCount = 0;

    this._lastFacilityType = null;
    this._nextFacilityId = 1;
    this.scheduledFacilities = [];

    // 最初の施設は開始後 ~4.5秒 で停車範囲に入る位置へ配置
    const firstWorldZ =
      4.5 * this.config.scrollSpeed + this.config.facilityStopStartDist;
    this._scheduleFacilityAt(firstWorldZ);
    this._fillFacilityQueue();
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
      // 前の施設が停車終了してから次の施設が停車開始するまでの間隔 = random(4..8)s * scrollSpeed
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
   * 現在「止まる」ことが可能な施設（未訪問で停車レンジ内かつ走行中）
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
   * 施設に停車してゲージを回復する
   */
  tryStop() {
    const target = this.facility;
    if (this.state !== 'driving' || !target) return false;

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
    this.stopTimer = this.config.stopDurationSec;
    return true;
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
      this.stopTimer -= dt;
      if (this.stopTimer <= 0) {
        this.stopTimer = 0;
        this.stoppedFacility = null;
        this.state = 'driving';
      }
      this._pruneOldFacilities();
      this._fillFacilityQueue();
      return;
    }

    this.distance += this.config.speedKmPerSec * dt;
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
