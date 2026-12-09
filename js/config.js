/**
 * がまんドライブ — 設定・バランス調整パラメータ & 共通カーブ関数
 *
 * ゲームバランスや3D描画の調整は基本的にこのファイル内の CONFIG を変更する。
 */

export const CONFIG = {
  // --- タイトル・SNSシェア設定 ---
  gameTitle: 'がまんドライブ',
  shareHashtag: '#がまんドライブ',
  shareSubHashtag: '#ブラウザゲーム',

  // --- ゲージ・サバイバルバランス ---
  speedKmPerSec: 2.0,
  gaugeMax: 100,
  cautionThreshold: 42,
  warnThreshold: 70,
  gaugeRates: {
    toilet: 1.1,
    hunger: 0.8,
    sleepy: 0.6,
    fuel: 0.9,
  },
  rampPerKm: 0.001,
  collisionGaugePenalty: 6,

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

  // --- 施設出現・停車システム（実距離ベース + 4〜8秒間隔準拠） ---
  facilityIntervalMin: 4, // 秒（scrollSpeed換算で120m）
  facilityIntervalMax: 8, // 秒（scrollSpeed換算で240m）
  facilityWindowSec: 2.3, // 停車可能ウィンドウの基準時間
  stopDurationSec: 3,
  facilityEnterFallbackSec: 1.0, // シーン無しテスト用フォールバック進入時間
  facilityExitSec: 0.9, // 建物前から右車線への合流所要時間

  // 実距離判定（進入レーン開始 z=+68 〜 建物正面中心 z=-1.0 までのみ停車可能）
  carHalfLength: 2.0,
  facilitySpawnDist: 250,
  facilityAdvanceSignOffset: 110, // 施設の何m手前に予告看板を置くか
  facilityStopStartDist: 68, // 進入レーン入口 (z = +68) から停車可能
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
      buildingHalfZ: 10,
    },
    {
      type: 'conv',
      name: 'コンビニ',
      short: 'コンビニ',
      recover: { toilet: 70, hunger: 50, sleepy: 0, fuel: 0 },
      color: '#1f7a8c',
      accentColor: '#ff7b39',
      parkOffsetX: 4.8,
      buildingHalfZ: 6.5,
    },
    {
      type: 'gas',
      name: 'ガソリンスタンド',
      short: 'GS',
      recover: { toilet: 30, hunger: 0, sleepy: 0, fuel: 100 },
      color: '#c83e3b',
      accentColor: '#ffe066',
      parkOffsetX: 5.5,
      buildingHalfZ: 8,
    },
    {
      type: 'pa',
      name: 'パーキングエリア',
      short: 'PA',
      recover: { toilet: 70, hunger: 0, sleepy: 60, fuel: 0 },
      color: '#3461a8',
      accentColor: '#9be0ff',
      parkOffsetX: 4.8,
      buildingHalfZ: 6,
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

  scrollSpeed: 30, // 自車の進行速度（m/秒）
  trafficSpeed: 12, // 他車の進行速度（m/秒）
  laneStepRepeatSec: 0.24, // 長押し時の連続車線変更間隔（秒）

  curveAmp: 7.0, // カーブ振幅
  curveFreq: 0.006, // カーブ周波数

  trafficIntervalMin: 1.4,
  trafficIntervalMax: 3.0,
  trafficSpawnDist: 265,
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
  bgFacilityClearance: 80, // 施設周囲はこの距離だけ右側の背景建物を非表示にする
  roadsideFacilityClearance: 74, // 施設周囲はこの距離だけ右側の木/街灯を非表示にする

  storageBestKey: 'drive_survival_best_km_v1',
  storageMuteKey: 'gaman_drive_muted_v1',
  storageMeibutsuKey: 'gaman_drive_meibutsu_v1',

  // --- ご当地・日本縦断ルート設定 ---
  routeDataUrl: './route-japan.json',
  routeGoalTitle: '日本縦断制覇',
  landmarkLateralOffset: 12.5,
  landmarkAltLateralOffset: 17.5,
  routeSignLateralOffset: 2.6,
};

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
