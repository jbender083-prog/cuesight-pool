/**
 * Meta Neural Band wrist orientation controller.
 * Follows Meta Ray-Ban Display RelativeOrientationSensor ('emg-wrist') guidelines:
 * - Never feature-detect with bare typeof RelativeOrientationSensor
 * - Poll for RelativeOrientationSensor.__imuQuatWrapped
 * - Reorder quaternion according to __imuQuatOrder ('wxyz' default fallback) -> [x, y, z, w]
 * - Derive gravity-anchored forearm roll around local +Y axis (world up +Z)
 * - Discard settling samples, keep one active subscription, 7s silence backstop
 */

export function reorderQuaternion(q, order = 'wxyz') {
  if (!q || q.length < 4) return null;
  const a = Number(q[0]);
  const b = Number(q[1]);
  const c = Number(q[2]);
  const d = Number(q[3]);
  if (![a, b, c, d].every(Number.isFinite)) return null;

  let x, y, z, w;
  if (order === 'xyzw') {
    [x, y, z, w] = [a, b, c, d];
  } else {
    // 'wxyz' shifted order used on current MRBD builds
    [w, x, y, z] = [a, b, c, d];
  }

  const len = Math.hypot(x, y, z, w);
  if (len < 1e-6 || !Number.isFinite(len)) return null;
  return [x / len, y / len, z / len, w / len];
}

function rotateVecByQuat(v, q) {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q_xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

function normalizeAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/**
 * Derive gravity-anchored wrist roll around forearm axis (local +Y) with world up +Z.
 * Returns { angleRad, confidence } where confidence drops near vertical forearm.
 */
export function computeGravityAnchoredRoll(qSpec) {
  if (!qSpec || qSpec.length !== 4) return null;
  // Forearm axis (+Y) and orthogonal across-axis (+X) rotated into world frame
  const f = rotateVecByQuat([0, 1, 0], qSpec);
  const x = rotateVecByQuat([1, 0, 0], qSpec);
  const up = [0, 0, 1];

  // Project world up onto plane perpendicular to forearm axis f
  const upDotF = up[0] * f[0] + up[1] * f[1] + up[2] * f[2];
  const pUpX = up[0] - upDotF * f[0];
  const pUpY = up[1] - upDotF * f[1];
  const pUpZ = up[2] - upDotF * f[2];
  const confidence = Math.hypot(pUpX, pUpY, pUpZ);
  if (confidence < 0.15) {
    return { angleRad: 0, confidence };
  }

  const uX = pUpX / confidence;
  const uY = pUpY / confidence;
  const uZ = pUpZ / confidence;

  // Orthonormal right axis in forearm plane: r = f x u
  const rX = f[1] * uZ - f[2] * uY;
  const rY = f[2] * uX - f[0] * uZ;
  const rZ = f[0] * uY - f[1] * uX;

  const cosA = x[0] * rX + x[1] * rY + x[2] * rZ;
  const sinA = x[0] * uX + x[1] * uY + x[2] * uZ;
  const angleRad = Math.atan2(sinA, cosA);

  return { angleRad, confidence };
}

export class WristController {
  constructor({ onStatus, onRoll } = {}) {
    this.onStatus = onStatus || (() => {});
    this.onRoll = onRoll || (() => {});
    this.sensor = null;
    this.enabled = false;
    this.pollTimer = null;
    this.silenceTimer = null;
    this.settleCount = 0;
    this.startTime = 0;
    this.refAngle = null;
    this.quatOrder = 'wxyz';
    this.status = 'idle'; // idle | searching | settling | active | unavailable | denied
  }

  _setStatus(status, message) {
    this.status = status;
    this.onStatus(status, message);
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    this._setStatus('searching', 'Looking for Neural Band…');

    const startedAt = Date.now();
    const check = () => {
      if (!this.enabled) return;
      const SensorCtor = window.RelativeOrientationSensor;
      if (SensorCtor && SensorCtor.__imuQuatWrapped) {
        this.quatOrder = SensorCtor.__imuQuatOrder === 'xyzw' ? 'xyzw' : 'wxyz';
        this._startSensor(SensorCtor);
        return;
      }
      if (Date.now() - startedAt > 3000) {
        this.enabled = false;
        this._setStatus('unavailable', 'No Neural Band sensor — use slider/pad');
        return;
      }
      this.pollTimer = window.setTimeout(check, 200);
    };
    check();
  }

  _startSensor(SensorCtor) {
    try {
      this.sensor = new SensorCtor({ sensorId: 'emg-wrist', frequency: 30, referenceFrame: 'device' });
    } catch {
      this.enabled = false;
      this._setStatus('unavailable', 'Wrist sensor unsupported — use slider');
      return;
    }

    this.settleCount = 0;
    this.startTime = performance.now();
    this.refAngle = null;
    this._setStatus('settling', 'Hold wrist steady…');

    this._resetSilenceTimer();

    this.sensor.addEventListener('reading', () => {
      if (!this.enabled || !this.sensor) return;
      this._resetSilenceTimer();

      const qSpec = reorderQuaternion(this.sensor.quaternion, this.quatOrder);
      if (!qSpec) return;

      const roll = computeGravityAnchoredRoll(qSpec);
      if (!roll || roll.confidence < 0.22) return;

      this.settleCount++;
      if (this.settleCount < 8 || performance.now() - this.startTime < 400) {
        return;
      }

      if (this.refAngle === null) {
        this.refAngle = roll.angleRad;
        this._setStatus('active', 'Neural Band roll active');
      }

      const delta = normalizeAngle(roll.angleRad - this.refAngle);
      this.onRoll(delta, roll.confidence);
    });

    this.sensor.addEventListener('error', (event) => {
      const errName = event?.error?.name || '';
      if (errName === 'NotAllowedError') {
        this._teardown();
        this._setStatus('denied', 'Sensor permission denied — use slider');
      } else if (errName === 'NotReadableError') {
        this._teardown();
        this._setStatus('unavailable', 'Band not worn or unreadable');
      } else {
        this._teardown();
        this._setStatus('unavailable', 'Wrist sensor disconnected');
      }
    });

    try {
      this.sensor.start();
    } catch {
      this._teardown();
      this._setStatus('denied', 'Could not start wrist sensor');
    }
  }

  rezero() {
    this.refAngle = null;
    this.settleCount = 0;
    this.startTime = performance.now();
    if (this.enabled && this.sensor) {
      this._setStatus('settling', 'Re-centering wrist…');
    }
  }

  _resetSilenceTimer() {
    if (this.silenceTimer) {
      window.clearTimeout(this.silenceTimer);
    }
    // 7-second backstop beyond platform's ~5s NotReadableError
    this.silenceTimer = window.setTimeout(() => {
      if (this.enabled) {
        this._teardown();
        this._setStatus('unavailable', 'Band idle (wear band & retry)');
      }
    }, 7000);
  }

  _teardown() {
    this.enabled = false;
    if (this.pollTimer) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.silenceTimer) {
      window.clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    if (this.sensor) {
      try {
        this.sensor.stop();
      } catch {
        // Ignore stop errors if already stopped
      }
      this.sensor = null;
    }
  }

  disable() {
    this._teardown();
    this._setStatus('idle', 'Wrist roll off');
  }
}
