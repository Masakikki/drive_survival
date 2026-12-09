import { CONFIG, curveOffsetAt, curveHeadingAt } from '../js/config.js';
import { DriveSurvivalGame } from '../js/game.js';

let passed = 0;

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Assertion failed: ${msg}`);
  }
}

function assertClose(actual, expected, eps, msg) {
  if (Math.abs(actual - expected) > eps) {
    throw new Error(
      `Assertion failed (${msg}): expected ${expected} ± ${eps}, got ${actual}`
    );
  }
}

function test(name, fn) {
  fn();
  passed += 1;
  print(`PASS: ${name}`);
}

test('initial state, gauge progression, and speed-proportional distance', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  assert(game.state === 'driving', 'starts in driving state');
  assert(game.playerLane === 0, 'starts in center lane');
  assert(game.distance === 0, 'starts at 0 distance');
  assert(game.facility === null, 'no stoppable facility at t=0');
  assert(game.approachingFacility !== null, 'first facility scheduled ahead');

  game.update(1.0);
  assertClose(game.distance, CONFIG.speedKmPerSec, 1e-6, 'full cruise distance advances');
  assert(game.gauges.toilet > 0, 'toilet gauge rises');
  assert(game.gauges.fuel > 0, 'fuel gauge rises');

  // 追突などで他車速度 (trafficSpeed) に減速した場合、距離増加も比例して減る
  const prevDist = game.distance;
  game.update(1.0, CONFIG.trafficSpeed * 1.0);
  const expectedSlowGain =
    CONFIG.speedKmPerSec * (CONFIG.trafficSpeed / CONFIG.scrollSpeed);
  assertClose(game.distance - prevDist, expectedSlowGain, 1e-6, 'slowed distance proportional');
});

test('gameover triggers when any gauge reaches 100', () => {
  for (const key of Object.keys(CONFIG.gaugeRates)) {
    const game = new DriveSurvivalGame(CONFIG, () => 0.25);
    game.gauges[key] = 99.5;
    game.update(2.0);
    assert(game.state === 'gameover', `gameover triggers for ${key}`);
    assert(game.gameOverKey === key, `gameOverKey matches ${key}`);
    assert(game.gauges[key] === 100, `${key} clamped at 100`);
  }
});

test('real-distance facility lifecycle: approach -> stoppable -> passed', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  const first = game.scheduledFacilities[0];
  assert(first, 'first facility exists');

  const distBeforeWindow = first.worldZ - (CONFIG.facilityStopStartDist + 5);
  game.update(0.1, distBeforeWindow);
  assert(game.approachingFacility?.id === first.id, 'facility is approaching');
  assert(game.facility === null, 'not yet stoppable');
  assert(game.tryStop() === false, 'cannot stop before stoppable range');

  game.update(0.1, 10);
  assert(game.facility?.id === first.id, 'facility enters range');
  assert(game.facilityTimer > 0, 'facilityTimer positive while in range');

  const spanRemaining =
    first.worldZ - game.worldZ - CONFIG.facilityStopEndDist + 5;
  game.update(0.1, spanRemaining);
  assert(game.facility === null, 'facility no longer stoppable after passing');
});

test('right-lane-only facility entry rejects left/center lanes and allows right lane', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  const first = game.scheduledFacilities[0];
  game.update(0.1, first.worldZ - CONFIG.facilityStopStartDist + 10);
  assert(game.facility !== null, 'facility beside player');

  // 左車線 (-1)
  game.setPlayerLane(-1);
  assert(game.isInFacilityLane === false, 'left lane is not facility lane');
  assert(game.canStop === false, 'cannot stop from left lane');
  assert(game.tryStop() === false, 'tryStop rejected in left lane');

  // 中央車線 (0)
  game.setPlayerLane(0);
  assert(game.isInFacilityLane === false, 'center lane is not facility lane');
  assert(game.canStop === false, 'cannot stop from center lane');
  assert(game.tryStop() === false, 'tryStop rejected in center lane');

  // 右車線 (+1)
  game.setPlayerLane(1);
  assert(game.isInFacilityLane === true, 'right lane is facility lane');
  assert(game.canStop === true, 'canStop enabled in right lane');
  assert(game.tryStop() === true, 'tryStop accepted in right lane');
});

test('3-phase facility stop: entering -> parked -> exiting -> driving and prevents double-stop', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.0);
  const first = game.scheduledFacilities[0];
  game.update(0.1, first.worldZ - CONFIG.facilityStopStartDist + 10);
  game.setPlayerLane(1);

  game.gauges = { toilet: 85, hunger: 80, sleepy: 75, fuel: 90 };
  const expected = {};
  for (const k of Object.keys(game.gauges)) {
    expected[k] = Math.max(0, game.gauges[k] - (first.recover[k] || 0));
  }

  assert(game.tryStop() === true, 'tryStop succeeds');
  assert(game.state === 'stopped', 'enters stopped state');
  assert(game.stopPhase === 'entering', 'starts in entering phase');
  assert(game.stopTargetWorldZ >= first.worldZ, 'stopTargetWorldZ targets building front');
  assert(game.tryStop() === false, 'cannot double-stop');
  for (const k of Object.keys(game.gauges)) {
    assertClose(game.gauges[k], expected[k], 1e-6, `recovered ${k}`);
  }

  // 進入完了
  game.completeFacilityEntry();
  assert(game.stopPhase === 'parked', 'transitions to parked phase');

  const distAtPark = game.distance;
  game.update(1.5, 0);
  assert(game.stopPhase === 'parked', 'still parked at 1.5s');
  assertClose(game.distance, distAtPark, 1e-6, 'distance does not advance while parked');

  // 休憩時間終了 -> exiting フェーズへ
  game.update(1.6, 0);
  assert(game.stopPhase === 'exiting', 'transitions to exiting phase');
  assert(game.state === 'stopped', 'still in stopped state during exit merge');

  // 合流完了 -> driving へ復帰
  game.update(CONFIG.facilityExitSec + 0.1, 15);
  assert(game.state === 'driving', 'resumes driving after exit');
  assert(game.stopPhase === null, 'stopPhase cleared');
  assert(game.playerLane === 1, 'returns on right lane');
  assert(game.facility === null, 'visited facility cannot be re-entered');
});

test('applyCollision adds penalty, clamps at 100, and triggers gameover', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.gauges = { toilet: 10, hunger: 20, sleepy: 30, fuel: 96 };
  game.applyCollision();
  assertClose(
    game.gauges.toilet,
    10 + CONFIG.collisionGaugePenalty,
    1e-6,
    'toilet penalty'
  );
  assertClose(game.gauges.fuel, 100, 1e-6, 'fuel clamped at 100');
  assert(game.state === 'gameover', 'gameover triggered on collision overflow');
  assert(game.gameOverKey === 'fuel', 'gameOverKey set to fuel');
});

test('never schedules identical facility types consecutively and reset restores clean state', () => {
  const game = new DriveSurvivalGame(CONFIG, () => Math.random());
  for (let i = 0; i < 15; i++) {
    game.update(1.0, CONFIG.scrollSpeed * 1.0);
  }
  const facs = game.scheduledFacilities;
  for (let i = 1; i < facs.length; i++) {
    assert(
      facs[i].type !== facs[i - 1].type,
      'no consecutive identical facility types'
    );
  }

  game.gauges.toilet = 80;
  game.setPlayerLane(1);
  game.collisionCount = 3;
  game.reset();
  assert(game.distance === 0 && game.worldZ === 0, 'distance & worldZ reset');
  assert(
    game.state === 'driving' &&
      game.stopPhase === null &&
      game.playerLane === 0 &&
      game.collisionCount === 0,
    'state, lane, and collisionCount reset'
  );
  assert(game.gauges.toilet === 0, 'gauges reset');
});

test('curveOffsetAt and curveHeadingAt align Three.js -Z forward direction with +X slope', () => {
  for (let z = 0; z <= 500; z += 25) {
    const slope = curveOffsetAt(z + 0.01) - curveOffsetAt(z - 0.01);
    const heading = curveHeadingAt(z);
    if (Math.abs(slope) > 1e-4) {
      assert(
        Math.sign(heading) === -Math.sign(slope),
        `heading sign opposite slope at z=${z} (slope=${slope}, heading=${heading})`
      );
    }
  }
});

print(`All ${passed} tests passed!`);
