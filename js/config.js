/**
 * がまんドライブ — 設定・バランス調整パラメータ & 共通カーブ関数
 *
 * ゲームバランスや3D描画の調整は基本的にこのファイル内の CONFIG を変更する。
 */

export const CONFIG = {
  // --- タイトル・SNSシェア設定 ---
  gameTitle: 'がまんドライブ',
  shareUrl: 'https://x.gd/3Hybn', // ゲーム本体の短縮URL（1か所変更で全シェア文へ反映）
  shareHashtag: '#がまんドライブ',
  shareSubHashtag: '#ブラウザゲーム',

  // --- 距離の物差し統一（単一換算：1表示km = 100ワールドm / 1ワールドm = 10表示m） ---
  worldMetersPerDisplayKm: 100,

  // --- ゲージ・サバイバルバランス（札幌258km完走 約7〜8分設計） ---
  speedKmPerSec: 55 / 100, // scrollSpeed / worldMetersPerDisplayKm と完全一致 (0.55 km/s)
  gaugeMax: 100,
  cautionThreshold: 42,
  warnThreshold: 70,
  gaugeRates: {
    toilet: 0.52,
    hunger: 0.38,
    sleepy: 0.30,
    fuel: 0.44,
  },
  gaugeRateMultiplier: 1.4, // 全ゲージ増加率への一括倍率（+40%・微調整用）
  rampPerKm: 0.0012,
  collisionGaugePenalty: 6,
  missionBonusGaugeRecover: 5, // 区間ミッション達成報酬：全ゲージ -5%
  missionFuelReserveMaxGauge: 50,

  // --- 周回エンドレス難易度・ピット補給 ---
  lapGaugeRateBonus: 0.25, // 周回ごとにゲージ増加率 +25% (1周目 1.0x / 2周目 1.25x / 3周目 1.5x)
  lapTrafficIntervalFactor: 0.75, // 周回ごとに他車出現間隔を25%短縮
  lapTrafficMinFactor: 0.4, // 他車出現間隔の最短倍率下限
  lapDoubleSpawnBaseChance: 0.22, // 2周目以降の別車線同時スポーン基本確率 (上限 0.55)
  trafficPoolPerKind: 7, // 他車InstancedMeshプール（3種×7 = 21台、ドローコール増なし）
  lapStartGaugeRecover: 25, // 2周目以降の周回開始時ピット補給回復量

  // --- 3周目解放ブレーキ（減速）設定 ---
  brakeUnlockLap: 3, // ブレーキ解放周回数（3周目以降で有効）
  brakeSpeedFactor: 0.4, // 減速時の目標速度倍率（55 * 0.4 = 22.0m/s、他車最低速より遅く車間を確保）
  brakeDecel: 68, // ブレーキ時の減速度（m/s²、急停止せず滑らかに減速）
  brakeRecoverAccel: 45, // ブレーキ解除時の再加速度（m/s²）

  // --- 称号システム判定しきい値 ---
  titleRules: {
    noDamageMinKm: 100,
    restMasterMinStops: 8,
    bumperMinCollisions: 5,
    earlyLimitMaxKm: 10,
    distanceTiers: [
      { minKm: 300, title: '伝説のロングドライバー', suffix: '制覇、伝説のロングドライバーとなりました！' },
      { minKm: 200, title: '鉄人ドライバー', suffix: '爆走。もはや鉄人です！' },
      { minKm: 120, title: '長距離ドライバー', suffix: '走破。長距離ドライバーの仲間入りです！' },
      { minKm: 80, title: '週末ドライバー', suffix: '走破しました！' },
      { minKm: 40, title: '街乗りドライバー', suffix: '走破しました！' },
      { minKm: 0, title: '見習いドライバー', suffix: '走行しました！' },
    ],
  },

  // --- 施設出現・停車システム（単一換算・実距離統一ベース） ---
  facilityIntervalMin: 5, // 秒（約2.75表示km）
  facilityIntervalMax: 9, // 秒（約4.95表示km）
  facilityWindowSec: 1.84, // 停車可能ウィンドウの基準時間 (101m / 55m/s)
  stopDurationSec: 3,
  facilityEnterFallbackSec: 1.0, // シーン無しテスト用フォールバック進入時間
  facilityExitSec: 0.9, // 建物前から施設側車線（左車線）への合流所要時間

  // --- 左右配置（施設＝左 -1 / ランドマーク・ルート看板＝右 +1） ---
  facilitySide: -1, // -1(左路肩・左端車線から進入) / 1(右路肩)
  landmarkSide: 1, // 1(右路肩・右側背景) / -1(左路肩)

  // 実距離判定（進入レーン開始 z=+100 = 1.0表示km 〜 建物正面中心 z=-1.0 までのみ停車可能）
  carHalfLength: 2.0,
  facilitySpawnDist: 260, // 2.6表示km手前で生成
  facilityAdvanceSignOffset: 100, // 施設の100ワールドm（1.0表示km）手前に予告看板
  facilityStopStartDist: 100, // 進入レーン入口 (z = +100 = 1.0表示km) から停車可能
  facilityStopEndDist: -1.0, // 建物正面を過ぎたら即停車不可
  facilityCullDist: -75,

  facilities: [
    {
      type: 'sa',
      name: 'サービスエリア',
      short: 'SA',
      recover: { toilet: 70, hunger: 60, sleepy: 40, fuel: 0 },
      color: '#2e7d4f',
      accentColor: '#ffd166',
      parkOffsetX: 4.8,
      buildingHalfZ: 4.0, // 全長 8.0m（表示換算 80m相当）
    },
    {
      type: 'conv',
      name: 'コンビニ',
      short: 'コンビニ',
      recover: { toilet: 70, hunger: 50, sleepy: 0, fuel: 0 },
      color: '#1f7a8c',
      accentColor: '#ff7b39',
      parkOffsetX: 4.8,
      buildingHalfZ: 3.0, // 全長 6.0m（表示換算 60m相当）
    },
    {
      type: 'gas',
      name: 'ガソリンスタンド',
      short: 'GS',
      recover: { toilet: 30, hunger: 0, sleepy: 0, fuel: 100 },
      color: '#c83e3b',
      accentColor: '#ffe066',
      parkOffsetX: 5.5,
      buildingHalfZ: 3.5, // 全長 7.0m（表示換算 70m相当）
    },
    {
      type: 'pa',
      name: 'パーキングエリア',
      short: 'PA',
      recover: { toilet: 70, hunger: 0, sleepy: 60, fuel: 0 },
      color: '#3461a8',
      accentColor: '#9be0ff',
      parkOffsetX: 4.8,
      buildingHalfZ: 2.8, // 全長 5.6m（表示換算 56m相当）
    },
  ],

  gaugeLabels: {
    toilet: '🚻 トイレ',
    hunger: '🍙 空腹',
    sleepy: '😴 眠気',
    fuel: '⛽ ガソリン不足',
  },
  gaugeIcons: {
    toilet: '🚻',
    hunger: '🍙',
    sleepy: '😴',
    fuel: '⛽',
  },
  gameOverReasons: {
    toilet: 'トイレが限界…！',
    hunger: 'お腹が空きすぎて力尽きた…',
    sleepy: '眠気に負けてしまった…',
    fuel: 'ガス欠で止まってしまった…',
  },

  // --- 道路・カーブ・3Dシーン（軽量化チューニング済み） ---
  laneWidth: 3.0, // 1車線幅（道路舗装幅 = laneWidth × 3 = 9.0m）
  roadShoulderWidth: 1.4, // 左右の路肩幅
  carWidth: 1.68, // 車幅（車線幅の0.56）
  roadRibbonSlices: 96, // 単一リボンジオメトリの分割数（軽量かつ滑らかなカーブ）
  roadNearZ: -14, // リボン手前端
  roadFarZ: 280, // リボン奥端（視界距離短縮で負荷軽減）
  roadTileLength: 16, // 道路テクスチャの1リピート長（m）

  scrollSpeed: 55, // 自車の進行速度（ワールドm/秒 = 0.55表示km/秒）
  trafficSpeed: 28, // 他車の進行速度（ワールドm/秒、相対速度 27m/s）
  laneStepRepeatSec: 0.24, // 長押し時の連続車線変更間隔（秒）

  curveAmp: 7.0, // カーブ振幅
  curveFreq: 0.0048, // カーブ周波数

  trafficIntervalMin: 1.4,
  trafficIntervalMax: 3.0,
  trafficSpawnDist: 265,
  trafficSpeedMinFactor: 0.84, // 他車個体差（下限倍率 ≒ 23.5m/s）
  trafficSpeedMaxFactor: 1.16, // 他車個体差（上限倍率 ≒ 32.5m/s）
  trafficSameLaneMinGap: 18, // 同一車線での出現最小間隔（m）
  trafficWallCheckZRange: 30, // 全車線横一列ブロックを防ぐ判定幅（±m）
  trafficMinFollowGap: 6.5, // 同一車線で後続他車が追いついた時の最小車間（m）
  trafficColors: [0x5c9ad2, 0xd9b85f, 0x7bc47f, 0xd86c9a, 0xa8b4be, 0xe8edf2],

  playerCarZ: 2.0, // 自車のワールド前方基準（scene内では z = -2.0）
  minCarGap: 4.25, // 追突時に保つ最小車間距離（m）
  sideCollisionBackRange: 3.6, // 横接触判定の後方余裕（m）
  collisionZRange: 3.8, // 衝突判定の前後幅
  collisionLaneRange: 0.58, // 衝突判定の横幅（車線単位）
  impactShakeDuration: 0.55,
  impactShakeAmp: 0.55,

  cameraHeight: 3.5,
  cameraBack: 7.8,
  cameraFov: 64,
  cameraFar: 320,
  fogNear: 65,
  fogFar: 255,

  maxPixelRatio: 2.0,
  mobileMaxPixelRatio: 1.75,
  minPixelRatio: 0.75,
  enableShadows: true,
  shadowMapSize: 512,

  // --- 路側物・背景建物 ---
  roadsideCount: 18,
  roadsideSpacing: 18,
  bgBuildingCount: 20,
  bgBuildingSpacing: 19,
  bgFacilityClearance: 105, // 施設周囲はこの距離だけ施設側の背景建物を非表示にする
  roadsideFacilityClearance: 102, // 施設周囲はこの距離だけ施設側の木/街灯を非表示にする

  storageBestKey: 'drive_survival_best_km_v1',
  storageBestLapsKey: 'gaman_drive_best_laps_v1',
  storageBestClearTimeKey: 'gaman_drive_best_clear_sec_v1',
  storageMuteKey: 'gaman_drive_muted_v1',
  storageMeibutsuKey: 'gaman_drive_meibutsu_v1',
  storageSaveStateKey: 'gaman_drive_resume_state_v1', // 中断データ専用キー（既存記録と分離）

  // --- ポーズ・自動ポーズ・再開設定 ---
  // GS（ガソリンスタンド）は給油が短時間で休憩扱いではないため手動ポーズ対象外とする
  pauseExcludedFacilityTypes: ['gas'],
  resumeSlowDurationSec: 2.0, // 再開直後の徐行保護時間（秒）
  resumeStartSpeedFactor: 0.45, // 再開直後の開始速度倍率
  resumeClearTrafficAhead: 80, // 再開時に自車前方この距離(m)以内の他車をクリア
  autoSaveIntervalSec: 5.0, // 走行・停車中の定期自動保存間隔（秒）

  // --- 開発者モード設定 ---
  // ?debug=1 のPIN認証用（仮値：公開時は任意の値へ変更してください。静的サイトのため抑止目的）
  debugPin: 'BakagamedevDev',

  // --- ご当地・日本縦断ルート設定 ---
  routeGoalTitle: '日本縦断制覇',
  landmarkLateralOffset: 15.0,
  landmarkAltLateralOffset: 19.5,
  landmarkFarLateralOffset: 42.0,
  landmarkSignOffset: 65, // ランドマーク手前の名前看板配置距離（ワールドm）
  routeSignLateralOffset: 2.6,
};

/**
 * ワールド距離 (m) をゲーム内表示距離 (km) へ変換する（単一物差し）
 */
export function worldMetersToDisplayKm(worldMeters, config = CONFIG) {
  return worldMeters / (config.worldMetersPerDisplayKm || 100);
}

/**
 * ゲーム内表示距離 (km) をワールド距離 (m) へ変換する（単一物差し）
 */
export function displayKmToWorldMeters(displayKm, config = CONFIG) {
  return displayKm * (config.worldMetersPerDisplayKm || 100);
}

/**
 * 表示kmをUI・看板向けの読みやすい表記（1km未満はm、1km以上はkm）へ整形する
 */
export function formatDisplayDistance(displayKm) {
  const safe = Math.max(0, Number(displayKm) || 0);
  if (safe < 1.0) {
    const meters = Math.round(safe * 100) * 10;
    return `${meters}m`;
  }
  return `${safe.toFixed(1)}km`;
}

/**
 * ワールド奥行き Z に対する道路中心の横オフセット（X）を返す。
 * 道路・他車・施設建物・予告看板・背景建物・路側物がすべてこの関数を共有する。
 */
export function curveOffsetAt(worldZ, config = CONFIG) {
  return (
    config.curveAmp * Math.sin(worldZ * config.curveFreq) +
    config.curveAmp * 0.4 * Math.sin(worldZ * config.curveFreq * 2.7 + 1.3)
  );
}

/**
 * curveOffsetAt の解析微分 dx/dz。
 */
export function curveSlopeAt(worldZ, config = CONFIG) {
  const f = config.curveFreq;
  return (
    config.curveAmp * f * Math.cos(worldZ * f) +
    config.curveAmp * 0.4 * f * 2.7 * Math.cos(worldZ * f * 2.7 + 1.3)
  );
}

/**
 * 道路進行方向（Three.js の -Z 向き前進）に対する Y軸回転角（ラジアン）。
 * +X 方向へカーブするとき車両・建物の正面(-Z)は右向き（負の Y回転）になる。
 */
export function curveHeadingAt(worldZ, config = CONFIG) {
  return -Math.atan2(curveSlopeAt(worldZ, config), 1);
}

/**
 * 他車出現時に「同Z付近で全3車線が横一列に塞がらない」安全な車線 (-1 | 0 | 1) を選ぶ。
 * 条件を満たす車線がない場合は null を返す（出現スキップ）。
 */
export function pickSafeTrafficLane(
  activeCars,
  worldZ,
  config = CONFIG,
  rng = Math.random,
  forcedLane = null
) {
  const sameLaneGap = config.trafficSameLaneMinGap ?? 18;
  const wallSpan = config.trafficWallCheckZRange ?? 30;
  const sameLaneBlocked = new Set();
  const nearCars = [];

  for (let i = 0; i < activeCars.length; i++) {
    const car = activeCars[i];
    if (!car || car.active === false) continue;
    const dz = Math.abs(car.worldZ - worldZ);
    if (dz < sameLaneGap) {
      sameLaneBlocked.add(car.lane);
    }
    if (dz < wallSpan) {
      nearCars.push(car);
    }
  }

  const lanes = [-1, 0, 1];
  const safeLanes = [];
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    if (sameLaneBlocked.has(lane)) continue;

    // 他の2車線それぞれに居る近傍車との組が幅 wallSpan 未満に3車線揃うならブロックとみなす
    let formsWall = false;
    for (let a = 0; a < nearCars.length && !formsWall; a++) {
      const c1 = nearCars[a];
      if (c1.lane === lane) continue;
      for (let b = a + 1; b < nearCars.length; b++) {
        const c2 = nearCars[b];
        if (c2.lane === lane || c2.lane === c1.lane) continue;
        const minZ = Math.min(worldZ, c1.worldZ, c2.worldZ);
        const maxZ = Math.max(worldZ, c1.worldZ, c2.worldZ);
        if (maxZ - minZ < wallSpan) {
          formsWall = true;
          break;
        }
      }
    }
    if (!formsWall) {
      safeLanes.push(lane);
    }
  }

  if (forcedLane !== null && forcedLane !== undefined) {
    return safeLanes.includes(forcedLane) ? forcedLane : null;
  }
  if (safeLanes.length === 0) return null;
  const idx = Math.min(safeLanes.length - 1, Math.floor(rng() * safeLanes.length));
  return safeLanes[idx];
}

/**
 * 他車1台ごとの走行速度を計算する（隊列固定化を防ぐための適度なばらつき）。
 */
export function computeTrafficCarSpeed(config = CONFIG, rng = Math.random) {
  const base = config.trafficSpeed ?? 28;
  const minF = config.trafficSpeedMinFactor ?? 0.84;
  const maxF = config.trafficSpeedMaxFactor ?? 1.16;
  const t = Math.max(0, Math.min(1, rng()));
  return base * (minF + t * (maxF - minF));
}

/**
 * 開発者モード (?debug=1) の PIN 入力値を検証する。
 */
export function verifyDebugPin(input, config = CONFIG) {
  const expected = String(config.debugPin ?? '').trim();
  if (!expected) return false;
  return String(input ?? '').trim() === expected;
}
