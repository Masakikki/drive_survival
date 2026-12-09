import { CONFIG, curveOffsetAt, curveHeadingAt } from '../js/config.js';
import {
  DriveSurvivalGame,
  evaluateTitleAndMessage,
  buildShareText,
} from '../js/game.js';
import { JapanRoute } from '../js/route.js';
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

test('JapanRoute loads route-japan.json with 20 checkpoints and 100:1 scale', () => {
  const route = new JapanRoute(routeData);
  assert(route.totalCheckpoints === 20, '20 checkpoints loaded');
  assert(route.realKmPerGameKm === 100, '100 real km per game km');
  assertClose(route.goalGameKm, 25.8, 1e-6, 'Sapporo goal at 25.8 game km');

  const atZero = route.getProgress(0);
  assert(atZero.currentCheckpoint.city === '鹿児島', 'starts in Kagoshima');
  assert(atZero.nextCheckpoint.city === '熊本', 'next city is Kumamoto');
  assert(atZero.realKmToNext === 170, '170 real km to Kumamoto');

  const beforeFukushima = route.getProgress(16.9); // 1690 real km (50km before Fukushima 1740)
  assert(
    route.formatDistanceBoard(beforeFukushima) === '福島まで あと50km',
    'distance board formats remaining real km to Fukushima'
  );
  const beforeSendai = route.getProgress(17.5); // 1750 real km (60km before Sendai 1810)
  assert(
    route.formatDistanceBoard(beforeSendai) === '仙台まで あと60km',
    'distance board formats remaining real km to Sendai'
  );
});

test('prefecture_enter fires on border crossing without duplicate in same prefecture', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, routeData);
  game.start();
  game.consumeEvents();

  // Advance to Kumamoto (1.75 game km = 175 real km)
  game.distance = 1.7;
  game.update(0.05, CONFIG.scrollSpeed * 0.05);
  let events = game.consumeEvents();
  const prefEvents = events.filter((e) => e.type === 'prefecture_enter');
  assert(prefEvents.length === 1 && prefEvents[0].prefecture === '熊本県', 'Kumamoto border crossed');

  // Advance from Hakodate (23.3km, Hokkaido) to Sapporo (25.8km, Hokkaido)
  game.distance = 23.3;
  game.update(0.01, 0);
  game.consumeEvents();
  game.distance = 25.85;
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

test('Tsugaru Strait Ferry section detected strictly between Aomori and Hakodate', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, routeData);
  game.start();

  game.distance = 21.8; // Before Aomori (2190km)
  game.update(0.01, 0);
  assert(game.inFerrySection === false, 'not in ferry before Aomori');

  game.distance = 22.0; // Aomori -> Hakodate ferry section (2190..2330km)
  game.update(0.01, 0);
  assert(game.inFerrySection === true, 'in ferry section after Aomori');
  let events = game.consumeEvents();
  assert(events.some((e) => e.type === 'ferry_enter'), 'emits ferry_enter event');

  game.distance = 23.35; // Arrived in Hakodate
  game.update(0.01, 0);
  assert(game.inFerrySection === false, 'exited ferry section in Hakodate');
  events = game.consumeEvents();
  assert(events.some((e) => e.type === 'ferry_exit'), 'emits ferry_exit event');
});

test('meibutsu is collected only on SA/PA stops in current region and not duplicated', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5, routeData);
  game.start();
  game.setPlayerLane(1);

  // Move game to Hiroshima region (570 real km = 5.7 game km)
  game.distance = 5.8;
  game.update(0.01, 0);
  game.consumeEvents();

  // Force next scheduled facility to conv first, then sa, then sa again
  const pz = game.playerWorldZ;
  game.scheduledFacilities = [
    { ...CONFIG.facilities[1], id: 901, worldZ: pz + 10, visited: false, missed: false }, // conv
    { ...CONFIG.facilities[0], id: 902, worldZ: pz + 20, visited: false, missed: false }, // sa
    { ...CONFIG.facilities[3], id: 903, worldZ: pz + 30, visited: false, missed: false }, // pa
  ];

  // Stopping at conv should NOT award meibutsu
  assert(game.tryStop() === true, 'stopped at conv');
  assert(game.collectedMeibutsu.length === 0, 'conv does not award meibutsu');
  game.completeFacilityExit();

  // Stopping at SA awards Hiroshima's もみじ饅頭
  assert(game.tryStop() === true, 'stopped at SA');
  assert(game.collectedMeibutsu.length === 1, 'SA awards meibutsu');
  assert(game.collectedMeibutsu[0].meibutsu === 'もみじ饅頭', 'collected local Hiroshima meibutsu');
  assert(
    game.consumeEvents().some((e) => e.type === 'meibutsu_collect'),
    'emits meibutsu_collect event'
  );
  game.completeFacilityExit();

  // Stopping at PA in the SAME region does not double-count
  assert(game.tryStop() === true, 'stopped at PA');
  assert(game.collectedMeibutsu.length === 1, 'no duplicate meibutsu in same checkpoint');
});

test('goalReached grants Priority 0 title and result/share reflect location and meibutsu', () => {
  const goalOverridesAll = evaluateTitleAndMessage({
    distance: 105.0,
    collisionCount: 0,
    stopCount: 10,
    gameOverKey: 'fuel',
    goalReached: true,
  });
  assert(
    goalOverridesAll.title === '日本縦断制覇',
    'goal title overrides無傷ドライバー and 休憩の達人'
  );

  // Mid-route Hiroshima result
  const midGame = new DriveSurvivalGame(CONFIG, () => 0.5, routeData);
  midGame.start();
  midGame.distance = 5.7;
  midGame.gauges.fuel = 99.9;
  midGame.collectedMeibutsu.push({
    order: 4,
    city: '広島',
    prefecture: '広島県',
    landmark: '原爆ドーム',
    meibutsu: 'もみじ饅頭',
  });
  midGame.update(1.0, 0);
  const midSummary = midGame.getResultSummary();
  assert(
    midSummary.route.locationText === '広島で力尽きた…（縦断まであと2010km）',
    `expected Hiroshima location summary, got: ${midSummary.route.locationText}`
  );
  assert(
    midSummary.shareText.includes('到達：広島') &&
      midSummary.shareText.includes('名物：1/20個'),
    'shareText includes reached city and meibutsu count'
  );

  // Goal reached result
  const goalGame = new DriveSurvivalGame(CONFIG, () => 0.5, routeData);
  goalGame.start();
  goalGame.distance = 26.0;
  goalGame.update(0.05, 0);
  goalGame.state = 'gameover';
  goalGame.gameOverKey = 'sleepy';
  const goalSummary = goalGame.getResultSummary();
  assert(goalSummary.title === '日本縦断制覇', 'goal game gets 日本縦断制覇');
  assert(
    goalSummary.shareText.includes('札幌ゴール！') &&
      goalSummary.shareText.includes('称号：日本縦断制覇'),
    'goal shareText includes Sapporo goal and special title'
  );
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

print(`All ${passed} tests passed!`);
