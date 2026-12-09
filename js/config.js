/**
 * ドライブサバイバル — 設定・バランス調整パラメータ & 共通カーブ関数
 *
 * ゲームバランスや3D描画の調整は基本的にこのファイル内の CONFIG を変更する。
 */

export const CONFIG = {
  // --- ゲージ・サバイバルバランス（プロトタイプ準拠） ---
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

  // --- 施設出現・停車システム（実距離ベース + 4〜8秒間隔準拠） ---
  facilityIntervalMin: 4, // 秒（scrollSpeed換算で120m）
  facilityIntervalMax: 8, // 秒（scrollSpeed換算で240m）
  facilityWindowSec: 5, // 停車可能ウィンドウの基準時間（150m / 30m/s = 5.0s）
  stopDurationSec: 3,

  // 実距離判定（プレイヤーは rel = playerCarZ 付近に存在）
  facilitySpawnDist: 360,
  facilityAdvanceSignOffset: 115, // 施設の何m手前に予告看板を置くか
  facilityStopStartDist: 125, // この距離以内に入ると停車可能
  facilityStopEndDist: -25, // この距離を過ぎると停車不可
  facilityCullDist: -65,

  facilities: [
    {
      type: 'sa',
      name: 'サービスエリア',
      short: 'SA',
      recover: { toilet: 70, hunger: 60, sleepy: 40, fuel: 0 },
      color: '#2e7d4f',
      accentColor: '#ffd166',
      badgeBg: 'rgba(46, 125, 79, 0.92)',
    },
    {
      type: 'conv',
      name: 'コンビニ',
      short: 'コンビニ',
      recover: { toilet: 70, hunger: 50, sleepy: 0, fuel: 0 },
      color: '#1f7a8c',
      accentColor: '#ff7b39',
      badgeBg: 'rgba(31, 122, 140, 0.92)',
    },
    {
      type: 'gas',
      name: 'ガソリンスタンド',
      short: 'GS',
      recover: { toilet: 30, hunger: 0, sleepy: 0, fuel: 100 },
      color: '#c83e3b',
      accentColor: '#ffe066',
      badgeBg: 'rgba(200, 62, 59, 0.92)',
    },
    {
      type: 'pa',
      name: 'パーキングエリア',
      short: 'PA',
      recover: { toilet: 70, hunger: 0, sleepy: 60, fuel: 0 },
      color: '#3461a8',
      accentColor: '#9be0ff',
      badgeBg: 'rgba(52, 97, 168, 0.92)',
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

  // --- 道路・カーブ・3Dシーン（メートル相当） ---
  laneWidth: 3.0, // 1車線幅（道路舗装幅 = laneWidth × 3 = 9.0m）
  roadShoulderWidth: 1.4, // 左右の路肩幅
  carWidth: 1.68, // 車幅（車線幅の0.56）
  roadRibbonSlices: 130, // 単一リボンジオメトリの分割数
  roadNearZ: -16, // リボン手前端（カメラ後方まで伸ばす）
  roadFarZ: 410, // リボン奥端
  roadTileLength: 16, // 道路テクスチャの1リピート長（m）

  scrollSpeed: 30, // 自車の進行速度（m/秒）
  trafficSpeed: 12, // 他車の進行速度（m/秒）
  steerSpeed: 2.6, // 長押し時の左右移動（車線/秒）
  laneClamp: 1.1, // 走行時の車線端限界

  curveAmp: 7.0, // カーブ振幅
  curveFreq: 0.006, // カーブ周波数

  trafficIntervalMin: 1.4,
  trafficIntervalMax: 3.0,
  trafficSpawnDist: 380,
  trafficColors: [0x5c9ad2, 0xd9b85f, 0x7bc47f, 0xd86c9a, 0xa8b4be, 0xe8edf2],

  playerCarZ: 2.0, // 自車のワールド前方基準（scene内では z = -2.0）
  collisionZRange: 3.4, // 衝突判定の前後幅
  collisionLaneRange: 0.58, // 衝突判定の横幅（車線単位）

  cameraHeight: 3.5,
  cameraBack: 7.8,
  cameraFov: 64,
  maxPixelRatio: 1.5,

  // --- 路側物・背景建物 ---
  roadsideCount: 24,
  roadsideSpacing: 19,
  bgBuildingCount: 28,
  bgBuildingSpacing: 22,
  bgFacilityClearance: 68, // 施設周囲はこの距離だけ右側の背景建物を非表示にする
  roadsideFacilityClearance: 38, // 施設周囲はこの距離だけ右側の木/街灯を非表示にする

  storageBestKey: 'drive_survival_best_km_v1',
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
