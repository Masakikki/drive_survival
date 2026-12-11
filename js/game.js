import { CONFIG, worldMetersToDisplayKm } from './config.js';
import { JapanRoute, formatDuration } from './route.js';

/**
 * 日本縦断ゴール・プレイスタイル・序盤限界ゲージ・距離の優先度順に称号と一言メッセージを評価する。
 */
export function evaluateTitleAndMessage(
  {
    distance = 0,
    collisionCount = 0,
    stopCount = 0,
    gameOverKey = null,
    goalReached = false,
    completedLaps = 0,
  },
  config = CONFIG
) {
  const rules = config.titleRules;
  const km = Number(distance || 0).toFixed(1);

  // 優先度0: 日本縦断ゴール達成（最優先）
  if (goalReached || completedLaps >= 1) {
    return {
      title: config.routeGoalTitle || '日本縦断制覇',
      message:
        completedLaps >= 2
          ? `日本縦断${completedLaps}周達成！累計${km}km走破の伝説ドライバー！`
          : `鹿児島から札幌まで完走！${km}km走破で日本縦断を成し遂げました！`,
    };
  }

  // 優先度1: プレイスタイル特化
  if (collisionCount === 0 && distance >= rules.noDamageMinKm) {
    return {
      title: '無傷ドライバー',
      message: `${km}km走破、傷ひとつなし！`,
    };
  }
  if (stopCount >= rules.restMasterMinStops) {
    return {
      title: '休憩の達人',
      message: `${stopCount}回も休憩を挟んで${km}km走破。計画的な走りでした`,
    };
  }
  if (collisionCount >= rules.bumperMinCollisions) {
    return {
      title: 'ぶつかり屋',
      message: `${collisionCount}回ぶつかりながら${km}km走破。バンパーが泣いています`,
    };
  }

  // 優先度2: 序盤の限界ゲージ別（10km未満のときだけ）
  if (distance < rules.earlyLimitMaxKm) {
    if (gameOverKey === 'toilet') {
      return {
        title: 'あと少しだったのに',
        message: `${km}kmでトイレが限界に。あと少しだったのに…`,
      };
    }
    if (gameOverKey === 'fuel') {
      return {
        title: '給油を忘れた男',
        message: `${km}km地点でガス欠。給油を忘れていました`,
      };
    }
    if (gameOverKey === 'hunger') {
      return {
        title: '腹ペコドライバー',
        message: `${km}kmで空腹の限界。ごはんを食べ忘れていました`,
      };
    }
    if (gameOverKey === 'sleepy') {
      return {
        title: '居眠りドライバー',
        message: `${km}kmで眠気に負けました`,
      };
    }
  }

  // 優先度3: 距離の段階称号
  for (const tier of rules.distanceTiers) {
    if (distance >= tier.minKm) {
      return {
        title: tier.title,
        message: `${km}km${tier.suffix}`,
      };
    }
  }

  return {
    title: '見習いドライバー',
    message: `${km}km走行しました！`,
  };
}

/**
 * X（Twitter）シェア用のテキストを生成する（過去作共通フォーマット）
 */
export function buildShareText(
  title,
  distance,
  message = '',
  config = CONFIG,
  routeInfo = null
) {
  const km = Number(distance || 0).toFixed(1);
  const shareUrl = String(config.shareUrl ?? '').trim();
  const tailLines = [message];
  if (shareUrl) {
    tailLines.push(`🎮プレイ：${shareUrl}`);
  }
  tailLines.push(`${config.shareHashtag} ${config.shareSubHashtag}`);

  if (routeInfo) {
    const lap = routeInfo.lap || 1;
    const completed = routeInfo.completedLaps || 0;
    const locLabel =
      completed >= 2 || (completed >= 1 && lap >= 2)
        ? `${completed}周完走・${routeInfo.reachedCity}`
        : routeInfo.goalReached
          ? `${routeInfo.reachedCity}ゴール！`
          : `到達：${routeInfo.reachedCity}`;
    const totalMb = routeInfo.totalMeibutsu || 60;
    const clearPart = routeInfo.firstClearTimeSec
      ? `｜⏱${formatDuration(routeInfo.firstClearTimeSec)}`
      : '';
    return [
      `🚗『${config.gameTitle}』`,
      `距離：${km}km（${locLabel}）`,
      `名物：${routeInfo.meibutsuCount}/${totalMb}個｜🎯達成：${routeInfo.missionClearCount || 0}${clearPart}`,
      `称号：${title}`,
      '',
      ...tailLines,
    ].join('\n');
  }

  return [
    `🚗『${config.gameTitle}』`,
    `距離：${km}km`,
    `称号：${title}`,
    '',
    ...tailLines,
  ].join('\n');
}

/**
 * コアゲームロジック（描画・DOM・Three.jsから完全に独立）
 */
export class DriveSurvivalGame {
  constructor(config = CONFIG, rng = Math.random, routeData = null) {
    this.config = config;
    this.rng = rng;
    this.route = routeData
      ? routeData instanceof JapanRoute
        ? routeData
        : new JapanRoute(routeData)
      : null;
    this._visibleFacilities = [];
    this._events = [];
    this._collectedMeibutsuKeys = new Set();
    this.debugFreezeGauges = false;
    this.debugNoGameOver = false;
    this.reset('title');
  }

  setRouteData(routeData) {
    this.route = routeData
      ? routeData instanceof JapanRoute
        ? routeData
        : new JapanRoute(routeData)
      : null;
    if (this.route && !this.lastEnteredPrefecture) {
      this.currentCheckpointIndex = 0;
      this.lastEnteredPrefecture = this.route.checkpoints[0]?.prefecture || null;
      this.inFerrySection = false;
    }
  }

  consumeEvents() {
    if (this._events.length === 0) return [];
    const out = this._events.slice();
    this._events.length = 0;
    return out;
  }

  reset(initialState = 'title') {
    this.distance = 0; // 表示用の走行距離 (km)
    this.worldZ = 0; // 3D空間上のカメラ基準進行距離 (m)
    this.playerLane = 0; // -1(左) / 0(中央) / 1(右)
    this.gauges = {
      toilet: 0,
      hunger: 0,
      sleepy: 0,
      fuel: 0,
    };
    this.state = initialState; // 'title' | 'driving' | 'stopped' | 'gameover'
    this.stopPhase = null; // null | 'entering' | 'parked' | 'exiting'
    this.gameOverKey = null;
    this.stopTimer = 0;
    this.exitTimer = 0;
    this.stopTargetWorldZ = null;
    this.stoppedFacility = null;
    this.lastRecovery = null;
    this.collisionCount = 0;
    this.stopCount = 0;
    this._enterElapsed = 0;
    this.isBraking = false;
    this._brakeSpeedRatio = 1.0;
    this.pausedFromState = null; // null | 'driving' | 'stopped'
    this.pauseReason = null; // null | 'manual' | 'auto'
    this.resumeSlowTimer = 0;

    this.goalReached = false;
    this.lap = 1;
    this.completedLaps = 0;
    this.elapsedSec = 0;
    this.firstClearTimeSec = null;
    this.currentCheckpointIndex = 0;
    this.lastEnteredPrefecture = this.route?.checkpoints[0]?.prefecture || null;
    this.inFerrySection = false;
    this.collectedMeibutsu = [];
    this._collectedMeibutsuKeys.clear();
    this._events.length = 0;

    // 区間ミッション & ランドマーク接近通知
    this.activeMission = null;
    this.missionClearCount = 0;
    this.missionAttemptCount = 0;
    this._nextMissionId = 1;
    this._lastMissionType = null;
    this._legCollisions = 0;
    this._legStops = 0;
    this._legEnteredDanger = false;
    this._legCollectedMeibutsu = false;
    this._lastLandmarkApproachIndex = 0;

    this._lastFacilityType = null;
    this._nextFacilityId = 1;
    this.scheduledFacilities = [];
    this._visibleFacilities.length = 0;

    const c = this.config;
    const firstRel = Math.min(
      4.5 * c.scrollSpeed + c.facilityStopStartDist,
      c.facilitySpawnDist - 15
    );
    const firstWorldZ = firstRel + c.playerCarZ;
    this._scheduleFacilityAt(firstWorldZ);
    this._fillFacilityQueue();
  }

  /**
   * タイトル画面またはリザルト画面から走行を開始する
   */
  start() {
    this.reset('driving');
    if (this.route) {
      const p = this.route.getProgress(this.distance, this.lap);
      if (p.nextCheckpoint) {
        this._startLegMission(p.currentCheckpoint, p.nextCheckpoint, 0, 1);
      }
    }
  }

  /**
   * 1周目エンディング画面から「続けて走る」で周回エンドレスへ進む
   */
  continueNextLap() {
    if (this.state !== 'ending' || !this.route) return false;
    const recover = this.config.lapStartGaugeRecover ?? 25;
    if (recover > 0) {
      for (const key of Object.keys(this.gauges)) {
        this.gauges[key] = Math.max(0, this.gauges[key] - recover);
      }
    }
    this.distance = Math.max(
      this.distance,
      this.completedLaps * this.route.goalDisplayKm
    );
    this.isBraking = false;
    this._brakeSpeedRatio = 1.0;
    this.pausedFromState = null; // null | 'driving' | 'stopped'
    this.pauseReason = null; // null | 'manual' | 'auto'
    this.resumeSlowTimer = 0;
    this._advanceToNextLap('lap_start');
    this.state = 'driving';
    this.stopPhase = null;
    return true;
  }

  _advanceToNextLap(eventType = 'lap_complete') {
    this.lap += 1;
    this.currentCheckpointIndex = 0;
    this._lastLandmarkApproachIndex = 0;
    this.inFerrySection = false;
    const p = this.route.getProgress(this.distance, this.lap);
    this.lastEnteredPrefecture = p.currentCheckpoint?.prefecture || null;

    const unlockLap = this.config.brakeUnlockLap ?? 3;
    const brakeUnlockedNow = this.lap === unlockLap;

    this._events.push({
      type: eventType,
      lap: this.lap,
      completedLaps: this.completedLaps,
      direction: p.direction,
      startCheckpoint: p.currentCheckpoint,
      brakeUnlockedNow,
    });

    if (brakeUnlockedNow) {
      this._events.push({
        type: 'brake_unlock',
        lap: this.lap,
      });
    }

    if (p.nextCheckpoint) {
      this._startLegMission(p.currentCheckpoint, p.nextCheckpoint, 0, 1);
    }
  }

  get isBrakeUnlocked() {
    return this.lap >= (this.config.brakeUnlockLap ?? 3);
  }

  get isBrakeActive() {
    return this.state === 'driving' && this.isBrakeUnlocked && this.isBraking;
  }

  getBrakeTargetSpeedFactor() {
    return this.isBrakeActive ? (this.config.brakeSpeedFactor ?? 0.4) : 1.0;
  }

  setBraking(active) {
    if (!active || this.state !== 'driving' || !this.isBrakeUnlocked) {
      this.isBraking = false;
      return false;
    }
    this.isBraking = true;
    return true;
  }

  /**
   * 手動ポーズ可否（GS以外の施設に停車中のときだけ許可）
   */
  get canManualPause() {
    if (this.state !== 'stopped' || !this.stoppedFacility) return false;
    const excluded = this.config.pauseExcludedFacilityTypes || ['gas'];
    return !excluded.includes(this.stoppedFacility.type);
  }

  /**
   * ポーズへ移行する（reason: 'manual' | 'auto'）
   */
  pause(reason = 'manual') {
    if (reason === 'manual') {
      if (!this.canManualPause) return false;
    } else if (this.state !== 'driving' && this.state !== 'stopped') {
      return false;
    }
    this.pausedFromState = this.state;
    this.pauseReason = reason;
    this.state = 'paused';
    this.isBraking = false;
    this._brakeSpeedRatio = 1.0;
    return true;
  }

  /**
   * ポーズから再開する（走行復帰時は徐行保護タイマーを付与）
   */
  resume() {
    if (this.state !== 'paused' || !this.pausedFromState) return false;
    this.state = this.pausedFromState;
    this.pausedFromState = null;
    this.pauseReason = null;
    if (this.state === 'driving') {
      this.resumeSlowTimer = Math.max(
        0,
        this.config.resumeSlowDurationSec ?? 2.0
      );
    }
    return true;
  }

  /**
   * 再開直後の徐行上限倍率（0.45 -> 1.0 へ滑らかに復帰）
   */
  getResumeSpeedCeilingRatio() {
    const dur = Math.max(0.1, this.config.resumeSlowDurationSec ?? 2.0);
    if (this.resumeSlowTimer <= 0) return 1.0;
    const startFactor = this.config.resumeStartSpeedFactor ?? 0.45;
    const progress = 1 - Math.max(0, Math.min(1, this.resumeSlowTimer / dur));
    return startFactor + (1 - startFactor) * progress;
  }

  canSaveState() {
    return (
      this.state === 'driving' ||
      this.state === 'stopped' ||
      this.state === 'paused'
    );
  }

  /**
   * 中断再開用の現在状態をプレーンオブジェクトへ直列化する
   */
  serializeState() {
    if (!this.canSaveState()) return null;
    const resumeState =
      this.state === 'paused'
        ? this.pausedFromState || 'driving'
        : this.state;
    const prog = this.routeProgress;
    const fac = this.stoppedFacility;

    return {
      version: 1,
      savedAt: Date.now(),
      resumeState,
      pauseReason: this.pauseReason,
      distance: this.distance,
      worldZ: this.worldZ,
      playerLane: this.playerLane,
      gauges: { ...this.gauges },
      stopPhase: resumeState === 'stopped' ? this.stopPhase : null,
      stopTimer: resumeState === 'stopped' ? this.stopTimer : 0,
      exitTimer: resumeState === 'stopped' ? this.exitTimer : 0,
      stopTargetWorldZ: resumeState === 'stopped' ? this.stopTargetWorldZ : null,
      stoppedFacility:
        resumeState === 'stopped' && fac
          ? {
              id: fac.id,
              type: fac.type,
              worldZ: fac.worldZ,
              visited: Boolean(fac.visited),
            }
          : null,
      collisionCount: this.collisionCount,
      stopCount: this.stopCount,
      goalReached: this.goalReached,
      lap: this.lap,
      completedLaps: this.completedLaps,
      elapsedSec: this.elapsedSec,
      firstClearTimeSec: this.firstClearTimeSec,
      currentCheckpointIndex: this.currentCheckpointIndex,
      lastEnteredPrefecture: this.lastEnteredPrefecture,
      inFerrySection: this.inFerrySection,
      collectedMeibutsu: this.collectedMeibutsu.map((m) => ({ ...m })),
      activeMission: this.activeMission ? { ...this.activeMission } : null,
      missionClearCount: this.missionClearCount,
      missionAttemptCount: this.missionAttemptCount,
      nextMissionId: this._nextMissionId,
      lastMissionType: this._lastMissionType,
      legCollisions: this._legCollisions,
      legStops: this._legStops,
      legEnteredDanger: this._legEnteredDanger,
      legCollectedMeibutsu: this._legCollectedMeibutsu,
      lastLandmarkApproachIndex: this._lastLandmarkApproachIndex,
      lastFacilityType: this._lastFacilityType,
      summary: {
        lap: this.lap,
        distance: Number(this.distance.toFixed(1)),
        city: prog?.currentCheckpoint?.city || '鹿児島',
        prefecture: prog?.currentCheckpoint?.prefecture || '鹿児島県',
        meibutsuCount: this.collectedMeibutsu.length,
        totalMeibutsu: this.route?.totalMeibutsuCount || 60,
      },
    };
  }

  /**
   * 保存済みスナップショットから走行／停車状態を復元する
   */
  restoreState(snapshot) {
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      snapshot.version !== 1 ||
      !Number.isFinite(snapshot.distance) ||
      !Number.isFinite(snapshot.worldZ) ||
      !snapshot.gauges ||
      typeof snapshot.gauges !== 'object'
    ) {
      return false;
    }

    this.reset('driving');
    const c = this.config;
    this.distance = Math.max(0, Number(snapshot.distance));
    this.worldZ = Math.max(0, Number(snapshot.worldZ));
    this.setPlayerLane(Number(snapshot.playerLane) || 0);

    const maxGaugeSafe = Math.max(1, (c.gaugeMax ?? 100) - 0.1);
    for (const key of Object.keys(this.gauges)) {
      const val = Number(snapshot.gauges[key] ?? 0);
      this.gauges[key] = Number.isFinite(val)
        ? Math.max(0, Math.min(maxGaugeSafe, val))
        : 0;
    }

    this.collisionCount = Math.max(0, Math.floor(Number(snapshot.collisionCount) || 0));
    this.stopCount = Math.max(0, Math.floor(Number(snapshot.stopCount) || 0));
    this.goalReached = Boolean(snapshot.goalReached);
    this.lap = Math.max(1, Math.floor(Number(snapshot.lap) || 1));
    this.completedLaps = Math.max(0, Math.floor(Number(snapshot.completedLaps) || 0));
    this.elapsedSec = Math.max(0, Number(snapshot.elapsedSec) || 0);
    this.firstClearTimeSec =
      snapshot.firstClearTimeSec !== null &&
      snapshot.firstClearTimeSec !== undefined &&
      Number.isFinite(Number(snapshot.firstClearTimeSec))
        ? Number(snapshot.firstClearTimeSec)
        : null;
    this.currentCheckpointIndex = Math.max(
      0,
      Math.floor(Number(snapshot.currentCheckpointIndex) || 0)
    );
    this.lastEnteredPrefecture = snapshot.lastEnteredPrefecture || null;
    this.inFerrySection = Boolean(snapshot.inFerrySection);

    this.collectedMeibutsu = [];
    this._collectedMeibutsuKeys.clear();
    if (Array.isArray(snapshot.collectedMeibutsu)) {
      for (const item of snapshot.collectedMeibutsu) {
        if (!item || item.id === undefined || item.id === null) continue;
        const copy = { ...item };
        this.collectedMeibutsu.push(copy);
        this._collectedMeibutsuKeys.add(copy.id);
      }
    }

    this.activeMission = snapshot.activeMission ? { ...snapshot.activeMission } : null;
    this.missionClearCount = Math.max(
      0,
      Math.floor(Number(snapshot.missionClearCount) || 0)
    );
    this.missionAttemptCount = Math.max(
      0,
      Math.floor(Number(snapshot.missionAttemptCount) || 0)
    );
    this._nextMissionId = Math.max(1, Math.floor(Number(snapshot.nextMissionId) || 1));
    this._lastMissionType = snapshot.lastMissionType || null;
    this._legCollisions = Math.max(0, Math.floor(Number(snapshot.legCollisions) || 0));
    this._legStops = Math.max(0, Math.floor(Number(snapshot.legStops) || 0));
    this._legEnteredDanger = Boolean(snapshot.legEnteredDanger);
    this._legCollectedMeibutsu = Boolean(snapshot.legCollectedMeibutsu);
    this._lastLandmarkApproachIndex = Math.max(
      0,
      Math.floor(Number(snapshot.lastLandmarkApproachIndex) || 0)
    );
    this._lastFacilityType = snapshot.lastFacilityType || null;

    this._events.length = 0;
    this.scheduledFacilities = [];
    this._visibleFacilities.length = 0;

    const facSnap = snapshot.stoppedFacility;
    const facTemplate =
      facSnap &&
      c.facilities.find((f) => f.type === facSnap.type);

    if (snapshot.resumeState === 'stopped' && facSnap && facTemplate) {
      const targetWorldZ = Number.isFinite(Number(snapshot.stopTargetWorldZ))
        ? Number(snapshot.stopTargetWorldZ)
        : Number(facSnap.worldZ) || this.playerWorldZ;
      const facObj = {
        id: Math.max(1, Math.floor(Number(facSnap.id) || 1)),
        ...facTemplate,
        worldZ: Number(facSnap.worldZ) || targetWorldZ,
        visited: true,
        missed: false,
      };
      this._nextFacilityId = Math.max(2, facObj.id + 1);
      this.scheduledFacilities.push(facObj);
      this.stoppedFacility = facObj;
      this.stopTargetWorldZ = targetWorldZ;
      if (snapshot.stopPhase === 'exiting') {
        this.stopPhase = 'exiting';
        this.stopTimer = 0;
        this.exitTimer = Math.max(0.1, Number(snapshot.exitTimer) || c.facilityExitSec);
      } else {
        // entering 中の中断復帰も建物正面の parked に合わせて安全に再開する
        this.worldZ = Math.max(this.worldZ, targetWorldZ - c.playerCarZ);
        this.stopPhase = 'parked';
        this.stopTimer = Math.max(
          0.3,
          Number(snapshot.stopTimer) || c.stopDurationSec
        );
        this.exitTimer = 0;
      }
      this.state = 'stopped';
      this.resumeSlowTimer = 0;
      this._fillFacilityQueue();
    } else {
      this.stoppedFacility = null;
      this.stopPhase = null;
      this.stopTimer = 0;
      this.exitTimer = 0;
      this.stopTargetWorldZ = null;
      this.state = 'driving';
      this.resumeSlowTimer = Math.max(0, c.resumeSlowDurationSec ?? 2.0);
      const nextRel = Math.min(
        4.5 * c.scrollSpeed + c.facilityStopStartDist,
        c.facilitySpawnDist - 15
      );
      this._scheduleFacilityAt(this.worldZ + c.playerCarZ + nextRel);
      this._fillFacilityQueue();
    }

    this.pausedFromState = null;
    this.pauseReason = null;
    this.isBraking = false;
    this._brakeSpeedRatio = 1.0;
    return true;
  }

  setPlayerLane(lane) {
    this.playerLane = Math.max(-1, Math.min(1, Math.round(lane)));
  }

  get playerWorldZ() {
    return this.worldZ + this.config.playerCarZ;
  }

  _facilityStopEndRel() {
    return this.config.facilityStopEndDist;
  }

  getFacilityStopWindowSec(fac) {
    if (!fac) return this.config.facilityWindowSec;
    const span = this.config.facilityStopStartDist - this._facilityStopEndRel(fac);
    return Math.max(0.1, span / this.config.scrollSpeed);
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
      missed: false,
    });
  }

  _fillFacilityQueue() {
    const c = this.config;
    const horizon = this.worldZ + c.facilitySpawnDist + 240;
    while (true) {
      const last = this.scheduledFacilities[this.scheduledFacilities.length - 1];
      if (!last || last.worldZ >= horizon) break;
      const windowSpan =
        c.facilityStopStartDist - this._facilityStopEndRel(last);
      const gap = this._randomIntervalSec() * c.scrollSpeed;
      this._scheduleFacilityAt(last.worldZ + windowSpan + gap);
    }
  }

  _markPassedFacilities() {
    const pz = this.playerWorldZ;
    for (let i = 0; i < this.scheduledFacilities.length; i++) {
      const fac = this.scheduledFacilities[i];
      if (fac.visited || fac.missed) continue;
      if (fac.worldZ - pz < this._facilityStopEndRel(fac)) {
        fac.missed = true;
      }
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

  get isInFacilityLane() {
    return Math.round(this.playerLane) === (this.config.facilitySide ?? -1);
  }

  get facility() {
    if (this.state !== 'driving') return null;
    const c = this.config;
    const pz = this.playerWorldZ;
    for (let i = 0; i < this.scheduledFacilities.length; i++) {
      const fac = this.scheduledFacilities[i];
      if (fac.visited || fac.missed) continue;
      const relToPlayer = fac.worldZ - pz;
      if (
        relToPlayer <= c.facilityStopStartDist &&
        relToPlayer >= this._facilityStopEndRel(fac)
      ) {
        return fac;
      }
    }
    return null;
  }

  get canStop() {
    return Boolean(this.facility && this.isInFacilityLane);
  }

  get approachingFacility() {
    if (this.state !== 'driving') return null;
    const c = this.config;
    const pz = this.playerWorldZ;
    for (let i = 0; i < this.scheduledFacilities.length; i++) {
      const fac = this.scheduledFacilities[i];
      if (fac.visited || fac.missed) continue;
      const relToPlayer = fac.worldZ - pz;
      if (
        relToPlayer > c.facilityStopStartDist &&
        relToPlayer <= c.facilitySpawnDist
      ) {
        return fac;
      }
    }
    return null;
  }

  get facilityTimer() {
    const fac = this.facility;
    if (!fac) return 0;
    const relToPlayer = fac.worldZ - this.playerWorldZ;
    return Math.max(
      0,
      (relToPlayer - this._facilityStopEndRel(fac)) / this.config.scrollSpeed
    );
  }

  get facilityDistance() {
    const fac = this.facility || this.approachingFacility;
    if (!fac) return null;
    return Math.max(0, fac.worldZ - this.playerWorldZ);
  }

  get visibleFacilities() {
    const c = this.config;
    const list = this._visibleFacilities;
    list.length = 0;
    for (let i = 0; i < this.scheduledFacilities.length; i++) {
      const fac = this.scheduledFacilities[i];
      const relZ = fac.worldZ - this.worldZ;
      if (relZ >= c.facilityCullDist && relZ <= c.facilitySpawnDist + 20) {
        list.push(fac);
      }
    }
    return list;
  }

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
    this.isBraking = false;
    this._brakeSpeedRatio = 1.0;
    this.pausedFromState = null; // null | 'driving' | 'stopped'
    this.pauseReason = null; // null | 'manual' | 'auto'
    this.resumeSlowTimer = 0;
    this.stoppedFacility = target;
    this.lastRecovery = recovered;
    this.stopCount += 1;
    this._legStops += 1;
    if (this.activeMission?.type === 'nonstop' && this.activeMission.status === 'active') {
      this.activeMission.status = 'failed';
    }
    this.state = 'stopped';
    this.stopPhase = 'entering';
    this.stopTimer = this.config.stopDurationSec;
    this.exitTimer = 0;
    this._enterElapsed = 0;
    this.stopTargetWorldZ = Math.max(this.playerWorldZ, target.worldZ);

    if (this.route && (target.type === 'sa' || target.type === 'pa')) {
      const cp = this.route.getCheckpointAtDistance(this.distance, this.lap);
      const mb = this.route.getMeibutsuForLap(cp, this.lap);
      if (mb && !this._collectedMeibutsuKeys.has(mb.id)) {
        this._collectedMeibutsuKeys.add(mb.id);
        const item = {
          id: mb.id,
          order: mb.order,
          variantIndex: mb.variantIndex,
          lap: this.lap,
          city: cp.city,
          prefecture: cp.prefecture,
          landmark: cp.landmark,
          meibutsu: mb.name,
        };
        this.collectedMeibutsu.push(item);
        if (
          this.activeMission?.type === 'collect_meibutsu' &&
          this.activeMission.status === 'active'
        ) {
          this._legCollectedMeibutsu = true;
          this.activeMission.status = 'achieved';
        }
        this._events.push({ type: 'meibutsu_collect', checkpoint: item });
      }
    }
    return true;
  }

  completeFacilityEntry() {
    if (this.state === 'stopped' && this.stopPhase === 'entering') {
      this.stopPhase = 'parked';
    }
  }

  completeFacilityExit() {
    if (this.state !== 'stopped') return;
    this.stopPhase = null;
    this.stopTimer = 0;
    this.exitTimer = 0;
    this.stopTargetWorldZ = null;
    this.stoppedFacility = null;
    this.playerLane = this.config.facilitySide ?? -1;
    this.state = 'driving';
  }

  applyCollision() {
    if (this.state !== 'driving') return;
    this.collisionCount += 1;
    this._legCollisions += 1;
    if (this.activeMission?.type === 'no_collision' && this.activeMission.status === 'active') {
      this.activeMission.status = 'failed';
    }
    if (this.debugFreezeGauges) return;
    for (const key of Object.keys(this.gauges)) {
      const cap = this.debugNoGameOver
        ? this.config.gaugeMax - 1
        : this.config.gaugeMax;
      this.gauges[key] = Math.min(
        cap,
        this.gauges[key] + this.config.collisionGaugePenalty
      );
      if (this.gauges[key] >= this.config.warnThreshold) {
        this._legEnteredDanger = true;
        if (this.activeMission?.type === 'no_danger' && this.activeMission.status === 'active') {
          this.activeMission.status = 'failed';
        }
      }
      if (
        !this.debugNoGameOver &&
        this.gauges[key] >= this.config.gaugeMax &&
        this.state !== 'gameover'
      ) {
        this.state = 'gameover';
        this.gameOverKey = key;
      }
    }
  }

  // --- 開発者デバッグモード（?debug=1 時のみUIから呼び出す） ---

  debugSetGauges(value) {
    const clamped = Math.max(
      0,
      Math.min(this.config.gaugeMax - 1, Number(value) || 0)
    );
    for (const key of Object.keys(this.gauges)) {
      this.gauges[key] = clamped;
    }
  }

  debugJumpToNextCheckpoint() {
    if (!this.route) return false;
    if (this.state === 'title' || this.state === 'gameover') {
      this.start();
    } else if (this.state === 'ending') {
      this.continueNextLap();
    } else if (this.state === 'stopped') {
      this.completeFacilityExit();
    }
    const p = this.route.getProgress(this.distance, this.lap);
    if (!p.nextCheckpoint) return false;
    const lapBase = (this.lap - 1) * this.route.goalDisplayKm;
    this.distance = lapBase + p.nextCheckpoint.lapDisplayKm + 0.05;
    this._updateRouteProgress();
    return true;
  }

  debugJumpBeforeGoal(offsetKm = 1.5) {
    if (!this.route) return false;
    if (this.state === 'title' || this.state === 'gameover') {
      this.start();
    } else if (this.state === 'ending') {
      this.continueNextLap();
    } else if (this.state === 'stopped') {
      this.completeFacilityExit();
    }
    const lapBase = (this.lap - 1) * this.route.goalDisplayKm;
    const target = lapBase + Math.max(0, this.route.goalDisplayKm - offsetKm);
    this.distance = Math.max(this.distance, target);
    this._updateRouteProgress();
    return true;
  }

  debugJumpBeforeFerry(offsetKm = 0.8) {
    if (!this.route) return false;
    if (this.state === 'title' || this.state === 'gameover') {
      this.start();
    } else if (this.state === 'ending') {
      this.continueNextLap();
    } else if (this.state === 'stopped') {
      this.completeFacilityExit();
    }
    const lapCps = this.route.getLapCheckpoints(this.lap);
    const dir = this.route.getDirectionForLap(this.lap);
    const ferryCp =
      dir === 'forward'
        ? lapCps.find((_, idx) => lapCps[idx + 1]?.ferryFromPrevious)
        : lapCps.find((cp) => cp.ferryFromPrevious);
    if (!ferryCp) return false;
    const lapBase = (this.lap - 1) * this.route.goalDisplayKm;
    this.distance = lapBase + Math.max(0, ferryCp.lapDisplayKm - offsetKm);
    this.currentCheckpointIndex = 0;
    this._lastLandmarkApproachIndex = 0;
    this.inFerrySection = false;
    this._updateRouteProgress();
    return true;
  }

  debugStartAtLap(targetLap = 1) {
    const safeLap = Math.max(1, Math.floor(Number(targetLap) || 1));
    this.start();
    if (!this.route || safeLap === 1) return true;
    this.lap = safeLap;
    this.completedLaps = safeLap - 1;
    this.goalReached = true;
    this.distance = (safeLap - 1) * this.route.goalDisplayKm;
    this.currentCheckpointIndex = 0;
    this._lastLandmarkApproachIndex = 0;
    this.inFerrySection = false;
    this._events.length = 0;
    const p = this.route.getProgress(this.distance, this.lap);
    this.lastEnteredPrefecture = p.currentCheckpoint?.prefecture || null;
    this.isBraking = false;
    this._brakeSpeedRatio = 1.0;
    this.pausedFromState = null; // null | 'driving' | 'stopped'
    this.pauseReason = null; // null | 'manual' | 'auto'
    this.resumeSlowTimer = 0;
    if (safeLap === (this.config.brakeUnlockLap ?? 3)) {
      this._events.push({ type: 'brake_unlock', lap: this.lap });
    }
    if (p.nextCheckpoint) {
      this._startLegMission(p.currentCheckpoint, p.nextCheckpoint, 0, 1);
    }
    return true;
  }

  get routeProgress() {
    return this.route ? this.route.getProgress(this.distance, this.lap) : null;
  }

  /**
   * 現在の周回数を加味した実質ゲージ増加倍率を返す
   */
  getEffectiveGaugeRateMultiplier() {
    const mult = this.config.gaugeRateMultiplier ?? 1.0;
    const lapBonus = this.config.lapGaugeRateBonus ?? 0.25;
    return mult * (1 + Math.max(0, this.lap - 1) * lapBonus);
  }

  /**
   * 現在の周回数に応じた他車出現間隔倍率を返す（周回ごとに短縮）
   */
  getTrafficIntervalMultiplier() {
    const factor = this.config.lapTrafficIntervalFactor ?? 0.75;
    const minFactor = this.config.lapTrafficMinFactor ?? 0.4;
    return Math.max(minFactor, Math.pow(factor, Math.max(0, this.lap - 1)));
  }

  _startLegMission(fromCp, nextCp, fromIndex = 0, targetIndex = 1) {
    if (!fromCp || !nextCp) {
      this.activeMission = null;
      return;
    }

    const c = this.config;
    const legKm = Math.abs(
      (nextCp.lapDisplayKm ?? nextCp.cumulativeDisplayKm) -
        (fromCp.lapDisplayKm ?? fromCp.cumulativeDisplayKm)
    );
    const maxGauge = Math.max(
      this.gauges.toilet,
      this.gauges.hunger,
      this.gauges.sleepy,
      this.gauges.fuel
    );
    const activeMb =
      fromCp.activeMeibutsu || this.route.getMeibutsuForLap(fromCp, this.lap);

    const candidates = [
      {
        type: 'no_collision',
        label: `${nextCp.city}まで無衝突で走破`,
      },
    ];

    if (maxGauge < c.warnThreshold - 12) {
      candidates.push({
        type: 'no_danger',
        label: `危険域(${c.warnThreshold}%)未満で${nextCp.city}到着`,
      });
    }
    if (this.gauges.fuel < c.missionFuelReserveMaxGauge - 8) {
      candidates.push({
        type: 'fuel_reserve',
        label: `燃料不足${c.missionFuelReserveMaxGauge}%未満で${nextCp.city}到着`,
      });
    }
    if (legKm <= 22 && maxGauge < 55) {
      candidates.push({
        type: 'nonstop',
        label: `${nextCp.city}までノンストップ走破`,
      });
    }
    if (
      activeMb &&
      !this._collectedMeibutsuKeys.has(activeMb.id) &&
      legKm >= 10
    ) {
      candidates.push({
        type: 'collect_meibutsu',
        label: `SA/PAで「${activeMb.name}」を入手`,
      });
    }

    const filtered =
      candidates.length > 1
        ? candidates.filter((m) => m.type !== this._lastMissionType)
        : candidates;
    const picked = filtered[Math.floor(this.rng() * filtered.length)] || candidates[0];

    this._lastMissionType = picked.type;
    this._legCollisions = 0;
    this._legStops = 0;
    this._legEnteredDanger = false;
    this._legCollectedMeibutsu = false;
    this.missionAttemptCount += 1;

    this.activeMission = {
      id: this._nextMissionId++,
      type: picked.type,
      fromIndex,
      targetIndex,
      fromOrder: fromCp.order,
      targetOrder: nextCp.order,
      targetCity: nextCp.city,
      label: picked.label,
      status: 'active',
    };
    this._events.push({ type: 'mission_start', mission: this.activeMission });
  }

  _evaluateLegMission() {
    const mission = this.activeMission;
    if (!mission) return;

    let cleared = false;
    if (mission.type === 'no_collision') {
      cleared = this._legCollisions === 0;
    } else if (mission.type === 'nonstop') {
      cleared = this._legStops === 0;
    } else if (mission.type === 'collect_meibutsu') {
      cleared = this._legCollectedMeibutsu;
    } else if (mission.type === 'fuel_reserve') {
      cleared = this.gauges.fuel < this.config.missionFuelReserveMaxGauge;
    } else if (mission.type === 'no_danger') {
      cleared = !this._legEnteredDanger;
    }

    if (cleared) {
      mission.status = 'achieved';
      this.missionClearCount += 1;
      const bonus = this.config.missionBonusGaugeRecover || 0;
      if (bonus > 0) {
        for (const key of Object.keys(this.gauges)) {
          this.gauges[key] = Math.max(0, this.gauges[key] - bonus);
        }
      }
      this._events.push({
        type: 'mission_clear',
        mission: { ...mission },
        bonusRecover: bonus,
      });
    } else {
      mission.status = 'failed';
      this._events.push({
        type: 'mission_fail',
        mission: { ...mission },
      });
    }
    this.activeMission = null;
  }

  _updateRouteProgress() {
    if (!this.route) return;
    const p = this.route.getProgress(this.distance, this.lap);

    const nextIdx = p.currentIndex + 1;
    if (
      p.nextCheckpoint &&
      nextIdx > this._lastLandmarkApproachIndex &&
      p.displayKmToNext <= 1.4
    ) {
      this._lastLandmarkApproachIndex = nextIdx;
      this._events.push({
        type: 'landmark_approach',
        checkpoint: p.nextCheckpoint,
      });
    }

    if (p.currentIndex > this.currentCheckpointIndex) {
      this.currentCheckpointIndex = p.currentIndex;

      if (
        this.activeMission &&
        p.currentIndex >= this.activeMission.targetIndex
      ) {
        this._evaluateLegMission();
      }

      this._events.push({
        type: 'checkpoint_reach',
        checkpoint: p.currentCheckpoint,
        lap: this.lap,
      });

      if (
        p.currentCheckpoint.prefecture &&
        p.currentCheckpoint.prefecture !== this.lastEnteredPrefecture
      ) {
        this.lastEnteredPrefecture = p.currentCheckpoint.prefecture;
        this._events.push({
          type: 'prefecture_enter',
          prefecture: p.currentCheckpoint.prefecture,
          checkpoint: p.currentCheckpoint,
        });
      }

      if (p.nextCheckpoint && !p.lapGoalReached) {
        this._startLegMission(
          p.currentCheckpoint,
          p.nextCheckpoint,
          p.currentIndex,
          p.currentIndex + 1
        );
      }
    }

    if (!this.inFerrySection && p.inFerrySection) {
      this.inFerrySection = true;
      this._events.push({
        type: 'ferry_enter',
        from: p.currentCheckpoint,
        to: p.nextCheckpoint,
      });
    } else if (this.inFerrySection && !p.inFerrySection) {
      this.inFerrySection = false;
      if (!p.lapGoalReached && p.currentCheckpoint) {
        this._events.push({
          type: 'ferry_exit',
          checkpoint: p.currentCheckpoint,
        });
      }
    }

    if (p.lapGoalReached) {
      if (this.activeMission) {
        this._evaluateLegMission();
      }
      if (this.lap === 1 && !this.goalReached) {
        this.goalReached = true;
        this.completedLaps = 1;
        this.firstClearTimeSec = this.elapsedSec;
        this.state = 'ending';
        this.stopPhase = null;
        this._events.push({
          type: 'goal_reach',
          checkpoint: p.currentCheckpoint,
          clearTimeSec: this.firstClearTimeSec,
        });
      } else if (this.lap >= 2) {
        this.completedLaps = this.lap;
        const recover = this.config.lapStartGaugeRecover ?? 25;
        if (recover > 0) {
          for (const key of Object.keys(this.gauges)) {
            this.gauges[key] = Math.max(0, this.gauges[key] - recover);
          }
        }
        this.distance = Math.max(
          this.distance,
          this.completedLaps * this.route.goalDisplayKm
        );
        this._advanceToNextLap('lap_complete');
      }
    }
  }

  _evaluateTitleAndMessage(progress = null) {
    return evaluateTitleAndMessage(
      {
        distance: this.distance,
        collisionCount: this.collisionCount,
        stopCount: this.stopCount,
        gameOverKey: this.gameOverKey,
        goalReached: this.goalReached || Boolean(progress?.goalReached),
        completedLaps: this.completedLaps,
      },
      this.config
    );
  }

  getResultSummary() {
    const progress = this.routeProgress;
    const goalReached = this.goalReached || Boolean(progress?.goalReached);
    const { title, message } = this._evaluateTitleAndMessage(progress);
    const routeInfo = progress
      ? {
          lap: this.lap,
          completedLaps: this.completedLaps,
          direction: progress.direction,
          firstClearTimeSec: this.firstClearTimeSec,
          elapsedSec: this.elapsedSec,
          goalReached,
          reachedCity: progress.currentCheckpoint.city,
          reachedPrefecture: progress.currentCheckpoint.prefecture,
          remainingDisplayKmToGoal: progress.remainingDisplayKmToGoal,
          locationText: this.route.formatResultLocation(
            progress,
            this.completedLaps
          ),
          meibutsuCount: this.collectedMeibutsu.length,
          totalMeibutsu: this.route.totalMeibutsuCount,
          collectedMeibutsu: this.collectedMeibutsu.slice(),
          missionClearCount: this.missionClearCount,
          missionAttemptCount: this.missionAttemptCount,
        }
      : null;

    return {
      title,
      message,
      shareText: buildShareText(
        title,
        this.distance,
        message,
        this.config,
        routeInfo
      ),
      distance: this.distance,
      lap: this.lap,
      completedLaps: this.completedLaps,
      firstClearTimeSec: this.firstClearTimeSec,
      elapsedSec: this.elapsedSec,
      collisionCount: this.collisionCount,
      stopCount: this.stopCount,
      missionClearCount: this.missionClearCount,
      missionAttemptCount: this.missionAttemptCount,
      gameOverKey: this.gameOverKey,
      goalReached,
      route: routeInfo,
    };
  }

  update(dt, deltaWorldZ = null) {
    if (
      this.state === 'title' ||
      this.state === 'paused' ||
      this.state === 'ending' ||
      this.state === 'gameover'
    ) {
      return;
    }

    this.elapsedSec += dt;

    if (this.state !== 'driving' || !this.isBrakeUnlocked) {
      this.isBraking = false;
    }
    const resumeCeiling =
      this.state === 'driving' ? this.getResumeSpeedCeilingRatio() : 1.0;
    if (this.state === 'driving' && this.resumeSlowTimer > 0) {
      this.resumeSlowTimer = Math.max(0, this.resumeSlowTimer - dt);
    }
    const targetBrakeRatio = Math.min(
      resumeCeiling,
      this.getBrakeTargetSpeedFactor()
    );
    const baseScroll = Math.max(1, this.config.scrollSpeed || 55);
    if (this._brakeSpeedRatio > targetBrakeRatio) {
      const decelRatio = ((this.config.brakeDecel ?? 68) / baseScroll) * dt;
      this._brakeSpeedRatio = Math.max(
        targetBrakeRatio,
        this._brakeSpeedRatio - decelRatio
      );
    } else if (this._brakeSpeedRatio < targetBrakeRatio) {
      const accelRatio =
        ((this.config.brakeRecoverAccel ?? 45) / baseScroll) * dt;
      this._brakeSpeedRatio = Math.min(
        targetBrakeRatio,
        this._brakeSpeedRatio + accelRatio
      );
    }

    const dz =
      deltaWorldZ !== null
        ? deltaWorldZ
        : this.state === 'driving'
          ? this.config.scrollSpeed * this._brakeSpeedRatio * dt
          : 0;
    if (dz > 0) {
      this.worldZ += dz;
    }

    if (this.state === 'stopped') {
      if (this.stopPhase === 'entering') {
        this._enterElapsed += dt;
        // シーン無し単体テスト (deltaWorldZ === null) 時のみタイムアウトフォールバックを使う
        if (
          deltaWorldZ === null &&
          this._enterElapsed >= this.config.facilityEnterFallbackSec
        ) {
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
      this._markPassedFacilities();
      this._pruneOldFacilities();
      this._fillFacilityQueue();
      return;
    }

    const kmGain =
      deltaWorldZ !== null
        ? worldMetersToDisplayKm(Math.max(0, dz), this.config)
        : worldMetersToDisplayKm(dz, this.config);
    this.distance += kmGain;

    if (!this.debugFreezeGauges) {
      const effectiveMult = this.getEffectiveGaugeRateMultiplier();
      const ramp = 1 + this.distance * this.config.rampPerKm;
      for (const key of Object.keys(this.gauges)) {
        this.gauges[key] +=
          this.config.gaugeRates[key] * effectiveMult * ramp * dt;
        if (this.gauges[key] >= this.config.warnThreshold) {
          this._legEnteredDanger = true;
          if (this.activeMission?.type === 'no_danger' && this.activeMission.status === 'active') {
            this.activeMission.status = 'failed';
          }
        }
        if (this.gauges[key] >= this.config.gaugeMax) {
          if (this.debugNoGameOver) {
            this.gauges[key] = this.config.gaugeMax - 1;
          } else {
            this.gauges[key] = this.config.gaugeMax;
            this.state = 'gameover';
            this.gameOverKey = key;
            break;
          }
        }
      }
    }

    this._updateRouteProgress();

    this._markPassedFacilities();
    this._pruneOldFacilities();
    this._fillFacilityQueue();
  }
}
