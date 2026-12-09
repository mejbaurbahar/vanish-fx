(() => {
  if (window.__SNAP_VANISH_HOOKED__) return;
  window.__SNAP_VANISH_HOOKED__ = true;

  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});
  const activePipelines = new Set();

  let currentSegPort = null;
  let syncAudioTap = () => {};

  let currentSettings = {
    enabled: true,
    sensitivity: 6,
    dustDuration: 2.2,
    poseDuration: 3,
    cleanRoomDuration: 3,
    posePart: 'full',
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
      syncAudioTap();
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
    const keyChar = (parts[parts.length - 1] || '').toLowerCase();
    const evKey = (e.key || '').toLowerCase();
    const evCode = (e.code || '').toLowerCase();
    return (
      e.altKey === needAlt &&
      e.shiftKey === needShift &&
      e.ctrlKey === needCtrl &&
      (evKey === keyChar || evCode === 'key' + keyChar)
    );
  }

  // Customizable hotkey + Alt+Shift+P for Presence Loop
  window.addEventListener('keydown', (e) => {
    const alive = Array.from(activePipelines).filter((p) => !p.destroyed);
    if (alive.length === 0) return;
    if (matchesHotkey(e, currentSettings.hotkey)) {
      e.preventDefault();
      if (e.repeat) return; // a held key must not flip vanish on/off dozens of times a second
      alive.forEach((p) => {
        if (currentSettings.vanishAction === 'loop') p.togglePresenceLoop();
        else p.toggleSnap();
      });
    } else if (e.altKey && e.shiftKey && (e.code === 'KeyP' || (e.key || '').toLowerCase() === 'p')) {
      e.preventDefault();
      if (e.repeat) return;
      alive.forEach((p) => p.togglePresenceLoop());
    }
  });

  // Hook navigator.mediaDevices.getUserMedia
  if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
    const origGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let latestMicTrack = null;

    navigator.mediaDevices.getUserMedia = async function (constraints) {
      const stream = await origGetUserMedia(constraints);

      // Capture a read-only clone of any mic track for snap audio detection & local speech transcription
      if (constraints && constraints.audio && stream.getAudioTracks().length > 0) {
        try {
          window.postMessage({ source: 'SNAP_VANISH_MAIN', type: 'AUDIO_CALL_ACTIVE', active: true }, '*');
          const origAudioTrack = stream.getAudioTracks()[0];
          const micClone = origAudioTrack.clone();
          latestMicTrack = micClone;
          // Release our clone immediately when the meeting stops its mic track so hardware/device switching is never blocked
          if (typeof origAudioTrack.stop === 'function') {
            const origTrackStop = origAudioTrack.stop.bind(origAudioTrack);
            origAudioTrack.stop = () => {
              try { micClone.stop(); } catch (_) {}
              return origTrackStop();
            };
          }
          if (typeof window.__vanishTapAudioTrack === 'function') {
            window.__vanishTapAudioTrack(micClone, true);
          }
          activePipelines.forEach((p) => {
            if (!p.destroyed) p.attachExternalAudioTrack(micClone);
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

  // Hook WebRTC remote audio & HTMLMediaElement srcObject for caption-independent meeting transcription (Bangla + all languages)
  try {
    const tappedTrackIds = new Set();
    const knownTracks = new Map(); // track -> isLocalMic, so Copilot can be switched on mid-call
    let mixCtx = null;
    let mixDest = null;
    let mixAnalyser = null;
    let mixRecorder = null;
    let peakRms = 0;
    let rmsTimer = null;

    function ensureAudioMixer() {
      if (mixCtx) return true;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      mixCtx = new AC();
      mixDest = mixCtx.createMediaStreamDestination();
      mixAnalyser = mixCtx.createAnalyser();
      mixAnalyser.fftSize = 512;
      const buf = new Uint8Array(mixAnalyser.fftSize);
      rmsTimer = setInterval(() => {
        if (!mixAnalyser) return;
        mixAnalyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        if (rms > peakRms) peakRms = rms;
      }, 250);
      return true;
    }

    function startChunkRecorder() {
      if (mixRecorder || !mixDest || typeof MediaRecorder === 'undefined') return;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      if (!mime) return;

      const recordCycle = () => {
        if (!mixDest || !mixDest.stream || mixDest.stream.getAudioTracks().length === 0) {
          mixRecorder = null;
          return;
        }
        if (mixCtx && mixCtx.state === 'suspended') {
          mixCtx.resume().catch(() => {});
        }
        peakRms = 0;
        let speechStartedAt = 0;
        let lastSpeechAt = 0;
        const cycleStartedAt = Date.now();
        const chunks = [];
        let vadCheck = null;
        try {
          const rec = new MediaRecorder(mixDest.stream, { mimeType: mime, audioBitsPerSecond: 32000 });
          mixRecorder = rec;
          rec.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
          };
          rec.onstop = () => {
            if (vadCheck) clearInterval(vadCheck);
            const hadSpeech = peakRms > 0.012 && speechStartedAt > 0;
            const copilotOn = Boolean(currentSettings && currentSettings.aiCopilotEnabled);
            if (hadSpeech && copilotOn && chunks.length > 0) {
              const blob = new Blob(chunks, { type: mime });
              if (blob.size > 1200 && blob.size < 600000) {
                const reader = new FileReader();
                reader.onloadend = () => {
                  const res = String(reader.result || '');
                  const b64 = res.includes(',') ? res.split(',')[1] : '';
                  if (b64) {
                    window.postMessage(
                      { source: 'SNAP_VANISH_MAIN', type: 'AUDIO_CHUNK', mimeType: 'audio/webm', base64: b64 },
                      '*'
                    );
                  }
                };
                reader.readAsDataURL(blob);
              }
            }
            if (tappedTrackIds.size > 0) {
              setTimeout(recordCycle, 80);
            } else {
              mixRecorder = null;
            }
          };
          rec.start();
          // VAD-gated dynamic chunking: stop after 750ms of silence following >=1.6s of speech, or max 7.5s
          vadCheck = setInterval(() => {
            if (rec.state !== 'recording') return;
            const now = Date.now();
            if (peakRms > 0.012) {
              if (!speechStartedAt) speechStartedAt = now;
              lastSpeechAt = now;
            }
            const elapsed = now - cycleStartedAt;
            const silenceAfterSpeech = speechStartedAt && now - lastSpeechAt >= 800 && now - speechStartedAt >= 1600;
            if (silenceAfterSpeech || elapsed >= 7500) {
              rec.stop();
            }
          }, 200);
        } catch (_) {
          if (vadCheck) clearInterval(vadCheck);
          mixRecorder = null;
        }
      };
      recordCycle();
    }

    function tapRemoteAudioTrack(track, isLocalMic = false) {
      if (!track || track.kind !== 'audio' || track.readyState === 'ended') return;
      knownTracks.set(track, isLocalMic);
      // Meeting audio is only touched while AI Copilot is on.
      if (!currentSettings.aiCopilotEnabled || tappedTrackIds.has(track.id)) return;
      if (!ensureAudioMixer()) return;
      tappedTrackIds.add(track.id);
      try {
        const ms = new MediaStream([track]);
        const src = mixCtx.createMediaStreamSource(ms);
        if (isLocalMic) {
          // Gate local mic by Meet mute button so muted mics never leak into Live Speakers
          const gain = mixCtx.createGain();
          gain.gain.value = 1;
          src.connect(gain);
          gain.connect(mixAnalyser);
          gain.connect(mixDest);
          const ctx = mixCtx;
          const muteSync = setInterval(() => {
            if (track.readyState === 'ended' || ctx !== mixCtx) { clearInterval(muteSync); return; }
            const muted = Boolean(
              document.querySelector(
                'button[aria-label*="Turn on microphone" i], button[aria-label*="Unmute" i], button[data-is-muted="true"][aria-label*="microphone" i]'
              )
            );
            gain.gain.value = muted ? 0 : 1;
          }, 400);
        } else {
          src.connect(mixAnalyser);
          src.connect(mixDest);
        }
        track.addEventListener('ended', () => {
          tappedTrackIds.delete(track.id);
          try { src.disconnect(); } catch (_) {}
        }, { once: true });
        startChunkRecorder();
      } catch (_) {}
    }
    window.__vanishTapAudioTrack = tapRemoteAudioTrack;

    function stopAudioMixer() {
      if (!mixCtx) return;
      clearInterval(rmsTimer);
      tappedTrackIds.clear();
      const rec = mixRecorder;
      mixRecorder = null;
      try { if (rec && rec.state === 'recording') rec.stop(); } catch (_) {}
      mixCtx.close().catch(() => {});
      mixCtx = mixDest = mixAnalyser = null;
    }

    syncAudioTap = () => {
      if (!currentSettings.aiCopilotEnabled) return stopAudioMixer();
      knownTracks.forEach((isLocalMic, track) => {
        if (track.readyState === 'ended') knownTracks.delete(track);
        else tapRemoteAudioTrack(track, isLocalMic);
      });
    };

    const OrigRTC = window.RTCPeerConnection;
    if (typeof OrigRTC === 'function') {
      // A Proxy (not a wrapper function) so apps that subclass RTCPeerConnection keep their own methods.
      window.RTCPeerConnection = new Proxy(OrigRTC, {
        construct(target, args, newTarget) {
          const pc = Reflect.construct(target, args, newTarget);
          pc.addEventListener('track', (ev) => {
            if (ev && ev.track && ev.track.kind === 'audio') tapRemoteAudioTrack(ev.track);
          });
          return pc;
        },
      });
    }

    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
    if (desc && desc.set) {
      const origSet = desc.set;
      Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
        ...desc,
        set(val) {
          if (val && typeof val.getAudioTracks === 'function') {
            val.getAudioTracks().forEach((t) => tapRemoteAudioTrack(t));
          }
          return origSet.call(this, val);
        },
      });
    }
  } catch (_) {}
})();
