/**
 * High-DPI Canvas 2D renderer for CueSight Pool:
 * - Synthetic perspective Demo Table (doubles as realistic CV test scene)
 * - Live / Demo shot overlay (cue line, ghost ball, object path, bank/kick bounces, cue spin curve, scratch warning)
 * - Pure-black Top-Down additive HUD view for Meta Ray-Ban Display
 * - Compact corner widgets: Cue-Ball Strike Target & Ghost-Ball Overlap Sight
 */

import { applyHomography, computeHomography } from './homography.js';
import { getPockets, clamp, vecNorm, vecSub } from './physics.js';

export const HUD_COLORS = {
  cue: '#38E8FF',       // Cyan — cue ball path & English
  obj: '#22E58B',       // Emerald — object ball path to pocket
  ghost: '#FFB830',     // Gold — ghost ball / bank bounce / selected focus
  danger: '#FF5555',    // Coral — blocked path / scratch risk
  white: '#FFFFFF',
  muted: 'rgba(255,255,255,0.62)',
  railLine: 'rgba(255,255,255,0.28)',
};

function drawArrowHead(ctx, from, to, color, size = 10) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 6) return;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - ux * size + px * (size * 0.52), to.y - uy * size + py * (size * 0.52));
  ctx.lineTo(to.x - ux * size - px * (size * 0.52), to.y - uy * size - py * (size * 0.52));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawProjectedPoly(ctx, project, pts) {
  const p0 = project(pts[0].x, pts[0].y);
  if (!p0) return false;
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < pts.length; i++) {
    const p = project(pts[i].x, pts[i].y);
    if (!p) return false;
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  return true;
}

/**
 * Compute approximate screen radius of a table ball at table coordinates (tx, ty).
 */
export function projectedBallRadius(project, tx, ty, R) {
  const c = project(tx, ty);
  const rx = project(tx + R, ty);
  const ry = project(tx, ty + R);
  if (!c) return 8;
  const dx = rx ? Math.hypot(rx.x - c.x, rx.y - c.y) : 8;
  const dy = ry ? Math.hypot(ry.x - c.x, ry.y - c.y) : 8;
  return clamp((dx + dy) * 0.5, 4, 48);
}

/**
 * Render a clean perspective-projected demo pool table with wood rails,
 * baize felt, pockets, diamonds, and shaded balls.
 */
export function renderDemoTableScene(ctx, width, height, quad, balls, feltCss, tableSpec) {
  const { L, W, ballRadius: R } = tableSpec;
  const tableCorners = [
    { x: 0, y: 0 },
    { x: L, y: 0 },
    { x: L, y: W },
    { x: 0, y: W },
  ];
  const H = computeHomography(tableCorners, quad);
  if (!H) return;
  const project = (tx, ty) => applyHomography(H, tx, ty);

  // Subtle dark room ambient backdrop (keeps additive glasses clean while defining wood frame)
  const bg = ctx.createRadialGradient(width * 0.5, height * 0.44, width * 0.08, width * 0.5, height * 0.5, width * 0.72);
  bg.addColorStop(0, '#0f1618');
  bg.addColorStop(1, '#020405');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Outer wooden table cabinet border
  const pad = 0.105;
  const outer = [
    { x: -pad, y: -pad },
    { x: L + pad, y: -pad },
    { x: L + pad, y: W + pad },
    { x: -pad, y: W + pad },
  ];
  if (drawProjectedPoly(ctx, project, outer)) {
    ctx.fillStyle = '#3a2417';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#5c3c28';
    ctx.stroke();
  }

  // Inner cushion lip shadow
  const lip = 0.04;
  const cushionPoly = [
    { x: -lip, y: -lip },
    { x: L + lip, y: -lip },
    { x: L + lip, y: W + lip },
    { x: -lip, y: W + lip },
  ];
  if (drawProjectedPoly(ctx, project, cushionPoly)) {
    ctx.fillStyle = '#0a3a26';
    ctx.fill();
  }

  // Main baize felt surface
  if (drawProjectedPoly(ctx, project, tableCorners)) {
    const pTop = project(L * 0.5, 0) || { x: width * 0.5, y: 0 };
    const pBot = project(L * 0.5, W) || { x: width * 0.5, y: height };
    const feltGrad = ctx.createLinearGradient(pTop.x, pTop.y, pBot.x, pBot.y);
    feltGrad.addColorStop(0, '#0d4e31');
    feltGrad.addColorStop(0.45, feltCss || '#136b43');
    feltGrad.addColorStop(1, '#0d492d');
    ctx.fillStyle = feltGrad;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.stroke();
  }

  // Subtle head string / foot spot markings on felt
  const headA = project(L * 0.25, 0);
  const headB = project(L * 0.25, W);
  if (headA && headB) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(headA.x, headA.y);
    ctx.lineTo(headB.x, headB.y);
    ctx.stroke();
    ctx.restore();
  }
  const footSpot = project(L * 0.75, W * 0.5);
  if (footSpot) {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.arc(footSpot.x, footSpot.y, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Rail diamonds (inlay sights)
  ctx.fillStyle = 'rgba(235, 224, 198, 0.55)';
  for (let i = 1; i <= 7; i++) {
    if (i === 4) continue;
    const tx = (L * i) / 8;
    for (const ty of [-0.068, W + 0.068]) {
      const dp = project(tx, ty);
      if (dp) {
        ctx.beginPath();
        ctx.arc(dp.x, dp.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  for (let i = 1; i <= 3; i++) {
    const ty = (W * i) / 4;
    for (const tx of [-0.068, L + 0.068]) {
      const dp = project(tx, ty);
      if (dp) {
        ctx.beginPath();
        ctx.arc(dp.x, dp.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Pockets
  const pockets = getPockets(L, W, tableSpec);
  for (const p of pockets) {
    const pp = project(p.x, p.y);
    if (!pp) continue;
    const pr = projectedBallRadius(project, p.x, p.y, p.r * 0.92);
    ctx.fillStyle = '#07090a';
    ctx.beginPath();
    ctx.arc(pp.x, pp.y, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(195,165,120,0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Render balls back-to-front (top y first)
  const sorted = [...balls].sort((a, b) => a.y - b.y);
  for (const ball of sorted) {
    const bp = project(ball.x, ball.y);
    if (!bp) continue;
    const br = projectedBallRadius(project, ball.x, ball.y, R);

    // Contact shadow
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath();
    ctx.ellipse(bp.x + br * 0.14, bp.y + br * 0.24, br * 1.02, br * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();

    // Ball body shading
    const ballGrad = ctx.createRadialGradient(bp.x - br * 0.34, bp.y - br * 0.34, br * 0.1, bp.x, bp.y, br);
    ballGrad.addColorStop(0, '#ffffff');
    ballGrad.addColorStop(0.28, ball.color);
    ballGrad.addColorStop(1, '#111518');

    ctx.fillStyle = ball.isCue ? '#f8fafc' : ballGrad;
    ctx.beginPath();
    ctx.arc(bp.x, bp.y, br, 0, Math.PI * 2);
    ctx.fill();

    if (ball.isCue) {
      const cueGrad = ctx.createRadialGradient(bp.x - br * 0.32, bp.y - br * 0.32, br * 0.08, bp.x, bp.y, br);
      cueGrad.addColorStop(0, '#ffffff');
      cueGrad.addColorStop(0.72, '#e2e8f0');
      cueGrad.addColorStop(1, '#94a3b8');
      ctx.fillStyle = cueGrad;
      ctx.fill();
    }

    // Number dot for object balls
    if (!ball.isCue && br >= 7) {
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, br * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${Math.max(8, Math.round(br * 0.56))}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ball.number), bp.x, bp.y + 0.5);
    }
  }
}

/**
 * Draw projected aiming overlay (ghost ball, object trajectory, rail bounces,
 * cue-ball post-impact spin path, scratch warnings, and interactive handles).
 */
export function renderShotOverlay(ctx, project, shot, balls, tableSpec, options = {}) {
  const { L, W, ballRadius: R } = tableSpec;
  const { showTableBounds = true, showHandles = true, showBallLabels = true, isTopDown = false } = options;

  // Table rail guide outline & pockets
  if (showTableBounds) {
    const corners = [
      { x: 0, y: 0 },
      { x: L, y: 0 },
      { x: L, y: W },
      { x: 0, y: W },
    ];
    if (drawProjectedPoly(ctx, project, corners)) {
      ctx.save();
      ctx.strokeStyle = isTopDown ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = isTopDown ? 2 : 1.25;
      ctx.stroke();
      ctx.restore();
    }

    const pockets = getPockets(L, W, tableSpec);
    for (const p of pockets) {
      const pp = project(p.x, p.y);
      if (!pp) continue;
      const pr = Math.max(6, projectedBallRadius(project, p.x, p.y, p.r * 0.85));
      const isTargetPocket = shot && shot.pocketId === p.id;
      const isScratchPocket = shot && shot.scratchPocketId === p.id;

      ctx.save();
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, isTargetPocket ? pr * 1.15 : pr, 0, Math.PI * 2);
      if (isTopDown) {
        ctx.fillStyle = isScratchPocket ? 'rgba(255,85,85,0.26)' : isTargetPocket ? 'rgba(34,229,139,0.22)' : 'rgba(255,255,255,0.06)';
        ctx.fill();
      }
      ctx.lineWidth = isTargetPocket || isScratchPocket ? 2.6 : 1.2;
      ctx.strokeStyle = isScratchPocket ? HUD_COLORS.danger : isTargetPocket ? HUD_COLORS.obj : 'rgba(255,255,255,0.26)';
      ctx.stroke();
      ctx.restore();
    }
  }

  // Draw clean ball rings in top-down additive mode or selection handles
  if (isTopDown) {
    for (const b of balls) {
      const bp = project(b.x, b.y);
      if (!bp) continue;
      const br = Math.max(7, projectedBallRadius(project, b.x, b.y, R));
      ctx.save();
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, br, 0, Math.PI * 2);
      ctx.fillStyle = b.isCue ? '#FFFFFF' : b.color;
      ctx.fill();
      ctx.lineWidth = b.isCue ? 2.5 : 1.5;
      ctx.strokeStyle = b.isCue ? HUD_COLORS.cue : 'rgba(255,255,255,0.65)';
      ctx.stroke();
      if (!b.isCue && br >= 9) {
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 ${Math.round(br * 0.85)}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.lineWidth = 2.6;
        ctx.strokeText(String(b.number), bp.x, bp.y + 0.5);
        ctx.fillText(String(b.number), bp.x, bp.y + 0.5);
      }
      ctx.restore();
    }
  }

  if (shot) {
    // 1. Object ball -> Pocket path (emerald, with gold rail bounce marker if bank)
    if (shot.objPathToPocket && shot.objPathToPocket.length >= 2) {
      const objColor = shot.objBlocked ? HUD_COLORS.danger : HUD_COLORS.obj;
      ctx.save();
      ctx.strokeStyle = objColor;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      shot.objPathToPocket.forEach((pt, idx) => {
        let tx = pt.x;
        let ty = pt.y;
        if (idx === 0 && shot.objDir) {
          tx += shot.objDir.x * R;
          ty += shot.objDir.y * R;
        }
        const sp = project(tx, ty);
        if (!sp) return;
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();

      const lastA = project(shot.objPathToPocket[shot.objPathToPocket.length - 2].x, shot.objPathToPocket[shot.objPathToPocket.length - 2].y);
      const lastB = project(shot.objPathToPocket[shot.objPathToPocket.length - 1].x, shot.objPathToPocket[shot.objPathToPocket.length - 1].y);
      if (lastA && lastB) drawArrowHead(ctx, lastA, lastB, objColor, 11);
      ctx.restore();

      if (shot.type === 'bank' && shot.bouncePoint) {
        const bp = project(shot.bouncePoint.x, shot.bouncePoint.y);
        if (bp) {
          ctx.save();
          ctx.fillStyle = HUD_COLORS.ghost;
          ctx.beginPath();
          ctx.arc(bp.x, bp.y, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 2. Cue ball -> Ghost ball aiming beam (cyan dashed)
    if (shot.cuePathToGhost && shot.cuePathToGhost.length >= 2) {
      const cueLineColor = shot.cueBlocked ? HUD_COLORS.danger : HUD_COLORS.cue;
      ctx.save();
      ctx.strokeStyle = cueLineColor;
      ctx.lineWidth = 2.8;
      ctx.setLineDash([8, 6]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      shot.cuePathToGhost.forEach((pt, idx) => {
        const sp = project(pt.x, pt.y);
        if (!sp) return;
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      if (shot.type === 'kick' && shot.bouncePoint) {
        const bp = project(shot.bouncePoint.x, shot.bouncePoint.y);
        if (bp) {
          ctx.save();
          ctx.fillStyle = HUD_COLORS.cue;
          ctx.beginPath();
          ctx.arc(bp.x, bp.y, 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.font = '700 10px Inter, system-ui, sans-serif';
          ctx.fillStyle = HUD_COLORS.cue;
          ctx.textAlign = 'center';
          ctx.fillText('KICK', bp.x, bp.y - 10);
          ctx.restore();
        }
      }
    }

    // 3. Ghost ball target circle
    if (shot.ghost) {
      const gp = project(shot.ghost.x, shot.ghost.y);
      if (gp) {
        const gr = Math.max(7, projectedBallRadius(project, shot.ghost.x, shot.ghost.y, R));
        ctx.save();
        ctx.strokeStyle = shot.blocked ? HUD_COLORS.danger : HUD_COLORS.ghost;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, gr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Center crosshair inside ghost ball
        ctx.fillStyle = shot.blocked ? HUD_COLORS.danger : HUD_COLORS.ghost;
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 4. Cue ball post-impact deflection / spin trajectory
    if (shot.cuePath && shot.cuePath.points && shot.cuePath.points.length >= 2) {
      const postColor = shot.scratchRisk ? HUD_COLORS.danger : 'rgba(56, 232, 255, 0.85)';
      ctx.save();
      ctx.strokeStyle = postColor;
      ctx.lineWidth = 2.3;
      ctx.setLineDash([3, 5]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      shot.cuePath.points.forEach((pt, idx) => {
        const sp = project(pt.x, pt.y);
        if (!sp) return;
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);

      const last = shot.cuePath.points[shot.cuePath.points.length - 1];
      const lp = project(last.x, last.y);
      if (lp) {
        ctx.beginPath();
        ctx.arc(lp.x, lp.y, shot.scratchRisk ? 8 : 4.2, 0, Math.PI * 2);
        ctx.fillStyle = postColor;
        ctx.fill();
        if (shot.scratchRisk) {
          ctx.font = '800 10px Inter, system-ui, sans-serif';
          ctx.fillStyle = HUD_COLORS.danger;
          ctx.textAlign = 'center';
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 3;
          ctx.strokeText('SCRATCH!', lp.x, lp.y - 12);
          ctx.fillText('SCRATCH!', lp.x, lp.y - 12);
        }
      }
      ctx.restore();
    }
  }

  // Highlight cue ball & active target ball handles
  if (showHandles || showBallLabels) {
    for (const b of balls) {
      const isCue = b.isCue;
      const isTarget = shot && shot.targetId === b.id;
      const isBlocker = shot && shot.blockingBallId === b.id;
      if (!isCue && !isTarget && !isBlocker && !showHandles) continue;

      const bp = project(b.x, b.y);
      if (!bp) continue;
      const br = Math.max(8, projectedBallRadius(project, b.x, b.y, R));

      if (isCue || isTarget || isBlocker) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(bp.x, bp.y, br + 4, 0, Math.PI * 2);
        ctx.lineWidth = isTarget ? 2.4 : 1.8;
        ctx.strokeStyle = isBlocker ? HUD_COLORS.danger : isTarget ? HUD_COLORS.ghost : HUD_COLORS.cue;
        ctx.stroke();

        if (showBallLabels && (isCue || isTarget)) {
          const text = isCue ? 'CUE' : `#${b.number}`;
          ctx.font = '700 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.strokeStyle = 'rgba(0,0,0,0.9)';
          ctx.lineWidth = 3;
          ctx.strokeText(text, bp.x, bp.y - br - 8);
          ctx.fillStyle = isCue ? HUD_COLORS.cue : HUD_COLORS.ghost;
          ctx.fillText(text, bp.x, bp.y - br - 8);
        }
        ctx.restore();
      }
    }
  }
}

/**
 * Render draggable 4-corner homography calibration wireframe overlay.
 */
export function renderCalibrationOverlay(ctx, quad, activeCornerIdx) {
  if (!quad || quad.length !== 4) return;
  const labels = ['TL', 'TR', 'BR', 'BL'];

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(quad[0].x, quad[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(quad[i].x, quad[i].y);
  ctx.closePath();
  ctx.strokeStyle = HUD_COLORS.ghost;
  ctx.lineWidth = 2.6;
  ctx.setLineDash([7, 5]);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < 4; i++) {
    const p = quad[i];
    const active = i === activeCornerIdx;
    ctx.beginPath();
    ctx.arc(p.x, p.y, active ? 15 : 12, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(255, 184, 48, 0.35)' : 'rgba(8, 12, 14, 0.8)';
    ctx.fill();
    ctx.lineWidth = active ? 3 : 2;
    ctx.strokeStyle = active ? '#FFFFFF' : HUD_COLORS.ghost;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labels[i], p.x, p.y);
  }
  ctx.restore();
}

/**
 * Render bottom-left compact widget: Where to strike the white cue ball (English / Follow / Draw).
 */
export function renderStrikeWidget(ctx, width, height, spinX, spinY) {
  ctx.clearRect(0, 0, width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const r = Math.min(width, height) * 0.40;

  // Cue ball disc
  const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.32, r * 0.1, cx, cy, r);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.75, '#CBD5E1');
  grad.addColorStop(1, '#64748B');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Safe miscue limit ring (~70% radius)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 2]);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Crosshairs
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();

  // Tip strike dot (y up = positive follow = top of ball)
  const clampedMag = Math.hypot(spinX, spinY);
  const scale = clampedMag > 1 ? 1 / clampedMag : 1;
  const px = cx + spinX * scale * r * 0.72;
  const py = cy - spinY * scale * r * 0.72;

  ctx.fillStyle = HUD_COLORS.danger;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(px, py, Math.max(4.5, r * 0.18), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/**
 * Render bottom-right compact widget: Head-on Ghost-Ball overlap sight.
 */
export function renderOverlapWidget(ctx, width, height, shot) {
  ctx.clearRect(0, 0, width, height);
  const cx = width * 0.5;
  const cy = height * 0.54;
  const r = Math.min(width, height) * 0.26;

  if (!shot) {
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('NO SHOT', cx, cy);
    return;
  }

  // Exact projected horizontal center separation for cut angle theta: 2 * r * sin(theta)
  const sinCut = Math.sin((clamp(shot.cutDeg, 0, 82) * Math.PI) / 180);
  const dirSign = shot.side === 'left' ? -1 : shot.side === 'right' ? 1 : 0;
  const shift = dirSign * sinCut * r * 1.65;

  // Center object ball
  const objGrad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  objGrad.addColorStop(0, '#FFFFFF');
  objGrad.addColorStop(0.28, shot.targetColor || HUD_COLORS.obj);
  objGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = objGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Ghost ball aiming overlap circle
  const gx = cx + shift;
  ctx.save();
  ctx.strokeStyle = shot.blocked ? HUD_COLORS.danger : HUD_COLORS.ghost;
  ctx.lineWidth = 2.2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(gx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Center aim dot on ghost ball
  ctx.fillStyle = shot.blocked ? HUD_COLORS.danger : HUD_COLORS.ghost;
  ctx.beginPath();
  ctx.arc(gx, cy, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Helper to create a Top-Down table projection inside any canvas size while
 * leaving room for HUD bar above and controls dock below.
 */
export function makeTopDownProjection(width, height, tableSpec, padTop, padBottom, padSide) {
  const { L, W } = tableSpec;
  const availW = Math.max(120, width - padSide * 2);
  const availH = Math.max(80, height - padTop - padBottom);
  const scale = Math.min(availW / L, availH / W);
  const offsetX = (width - L * scale) * 0.5;
  const offsetY = padTop + (availH - W * scale) * 0.5;
  return (tx, ty) => ({ x: offsetX + tx * scale, y: offsetY + ty * scale });
}

export function getDefaultDemoQuad(width, height) {
  // Generous perspective trapezoid centered cleanly between top HUD and bottom dock
  const topY = Math.max(76, height * 0.19);
  const botY = Math.min(height - 130, height * 0.72);
  const topHalfW = Math.min(width * 0.36, (botY - topY) * 0.92);
  const botHalfW = Math.min(width * 0.45, (botY - topY) * 1.18);
  const cx = width * 0.5;
  return [
    { x: cx - topHalfW, y: topY },
    { x: cx + topHalfW, y: topY },
    { x: cx + botHalfW, y: botY },
    { x: cx - botHalfW, y: botY },
  ];
}
