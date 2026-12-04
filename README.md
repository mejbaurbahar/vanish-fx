# Vanish FX – AI Camera Effects

**Disappear. Reappear.**  
*Developed by [sqatesting.com](https://vanish.sqatesting.com)*

Vanish FX is a 100% on-device Manifest V3 Chrome extension for Google Meet, Microsoft Teams, Zoom Web, Discord, Jitsi, Whereby, Slack, and any browser video call.

## Features
- **Thanos Dust Disintegration & Return**: WebGL2 GPU-instanced 8,000+ particle simulation with customizable direction (`Right`, `Left`, `Up`, `Swirl`) and duration (`1.0s–4.0s`).
- **On-Device ML Segmentation & Hand Tracking**: Locally bundled MediaPipe `ImageSegmenter` + `HandLandmarker` (`numHands: 2`) — zero video leaves your computer.
- **Temporal Median Clean Room**: 1-click 3-second empty-room capture for 100% smudge-free disappearance.
- **Stay-in-Meeting Pose Loop (`3s–10s`)**: Rolling activity buffer with frame-similarity loop selection, multi-segment crossfade, and seamless `850ms` return transition.
- **Floating In-Call HUD (`VANISH`)**: Draggable Shadow DOM control pill & setup drawer directly inside your video calls.

## Install
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this `vanish-fx` folder.
3. Pin **Vanish FX** and reload your meeting tab.
