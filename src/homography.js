/**
 * Perspective homography and quad validation utilities.
 * All matrices are flat 9-element row-major arrays representing 3x3 matrices.
 */

export function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-12 || !Number.isFinite(maxAbs)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / pivot;
      M[row][col] = 0;
      for (let j = col + 1; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= M[i][j] * x[j];
    }
    const diag = M[i][i];
    if (Math.abs(diag) < 1e-12 || !Number.isFinite(diag)) {
      return null;
    }
    x[i] = sum / diag;
    if (!Number.isFinite(x[i])) {
      return null;
    }
  }
  return x;
}

/**
 * Compute 3x3 homography mapping srcPts[i] -> dstPts[i] for 4 correspondences.
 * Returns flat 9-element row-major array or null if singular/degenerate.
 */
export function computeHomography(srcPts, dstPts) {
  if (!Array.isArray(srcPts) || !Array.isArray(dstPts) || srcPts.length !== 4 || dstPts.length !== 4) {
    return null;
  }

  const A = [];
  const b = [];

  for (let i = 0; i < 4; i++) {
    const sx = srcPts[i].x;
    const sy = srcPts[i].y;
    const dx = dstPts[i].x;
    const dy = dstPts[i].y;
    if (![sx, sy, dx, dy].every(Number.isFinite)) {
      return null;
    }
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const h = solveLinearSystem(A, b);
  if (!h) {
    return null;
  }
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/**
 * Invert a 3x3 row-major matrix. Returns null if determinant is near zero.
 */
export function invertMatrix3(m) {
  if (!m || m.length !== 9) return null;
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;

  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) {
    return null;
  }
  const inv = 1 / det;
  const out = [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
  return out.every(Number.isFinite) ? out : null;
}

/**
 * Apply 3x3 homography H to point (x, y). Guards against near-zero denominator.
 */
export function applyHomography(H, x, y) {
  if (!H || H.length !== 9 || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  const w = H[6] * x + H[7] * y + H[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) {
    return null;
  }
  const rx = (H[0] * x + H[1] * y + H[2]) / w;
  const ry = (H[3] * x + H[4] * y + H[5]) / w;
  if (!Number.isFinite(rx) || !Number.isFinite(ry)) {
    return null;
  }
  return { x: rx, y: ry };
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Signed polygon area via shoelace formula.
 */
export function polygonArea(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

/**
 * Validate that a 4-point quad is strictly convex and above minimum area.
 */
export function isConvexQuad(pts, minArea = 25) {
  if (!Array.isArray(pts) || pts.length !== 4) return false;
  for (const p of pts) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
  }
  const area = Math.abs(polygonArea(pts));
  if (!Number.isFinite(area) || area < minArea) return false;

  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const z = cross(a, b, c);
    if (Math.abs(z) < 1e-6) return false;
    const s = z > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

/**
 * Point-in-convex-quad test using edge cross products (works for CW or CCW winding).
 */
export function isPointInQuad(pt, quad) {
  if (!pt || !Array.isArray(quad) || quad.length !== 4) return false;
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const z = cross(a, b, pt);
    if (z > 1e-9) hasPos = true;
    else if (z < -1e-9) hasNeg = true;
    if (hasPos && hasNeg) return false;
  }
  return true;
}
