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
    throw new Error(`Assertion failed (${msg}): expected ${expected} ± ${eps}, got ${actual}`);
  }
}

function test(name, fn) {
  fn();
  passed += 1;
  print(`PASS: ${name}`);
}

test('initial state and gauge progression with distance ramp', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  assert(game.state === 'driving', 'starts in driving state');
  assert(game.distance === 0, 'starts at 0 distance');
  assert(game.facility === null, 'no stoppable facility at t=0');
  assert(game.approachingFacility !== null, 'first facility scheduled ahead');

  game.update(1.0);
  assertClose(game.distance, CONFIG.speedKmPerSec, 1e-6, 'distance advances');
  assert(game.gauges.toilet > 0, 'toilet gauge rises');
  assert(game.gauges.fuel > 0, 'fuel gauge rises');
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

  // Move right before stoppable window
  const distBeforeWindow = first.worldZ - (CONFIG.facilityStopStartDist + 5);
  game.update(0.1, distBeforeWindow);
  assert(game.approachingFacility?.id === first.id, 'facility is approaching');
  assert(game.facility === null, 'not yet stoppable');
  assert(game.tryStop() === false, 'cannot stop before stoppable range');

  // Enter stoppable window
  game.update(0.1, 10);
  assert(game.facility?.id === first.id, 'facility enters stoppable range');
  assert(game.facilityTimer > 0, 'facilityTimer positive while stoppable');

  // Pass past facilityStopEndDist without stopping
  const spanRemaining = (first.worldZ - game.worldZ) - CONFIG.facilityStopEndDist + 5;
  game.update(0.1, spanRemaining);
  assert(game.facility === null, 'facility no longer stoppable after passing');
});

test('tryStop recovers gauges, pauses distance for stopDurationSec, and prevents double-stop', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.0);
  const first = game.scheduledFacilities[0];
  game.update(0.1, first.worldZ - CONFIG.facilityStopStartDist + 10);
  assert(game.facility !== null, 'facility available');

  // Set high gauges
  game.gauges = { toilet: 85, hunger: 80, sleepy: 75, fuel: 90 };
  const prevDist = game.distance;
  const expected = {};
  for (const k of Object.keys(game.gauges)) {
    expected[k] = Math.max(0, game.gauges[k] - (first.recover[k] || 0));
  }

  assert(game.tryStop() === true, 'tryStop succeeds');
  assert(game.state === 'stopped', 'enters stopped state');
  assert(game.tryStop() === false, 'cannot double-stop');
  for (const k of Object.keys(game.gauges)) {
    assertClose(game.gauges[k], expected[k], 1e-6, `recovered ${k}`);
  }

  // Advance inside stop duration: distance should not grow
  game.update(1.5, 0);
  assert(game.state === 'stopped', 'still stopped at 1.5s');
  assertClose(game.distance, prevDist, 1e-6, 'distance does not advance while stopped');

  // Finish stop duration
  game.update(1.6, 0);
  assert(game.state === 'driving', 'resumes driving after stopDurationSec');
  assert(game.facility === null, 'visited facility cannot be re-entered');
});

test('applyCollision adds penalty, clamps at 100, and triggers gameover', () => {
  const game = new DriveSurvivalGame(CONFIG, () => 0.5);
  game.gauges = { toilet: 10, hunger: 20, sleepy: 30, fuel: 96 };
  game.applyCollision();
  assertClose(game.gauges.toilet, 10 + CONFIG.collisionGaugePenalty, 1e-6, 'toilet penalty');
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
    assert(facs[i].type !== facs[i - 1].type, 'no consecutive identical facility types');
  }

  game.gauges.toilet = 80;
  game.collisionCount = 3;
  game.reset();
  assert(game.distance === 0 && game.worldZ === 0, 'distance & worldZ reset');
  assert(game.state === 'driving' && game.collisionCount === 0, 'state & collisionCount reset');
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
