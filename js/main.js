import { CONFIG } from './config.js';
import { DriveSurvivalGame } from './game.js';
import { ThreeDriveScene } from './scene.js';

const $ = (id) => document.getElementById(id);

const container = $('threeContainer');
const game = new DriveSurvivalGame(CONFIG);
const scene = new ThreeDriveScene(container, CONFIG);

window.__driveSurvivalReady = true;
window.__gameDebug = { game, scene, CONFIG };

// エラー表示が万一出ていたら隠す
$('loadError').classList.add('hidden');

// ベストスコア管理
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
let recordCheckedThisRun = false;
let toastTimer = null;
let flashTimer = null;

function showToast(text, durationMs = 1600) {
  const el = $('feedbackToast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

function triggerCollisionFeedback() {
  const flash = $('collisionFlash');
  flash.classList.add('active');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => flash.classList.remove('active'), 240);
  showToast(`💥 接触！全ゲージ +${CONFIG.collisionGaugePenalty}`, 1300);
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
  };
}

function renderHUD() {
  $('distance').textContent = game.distance.toFixed(1);
  $('bestDistance').textContent = bestDistance.toFixed(1);

  for (const key of Object.keys(gaugeEls)) {
    const v = Math.min(100, Math.floor(game.gauges[key]));
    const { bar, val } = gaugeEls[key];
    bar.style.width = `${v}%`;
    val.textContent = `${v}%`;
    bar.className =
      v >= CONFIG.warnThreshold
        ? 'danger'
        : v >= CONFIG.cautionThreshold
          ? 'warn'
          : '';
  }

  const statusEl = $('statusLine');
  if (game.state === 'stopped') {
    statusEl.textContent = `休憩中 ${Math.max(0, game.stopTimer).toFixed(1)}s`;
    statusEl.className = 'status-pill stopped';
  } else if (game.state === 'gameover') {
    statusEl.textContent = 'GAME OVER';
    statusEl.className = 'status-pill gameover';
  } else {
    statusEl.textContent = '走行中';
    statusEl.className = 'status-pill';
  }

  // 施設バナー（停車可能時 / 接近予告時）
  const activeFac = game.facility;
  const approachingFac = game.approachingFacility;
  const banner = $('facilityBanner');
  const stopBtn = $('stopBtn');

  if (activeFac) {
    banner.classList.remove('hidden');
    banner.classList.add('stoppable');
    $('facilityTag').textContent = activeFac.short;
    $('facilityTag').style.background = activeFac.color;
    $('facilityTitle').textContent = `${activeFac.name} に停車できます！`;
    $('facilityRecover').textContent = `回復: ${formatRecoverSummary(activeFac)}`;
    $('facilityCountdown').textContent = `${game.facilityTimer.toFixed(1)}s`;
    const pct = Math.max(
      0,
      Math.min(100, (game.facilityTimer / CONFIG.facilityWindowSec) * 100)
    );
    $('facilityProgressBar').style.width = `${pct}%`;

    stopBtn.disabled = false;
    stopBtn.classList.add('ready');
    stopBtn.textContent = `🛑 ${activeFac.short}に止まる`;
  } else if (approachingFac) {
    const distToStop = Math.max(
      1,
      Math.round(game.facilityDistance - CONFIG.facilityStopStartDist)
    );
    banner.classList.remove('hidden', 'stoppable');
    $('facilityTag').textContent = approachingFac.short;
    $('facilityTag').style.background = approachingFac.color;
    $('facilityTitle').textContent = `${approachingFac.name} が前方に出現`;
    $('facilityRecover').textContent = `回復: ${formatRecoverSummary(approachingFac)}`;
    $('facilityCountdown').textContent = `あと${distToStop}m`;
    $('facilityProgressBar').style.width = '100%';

    stopBtn.disabled = true;
    stopBtn.classList.remove('ready');
    stopBtn.textContent = '接近中…';
  } else {
    banner.classList.add('hidden');
    banner.classList.remove('stoppable');
    stopBtn.disabled = true;
    stopBtn.classList.remove('ready');
    stopBtn.textContent =
      game.state === 'stopped'
        ? `休憩中 (${Math.max(0, game.stopTimer).toFixed(1)}s)`
        : '止まる';
  }

  // ゲームオーバー表示
  if (game.state === 'gameover') {
    if (!recordCheckedThisRun) {
      recordCheckedThisRun = true;
      const isNew = game.distance > bestDistance && game.distance > 0;
      if (isNew) {
        bestDistance = game.distance;
        saveBest(bestDistance);
      }
      $('newRecordBadge').classList.toggle('hidden', !isNew);
    }
    $('gameoverBox').classList.remove('hidden');
    $('gameoverReason').textContent = CONFIG.gameOverReasons[game.gameOverKey];
    $('gameoverScore').textContent = game.distance.toFixed(1);
    $('gameoverMeta').textContent = `休憩 ${game.stopsCount}回 ／ 接触 ${game.collisionCount}回`;
  } else {
    $('gameoverBox').classList.add('hidden');
  }
}

function handleStop() {
  if (game.tryStop()) {
    const fac = game.stoppedFacility;
    const rec = fac ? formatRecoverSummary(fac) : '';
    showToast(`🅿 ${fac?.short || '施設'} で休憩中 (${rec})`, 2200);
  }
}

function handleRestart() {
  recordCheckedThisRun = false;
  game.reset();
  scene.reset();
  renderHUD();
}

// --- 操作系（スマホタップ / 長押し / キーボード） ---
function hideHint() {
  $('tapHint')?.classList.add('fade');
}

function bindHoldSteer(el, dir) {
  const down = (e) => {
    e.preventDefault();
    hideHint();
    scene.steerBy(dir);
    scene.steerDir = dir;
  };
  const up = () => {
    if (scene.steerDir === dir) scene.steerDir = 0;
  };
  el.addEventListener('pointerdown', down);
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
    el.addEventListener(ev, up);
  }
}

bindHoldSteer($('leftBtn'), -1);
bindHoldSteer($('rightBtn'), 1);

$('stopBtn').addEventListener('click', handleStop);
$('restartBtn').addEventListener('click', handleRestart);

container.addEventListener('pointerdown', (e) => {
  if (game.state !== 'driving') return;
  hideHint();
  const rect = e.currentTarget.getBoundingClientRect();
  scene.steerBy(e.clientX - rect.left < rect.width / 2 ? -1 : 1);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
    hideHint();
    if (!e.repeat) scene.steerBy(-1);
    scene.steerDir = -1;
  } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
    hideHint();
    if (!e.repeat) scene.steerBy(1);
    scene.steerDir = 1;
  } else if (e.key === ' ' || e.key === 'Enter') {
    if (game.state === 'driving' && game.facility) {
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
    scene.steerDir = 0;
  }
  if (
    (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') &&
    scene.steerDir === 1
  ) {
    scene.steerDir = 0;
  }
});

// レスポンシブ リサイズ監視
const ro = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { width, height } = entry.contentRect;
    scene.resize(width, height);
  }
});
ro.observe(container);

// 4秒後に操作ヒントを自動フェード
setTimeout(hideHint, 4200);

// メインループ
let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  const deltaWorldZ = scene.stepMotion(dt, game.state === 'driving');
  game.update(dt, deltaWorldZ);
  const collided = scene.renderFrame(dt, game);
  if (collided) {
    game.applyCollision();
    triggerCollisionFeedback();
  }

  renderHUD();
  requestAnimationFrame(loop);
}

renderHUD();
requestAnimationFrame(loop);
