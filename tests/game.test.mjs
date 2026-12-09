import { CONFIG, curveOffsetAt, curveHeadingAt } from '../js/config.js';
import {
  DriveSurvivalGame,
  evaluateTitleAndMessage,
  buildShareText,
} from '../js/game.js';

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

test('title state blocks progression until start() is called', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  assert(game.state === 'title', 'starts in title state');
  game.update(2.0);
  assert(game.distance === 0 && game.worldZ === 0, 'distance does not advance in title');
  assert(game.gauges.toilet === 0 && game.gauges.fuel === 0, 'gauges stay 0 in title');
  game.applyCollision();
  assert(game.collisionCount === 0, 'collision ignored in title');
  assert(game.tryStop() === false, 'tryStop ignored in title');

  game.start();
  assert(game.state === 'driving', 'start() transitions to driving');
});

test('driving state, gauge progression, and speed-proportional distance', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.start();
  assert(game.state === 'driving', 'in driving state');
  assert(game.playerLane === 0, 'starts in center lane');
  assert(game.distance === 0, 'starts at 0 distance');
  assert(game.stopCount === 0, 'stopCount starts at 0');
  assert(game.facility === null, 'no stoppable facility at t=0');
  assert(game.approachingFacility !== null, 'first facility scheduled ahead');

  game.update(1.0);
  assertClose(game.distance, CONFIG.speedKmPerSec, 1e-6, 'full cruise distance advances');
  assert(game.gauges.toilet > 0, 'toilet gauge rises');
  assert(game.gauges.fuel > 0, 'fuel gauge rises');

  const prevDist = game.distance;
  game.update(1.0, CONFIG.trafficSpeed * 1.0);
  const expectedSlowGain =
    CONFIG.speedKmPerSec * (CONFIG.trafficSpeed / CONFIG.scrollSpeed);
  assertClose(game.distance - prevDist, expectedSlowGain, 1e-6, 'slowed distance proportional');
});

test('gameover triggers when any gauge reaches 100', () => {
  for (const key of Object.keys(CONFIG.gaugeRates)) {
    const game = new DriveSurvivalGame(CONFIG, () => 0.25);
    game.start();
    game.gauges[key] = 99.5;
    game.update(2.0);
    assert(game.state === 'gameover', `gameover triggers for ${key}`);
    assert(game.gameOverKey === key, `gameOverKey matches ${key}`);
    assert(game.gauges[key] === 100, `${key} clamped at 100`);
  }
});

test('strict building-frontage facility cutoff prevents stopping after passing building', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.start();
  const first = game.scheduledFacilities[0];
  assert(first, 'first facility exists');
  game.setPlayerLane(1);

  // 入口レーン手前では接近中のみ・停車不可
  const beforeEntryDz =
    first.worldZ - (CONFIG.facilityStopStartDist + 5) - game.playerWorldZ;
  game.update(0.1, beforeEntryDz);
  assert(game.approachingFacility?.id === first.id, 'facility is approaching');
  assert(game.facility === null, 'not yet stoppable');
  assert(game.tryStop() === false, 'cannot stop before entrance lane');

  // 入口レーン進入 (relToPlayer <= facilityStopStartDist)
  game.update(0.1, 10);
  assert(game.facility?.id === first.id, 'facility enters stoppable range');
  assert(game.facilityTimer > 0, 'facilityTimer positive while in range');

  // 建物ちょうど真横 (relToPlayer === 0) でもまだ停車可能
  const toCenterDz = first.worldZ - game.playerWorldZ;
  game.update(0.1, toCenterDz);
  assert(game.facility?.id === first.id, 'stoppable right beside building');

  // 建物を通り過ぎた直後 (relToPlayer < facilityStopEndDist) は即見送り＆停車不可
  const stopEndRel = CONFIG.facilityStopEndDist;
  const pastBuildingDz = first.worldZ - game.playerWorldZ - stopEndRel + 0.1;
  game.update(0.1, pastBuildingDz);
  assert(first.missed === true, 'facility marked missed immediately after passing building');
  assert(game.facility === null, 'facility immediately null after passing building');
  assert(game.canStop === false, 'canStop immediately false');
  assert(game.tryStop() === false, 'tryStop rejected immediately after passing building');
});

test('right-lane-only facility entry rejects left/center lanes and allows right lane', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.start();
  const first = game.scheduledFacilities[0];
  const toEntranceDz =
    first.worldZ - (CONFIG.facilityStopStartDist - 10) - game.playerWorldZ;
  game.update(0.1, toEntranceDz);
  assert(game.facility !== null, 'facility beside player');

  game.setPlayerLane(-1);
  assert(game.isInFacilityLane === false, 'left lane is not facility lane');
  assert(game.canStop === false, 'cannot stop from left lane');
  assert(game.tryStop() === false, 'tryStop rejected in left lane');

  game.setPlayerLane(0);
  assert(game.isInFacilityLane === false, 'center lane is not facility lane');
  assert(game.canStop === false, 'cannot stop from center lane');
  assert(game.tryStop() === false, 'tryStop rejected in center lane');

  game.setPlayerLane(1);
  assert(game.isInFacilityLane === true, 'right lane is facility lane');
  assert(game.canStop === true, 'canStop enabled in right lane');
  assert(game.tryStop() === true, 'tryStop accepted in right lane');
  assert(game.stopCount === 1, 'stopCount increments on tryStop');
});

test('3-phase facility stop: entering -> parked -> exiting -> driving and prevents double-stop', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.0);
  game.start();
  const first = game.scheduledFacilities[0];
  const toEntranceDz =
    first.worldZ - (CONFIG.facilityStopStartDist - 10) - game.playerWorldZ;
  game.update(0.1, toEntranceDz);
  game.setPlayerLane(1);

  game.gauges = { toilet: 85, hunger: 80, sleepy: 75, fuel: 90 };
  const expected = {};
  for (const k of Object.keys(game.gauges)) {
    expected[k] = Math.max(0, game.gauges[k] - (first.recover[k] || 0));
  }

  assert(game.tryStop() === true, 'tryStop succeeds');
  assert(game.state === 'stopped', 'enters stopped state');
  assert(game.stopPhase === 'entering', 'starts in entering phase');
  assertClose(game.stopTargetWorldZ, first.worldZ, 1e-6, 'stopTargetWorldZ matches building center');
  assert(game.tryStop() === false, 'cannot double-stop');
  for (const k of Object.keys(game.gauges)) {
    assertClose(game.gauges[k], expected[k], 1e-6, `recovered ${k}`);
  }

  // 3Dシーン連動(deltaWorldZ !== null)では1.0秒経過しても勝手に駐車扱いにならず進入を続ける
  game.update(1.5, 25);
  assert(game.stopPhase === 'entering', 'does not prematurely complete entry before scene arrival');

  game.completeFacilityEntry();
  assert(game.stopPhase === 'parked', 'transitions to parked phase');

  const distAtPark = game.distance;
  game.update(1.5, 0);
  assert(game.stopPhase === 'parked', 'still parked at 1.5s');
  assertClose(game.distance, distAtPark, 1e-6, 'distance does not advance while parked');

  game.update(1.6, 0);
  assert(game.stopPhase === 'exiting', 'transitions to exiting phase');
  assert(game.state === 'stopped', 'still in stopped state during exit merge');

  game.update(CONFIG.facilityExitSec + 0.1, 15);
  assert(game.state === 'driving', 'resumes driving after exit');
  assert(game.stopPhase === null, 'stopPhase cleared');
  assert(game.playerLane === 1, 'returns on right lane');
  assert(game.facility === null, 'visited facility cannot be re-entered');
});

test('applyCollision adds penalty, clamps at 100, and triggers gameover', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.start();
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

test('never schedules identical facility types consecutively and reset/start restore clean state', () => {
  const game = new DriveSurvivalGame(CONFIG, () => Math.random());
  game.start();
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
  game.stopCount = 5;
  game.start();
  assert(game.distance === 0 && game.worldZ === 0, 'distance & worldZ reset');
  assert(
    game.state === 'driving' &&
      game.stopPhase === null &&
      game.playerLane === 0 &&
      game.collisionCount === 0 &&
      game.stopCount === 0,
    'state, lane, stopCount, and collisionCount reset'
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

test('title system Priority 1 (playstyle) and rule precedence', () => {
  const noDamage = evaluateTitleAndMessage({
    distance: 100,
    collisionCount: 0,
    stopCount: 10,
    gameOverKey: 'sleepy',
  });
  assert(noDamage.title === '無傷ドライバー', 'no-damage beats rest master');
  assert(noDamage.message === '100.0km走破、傷ひとつなし！', 'no-damage message');

  const restMaster = evaluateTitleAndMessage({
    distance: 85.4,
    collisionCount: 6,
    stopCount: 8,
    gameOverKey: 'fuel',
  });
  assert(restMaster.title === '休憩の達人', 'rest master beats bumper');
  assert(
    restMaster.message === '8回も休憩を挟んで85.4km走破。計画的な走りでした',
    'rest master message'
  );

  const bumper = evaluateTitleAndMessage({
    distance: 7.5,
    collisionCount: 5,
    stopCount: 0,
    gameOverKey: 'toilet',
  });
  assert(bumper.title === 'ぶつかり屋', 'bumper beats early limit');
  assert(
    bumper.message === '5回ぶつかりながら7.5km走破。バンパーが泣いています',
    'bumper message'
  );
});

test('title system Priority 2 (early limit < 10km) and 10km boundary', () => {
  const cases = [
    ['toilet', 'あと少しだったのに', '5.2kmでトイレが限界に。あと少しだったのに…'],
    ['fuel', '給油を忘れた男', '5.2km地点でガス欠。給油を忘れていました'],
    ['hunger', '腹ペコドライバー', '5.2kmで空腹の限界。ごはんを食べ忘れていました'],
    ['sleepy', '居眠りドライバー', '5.2kmで眠気に負けました'],
  ];
  for (const [key, title, message] of cases) {
    const res = evaluateTitleAndMessage({
      distance: 5.2,
      collisionCount: 1,
      stopCount: 0,
      gameOverKey: key,
    });
    assert(res.title === title, `early title for ${key}`);
    assert(res.message === message, `early message for ${key}`);
  }

  const atTen = evaluateTitleAndMessage({
    distance: 10.0,
    collisionCount: 1,
    stopCount: 0,
    gameOverKey: 'toilet',
  });
  assert(atTen.title === '見習いドライバー', '10km falls through to distance tier');
});

test('title system Priority 3 (distance tiers) and multi-line X share format', () => {
  const tiers = [
    [300, '伝説のロングドライバー', '300.0km制覇、伝説のロングドライバーとなりました！'],
    [200, '鉄人ドライバー', '200.0km爆走。もはや鉄人です！'],
    [120, '長距離ドライバー', '120.0km走破。長距離ドライバーの仲間入りです！'],
    [80, '週末ドライバー', '80.0km走破しました！'],
    [40, '街乗りドライバー', '40.0km走破しました！'],
    [25, '見習いドライバー', '25.0km走行しました！'],
  ];
  for (const [dist, title, message] of tiers) {
    const res = evaluateTitleAndMessage({
      distance: dist,
      collisionCount: 1,
      stopCount: 2,
      gameOverKey: 'fuel',
    });
    assert(res.title === title, `tier title at ${dist}km`);
    assert(res.message === message, `tier message at ${dist}km`);
  }

  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.start();
  game.distance = 82.34;
  game.collisionCount = 1;
  game.stopCount = 2;
  game.gameOverKey = 'fuel';
  const summary = game.getResultSummary();
  assert(summary.title === '週末ドライバー', 'getResultSummary returns title');
  const expectedShare = [
    '🚗『がまんドライブ』',
    '距離：82.3km',
    '称号：週末ドライバー',
    '',
    '82.3km走破しました！',
    '#がまんドライブ #ブラウザゲーム',
  ].join('\n');
  assert(summary.shareText === expectedShare, 'shareText matches exact multi-line format');
  assert(
    buildShareText('無傷ドライバー', 105.0, '105.0km走破、傷ひとつなし！') ===
      '🚗『がまんドライブ』\n距離：105.0km\n称号：無傷ドライバー\n\n105.0km走破、傷ひとつなし！\n#がまんドライブ #ブラウザゲーム',
    'buildShareText helper matches exact format'
  );
});

print(`All ${passed} tests passed!`);
