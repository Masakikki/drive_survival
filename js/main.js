import { CONFIG } from './config.js';
import { DriveSurvivalGame } from './game.js';
import { ThreeDriveScene } from './scene.js';

const $ = (id) => document.getElementById(id);

const container = $('threeContainer');
const game = new DriveSurvivalGame(CONFIG);
const scene = new ThreeDriveScene(container, CONFIG);

window.__driveSurvivalReady = true;
window.__gameDebug = { game, scene, CONFIG };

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

function saveBest(km) {
  try {
    localStorage.setItem(CONFIG.storageBestKey, km.toFixed(1));
  } catch {
    // プライベートモード等では無視
  }
}

let bestDistance = loadBest();
let resultRenderedThisRun = false;
let toastTimer = null;
let flashTimer = null;

function showToast(text, durationMs = 1700) {
  const el = $('feedbackToast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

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

// DOM差分キャッシュ（毎フレームの無駄な再レイアウトを防止）
const domCache = {
  distanceText: '',
  bestText: '',
  statusText: '',
  statusClass: '',
  bannerMode: '',
  facilityTag: '',
  facilityTitle: '',
  facilityRecover: '',
  facilityCountdown: '',
  facilityPct: '',
  stopDisabled: null,
  stopReady: null,
  stopText: '',
  titleShown: null,
  gameoverShown: false,
};

const elDistance = $('distance');
const elBestDistance = $('bestDistance');
const elStatus = $('statusLine');
const elBanner = $('facilityBanner');
const elFacilityTag = $('facilityTag');
const elFacilityTitle = $('facilityTitle');
const elFacilityRecover = $('facilityRecover');
const elFacilityCountdown = $('facilityCountdown');
const elFacilityBar = $('facilityProgressBar');
const elStopBtn = $('stopBtn');
const elTitleOverlay = $('titleOverlay');
const elTitleBestBox = $('titleBestBox');
const elTitleBestDistance = $('titleBestDistance');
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

  for (const key of Object.keys(gaugeEls)) {
    const g = gaugeEls[key];
    const v = Math.min(100, Math.floor(game.gauges[key]));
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

  let statusText = '走行中';
  let statusClass = 'status-pill';
  if (game.state === 'title') {
    statusText = '待機中';
  } else if (game.state === 'stopped') {
    statusClass = 'status-pill stopped';
    statusText =
      game.stopPhase === 'entering'
        ? '施設へ進入中'
        : game.stopPhase === 'exiting'
          ? '本線へ合流中'
          : `建物前で休憩中 ${Math.max(0, game.stopTimer).toFixed(1)}s`;
  } else if (game.state === 'gameover') {
    statusClass = 'status-pill gameover';
    statusText = 'GAME OVER';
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

  const activeFac = game.facility;
  const approachingFac = game.approachingFacility;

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
    const rec = `回復: ${formatRecoverSummary(activeFac)}`;
    if (domCache.facilityRecover !== rec) {
      domCache.facilityRecover = rec;
      elFacilityRecover.textContent = rec;
    }
    const cd = `${game.facilityTimer.toFixed(1)}s`;
    if (domCache.facilityCountdown !== cd) {
      domCache.facilityCountdown = cd;
      elFacilityCountdown.textContent = cd;
    }
    const windowSec = game.getFacilityStopWindowSec(activeFac) || FACILITY_WINDOW_SEC;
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
    const title = `${activeFac.name} — 右車線から入れます`;
    if (domCache.facilityTitle !== title) {
      domCache.facilityTitle = title;
      elFacilityTitle.textContent = title;
    }
    const rec = `▶ 右車線へ移動で停車OK（${formatRecoverSummary(activeFac)}）`;
    if (domCache.facilityRecover !== rec) {
      domCache.facilityRecover = rec;
      elFacilityRecover.textContent = rec;
    }
    const cd = `${game.facilityTimer.toFixed(1)}s`;
    if (domCache.facilityCountdown !== cd) {
      domCache.facilityCountdown = cd;
      elFacilityCountdown.textContent = cd;
    }
    const windowSec = game.getFacilityStopWindowSec(activeFac) || FACILITY_WINDOW_SEC;
    const pct = `${Math.max(0, Math.min(100, (game.facilityTimer / windowSec) * 100)).toFixed(1)}%`;
    if (domCache.facilityPct !== pct) {
      domCache.facilityPct = pct;
      elFacilityBar.style.width = pct;
    }

    setStopButton(true, false, '右車線から入れます');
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
    const rec = `右車線で入店可（${formatRecoverSummary(approachingFac)}）`;
    if (domCache.facilityRecover !== rec) {
      domCache.facilityRecover = rec;
      elFacilityRecover.textContent = rec;
    }
    const distToStop = Math.max(
      1,
      Math.round(game.facilityDistance - CONFIG.facilityStopStartDist)
    );
    const cd = `あと${distToStop}m`;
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
      elTitleBestBox.classList.toggle('hidden', bestDistance <= 0);
    }
  }

  // ゲームオーバー結果画面（突入時に1回だけ描画）
  if (game.state === 'gameover') {
    if (!resultRenderedThisRun) {
      resultRenderedThisRun = true;
      const isNew = game.distance > bestDistance && game.distance > 0;
      if (isNew) {
        bestDistance = game.distance;
        saveBest(bestDistance);
        elBestDistance.textContent = bestDistance.toFixed(1);
        domCache.bestText = elBestDistance.textContent;
      }

      const summary = game.getResultSummary();
      $('gameoverReason').textContent = CONFIG.gameOverReasons[game.gameOverKey];
      $('resultTitle').textContent = summary.title;
      $('resultMessage').textContent = summary.message;
      $('gameoverScore').textContent = summary.distance.toFixed(1);
      $('resultBest').textContent = bestDistance.toFixed(1);
      $('newRecordBadge').classList.toggle('hidden', !isNew);
      $('resultStops').textContent = String(summary.stopCount);
      $('resultCollisions').textContent = String(summary.collisionCount);
      $('shareXBtn').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(summary.shareText)}`;
    }
    if (!domCache.gameoverShown) {
      domCache.gameoverShown = true;
      elGameoverBox.classList.remove('hidden');
    }
  } else if (domCache.gameoverShown) {
    domCache.gameoverShown = false;
    elGameoverBox.classList.add('hidden');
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

function handleStop() {
  if (game.tryStop()) {
    const fac = game.stoppedFacility;
    const rec = fac ? formatRecoverSummary(fac) : '';
    showToast(`🅿 ${fac?.short || '施設'} の建物前へ停車 (${rec})`, 2400);
  }
}

let hintTimer = null;

function handleStart() {
  resultRenderedThisRun = false;
  game.start();
  scene.reset();
  const hint = $('tapHint');
  if (hint) {
    hint.classList.remove('hidden', 'fade');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(hideHint, 4200);
  }
  renderHUD();
}

function handleRestart() {
  handleStart();
}

function hideHint() {
  $('tapHint')?.classList.add('fade');
}

function bindHoldSteer(el, dir) {
  const down = (e) => {
    e.preventDefault();
    hideHint();
    scene.setHoldSteer(dir, game.state);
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

$('startBtn').addEventListener('click', handleStart);
elStopBtn.addEventListener('click', handleStop);
$('restartBtn').addEventListener('click', handleRestart);

container.addEventListener('pointerdown', (e) => {
  if (game.state !== 'driving') return;
  hideHint();
  const rect = e.currentTarget.getBoundingClientRect();
  scene.steerBy(e.clientX - rect.left < rect.width / 2 ? -1 : 1, game.state);
  game.setPlayerLane(scene.playerLane);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
    hideHint();
    if (!e.repeat) {
      scene.setHoldSteer(-1, game.state);
      game.setPlayerLane(scene.playerLane);
    }
  } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
    hideHint();
    if (!e.repeat) {
      scene.setHoldSteer(1, game.state);
      game.setPlayerLane(scene.playerLane);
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
});

const ro = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { width, height } = entry.contentRect;
    scene.resize(width, height);
  }
});
ro.observe(container);

const showPerf = new URLSearchParams(location.search).get('perf') === '1';
const perfBadge = $('perfBadge');
if (showPerf && perfBadge) perfBadge.classList.remove('hidden');

let perfFrames = 0;
let perfAccumMs = 0;
let perfLastUpdate = performance.now();

let lastTime = performance.now();
function loop(now) {
  const rawMs = Math.max(0, now - lastTime);
  const dt = Math.min(0.05, rawMs / 1000);
  lastTime = now;

  const motion = scene.stepMotion(dt, game);
  game.setPlayerLane(scene.playerLane);
  game.update(dt, motion.deltaWorldZ);

  if (motion.collided) {
    game.applyCollision();
    triggerCollisionFeedback(motion.impactKind);
  }

  scene.renderFrame(dt, game, rawMs);
  renderHUD();

  if (showPerf && perfBadge) {
    perfFrames += 1;
    perfAccumMs += rawMs;
    if (now - perfLastUpdate >= 250) {
      const avgMs = perfAccumMs / Math.max(1, perfFrames);
      const fps = 1000 / Math.max(0.001, avgMs);
      const info = scene.renderer.info;
      const dpr = scene.renderer.getPixelRatio();
      perfBadge.textContent = `${fps.toFixed(0)}fps | ${avgMs.toFixed(1)}ms | calls:${info.render.calls} | tris:${info.render.triangles} | geos:${info.memory.geometries} | dpr:${dpr.toFixed(2)}`;
      perfFrames = 0;
      perfAccumMs = 0;
      perfLastUpdate = now;
    }
  }

  requestAnimationFrame(loop);
}

renderHUD();
requestAnimationFrame(loop);
