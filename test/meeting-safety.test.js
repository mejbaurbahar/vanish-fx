// Run: node test/meeting-safety.test.js
// The extension must never break the meeting itself: mic, mute state, incoming audio, WebRTC subclassing.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const track = (kind) => ({
  kind, id: kind + Math.random(), enabled: true, readyState: 'live',
  stop() { this.readyState = 'ended'; },
  clone() { return track(kind); },
  addEventListener() {},
});

// --- pipeline: mic survives camera teardown, and a user's own mute is respected ---
{
  const window = { postMessage() {} };
  vm.runInNewContext(read('src/engine/pipeline.js'), { window, performance });
  const P = window.__SNAP_VANISH__.SnapVanishPipeline.prototype;
  const make = () => {
    const mic = track('audio'), cam = track('video');
    const p = Object.assign(Object.create(P), {
      realAudioTrack: mic,
      realStream: { getTracks: () => [cam, mic], getVideoTracks: () => [cam] },
      _emitState() {},
    });
    return { p, mic, cam };
  };

  let { p, mic, cam } = make();
  p.destroy();
  assert.strictEqual(cam.readyState, 'ended', 'camera released');
  assert.strictEqual(mic.readyState, 'live', 'camera off must not kill the mic');

  ({ p, mic } = make());
  p._setMicMuted(true);
  p.destroy();
  assert.strictEqual(mic.enabled, true, 'auto-mute is undone when the camera goes off');

  ({ p, mic } = make());
  mic.enabled = false; // user muted in the meeting
  p._setMicMuted(true);
  p._setMicMuted(false);
  assert.strictEqual(mic.enabled, false, 'never unmute a user who muted themselves');
}

// --- hook: no audio processing unless AI Copilot is on; RTCPeerConnection stays subclassable ---
{
  let contexts = 0;
  const listeners = {};
  const peers = [];
  class AudioContext {
    constructor() { contexts++; this.state = 'running'; }
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [] } }; }
    createAnalyser() { return { fftSize: 0 }; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createGain() { return { gain: {}, connect() {} }; }
    close() { return Promise.resolve(); }
  }
  class RTCPeerConnection {
    constructor() { this.handlers = {}; peers.push(this); }
    addEventListener(t, fn) { this.handlers[t] = fn; }
  }
  const window = {
    AudioContext, RTCPeerConnection, postMessage() {},
    addEventListener(t, fn) { listeners[t] = fn; },
  };
  vm.runInNewContext(read('src/injected-hook.js'), {
    window, navigator: {}, HTMLMediaElement: class {}, MediaStream: class {},
    setInterval: () => 0, clearInterval() {}, setTimeout,
  });
  const settings = (s) => listeners.message({
    source: window, data: { source: 'SNAP_VANISH_BRIDGE', type: 'UPDATE_SETTINGS', settings: s },
  });

  class Sub extends window.RTCPeerConnection { appMethod() { return 'ok'; } }
  const pc = new Sub();
  assert.strictEqual(pc.appMethod(), 'ok', 'meeting app subclass keeps its methods');
  assert.ok(pc instanceof RTCPeerConnection);

  pc.handlers.track({ track: track('audio') });
  assert.strictEqual(contexts, 0, 'Copilot off: remote audio is left alone');
  settings({ aiCopilotEnabled: true });
  assert.strictEqual(contexts, 1, 'Copilot turned on mid-call picks up audio already playing');
  settings({ aiCopilotEnabled: false });
  settings({ aiCopilotEnabled: true });
  assert.strictEqual(contexts, 2, 'Copilot can be toggled off and on again');
}

console.log('meeting-safety: all checks passed');

// captureVisibleTab ignores per-site host_permissions: it needs activeTab or <all_urls>.
{
  const fs = require('node:fs'), path = require('node:path');
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const m = JSON.parse(read('manifest.json'));
  if (read('src/background.js').includes('captureVisibleTab') &&
      !m.permissions.includes('activeTab') && !m.host_permissions.includes('<all_urls>')) {
    throw new Error('Screen AI needs the activeTab permission');
  }
}
