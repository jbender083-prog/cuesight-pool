import { computeHomography, applyHomography, isConvexQuad } from './homography.js';
import {
  TABLE_SPECS,
  DEFAULT_DEMO_SCENARIOS,
  cloneBalls,
  clamp,
  findBestShots,
  describeSpin,
} from './physics.js';
import {
  FELT_PRESETS,
  sampleFeltHsv,
  estimateFeltQuad,
  detectBallsInFrame,
  BallTracker,
} from './vision.js';
import { WristController } from './wrist.js';
import {
  renderDemoTableScene,
  renderShotOverlay,
  renderCalibrationOverlay,
  renderStrikeWidget,
  renderOverlapWidget,
  makeTopDownProjection,
  getDefaultDemoQuad,
  projectedBallRadius,
} from './renderer.js';

const STORAGE_KEY = 'cuesight_pool_prefs_v1';
const SHOT_MODES = [
  { id: 'all', label: 'All', modes: ['direct', 'bank', 'kick'] },
  { id: 'direct', label: 'Direct', modes: ['direct'] },
  { id: 'bank', label: 'Bank', modes: ['bank'] },
  { id: 'kick', label: 'Kick', modes: ['kick'] },
];
const VIEW_MODES = [
  { id: 'viewfinder', label: 'View' },
  { id: 'topdown', label: 'HUD' },
  { id: 'calibrate', label: 'Cal' },
];

const dom = {
  stageCanvas: document.getElementById('stageCanvas'),
  strikeCanvas: document.getElementById('strikeCanvas'),
  overlapCanvas: document.getElementById('overlapCanvas'),
  spinPadCanvas: document.getElementById('spinPadCanvas'),
  cameraVideo: document.getElementById('cameraVideo'),

  statusBadge: document.getElementById('statusBadge'),
  wristBadge: document.getElementById('wristBadge'),
  shotReadout: document.getElementById('shotReadout'),
  shotType: document.getElementById('shotType'),
  shotCut: document.getElementById('shotCut'),
  shotOverlap: document.getElementById('shotOverlap'),
  shotScore: document.getElementById('shotScore'),

  strikeLabel: document.getElementById('strikeLabel'),
  overlapKicker: document.getElementById('overlapKicker'),
  overlapLabel: document.getElementById('overlapLabel'),

  noticeBanner: document.getElementById('noticeBanner'),
  noticeText: document.getElementById('noticeText'),
  btnDismissNotice: document.getElementById('btnDismissNotice'),

  cardStrike: document.getElementById('cardStrike'),
  btnCamera: document.getElementById('btnCamera'),
  btnCameraLabel: document.getElementById('btnCameraLabel'),
  btnBest: document.getElementById('btnBest'),
  btnLock: document.getElementById('btnLock'),
  btnLockLabel: document.getElementById('btnLockLabel'),
  btnSpin: document.getElementById('btnSpin'),
  btnShotMode: document.getElementById('btnShotMode'),
  btnShotModeLabel: document.getElementById('btnShotModeLabel'),
  btnView: document.getElementById('btnView'),
  btnViewLabel: document.getElementById('btnViewLabel'),

  panelSpin: document.getElementById('panelSpin'),
  btnCloseSpin: document.getElementById('btnCloseSpin'),
  spinUp: document.getElementById('spinUp'),
  spinDown: document.getElementById('spinDown'),
  spinLeft: document.getElementById('spinLeft'),
  spinRight: document.getElementById('spinRight'),
  spinCenter: document.getElementById('spinCenter'),
  btnToggleWrist: document.getElementById('btnToggleWrist'),
  btnRezeroWrist: document.getElementById('btnRezeroWrist'),
  wristStatusText: document.getElementById('wristStatusText'),
  simWristSlider: document.getElementById('simWristSlider'),
  simWristVal: document.getElementById('simWristVal'),

  panelCalibrate: document.getElementById('panelCalibrate'),
  btnCloseCal: document.getElementById('btnCloseCal'),
  btnAutoSampleFelt: document.getElementById('btnAutoSampleFelt'),
  btnAutoFitFelt: document.getElementById('btnAutoFitFelt'),
  btnResetQuad: document.getElementById('btnResetQuad'),
  cornerLeft: document.getElementById('cornerLeft'),
  cornerRight: document.getElementById('cornerRight'),
  cornerUp: document.getElementById('cornerUp'),
  cornerDown: document.getElementById('cornerDown'),
};

const stageCtx = dom.stageCanvas.getContext('2d');
const strikeCtx = dom.strikeCanvas.getContext('2d');
const overlapCtx = dom.overlapCanvas.getContext('2d');
const spinPadCtx = dom.spinPadCanvas.getContext('2d');

// Offscreen canvas for CV frame sampling
const cvCanvas = document.createElement('canvas');
const cvCtx = cvCanvas.getContext('2d', { willReadFrequently: true });

const tracker = new BallTracker({ alpha: 0.35, matchDist: 0.14, maxMisses: 6 });

const state = {
  width: 600,
  height: 600,
  dpr: 1,

  tableSize: '8ft',
  feltPresetId: 'green',
  customFeltRange: null,
  feedOpacity: 1,

  viewModeIdx: 0, // viewfinder | topdown | calibrate
  shotModeIdx: 0, // all | direct | bank | kick
  scenarioIdx: 0,

  balls: cloneBalls(DEFAULT_DEMO_SCENARIOS[0].balls),
  selectedTargetId: null,
  rankedShots: [],
  activeShotIdx: 0,

  spinX: 0,
  spinY: 0,

  quadNorm: null, // 4 normalized points {x:0..1, y:0..1}
  activeCornerIdx: 0,

  cameraActive: false,
  cameraStream: null,
  cameraRequestId: 0,
  locked: false,
  lastCvTime: 0,

  panelOpen: null, // null | 'spin' | 'calibrate'
  historyDepth: 0,

  drag: null, // { type: 'ball'|'corner'|'spin', id?, pointerId }
  dirty: true,
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.tableSize && TABLE_SPECS[data.tableSize]) state.tableSize = data.tableSize;
    if (data.feltPresetId && FELT_PRESETS[data.feltPresetId]) state.feltPresetId = data.feltPresetId;
    if (typeof data.feedOpacity === 'number') state.feedOpacity = clamp(data.feedOpacity, 0, 1);
    if (Array.isArray(data.quadNorm) && data.quadNorm.length === 4) {
      const valid = data.quadNorm.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
      if (valid) state.quadNorm = data.quadNorm;
    }
  } catch {
    // Ignore storage read errors in restricted webviews
  }
}

function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        tableSize: state.tableSize,
        feltPresetId: state.feltPresetId,
        feedOpacity: state.feedOpacity,
        quadNorm: state.quadNorm,
      }),
    );
  } catch {
    // Ignore storage write errors
  }
}

function getTableSpec() {
  return TABLE_SPECS[state.tableSize] || TABLE_SPECS['8ft'];
}

function getFeltRange() {
  if (state.feltPresetId === 'custom' && state.customFeltRange) {
    return state.customFeltRange;
  }
  return FELT_PRESETS[state.feltPresetId] || FELT_PRESETS.green;
}

function getQuadPx() {
  if (state.quadNorm) {
    const q = state.quadNorm.map((p) => ({
      x: clamp(p.x, 0.02, 0.98) * state.width,
      y: clamp(p.y, 0.08, 0.90) * state.height,
    }));
    if (isConvexQuad(q, 400)) return q;
  }
  return getDefaultDemoQuad(state.width, state.height);
}

function setQuadFromPx(quadPx) {
  if (!isConvexQuad(quadPx, 400)) return false;
  state.quadNorm = quadPx.map((p) => ({
    x: clamp(p.x / Math.max(1, state.width), 0.02, 0.98),
    y: clamp(p.y / Math.max(1, state.height), 0.08, 0.90),
  }));
  savePrefs();
  state.dirty = true;
  return true;
}

function resetQuad() {
  state.quadNorm = null;
  savePrefs();
  state.dirty = true;
}

function showNotice(msg, autoHideMs = 6000) {
  dom.noticeText.textContent = msg;
  dom.noticeBanner.hidden = false;
  if (showNotice._timer) window.clearTimeout(showNotice._timer);
  if (autoHideMs > 0) {
    showNotice._timer = window.setTimeout(() => {
      dom.noticeBanner.hidden = true;
    }, autoHideMs);
  }
}

function hideNotice() {
  if (showNotice._timer) window.clearTimeout(showNotice._timer);
  dom.noticeBanner.hidden = true;
}

// Compute active projection function and its inverse
function getActiveProjection() {
  const tableSpec = getTableSpec();
  const { L, W } = tableSpec;
  const viewMode = VIEW_MODES[state.viewModeIdx].id;

  if (viewMode === 'topdown') {
    const padTop = state.width <= 640 ? 78 : 74;
    const padBottom = state.width <= 640 ? 132 : 148;
    const padSide = clamp(state.width * 0.06, 16, 48);
    const availW = Math.max(120, state.width - padSide * 2);
    const availH = Math.max(80, state.height - padTop - padBottom);
    const scale = Math.min(availW / L, availH / W);
    const offsetX = (state.width - L * scale) * 0.5;
    const offsetY = padTop + (availH - W * scale) * 0.5;
    return {
      isTopDown: true,
      project: (tx, ty) => ({ x: offsetX + tx * scale, y: offsetY + ty * scale }),
      unproject: (sx, sy) => ({ x: (sx - offsetX) / scale, y: (sy - offsetY) / scale }),
      quadPx: getQuadPx(),
    };
  }

  const quadPx = getQuadPx();
  const tableCorners = [
    { x: 0, y: 0 },
    { x: L, y: 0 },
    { x: L, y: W },
    { x: 0, y: W },
  ];
  const H = computeHomography(tableCorners, quadPx);
  const Hinv = computeHomography(quadPx, tableCorners);
  if (!H || !Hinv) {
    const fallbackProject = makeTopDownProjection(state.width, state.height, tableSpec, 80, 140, 24);
    return {
      isTopDown: true,
      project: fallbackProject,
      unproject: () => null,
      quadPx,
    };
  }

  return {
    isTopDown: false,
    project: (tx, ty) => applyHomography(H, tx, ty),
    unproject: (sx, sy) => applyHomography(Hinv, sx, sy),
    quadPx,
  };
}

function recomputeShots(keepActiveId = true) {
  const cue = state.balls.find((b) => b.isCue);
  const modeDef = SHOT_MODES[state.shotModeIdx];
  const tableSpec = getTableSpec();

  if (!cue || state.balls.length < 2) {
    state.rankedShots = [];
    state.activeShotIdx = 0;
    updateHudText();
    return;
  }

  const prevShot = state.rankedShots[state.activeShotIdx];
  const prevTargetId = keepActiveId && (state.selectedTargetId || prevShot?.targetId);
  const prevPocketId = keepActiveId && prevShot?.pocketId;

  const shots = findBestShots({
    cue,
    balls: state.balls,
    tableSpec,
    allowedModes: modeDef.modes,
    spinX: state.spinX,
    spinY: state.spinY,
    limit: 14,
  });

  state.rankedShots = shots;
  if (shots.length === 0) {
    state.activeShotIdx = 0;
  } else if (prevTargetId && keepActiveId) {
    const exactIdx = shots.findIndex((s) => s.targetId === prevTargetId && (!prevPocketId || s.pocketId === prevPocketId));
    const targetIdx = shots.findIndex((s) => s.targetId === prevTargetId);
    state.activeShotIdx = exactIdx >= 0 ? exactIdx : targetIdx >= 0 ? targetIdx : 0;
  } else {
    state.activeShotIdx = Math.min(state.activeShotIdx, shots.length - 1);
  }
  updateHudText();
}

function getActiveShot() {
  return state.rankedShots[state.activeShotIdx] || null;
}

function updateHudText() {
  const shot = getActiveShot();
  const modeDef = SHOT_MODES[state.shotModeIdx];
  const viewDef = VIEW_MODES[state.viewModeIdx];

  dom.btnShotModeLabel.textContent = modeDef.label;
  dom.btnViewLabel.textContent = viewDef.label;
  dom.btnView.classList.toggle('is-active', viewDef.id !== 'viewfinder');

  if (state.cameraActive) {
    dom.statusBadge.textContent = state.locked ? 'LOCKED' : 'LIVE';
    dom.statusBadge.className = `status-badge ${state.locked ? 'status-locked' : 'status-live'}`;
    dom.btnCameraLabel.textContent = 'Stop';
    dom.btnCamera.classList.add('is-live');
    dom.btnLockLabel.textContent = state.locked ? 'Unlock' : 'Lock';
    dom.btnLock.classList.toggle('is-active', state.locked);
  } else {
    dom.statusBadge.textContent = 'DEMO';
    dom.statusBadge.className = 'status-badge status-demo';
    dom.btnCameraLabel.textContent = 'Camera';
    dom.btnCamera.classList.remove('is-live');
    dom.btnLockLabel.textContent = 'Re-rack';
    dom.btnLock.classList.remove('is-active');
  }

  dom.strikeLabel.textContent = describeSpin(state.spinX, state.spinY);

  if (!shot) {
    dom.shotType.textContent = 'NO SHOT';
    dom.shotCut.textContent = '--';
    dom.shotOverlap.textContent = 'AIM';
    dom.shotScore.textContent = '--';
    dom.shotReadout.classList.remove('is-danger');
    dom.overlapKicker.textContent = 'AIM TARGET';
    dom.overlapLabel.textContent = 'NO SHOT';
  } else {
    const cutStr = `${Math.round(shot.cutDeg)}°`;
    let typeText = shot.label;
    if (shot.scratchRisk) typeText = `${shot.type.toUpperCase()} · SCRATCH`;
    else if (shot.blocked) typeText = `${shot.type.toUpperCase()} · BLOCKED`;

    dom.shotType.textContent = typeText;
    dom.shotCut.textContent = cutStr;
    dom.shotOverlap.textContent = shot.overlapLabel;
    dom.shotScore.textContent = `${shot.adjustedScore}%`;
    dom.shotReadout.classList.toggle('is-danger', Boolean(shot.blocked || shot.scratchRisk));

    dom.overlapKicker.textContent = shot.rail ? shot.rail.toUpperCase() : `#${shot.targetNumber} → ${shot.pocketId}`;
    dom.overlapLabel.textContent = `${shot.overlapLabel} · ${cutStr}`;
  }

  // Sync panel chips & aria-pressed state (always runs, even when !shot)
  document.querySelectorAll('[data-felt]').forEach((btn) => {
    const active = btn.dataset.felt === state.feltPresetId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-size]').forEach((btn) => {
    const active = btn.dataset.size === state.tableSize;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-opacity]').forEach((btn) => {
    const active = Math.abs(Number(btn.dataset.opacity) - state.feedOpacity) < 0.05;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-corner]').forEach((btn) => {
    const active = Number(btn.dataset.corner) === state.activeCornerIdx;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  // Always redraw compact HUD widgets so stale graphics never linger
  renderStrikeWidget(strikeCtx, dom.strikeCanvas.width, dom.strikeCanvas.height, state.spinX, state.spinY);
  renderOverlapWidget(overlapCtx, dom.overlapCanvas.width, dom.overlapCanvas.height, shot);
  renderStrikeWidget(spinPadCtx, dom.spinPadCanvas.width, dom.spinPadCanvas.height, state.spinX, state.spinY);
}

function setSpin(sx, sy, syncSlider = true) {
  let nx = clamp(sx, -1, 1);
  let ny = clamp(sy, -1, 1);
  const mag = Math.hypot(nx, ny);
  if (mag > 1) {
    nx /= mag;
    ny /= mag;
  }
  state.spinX = Math.round(nx * 100) / 100;
  state.spinY = Math.round(ny * 100) / 100;
  if (syncSlider) {
    const pct = Math.round(state.spinX * 100);
    dom.simWristSlider.value = String(pct);
    dom.simWristVal.textContent = `${pct}%`;
  }
  recomputeShots(true);
  state.dirty = true;
}

// Meta Neural Band wrist roll controller
const wristCtrl = new WristController({
  onStatus(status, message) {
    dom.wristStatusText.textContent = message;
    const isActive = status === 'active' || status === 'settling';
    dom.wristBadge.hidden = !isActive;
    dom.wristBadge.textContent = status === 'active' ? 'BAND ON' : 'BAND...';
    dom.btnToggleWrist.textContent = isActive || status === 'searching' ? 'Disable Wrist Roll' : 'Enable Wrist Roll';
    dom.btnToggleWrist.classList.toggle('is-active', isActive);
    dom.btnToggleWrist.setAttribute('aria-pressed', String(isActive || status === 'searching'));
    dom.btnRezeroWrist.hidden = status !== 'active';
  },
  onRoll(deltaRad) {
    // +/- 55 degrees wrist twist maps to full -1..+1 side English
    const mapped = clamp(deltaRad / 0.96, -1, 1);
    setSpin(mapped, state.spinY, true);
  },
});

function syncPanelClass() {
  document.body.classList.toggle('has-panel-open', Boolean(state.panelOpen));
}

// Panel management with capped history depth (<= 2) for glasses Back button support
function openPanel(name) {
  const next = state.panelOpen === name ? null : name;
  state.panelOpen = next;
  dom.panelSpin.hidden = next !== 'spin';
  dom.panelCalibrate.hidden = next !== 'calibrate';
  dom.btnSpin.setAttribute('aria-expanded', String(next === 'spin'));
  dom.btnSpin.classList.toggle('is-active', next === 'spin');
  syncPanelClass();

  if (next && state.historyDepth < 2) {
    try {
      window.history.pushState({ cuesightPanel: next }, '');
      state.historyDepth++;
    } catch {
      // Ignore history API limits
    }
  }
  if (next === 'spin') {
    renderStrikeWidget(spinPadCtx, dom.spinPadCanvas.width, dom.spinPadCanvas.height, state.spinX, state.spinY);
  }
  state.dirty = true;
}

function closePanels() {
  if (!state.panelOpen) return;
  const wasCalibrate = state.panelOpen === 'calibrate';
  state.panelOpen = null;
  dom.panelSpin.hidden = true;
  dom.panelCalibrate.hidden = true;
  dom.btnSpin.setAttribute('aria-expanded', 'false');
  dom.btnSpin.classList.remove('is-active');
  syncPanelClass();
  if (wasCalibrate && VIEW_MODES[state.viewModeIdx].id === 'calibrate') {
    state.viewModeIdx = 0;
  }
  updateHudText();
  state.dirty = true;
}

window.addEventListener('popstate', () => {
  if (state.historyDepth > 0) state.historyDepth--;
  if (state.panelOpen) {
    closePanels();
  }
});

// Camera lifecycle with race-condition token guard
async function startCamera() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    showNotice('Camera API unavailable here. Using Demo Mode — open on Meta Ray-Ban Display over HTTPS for live feed.');
    return;
  }

  const reqId = ++state.cameraRequestId;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });

    // If user clicked Stop or hid the page while permission prompt was pending
    if (reqId !== state.cameraRequestId || document.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener('ended', () => {
        if (state.cameraStream === stream) {
          stopCamera(false);
          showNotice('Camera stream ended. Switched back to Demo Mode.');
        }
      });
    }

    state.cameraStream = stream;
    dom.cameraVideo.srcObject = stream;
    await dom.cameraVideo.play().catch(() => {});
    state.cameraActive = true;
    state.locked = false;
    tracker.reset();
    hideNotice();
    updateHudText();
    state.dirty = true;
  } catch (err) {
    if (reqId !== state.cameraRequestId) return;
    const name = err?.name || '';
    if (name === 'NotAllowedError') {
      showNotice('Camera permission denied. Enable camera access (and verified Developer Mode on glasses). Demo Mode stays ready.');
    } else if (name === 'NotFoundError') {
      showNotice('No camera found on this device. Demo Mode and Top-Down HUD remain active.');
    } else if (name === 'NotReadableError') {
      showNotice('Camera is busy in another app or call. Close it and tap Camera again.');
    } else if (name === 'OverconstrainedError') {
      showNotice('Camera could not match requested resolution. Falling back to Demo Mode.');
    } else {
      showNotice('Could not start camera viewfinder. Staying in Demo Mode.');
    }
    stopCamera(false);
  }
}

function stopCamera(resetToDemo = true) {
  state.cameraRequestId++;
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((t) => t.stop());
    state.cameraStream = null;
  }
  if (dom.cameraVideo.srcObject) {
    dom.cameraVideo.srcObject = null;
  }
  state.cameraActive = false;
  state.locked = false;
  tracker.reset();
  if (resetToDemo && (state.balls.length < 2 || !state.balls.some((b) => b.isCue))) {
    state.balls = cloneBalls(DEFAULT_DEMO_SCENARIOS[state.scenarioIdx].balls);
  }
  recomputeShots(false);
  state.dirty = true;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (state.cameraActive || state.cameraStream) {
      stopCamera(false);
    }
    if (wristCtrl.enabled) {
      wristCtrl.disable();
    }
  }
});

window.addEventListener('pagehide', () => {
  stopCamera(false);
  wristCtrl.disable();
});

// Capture current frame (live video OR rendered demo canvas) into CV ImageData
function grabFrameImageData() {
  const targetW = 480;
  const targetH = Math.max(240, Math.round((state.height / Math.max(1, state.width)) * targetW));
  if (cvCanvas.width !== targetW || cvCanvas.height !== targetH) {
    cvCanvas.width = targetW;
    cvCanvas.height = targetH;
  }
  if (state.cameraActive && dom.cameraVideo.readyState >= 2) {
    drawVideoCover(cvCtx, dom.cameraVideo, targetW, targetH);
    return cvCtx.getImageData(0, 0, targetW, targetH);
  }
  return null;
}

function drawVideoCover(ctx, video, width, height) {
  const vw = video.videoWidth || width;
  const vh = video.videoHeight || height;
  const scale = Math.max(width / vw, height / vh);
  const sw = width / scale;
  const sh = height / scale;
  const sx = (vw - sw) * 0.5;
  const sy = (vh - sh) * 0.5;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
}

function runLiveVisionStep(now) {
  if (!state.cameraActive || state.locked || now - state.lastCvTime < 120) return;
  state.lastCvTime = now;
  const frame = grabFrameImageData();
  if (!frame) return;

  const scaleX = frame.width / Math.max(1, state.width);
  const scaleY = frame.height / Math.max(1, state.height);
  const quadCv = getQuadPx().map((p) => ({ x: p.x * scaleX, y: p.y * scaleY }));

  const detected = detectBallsInFrame(frame, {
    quad: quadCv,
    feltRange: getFeltRange(),
    tableSpec: getTableSpec(),
  });
  if (detected.length > 0) {
    state.balls = tracker.update(detected);
    recomputeShots(true);
    state.dirty = true;
  }
}

function renderStage() {
  const ctx = stageCtx;
  const { width, height, dpr } = state;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Always start pure black for Meta Ray-Ban Display additive lens
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  const tableSpec = getTableSpec();
  const { isTopDown, project, quadPx } = getActiveProjection();
  const viewMode = VIEW_MODES[state.viewModeIdx].id;
  const felt = getFeltRange();
  const shot = getActiveShot();

  if (isTopDown) {
    renderShotOverlay(ctx, project, shot, state.balls, tableSpec, {
      showTableBounds: true,
      showHandles: true,
      showBallLabels: true,
      isTopDown: true,
    });
  } else {
    if (state.feedOpacity > 0.01) {
      ctx.save();
      ctx.globalAlpha = state.feedOpacity;
      if (state.cameraActive && dom.cameraVideo.readyState >= 2) {
        drawVideoCover(ctx, dom.cameraVideo, width, height);
      } else {
        renderDemoTableScene(ctx, width, height, quadPx, state.balls, felt.cssColor, tableSpec);
      }
      ctx.restore();
    }

    renderShotOverlay(ctx, project, shot, state.balls, tableSpec, {
      showTableBounds: state.feedOpacity < 0.99 || state.cameraActive || viewMode === 'calibrate',
      showHandles: true,
      showBallLabels: true,
      isTopDown: false,
    });

    if (viewMode === 'calibrate') {
      renderCalibrationOverlay(ctx, quadPx, state.activeCornerIdx);
    }
  }

  ctx.restore();
  state.dirty = false;
}

function tick(now) {
  if (state.cameraActive && !state.locked) {
    runLiveVisionStep(now);
    state.dirty = true;
  }
  if (state.dirty) {
    renderStage();
  }
  window.requestAnimationFrame(tick);
}

// High-DPI responsive canvas sizing
function resizeStage() {
  const rect = dom.stageCanvas.getBoundingClientRect();
  const w = Math.max(240, Math.round(rect.width || window.innerWidth));
  const h = Math.max(240, Math.round(rect.height || window.innerHeight));
  const dpr = clamp(window.devicePixelRatio || 1, 1, 2);

  state.width = w;
  state.height = h;
  state.dpr = dpr;
  dom.stageCanvas.width = Math.round(w * dpr);
  dom.stageCanvas.height = Math.round(h * dpr);
  state.dirty = true;
  updateHudText();
}

function getCanvasPointerPos(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

// Stage pointer interaction: drag calibration corners, drag cue/object balls, or tap ball to target
dom.stageCanvas.addEventListener('pointerdown', (e) => {
  if (state.panelOpen === 'spin') return;
  const pt = getCanvasPointerPos(dom.stageCanvas, e);
  const viewMode = VIEW_MODES[state.viewModeIdx].id;
  const { project, quadPx } = getActiveProjection();

  if (viewMode === 'calibrate') {
    let bestIdx = -1;
    let bestD = 32;
    quadPx.forEach((c, idx) => {
      const d = Math.hypot(c.x - pt.x, c.y - pt.y);
      if (d < bestD) {
        bestD = d;
        bestIdx = idx;
      }
    });
    if (bestIdx >= 0) {
      state.activeCornerIdx = bestIdx;
      state.drag = { type: 'corner', idx: bestIdx, pointerId: e.pointerId };
      try { dom.stageCanvas.setPointerCapture(e.pointerId); } catch {}
      updateHudText();
      state.dirty = true;
    }
    return;
  }

  // Hit-test balls
  const tableSpec = getTableSpec();
  let bestBall = null;
  let bestD = 34;
  for (const b of state.balls) {
    const sp = project(b.x, b.y);
    if (!sp) continue;
    const br = projectedBallRadius(project, b.x, b.y, tableSpec.ballRadius);
    const hitR = Math.max(22, br + 12);
    const d = Math.hypot(sp.x - pt.x, sp.y - pt.y);
    if (d < hitR && d < bestD) {
      bestD = d;
      bestBall = b;
    }
  }
  if (bestBall) {
    if (!bestBall.isCue) {
      state.selectedTargetId = bestBall.id;
      recomputeShots(true);
    }
    state.drag = { type: 'ball', id: bestBall.id, pointerId: e.pointerId };
    try { dom.stageCanvas.setPointerCapture(e.pointerId); } catch {}
    state.dirty = true;
  }
});

dom.stageCanvas.addEventListener('pointermove', (e) => {
  if (!state.drag || state.drag.pointerId !== e.pointerId) return;
  const pt = getCanvasPointerPos(dom.stageCanvas, e);

  if (state.drag.type === 'corner') {
    const q = getQuadPx().map((c) => ({ ...c }));
    q[state.drag.idx] = {
      x: clamp(pt.x, 12, state.width - 12),
      y: clamp(pt.y, 64, state.height - 80),
    };
    setQuadFromPx(q);
    return;
  }

  if (state.drag.type === 'ball') {
    const { unproject } = getActiveProjection();
    const tp = unproject(pt.x, pt.y);
    if (!tp) return;
    const { L, W, ballRadius: R } = getTableSpec();
    const b = state.balls.find((item) => item.id === state.drag.id);
    if (!b) return;
    b.x = clamp(tp.x, R + 0.01, L - R - 0.01);
    b.y = clamp(tp.y, R + 0.01, W - R - 0.01);
    recomputeShots(true);
    state.dirty = true;
  }
});

function releaseStageDrag(e) {
  if (state.drag && state.drag.pointerId === e.pointerId) {
    try { dom.stageCanvas.releasePointerCapture(e.pointerId); } catch {}
    state.drag = null;
  }
}
dom.stageCanvas.addEventListener('pointerup', releaseStageDrag);
dom.stageCanvas.addEventListener('pointercancel', releaseStageDrag);

// Spin pad pointer drag
function updateSpinFromPadEvent(e) {
  const rect = dom.spinPadCanvas.getBoundingClientRect();
  const cx = rect.width * 0.5;
  const cy = rect.height * 0.5;
  const r = Math.min(rect.width, rect.height) * 0.34;
  const dx = (e.clientX - rect.left - cx) / Math.max(1, r);
  const dy = -(e.clientY - rect.top - cy) / Math.max(1, r);
  setSpin(dx, dy, true);
}

dom.spinPadCanvas.addEventListener('pointerdown', (e) => {
  state.drag = { type: 'spin', pointerId: e.pointerId };
  try { dom.spinPadCanvas.setPointerCapture(e.pointerId); } catch {}
  updateSpinFromPadEvent(e);
});
dom.spinPadCanvas.addEventListener('pointermove', (e) => {
  if (!state.drag || state.drag.type !== 'spin' || state.drag.pointerId !== e.pointerId) return;
  updateSpinFromPadEvent(e);
});
dom.spinPadCanvas.addEventListener('pointerup', (e) => {
  if (state.drag && state.drag.type === 'spin' && state.drag.pointerId === e.pointerId) {
    try { dom.spinPadCanvas.releasePointerCapture(e.pointerId); } catch {}
    state.drag = null;
  }
});
dom.spinPadCanvas.addEventListener('pointercancel', (e) => {
  if (state.drag && state.drag.type === 'spin' && state.drag.pointerId === e.pointerId) {
    state.drag = null;
  }
});

// Action dock buttons
dom.btnCamera.addEventListener('click', () => {
  if (state.cameraActive) stopCamera(true);
  else startCamera();
});

dom.btnBest.addEventListener('click', () => {
  if (state.rankedShots.length === 0) return;
  if (state.selectedTargetId !== null) {
    state.selectedTargetId = null;
    state.activeShotIdx = 0;
  } else {
    state.activeShotIdx = (state.activeShotIdx + 1) % Math.min(5, state.rankedShots.length);
  }
  updateHudText();
  state.dirty = true;
});

dom.btnLock.addEventListener('click', () => {
  if (state.cameraActive) {
    state.locked = !state.locked;
    updateHudText();
    state.dirty = true;
  } else {
    state.scenarioIdx = (state.scenarioIdx + 1) % DEFAULT_DEMO_SCENARIOS.length;
    state.balls = cloneBalls(DEFAULT_DEMO_SCENARIOS[state.scenarioIdx].balls);
    state.selectedTargetId = null;
    state.activeShotIdx = 0;
    recomputeShots(false);
    showNotice(`Demo Rack: ${DEFAULT_DEMO_SCENARIOS[state.scenarioIdx].name}`, 2500);
    state.dirty = true;
  }
});

dom.btnSpin.addEventListener('click', () => openPanel('spin'));
dom.cardStrike.addEventListener('click', () => openPanel('spin'));
dom.btnCloseSpin.addEventListener('click', () => closePanels());

dom.btnShotMode.addEventListener('click', () => {
  state.shotModeIdx = (state.shotModeIdx + 1) % SHOT_MODES.length;
  state.activeShotIdx = 0;
  state.selectedTargetId = null;
  recomputeShots(false);
  state.dirty = true;
});

dom.btnView.addEventListener('click', () => {
  state.viewModeIdx = (state.viewModeIdx + 1) % VIEW_MODES.length;
  const viewId = VIEW_MODES[state.viewModeIdx].id;
  if (viewId === 'calibrate') {
    state.panelOpen = 'calibrate';
    dom.panelCalibrate.hidden = false;
    dom.panelSpin.hidden = true;
    dom.btnSpin.setAttribute('aria-expanded', 'false');
    dom.btnSpin.classList.remove('is-active');
    if (state.historyDepth < 2) {
      try {
        window.history.pushState({ cuesightPanel: 'calibrate' }, '');
        state.historyDepth++;
      } catch {}
    }
  } else if (state.panelOpen === 'calibrate') {
    state.panelOpen = null;
    dom.panelCalibrate.hidden = true;
  }
  syncPanelClass();
  updateHudText();
  state.dirty = true;
});

dom.btnCloseCal.addEventListener('click', () => {
  state.viewModeIdx = 0;
  closePanels();
});

dom.btnDismissNotice.addEventListener('click', hideNotice);

// Spin presets & nudge controls
document.querySelectorAll('[data-spin]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [sx, sy] = btn.dataset.spin.split(',').map(Number);
    setSpin(sx, sy, true);
  });
});

dom.spinUp.addEventListener('click', () => setSpin(state.spinX, state.spinY + 0.25));
dom.spinDown.addEventListener('click', () => setSpin(state.spinX, state.spinY - 0.25));
dom.spinLeft.addEventListener('click', () => setSpin(state.spinX - 0.25, state.spinY));
dom.spinRight.addEventListener('click', () => setSpin(state.spinX + 0.25, state.spinY));
dom.spinCenter.addEventListener('click', () => setSpin(0, 0));

dom.simWristSlider.addEventListener('input', () => {
  const pct = Number(dom.simWristSlider.value);
  dom.simWristVal.textContent = `${pct}%`;
  setSpin(pct / 100, state.spinY, false);
});

dom.btnToggleWrist.addEventListener('click', () => {
  if (wristCtrl.enabled) wristCtrl.disable();
  else wristCtrl.enable();
});
dom.btnRezeroWrist.addEventListener('click', () => wristCtrl.rezero());

// Calibration controls
document.querySelectorAll('[data-felt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.feltPresetId = btn.dataset.felt;
    savePrefs();
    updateHudText();
    state.dirty = true;
  });
});

document.querySelectorAll('[data-size]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tableSize = btn.dataset.size;
    savePrefs();
    recomputeShots(true);
    state.dirty = true;
  });
});

document.querySelectorAll('[data-opacity]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.feedOpacity = Number(btn.dataset.opacity);
    savePrefs();
    updateHudText();
    state.dirty = true;
  });
});

document.querySelectorAll('[data-corner]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.activeCornerIdx = Number(btn.dataset.corner);
    updateHudText();
    state.dirty = true;
  });
});

function nudgeCorner(dx, dy) {
  const q = getQuadPx().map((c) => ({ ...c }));
  q[state.activeCornerIdx] = {
    x: clamp(q[state.activeCornerIdx].x + dx, 12, state.width - 12),
    y: clamp(q[state.activeCornerIdx].y + dy, 64, state.height - 80),
  };
  setQuadFromPx(q);
}
dom.cornerLeft.addEventListener('click', () => nudgeCorner(-14, 0));
dom.cornerRight.addEventListener('click', () => nudgeCorner(14, 0));
dom.cornerUp.addEventListener('click', () => nudgeCorner(0, -14));
dom.cornerDown.addEventListener('click', () => nudgeCorner(0, 14));

dom.btnAutoSampleFelt.addEventListener('click', () => {
  const frame = grabFrameImageData();
  if (!frame) {
    showNotice('Auto Sample reads the live camera. Tap Camera first or pick a preset color.');
    return;
  }
  const scaleX = frame.width / Math.max(1, state.width);
  const scaleY = frame.height / Math.max(1, state.height);
  const quadCv = getQuadPx().map((p) => ({ x: p.x * scaleX, y: p.y * scaleY }));
  const sampled = sampleFeltHsv(frame, quadCv);
  if (sampled) {
    state.customFeltRange = sampled;
    state.feltPresetId = 'custom';
    showNotice('Felt color sampled from center of table.', 2500);
    updateHudText();
  } else {
    showNotice('Could not sample felt color. Ensure the table fills the quad.');
  }
});

dom.btnAutoFitFelt.addEventListener('click', () => {
  const frame = grabFrameImageData();
  if (!frame) {
    showNotice('Auto-Fit needs a live camera frame. Drag corners manually in Demo Mode.');
    return;
  }
  const est = estimateFeltQuad(frame, getFeltRange());
  if (!est) {
    showNotice('Could not detect felt boundary. Adjust lighting or pick felt color.');
    return;
  }
  const scaleX = state.width / frame.width;
  const scaleY = state.height / frame.height;
  const scaled = est.map((p) => ({ x: p.x * scaleX, y: p.y * scaleY }));
  if (setQuadFromPx(scaled)) {
    showNotice('Corners fitted to detected table felt.', 2500);
  }
});

dom.btnResetQuad.addEventListener('click', () => {
  resetQuad();
  showNotice('Corners reset to default perspective.', 2000);
});

// Escape closes open overlay panel without interfering with normal button Arrow/Enter nav
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.panelOpen) {
    closePanels();
  }
});

// Optional WebMCP voice tool registration for Meta AI on Ray-Ban Display
function registerWebMcpTools() {
  const mc = document.modelContext;
  if (!mc || typeof mc.registerTool !== 'function') return;
  try {
    mc.registerTool({
      name: 'recommend_best_shot',
      description: 'Select the easiest makeable shot on the pool table and return cut angle and overlap.',
      execute: async () => {
        state.selectedTargetId = null;
        state.activeShotIdx = 0;
        recomputeShots(false);
        const s = getActiveShot();
        state.dirty = true;
        return s
          ? { type: s.type, targetBall: s.targetNumber, pocket: s.pocketLabel, cutDeg: Math.round(s.cutDeg), overlap: s.overlapLabel, score: s.adjustedScore }
          : { error: 'No makeable shots found' };
      },
    });
    mc.registerTool({
      name: 'set_cue_spin',
      description: 'Set cue-ball strike position for stun, follow, draw, or left/right English.',
      inputSchema: {
        type: 'object',
        properties: {
          spinX: { type: 'number', minimum: -1, maximum: 1 },
          spinY: { type: 'number', minimum: -1, maximum: 1 },
        },
      },
      execute: async ({ spinX = 0, spinY = 0 } = {}) => {
        setSpin(Number(spinX) || 0, Number(spinY) || 0, true);
        return { spin: describeSpin(state.spinX, state.spinY) };
      },
    });
    mc.registerTool({
      name: 'set_shot_mode',
      description: 'Filter shot solver to all, direct, bank, or kick.',
      inputSchema: {
        type: 'object',
        properties: { mode: { type: 'string', enum: ['all', 'direct', 'bank', 'kick'] } },
      },
      execute: async ({ mode = 'all' } = {}) => {
        const idx = SHOT_MODES.findIndex((m) => m.id === mode);
        if (idx >= 0) {
          state.shotModeIdx = idx;
          state.activeShotIdx = 0;
          state.selectedTargetId = null;
          recomputeShots(false);
          state.dirty = true;
        }
        return { mode: SHOT_MODES[state.shotModeIdx].id };
      },
    });
    mc.registerTool({
      name: 'toggle_frame_lock',
      description: 'Freeze or unfreeze live detected balls on the pool table.',
      execute: async () => {
        if (state.cameraActive) {
          state.locked = !state.locked;
          updateHudText();
          state.dirty = true;
        }
        return { locked: state.locked, cameraActive: state.cameraActive };
      },
    });
  } catch {
    // WebMCP preview is optional
  }
}

// Init
loadPrefs();
resizeStage();
window.addEventListener('resize', resizeStage);
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(resizeStage).observe(dom.stageCanvas);
}
recomputeShots(false);
registerWebMcpTools();
window.requestAnimationFrame(tick);
