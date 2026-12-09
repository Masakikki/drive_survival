import { formatDisplayDistance } from './config.js';

/**
 * ご当地・日本縦断ルート管理（描画・DOMから完全に独立した純粋ロジック）
 * route-japan.json (v2) の cumulativeDisplayKm を正としてチェックポイント・県境・フェリー・到達地点を算出する。
 */
export class JapanRoute {
  constructor(routeData) {
    if (!routeData || !Array.isArray(routeData.checkpoints) || routeData.checkpoints.length === 0) {
      throw new Error('JapanRoute requires valid routeData with non-empty checkpoints');
    }

    this.routeName = routeData.routeName || '日本縦断ルート';
    this.realKmPerDisplayKm =
      Number(routeData.scale?.realKmPerDisplayKm) ||
      Number(routeData.scale?.realKmPerGameKm) ||
      10;

    this.checkpoints = [...routeData.checkpoints]
      .map((cp) => ({
        ...cp,
        cumulativeDisplayKm:
          cp.cumulativeDisplayKm !== undefined
            ? Number(cp.cumulativeDisplayKm)
            : Number(cp.cumulativeRealKm) / this.realKmPerDisplayKm,
      }))
      .sort((a, b) => a.cumulativeDisplayKm - b.cumulativeDisplayKm);

    this.totalCheckpoints = this.checkpoints.length;

    const goalCp =
      this.checkpoints.find((cp) => cp.goal) ||
      this.checkpoints[this.checkpoints.length - 1];
    this.goalCheckpoint = goalCp;
    this.goalDisplayKm =
      Number(routeData.scale?.displayTotalKm) ||
      Number(goalCp.cumulativeDisplayKm) ||
      0;
    this.goalGameKm = this.goalDisplayKm;
    this.goalRealKm = Number(goalCp.cumulativeRealKm) || 0;
    this.goalTitle = routeData.resultTieIn?.goalTitle || '日本縦断制覇';
  }

  getAllCheckpoints() {
    return this.checkpoints;
  }

  getCheckpointByOrder(order) {
    return this.checkpoints.find((cp) => cp.order === order) || null;
  }

  /**
   * ゲーム内表示走行距離 (km) から現在チェックポイントと次都市・ゴールまでの残距離を返す
   */
  getProgress(displayKm = 0) {
    const safeDist = Math.max(0, Number(displayKm) || 0);
    const realKm = safeDist * this.realKmPerDisplayKm;

    let currentIndex = 0;
    for (let i = 1; i < this.checkpoints.length; i++) {
      if (safeDist + 1e-6 >= this.checkpoints[i].cumulativeDisplayKm) {
        currentIndex = i;
      } else {
        break;
      }
    }

    const currentCheckpoint = this.checkpoints[currentIndex];
    const nextCheckpoint =
      currentIndex < this.checkpoints.length - 1
        ? this.checkpoints[currentIndex + 1]
        : null;

    const displayKmToNext = nextCheckpoint
      ? Math.max(0, nextCheckpoint.cumulativeDisplayKm - safeDist)
      : 0;
    const remainingDisplayKmToGoal = Math.max(
      0,
      Math.ceil(this.goalDisplayKm - safeDist - 1e-6)
    );
    const goalReached = safeDist + 1e-6 >= this.goalDisplayKm;
    const inFerrySection = Boolean(nextCheckpoint && nextCheckpoint.ferryFromPrevious);

    return {
      displayKm: safeDist,
      gameKm: safeDist,
      realKm,
      currentIndex,
      currentCheckpoint,
      nextCheckpoint,
      displayKmToNext,
      remainingDisplayKmToGoal,
      goalReached,
      inFerrySection,
      totalCheckpoints: this.totalCheckpoints,
    };
  }

  getCheckpointAtDistance(displayKm = 0) {
    return this.getProgress(displayKm).currentCheckpoint;
  }

  /**
   * 距離標テキスト（例: "仙台まで あと12km" / 1km未満は "あと600m"）
   */
  formatDistanceBoard(progress) {
    if (!progress) return '';
    if (progress.goalReached) {
      return `${this.goalCheckpoint.city}ゴール！${this.goalTitle}`;
    }
    const remLabel =
      progress.displayKmToNext >= 1.0
        ? `${Math.ceil(progress.displayKmToNext - 1e-6)}km`
        : formatDisplayDistance(progress.displayKmToNext);

    if (progress.inFerrySection && progress.nextCheckpoint) {
      return `津軽海峡フェリーで${progress.nextCheckpoint.city}へ！（あと${remLabel}）`;
    }
    if (progress.nextCheckpoint) {
      return `${progress.nextCheckpoint.city}まで あと${remLabel}`;
    }
    return `${progress.currentCheckpoint.city} 走行中`;
  }

  formatPrefectureEnter(prefecture) {
    return `${prefecture}に入りました`;
  }

  formatLandmarkBoard(checkpoint) {
    if (!checkpoint?.landmark) return '';
    return `${checkpoint.landmark}が見えてきた！`;
  }

  formatResultLocation(progress) {
    if (!progress) return '';
    if (progress.goalReached) {
      return `🎉 ${this.goalCheckpoint.city}ゴール！${this.goalTitle}！`;
    }
    return `${progress.currentCheckpoint.city}で力尽きた…（縦断まであと${progress.remainingDisplayKmToGoal}km）`;
  }
}
