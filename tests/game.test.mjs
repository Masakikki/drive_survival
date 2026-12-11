import {
  CONFIG,
  curveOffsetAt,
  curveHeadingAt,
  worldMetersToDisplayKm,
  displayKmToWorldMeters,
  formatDisplayDistance,
  pickSafeTrafficLane,
  computeTrafficCarSpeed,
  verifyDebugPin,
} from '../js/config.js';
import {
  DriveSurvivalGame,
  evaluateTitleAndMessage,
  buildShareText,
} from '../js/game.js';
import { JapanRoute } from '../js/route.js';
import { ROUTE_JAPAN_DATA } from '../js/route-data.js';
import { SoundEngine } from '../js/audio.js';

const routeData = JSON.parse(readFile('route-japan.json'));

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
  game.setPlayerLane(CONFIG.facilitySide);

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

test('left-lane-only facility entry rejects right/center lanes and allows left lane', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.start();
  const first = game.scheduledFacilities[0];
  const toEntranceDz =
    first.worldZ - (CONFIG.facilityStopStartDist - 10) - game.playerWorldZ;
  game.update(0.1, toEntranceDz);
  assert(game.facility !== null, 'facility beside player');

  game.setPlayerLane(1);
  assert(game.isInFacilityLane === false, 'right lane is not facility lane');
  assert(game.canStop === false, 'cannot stop from right lane');
  assert(game.tryStop() === false, 'tryStop rejected in right lane');

  game.setPlayerLane(0);
  assert(game.isInFacilityLane === false, 'center lane is not facility lane');
  assert(game.canStop === false, 'cannot stop from center lane');
  assert(game.tryStop() === false, 'tryStop rejected in center lane');

  game.setPlayerLane(-1);
  assert(game.isInFacilityLane === true, 'left lane is facility lane');
  assert(game.canStop === true, 'canStop enabled in left lane');
  assert(game.tryStop() === true, 'tryStop accepted in left lane');
  assert(game.stopCount === 1, 'stopCount increments on tryStop');
});

test('3-phase facility stop: entering -> parked -> exiting -> driving and prevents double-stop', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.0);
  game.start();
  const first = game.scheduledFacilities[0];
  const toEntranceDz =
    first.worldZ - (CONFIG.facilityStopStartDist - 10) - game.playerWorldZ;
  game.update(0.1, toEntranceDz);
  game.setPlayerLane(-1);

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
  assert(game.playerLane === CONFIG.facilitySide, 'returns on left facility lane');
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
    `🎮プレイ：${CONFIG.shareUrl}`,
    '#がまんドライブ #ブラウザゲーム',
  ].join('\n');
  assert(summary.shareText === expectedShare, 'shareText matches exact multi-line format');
  assert(
    buildShareText('無傷ドライバー', 105.0, '105.0km走破、傷ひとつなし！') ===
      '🚗『がまんドライブ』\n距離：105.0km\n称号：無傷ドライバー\n\n105.0km走破、傷ひとつなし！\n🎮プレイ：https://x.gd/3Hybn\n#がまんドライブ #ブラウザゲーム',
    'buildShareText helper matches exact format'
  );
  const customShare = buildShareText(
    'テスト称号',
    12.3,
    'テスト一言',
    { ...CONFIG, shareUrl: 'https://example.com/custom' }
  );
  assert(
    customShare.includes('\nテスト一言\n🎮プレイ：https://example.com/custom\n#がまんドライブ #ブラウザゲーム'),
    'buildShareText reads shareUrl from config'
  );
  assert(
    decodeURIComponent(encodeURIComponent(summary.shareText)) === expectedShare,
    'shareText survives encodeURIComponent roundtrip cleanly'
  );
});

test('unified distance scale maps world meters, building widths, and scrollSpeed consistently', () => {
  assertClose(
    worldMetersToDisplayKm(CONFIG.scrollSpeed),
    CONFIG.speedKmPerSec,
    1e-9,
    'scrollSpeed and speedKmPerSec share single scale'
  );
  assertClose(displayKmToWorldMeters(2.5), 250, 1e-6, '2.5 display km = 250 world m');
  assert(formatDisplayDistance(0.6) === '600m', 'sub-km displays in meters');
  assert(formatDisplayDistance(12.34) === '12.3km', '>= 1km displays in km');

  for (const fac of CONFIG.facilities) {
    const displayLenMeters = worldMetersToDisplayKm(fac.buildingHalfZ * 2) * 1000;
    assert(
      displayLenMeters >= 40 && displayLenMeters <= 95,
      `${fac.type} building length (${displayLenMeters}m) is realistic tens of meters`
    );
  }
});

test('ROUTE_JAPAN_DATA matches route-japan.json v2 and JapanRoute uses 258km display scale', () => {
  assert(
    JSON.stringify(ROUTE_JAPAN_DATA) === JSON.stringify(routeData),
    'static ROUTE_JAPAN_DATA module matches route-japan.json exactly'
  );
  const route = new JapanRoute(ROUTE_JAPAN_DATA);
  assert(route.totalCheckpoints === 20, '20 checkpoints loaded');
  assert(route.totalMeibutsuCount === 60, '60 total meibutsu items across 3 laps');
  assert(route.getAllMeibutsuEntries().length === 60, '60 flat meibutsu entries');
  assertClose(route.goalDisplayKm, 258, 1e-6, 'Sapporo goal at 258 display km');

  const atZero = route.getProgress(0);
  assert(atZero.currentCheckpoint.city === '鹿児島', 'starts in Kagoshima');
  assert(atZero.nextCheckpoint.city === '熊本', 'next city is Kumamoto');
  assertClose(atZero.displayKmToNext, 17, 1e-6, '17 display km to Kumamoto');

  const beforeFukushima = route.getProgress(169); // 5km before Fukushima (174)
  assert(
    route.formatDistanceBoard(beforeFukushima) === '福島まで あと5km',
    'distance board formats remaining display km'
  );
  const subKmSendai = route.getProgress(180.4); // 0.6km (=600m) before Sendai (181)
  assert(
    route.formatDistanceBoard(subKmSendai) === '仙台まで あと600m',
    'distance board formats < 1km in meters'
  );
});

test('prefecture_enter and landmark_approach fire accurately without duplicate within Hokkaido', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();
  game.consumeEvents();

  // Approach Kumamoto landmark (17km - 1.4km = 15.6km -> at 16km)
  game.distance = 16.0;
  game.update(0.05, 0);
  let events = game.consumeEvents();
  assert(
    events.some((e) => e.type === 'landmark_approach' && e.checkpoint.landmark === '熊本城'),
    'emits landmark_approach near Kumamoto Castle'
  );

  // Cross into Kumamoto (17km)
  game.distance = 17.1;
  game.update(0.05, 0);
  events = game.consumeEvents();
  const prefEvents = events.filter((e) => e.type === 'prefecture_enter');
  assert(prefEvents.length === 1 && prefEvents[0].prefecture === '熊本県', 'Kumamoto border crossed');

  // Hakodate (233km, Hokkaido) -> Sapporo (258km, Hokkaido)
  game.distance = 233;
  game.update(0.01, 0);
  game.consumeEvents();
  game.distance = 258.1;
  game.update(0.01, 0);
  events = game.consumeEvents();
  assert(
    events.some((e) => e.type === 'checkpoint_reach' && e.checkpoint.city === '札幌'),
    'reached Sapporo checkpoint'
  );
  assert(
    !events.some((e) => e.type === 'prefecture_enter'),
    'no duplicate prefecture_enter within Hokkaido'
  );
});

test('Tsugaru Strait Ferry section detected strictly between Aomori (219) and Hakodate (233)', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();

  game.distance = 218;
  game.update(0.01, 0);
  assert(game.inFerrySection === false, 'not in ferry before Aomori');

  game.distance = 220;
  game.update(0.01, 0);
  assert(game.inFerrySection === true, 'in ferry section after Aomori');
  let events = game.consumeEvents();
  assert(events.some((e) => e.type === 'ferry_enter'), 'emits ferry_enter event');

  game.distance = 233.5;
  game.update(0.01, 0);
  assert(game.inFerrySection === false, 'exited ferry section in Hakodate');
  events = game.consumeEvents();
  assert(events.some((e) => e.type === 'ferry_exit'), 'emits ferry_exit event');
});

test('meibutsu is collected only on SA/PA stops in current region and not duplicated', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();
  game.setPlayerLane(CONFIG.facilitySide);

  // Hiroshima region (57 display km)
  game.distance = 58;
  game.update(0.01, 0);
  game.consumeEvents();

  const pz = game.playerWorldZ;
  game.scheduledFacilities = [
    { ...CONFIG.facilities[1], id: 901, worldZ: pz + 10, visited: false, missed: false }, // conv
    { ...CONFIG.facilities[0], id: 902, worldZ: pz + 20, visited: false, missed: false }, // sa
    { ...CONFIG.facilities[3], id: 903, worldZ: pz + 30, visited: false, missed: false }, // pa
  ];

  assert(game.tryStop() === true, 'stopped at conv');
  assert(game.collectedMeibutsu.length === 0, 'conv does not award meibutsu');
  game.completeFacilityExit();

  assert(game.tryStop() === true, 'stopped at SA');
  assert(game.collectedMeibutsu.length === 1, 'SA awards meibutsu');
  assert(game.collectedMeibutsu[0].meibutsu === 'もみじ饅頭', 'collected local Hiroshima meibutsu');
  assert(
    game.consumeEvents().some((e) => e.type === 'meibutsu_collect'),
    'emits meibutsu_collect event'
  );
  game.completeFacilityExit();

  assert(game.tryStop() === true, 'stopped at PA');
  assert(game.collectedMeibutsu.length === 1, 'no duplicate meibutsu in same checkpoint');
});

test('leg missions grant bonus recovery on success and apply zero penalty on failure', () => {
  // Always pick index 0 candidate ('no_collision' on first leg)
  const game = new DriveSurvivalGame(CONFIG, () => 0.0, ROUTE_JAPAN_DATA);
  game.start();
  assert(game.activeMission !== null, 'mission started on run start');
  assert(game.activeMission.type === 'no_collision', 'first leg picked no_collision');
  game.consumeEvents();

  // Reach Kumamoto cleanly with gauges elevated -> expect -10% bonus
  game.gauges = { toilet: 40, hunger: 35, sleepy: 25, fuel: 30 };
  game.distance = 17.2;
  game.update(0.01, 0);
  let events = game.consumeEvents();
  assert(game.missionClearCount === 1, 'missionClearCount increments on success');
  assert(events.some((e) => e.type === 'mission_clear'), 'emits mission_clear');
  assertClose(CONFIG.missionBonusGaugeRecover, 5, 1e-6, 'mission reward configured to -5%');
  assertClose(game.gauges.toilet, 40 - 5, 0.6, 'bonus reduces gauges by 5%');

  // Now test failure has NO penalty
  const prevMission = game.activeMission;
  assert(prevMission && prevMission.targetCity === '福岡', 'second leg targets Fukuoka');
  if (prevMission.type === 'no_collision') {
    game.applyCollision();
  } else {
    game.gauges.toilet = CONFIG.warnThreshold + 2;
    game.gauges.fuel = CONFIG.missionFuelReserveMaxGauge + 5;
  }
  const fuelBeforeArrival = game.gauges.fuel;
  game.distance = 28.2;
  game.update(0.01, 0);
  events = game.consumeEvents();
  assert(game.missionClearCount === 1, 'failed mission does not increment clear count');
  assert(events.some((e) => e.type === 'mission_fail'), 'emits mission_fail');
  assert(game.gauges.fuel < fuelBeforeArrival + 0.5, 'zero gauge penalty on mission fail');
});

test('goalReached grants Priority 0 title and result/share reflect location, meibutsu, and missions', () => {
  const goalOverridesAll = evaluateTitleAndMessage({
    distance: 260.0,
    collisionCount: 0,
    stopCount: 10,
    gameOverKey: 'fuel',
    goalReached: true,
  });
  assert(
    goalOverridesAll.title === '日本縦断制覇',
    'goal title overrides無傷ドライバー and 休憩の達人'
  );

  // Mid-route Hiroshima result (57km -> 201km remaining)
  const midGame = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  midGame.start();
  midGame.distance = 57.0;
  midGame.gauges.fuel = 99.9;
  midGame.missionClearCount = 2;
  midGame.collectedMeibutsu.push({
    id: '4:0',
    order: 4,
    variantIndex: 0,
    lap: 1,
    city: '広島',
    prefecture: '広島県',
    landmark: '原爆ドーム',
    meibutsu: 'もみじ饅頭',
  });
  midGame.update(1.0, 0);
  const midSummary = midGame.getResultSummary();
  assert(
    midSummary.route.locationText === '広島で力尽きた…（縦断まであと201km）',
    `expected Hiroshima location summary, got: ${midSummary.route.locationText}`
  );
  assert(
    midSummary.shareText.includes('到達：広島') &&
      midSummary.shareText.includes('名物：1/60個') &&
      midSummary.shareText.includes('🎯達成：2') &&
      midSummary.shareText.includes('\n🎮プレイ：https://x.gd/3Hybn\n#がまんドライブ #ブラウザゲーム'),
    'shareText includes reached city, 60-total meibutsu count, mission clear count, and shareUrl'
  );

  // Goal reached result (258 display km -> enters ending first, then gameover summary)
  const goalGame = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  goalGame.start();
  goalGame.distance = 259.0;
  goalGame.update(0.05, 0);
  assert(goalGame.state === 'ending', 'entering ending on first goal completion');
  goalGame.state = 'gameover';
  goalGame.gameOverKey = 'sleepy';
  const goalSummary = goalGame.getResultSummary();
  assert(goalSummary.title === '日本縦断制覇', 'goal game gets 日本縦断制覇');
  assert(
    goalSummary.shareText.includes('札幌ゴール！') &&
      goalSummary.shareText.includes('称号：日本縦断制覇') &&
      goalSummary.shareText.includes('\n🎮プレイ：https://x.gd/3Hybn\n#がまんドライブ #ブラウザゲーム'),
    'goal shareText includes Sapporo goal, special title, and shareUrl'
  );
});

test('gaugeRateMultiplier (+40%) scales all gauge rates uniformly while preserving ratios', () => {
  assertClose(CONFIG.gaugeRateMultiplier, 1.4, 1e-9, 'CONFIG multiplier is 1.4 (+40%)');

  const baseConfig = { ...CONFIG, gaugeRateMultiplier: 1.0, rampPerKm: 0 };
  const boostedConfig = { ...CONFIG, rampPerKm: 0 };

  const gBase = new DriveSurvivalGame(baseConfig, () => 0.5);
  const gBoosted = new DriveSurvivalGame(boostedConfig, () => 0.5);
  gBase.start();
  gBoosted.start();
  gBase.update(1.0);
  gBoosted.update(1.0);

  for (const k of Object.keys(CONFIG.gaugeRates)) {
    assertClose(
      gBoosted.gauges[k] / gBase.gauges[k],
      1.4,
      1e-6,
      `${k} rate scaled by 1.4x`
    );
  }
  assertClose(
    gBoosted.gauges.toilet / gBoosted.gauges.sleepy,
    CONFIG.gaugeRates.toilet / CONFIG.gaugeRates.sleepy,
    1e-6,
    'ratio between gauges preserved'
  );
});

test('1st lap triggers ending with clear time, continueNextLap reverses route & scales difficulty, 2nd lap continues to 3rd', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();
  game.elapsedSec = 412.5;
  game.gauges = { toilet: 60, hunger: 50, sleepy: 40, fuel: 55 };
  game.distance = 258.2;
  game.update(0.05, 0);

  assert(game.state === 'ending', '1st completion enters ending state');
  assert(game.completedLaps === 1, '1 lap completed');
  assert(game.firstClearTimeSec > 412, 'firstClearTimeSec recorded');
  const endEvents = game.consumeEvents();
  assert(endEvents.some((e) => e.type === 'goal_reach'), 'emits goal_reach');

  // Calling update during ending must not advance
  const frozenDist = game.distance;
  game.update(1.0);
  assertClose(game.distance, frozenDist, 1e-9, 'frozen during ending');

  // Continue into lap 2 (Sapporo -> Kagoshima reverse)
  const toiletAtEnding = game.gauges.toilet;
  assert(game.continueNextLap() === true, 'continueNextLap transitions to driving');
  assert(game.state === 'driving' && game.lap === 2, 'now driving lap 2');
  assertClose(
    game.gauges.toilet,
    toiletAtEnding - CONFIG.lapStartGaugeRecover,
    1e-6,
    'lap pit recover (-25%) applied'
  );

  let prog = game.routeProgress;
  assert(prog.direction === 'reverse', 'lap 2 direction is reverse');
  assert(prog.currentCheckpoint.city === '札幌', 'lap 2 starts at Sapporo');
  assert(prog.nextCheckpoint.city === '函館', 'lap 2 next city is Hakodate');
  assertClose(
    prog.displayKmToNext,
    25 - (game.distance - 258),
    1e-6,
    '25km minus overshoot from Sapporo to Hakodate'
  );
  assert(
    game.route.formatHudNextText(prog) === '函館まで あと25km',
    `2nd lap HUD resets goal banner and shows next city distance, got: ${game.route.formatHudNextText(prog)}`
  );
  assert(prog.inFerrySection === false, 'not in ferry before Hakodate');

  // Reverse ferry strictly between Hakodate (258+25=283) and Aomori (258+39=297)
  game.distance = 285;
  game.update(0.01, 0);
  assert(game.inFerrySection === true, 'in reverse ferry between Hakodate and Aomori');
  assert(
    game.route.formatHudNextText(game.routeProgress) === '⛴ フェリー → 青森 あと12km',
    '2nd lap reverse ferry HUD shows ferry distance to Aomori'
  );
  game.distance = 298;
  game.update(0.01, 0);
  assert(game.inFerrySection === false, 'exited reverse ferry upon reaching Aomori');

  // Lap 2 difficulty scales gauge rate (+25%/lap) and traffic interval (*0.75/lap)
  const lap1Test = new DriveSurvivalGame({ ...CONFIG, rampPerKm: 0 }, () => 0.5, ROUTE_JAPAN_DATA);
  const lap2Test = new DriveSurvivalGame({ ...CONFIG, rampPerKm: 0 }, () => 0.5, ROUTE_JAPAN_DATA);
  lap1Test.start();
  lap2Test.start();
  lap2Test.lap = 2;
  assertClose(
    lap2Test.getEffectiveGaugeRateMultiplier() / lap1Test.getEffectiveGaugeRateMultiplier(),
    1 + CONFIG.lapGaugeRateBonus,
    1e-6,
    'effective gauge multiplier scales +25% on lap 2'
  );
  assertClose(
    lap2Test.getTrafficIntervalMultiplier(),
    CONFIG.lapTrafficIntervalFactor,
    1e-6,
    'traffic interval multiplier shortens to 0.75x on lap 2'
  );
  lap1Test.update(1.0, 0);
  lap2Test.update(1.0, 0);
  assertClose(
    lap2Test.gauges.toilet / lap1Test.gauges.toilet,
    1 + CONFIG.lapGaugeRateBonus,
    1e-6,
    'lap 2 gauge growth scales by lapGaugeRateBonus'
  );

  // Completing lap 2 seamlessly transitions into lap 3 (forward: Kagoshima -> Sapporo)
  game.distance = 516.2;
  game.update(0.01, 0);
  assert(game.completedLaps === 2, '2 laps completed');
  assert(game.lap === 3 && game.state === 'driving', 'auto advances into lap 3 driving');
  prog = game.routeProgress;
  assert(prog.direction === 'forward' && prog.currentCheckpoint.city === '鹿児島', 'lap 3 flips back forward from Kagoshima');
  assert(
    game.route.formatHudNextText(prog) === '熊本まで あと17km',
    '3rd lap HUD shows distance to Kumamoto'
  );
});

test('meibutsuList rotates per lap across all 3 variants and keeps unique IDs across laps', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();
  game.setPlayerLane(CONFIG.facilitySide);

  const stopAtHiroshimaSA = (lapNum, totalKm) => {
    game.lap = lapNum;
    game.distance = totalKm;
    game.update(0.01, 0);
    const pz = game.playerWorldZ;
    game.scheduledFacilities = [
      { ...CONFIG.facilities[0], id: 100 + lapNum, worldZ: pz + 10, visited: false, missed: false },
    ];
    assert(game.tryStop() === true, `stopped at SA in lap ${lapNum}`);
    game.completeFacilityExit();
  };

  stopAtHiroshimaSA(1, 58); // Forward Hiroshima -> もみじ饅頭
  stopAtHiroshimaSA(2, 258 + (258 - 57) + 1); // Reverse Hiroshima -> お好み焼き(広島)
  stopAtHiroshimaSA(3, 516 + 58); // Lap 3 Hiroshima -> 牡蠣
  stopAtHiroshimaSA(4, 774 + (258 - 57) + 1); // Lap 4 wraps to 4:0 (already collected!)

  assert(game.collectedMeibutsu.length === 3, 'collected all 3 Hiroshima variants across laps without duplicate on lap 4');
  assert(game.collectedMeibutsu[0].meibutsu === 'もみじ饅頭', 'lap 1 variant');
  assert(game.collectedMeibutsu[1].meibutsu === 'お好み焼き(広島)', 'lap 2 variant');
  assert(game.collectedMeibutsu[2].meibutsu === '牡蠣', 'lap 3 variant');
});

test('developer debug helpers support gauge freeze/no-gameover, checkpoint/goal jumps, and direct lap start', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();

  // Freeze gauges + no-gameover
  game.debugSetGauges(50);
  assertClose(game.gauges.toilet, 50, 1e-6, 'debugSetGauges sets all gauges');
  game.debugFreezeGauges = true;
  game.update(2.0);
  game.applyCollision();
  assertClose(game.gauges.toilet, 50, 1e-6, 'debugFreezeGauges blocks update & collision increments');

  game.debugFreezeGauges = false;
  game.debugNoGameOver = true;
  game.debugSetGauges(98);
  game.update(5.0);
  assert(game.state === 'driving', 'debugNoGameOver prevents gameover');
  assertClose(game.gauges.toilet, CONFIG.gaugeMax - 1, 1e-6, 'gauges clamp at 99 when debugNoGameOver');

  // Checkpoint jump & goal jump
  assert(game.debugJumpToNextCheckpoint() === true, 'jumps to next checkpoint (Kumamoto)');
  assert(game.routeProgress.currentCheckpoint.city === '熊本', 'jumped to Kumamoto');

  assert(game.debugJumpBeforeGoal(1.5) === true, 'jumps before goal');
  assertClose(game.routeProgress.remainingDisplayKmToGoal, 2, 0.5, 'right before Sapporo goal');

  // Direct lap start (2nd lap reverse / 3rd lap forward)
  assert(game.debugStartAtLap(2) === true, 'starts directly at lap 2');
  assert(game.lap === 2 && game.state === 'driving', 'lap 2 driving');
  assert(game.routeProgress.direction === 'reverse' && game.routeProgress.currentCheckpoint.city === '札幌', 'lap 2 starts at Sapporo reverse');

  assert(game.debugStartAtLap(3) === true, 'starts directly at lap 3');
  assert(game.lap === 3 && game.routeProgress.direction === 'forward' && game.routeProgress.currentCheckpoint.city === '鹿児島', 'lap 3 starts at Kagoshima forward');
});

test('SoundEngine replay flow recovers from idle spam and interrupted AudioContext', () => {
  let ctxCount = 0;
  let resumeCalls = 0;
  let lastCtx = null;

  function makeMockParam(initial = 0) {
    return {
      value: initial,
      cancelCalls: 0,
      targets: [],
      values: [],
      setValueAtTime(v, t) {
        this.value = v;
        this.values.push([v, t]);
      },
      setTargetAtTime(v, t) {
        this.value = v;
        this.targets.push([v, t]);
      },
      linearRampToValueAtTime(v) {
        this.value = v;
      },
      exponentialRampToValueAtTime(v) {
        this.value = v;
      },
      cancelScheduledValues() {
        this.cancelCalls += 1;
      },
    };
  }

  function createMockCtx() {
    ctxCount += 1;
    const oscList = [];
    const ctx = {
      id: ctxCount,
      state: 'suspended',
      currentTime: 0,
      sampleRate: 44100,
      destination: {},
      resume() {
        resumeCalls += 1;
        ctx.state = 'running';
        return Promise.resolve();
      },
      createGain() {
        return { gain: makeMockParam(1), connect() {}, disconnect() {} };
      },
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: makeMockParam(220),
          Q: { value: 1 },
          connect() {},
          disconnect() {},
        };
      },
      createOscillator() {
        const osc = {
          type: 'sine',
          frequency: makeMockParam(440),
          started: false,
          stopped: false,
          connect() {},
          disconnect() {},
          start() {
            osc.started = true;
          },
          stop() {
            osc.stopped = true;
          },
        };
        oscList.push(osc);
        return osc;
      },
      createBuffer(ch, len) {
        return { getChannelData: () => new Float32Array(len) };
      },
      createBufferSource() {
        return { buffer: null, connect() {}, start() {}, stop() {} };
      },
      oscList,
    };
    lastCtx = ctx;
    return ctx;
  }

  const sound = new SoundEngine(CONFIG, { audioContextFactory: createMockCtx });
  sound.muted = false;

  // First play
  assert(sound.prepareForRun() === true, 'first run audio prepared');
  assert(resumeCalls === 1 && lastCtx.state === 'running', 'ctx resumed on start');
  const firstOsc1 = sound._engineOsc1;
  assert(firstOsc1.started === true, 'first engine osc started');

  sound.updateEngine(30, 30, 'driving');
  assert(sound._engineGain.gain.value > 0, 'engine gain positive while driving');

  // Game Over: 60 frames of idle must only schedule ramp-to-0 ONCE
  for (let i = 0; i < 60; i++) {
    sound.updateEngine(0, 30, 'idle');
  }
  const idleTargetsCount = sound._engineGain.gain.targets.filter((t) => t[0] === 0).length;
  assert(idleTargetsCount === 1, `expected 1 idle ramp, got ${idleTargetsCount}`);

  // Simulate Safari/mobile interruption between runs
  lastCtx.state = 'interrupted';

  // Replay via Restart button -> prepareForRun()
  assert(sound.prepareForRun() === true, 'replay audio prepared');
  assert(resumeCalls === 2 && lastCtx.state === 'running', 'ctx resumed from interrupted on replay');
  assert(firstOsc1.stopped === true, 'old engine osc stopped cleanly');
  assert(sound._engineOsc1 !== firstOsc1 && sound._engineOsc1.started === true, 'new engine osc created and started');

  sound.updateEngine(30, 30, 'driving');
  assert(sound._engineGain.gain.value > 0, 'replay engine gain recovers > 0');
  sound.playClick();
  sound.playLaneChange();
});

test('pickSafeTrafficLane never blocks all 3 lanes around same Z and respects same-lane spacing', () => {
  // 2 lanes (-1, 0) occupied within ±wallCheckZRange -> lane 1 must NOT be picked (or allowed via forcedLane)
  const twoLanesOccupied = [
    { active: true, lane: -1, worldZ: 150 },
    { active: true, lane: 0, worldZ: 162 },
  ];
  assert(
    pickSafeTrafficLane(twoLanesOccupied, 155, CONFIG, () => 0.9, 1) === null,
    '3rd lane must be rejected when 2 lanes are occupied near worldZ'
  );
  // Even at 172 (within ±30 of 150 & 162), lane 1 cannot be picked randomly
  for (const r of [0, 0.35, 0.7, 0.99]) {
    const picked = pickSafeTrafficLane(twoLanesOccupied, 172, CONFIG, () => r);
    assert(picked !== 1, `random pick must leave lane 1 open, got ${picked}`);
  }

  // Only 1 lane occupied -> remaining 2 lanes are valid candidates
  const oneLaneOccupied = [{ active: true, lane: -1, worldZ: 150 }];
  assert(
    pickSafeTrafficLane(oneLaneOccupied, 155, CONFIG, () => 0.5, 1) === 1,
    'allowing 2nd occupied lane keeps 1 lane open'
  );
  // Same lane too close -> rejected
  assert(
    pickSafeTrafficLane(oneLaneOccupied, 155, CONFIG, () => 0.5, -1) === null,
    'same-lane car closer than trafficSameLaneMinGap must be rejected'
  );

  // Inactive cars are ignored
  const inactiveCars = [
    { active: false, lane: -1, worldZ: 150 },
    { active: false, lane: 0, worldZ: 150 },
  ];
  assert(
    pickSafeTrafficLane(inactiveCars, 150, CONFIG, () => 0.5, 1) === 1,
    'inactive slots should not block lanes'
  );

  // Monte Carlo stress: 200 spawns at clustered Z never occupy all 3 lanes within ±trafficWallCheckZRange
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pool = [];
  const wallRange = CONFIG.trafficWallCheckZRange;
  for (let i = 0; i < 200; i++) {
    const z = 100 + Math.floor(rng() * 12) * 10;
    const lane = pickSafeTrafficLane(pool, z, CONFIG, rng);
    if (lane !== null) {
      pool.push({ active: true, lane, worldZ: z });
    }
  }
  // Every sliding window of width wallRange across [70, 230] has at most 2 occupied lanes
  for (let winStart = 70; winStart <= 230; winStart += 2) {
    const lanesInWindow = new Set(
      pool
        .filter((c) => c.worldZ >= winStart && c.worldZ < winStart + wallRange)
        .map((c) => c.lane)
    );
    assert(
      lanesInWindow.size <= 2,
      `at least 1 lane must remain open in [${winStart}, ${winStart + wallRange}), got ${lanesInWindow.size}`
    );
  }
});

test('computeTrafficCarSpeed varies per car within configured bounds', () => {
  const minExpected = CONFIG.trafficSpeed * CONFIG.trafficSpeedMinFactor;
  const maxExpected = CONFIG.trafficSpeed * CONFIG.trafficSpeedMaxFactor;
  const slow = computeTrafficCarSpeed(CONFIG, () => 0);
  const fast = computeTrafficCarSpeed(CONFIG, () => 1);
  const mid = computeTrafficCarSpeed(CONFIG, () => 0.5);
  assertClose(slow, minExpected, 1e-6, 'min traffic car speed');
  assertClose(fast, maxExpected, 1e-6, 'max traffic car speed');
  assert(fast > mid && mid > slow, 'traffic speeds vary monotonically with rng');
});

test('verifyDebugPin validates configured PIN strictly and safely', () => {
  assert(verifyDebugPin(CONFIG.debugPin, CONFIG) === true, 'matching default debugPin passes');
  assert(verifyDebugPin(` ${CONFIG.debugPin} `, CONFIG) === true, 'whitespace-trimmed debugPin passes');
  assert(verifyDebugPin('0000', CONFIG) === false, 'wrong PIN fails');
  assert(verifyDebugPin('', CONFIG) === false, 'empty PIN fails');
  assert(verifyDebugPin(null, CONFIG) === false, 'null PIN fails');
  assert(verifyDebugPin(undefined, CONFIG) === false, 'undefined PIN fails');
  assert(verifyDebugPin('9876', { debugPin: '9876' }) === true, 'custom debugPin in CONFIG works');
  assert(verifyDebugPin('9876', { debugPin: '' }) === false, 'blank configured PIN denies access');
});

test('brake is locked on laps 1-2, unlocks on lap 3+, and slows distance/worldZ uniformly', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();
  assert(game.lap === 1 && game.isBrakeUnlocked === false, 'lap 1 brake locked');
  assert(game.setBraking(true) === false && game.isBrakeActive === false, 'cannot brake on lap 1');

  // Complete lap 1 -> continueNextLap() enters lap 2 (still locked)
  game.update(1, 258 * CONFIG.worldMetersPerDisplayKm);
  assert(game.state === 'ending', 'lap 1 finished');
  assert(game.continueNextLap() === true, 'enter lap 2');
  assert(game.lap === 2 && game.isBrakeUnlocked === false, 'lap 2 brake still locked');
  assert(game.setBraking(true) === false && game.isBrakeActive === false, 'cannot brake on lap 2');

  // Complete lap 2 -> advances to lap 3 and emits brake_unlock event
  game.consumeEvents();
  game.update(0.1, 258 * CONFIG.worldMetersPerDisplayKm);
  assert(game.lap === 3 && game.isBrakeUnlocked === true, 'lap 3 unlocks brake');
  const events = game.consumeEvents();
  assert(
    events.some((e) => e.type === 'brake_unlock' && e.lap === 3),
    'brake_unlock event emitted upon entering lap 3'
  );

  // Hold brake on lap 3: smooth deceleration to brakeSpeedFactor, worldZ and distance scale uniformly
  assert(game.setBraking(true) === true && game.isBrakeActive === true, 'brake engages on lap 3');
  for (let i = 0; i < 40; i++) {
    game.update(0.05);
  }
  const distBefore = game.distance;
  const worldBefore = game.worldZ;
  game.update(1.0);
  const deltaDist = game.distance - distBefore;
  const deltaWorld = game.worldZ - worldBefore;
  const expectedWorld = CONFIG.scrollSpeed * CONFIG.brakeSpeedFactor * 1.0;
  assertClose(deltaWorld, expectedWorld, 0.25, 'braking reduces world scroll speed to brakeSpeedFactor');
  assertClose(
    deltaDist,
    worldMetersToDisplayKm(deltaWorld, CONFIG),
    1e-6,
    'distance increment stays locked to unified worldMetersToDisplayKm scale while braking'
  );
  assert(
    CONFIG.scrollSpeed * CONFIG.brakeSpeedFactor < CONFIG.trafficSpeed * CONFIG.trafficSpeedMinFactor,
    'max braking speed is slower than slowest traffic car so player can open space'
  );

  // Release brake -> smoothly recovers to 1.0x speed
  assert(game.setBraking(false) === false && game.isBrakeActive === false, 'releasing brake clears active flag');
  for (let i = 0; i < 40; i++) {
    game.update(0.05);
  }
  const distRecBefore = game.distance;
  const worldRecBefore = game.worldZ;
  game.update(1.0);
  assertClose(game.worldZ - worldRecBefore, CONFIG.scrollSpeed, 0.25, 'speed recovers cleanly after release');
  assertClose(
    game.distance - distRecBefore,
    worldMetersToDisplayKm(CONFIG.scrollSpeed, CONFIG),
    1e-4,
    'distance speed recovers to 1.0x after release'
  );

  // Still unlocked on lap 4+, and cleared by debugStartAtLap / tryStop / reset
  game.debugStartAtLap(4);
  assert(game.lap === 4 && game.isBrakeUnlocked === true, 'brake remains unlocked on lap 4+');
  assert(game.setBraking(true) === true, 'brake engages on lap 4');
  game.reset('driving');
  assert(game.lap === 1 && game.isBrakeUnlocked === false && game.isBraking === false, 'reset restores lock and clears braking');
});

test('manual pause only allowed at non-GS facilities, freezes progression, and auto-pause protects resume', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  game.start();

  // Driving: manual pause forbidden, auto pause allowed
  assert(game.canManualPause === false, 'manual pause disabled while driving');
  assert(game.pause('manual') === false && game.state === 'driving', 'manual pause rejected while driving');

  // Helper to place a facility in front in the facility lane and stop
  const stopAtFacilityType = (type) => {
    const tpl = CONFIG.facilities.find((f) => f.type === type);
    const fac = {
      id: 900 + game.scheduledFacilities.length,
      ...tpl,
      worldZ: game.playerWorldZ + 20,
      visited: false,
      missed: false,
    };
    game.scheduledFacilities.unshift(fac);
    game.setPlayerLane(CONFIG.facilitySide ?? -1);
    assert(game.tryStop() === true, `stopped at ${type}`);
    game.completeFacilityEntry();
  };

  // GS (gas): manual pause forbidden
  stopAtFacilityType('gas');
  assert(game.state === 'stopped' && game.canManualPause === false, 'manual pause disabled during GS stop');
  assert(game.pause('manual') === false && game.state === 'stopped', 'manual pause rejected at GS');
  game.completeFacilityExit();

  // SA: manual pause allowed and freezes distance/gauges/timers completely
  stopAtFacilityType('sa');
  assert(game.state === 'stopped' && game.canManualPause === true, 'manual pause enabled during SA stop');
  assert(game.pause('manual') === true && game.state === 'paused', 'paused at SA');
  assert(game.pauseReason === 'manual' && game.pausedFromState === 'stopped', 'pause reason/origin tracked');

  const frozenDist = game.distance;
  const frozenWorld = game.worldZ;
  const frozenTimer = game.stopTimer;
  const frozenElapsed = game.elapsedSec;
  const frozenToilet = game.gauges.toilet;
  for (let i = 0; i < 10; i++) {
    game.update(0.5);
  }
  assert(
    game.distance === frozenDist &&
      game.worldZ === frozenWorld &&
      game.stopTimer === frozenTimer &&
      game.elapsedSec === frozenElapsed &&
      game.gauges.toilet === frozenToilet,
    'paused update does not advance distance, worldZ, timers, or gauges'
  );

  assert(game.resume() === true && game.state === 'stopped', 'resumes back to stopped');
  game.completeFacilityExit();
  assert(game.state === 'driving', 'returned to driving after exit');

  // Auto-pause while driving + safe slow resume
  assert(game.pause('auto') === true && game.state === 'paused', 'auto pause allowed while driving');
  assert(game.pauseReason === 'auto' && game.pausedFromState === 'driving', 'auto pause reason tracked');
  assert(game.resume() === true && game.state === 'driving', 'resumes to driving');
  assertClose(
    game.resumeSlowTimer,
    CONFIG.resumeSlowDurationSec,
    1e-6,
    'driving resume grants slow-speed protection timer'
  );
  assert(
    game.getResumeSpeedCeilingRatio() < 0.6,
    'initial resume ceiling is slowed below normal speed'
  );
});

test('serializeState and restoreState round-trip driving, facility-paused, stats, meibutsu, and reject corrupt data', () => {
  const src = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  src.start();
  src.distance = 62.5;
  src.worldZ = 6250;
  src.lap = 2;
  src.completedLaps = 1;
  src.goalReached = true;
  src.collisionCount = 3;
  src.stopCount = 4;
  src.missionClearCount = 2;
  src.gauges = { toilet: 48, hunger: 31, sleepy: 22, fuel: 55 };
  src.collectedMeibutsu.push({
    id: '4:0',
    order: 4,
    variantIndex: 0,
    lap: 1,
    city: '広島',
    prefecture: '広島県',
    landmark: '原爆ドーム',
    meibutsu: 'もみじ饅頭',
  });
  src._collectedMeibutsuKeys.add('4:0');

  // 1) Auto-paused while driving -> serialize -> JSON roundtrip -> restore
  assert(src.pause('auto') === true, 'auto pause before save');
  const drivingSnapshot = JSON.parse(JSON.stringify(src.serializeState()));
  assert(drivingSnapshot.summary.lap === 2 && drivingSnapshot.summary.distance === 62.5, 'summary fields present');

  const restoredDrive = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  assert(restoredDrive.restoreState(drivingSnapshot) === true, 'restore driving state succeeds');
  assert(restoredDrive.state === 'driving', 'restored into driving state');
  assertClose(restoredDrive.distance, 62.5, 1e-6, 'distance restored');
  assert(restoredDrive.lap === 2 && restoredDrive.completedLaps === 1, 'lap state restored');
  assert(restoredDrive.collisionCount === 3 && restoredDrive.stopCount === 4, 'stats restored');
  assert(restoredDrive.missionClearCount === 2, 'mission count restored');
  assertClose(restoredDrive.gauges.fuel, 55, 1e-6, 'gauges restored');
  assert(restoredDrive.collectedMeibutsu.length === 1 && restoredDrive._collectedMeibutsuKeys.has('4:0'), 'meibutsu restored');
  assert(restoredDrive.resumeSlowTimer > 0, 'restored driving run starts with slow protection');

  // 2) Manual pause during SA stop -> serialize -> restore into parked stopped state
  const sa = CONFIG.facilities.find((f) => f.type === 'sa');
  src.resume();
  src.scheduledFacilities.unshift({
    id: 77,
    ...sa,
    worldZ: src.playerWorldZ + 10,
    visited: false,
    missed: false,
  });
  src.setPlayerLane(CONFIG.facilitySide ?? -1);
  assert(src.tryStop() === true, 'enter SA');
  assert(src.pause('manual') === true, 'manual pause while entering/parked at SA');
  const facSnapshot = JSON.parse(JSON.stringify(src.serializeState()));

  const restoredFac = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  assert(restoredFac.restoreState(facSnapshot) === true, 'restore facility stop succeeds');
  assert(restoredFac.state === 'stopped' && restoredFac.stopPhase === 'parked', 'restored cleanly parked at facility');
  assert(restoredFac.stoppedFacility?.type === 'sa', 'restored facility type matches SA');
  assert(restoredFac.canManualPause === true, 'canManualPause still works after restore');

  // 3) Invalid snapshots rejected cleanly
  assert(restoredFac.restoreState(null) === false, 'null snapshot rejected');
  assert(restoredFac.restoreState({ version: 99, distance: 10, worldZ: 10, gauges: {} }) === false, 'bad version rejected');
});

test('buildShareText formats 1st-lap goal vs 2nd-lap mid-run gameover without false goal label', () => {
  // 1) 1st-lap goal reaching ending -> keeps 「札幌ゴール！」
  const lap1Goal = new DriveSurvivalGame(CONFIG, () => 0.5, ROUTE_JAPAN_DATA);
  lap1Goal.start();
  lap1Goal.update(1, 258 * CONFIG.worldMetersPerDisplayKm);
  assert(lap1Goal.state === 'ending' && lap1Goal.lap === 1, '1st lap reached ending');
  const endingSummary = lap1Goal.getResultSummary();
  assert(
    endingSummary.shareText.includes('距離：258.0km（札幌ゴール！）'),
    `1st lap goal shareText keeps Sapporo goal label, got:\n${endingSummary.shareText}`
  );

  // 2) Continue into 2nd lap (reverse) and trigger gameover near Shimonoseki -> 「1周完走・下関」 without 「ゴール！」
  assert(lap1Goal.continueNextLap() === true && lap1Goal.lap === 2, 'entered lap 2');
  // In reverse (total 258km), Shimonoseki is cumulativeDisplayKm=39 -> lapDisplayKm = 258 - 39 = 219
  lap1Goal.distance = 258 + 220;
  lap1Goal.update(0.1, 0);
  lap1Goal.state = 'gameover';
  lap1Goal.gameOverKey = 'fuel';
  const lap2Summary = lap1Goal.getResultSummary();
  assert(lap2Summary.route.reachedCity === '下関', `expected Shimonoseki, got ${lap2Summary.route.reachedCity}`);
  assert(
    lap2Summary.shareText.includes('距離：478.0km（1周完走・下関）') &&
      !lap2Summary.shareText.includes('ゴール！'),
    `2nd-lap mid-run shareText must show 1周完走・下関 without ゴール！, got:\n${lap2Summary.shareText}`
  );

  // 3) 3rd-lap mid-run (2 completed laps) -> 「2周完走・○○」
  const lap3Text = buildShareText('日本縦断制覇', 600.0, 'MSG', CONFIG, {
    lap: 3,
    completedLaps: 2,
    goalReached: true,
    reachedCity: '岡山',
    meibutsuCount: 5,
    totalMeibutsu: 60,
    missionClearCount: 3,
  });
  assert(
    lap3Text.includes('距離：600.0km（2周完走・岡山）') && !lap3Text.includes('ゴール！'),
    `3rd-lap shareText keeps 2周完走・岡山 format, got:\n${lap3Text}`
  );
});

print(`All ${passed} tests passed!`);
