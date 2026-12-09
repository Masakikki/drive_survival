/**
 * ご当地・日本縦断ルート管理（描画・DOMから完全に独立した純粋ロジック）
 * route-japan.json のデータを元にチェックポイント・県境・フェリー区間・到達地点を算出する。
 */
export class JapanRoute {
  constructor(routeData) {
    if (!routeData || !Array.isArray(routeData.checkpoints) || routeData.checkpoints.length === 0) {
      throw new Error('JapanRoute requires valid routeData with non-empty checkpoints');
    }

    this.routeName = routeData.routeName || '日本縦断ルート';
    this.realKmPerGameKm = Number(routeData.scale?.realKmPerGameKm) || 100;
    this.checkpoints = [...routeData.checkpoints].sort(
      (a, b) => a.cumulativeRealKm - b.cumulativeRealKm
    );
    this.totalCheckpoints = this.checkpoints.length;

    const goalCp =
      this.checkpoints.find((cp) => cp.goal) ||
      this.checkpoints[this.checkpoints.length - 1];
    this.goalCheckpoint = goalCp;
    this.goalRealKm = Number(goalCp.cumulativeRealKm) || 0;
    this.goalGameKm = this.goalRealKm / this.realKmPerGameKm;
    this.goalTitle = routeData.resultTieIn?.goalTitle || '日本縦断制覇';
  }

  getAllCheckpoints() {
    return this.checkpoints;
  }

  getCheckpointByOrder(order) {
    return this.checkpoints.find((cp) => cp.order === order) || null;
  }

  /**
   * ゲーム内走行距離 (km) から現在チェックポイントと次都市・ゴールまでの残距離を返す
   */
  getProgress(gameDistanceKm = 0) {
    const safeDist = Math.max(0, Number(gameDistanceKm) || 0);
    const realKm = safeDist * this.realKmPerGameKm;

    let currentIndex = 0;
    for (let i = 1; i < this.checkpoints.length; i++) {
      if (realKm >= this.checkpoints[i].cumulativeRealKm) {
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

    const realKmToNext = nextCheckpoint
      ? Math.max(0, Math.ceil(nextCheckpoint.cumulativeRealKm - realKm - 1e-6))
      : 0;
    const remainingRealKmToGoal = Math.max(
      0,
      Math.ceil(this.goalRealKm - realKm - 1e-6)
    );
    const goalReached = realKm + 1e-6 >= this.goalRealKm;
    const inFerrySection = Boolean(nextCheckpoint && nextCheckpoint.ferryFromPrevious);

    return {
      gameKm: safeDist,
      realKm,
      currentIndex,
      currentCheckpoint,
      nextCheckpoint,
      realKmToNext,
      remainingRealKmToGoal,
      goalReached,
      inFerrySection,
      totalCheckpoints: this.totalCheckpoints,
    };
  }

  getCheckpointAtDistance(gameDistanceKm = 0) {
    return this.getProgress(gameDistanceKm).currentCheckpoint;
  }

  /**
   * 距離標テキスト（例: "仙台まで あと120km"）
   */
  formatDistanceBoard(progress) {
    if (!progress) return '';
    if (progress.goalReached) {
      return `${this.goalCheckpoint.city}ゴール！${this.goalTitle}`;
    }
    if (progress.inFerrySection && progress.nextCheckpoint) {
      return `津軽海峡フェリーで${progress.nextCheckpoint.city}へ！（あと${progress.realKmToNext}km）`;
    }
    if (progress.nextCheckpoint) {
      return `${progress.nextCheckpoint.city}まで あと${progress.realKmToNext}km`;
    }
    return `${progress.currentCheckpoint.city} 走行中`;
  }

  formatPrefectureEnter(prefecture) {
    return `${prefecture}に入りました`;
  }

  formatResultLocation(progress) {
    if (!progress) return '';
    if (progress.goalReached) {
      return `🎉 ${this.goalCheckpoint.city}ゴール！${this.goalTitle}！`;
    }
    return `${progress.currentCheckpoint.city}で力尽きた…（縦断まであと${progress.remainingRealKmToGoal}km）`;
  }
}
