(() => {
  if (window.__SNAP_VANISH_HOOKED__) return;
  window.__SNAP_VANISH_HOOKED__ = true;

  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});
  const activePipelines = new Set();

  let currentSegPort = null;

  let currentSettings = {
    enabled: true,
    sensitivity: 6,
    dustDuration: 2.2,
    poseDuration: 3,
    dustDirection: 'right',
    autoMute: true,
    audioConfirm: true,
    triggerMode: 'snap',
    vanishAction: 'vanish',
    hotkey: 'Alt+Shift+S',
    fxMode: 'none',
    arOrb: false,
    voiceAura: false,
    autoFrame: false,
    laserPointer: false,
    presenterName: '',
  };

  function broadcastState() {
    const alive = Array.from(activePipelines).filter((p) => !p.destroyed);
    if (alive.length === 0) {
      window.postMessage(
        {
          source: 'SNAP_VANISH_MAIN',
          type: 'STATE_UPDATE',
          state: 'idle',
          vanished: false,
          learningProgress: 0,
          inCall: false,
        },
        '*'
      );
      return;
    }
    alive[alive.length - 1]._emitState();
  }

  // Listen for commands from ISOLATED content-bridge
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'SNAP_VANISH_BRIDGE') {
      return;
    }
    const msg = event.data;
    if (msg.type === 'UPDATE_SETTINGS' && msg.settings) {
      currentSettings = Object.assign({}, currentSettings, msg.settings);
      activePipelines.forEach((p) => {
        if (!p.destroyed) p.updateSettings(currentSettings);
      });
    } else if (msg.type === 'TOGGLE_SNAP') {
      activePipelines.forEach((p) => {
        if (!p.destroyed) p.toggleSnap();
      });
    } else if (msg.type === 'TOGGLE_LOOP') {
      activePipelines.forEach((p) => {
        if (!p.destroyed) p.togglePresenceLoop();
      });
    } else if (msg.type === 'RESET_BACKGROUND') {
      activePipelines.forEach((p) => {
        if (!p.destroyed) p.resetBackground();
      });
    } else if (msg.type === 'CAPTURE_CLEAN_ROOM') {
      activePipelines.forEach((p) => {
        if (!p.destroyed) p.captureCleanRoom();
      });
    } else if (msg.type === 'GET_STATE') {
      broadcastState();
    } else if (msg.type === 'SEG_PORT' && event.ports && event.ports[0]) {
      currentSegPort = event.ports[0];
      activePipelines.forEach((p) => {
        if (!p.destroyed && p.bgModel) p.bgModel.setSegPort(currentSegPort);
      });
    }
  });

  function matchesHotkey(e, combo) {
    const parts = (combo || 'Alt+Shift+S').split('+');
    const needAlt = parts.includes('Alt');
    const needShift = parts.includes('Shift');
    const needCtrl = parts.includes('Ctrl') || parts.includes('Control');
    const keyChar = parts[parts.length - 1].toLowerCase();
    return (
      e.altKey === needAlt &&
      e.shiftKey === needShift &&
      e.ctrlKey === needCtrl &&
      (e.key.toLowerCase() === keyChar || e.code.toLowerCase() === 'key' + keyChar)
    );
  }

  // Customizable hotkey + Alt+Shift+P for Presence Loop
  window.addEventListener('keydown', (e) => {
    if (matchesHotkey(e, currentSettings.hotkey)) {
      e.preventDefault();
      activePipelines.forEach((p) => {
        if (!p.destroyed) {
          if (currentSettings.vanishAction === 'loop') p.togglePresenceLoop();
          else p.toggleSnap();
        }
      });
    } else if (e.altKey && e.shiftKey && (e.code === 'KeyP' || e.key.toLowerCase() === 'p')) {
      e.preventDefault();
      activePipelines.forEach((p) => {
        if (!p.destroyed) p.togglePresenceLoop();
      });
    }
  });

  // Hook navigator.mediaDevices.getUserMedia
  if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let latestMicTrack = null;

    navigator.mediaDevices.getUserMedia = async function (constraints) {
      const stream = await origGetUserMedia(constraints);

      // Capture a read-only clone of any mic track for snap audio detection
      if (constraints && constraints.audio && stream.getAudioTracks().length > 0) {
        try {
          window.postMessage({ source: 'SNAP_VANISH_MAIN', type: 'AUDIO_CALL_ACTIVE', active: true }, '*');
          latestMicTrack = stream.getAudioTracks()[0].clone();
          activePipelines.forEach((p) => {
            if (!p.destroyed) p.attachExternalAudioTrack(latestMicTrack);
          });
        } catch (_) {}
      }

      // Only wrap streams that include a video track
      if (!constraints || !constraints.video || stream.getVideoTracks().length === 0) {
        return stream;
      }

      window.postMessage({ source: 'SNAP_VANISH_MAIN', type: 'VIDEO_CALL_ACTIVE', active: true }, '*');

      try {
        const pipeline = new NS.SnapVanishPipeline(stream, currentSettings);
        if (currentSegPort && pipeline.bgModel) {
          pipeline.bgModel.setSegPort(currentSegPort);
        }
        if (stream.getAudioTracks().length === 0 && latestMicTrack && latestMicTrack.readyState === 'live') {
          pipeline.attachExternalAudioTrack(latestMicTrack);
        }
        activePipelines.add(pipeline);
        // Prune destroyed pipelines
        for (const p of activePipelines) {
          if (p.destroyed) activePipelines.delete(p);
        }

        // Preserve real camera track metadata so WebRTC/meeting apps cannot fingerprint canvas.captureStream
        const rawTrack = stream.getVideoTracks()[0];
        const outTrack = pipeline.outputStream.getVideoTracks()[0];
        if (rawTrack && outTrack) {
          try {
            Object.defineProperty(outTrack, 'label', { get: () => rawTrack.label, configurable: true });
            const origGetSettings = outTrack.getSettings.bind(outTrack);
            outTrack.getSettings = () => ({ ...rawTrack.getSettings(), ...origGetSettings() });
            if (typeof rawTrack.getCapabilities === 'function') {
              outTrack.getCapabilities = () => rawTrack.getCapabilities();
            }
            if (typeof rawTrack.getConstraints === 'function') {
              outTrack.getConstraints = () => rawTrack.getConstraints();
            }
          } catch (_) {}
        }

        return pipeline.outputStream;
      } catch (_) {
        return stream;
      }
    };
    try {
      Object.defineProperty(navigator.mediaDevices.getUserMedia, 'toString', {
        value: () => 'function getUserMedia() { [native code] }',
      });
    } catch (_) {}
  }

  // Hook getDisplayMedia so the floating HUD hides automatically during screen sharing
  if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
    const origGetDisplayMedia = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    const activeDisplayTracks = new Set();
    const emitShareState = (active) => {
      const payload = { source: 'SNAP_VANISH_MAIN', type: 'SCREEN_SHARE_STATE', active: Boolean(active) };
      window.postMessage(payload, '*');
      try {
        if (window.top && window.top !== window) window.top.postMessage(payload, '*');
      } catch (_) {}
    };

    const pruneDisplayTracks = () => {
      let changed = false;
      for (const t of activeDisplayTracks) {
        if (t.readyState === 'ended') {
          activeDisplayTracks.delete(t);
          changed = true;
        }
      }
      if (changed && activeDisplayTracks.size === 0) emitShareState(false);
    };
    setInterval(pruneDisplayTracks, 1500);

    navigator.mediaDevices.getDisplayMedia = async function (constraints) {
      const stream = await origGetDisplayMedia(constraints);
      const tracks = stream.getVideoTracks();
      if (tracks.length > 0) {
        tracks.forEach((t) => {
          activeDisplayTracks.add(t);
          t.addEventListener('ended', pruneDisplayTracks, { once: true });
        });
        emitShareState(true);
      }
      return stream;
    };
  }
})();
