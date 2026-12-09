import { formatDisplayDistance } from './config.js';

/**
 * 秒数を MM:SS 形式に整形する
 */
export function formatDuration(seconds = 0) {
  const totalSec = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * ご当地・日本縦断ルート管理（描画・DOMから完全に独立した純粋ロジック）
 * route-japan.json (v3) に対応：
 * - 周回方向反転（奇数周: 鹿児島→札幌 / 偶数周: 札幌→鹿児島）
 * - 周回ごとの名物ローテーション（全20地点 × 3品 ＝ 60種）
 * - 統一表示距離（cumulativeDisplayKm）基準の進行・フェリー・到達地点算出
 */
export class JapanRoute {
  constructor(routeData) {
    if (
      !routeData ||
      !Array.isArray(routeData.checkpoints) ||
      routeData.checkpoints.length === 0
    ) {
      throw new Error('JapanRoute requires valid routeData with non-empty checkpoints');
    }

    this.routeName = routeData.routeName || '日本縦断ルート';
    this.realKmPerDisplayKm =
      Number(routeData.scale?.realKmPerDisplayKm) ||
      Number(routeData.scale?.realKmPerGameKm) ||
      10;

    this.checkpoints = [...routeData.checkpoints]
      .map((cp) => {
        const list =
          Array.isArray(cp.meibutsuList) && cp.meibutsuList.length > 0
            ? cp.meibutsuList.slice()
            : cp.meibutsu
              ? [cp.meibutsu]
              : [];
        return {
          ...cp,
          meibutsuList: list,
          meibutsu: cp.meibutsu || list[0] || '',
          cumulativeDisplayKm:
            cp.cumulativeDisplayKm !== undefined
              ? Number(cp.cumulativeDisplayKm)
              : Number(cp.cumulativeRealKm) / this.realKmPerDisplayKm,
        };
      })
      .sort((a, b) => a.cumulativeDisplayKm - b.cumulativeDisplayKm);

    this.totalCheckpoints = this.checkpoints.length;
    this.totalMeibutsuCount = this.checkpoints.reduce(
      (sum, cp) => sum + cp.meibutsuList.length,
      0
    );

    const goalCp =
      this.checkpoints.find((cp) => cp.goal) ||
      this.checkpoints[this.checkpoints.length - 1];
    this.goalCheckpoint = goalCp;
    this.startCheckpoint = this.checkpoints[0];
    this.goalDisplayKm =
      Number(routeData.scale?.displayTotalKm) ||
      Number(goalCp.cumulativeDisplayKm) ||
      0;
    this.goalGameKm = this.goalDisplayKm;
    this.goalRealKm = Number(goalCp.cumulativeRealKm) || 0;
    this.goalTitle = routeData.resultTieIn?.goalTitle || '日本縦断制覇';

    this._lapCache = new Map();
  }

  getAllCheckpoints() {
    return this.checkpoints;
  }

  getCheckpointByOrder(order) {
    return this.checkpoints.find((cp) => cp.order === order) || null;
  }

  getDirectionForLap(lap = 1) {
    return Math.max(1, Math.floor(lap)) % 2 === 1 ? 'forward' : 'reverse';
  }

  /**
   * 指定チェックポイントの周回 n に応じた名物（meibutsuList[(n-1) % len]）を返す
   */
  getMeibutsuForLap(checkpoint, lap = 1) {
    if (!checkpoint) return null;
    const list = checkpoint.meibutsuList || [];
    if (list.length === 0) return null;
    const safeLap = Math.max(1, Math.floor(lap));
    const variantIndex = (safeLap - 1) % list.length;
    return {
      id: `${checkpoint.order}:${variantIndex}`,
      order: checkpoint.order,
      variantIndex,
      name: list[variantIndex],
      city: checkpoint.city,
      prefecture: checkpoint.prefecture,
      landmark: checkpoint.landmark,
    };
  }

  /**
   * 全60種のご当地名物エントリ一覧を返す
   */
  getAllMeibutsuEntries() {
    const out = [];
    for (const cp of this.checkpoints) {
      for (let v = 0; v < cp.meibutsuList.length; v++) {
        out.push({
          id: `${cp.order}:${v}`,
          order: cp.order,
          variantIndex: v,
          name: cp.meibutsuList[v],
          city: cp.city,
          prefecture: cp.prefecture,
          landmark: cp.landmark,
          cumulativeDisplayKm: cp.cumulativeDisplayKm,
        });
      }
    }
    return out;
  }

  /**
   * 周回 n の進行順チェックポイント配列（各要素に lapDisplayKm と activeMeibutsu を付与）
   */
  getLapCheckpoints(lap = 1) {
    const safeLap = Math.max(1, Math.floor(lap));
    if (this._lapCache.has(safeLap)) {
      return this._lapCache.get(safeLap);
    }

    const direction = this.getDirectionForLap(safeLap);
    const ordered =
      direction === 'forward'
        ? this.checkpoints
        : [...this.checkpoints].reverse();

    const list = ordered.map((cp) => ({
      ...cp,
      lapDisplayKm:
        direction === 'forward'
          ? cp.cumulativeDisplayKm
          : Math.max(0, this.goalDisplayKm - cp.cumulativeDisplayKm),
      activeMeibutsu: this.getMeibutsuForLap(cp, safeLap),
    }));

    this._lapCache.set(safeLap, list);
    return list;
  }

  /**
   * 累計表示走行距離と現在周回数からチェックポイント進行状況を返す
   */
  getProgress(totalDisplayKm = 0, lap = 1) {
    const safeTotal = Math.max(0, Number(totalDisplayKm) || 0);
    const safeLap = Math.max(1, Math.floor(lap));
    const lapBaseKm = (safeLap - 1) * this.goalDisplayKm;
    const lapDisplayKm = Math.max(0, safeTotal - lapBaseKm);
    const direction = this.getDirectionForLap(safeLap);
    const lapCps = this.getLapCheckpoints(safeLap);

    let currentIndex = 0;
    for (let i = 1; i < lapCps.length; i++) {
      if (lapDisplayKm + 1e-6 >= lapCps[i].lapDisplayKm) {
        currentIndex = i;
      } else {
        break;
      }
    }

    const currentCheckpoint = lapCps[currentIndex];
    const nextCheckpoint =
      currentIndex < lapCps.length - 1 ? lapCps[currentIndex + 1] : null;

    const displayKmToNext = nextCheckpoint
      ? Math.max(0, nextCheckpoint.lapDisplayKm - lapDisplayKm)
      : 0;
    const remainingDisplayKmToGoal = Math.max(
      0,
      Math.ceil(this.goalDisplayKm - lapDisplayKm - 1e-6)
    );
    const lapGoalReached = lapDisplayKm + 1e-6 >= this.goalDisplayKm;
    const goalReached = safeTotal + 1e-6 >= this.goalDisplayKm;

    // 順方向は 青森→函館 (next.ferryFromPrevious)、逆方向は 函館→青森 (current.ferryFromPrevious)
    const inFerrySection =
      direction === 'forward'
        ? Boolean(nextCheckpoint && nextCheckpoint.ferryFromPrevious)
        : Boolean(
            currentCheckpoint &&
              currentCheckpoint.ferryFromPrevious &&
              nextCheckpoint
          );

    return {
      lap: safeLap,
      direction,
      lapDisplayKm,
      displayKm: safeTotal,
      gameKm: safeTotal,
      realKm: safeTotal * this.realKmPerDisplayKm,
      currentIndex,
      currentCheckpoint,
      nextCheckpoint,
      currentMeibutsu: currentCheckpoint.activeMeibutsu,
      displayKmToNext,
      remainingDisplayKmToGoal,
      lapGoalReached,
      goalReached,
      inFerrySection,
      totalCheckpoints: this.totalCheckpoints,
      totalMeibutsuCount: this.totalMeibutsuCount,
    };
  }

  getCheckpointAtDistance(totalDisplayKm = 0, lap = 1) {
    return this.getProgress(totalDisplayKm, lap).currentCheckpoint;
  }

  /**
   * 距離標テキスト（例: "仙台まで あと12km" / 1km未満は "あと600m"）
   */
  formatDistanceBoard(progress) {
    if (!progress) return '';
    if (progress.lapGoalReached) {
      return `${progress.currentCheckpoint.city}ゴール！`;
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

  /**
   * 走行中HUD中央に表示する次都市・残距離テキスト（周回単位で判定）
   */
  formatHudNextText(progress) {
    if (!progress) return '';
    if (progress.lapGoalReached) {
      return `🏆 ${progress.currentCheckpoint.city}ゴール！${this.goalTitle}`;
    }
    if (!progress.nextCheckpoint) return '';

    const remLabel =
      progress.displayKmToNext >= 1.0
        ? `${Math.ceil(progress.displayKmToNext - 1e-6)}km`
        : formatDisplayDistance(progress.displayKmToNext);

    if (progress.inFerrySection) {
      return `⛴ フェリー → ${progress.nextCheckpoint.city} あと${remLabel}`;
    }
    return `${progress.nextCheckpoint.city}まで あと${remLabel}`;
  }

  formatPrefectureEnter(prefecture) {
    return `${prefecture}に入りました`;
  }

  formatLandmarkBoard(checkpoint) {
    if (!checkpoint?.landmark) return '';
    return `${checkpoint.landmark}が見えてきた！`;
  }

  formatResultLocation(progress, completedLaps = 0) {
    if (!progress) return '';
    if (completedLaps >= 1 && progress.lap === 1 && progress.goalReached) {
      return `🎉 ${this.goalCheckpoint.city}ゴール！${this.goalTitle}！`;
    }
    if (completedLaps >= 1) {
      return `🔥 ${progress.lap}周目・${progress.currentCheckpoint.city}まで到達（${completedLaps}周完走）`;
    }
    if (progress.goalReached) {
      return `🎉 ${this.goalCheckpoint.city}ゴール！${this.goalTitle}！`;
    }
    return `${progress.currentCheckpoint.city}で力尽きた…（縦断まであと${progress.remainingDisplayKmToGoal}km）`;
  }
}
