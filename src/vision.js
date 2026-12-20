/**
 * Pure computer-vision helpers for pool felt segmentation, ball detection,
 * and temporal tracking. Accepts standard ImageData or { data, width, height }.
 */

import { computeHomography, applyHomography, isConvexQuad, isPointInQuad } from './homography.js';
import { BALL_COLORS, TABLE_SPECS } from './physics.js';

export const FELT_PRESETS = {
  green: { id: 'green', label: 'Green', hMin: 88, hMax: 168, sMin: 0.20, vMin: 0.14, cssColor: '#136b43' },
  blue: { id: 'blue', label: 'Blue', hMin: 185, hMax: 240, sMin: 0.22, vMin: 0.16, cssColor: '#165a8a' },
  red: { id: 'red', label: 'Red', hMin: 342, hMax: 18, sMin: 0.24, vMin: 0.16, cssColor: '#7d202b' },
};

export function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max < 1e-6 ? 0 : d / max;
  return { h, s, v: max };
}

export function isHueInRange(h, hMin, hMax) {
  if (hMin <= hMax) {
    return h >= hMin && h <= hMax;
  }
  // Wrap-around range (e.g. red 342..18)
  return h >= hMin || h <= hMax;
}

export function isFeltPixel(r, g, b, feltRange) {
  const { h, s, v } = rgbToHsv(r, g, b);
  if (v < feltRange.vMin || s < feltRange.sMin) return false;
  if (feltRange.vMax !== undefined && v > feltRange.vMax) return false;
  return isHueInRange(h, feltRange.hMin, feltRange.hMax);
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Sample median felt HSV inside the center 50% of the calibration quad
 * to auto-adapt to room lighting and custom cloth colors.
 */
export function sampleFeltHsv(imageData, quad) {
  if (!imageData || !imageData.data || !isConvexQuad(quad)) return null;
  const { data, width, height } = imageData;
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;

  const shrunk = quad.map((p) => ({ x: cx + (p.x - cx) * 0.55, y: cy + (p.y - cy) * 0.55 }));
  const xs = shrunk.map((p) => p.x);
  const ys = shrunk.map((p) => p.y);
  const minX = Math.max(0, Math.floor(Math.min(...xs)));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...xs)));
  const minY = Math.max(0, Math.floor(Math.min(...ys)));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...ys)));

  const huesSin = [];
  const huesCos = [];
  const sats = [];
  const vals = [];
  const stride = Math.max(2, Math.floor(Math.min(width, height) / 90));

  for (let y = minY; y <= maxY; y += stride) {
    for (let x = minX; x <= maxX; x += stride) {
      if (!isPointInQuad({ x, y }, shrunk)) continue;
      const idx = (y * width + x) * 4;
      const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
      if (v > 0.12 && v < 0.92 && s > 0.15) {
        const rad = (h * Math.PI) / 180;
        huesSin.push(Math.sin(rad));
        huesCos.push(Math.cos(rad));
        sats.push(s);
        vals.push(v);
      }
    }
  }

  if (vals.length < 12) return null;
  const avgH = (Math.atan2(median(huesSin), median(huesCos)) * 180) / Math.PI;
  const centerH = (avgH + 360) % 360;
  const medS = median(sats);
  const medV = median(vals);

  const hTol = 26;
  const hMin = (centerH - hTol + 360) % 360;
  const hMax = (centerH + hTol) % 360;

  return {
    id: 'custom',
    label: 'Auto Sample',
    hMin,
    hMax,
    sMin: Math.max(0.14, medS - 0.24),
    vMin: Math.max(0.10, medV - 0.28),
    vMax: Math.min(0.95, medV + 0.26),
    cssColor: `hsl(${Math.round(centerH)}, ${Math.round(medS * 100)}%, ${Math.round(medV * 50)}%)`,
  };
}

/**
 * Estimate a 4-corner felt quad [TL, TR, BR, BL] from a frame using extreme corners
 * of the felt mask. Returns null if felt area is under 10% or not convex.
 */
export function estimateFeltQuad(imageData, feltRange = FELT_PRESETS.green) {
  if (!imageData || !imageData.data) return null;
  const { data, width, height } = imageData;
  const step = Math.max(2, Math.floor(Math.min(width, height) / 120));

  let feltCount = 0;
  let totalCount = 0;
  let tl = null, tr = null, br = null, bl = null;
  let minSum = Infinity, maxSum = -Infinity;
  let minDiff = Infinity, maxDiff = -Infinity;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      totalCount++;
      const idx = (y * width + x) * 4;
      if (!isFeltPixel(data[idx], data[idx + 1], data[idx + 2], feltRange)) continue;
      feltCount++;
      const sum = x + y;
      const diff = x - y;
      if (sum < minSum) { minSum = sum; tl = { x, y }; }
      if (sum > maxSum) { maxSum = sum; br = { x, y }; }
      if (diff > maxDiff) { maxDiff = diff; tr = { x, y }; }
      if (diff < minDiff) { minDiff = diff; bl = { x, y }; }
    }
  }

  if (totalCount === 0 || feltCount / totalCount < 0.10) return null;
  const quad = [tl, tr, br, bl];
  if (!isConvexQuad(quad, width * height * 0.06)) return null;
  return quad;
}

/**
 * Detect cue ball and object balls inside the calibrated table quad.
 * Returns array of ball objects in normalized table coordinates [0..L, 0..W].
 */
export function detectBallsInFrame(imageData, { quad, feltRange = FELT_PRESETS.green, tableSpec = TABLE_SPECS['8ft'], maxBalls = 16 }) {
  if (!imageData || !imageData.data || !isConvexQuad(quad)) return [];
  const { data, width, height } = imageData;
  const { L, W, ballRadius: R } = tableSpec;

  const tableCorners = [
    { x: 0, y: 0 },
    { x: L, y: 0 },
    { x: L, y: W },
    { x: 0, y: W },
  ];
  const H = computeHomography(quad, tableCorners);
  if (!H) return [];

  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const minX = Math.max(0, Math.floor(Math.min(...xs)));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...xs)));
  const minY = Math.max(0, Math.floor(Math.min(...ys)));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...ys)));

  const bboxW = Math.max(1, maxX - minX);
  const bboxH = Math.max(1, maxY - minY);
  const step = Math.max(1, Math.floor(Math.min(bboxW, bboxH) / 140));
  const gw = Math.ceil(bboxW / step);
  const gh = Math.ceil(bboxH / step);
  const mask = new Uint8Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const py = minY + gy * step;
    if (py >= height) continue;
    for (let gx = 0; gx < gw; gx++) {
      const px = minX + gx * step;
      if (px >= width) continue;
      if (!isPointInQuad({ x: px, y: py }, quad)) continue;

      const idx = (py * width + px) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const { s, v } = rgbToHsv(r, g, b);

      // Ignore felt pixels and dark shadows
      if (isFeltPixel(r, g, b, feltRange)) continue;
      if (v < 0.22) continue;
      // Candidate ball pixel: bright white/neutral OR vivid colored object ball
      if ((v > 0.62 && s < 0.30) || (s > 0.28 && v > 0.25)) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  // Connected-component clustering via iterative flood fill (no recursion stack overflow)
  const visited = new Uint8Array(gw * gh);
  const clusters = [];
  const queue = [];

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const i = gy * gw + gx;
      if (!mask[i] || visited[i]) continue;
      visited[i] = 1;
      queue.length = 0;
      queue.push(gx, gy);

      let sumX = 0, sumY = 0, count = 0;
      let sumR = 0, sumG = 0, sumB = 0;
      let sumS = 0, sumV = 0;
      let cMinX = gx, cMaxX = gx, cMinY = gy, cMaxY = gy;

      while (queue.length > 0) {
        const cy = queue.pop();
        const cx = queue.pop();
        const px = Math.min(width - 1, minX + cx * step);
        const py = Math.min(height - 1, minY + cy * step);
        const pIdx = (py * width + px) * 4;
        const r = data[pIdx];
        const g = data[pIdx + 1];
        const b = data[pIdx + 2];
        const hsv = rgbToHsv(r, g, b);

        sumX += px;
        sumY += py;
        sumR += r;
        sumG += g;
        sumB += b;
        sumS += hsv.s;
        sumV += hsv.v;
        count++;

        if (cx < cMinX) cMinX = cx;
        if (cx > cMaxX) cMaxX = cx;
        if (cy < cMinY) cMinY = cy;
        if (cy > cMaxY) cMaxY = cy;

        const neighbors = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const ni = ny * gw + nx;
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            queue.push(nx, ny);
          }
        }
      }

      if (count < 4) continue;
      const compW = (cMaxX - cMinX + 1) * step;
      const compH = (cMaxY - cMinY + 1) * step;
      const aspect = compW / Math.max(1, compH);
      if (aspect < 0.45 || aspect > 2.3) continue;

      const maxBallPx = Math.max(bboxW, bboxH) * 0.14;
      if (compW > maxBallPx || compH > maxBallPx) continue;

      const cxPx = sumX / count;
      const cyPx = sumY / count;
      const tablePt = applyHomography(H, cxPx, cyPx);
      if (!tablePt) continue;

      // Ignore pocket corner cutouts and out-of-bounds noise
      if (tablePt.x < R * 0.65 || tablePt.x > L - R * 0.65 || tablePt.y < R * 0.65 || tablePt.y > W - R * 0.65) {
        continue;
      }

      const avgR = Math.round(sumR / count);
      const avgG = Math.round(sumG / count);
      const avgB = Math.round(sumB / count);
      const avgS = sumS / count;
      const avgV = sumV / count;
      const whiteness = avgV - avgS * 1.15;

      clusters.push({
        x: tablePt.x,
        y: tablePt.y,
        area: count * step * step,
        avgR,
        avgG,
        avgB,
        avgS,
        avgV,
        whiteness,
        color: `rgb(${avgR}, ${avgG}, ${avgB})`,
      });
    }
  }

  // Deduplicate overlapping clusters (keep larger cluster)
  clusters.sort((a, b) => b.area - a.area);
  const deduped = [];
  for (const c of clusters) {
    const tooClose = deduped.some((existing) => Math.hypot(existing.x - c.x, existing.y - c.y) < R * 1.45);
    if (!tooClose) deduped.push(c);
    if (deduped.length >= maxBalls) break;
  }

  if (deduped.length === 0) return [];

  // Brightest, lowest-saturation valid cluster is classified as cue ball
  let cueIdx = 0;
  let bestWhiteness = -Infinity;
  for (let i = 0; i < deduped.length; i++) {
    const c = deduped[i];
    if (c.whiteness > bestWhiteness) {
      bestWhiteness = c.whiteness;
      cueIdx = i;
    }
  }

  const balls = [];
  let objNum = 1;
  for (let i = 0; i < deduped.length; i++) {
    const c = deduped[i];
    if (i === cueIdx && c.avgV > 0.50 && c.avgS < 0.38) {
      balls.push({
        id: 'cue',
        number: 0,
        isCue: true,
        x: c.x,
        y: c.y,
        color: BALL_COLORS.cue,
      });
    } else {
      const n = objNum++;
      balls.push({
        id: `d${n}`,
        number: n,
        isCue: false,
        x: c.x,
        y: c.y,
        color: c.color,
      });
    }
  }
  return balls;
}

/**
 * Temporal EMA smoother matching detected balls across frames to reduce jitter.
 */
export class BallTracker {
  constructor({ alpha = 0.35, matchDist = 0.14, maxMisses = 5 } = {}) {
    this.alpha = alpha;
    this.matchDist = matchDist;
    this.maxMisses = maxMisses;
    this.tracks = [];
  }

  reset() {
    this.tracks = [];
  }

  update(detections) {
    const unmatched = new Set(detections.map((_, i) => i));
    for (const track of this.tracks) {
      let bestIdx = -1;
      let bestD = this.matchDist;
      for (const idx of unmatched) {
        const d = detections[idx];
        if (Boolean(d.isCue) !== Boolean(track.isCue)) continue;
        const distVal = Math.hypot(d.x - track.x, d.y - track.y);
        if (distVal < bestD) {
          bestD = distVal;
          bestIdx = idx;
        }
      }
      if (bestIdx >= 0) {
        const det = detections[bestIdx];
        unmatched.delete(bestIdx);
        track.x += (det.x - track.x) * this.alpha;
        track.y += (det.y - track.y) * this.alpha;
        track.color = det.color;
        track.misses = 0;
      } else {
        track.misses++;
      }
    }

    for (const idx of unmatched) {
      const det = detections[idx];
      this.tracks.push({
        ...det,
        misses: 0,
      });
    }

    this.tracks = this.tracks.filter((t) => t.misses <= this.maxMisses);
    return this.tracks.map(({ misses, ...ball }) => ball);
  }
}
