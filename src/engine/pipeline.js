(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  class SnapVanishPipeline {
    constructor(realStream, settings) {
      this.realStream = realStream;
      this.settings = Object.assign(
        {
          enabled: true,
          sensitivity: 6,
          dustDuration: 2.2,
          poseDuration: 3,
          cleanRoomDuration: 3,
          posePart: 'full', // 'full' | 'upper' | 'person'
          dustDirection: 'right',
          autoMute: true,
          audioConfirm: true,
          triggerMode: 'snap',   // 'snap' | 'sound' | 'wave' | 'manual'
          vanishAction: 'vanish', // 'vanish' | 'loop'
          hotkey: 'Alt+Shift+S',
          fxMode: 'none',        // 'none' | 'hologram' | 'cinema' | 'cyberpunk' | 'echo' | 'privacyBlur' | 'privacyDark'
          arOrb: false,
          voiceAura: false,
          autoFrame: false,
          laserPointer: false,
          presenterName: '',
        },
        settings || {}
      );

      // 'normal' | 'vanishing' | 'vanished' | 'returning' | 'recording_loop' | 'looping'
      this.state = 'normal';
      this.transitionStart = 0;
      this.destroyed = false;

      // Presence Loop Engine (rolling 12s activity buffer + 3-10s configurable pose loop)
      this.presenceLoop = new NS.PresenceLoopEngine({
        maxFrames: 120,
        captureIntervalMs: 100,
        durationSeconds: this.settings.poseDuration || 3,
      });

      this.bgModel = new NS.BackgroundModel(160, 120);
      this.dust = new NS.DustEffect();
      this.studioFx = NS.StudioFX ? new NS.StudioFX() : null;
      this.detector = new NS.SnapDetector(() => {
        if (!this.settings.enabled) return;
        if (this.settings.vanishAction === 'loop') {
          this.togglePresenceLoop();
        } else {
          this.toggleSnap();
        }
      });
      this.detector.configure({
        sensitivity: this.settings.sensitivity,
        requireAudio: this.settings.audioConfirm,
        triggerMode: this.settings.triggerMode,
      });
      if (this.presenceLoop && typeof this.settings.poseDuration === 'number') {
        this.presenceLoop.setDurationSeconds(this.settings.poseDuration);
      }
      if (this.presenceLoop && typeof this.settings.posePart === 'string') {
        this.presenceLoop.setPosePart(this.settings.posePart);
      }
      if (this.bgModel && typeof this.settings.cleanRoomDuration !== 'undefined') {
        this.bgModel.setCleanDurationSeconds(this.settings.cleanRoomDuration);
      }

      this.outputStream = new MediaStream();
      this._setupVideo();
      this._setupAudio();
      this._startLoop();
    }

    _setupVideo() {
      const realVideoTracks = this.realStream.getVideoTracks();
      if (realVideoTracks.length === 0) return;

      const track = realVideoTracks[0];
      const trackSettings = track.getSettings ? track.getSettings() : {};
      this.width = trackSettings.width || 640;
      this.height = trackSettings.height || 480;

      this.video = document.createElement('video');
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.autoplay = true;
      this.video.srcObject = new MediaStream([track]);
      this.video.play().catch(() => {});

      this.canvas = document.createElement('canvas');
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.ctx = this.canvas.getContext('2d');

      const outStream = this.canvas.captureStream(30);
      const outTrack = outStream.getVideoTracks()[0];

      // Forward applyConstraints & stop cleanly
      if (track.applyConstraints) {
        const origApply = outTrack.applyConstraints ? outTrack.applyConstraints.bind(outTrack) : null;
        outTrack.applyConstraints = async (constraints) => {
          try { await track.applyConstraints(constraints); } catch (_) {}
          if (origApply) return origApply(constraints);
        };
      }

      const origStop = outTrack.stop.bind(outTrack);
      outTrack.stop = () => {
        this.destroy();
        origStop();
      };

      this.outputStream.addTrack(outTrack);
    }

    _setupAudio() {
      const realAudioTracks = this.realStream.getAudioTracks();
      if (realAudioTracks.length === 0) return;

      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioCtx = new AudioCtx();
        if (this.audioCtx.state === 'suspended') {
          this.audioCtx.resume().catch(() => {});
        }
        const audioOnly = new MediaStream(realAudioTracks);
        this.audioSource = this.audioCtx.createMediaStreamSource(audioOnly);
        this.gainNode = this.audioCtx.createGain();
        this.gainNode.gain.value = 1.0;

        this.audioDest = this.audioCtx.createMediaStreamDestination();
        this.audioSource.connect(this.gainNode);
        this.gainNode.connect(this.audioDest);

        this.detector.attachAudio(this.audioCtx, this.audioSource, realAudioTracks[0]);

        const outAudioTrack = this.audioDest.stream.getAudioTracks()[0];
        this.outAudioTrack = outAudioTrack;
        this.outputStream.addTrack(outAudioTrack);
      } catch (err) {
        realAudioTracks.forEach((t) => this.outputStream.addTrack(t));
      }
    }

    attachExternalAudioTrack(track) {
      if (!track || track.kind !== 'audio' || track.readyState !== 'live') return;
      if (this.detector && this.detector._isAudioLive()) return; // already attached
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!this.extAudioCtx) {
          this.extAudioCtx = new AudioCtx();
          if (this.extAudioCtx.state === 'suspended') {
            this.extAudioCtx.resume().catch(() => {});
          }
        }
        const src = this.extAudioCtx.createMediaStreamSource(new MediaStream([track]));
        this.detector.attachAudio(this.extAudioCtx, src, track);
      } catch (_) {}
    }

    updateSettings(next) {
      Object.assign(this.settings, next || {});
      this.detector.configure({
        sensitivity: this.settings.sensitivity,
        requireAudio: this.settings.audioConfirm,
        triggerMode: this.settings.triggerMode,
      });
      if (this.presenceLoop && typeof this.settings.poseDuration === 'number') {
        this.presenceLoop.setDurationSeconds(this.settings.poseDuration);
      }
      if (this.presenceLoop && typeof this.settings.posePart === 'string') {
        this.presenceLoop.setPosePart(this.settings.posePart);
      }
      if (this.bgModel && typeof this.settings.cleanRoomDuration !== 'undefined') {
        this.bgModel.setCleanDurationSeconds(this.settings.cleanRoomDuration);
      }
      if (!this.settings.enabled && this.state !== 'normal') {
        this._clearLoopFrames();
        this.state = 'normal';
        this.bgModel.hasInpaint = false;
        this._setMicMuted(false);
        this._emitState();
      }
    }

    resetBackground() {
      this.bgModel.reset();
      this._emitState();
    }

    captureCleanRoom() {
      this.bgModel.setCleanDurationSeconds(this.settings.cleanRoomDuration || 3);
      this.cleanCaptureStart = performance.now();
      this.bgModel.startCleanRoomCapture();
      this._emitState();
    }

    _clearLoopFrames() {
      if (this.presenceLoop) this.presenceLoop.stopPlayback();
    }

    togglePresenceLoop() {
      if (!this.settings.enabled) return;

      const now = performance.now();
      if (this.state === 'looping') {
        // Seamless 850ms cross-fade return to live camera (zero jump!)
        this.state = 'exiting_loop';
        this.transitionStart = now;
        this.detector.lockFor(1500, now);
        if (this.settings.autoMute) {
          this._setMicMuted(false);
        }
        this._emitState();
        return;
      }

      if (this.state === 'recording_loop' || this.state === 'exiting_loop') {
        this._clearLoopFrames();
        this.state = 'normal';
        if (this.settings.autoMute) {
          this._setMicMuted(false);
        }
        this._emitState();
        return;
      }

      this.bgModel.hasInpaint = false;
      this.presenceLoop.setDurationSeconds(this.settings.poseDuration || 3);
      this.presenceLoop.setPosePart(this.settings.posePart || 'full');
      this.presenceLoop.resetRing();
      this.poseRecordStart = now;
      this.state = 'recording_loop';
      this._emitState();
    }

    toggleSnap() {
      if (!this.settings.enabled) return;

      // If currently in presence loop, exit loop first and transition into snap vanish
      if (this.state === 'looping' || this.state === 'recording_loop' || this.state === 'exiting_loop') {
        this._clearLoopFrames();
        this.state = 'normal';
      }

      const now = performance.now();
      const durationMs = Math.max(500, (this.settings.dustDuration || 2.2) * 1000);
      if (this.state === 'normal' || this.state === 'returning') {
        if (this.lastFrame) {
          this.bgModel.buildEmptyRoom(this.video);
          const dustAlpha = new Float32Array(this.bgModel.n);
          for (let i = 0; i < dustAlpha.length; i++) {
            dustAlpha[i] = Math.max(this.lastFrame.softAlpha[i], this.bgModel.removeMask[i] / 255);
          }
          const dustSource =
            this.settings.fxMode && this.settings.fxMode !== 'none' ? this.canvas : this.video;
          this.dust.prepare(
            dustSource,
            this.width,
            this.height,
            this.lastFrame.procData,
            dustAlpha,
            this.lastFrame.procW,
            this.lastFrame.procH,
            this.settings.dustDirection
          );
        }
        this.state = 'vanishing';
        this.transitionStart = now;
        // Lock detector for entire vanish animation + 1.5s settle so it NEVER auto-returns
        this.detector.lockFor(durationMs + 1500, now);
        if (this.settings.autoMute) {
          this._setMicMuted(true);
        }
      } else if (this.state === 'vanished' || this.state === 'vanishing') {
        this.state = 'returning';
        this.transitionStart = now;
        this.detector.lockFor(durationMs + 1200, now);
        if (this.settings.autoMute) {
          this._setMicMuted(false);
        }
      }
      this._emitState();
    }

    _setMicMuted(muted) {
      // Only control the extension's own processed audio track; never click or alter meeting site UI buttons
      if (this.gainNode && this.audioCtx) {
        this.gainNode.gain.setTargetAtTime(muted ? 0 : 1, this.audioCtx.currentTime, 0.02);
      }
      if (this.outAudioTrack && this.outAudioTrack.readyState === 'live') {
        this.outAudioTrack.enabled = !muted;
      }
    }

    _emitState() {
      const durSec = Math.max(3, Math.min(10, Number(this.settings.poseDuration) || 3));
      const loopProgress =
        this.state === 'recording_loop'
          ? this.presenceLoop.getBufferProgress()
          : this.state === 'looping'
            ? 1
            : 0;
      const poseRemainingSec =
        this.state === 'recording_loop'
          ? Math.max(0, Math.ceil((durSec * 1000 - Math.max(0, performance.now() - (this.poseRecordStart || performance.now()))) / 1000))
          : 0;

      window.postMessage(
        {
          source: 'SNAP_VANISH_MAIN',
          type: 'STATE_UPDATE',
          state: this.state,
          vanished: this.state === 'vanished' || this.state === 'vanishing',
          looping: this.state === 'looping' || this.state === 'recording_loop',
          loopProgress,
          poseRemainingSec,
          posePart: this.settings.posePart || 'full',
          cleanCaptureActive: this.bgModel.cleanCaptureActive,
          cleanCaptureProgress: this.bgModel.getCleanCaptureProgress(),
          cleanRemainingSec: this.bgModel.cleanCaptureActive
            ? Math.max(0, Math.ceil(((Number(this.settings.cleanRoomDuration) || 3) * 1000 - Math.max(0, performance.now() - (this.cleanCaptureStart || performance.now()))) / 1000))
            : 0,
          hasCleanPlate: this.bgModel.hasCleanPlate,
          audioLevel: this.detector ? this.detector.lastAudioLevel : 0,
          handDetected: Array.isArray(this.bgModel.latestHands) && this.bgModel.latestHands.length > 0,
          learningProgress: this.bgModel.getLearningProgress(),
          inCall: !this.destroyed,
        },
        '*'
      );
    }

    _renderPresenceLoop(now) {
      const count = this.loopFrames.length;
      if (count === 0) return;
      if (count === 1) {
        this.ctx.drawImage(this.loopFrames[0], 0, 0, this.width, this.height);
        return;
      }
      // Seamless ping-pong playback (0 -> count-1 -> 0) at ~22 fps
      const elapsedSec = (now - this.loopPlayStart) / 1000;
      const period = (count - 1) * 2;
      const pos = Math.floor(elapsedSec * 22) % period;
      const idx = pos < count ? pos : period - pos;
      const frame = this.loopFrames[Math.max(0, Math.min(count - 1, idx))];
      this.ctx.drawImage(frame, 0, 0, this.width, this.height);
    }

    _startLoop() {
      let lastEmit = 0;
      let lastTickAt = 0;

      const runFrame = (now) => {
        if (this.destroyed) return;
        lastTickAt = now;

        if (this.video && this.video.readyState >= 2) {
          if (this.video.videoWidth && (this.video.videoWidth !== this.width || this.video.videoHeight !== this.height)) {
            this.width = this.video.videoWidth;
            this.height = this.video.videoHeight;
            this.canvas.width = this.width;
            this.canvas.height = this.height;
          }

          const frameInfo = this.bgModel.processFrame(this.video, now, this.state);
          this.lastFrame = frameInfo;

          const isTransitioning = this.state === 'vanishing' || this.state === 'returning' || this.state === 'recording_loop';
          if (this.settings.enabled && !isTransitioning) {
            this.detector.update(frameInfo.procData, frameInfo.mask, frameInfo.procW, frameInfo.procH, now, frameInfo.hands);
          }

          const durationMs = Math.max(500, (this.settings.dustDuration || 2.2) * 1000);

          if (!this.settings.enabled) {
            this.ctx.drawImage(this.video, 0, 0, this.width, this.height);
          } else if (this.state === 'normal') {
            if (this.studioFx) {
              const audioLvl = this.detector ? this.detector.lastAudioLevel : 0;
              this.studioFx.render(this.ctx, this.video, this.width, this.height, frameInfo, this.settings, audioLvl, now);
            } else {
              this.ctx.drawImage(this.video, 0, 0, this.width, this.height);
            }
            this.presenceLoop.pushLiveFrame(this.video, now);
          } else if (this.state === 'recording_loop') {
            if (this.studioFx) {
              const audioLvl = this.detector ? this.detector.lastAudioLevel : 0;
              const recSettings =
                this.settings.posePart === 'person' && this.settings.fxMode === 'none'
                  ? { ...this.settings, fxMode: 'privacyBlur' }
                  : this.settings;
              this.studioFx.render(this.ctx, this.video, this.width, this.height, frameInfo, recSettings, audioLvl, now);
            } else {
              this.ctx.drawImage(this.video, 0, 0, this.width, this.height);
            }
            // Record strictly from this.video (user's own getUserMedia camera, never other participants)
            this.presenceLoop.pushLiveFrame(this.canvas, now);
            if (this.presenceLoop.hasEnoughHistory() && this.presenceLoop.startPlayback(now)) {
              this.state = 'looping';
              if (this.settings.autoMute) {
                this._setMicMuted(true);
              }
              this._emitState();
            }
          } else if (this.state === 'looping') {
            this.presenceLoop.render(this.ctx, this.width, this.height, now);
          } else if (this.state === 'exiting_loop') {
            // Render outgoing pose loop, then smoothstep-blend live camera on top
            this.presenceLoop.render(this.ctx, this.width, this.height, now);
            const t = Math.max(0, Math.min(1, (now - this.transitionStart) / 850));
            const alpha = t * t * (3 - 2 * t);
            this.ctx.save();
            this.ctx.globalAlpha = alpha;
            this.ctx.drawImage(this.video, 0, 0, this.width, this.height);
            this.ctx.restore();
            if (t >= 1) {
              this._clearLoopFrames();
              this.state = 'normal';
              this._emitState();
            }
          } else if (this.state === 'vanishing') {
            const p = Math.min(1, (now - this.transitionStart) / durationMs);
            this.dust.render(this.ctx, this.width, this.height, this.bgModel, p, this.settings.dustDirection);
            if (p >= 1) {
              this.state = 'vanished';
              this._emitState();
            }
          } else if (this.state === 'vanished') {
            // Strict 100% disappearance: NEVER draw live video while vanished
            this.bgModel.drawEmptyRoom(this.ctx, this.width, this.height);
          } else if (this.state === 'returning') {
            const p = 1 - Math.min(1, (now - this.transitionStart) / durationMs);
            this.dust.render(this.ctx, this.width, this.height, this.bgModel, p, this.settings.dustDirection);
            if (p <= 0) {
              this.state = 'normal';
              this.bgModel.hasInpaint = false;
              this._emitState();
            }
          }
        }

        const emitInterval = this.state === 'recording_loop' ? 250 : 500;
        if (now - lastEmit > emitInterval) {
          lastEmit = now;
          this._emitState();
        }
      };

      const rafTick = (now) => {
        if (this.destroyed) return;
        runFrame(now);
        this.rafId = requestAnimationFrame(rafTick);
      };

      // Unthrottled Web Worker timer keeps camera pipeline & snap detection fast in background tabs
      try {
        const blob = new Blob(
          ['let t=null;self.onmessage=e=>{if(e.data==="start"){if(!t)t=setInterval(()=>self.postMessage(1),38);}else{clearInterval(t);t=null;}};'],
          { type: 'application/javascript' }
        );
        const url = URL.createObjectURL(blob);
        this.bgWorker = new Worker(url);
        URL.revokeObjectURL(url);
        this.bgWorker.onmessage = () => {
          if (this.destroyed) return;
          const now = performance.now();
          if (document.hidden && now - lastTickAt >= 32) {
            runFrame(now);
          }
        };
        this.bgWorker.postMessage('start');
      } catch (_) {
        this.bgTimerId = setInterval(() => {
          if (this.destroyed) return;
          const now = performance.now();
          if (document.hidden && now - lastTickAt >= 32) {
            runFrame(now);
          }
        }, 40);
      }

      this.rafId = requestAnimationFrame(rafTick);
    }

    destroy() {
      this.destroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this.bgTimerId) clearInterval(this.bgTimerId);
      if (this.bgWorker) {
        try {
          this.bgWorker.postMessage('stop');
          this.bgWorker.terminate();
        } catch (_) {}
      }
      if (this.presenceLoop) this.presenceLoop.destroy();
      if (this.realStream) {
        this.realStream.getTracks().forEach((t) => {
          try { t.stop(); } catch (_) {}
        });
      }
      if (this.audioCtx && this.audioCtx.state !== 'closed') {
        this.audioCtx.close().catch(() => {});
      }
      if (this.extAudioCtx && this.extAudioCtx.state !== 'closed') {
        this.extAudioCtx.close().catch(() => {});
      }
      this._emitState();
    }
  }

  NS.SnapVanishPipeline = SnapVanishPipeline;
})();
