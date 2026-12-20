# CueSight Pool

A free, zero-backend **Web App** built for **Meta Ray-Ban Display** glasses and **Meta Neural Band** that shows you where to hit the white ball, exact ghost-ball overlap, object-ball trajectory (including 1-rail banks and kicks), and cue-ball post-impact deflection with spin.

## Features

- **Experimental Live Camera Viewfinder**: Real-time camera feed (`getUserMedia`) with homography-calibrated table overlay, felt segmentation, and ball detection + temporal tracking.
- **Instant Demo Mode & Top-Down Additive HUD**: Pure-black additive-display mode tailored for the 600×600 Meta Ray-Ban Display right-lens HUD, plus a realistic perspective Demo Table so you can practice and calibrate anywhere.
- **Full Shot Guidance**:
  - Ghost-ball overlap target & cut angle (`FULL BALL`, `¾ BALL R`, `½ BALL L`, etc.)
  - Cue-ball strike target widget (`STUN`, `FOLLOW`, `DRAW`, `LEFT / RIGHT ENGLISH`)
  - Cue-ball post-impact curve, cushion rebound deflection, and **scratch warning**
  - **1-rail bank shots** and **1-rail kick shots**
  - **Auto-recommended easiest shot** (press `Best` repeatedly to cycle top shots)
- **Meta Neural Band Controls**:
  - Standard directional navigation & pinch-select (`ArrowUp/Down/Left/Right` + `Enter`)
  - Pinch-and-drag ball positioning & table corner calibration (`body { touch-action: none; }`)
  - **Wrist roll** (`RelativeOrientationSensor`, `sensorId: 'emg-wrist'`) to dial side English
  - Optional `WebMCP` voice tool registration when supported by Meta AI
- **No paid services**: Pure static HTML / CSS / ES Modules hosted over HTTPS on GitHub Pages.

## Load on Meta Ray-Ban Display (Developer Mode)

> **Important:** Make sure to include the **trailing slash `/`** at the end of the URL so the glasses resolve `.well-known/meta-wearables-manifest.json` cleanly.

1. **Developer Mode:** In the Meta AI app on your paired phone, go to **Settings → App Info**, tap **App Version** 5 times, and enable **Developer Mode**.
2. **Camera Access Requirement:** For live `getUserMedia` camera capture on glasses software **v131+**, register and complete free individual identity verification in the [Meta Wearables Developer Center](https://wearables.developer.meta.com/) and designate your Meta AI account as a test account. (Demo Mode and Top-Down HUD work even without camera verification.)
3. **Add the Web App:** In the Meta AI app, open **App Settings → Apps → Web Apps → Connect Web App**, enter:
   ```
   https://jbender083-prog.github.io/cuesight-pool/
   ```
   and tap **Save**.
4. **Launch & Use:** Open **CueSight Pool** from your glasses app grid.
   - Tap **Camera** to start the live viewfinder (camera is never requested automatically on page load).
   - Tap **View** to switch between **Viewfinder**, **Top-Down HUD** (pure black additive background), and **Calibrate**.
   - Tap **Best** to highlight the easiest makeable shot; press again to cycle candidates.
   - Tap **Spin** (or the bottom-left cue ball widget) to pick Follow / Draw / English or enable **Wrist Roll**.
   - Tap **Mode** to filter `All` / `Direct` / `Bank` / `Kick`.

## Hardware Note

Meta Ray-Ban Display uses a 20° monocular right-lens HUD without 6DoF room tracking, and the camera is offset from your eye. True world-locked laser lines glued onto physical balls as you move your head are not physically possible on this hardware—use **Viewfinder** to align and lock the table quickly, then toggle **Top-Down HUD** + the **Cue Strike** and **Overlap** corner sights for crisp, glare-free aiming.

## Run Locally & Test

```bash
node --test tests/physics.test.mjs
python3 -m http.server 8765
```
