import {
  CONFIG,
  worldMetersToDisplayKm,
  formatDisplayDistance,
  verifyDebugPin,
} from './config.js';
import { DriveSurvivalGame } from './game.js';
import { ThreeDriveScene } from './scene.js';
import { SoundEngine } from './audio.js';
import { JapanRoute, formatDuration } from './route.js';
import { ROUTE_JAPAN_DATA } from './route-data.js';

const $ = (id) => document.getElementById(id);

const container = $('threeContainer');
const game = new DriveSurvivalGame(CONFIG);
const scene = new ThreeDriveScene(container, CONFIG);
const sound = new SoundEngine(CONFIG);

window.__driveSurvivalReady = true;
window.__gameDebug = { game, scene, sound, CONFIG };

$('loadError').classList.add('hidden');

const FACILITY_WINDOW_SEC =
  (CONFIG.facilityStopStartDist - CONFIG.facilityStopEndDist) / CONFIG.scrollSpeed;

function loadBest() {
  try {
    const val = Number(localStorage.getItem(CONFIG.storageBestKey) || 0);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

const urlParams = new URLSearchParams(location.search);
const showPerf = urlParams.get('perf') === '1';
const hasDebugQuery = urlParams.get('debug') === '1';
// 開発者モードは ?debug=1 かつ PIN認証通過後のみ有効（誤入力時は通常モード）
let isDebugMode = false;

// iOS Safari 等で下部ボタンが見切れないよう実ビューポート高さを --app-h へ同期
function syncViewportHeight() {
  const h = window.visualViewport?.height || window.innerHeight;
  if (h > 0) {
    document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
  }
}
syncViewportHeight();
window.addEventListener('resize', syncViewportHeight);
window.visualViewport?.addEventListener('resize', syncViewportHeight);
window.visualViewport?.addEventListener('scroll', syncViewportHeight);

function saveBest(km) {
  if (isDebugMode) return;
  try {
    localStorage.setItem(CONFIG.storageBestKey, km.toFixed(1));
  } catch {
    // プライベートモード等では無視
  }
}

function loadNumberStorage(key, fallback = 0) {
  try {
    const val = Number(localStorage.getItem(key) || fallback);
    return Number.isFinite(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

function saveNumberStorage(key, val, decimals = 1) {
  if (isDebugMode) return;
  try {
    localStorage.setItem(key, Number(val).toFixed(decimals));
  } catch {
    // プライベートモード等では無視
  }
}

function loadSavedMeibutsuKeys() {
  try {
    const raw = localStorage.getItem(CONFIG.storageMeibutsuKey);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return new Set();
    return new Set(
      arr.map((entry) =>
        typeof entry === 'number' ? `${entry}:0` : String(entry)
      )
    );
  } catch {
    return new Set();
  }
}

function saveMeibutsuKeys(keySet) {
  if (isDebugMode) return;
  try {
    localStorage.setItem(
      CONFIG.storageMeibutsuKey,
      JSON.stringify(Array.from(keySet))
    );
  } catch {
    // プライベートモード等では無視
  }
}

function saveResumeState() {
  if (isDebugMode) return false;
  const snapshot = game.serializeState();
  if (!snapshot) return false;
  try {
    localStorage.setItem(CONFIG.storageSaveStateKey, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

function loadResumeState() {
  if (isDebugMode) return null;
  try {
    const raw = localStorage.getItem(CONFIG.storageSaveStateKey);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.version !== 1 || !Number.isFinite(data.distance)) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function clearResumeState() {
  if (isDebugMode) return;
  try {
    localStorage.removeItem(CONFIG.storageSaveStateKey);
  } catch {
    // プライベートモード等では無視
  }
}

let bestDistance = loadNumberStorage(CONFIG.storageBestKey, 0);
let bestCompletedLaps = Math.floor(loadNumberStorage(CONFIG.storageBestLapsKey, 0));
let bestClearTimeSec = loadNumberStorage(CONFIG.storageBestClearTimeKey, 0);
const savedMeibutsuKeys = loadSavedMeibutsuKeys();
let resultRenderedThisRun = false;
let endingRenderedThisRun = false;
let lastChimedFacilityId = null;
let fanfareTimer = null;
let toastTimer = null;
let routeNoticeTimer = null;
let flashTimer = null;

function syncMuteButton() {
  const btn = $('muteBtn');
  if (!btn) return;
  const muted = sound.isMuted;
  btn.textContent = muted ? '🔇' : '🔊';
  btn.classList.toggle('muted', muted);
  btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
}

syncMuteButton();

function showToast(text, durationMs = 1700) {
  const el = $('feedbackToast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

function showRouteNotice(text, durationMs = 2400) {
  const el = $('routeNotice');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(routeNoticeTimer);
  routeNoticeTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

function syncCollectionCounts() {
  const total = game.route?.totalMeibutsuCount || 60;
  const count = savedMeibutsuKeys.size;
  const titleEl = $('collectionTitleCount');
  const titleTotalEl = $('collectionTitleTotal');
  const resEl = $('collectionResultCount');
  const resTotalEl = $('collectionResultTotal');
  const modalEl = $('collectionModalProgress');
  if (titleEl) titleEl.textContent = String(count);
  if (titleTotalEl) titleTotalEl.textContent = String(total);
  if (resEl) resEl.textContent = String(count);
  if (resTotalEl) resTotalEl.textContent = String(total);
  if (modalEl) modalEl.textContent = `収集 ${count} / ${total}`;
}

function renderCollectionModal() {
  syncCollectionCounts();
  const listEl = $('collectionList');
  if (!listEl) return;
  listEl.innerHTML = '';

  const checkpoints = game.route?.getAllCheckpoints() || [];
  if (checkpoints.length === 0) {
    listEl.innerHTML = '<div class="collection-item">ルートデータを読み込み中です…</div>';
    return;
  }

  for (const cp of checkpoints) {
    const variants = cp.meibutsuList || [cp.meibutsu];
    let anyUnlocked = false;
    const slotsHtml = variants
      .map((name, vIdx) => {
        const key = `${cp.order}:${vIdx}`;
        const got = savedMeibutsuKeys.has(key);
        if (got) anyUnlocked = true;
        return `<div class="collection-slot${got ? ' got' : ''}">${got ? `🍱 ${name}` : `${vIdx + 1}周目 ？？？`}</div>`;
      })
      .join('');

    const row = document.createElement('div');
    row.className = `collection-item${anyUnlocked ? ' unlocked' : ''}`;
    row.innerHTML = `
      <div class="collection-item-meta">
        <div class="collection-item-city">${cp.order + 1}. ${cp.city}（${cp.prefecture}）</div>
        <div class="collection-item-landmark">🏛 ${cp.landmark} / ${cp.cumulativeDisplayKm}km</div>
      </div>
      <div class="collection-item-variants">${slotsHtml}</div>
    `;
    listEl.appendChild(row);
  }
}

function openCollectionModal() {
  sound.playClick();
  renderCollectionModal();
  $('collectionModal')?.classList.remove('hidden');
}

function closeCollectionModal() {
  sound.playClick();
  $('collectionModal')?.classList.add('hidden');
}

syncCollectionCounts();

function triggerCollisionFeedback(impactKind) {
  const flash = $('collisionFlash');
  flash.classList.add('active');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => flash.classList.remove('active'), 320);

  if (impactKind === 'rear') {
    showToast(
      `💥 追突！車線変更で追い抜こう (+${CONFIG.collisionGaugePenalty})`,
      1800
    );
  } else {
    showToast(`💥 接触！全ゲージ +${CONFIG.collisionGaugePenalty}`, 1400);
  }
}

function formatRecoverSummary(facility) {
  const parts = [];
  for (const [k, v] of Object.entries(facility.recover)) {
    if (v > 0) parts.push(`${CONFIG.gaugeIcons[k]}-${v}`);
  }
  return parts.join(' ');
}

// 4ゲージDOM構築
const gaugeEls = {};
for (const key of Object.keys(CONFIG.gaugeLabels)) {
  const wrap = document.createElement('div');
  wrap.className = 'gauge';
  wrap.innerHTML = `
    <div class="gauge-head">
      <span>${CONFIG.gaugeLabels[key]}</span>
      <span class="val">0%</span>
    </div>
    <div class="bar"><div></div></div>
  `;
  $('gauges').appendChild(wrap);
  gaugeEls[key] = {
    bar: wrap.querySelector('.bar > div'),
    val: wrap.querySelector('.val'),
    lastVal: -1,
    lastCls: '',
  };
}

const domCache = {
  distanceText: '',
  bestText: '',
  statusText: '',
  statusClass: '',
  routeShown: null,
  routeFerry: null,
  routeCity: '',
  routeNext: '',
  routeMb: '',
  missionShown: null,
  missionText: '',
  missionClass: '',
  bannerMode: '',
  facilityTag: '',
  facilityTitle: '',
  facilityRecover: '',
  facilityCountdown: '',
  facilityPct: '',
  stopDisabled: null,
  stopReady: null,
  stopText: '',
  pauseVisible: null,
  pauseAllowed: null,
  pauseShown: null,
  pauseReason: '',
  brakeVisible: null,
  brakeUnlocked: null,
  brakeActive: null,
  titleShown: null,
  endingShown: false,
  gameoverShown: false,
};

const elDistance = $('distance');
const elBestDistance = $('bestDistance');
const elStatus = $('statusLine');
const elRouteHud = $('routeHud');
const elRouteCity = $('routeCity');
const elRouteNext = $('routeNext');
const elRouteMb = $('routeMeibutsu');
const elMissionChip = $('missionChip');
const elBanner = $('facilityBanner');
const elFacilityTag = $('facilityTag');
const elFacilityTitle = $('facilityTitle');
const elFacilityRecover = $('facilityRecover');
const elFacilityCountdown = $('facilityCountdown');
const elFacilityBar = $('facilityProgressBar');
const elStopBtn = $('stopBtn');
const elPauseBtn = $('pauseBtn');
const elPauseOverlay = $('pauseOverlay');
const elBrakeBtn = $('brakeBtn');
const elTitleOverlay = $('titleOverlay');
const elResumeSavedBtn = $('resumeSavedBtn');
const elResumeSavedMeta = $('resumeSavedMeta');
const elStartBtn = $('startBtn');
const elTitleBestBox = $('titleBestBox');
const elTitleBestDistance = $('titleBestDistance');
const elEndingOverlay = $('endingOverlay');
const elGameoverBox = $('gameoverBox');

function renderHUD() {
  const distText = game.distance.toFixed(1);
  if (domCache.distanceText !== distText) {
    domCache.distanceText = distText;
    elDistance.textContent = distText;
  }

  const bestText = bestDistance.toFixed(1);
  if (domCache.bestText !== bestText) {
    domCache.bestText = bestText;
    elBestDistance.textContent = bestText;
  }

  let anyDanger = false;
  for (const key of Object.keys(gaugeEls)) {
    const g = gaugeEls[key];
    const v = Math.min(100, Math.floor(game.gauges[key]));
    if (v >= CONFIG.warnThreshold) anyDanger = true;
    if (g.lastVal !== v) {
      g.lastVal = v;
      g.bar.style.width = `${v}%`;
      g.val.textContent = `${v}%`;
    }
    const cls =
      v >= CONFIG.warnThreshold
        ? 'danger'
        : v >= CONFIG.cautionThreshold
          ? 'warn'
          : '';
    if (g.lastCls !== cls) {
      g.lastCls = cls;
      g.bar.className = cls;
    }
  }

  if (anyDanger && game.state === 'driving') {
    sound.playDangerWarn();
  }

  let statusText = '走行中';
  let statusClass = 'status-pill';
  if (game.state === 'title') {
    statusText = '待機中';
  } else if (game.state === 'paused') {
    statusClass = 'status-pill stopped';
    statusText = '一時停止';
  } else if (game.state === 'stopped') {
    statusClass = 'status-pill stopped';
    statusText =
      game.stopPhase === 'entering'
        ? '施設へ進入中'
        : game.stopPhase === 'exiting'
          ? '本線へ合流中'
          : `建物前で休憩中 ${Math.max(0, game.stopTimer).toFixed(1)}s`;
  } else if (game.state === 'ending') {
    statusClass = 'status-pill stopped';
    statusText = '日本縦断制覇！';
  } else if (game.state === 'gameover') {
    statusClass = 'status-pill gameover';
    statusText = 'GAME OVER';
  } else if (game.isBrakeActive) {
    statusText = '減速中';
  } else if (game.resumeSlowTimer > 0) {
    statusText = '徐行再開中';
  } else if (scene.blockedByTraffic) {
    statusText = '減速追従中';
  }
  if (domCache.statusText !== statusText) {
    domCache.statusText = statusText;
    elStatus.textContent = statusText;
  }
  if (domCache.statusClass !== statusClass) {
    domCache.statusClass = statusClass;
    elStatus.className = statusClass;
  }

  const routeProg = game.routeProgress;
  const showRouteHud = Boolean(routeProg && game.state !== 'title');
  if (domCache.routeShown !== showRouteHud) {
    domCache.routeShown = showRouteHud;
    elRouteHud.classList.toggle('hidden', !showRouteHud);
  }
  if (showRouteHud) {
    if (domCache.routeFerry !== routeProg.inFerrySection) {
      domCache.routeFerry = routeProg.inFerrySection;
      elRouteHud.classList.toggle('ferry', routeProg.inFerrySection);
    }
    const cityText =
      routeProg.lap >= 2
        ? `🔄${routeProg.lap}周 ${routeProg.currentCheckpoint.city}`
        : `📍 ${routeProg.currentCheckpoint.city}`;
    if (domCache.routeCity !== cityText) {
      domCache.routeCity = cityText;
      elRouteCity.textContent = cityText;
    }
    const nextText = game.route.formatHudNextText(routeProg);
    if (domCache.routeNext !== nextText) {
      domCache.routeNext = nextText;
      elRouteNext.textContent = nextText;
    }
    const mbText = `🍱 ${game.collectedMeibutsu.length}`;
    if (domCache.routeMb !== mbText) {
      domCache.routeMb = mbText;
      elRouteMb.textContent = mbText;
    }
  }

  const mission = game.activeMission;
  const showMission = Boolean(
    mission && (game.state === 'driving' || game.state === 'stopped')
  );
  if (domCache.missionShown !== showMission) {
    domCache.missionShown = showMission;
    elMissionChip?.classList.toggle('hidden', !showMission);
  }
  if (showMission && elMissionChip) {
    const mCls =
      mission.status === 'achieved'
        ? 'mission-chip achieved'
        : mission.status === 'failed'
          ? 'mission-chip failed'
          : 'mission-chip';
    if (domCache.missionClass !== mCls) {
      domCache.missionClass = mCls;
      elMissionChip.className = mCls;
    }
    const mTxt =
      mission.status === 'achieved'
        ? `✅ 達成見込: ${mission.label}`
        : mission.status === 'failed'
          ? `— ミッション終了: ${mission.label}`
          : `🎯 ミッション: ${mission.label}`;
    if (domCache.missionText !== mTxt) {
      domCache.missionText = mTxt;
      elMissionChip.textContent = mTxt;
    }
  }

  const activeFac = game.facility;
  const approachingFac = game.approachingFacility;
  const upcomingFac = activeFac || approachingFac;

  const isLocalSpecialFac = (fac) =>
    Boolean(routeProg && fac && (fac.type === 'sa' || fac.type === 'pa'));
  const meibutsuTagForFac = (fac) =>
    isLocalSpecialFac(fac)
      ? ` / 🍱 ${routeProg.currentMeibutsu?.name || routeProg.currentCheckpoint.meibutsu}`
      : '';

  if (
    upcomingFac &&
    game.state === 'driving' &&
    upcomingFac.id !== lastChimedFacilityId
  ) {
    lastChimedFacilityId = upcomingFac.id;
    sound.playFacilityApproach();
  }

  if (activeFac && game.canStop) {
    if (domCache.bannerMode !== 'stoppable') {
      domCache.bannerMode = 'stoppable';
      elBanner.classList.remove('hidden', 'wrong-lane');
      elBanner.classList.add('stoppable');
    }
    if (domCache.facilityTag !== activeFac.short) {
      domCache.facilityTag = activeFac.short;
      elFacilityTag.textContent = activeFac.short;
      elFacilityTag.style.background = activeFac.color;
    }
    const title = `${activeFac.name} に停車できます！`;
    if (domCache.facilityTitle !== title) {
      domCache.facilityTitle = title;
      elFacilityTitle.textContent = title;
    }
    const rec = `回復: ${formatRecoverSummary(activeFac)}${meibutsuTagForFac(activeFac)}`;
    if (domCache.facilityRecover !== rec) {
      domCache.facilityRecover = rec;
      elFacilityRecover.textContent = rec;
    }
    const cd = `${game.facilityTimer.toFixed(1)}s`;
    if (domCache.facilityCountdown !== cd) {
      domCache.facilityCountdown = cd;
      elFacilityCountdown.textContent = cd;
    }
    const windowSec =
      game.getFacilityStopWindowSec(activeFac) || FACILITY_WINDOW_SEC;
    const pct = `${Math.max(0, Math.min(100, (game.facilityTimer / windowSec) * 100)).toFixed(1)}%`;
    if (domCache.facilityPct !== pct) {
      domCache.facilityPct = pct;
      elFacilityBar.style.width = pct;
    }

    setStopButton(false, true, `🛑 ${activeFac.short}に止まる`);
  } else if (activeFac && !game.isInFacilityLane) {
    if (domCache.bannerMode !== 'wrong-lane') {
      domCache.bannerMode = 'wrong-lane';
      elBanner.classList.remove('hidden', 'stoppable');
      elBanner.classList.add('wrong-lane');
    }
    if (domCache.facilityTag !== activeFac.short) {
      domCache.facilityTag = activeFac.short;
      elFacilityTag.textContent = activeFac.short;
      elFacilityTag.style.background = activeFac.color;
    }
    const title = `${activeFac.name} — 左車線から入れます`;
    if (domCache.facilityTitle !== title) {
      domCache.facilityTitle = title;
      elFacilityTitle.textContent = title;
    }
    const rec = `◀ 左車線へ移動で停車OK（${formatRecoverSummary(activeFac)}）${meibutsuTagForFac(activeFac)}`;
    if (domCache.facilityRecover !== rec) {
      domCache.facilityRecover = rec;
      elFacilityRecover.textContent = rec;
    }
    const cd = `${game.facilityTimer.toFixed(1)}s`;
    if (domCache.facilityCountdown !== cd) {
      domCache.facilityCountdown = cd;
      elFacilityCountdown.textContent = cd;
    }
    const windowSec =
      game.getFacilityStopWindowSec(activeFac) || FACILITY_WINDOW_SEC;
    const pct = `${Math.max(0, Math.min(100, (game.facilityTimer / windowSec) * 100)).toFixed(1)}%`;
    if (domCache.facilityPct !== pct) {
      domCache.facilityPct = pct;
      elFacilityBar.style.width = pct;
    }

    setStopButton(true, false, '左車線から入れます');
  } else if (approachingFac) {
    if (domCache.bannerMode !== 'approaching') {
      domCache.bannerMode = 'approaching';
      elBanner.classList.remove('hidden', 'stoppable', 'wrong-lane');
    }
    if (domCache.facilityTag !== approachingFac.short) {
      domCache.facilityTag = approachingFac.short;
      elFacilityTag.textContent = approachingFac.short;
      elFacilityTag.style.background = approachingFac.color;
    }
    const title = `${approachingFac.name} が前方に出現`;
    if (domCache.facilityTitle !== title) {
      domCache.facilityTitle = title;
      elFacilityTitle.textContent = title;
    }
    const rec = `左車線で入店可（${formatRecoverSummary(approachingFac)}）${meibutsuTagForFac(approachingFac)}`;
    if (domCache.facilityRecover !== rec) {
      domCache.facilityRecover = rec;
      elFacilityRecover.textContent = rec;
    }
    const distToStopWorld = Math.max(
      1,
      game.facilityDistance - CONFIG.facilityStopStartDist
    );
    const cd = `あと${formatDisplayDistance(worldMetersToDisplayKm(distToStopWorld, CONFIG))}`;
    if (domCache.facilityCountdown !== cd) {
      domCache.facilityCountdown = cd;
      elFacilityCountdown.textContent = cd;
    }
    if (domCache.facilityPct !== '100%') {
      domCache.facilityPct = '100%';
      elFacilityBar.style.width = '100%';
    }

    setStopButton(true, false, '接近中…');
  } else {
    if (domCache.bannerMode !== 'hidden') {
      domCache.bannerMode = 'hidden';
      elBanner.classList.add('hidden');
      elBanner.classList.remove('stoppable', 'wrong-lane');
    }
    const txt =
      game.state === 'stopped'
        ? game.stopPhase === 'entering'
          ? '施設へ進入中…'
          : game.stopPhase === 'exiting'
            ? '本線へ合流中…'
            : `休憩中 (${Math.max(0, game.stopTimer).toFixed(1)}s)`
        : '止まる';
    setStopButton(true, false, txt);
  }

  // タイトル画面ゲート
  const isTitle = game.state === 'title';
  if (domCache.titleShown !== isTitle) {
    domCache.titleShown = isTitle;
    elTitleOverlay.classList.toggle('hidden', !isTitle);
    if (isTitle) {
      elTitleBestDistance.textContent = bestDistance.toFixed(1);
      const lapSuffix =
        bestCompletedLaps > 0
          ? ` / ${bestCompletedLaps}周完走` +
            (bestClearTimeSec > 0 ? ` (${formatDuration(bestClearTimeSec)})` : '')
          : '';
      const lapBadgeEl = $('titleBestLaps');
      if (lapBadgeEl) lapBadgeEl.textContent = lapSuffix;
      elTitleBestBox.classList.toggle(
        'hidden',
        bestDistance <= 0 && bestCompletedLaps <= 0
      );
      syncTitleResumeButton();
    }
  }

  // 1周目完走エンディング画面
  if (game.state === 'ending') {
    if (!endingRenderedThisRun) {
      endingRenderedThisRun = true;
      if (game.distance > bestDistance) {
        bestDistance = game.distance;
        saveBest(bestDistance);
        elBestDistance.textContent = bestDistance.toFixed(1);
        domCache.bestText = elBestDistance.textContent;
      }
      if (game.completedLaps > bestCompletedLaps) {
        bestCompletedLaps = game.completedLaps;
        saveNumberStorage(CONFIG.storageBestLapsKey, bestCompletedLaps, 0);
      }
      if (
        game.firstClearTimeSec > 0 &&
        (bestClearTimeSec <= 0 || game.firstClearTimeSec < bestClearTimeSec)
      ) {
        bestClearTimeSec = game.firstClearTimeSec;
        saveNumberStorage(CONFIG.storageBestClearTimeKey, bestClearTimeSec, 1);
      }

      const summary = game.getResultSummary();
      $('endingClearTime').textContent = formatDuration(game.firstClearTimeSec || game.elapsedSec);
      $('endingBestTime').textContent =
        bestClearTimeSec > 0 ? `最速: ${formatDuration(bestClearTimeSec)}` : '最速: --:--';
      $('endingRank').textContent = summary.title;
      $('endingDistance').textContent = summary.distance.toFixed(1);
      $('endingMeibutsu').textContent = String(summary.route?.meibutsuCount ?? 0);
      $('endingMissions').textContent = String(summary.missionClearCount ?? 0);
      $('endingStops').textContent = String(summary.stopCount);
      $('endingCollisions').textContent = String(summary.collisionCount);
      $('endingShareXBtn').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(summary.shareText)}`;
      syncCollectionCounts();

      sound.playGoalFanfare();
    }
    if (!domCache.endingShown) {
      domCache.endingShown = true;
      elEndingOverlay?.classList.remove('hidden');
    }
  } else if (domCache.endingShown) {
    domCache.endingShown = false;
    elEndingOverlay?.classList.add('hidden');
  }

  // ゲームオーバー結果画面
  if (game.state === 'gameover') {
    if (!resultRenderedThisRun) {
      resultRenderedThisRun = true;
      clearResumeState();
      const isNew = game.distance > bestDistance && game.distance > 0;
      if (isNew) {
        bestDistance = game.distance;
        saveBest(bestDistance);
        elBestDistance.textContent = bestDistance.toFixed(1);
        domCache.bestText = elBestDistance.textContent;
      }
      if (game.completedLaps > bestCompletedLaps) {
        bestCompletedLaps = game.completedLaps;
        saveNumberStorage(CONFIG.storageBestLapsKey, bestCompletedLaps, 0);
      }

      const summary = game.getResultSummary();
      $('gameoverReason').textContent = CONFIG.gameOverReasons[game.gameOverKey];
      const locEl = $('resultLocation');
      if (summary.route?.locationText) {
        locEl.textContent = summary.route.locationText;
        locEl.classList.remove('hidden');
      } else {
        locEl.classList.add('hidden');
      }
      $('resultTitle').textContent = summary.title;
      $('resultMessage').textContent = summary.message;
      $('gameoverScore').textContent = summary.distance.toFixed(1);
      $('resultBest').textContent = bestDistance.toFixed(1);
      $('resultLapInfo').textContent =
        summary.completedLaps > 0
          ? `${summary.lap}周目（${summary.completedLaps}周完走）`
          : `${summary.lap}周目`;
      $('resultBestLaps').textContent =
        bestCompletedLaps > 0 ? `最高 ${bestCompletedLaps}周完走` : '';
      $('newRecordBadge').classList.toggle('hidden', !isNew);
      $('resultStops').textContent = String(summary.stopCount);
      $('resultCollisions').textContent = String(summary.collisionCount);
      $('resultMeibutsu').textContent = String(summary.route?.meibutsuCount ?? 0);
      $('resultMissions').textContent = String(summary.missionClearCount ?? 0);
      syncCollectionCounts();
      $('shareXBtn').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(summary.shareText)}`;

      sound.playGameOver();
      clearTimeout(fanfareTimer);
      fanfareTimer = setTimeout(() => {
        if (game.state === 'gameover') {
          sound.playResultFanfare(isNew || summary.goalReached || game.distance >= 80);
        }
      }, 520);
    }
    if (!domCache.gameoverShown) {
      domCache.gameoverShown = true;
      elGameoverBox.classList.remove('hidden');
    }
  } else if (domCache.gameoverShown) {
    domCache.gameoverShown = false;
    elGameoverBox.classList.add('hidden');
  }
  renderPauseButton();
  renderPauseOverlay();
  renderBrakeButton();
}

function syncTitleResumeButton() {
  if (!elResumeSavedBtn || !elStartBtn) return;
  const saved = loadResumeState();
  if (saved) {
    const s = saved.summary || {};
    const lapLabel = `${s.lap || saved.lap || 1}周目`;
    const distLabel = `${Number(s.distance ?? saved.distance ?? 0).toFixed(1)}km`;
    const cityLabel = s.city || '走行中';
    const mbLabel = `名物${s.meibutsuCount ?? (saved.collectedMeibutsu?.length || 0)}/${s.totalMeibutsu || 60}`;
    if (elResumeSavedMeta) {
      elResumeSavedMeta.textContent = `${lapLabel}・${distLabel}・${cityLabel}・${mbLabel}`;
    }
    elResumeSavedBtn.classList.remove('hidden');
    elStartBtn.textContent = '新しく始める';
  } else {
    elResumeSavedBtn.classList.add('hidden');
    elStartBtn.textContent = 'ゲームスタート';
  }
}

function renderPauseButton() {
  if (!elPauseBtn) return;
  // 走行中・ポーズ中は表示せず、施設停車中のみ表示（GS給油中は無効表示で明示）
  const visible = game.state === 'stopped';
  if (domCache.pauseVisible !== visible) {
    domCache.pauseVisible = visible;
    elPauseBtn.classList.toggle('hidden', !visible);
  }
  const allowed = game.canManualPause;
  if (domCache.pauseAllowed !== allowed) {
    domCache.pauseAllowed = allowed;
    elPauseBtn.disabled = !allowed;
    elPauseBtn.classList.toggle('locked', !allowed);
    elPauseBtn.textContent = allowed ? '⏸ ポーズ' : '⏸ GS給油中は不可';
  }
}

function renderPauseOverlay() {
  if (!elPauseOverlay) return;
  const shown = game.state === 'paused';
  if (domCache.pauseShown !== shown) {
    domCache.pauseShown = shown;
    elPauseOverlay.classList.toggle('hidden', !shown);
    if (shown) {
      $('pauseRestartConfirm')?.classList.add('hidden');
    }
  }
  if (!shown) {
    domCache.pauseReason = '';
    return;
  }

  const prog = game.routeProgress;
  const totalMb = game.route?.totalMeibutsuCount || 60;
  $('pauseLap').textContent = `${game.lap}周目`;
  $('pauseDistance').textContent = `${game.distance.toFixed(1)} km`;
  $('pauseLocation').textContent = prog?.currentCheckpoint?.city || '鹿児島';
  $('pauseMeibutsu').textContent = `${game.collectedMeibutsu.length} / ${totalMb}`;

  const saveNote = $('pauseSaveNote');
  if (saveNote) {
    saveNote.textContent = isDebugMode
      ? '🛠 DEV MODE中は中断データを保存しません'
      : '💾 中断データは自動保存済みです';
  }

  const reasonKey = `${game.pauseReason || 'manual'}|${game.pausedFromState || ''}`;
  if (domCache.pauseReason !== reasonKey) {
    domCache.pauseReason = reasonKey;
    const isAuto = game.pauseReason === 'auto';
    $('pauseKicker').textContent = isAuto ? '⏸ AUTO PAUSED' : '⏸ PAUSED';
    $('pauseTitle').textContent = isAuto ? '自動ポーズ中' : '一時停止中';
    $('pauseSub').textContent = isAuto
      ? '画面復帰のため一時停止しました（再開ボタンで徐行スタート）'
      : `${game.stoppedFacility?.short || '施設'} で休憩を一時停止中です`;
  }
}

function setStopButton(disabled, ready, text) {
  if (domCache.stopDisabled !== disabled) {
    domCache.stopDisabled = disabled;
    elStopBtn.disabled = disabled;
  }
  if (domCache.stopReady !== ready) {
    domCache.stopReady = ready;
    elStopBtn.classList.toggle('ready', ready);
  }
  if (domCache.stopText !== text) {
    domCache.stopText = text;
    elStopBtn.textContent = text;
  }
}

function renderBrakeButton() {
  if (!elBrakeBtn) return;
  const visible = game.state === 'driving' || game.state === 'stopped';
  if (domCache.brakeVisible !== visible) {
    domCache.brakeVisible = visible;
    elBrakeBtn.classList.toggle('hidden', !visible);
  }
  const unlocked = game.isBrakeUnlocked;
  const active = game.isBrakeActive;
  if (domCache.brakeUnlocked !== unlocked || domCache.brakeActive !== active) {
    domCache.brakeUnlocked = unlocked;
    domCache.brakeActive = active;
    elBrakeBtn.disabled = !unlocked;
    elBrakeBtn.classList.toggle('locked', !unlocked);
    elBrakeBtn.classList.toggle('active', unlocked && active);
    elBrakeBtn.textContent = !unlocked
      ? '🔒 減速(3周〜)'
      : active
        ? '🛑 減速中'
        : '🛑 減速';
  }
}

function handleStop() {
  sound.ensureRunning();
  if (game.tryStop()) {
    sound.playStopJingle();
    const fac = game.stoppedFacility;
    const rec = fac ? formatRecoverSummary(fac) : '';
    showToast(`🅿 ${fac?.short || '施設'} の建物前へ停車 (${rec})`, 2400);
    processRouteEvents();
  }
}

function processRouteEvents() {
  const events = game.consumeEvents();
  for (const ev of events) {
    if (ev.type === 'prefecture_enter') {
      showRouteNotice(`🚩 ${game.route.formatPrefectureEnter(ev.prefecture)}（${ev.checkpoint.city}）`, 2400);
    } else if (ev.type === 'landmark_approach') {
      showRouteNotice(`🏛 ${game.route.formatLandmarkBoard(ev.checkpoint)}`, 2200);
    } else if (ev.type === 'ferry_enter') {
      showRouteNotice('⛴ 津軽海峡フェリーで北海道へ！', 3200);
      sound.playFacilityApproach();
    } else if (ev.type === 'ferry_exit') {
      showRouteNotice(`🚩 ${ev.checkpoint.prefecture}・${ev.checkpoint.city}へ上陸！`, 2400);
    } else if (ev.type === 'meibutsu_collect') {
      savedMeibutsuKeys.add(ev.checkpoint.id);
      saveMeibutsuKeys(savedMeibutsuKeys);
      syncCollectionCounts();
      sound.playMeibutsuJingle();
      showToast(`🍱 ${ev.checkpoint.lap}周目名物「${ev.checkpoint.meibutsu}」を入手！`, 2600);
    } else if (ev.type === 'mission_clear') {
      sound.playMeibutsuJingle();
      showToast(`🎯 ミッション達成！全ゲージ -${ev.bonusRecover}%`, 2500);
    } else if (ev.type === 'lap_start') {
      const ratePct = Math.round((game.getEffectiveGaugeRateMultiplier() / (CONFIG.gaugeRateMultiplier || 1) - 1) * 100);
      showRouteNotice(
        `🔄 ${ev.lap}周目スタート！${ev.direction === 'reverse' ? '札幌→鹿児島（逆走）' : '鹿児島→札幌'}`,
        3200
      );
      if (!ev.brakeUnlockedNow) {
        showToast(`🔥 難度UP（ゲージ+${ratePct}%・交通量増）＆補給 -${CONFIG.lapStartGaugeRecover}%`, 2700);
      }
    } else if (ev.type === 'lap_complete') {
      const ratePct = Math.round((game.getEffectiveGaugeRateMultiplier() / (CONFIG.gaugeRateMultiplier || 1) - 1) * 100);
      sound.playGoalFanfare();
      showRouteNotice(
        `🏆 ${ev.completedLaps}周完走！${ev.lap}周目（${ev.direction === 'reverse' ? '札幌→鹿児島' : '鹿児島→札幌'}）へ！`,
        3400
      );
      if (!ev.brakeUnlockedNow) {
        showToast(`🔥 難度UP（ゲージ+${ratePct}%・交通量増）＆補給 -${CONFIG.lapStartGaugeRecover}%`, 2700);
      }
    } else if (ev.type === 'brake_unlock') {
      showToast('🛑 3周目解放！ブレーキ（減速）が使えるようになった！', 3400);
    } else if (ev.type === 'goal_reach') {
      sound.playGoalFanfare();
      showRouteNotice(`🎉 ${ev.checkpoint.city}ゴール！日本縦断制覇！`, 4200);
    }
  }
}

let hintTimer = null;

/**
 * 初回スタート・再プレイ（もう一度走る）共通の開始処理
 */
function startRun() {
  sound.prepareForRun();
  sound.playClick();
  clearTimeout(fanfareTimer);
  resultRenderedThisRun = false;
  endingRenderedThisRun = false;
  lastChimedFacilityId = null;
  $('collectionModal')?.classList.add('hidden');
  $('routeNotice')?.classList.add('hidden');
  $('pauseRestartConfirm')?.classList.add('hidden');
  clearResumeState();
  syncTitleResumeButton();
  game.start();
  game.setBraking(false);
  scene.reset();
  const hint = $('tapHint');
  if (hint) {
    hint.classList.remove('hidden', 'fade');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(hideHint, 4200);
  }
  renderHUD();
}

function handleManualPause() {
  if (game.pause('manual')) {
    sound.playClick();
    sound.updateEngine(0, CONFIG.scrollSpeed, 'idle');
    saveResumeState();
    renderHUD();
  }
}

function handleAutoPause() {
  if (game.state !== 'driving' && game.state !== 'stopped') return;
  scene.setHoldSteer(0, game.state);
  game.setBraking(false);
  if (game.pause('auto')) {
    sound.updateEngine(0, CONFIG.scrollSpeed, 'idle');
    saveResumeState();
    renderHUD();
  }
}

function handleResumeFromPause() {
  sound.prepareForRun();
  sound.playClick();
  if (game.resume()) {
    scene.prepareResume(game);
    lastTime = performance.now();
    renderHUD();
    if (game.state === 'driving') {
      showToast('▶ 徐行で走行を再開しました', 1600);
    }
  }
}

function handlePauseToTitle() {
  sound.playClick();
  sound.updateEngine(0, CONFIG.scrollSpeed, 'idle');
  saveResumeState();
  game.reset('title');
  scene.reset();
  syncTitleResumeButton();
  renderHUD();
}

function handleResumeFromSaved() {
  const saved = loadResumeState();
  if (!saved) {
    syncTitleResumeButton();
    return;
  }
  if (!game.restoreState(saved)) {
    clearResumeState();
    syncTitleResumeButton();
    showToast('中断データの復元に失敗しました', 2200);
    return;
  }
  for (const item of game.collectedMeibutsu) {
    if (item?.id) savedMeibutsuKeys.add(item.id);
  }
  syncCollectionCounts();
  sound.prepareForRun();
  sound.playClick();
  scene.syncToGameState(game);
  resultRenderedThisRun = false;
  endingRenderedThisRun = false;
  lastChimedFacilityId = game.stoppedFacility?.id || null;
  $('collectionModal')?.classList.add('hidden');
  $('routeNotice')?.classList.add('hidden');
  lastTime = performance.now();
  renderHUD();
  showToast('💾 中断データから再開しました', 2200);
}

function handleContinueEndless() {
  sound.prepareForRun();
  sound.playClick();
  endingRenderedThisRun = false;
  lastChimedFacilityId = null;
  $('collectionModal')?.classList.add('hidden');
  if (game.continueNextLap()) {
    game.setBraking(false);
    scene.prepareNextLap();
    processRouteEvents();
    renderHUD();
  }
}

function handleStart() {
  startRun();
}

function handleRestart() {
  startRun();
}

function hideHint() {
  $('tapHint')?.classList.add('fade');
}

function steerWithSound(dir) {
  sound.ensureRunning();
  if (scene.steerBy(dir, game.state)) {
    sound.playLaneChange();
  }
  game.setPlayerLane(scene.playerLane);
}

function bindHoldSteer(el, dir) {
  const down = (e) => {
    e.preventDefault();
    sound.ensureRunning();
    hideHint();
    const prevLane = scene.playerLane;
    scene.setHoldSteer(dir, game.state);
    if (scene.playerLane !== prevLane) sound.playLaneChange();
    game.setPlayerLane(scene.playerLane);
  };
  const up = () => {
    if (scene.steerDir === dir) scene.setHoldSteer(0, game.state);
  };
  el.addEventListener('pointerdown', down);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
    el.addEventListener(ev, up);
  }
}

bindHoldSteer($('leftBtn'), -1);
bindHoldSteer($('rightBtn'), 1);

if (elBrakeBtn) {
  const startBrake = (e) => {
    e.preventDefault();
    e.stopPropagation();
    hideHint();
    if (game.setBraking(true)) {
      sound.playBrakeStart();
    }
    renderBrakeButton();
  };
  const stopBrake = () => {
    game.setBraking(false);
    renderBrakeButton();
  };
  elBrakeBtn.addEventListener('pointerdown', startBrake);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
    elBrakeBtn.addEventListener(ev, stopBrake);
  }
}

window.addEventListener('blur', () => {
  game.setBraking(false);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    game.setBraking(false);
    handleAutoPause();
  }
});
window.addEventListener('pagehide', () => {
  if (game.canSaveState()) {
    saveResumeState();
  }
});

$('muteBtn').addEventListener('click', () => {
  sound.toggleMute();
  syncMuteButton();
  if (!sound.isMuted) sound.playClick();
});

$('startBtn').addEventListener('click', handleStart);
elResumeSavedBtn?.addEventListener('click', handleResumeFromSaved);
elStopBtn.addEventListener('click', handleStop);
elPauseBtn?.addEventListener('click', handleManualPause);
$('resumeFromPauseBtn')?.addEventListener('click', handleResumeFromPause);
$('pauseToTitleBtn')?.addEventListener('click', handlePauseToTitle);
$('pauseRestartBtn')?.addEventListener('click', () => {
  sound.playClick();
  $('pauseRestartConfirm')?.classList.remove('hidden');
});
$('confirmRestartNoBtn')?.addEventListener('click', () => {
  sound.playClick();
  $('pauseRestartConfirm')?.classList.add('hidden');
});
$('confirmRestartYesBtn')?.addEventListener('click', () => {
  clearResumeState();
  startRun();
});
$('restartBtn').addEventListener('click', handleRestart);
$('shareXBtn').addEventListener('click', () => sound.playClick());
$('continueEndlessBtn')?.addEventListener('click', handleContinueEndless);
$('endingShareXBtn')?.addEventListener('click', () => sound.playClick());
$('openCollectionEndingBtn')?.addEventListener('click', openCollectionModal);
$('endingRestartBtn')?.addEventListener('click', handleRestart);
$('openCollectionTitleBtn')?.addEventListener('click', openCollectionModal);
$('openCollectionResultBtn')?.addEventListener('click', openCollectionModal);
$('closeCollectionBtn')?.addEventListener('click', closeCollectionModal);

try {
  const route = new JapanRoute(ROUTE_JAPAN_DATA);
  game.setRouteData(route);
  scene.setRoute(route);
  syncCollectionCounts();
  const statusEl = $('routeLoadStatus');
  if (statusEl) {
    statusEl.textContent = `🗺 鹿児島 → 札幌（全${route.totalCheckpoints}地点・${route.goalDisplayKm}km・名物${route.totalMeibutsuCount}種）`;
  }
  syncTitleResumeButton();
  renderHUD();
} catch (err) {
  console.error('Failed to initialize JapanRoute:', err);
  const statusEl = $('routeLoadStatus');
  if (statusEl) {
    statusEl.textContent = `⚠ ルート読込エラー: ${err?.message || err}`;
    statusEl.classList.add('error');
  }
}

container.addEventListener('pointerdown', (e) => {
  if (game.state !== 'driving') return;
  hideHint();
  const rect = e.currentTarget.getBoundingClientRect();
  steerWithSound(e.clientX - rect.left < rect.width / 2 ? -1 : 1);
});

// スマホのピンチズーム・連打によるダブルタップズームを防止する
let lastTouchEndAt = 0;
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches && e.touches.length > 1) {
      e.preventDefault();
    }
  },
  { passive: false }
);
document.addEventListener(
  'touchend',
  (e) => {
    const now = performance.now();
    const target = e.target;
    const keepDefaultClick =
      target instanceof Element &&
      Boolean(
        target.closest(
          'a, .collection-list, .gameover-card, .title-card-gate, #muteBtn, #stopBtn, #pauseBtn, #pauseOverlay, #devPanel, #devToggleBtn, #devPinModal'
        )
      );
    if (!keepDefaultClick && now - lastTouchEndAt < 350) {
      e.preventDefault();
    }
    lastTouchEndAt = now;
  },
  { passive: false }
);
for (const evName of ['gesturestart', 'gesturechange']) {
  document.addEventListener(evName, (e) => e.preventDefault(), {
    passive: false,
  });
}

window.addEventListener('keydown', (e) => {
  if (elDevPinModal && !elDevPinModal.classList.contains('hidden')) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (game.state === 'paused') return;
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
    hideHint();
    if (!e.repeat) {
      const prev = scene.playerLane;
      scene.setHoldSteer(-1, game.state);
      if (scene.playerLane !== prev) sound.playLaneChange();
      game.setPlayerLane(scene.playerLane);
    }
  } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
    hideHint();
    if (!e.repeat) {
      const prev = scene.playerLane;
      scene.setHoldSteer(1, game.state);
      if (scene.playerLane !== prev) sound.playLaneChange();
      game.setPlayerLane(scene.playerLane);
    }
  } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
    if (game.isBrakeUnlocked && game.state === 'driving') {
      e.preventDefault();
      hideHint();
      if (!e.repeat && game.setBraking(true)) {
        sound.playBrakeStart();
      }
      renderBrakeButton();
    }
  } else if (e.key === ' ' || e.key === 'Enter') {
    if (game.state === 'title') {
      e.preventDefault();
      handleStart();
    } else if (game.state === 'driving' && game.canStop) {
      e.preventDefault();
      handleStop();
    }
  } else if ((e.key === 'r' || e.key === 'R') && game.state === 'gameover') {
    handleRestart();
  }
});

window.addEventListener('keyup', (e) => {
  if (
    (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') &&
    scene.steerDir === -1
  ) {
    scene.setHoldSteer(0, game.state);
  }
  if (
    (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') &&
    scene.steerDir === 1
  ) {
    scene.setHoldSteer(0, game.state);
  }
  if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
    game.setBraking(false);
    renderBrakeButton();
  }
});

const ro = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { width, height } = entry.contentRect;
    scene.resize(width, height);
  }
});
ro.observe(container);

const perfBadge = $('perfBadge');
if (showPerf && perfBadge) perfBadge.classList.remove('hidden');

const elDevToggle = $('devToggleBtn');
const elDevPanel = $('devPanel');
const elDevStatusText = $('devStatusText');
const elDevPinModal = $('devPinModal');
const elDevPinForm = $('devPinForm');
const elDevPinInput = $('devPinInput');
const elDevPinCancelBtn = $('devPinCancelBtn');
let currentFps = 0;
let debugInitialized = false;

function enableDebugMode() {
  isDebugMode = true;
  syncTitleResumeButton();
  if (!elDevToggle || !elDevPanel) return;
  elDevToggle.classList.remove('hidden');
  elDevPanel.classList.remove('hidden');
  if (debugInitialized) return;
  debugInitialized = true;

  const afterDebugAction = (resetSceneTraffic = false) => {
    sound.prepareForRun();
    endingRenderedThisRun = false;
    resultRenderedThisRun = false;
    if (resetSceneTraffic) scene.prepareNextLap();
    processRouteEvents();
    renderHUD();
  };

  const syncDevToggles = () => {
    const fBtn = $('devFreezeBtn');
    const nBtn = $('devNoDeadBtn');
    if (fBtn) {
      fBtn.textContent = `⏸ ゲージ固定: ${game.debugFreezeGauges ? 'ON' : 'OFF'}`;
      fBtn.classList.toggle('active', game.debugFreezeGauges);
    }
    if (nBtn) {
      nBtn.textContent = `🛡 死亡無効: ${game.debugNoGameOver ? 'ON' : 'OFF'}`;
      nBtn.classList.toggle('active', game.debugNoGameOver);
    }
  };

  elDevToggle.addEventListener('click', () => {
    elDevPanel.classList.toggle('hidden');
  });
  $('devCloseBtn')?.addEventListener('click', () => {
    elDevPanel.classList.add('hidden');
  });

  $('devNextCpBtn')?.addEventListener('click', () => {
    game.debugJumpToNextCheckpoint();
    afterDebugAction(false);
  });
  $('devFerryBtn')?.addEventListener('click', () => {
    game.debugJumpBeforeFerry();
    afterDebugAction(false);
  });
  $('devGoalBtn')?.addEventListener('click', () => {
    game.debugJumpBeforeGoal(1.5);
    afterDebugAction(false);
  });
  $('devLap1Btn')?.addEventListener('click', () => {
    game.debugStartAtLap(1);
    scene.reset();
    afterDebugAction(true);
  });
  $('devLap2Btn')?.addEventListener('click', () => {
    game.debugStartAtLap(2);
    afterDebugAction(true);
  });
  $('devLap3Btn')?.addEventListener('click', () => {
    game.debugStartAtLap(3);
    afterDebugAction(true);
  });

  $('devGauge0Btn')?.addEventListener('click', () => {
    game.debugSetGauges(0);
    renderHUD();
  });
  $('devGauge50Btn')?.addEventListener('click', () => {
    game.debugSetGauges(50);
    renderHUD();
  });
  $('devGauge85Btn')?.addEventListener('click', () => {
    game.debugSetGauges(85);
    renderHUD();
  });

  $('devFreezeBtn')?.addEventListener('click', () => {
    game.debugFreezeGauges = !game.debugFreezeGauges;
    syncDevToggles();
  });
  $('devNoDeadBtn')?.addEventListener('click', () => {
    game.debugNoGameOver = !game.debugNoGameOver;
    syncDevToggles();
  });

  $('devUnlockAllMbBtn')?.addEventListener('click', () => {
    const entries = game.route?.getAllMeibutsuEntries() || [];
    for (const entry of entries) savedMeibutsuKeys.add(entry.id);
    syncCollectionCounts();
    if (!$('collectionModal')?.classList.contains('hidden')) renderCollectionModal();
    showToast(`🛠 [DEV] 名物${entries.length}種を解放（未保存）`, 1800);
  });
  $('devResetMbBtn')?.addEventListener('click', () => {
    savedMeibutsuKeys.clear();
    game.collectedMeibutsu.length = 0;
    syncCollectionCounts();
    if (!$('collectionModal')?.classList.contains('hidden')) renderCollectionModal();
    renderHUD();
    showToast('🛠 [DEV] 名物収集をリセット（未保存）', 1800);
  });

  syncDevToggles();
}

if (hasDebugQuery && elDevPinModal) {
  elDevPinModal.classList.remove('hidden');
  setTimeout(() => elDevPinInput?.focus(), 30);

  elDevPinForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const entered = elDevPinInput ? elDevPinInput.value : '';
    if (elDevPinInput) elDevPinInput.value = '';
    elDevPinModal.classList.add('hidden');
    if (verifyDebugPin(entered, CONFIG)) {
      enableDebugMode();
      showToast('🛠 開発者モードを有効化しました（記録は保存されません）', 2200);
    } else {
      isDebugMode = false;
      showToast('PINが違います（通常モードで起動します）', 2400);
    }
  });

  elDevPinCancelBtn?.addEventListener('click', () => {
    if (elDevPinInput) elDevPinInput.value = '';
    elDevPinModal.classList.add('hidden');
    isDebugMode = false;
  });
}

let perfFrames = 0;
let perfAccumMs = 0;
let perfLastUpdate = performance.now();

let autoSaveAccumSec = 0;
let lastTime = performance.now();
function loop(now) {
  const rawMs = Math.max(0, now - lastTime);
  const dt = Math.min(0.05, rawMs / 1000);
  lastTime = now;

  const prevLane = scene.playerLane;
  const motion = scene.stepMotion(dt, game);
  if (scene.playerLane !== prevLane && game.state === 'driving') {
    sound.playLaneChange();
  }
  game.setPlayerLane(scene.playerLane);
  game.update(dt, motion.deltaWorldZ);
  processRouteEvents();

  if (game.state === 'driving' || game.state === 'stopped') {
    autoSaveAccumSec += dt;
    if (autoSaveAccumSec >= (CONFIG.autoSaveIntervalSec || 5)) {
      autoSaveAccumSec = 0;
      saveResumeState();
    }
  } else {
    autoSaveAccumSec = 0;
  }

  if (motion.collided) {
    game.applyCollision();
    sound.playCollision(motion.impactKind);
    triggerCollisionFeedback(motion.impactKind);
  }

  const engineMode =
    game.state === 'driving'
      ? 'driving'
      : game.state === 'stopped'
        ? game.stopPhase === 'parked'
          ? 'parked'
          : 'driving'
        : 'idle';
  sound.updateEngine(scene.speed, CONFIG.scrollSpeed, engineMode);

  scene.renderFrame(dt, game, rawMs);
  renderHUD();

  if (showPerf || isDebugMode) {
    perfFrames += 1;
    perfAccumMs += rawMs;
    if (now - perfLastUpdate >= 250) {
      const avgMs = perfAccumMs / Math.max(1, perfFrames);
      currentFps = 1000 / Math.max(0.001, avgMs);
      const info = scene.renderer.info;
      const dpr = scene.renderer.getPixelRatio();
      if (showPerf && perfBadge) {
        perfBadge.textContent = `${currentFps.toFixed(0)}fps | ${avgMs.toFixed(1)}ms | calls:${info.render.calls} | tris:${info.render.triangles} | geos:${info.memory.geometries} | dpr:${dpr.toFixed(2)}`;
      }
      if (isDebugMode && elDevStatusText) {
        const rp = game.routeProgress;
        const cpLabel = rp
          ? `${rp.currentCheckpoint.city}→${rp.nextCheckpoint?.city || 'ゴール'}`
          : '-';
        elDevStatusText.textContent = `${currentFps.toFixed(0)}fps | calls:${info.render.calls} | ${game.distance.toFixed(1)}km | ${game.lap}周(${rp?.direction || '-'}) | ${cpLabel} | ${game.state}`;
      }
      perfFrames = 0;
      perfAccumMs = 0;
      perfLastUpdate = now;
    }
  }

  requestAnimationFrame(loop);
}

renderHUD();
requestAnimationFrame(loop);
