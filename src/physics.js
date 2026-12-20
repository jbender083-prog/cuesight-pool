/**
 * Deterministic pool table physics, shot solvers (Direct, 1-Rail Bank, 1-Rail Kick),
 * cue-ball post-impact spin trajectory simulation, and shot ranking.
 *
 * Normalized table coordinates: x in [0, L=2.0], y in [0, W=1.0].
 * Origin (0,0) is top-left pocket cushion intersection.
 */

export const TABLE_LENGTH = 2.0;
export const TABLE_WIDTH = 1.0;

export const TABLE_SPECS = {
  '7ft': { id: '7ft', label: '7ft Bar', L: TABLE_LENGTH, W: TABLE_WIDTH, ballRadius: 0.0288, pocketRadius: 0.068, sidePocketRadius: 0.062 },
  '8ft': { id: '8ft', label: '8ft Home', L: TABLE_LENGTH, W: TABLE_WIDTH, ballRadius: 0.0256, pocketRadius: 0.062, sidePocketRadius: 0.056 },
  '9ft': { id: '9ft', label: '9ft Pro', L: TABLE_LENGTH, W: TABLE_WIDTH, ballRadius: 0.0225, pocketRadius: 0.056, sidePocketRadius: 0.050 },
};

export const BALL_COLORS = {
  cue: '#F8FAFC',
  1: '#FACC15',
  2: '#2563EB',
  3: '#EF4444',
  4: '#EC4899',
  5: '#F97316',
  6: '#16A34A',
  7: '#991B1B',
  8: '#1E293B',
  9: '#EAB308',
  10: '#3B82F6',
  11: '#DC2626',
  12: '#F472B6',
  13: '#EA580C',
  14: '#15803D',
  15: '#7F1D1D',
};

export const DEFAULT_DEMO_SCENARIOS = [
  {
    name: 'Classic Cut & Bank',
    balls: [
      { id: 'cue', number: 0, isCue: true, x: 0.56, y: 0.64, color: BALL_COLORS.cue },
      { id: 'b3', number: 3, isCue: false, x: 1.24, y: 0.36, color: BALL_COLORS[3] },
      { id: 'b1', number: 1, isCue: false, x: 1.56, y: 0.24, color: BALL_COLORS[1] },
      { id: 'b2', number: 2, isCue: false, x: 0.98, y: 0.26, color: BALL_COLORS[2] },
      { id: 'b5', number: 5, isCue: false, x: 1.46, y: 0.72, color: BALL_COLORS[5] },
      { id: 'b8', number: 8, isCue: false, x: 1.02, y: 0.78, color: BALL_COLORS[8] },
    ],
  },
  {
    name: 'Blocked Kick Setup',
    balls: [
      { id: 'cue', number: 0, isCue: true, x: 0.44, y: 0.50, color: BALL_COLORS.cue },
      { id: 'b8', number: 8, isCue: false, x: 0.96, y: 0.50, color: BALL_COLORS[8] },
      { id: 'b6', number: 6, isCue: false, x: 1.44, y: 0.46, color: BALL_COLORS[6] },
      { id: 'b1', number: 1, isCue: false, x: 1.62, y: 0.22, color: BALL_COLORS[1] },
      { id: 'b2', number: 2, isCue: false, x: 1.05, y: 0.21, color: BALL_COLORS[2] },
      { id: 'b7', number: 7, isCue: false, x: 1.32, y: 0.80, color: BALL_COLORS[7] },
    ],
  },
  {
    name: 'Multi-Ball Runout',
    balls: [
      { id: 'cue', number: 0, isCue: true, x: 0.36, y: 0.76, color: BALL_COLORS.cue },
      { id: 'b2', number: 2, isCue: false, x: 0.78, y: 0.48, color: BALL_COLORS[2] },
      { id: 'b3', number: 3, isCue: false, x: 1.15, y: 0.62, color: BALL_COLORS[3] },
      { id: 'b5', number: 5, isCue: false, x: 1.54, y: 0.36, color: BALL_COLORS[5] },
      { id: 'b1', number: 1, isCue: false, x: 1.72, y: 0.78, color: BALL_COLORS[1] },
      { id: 'b6', number: 6, isCue: false, x: 1.00, y: 0.20, color: BALL_COLORS[6] },
      { id: 'b8', number: 8, isCue: false, x: 1.38, y: 0.19, color: BALL_COLORS[8] },
    ],
  },
];

export function cloneBalls(balls) {
  return balls.map((b) => ({ ...b }));
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function vecSub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function vecAdd(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function vecScale(v, s) {
  return { x: v.x * s, y: v.y * s };
}

export function vecDot(a, b) {
  return a.x * b.x + a.y * b.y;
}

export function vecLen(v) {
  return Math.hypot(v.x, v.y);
}

export function vecNorm(v) {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-9 || !Number.isFinite(len)) return null;
  return { x: v.x / len, y: v.y / len };
}

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function getPockets(L = TABLE_LENGTH, W = TABLE_WIDTH, tableSpec = TABLE_SPECS['8ft']) {
  const rc = tableSpec ? tableSpec.pocketRadius : 0.062;
  const rs = tableSpec ? tableSpec.sidePocketRadius : 0.056;
  const insetCorner = 0.012;
  const insetSide = 0.010;
  return [
    { id: 'TL', label: 'Top-Left', x: 0, y: 0, aimX: insetCorner, aimY: insetCorner, r: rc, type: 'corner' },
    { id: 'TM', label: 'Top-Side', x: L / 2, y: 0, aimX: L / 2, aimY: insetSide, r: rs, type: 'side' },
    { id: 'TR', label: 'Top-Right', x: L, y: 0, aimX: L - insetCorner, aimY: insetCorner, r: rc, type: 'corner' },
    { id: 'BL', label: 'Bottom-Left', x: 0, y: W, aimX: insetCorner, aimY: W - insetCorner, r: rc, type: 'corner' },
    { id: 'BM', label: 'Bottom-Side', x: L / 2, y: W, aimX: L / 2, aimY: W - insetSide, r: rs, type: 'side' },
    { id: 'BR', label: 'Bottom-Right', x: L, y: W, aimX: L - insetCorner, aimY: W - insetCorner, r: rc, type: 'corner' },
  ];
}

/**
 * Shortest distance from point p to line segment ab, and closest parameter t in [0,1].
 */
export function pointToSegmentDist(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-12) {
    return { d: Math.hypot(p.x - a.x, p.y - a.y), t: 0, cx: a.x, cy: a.y };
  }
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq, 0, 1);
  const cx = a.x + t * vx;
  const cy = a.y + t * vy;
  return { d: Math.hypot(p.x - cx, p.y - cy), t, cx, cy };
}

/**
 * Check if any ball (excluding ignoreIds) blocks segment a -> b with center-to-center clearance.
 * Returns the blocking ball or null.
 */
export function segmentBallObstacle(a, b, balls, ignoreIds, clearance) {
  const ignore = ignoreIds instanceof Set ? ignoreIds : new Set(ignoreIds || []);
  let closestBlock = null;
  let closestT = Infinity;

  for (const ball of balls) {
    if (ignore.has(ball.id)) continue;
    const { d, t } = pointToSegmentDist(ball, a, b);
    if (t > 0.001 && t < 0.999 && d < clearance) {
      if (t < closestT) {
        closestT = t;
        closestBlock = { ball, dist: d, t };
      }
    }
  }
  return closestBlock;
}

/**
 * Format fractional overlap from cut angle (degrees) into plain pool terminology.
 */
export function describeOverlap(cutDeg, side) {
  const rad = (clamp(cutDeg, 0, 90) * Math.PI) / 180;
  // Exact pool ball projected overlap: center offset is 2R*sin(theta), so overlap = 1 - sin(theta)
  const overlap = clamp(1 - Math.sin(rad), 0, 1);
  const sideTag = side === 'center' ? '' : side === 'left' ? ' L' : ' R';

  let label = 'THIN';
  if (cutDeg < 5) label = 'FULL';
  else if (overlap >= 0.84) label = '⅞ BALL';
  else if (overlap >= 0.64) label = '¾ BALL';
  else if (overlap >= 0.39) label = '½ BALL';
  else if (overlap >= 0.19) label = '¼ BALL';
  else if (overlap >= 0.08) label = 'THIN CUT';
  else label = 'RAZOR';

  return {
    overlap,
    label: cutDeg < 5 ? 'FULL BALL' : `${label}${sideTag}`,
  };
}

/**
 * Determine which side of the object ball the cue ball strikes relative to the cue->target line.
 */
function getCutSide(cueDir, objDir) {
  const crossZ = cueDir.x * objDir.y - cueDir.y * objDir.x;
  if (Math.abs(crossZ) < 0.025) return 'center';
  // In screen/table coords (y down): positive cross means object goes right of cue line, so aim left of object center.
  return crossZ > 0 ? 'left' : 'right';
}

function isGhostInBounds(g, R, L, W, eps = 0.008) {
  return g.x >= R - eps && g.x <= L - R + eps && g.y >= R - eps && g.y <= W - R + eps;
}

/**
 * Check if a bounce point lies near a pocket mouth rather than playable cushion.
 */
function isNearPocketMouth(pt, pockets, margin = 0.078) {
  for (const p of pockets) {
    if (dist(pt, p) < Math.max(p.r + 0.015, margin)) {
      return true;
    }
  }
  return false;
}

/**
 * Solve a direct shot: Cue -> Ghost -> Target -> Pocket.
 */
export function solveDirectShot({ cue, target, pocket, balls, tableSpec = TABLE_SPECS['8ft'] }) {
  if (!cue || !target || !pocket || cue.id === target.id) return null;
  const { L, W, ballRadius: R } = tableSpec;
  const aimPt = { x: pocket.aimX ?? pocket.x, y: pocket.aimY ?? pocket.y };
  const objDir = vecNorm(vecSub(aimPt, target));
  if (!objDir) return null;

  const ghost = vecSub(target, vecScale(objDir, 2 * R));
  const cueToGhost = vecSub(ghost, cue);
  const cueDist = vecLen(cueToGhost);
  const cueDir = vecNorm(cueToGhost);
  if (!cueDir || cueDist < 1e-4) return null;

  const dot = clamp(vecDot(cueDir, objDir), -1, 1);
  const cutDeg = (Math.acos(dot) * 180) / Math.PI;
  const objDist = dist(target, aimPt);
  const side = getCutSide(cueDir, objDir);
  const { overlap, label: overlapLabel } = describeOverlap(cutDeg, side);

  const clearance = 1.98 * R;
  const cueBlock = segmentBallObstacle(cue, ghost, balls, [cue.id, target.id], clearance);
  const objBlock = segmentBallObstacle(target, aimPt, balls, [cue.id, target.id], clearance);
  const ghostOutOfBounds = !isGhostInBounds(ghost, R, L, W);

  const impossibleCut = cutDeg >= 82;
  const blocked = Boolean(cueBlock || objBlock || ghostOutOfBounds || impossibleCut);

  // Scoring 0..100 favoring straighter, shorter, unobstructed shots
  const cutScore = Math.max(0, 1 - cutDeg / 80);
  const cueDistScore = Math.max(0, 1 - cueDist / 2.2);
  const objDistScore = Math.max(0, 1 - objDist / 2.2);
  const pocketBonus = pocket.type === 'corner' ? 1.0 : (Math.abs(objDir.y) > 0.45 ? 0.94 : 0.62);

  let score = (52 * cutScore + 20 * cueDistScore + 28 * objDistScore) * pocketBonus;
  if (cueDist < 2 * R) score -= 40;
  if (blocked) score = Math.min(score * 0.25, 24);
  score = Math.round(clamp(score, 0, 100));

  return {
    type: 'direct',
    label: 'DIRECT',
    targetId: target.id,
    targetNumber: target.number,
    targetColor: target.color,
    pocketId: pocket.id,
    pocketLabel: pocket.label,
    pocket: aimPt,
    cueStart: { x: cue.x, y: cue.y },
    targetStart: { x: target.x, y: target.y },
    ghost,
    cueDir,
    objDir,
    cuePathToGhost: [{ x: cue.x, y: cue.y }, ghost],
    objPathToPocket: [{ x: target.x, y: target.y }, aimPt],
    bouncePoint: null,
    rail: null,
    cutDeg,
    side,
    overlap,
    overlapLabel,
    cueDist,
    objDist,
    cueBlocked: Boolean(cueBlock),
    objBlocked: Boolean(objBlock),
    blockingBallId: cueBlock?.ball?.id || objBlock?.ball?.id || null,
    ghostOutOfBounds,
    impossibleCut,
    blocked,
    score,
  };
}

function getRailDefs(R, L, W) {
  return [
    { id: 'top', label: 'Top Rail', axis: 'y', value: R, normal: { x: 0, y: 1 } },
    { id: 'bottom', label: 'Bottom Rail', axis: 'y', value: W - R, normal: { x: 0, y: -1 } },
    { id: 'left', label: 'Left Rail', axis: 'x', value: R, normal: { x: 1, y: 0 } },
    { id: 'right', label: 'Right Rail', axis: 'x', value: L - R, normal: { x: -1, y: 0 } },
  ];
}

function mirrorAcrossRail(pt, rail) {
  if (rail.axis === 'y') {
    return { x: pt.x, y: 2 * rail.value - pt.y };
  }
  return { x: 2 * rail.value - pt.x, y: pt.y };
}

function intersectSegmentWithRail(a, b, rail) {
  if (rail.axis === 'y') {
    const dy = b.y - a.y;
    if (Math.abs(dy) < 1e-9) return null;
    const t = (rail.value - a.y) / dy;
    if (t <= 0.01 || t >= 0.99) return null;
    return { x: a.x + t * (b.x - a.x), y: rail.value, t };
  } else {
    const dx = b.x - a.x;
    if (Math.abs(dx) < 1e-9) return null;
    const t = (rail.value - a.x) / dx;
    if (t <= 0.01 || t >= 0.99) return null;
    return { x: rail.value, y: a.y + t * (b.y - a.y), t };
  }
}

/**
 * Solve all 1-rail bank shots (object ball hits one cushion before pocket).
 */
export function solveBankShots({ cue, target, pocket, balls, tableSpec = TABLE_SPECS['8ft'] }) {
  if (!cue || !target || !pocket || cue.id === target.id) return [];
  const { L, W, ballRadius: R } = tableSpec;
  const pockets = getPockets(L, W, tableSpec);
  const aimPt = { x: pocket.aimX ?? pocket.x, y: pocket.aimY ?? pocket.y };
  const rails = getRailDefs(R, L, W);
  const clearance = 1.98 * R;
  const results = [];

  for (const rail of rails) {
    // Do not try to bank off the rail that the pocket sits right on unless traveling across table
    if (rail.axis === 'y' && Math.abs(aimPt.y - rail.value) < 0.05) continue;
    if (rail.axis === 'x' && Math.abs(aimPt.x - rail.value) < 0.05) continue;

    const mirrored = mirrorAcrossRail(aimPt, rail);
    const bounce = intersectSegmentWithRail(target, mirrored, rail);
    if (!bounce) continue;

    // Slight real-world cushion compression correction (~3% shorter off cushion)
    const bx = rail.axis === 'x' ? rail.value : clamp(bounce.x + (aimPt.x - bounce.x) * 0.025, R, L - R);
    const by = rail.axis === 'y' ? rail.value : clamp(bounce.y + (aimPt.y - bounce.y) * 0.025, R, W - R);
    const bouncePt = { x: bx, y: by };

    if (bouncePt.x < R || bouncePt.x > L - R || bouncePt.y < R || bouncePt.y > W - R) continue;
    if (isNearPocketMouth(bouncePt, pockets, 0.082)) continue;

    const objDir = vecNorm(vecSub(bouncePt, target));
    const exitDir = vecNorm(vecSub(aimPt, bouncePt));
    if (!objDir || !exitDir) continue;

    // Verify object approaches rail from inside table
    if (vecDot(objDir, rail.normal) >= -0.05) continue;

    const ghost = vecSub(target, vecScale(objDir, 2 * R));
    const cueToGhost = vecSub(ghost, cue);
    const cueDist = vecLen(cueToGhost);
    const cueDir = vecNorm(cueToGhost);
    if (!cueDir || cueDist < 1e-4) continue;

    const cutDeg = (Math.acos(clamp(vecDot(cueDir, objDir), -1, 1)) * 180) / Math.PI;
    if (cutDeg >= 76) continue;

    const objDist1 = dist(target, bouncePt);
    const objDist2 = dist(bouncePt, aimPt);
    const totalObjDist = objDist1 + objDist2;
    const cueBlock = segmentBallObstacle(cue, ghost, balls, [cue.id, target.id], clearance);
    const objBlock1 = segmentBallObstacle(target, bouncePt, balls, [cue.id, target.id], clearance);
    const objBlock2 = segmentBallObstacle(bouncePt, aimPt, balls, [cue.id, target.id], clearance);
    const ghostOutOfBounds = !isGhostInBounds(ghost, R, L, W);

    const blocked = Boolean(cueBlock || objBlock1 || objBlock2 || ghostOutOfBounds);
    const side = getCutSide(cueDir, objDir);
    const { overlap, label: overlapLabel } = describeOverlap(cutDeg, side);

    const cutScore = Math.max(0, 1 - cutDeg / 76);
    const distScore = Math.max(0, 1 - (cueDist + totalObjDist) / 4.2);
    const bankAngleScore = Math.abs(vecDot(objDir, rail.normal)); // perpendicular banks are cleaner
    let score = 44 * cutScore + 26 * distScore + 14 * bankAngleScore;
    if (blocked) score = Math.min(score * 0.2, 16);
    score = Math.round(clamp(score, 0, 82));

    results.push({
      type: 'bank',
      label: '1-RAIL BANK',
      targetId: target.id,
      targetNumber: target.number,
      targetColor: target.color,
      pocketId: pocket.id,
      pocketLabel: pocket.label,
      pocket: aimPt,
      cueStart: { x: cue.x, y: cue.y },
      targetStart: { x: target.x, y: target.y },
      ghost,
      cueDir,
      objDir,
      cuePathToGhost: [{ x: cue.x, y: cue.y }, ghost],
      objPathToPocket: [{ x: target.x, y: target.y }, bouncePt, aimPt],
      bouncePoint: bouncePt,
      rail: rail.label,
      cutDeg,
      side,
      overlap,
      overlapLabel,
      cueDist,
      objDist: totalObjDist,
      cueBlocked: Boolean(cueBlock),
      objBlocked: Boolean(objBlock1 || objBlock2),
      blockingBallId: cueBlock?.ball?.id || objBlock1?.ball?.id || objBlock2?.ball?.id || null,
      ghostOutOfBounds,
      impossibleCut: false,
      blocked,
      score,
    });
  }

  return results;
}

/**
 * Solve all 1-rail kick shots (cue ball bounces off one cushion into the ghost ball).
 */
export function solveKickShots({ cue, target, pocket, balls, tableSpec = TABLE_SPECS['8ft'] }) {
  if (!cue || !target || !pocket || cue.id === target.id) return [];
  const { L, W, ballRadius: R } = tableSpec;
  const pockets = getPockets(L, W, tableSpec);
  const aimPt = { x: pocket.aimX ?? pocket.x, y: pocket.aimY ?? pocket.y };
  const objDir = vecNorm(vecSub(aimPt, target));
  if (!objDir) return [];

  const ghost = vecSub(target, vecScale(objDir, 2 * R));
  if (!isGhostInBounds(ghost, R, L, W)) return [];

  const rails = getRailDefs(R, L, W);
  const clearance = 1.98 * R;
  const results = [];

  const objBlock = segmentBallObstacle(target, aimPt, balls, [cue.id, target.id], clearance);

  for (const rail of rails) {
    const mirroredGhost = mirrorAcrossRail(ghost, rail);
    const bounce = intersectSegmentWithRail(cue, mirroredGhost, rail);
    if (!bounce) continue;

    const bouncePt = { x: clamp(bounce.x, R, L - R), y: clamp(bounce.y, R, W - R) };
    if (isNearPocketMouth(bouncePt, pockets, 0.082)) continue;

    const dirToRail = vecNorm(vecSub(bouncePt, cue));
    const kickDir = vecNorm(vecSub(ghost, bouncePt));
    if (!dirToRail || !kickDir) continue;
    if (vecDot(dirToRail, rail.normal) >= -0.05) continue;

    const cutDeg = (Math.acos(clamp(vecDot(kickDir, objDir), -1, 1)) * 180) / Math.PI;
    if (cutDeg >= 72) continue;

    const cueDist1 = dist(cue, bouncePt);
    const cueDist2 = dist(bouncePt, ghost);
    const totalCueDist = cueDist1 + cueDist2;
    const objDist = dist(target, aimPt);

    const cueBlock1 = segmentBallObstacle(cue, bouncePt, balls, [cue.id, target.id], clearance);
    const cueBlock2 = segmentBallObstacle(bouncePt, ghost, balls, [cue.id, target.id], clearance);
    const blocked = Boolean(cueBlock1 || cueBlock2 || objBlock);

    const side = getCutSide(kickDir, objDir);
    const { overlap, label: overlapLabel } = describeOverlap(cutDeg, side);

    const cutScore = Math.max(0, 1 - cutDeg / 72);
    const distScore = Math.max(0, 1 - (totalCueDist + objDist) / 4.4);
    const incidenceBonus = Math.abs(vecDot(dirToRail, rail.normal));
    let score = 38 * cutScore + 24 * distScore + 12 * incidenceBonus;
    if (blocked) score = Math.min(score * 0.18, 14);
    score = Math.round(clamp(score, 0, 74));

    results.push({
      type: 'kick',
      label: '1-RAIL KICK',
      targetId: target.id,
      targetNumber: target.number,
      targetColor: target.color,
      pocketId: pocket.id,
      pocketLabel: pocket.label,
      pocket: aimPt,
      cueStart: { x: cue.x, y: cue.y },
      targetStart: { x: target.x, y: target.y },
      ghost,
      cueDir: kickDir,
      objDir,
      cuePathToGhost: [{ x: cue.x, y: cue.y }, bouncePt, ghost],
      objPathToPocket: [{ x: target.x, y: target.y }, aimPt],
      bouncePoint: bouncePt,
      rail: rail.label,
      cutDeg,
      side,
      overlap,
      overlapLabel,
      cueDist: totalCueDist,
      objDist,
      cueBlocked: Boolean(cueBlock1 || cueBlock2),
      objBlocked: Boolean(objBlock),
      blockingBallId: cueBlock1?.ball?.id || cueBlock2?.ball?.id || objBlock?.ball?.id || null,
      ghostOutOfBounds: false,
      impossibleCut: false,
      blocked,
      score,
    });
  }

  return results;
}

/**
 * Simulate the cue ball's post-impact curved trajectory with follow/draw (spinY)
 * and left/right English (spinX), including up to 2 rail bounces, ball collisions,
 * and scratch detection.
 *
 * spinX in [-1, 1]: -1 left English, +1 right English
 * spinY in [-1, 1]: -1 draw (backspin), 0 stun, +1 follow (topspin)
 */
export function simulateCueBallPath({
  ghost,
  cueDir,
  objDir,
  cutDeg,
  spinX = 0,
  spinY = 0,
  balls = [],
  ignoreIds = [],
  tableSpec = TABLE_SPECS['8ft'],
}) {
  const { L, W, ballRadius: R } = tableSpec;
  const pockets = getPockets(L, W, tableSpec);
  const ignore = ignoreIds instanceof Set ? ignoreIds : new Set(ignoreIds);

  const sx = clamp(spinX, -1, 1);
  const sy = clamp(spinY, -1, 1);

  if (!ghost || !cueDir || !objDir) {
    return { points: [], bounces: 0, scratchPocket: null, hitBallId: null };
  }

  const points = [{ x: ghost.x, y: ghost.y }];
  const dot = clamp(vecDot(cueDir, objDir), -1, 1);
  const tanRaw = vecSub(cueDir, vecScale(objDir, dot));
  const tanSpeed = Math.hypot(tanRaw.x, tanRaw.y);

  // Dead-straight shot special case
  if (cutDeg < 1.8 || tanSpeed < 0.03) {
    if (Math.abs(sy) < 0.12) {
      // Stun shot: stop dead at ghost ball
      return { points, bounces: 0, scratchPocket: null, hitBallId: null, stopAtGhost: true };
    }
    const dir = sy > 0 ? { ...objDir } : { x: -objDir.x, y: -objDir.y };
    const travel = Math.abs(sy) * 0.65;
    return integrateCueMotion(ghost, dir, 0, { x: 0, y: 0 }, travel, sx, pockets, balls, ignore, R, L, W, points);
  }

  const tanDir = { x: tanRaw.x / tanSpeed, y: tanRaw.y / tanSpeed };
  // Initial velocity is along tangent line scaled by sin(cut)
  let vx = tanDir.x * tanSpeed * 1.0;
  let vy = tanDir.y * tanSpeed * 1.0;

  // Cloth friction pulls cue ball along cueDir proportional to topspin/backspin
  // Follow curves forward toward objDir; draw curves backward away from target.
  const spinAccel = {
    x: cueDir.x * sy * 1.45,
    y: cueDir.y * sy * 1.45,
  };

  // Initial tiny deflection from side spin squirt/throw is subtle; main effect is on cushion rebound
  return integrateCueMotion(ghost, { x: vx, y: vy }, 1, spinAccel, 0.92, sx, pockets, balls, ignore, R, L, W, points);
}

function integrateCueMotion(start, initVel, useSpinWindow, spinAccel, maxLength, spinX, pockets, balls, ignore, R, L, W, points) {
  let x = start.x;
  let y = start.y;
  let vx = initVel.x;
  let vy = initVel.y;
  let speed = Math.hypot(vx, vy);
  if (speed < 1e-6) {
    return { points, bounces: 0, scratchPocket: null, hitBallId: null };
  }
  if (!useSpinWindow) {
    // Normalize initial direction for straight follow/draw
    vx /= speed;
    vy /= speed;
    speed = 1;
  }

  const dt = 0.018;
  const maxSteps = 95;
  let traveled = 0;
  let bounces = 0;
  let scratchPocket = null;
  let hitBallId = null;
  let englishApplied = false;

  for (let step = 0; step < maxSteps && traveled < maxLength; step++) {
    // Apply topspin/backspin acceleration during early cloth-slide phase
    if (useSpinWindow && step < 18 && bounces === 0) {
      vx += spinAccel.x * dt;
      vy += spinAccel.y * dt;
    } else {
      // Gentle rolling deceleration
      const damp = 0.985;
      vx *= damp;
      vy *= damp;
    }

    const curSpeed = Math.hypot(vx, vy);
    if (curSpeed < 0.06) break;

    const nx = x + vx * dt;
    const ny = y + vy * dt;

    // Check pocket scratch
    for (const p of pockets) {
      if (Math.hypot(nx - p.x, ny - p.y) <= p.r * 0.96) {
        points.push({ x: p.x, y: p.y });
        scratchPocket = p;
        return { points, bounces, scratchPocket, hitBallId };
      }
    }

    // Check collision with any other ball
    for (const b of balls) {
      if (ignore.has(b.id)) continue;
      if (Math.hypot(nx - b.x, ny - b.y) <= 2 * R) {
        points.push({ x: nx, y: ny });
        hitBallId = b.id;
        return { points, bounces, scratchPocket, hitBallId };
      }
    }

    // Handle rail bounce with English (spinX) deflection
    let bounced = false;
    let bx = nx;
    let by = ny;

    if (nx < R) {
      bx = R;
      vx = Math.abs(vx) * 0.82;
      if (!englishApplied) {
        // Facing left rail: right English (+spinX) kicks ball UP (-y); left English kicks DOWN (+y)
        vy += -spinX * 0.36 * curSpeed;
        englishApplied = true;
      }
      bounced = true;
    } else if (nx > L - R) {
      bx = L - R;
      vx = -Math.abs(vx) * 0.82;
      if (!englishApplied) {
        // Facing right rail: right English kicks ball DOWN (+y)
        vy += spinX * 0.36 * curSpeed;
        englishApplied = true;
      }
      bounced = true;
    }

    if (ny < R) {
      by = R;
      vy = Math.abs(vy) * 0.82;
      if (!englishApplied) {
        // Facing top rail: right English kicks ball RIGHT (+x)
        vx += spinX * 0.36 * curSpeed;
        englishApplied = true;
      }
      bounced = true;
    } else if (ny > W - R) {
      by = W - R;
      vy = -Math.abs(vy) * 0.82;
      if (!englishApplied) {
        // Facing bottom rail: right English kicks ball LEFT (-x)
        vx += -spinX * 0.36 * curSpeed;
        englishApplied = true;
      }
      bounced = true;
    }

    if (bounced) {
      bounces++;
      points.push({ x: bx, y: by });
      x = bx;
      y = by;
      if (bounces >= 2) break;
      continue;
    }

    traveled += Math.hypot(nx - x, ny - y);
    x = nx;
    y = ny;
    if (step % 2 === 0 || step === maxSteps - 1) {
      points.push({ x, y });
    }
  }

  return { points, bounces, scratchPocket, hitBallId };
}

/**
 * Attach cue-ball post-impact trajectory & scratch penalty to a solved shot.
 */
export function attachCuePath(shot, balls, tableSpec, spinX = 0, spinY = 0) {
  if (!shot) return null;
  const cuePath = simulateCueBallPath({
    ghost: shot.ghost,
    cueDir: shot.cueDir,
    objDir: shot.objDir,
    cutDeg: shot.cutDeg,
    spinX,
    spinY,
    balls,
    ignoreIds: ['cue', shot.targetId],
    tableSpec,
  });
  const scratchRisk = Boolean(cuePath.scratchPocket);
  const adjustedScore = scratchRisk ? Math.max(0, shot.score - 45) : shot.score;
  return {
    ...shot,
    cuePath,
    scratchRisk,
    scratchPocketId: cuePath.scratchPocket?.id || null,
    scratchPocketLabel: cuePath.scratchPocket?.label || null,
    adjustedScore,
  };
}

/**
 * Compute and rank the best shots across all object balls, pockets, and allowed modes.
 */
export function findBestShots({
  cue,
  balls,
  tableSpec = TABLE_SPECS['8ft'],
  allowedModes = ['direct', 'bank', 'kick'],
  spinX = 0,
  spinY = 0,
  limit = 12,
}) {
  if (!cue || !Array.isArray(balls)) return [];
  const pockets = getPockets(tableSpec.L, tableSpec.W, tableSpec);
  const modes = new Set(allowedModes);
  const candidates = [];

  for (const target of balls) {
    if (target.isCue || target.id === cue.id) continue;
    for (const pocket of pockets) {
      if (modes.has('direct')) {
        const d = solveDirectShot({ cue, target, pocket, balls, tableSpec });
        if (d) candidates.push(attachCuePath(d, balls, tableSpec, spinX, spinY));
      }
      if (modes.has('bank')) {
        for (const b of solveBankShots({ cue, target, pocket, balls, tableSpec })) {
          candidates.push(attachCuePath(b, balls, tableSpec, spinX, spinY));
        }
      }
      if (modes.has('kick')) {
        for (const k of solveKickShots({ cue, target, pocket, balls, tableSpec })) {
          candidates.push(attachCuePath(k, balls, tableSpec, spinX, spinY));
        }
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.blocked !== b.blocked) return a.blocked ? 1 : -1;
    if (a.scratchRisk !== b.scratchRisk) return a.scratchRisk ? 1 : -1;
    if (b.adjustedScore !== a.adjustedScore) return b.adjustedScore - a.adjustedScore;
    const modeOrder = { direct: 0, bank: 1, kick: 2 };
    return (modeOrder[a.type] ?? 3) - (modeOrder[b.type] ?? 3);
  });

  return candidates.slice(0, limit);
}

/**
 * Format spin values into concise strike-target instructions.
 */
export function describeSpin(spinX, spinY) {
  const sx = clamp(spinX, -1, 1);
  const sy = clamp(spinY, -1, 1);
  const mag = Math.hypot(sx, sy);
  if (mag < 0.14) return 'STUN · CENTER';

  const vPart = sy > 0.2 ? 'FOLLOW' : sy < -0.2 ? 'DRAW' : 'STUN';
  const hPart = sx < -0.2 ? 'LEFT' : sx > 0.2 ? 'RIGHT' : '';
  if (hPart && vPart === 'STUN') return `${hPart} ENGLISH`;
  if (hPart) return `${vPart} + ${hPart === 'LEFT' ? 'L' : 'R'}`;
  return vPart;
}
