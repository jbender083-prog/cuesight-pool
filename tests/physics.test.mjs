import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeHomography,
  invertMatrix3,
  applyHomography,
  isConvexQuad,
  isPointInQuad,
} from '../src/homography.js';
import {
  TABLE_SPECS,
  getPockets,
  solveDirectShot,
  solveBankShots,
  solveKickShots,
  simulateCueBallPath,
  findBestShots,
  describeOverlap,
  describeSpin,
} from '../src/physics.js';
import {
  rgbToHsv,
  FELT_PRESETS,
  detectBallsInFrame,
  estimateFeltQuad,
  BallTracker,
} from '../src/vision.js';
import {
  reorderQuaternion,
  computeGravityAnchoredRoll,
} from '../src/wrist.js';

test('homography maps corners accurately and rejects degenerate quads', () => {
  const src = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 1 },
    { x: 0, y: 1 },
  ];
  const dst = [
    { x: 140, y: 100 },
    { x: 460, y: 100 },
    { x: 540, y: 420 },
    { x: 60, y: 420 },
  ];
  assert.equal(isConvexQuad(dst), true);
  assert.equal(isPointInQuad({ x: 300, y: 260 }, dst), true);
  assert.equal(isPointInQuad({ x: 10, y: 10 }, dst), false);

  const H = computeHomography(src, dst);
  assert.ok(H);
  const Hinv = invertMatrix3(H);
  assert.ok(Hinv);

  for (let i = 0; i < 4; i++) {
    const p = applyHomography(H, src[i].x, src[i].y);
    assert.ok(Math.abs(p.x - dst[i].x) < 1e-4);
    assert.ok(Math.abs(p.y - dst[i].y) < 1e-4);
    const back = applyHomography(Hinv, p.x, p.y);
    assert.ok(Math.abs(back.x - src[i].x) < 1e-4);
    assert.ok(Math.abs(back.y - src[i].y) < 1e-4);
  }

  // Self-intersecting / bowtie quad must be rejected
  const bowtie = [
    { x: 0, y: 0 },
    { x: 100, y: 100 },
    { x: 100, y: 0 },
    { x: 0, y: 100 },
  ];
  assert.equal(isConvexQuad(bowtie), false);

  // Collinear points must return null homography
  const col = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 2 },
    { x: 3, y: 3 },
  ];
  assert.equal(computeHomography(col, dst), null);
});

test('direct shot solver computes straight shot, ghost ball, and obstruction', () => {
  const spec = TABLE_SPECS['8ft'];
  const pockets = getPockets(spec.L, spec.W, spec);
  const tr = pockets.find((p) => p.id === 'TR');

  const cue = { id: 'cue', number: 0, isCue: true, x: 1.0, y: 0.5 };
  const target = { id: 'b1', number: 1, isCue: false, x: 1.5, y: 0.25 };
  const shot = solveDirectShot({ cue, target, pocket: tr, balls: [cue, target], tableSpec: spec });

  assert.ok(shot);
  assert.equal(shot.blocked, false);
  assert.ok(shot.cutDeg < 6, `Expected near-straight cut, got ${shot.cutDeg}`);
  assert.equal(shot.overlapLabel, 'FULL BALL');
  assert.ok(shot.score > 75);

  // Add a blocking ball on cue->ghost path
  const blocker = { id: 'b8', number: 8, isCue: false, x: 1.25, y: 0.375 };
  const blockedShot = solveDirectShot({ cue, target, pocket: tr, balls: [cue, target, blocker], tableSpec: spec });
  assert.equal(blockedShot.cueBlocked, true);
  assert.equal(blockedShot.blocked, true);
});

test('bank and kick shot solvers find valid 1-rail paths', () => {
  const spec = TABLE_SPECS['8ft'];
  const pockets = getPockets(spec.L, spec.W, spec);
  const tm = pockets.find((p) => p.id === 'TM');
  const tr = pockets.find((p) => p.id === 'TR');

  const cue = { id: 'cue', number: 0, isCue: true, x: 0.85, y: 0.16 };
  const target = { id: 'b3', number: 3, isCue: false, x: 1.15, y: 0.42 };
  const banks = solveBankShots({ cue, target, pocket: tr, balls: [cue, target], tableSpec: spec });
  assert.ok(banks.some((b) => b.rail === 'Bottom Rail' && !b.blocked), `Expected clear Bottom Rail bank, got: ${JSON.stringify(banks.map((b) => ({ rail: b.rail, blocked: b.blocked, bp: b.bouncePoint })))}`);

  // Straight-across bank directly through BM pocket mouth must be rejected
  const intoPocketMouth = solveBankShots({
    cue: { id: 'cue', number: 0, isCue: true, x: 0.95, y: 0.15 },
    target: { id: 'b3', number: 3, isCue: false, x: 1.0, y: 0.42 },
    pocket: tm,
    balls: [{ id: 'cue', number: 0, isCue: true, x: 0.95, y: 0.15 }, { id: 'b3', number: 3, isCue: false, x: 1.0, y: 0.42 }],
    tableSpec: spec,
  });
  assert.equal(intoPocketMouth.some((b) => b.rail === 'Bottom Rail'), false);

  // Blocked direct shot with clean kick option
  const kCue = { id: 'cue', number: 0, isCue: true, x: 0.45, y: 0.50 };
  const kBlocker = { id: 'b8', number: 8, isCue: false, x: 0.95, y: 0.50 };
  const kTarget = { id: 'b6', number: 6, isCue: false, x: 1.55, y: 0.25 };
  const kicks = solveKickShots({ cue: kCue, target: kTarget, pocket: tr, balls: [kCue, kBlocker, kTarget], tableSpec: spec });
  assert.ok(kicks.some((k) => !k.blocked && k.bouncePoint));
});

test('simulateCueBallPath distinguishes stun, follow, draw, and detects scratch', () => {
  const spec = TABLE_SPECS['8ft'];
  const ghost = { x: 1.0, y: 0.5 };
  const cueDir = { x: 1, y: 0 };
  const objDir = { x: 1, y: 0 };

  const stun = simulateCueBallPath({ ghost, cueDir, objDir, cutDeg: 0, spinX: 0, spinY: 0, tableSpec: spec });
  assert.equal(stun.stopAtGhost, true);
  assert.equal(stun.points.length, 1);

  const follow = simulateCueBallPath({ ghost, cueDir, objDir, cutDeg: 0, spinX: 0, spinY: 0.8, tableSpec: spec });
  assert.ok(follow.points[follow.points.length - 1].x > ghost.x + 0.2);

  const draw = simulateCueBallPath({ ghost, cueDir, objDir, cutDeg: 0, spinX: 0, spinY: -0.8, tableSpec: spec });
  assert.ok(draw.points[draw.points.length - 1].x < ghost.x - 0.2);

  // Straight follow into right corner pocket triggers scratch
  const scratchPath = simulateCueBallPath({
    ghost: { x: 1.82, y: 0.10 },
    cueDir: { x: 0.9, y: -0.44 },
    objDir: { x: 0.9, y: -0.44 },
    cutDeg: 0,
    spinX: 0,
    spinY: 0.9,
    tableSpec: spec,
  });
  assert.ok(scratchPath.scratchPocket);
  assert.equal(scratchPath.scratchPocket.id, 'TR');
});

test('findBestShots ranks clean direct shot above blocked shots', () => {
  const spec = TABLE_SPECS['8ft'];
  const cue = { id: 'cue', number: 0, isCue: true, x: 0.5, y: 0.5 };
  const easy = { id: 'b1', number: 1, isCue: false, x: 1.75, y: 0.14 };
  const hard = { id: 'b2', number: 2, isCue: false, x: 0.9, y: 0.85 };
  const shots = findBestShots({ cue, balls: [cue, easy, hard], tableSpec: spec });
  assert.ok(shots.length > 0);
  assert.equal(shots[0].blocked, false);
  assert.ok(shots[0].score >= shots[shots.length - 1].score);
});

test('overlap and spin label formatting', () => {
  assert.equal(describeOverlap(0, 'center').label, 'FULL BALL');
  assert.equal(describeOverlap(15, 'left').label, '¾ BALL L');
  assert.equal(describeOverlap(30, 'right').label, '½ BALL R');
  assert.equal(describeOverlap(49, 'right').label, '¼ BALL R');
  assert.equal(describeSpin(0, 0), 'STUN · CENTER');
  assert.equal(describeSpin(0, 0.8), 'FOLLOW');
  assert.equal(describeSpin(-0.7, -0.7), 'DRAW + L');
});

test('vision detects felt quad, cue ball, and object ball in synthetic frame', () => {
  const width = 200;
  const height = 120;
  const data = new Uint8ClampedArray(width * height * 4);

  const setPx = (x, y, r, g, b) => {
    const i = (y * width + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };

  // Fill dark border, green felt inside [20..180, 15..105]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= 20 && x <= 180 && y >= 15 && y <= 105) {
        setPx(x, y, 22, 118, 66);
      } else {
        setPx(x, y, 12, 12, 12);
      }
    }
  }

  // Draw white cue ball at (65, 60) radius 5
  const drawCircle = (cx, cy, r, cr, cg, cb) => {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r ** 2) setPx(x, y, cr, cg, cb);
      }
    }
  };
  drawCircle(65, 60, 5, 248, 250, 252);
  drawCircle(130, 50, 5, 235, 52, 48); // Red object ball

  const frame = { data, width, height };
  const greenHsv = rgbToHsv(22, 118, 66);
  assert.ok(greenHsv.h > 100 && greenHsv.h < 165);

  const feltQuad = estimateFeltQuad(frame, FELT_PRESETS.green);
  assert.ok(feltQuad);
  assert.ok(isConvexQuad(feltQuad));

  const balls = detectBallsInFrame(frame, { quad: feltQuad, feltRange: FELT_PRESETS.green, tableSpec: TABLE_SPECS['8ft'] });
  assert.equal(balls.length, 2);
  const cue = balls.find((b) => b.isCue);
  const obj = balls.find((b) => !b.isCue);
  assert.ok(cue && obj);
  assert.ok(cue.x < obj.x);

  const tracker = new BallTracker();
  const s1 = tracker.update(balls);
  assert.equal(s1.length, 2);
});

test('wrist quaternion reorder and gravity-anchored roll computation', () => {
  // Identity quaternion in wxyz vs xyzw
  assert.deepEqual(reorderQuaternion([1, 0, 0, 0], 'wxyz'), [0, 0, 0, 1]);
  assert.deepEqual(reorderQuaternion([0, 0, 0, 1], 'xyzw'), [0, 0, 0, 1]);

  // 45° roll around forearm +Y axis: q = [0, sin(22.5°), 0, cos(22.5°)]
  const half = (45 * Math.PI) / 360;
  const qIdentity = [0, 0, 0, 1];
  const qRolled = [0, Math.sin(half), 0, Math.cos(half)];

  const r0 = computeGravityAnchoredRoll(qIdentity);
  const r1 = computeGravityAnchoredRoll(qRolled);
  assert.ok(r0.confidence > 0.9);
  const deltaDeg = ((r1.angleRad - r0.angleRad) * 180) / Math.PI;
  assert.ok(Math.abs(Math.abs(deltaDeg) - 45) < 1.5, `Expected ~45° roll, got ${deltaDeg}`);
});
