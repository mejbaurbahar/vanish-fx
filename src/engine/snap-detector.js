(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  /**
   * MediaPipe HandLandmarker + Acoustic Classifier Trigger Detector:
   * - 'snap': Requires MediaPipe single-hand Thumb(#4)-Middle(#12) pinch-and-release
   *   AND high-frequency snap transient within 260ms. Rejects 2-hand claps & waves!
   * - 'sound': Acoustic transient only (claps or snaps).
   * - 'wave': Broad open-hand wave (ignores audio).
   * - 'manual': Disabled (hotkey / button only).
   */
  class SnapDetector {
    constructor(onSnapCallback) {
      this.onSnap = onSnapCallback;
      this.sensitivity = 6; // 1..10
      this.requireAudio = true;
      this.triggerMode = 'snap';

      this.lastVisualSnapAt = 0;
      this.lastAudioSnapAt = 0;
      this.lastTriggerAt = 0;
      this.lockedUntil = 0;
      this.cooldownMs = 1800;
      this.fusionWindowMs = 450;

      // HandLandmarker pinch-release state machine
      this.pinchState = 'IDLE'; // 'IDLE' | 'PINCHED' | 'RELEASED'
      this.pinchAt = 0;
      this.prevPinchDist = null;
      this.prevPinchTime = 0;

      // Wave fallback state
      this.prevFrame = null;
      this.prevMotion = null;
      this.waveStreak = 0;
      this.frameCount = 0;

      // Audio state
      this.analyser = null;
      this.audioTrack = null;
      this.freqData = null;
      this.timeData = null;
      this.noiseFloor = 16;
      this.audioPeakActive = false;
      this.audioPeakStart = 0;
      this.lastAudioLevel = 0;
    }

    configure({ sensitivity, requireAudio, triggerMode }) {
      if (typeof sensitivity === 'number') this.sensitivity = Math.max(1, Math.min(10, sensitivity));
      if (typeof requireAudio === 'boolean') this.requireAudio = requireAudio;
      if (typeof triggerMode === 'string' && triggerMode !== this.triggerMode) {
        this.triggerMode = triggerMode;
        this.resetCandidates();
      }
    }

    resetCandidates() {
      this.lastVisualSnapAt = 0;
      this.lastAudioSnapAt = 0;
      this.pinchState = 'IDLE';
      this.prevPinchDist = null;
      this.waveStreak = 0;
      this.audioPeakActive = false;
    }

    lockFor(ms, now = performance.now()) {
      this.lockedUntil = Math.max(this.lockedUntil, now + ms);
      this.resetCandidates();
    }

    attachAudio(audioCtx, sourceNode, track) {
      if (!audioCtx || !sourceNode) return;
      this.audioTrack = track || null;
      this.analyser = audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.12;
      sourceNode.connect(this.analyser);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeData = new Float32Array(this.analyser.fftSize);
      this.sampleRate = audioCtx.sampleRate || 48000;
    }

    _isAudioLive() {
      if (!this.analyser) return false;
      if (this.audioTrack && this.audioTrack.readyState !== 'live') return false;
      return true;
    }

    update(procData, mask, procW, procH, now = performance.now(), hands = []) {
      if (this.triggerMode === 'manual') {
        this._updatePrev(procData);
        return;
      }
      if (now < this.lockedUntil || now - this.lastTriggerAt < this.cooldownMs) {
        this._updatePrev(procData);
        return;
      }

      const audioLive = this._isAudioLive();

      if (this.triggerMode === 'snap') {
        const audioSnap = audioLive ? this._detectAudioTransient(now, 'snap') : false;
        if (audioSnap) this.lastAudioSnapAt = now;

        const handSnap = this._detectHandPinchRelease(hands, now);
        if (handSnap) this.lastVisualSnapAt = now;

        const win = document.hidden ? 550 : this.fusionWindowMs;
        const visualRecent = now - this.lastVisualSnapAt <= win;
        const audioRecent = now - this.lastAudioSnapAt <= win;
        const handVisible = Array.isArray(hands) && hands.length > 0;
        const micSilent = !audioLive || this.lastAudioLevel < 0.004;

        if (this.requireAudio && audioLive) {
          if ((visualRecent && audioRecent) || (audioSnap && handVisible) || (handSnap && micSilent)) {
            this._fire(now);
          }
        } else if (handSnap || audioSnap) {
          this._fire(now);
        }
        this._updatePrev(procData);
      } else if (this.triggerMode === 'sound') {
        this._updatePrev(procData);
        if (audioLive && this._detectAudioTransient(now, 'sound')) {
          this._fire(now);
        }
      } else if (this.triggerMode === 'wave') {
        if (this._detectHandWave(procData, procW, procH, hands)) {
          this._fire(now);
        }
      }
    }

    _fire(now) {
      this.lastTriggerAt = now;
      this.resetCandidates();
      if (this.onSnap) this.onSnap();
    }

    _updatePrev(procData) {
      if (!this.prevFrame || this.prevFrame.length !== procData.length) {
        this.prevFrame = new Uint8ClampedArray(procData);
      } else {
        this.prevFrame.set(procData);
      }
    }

    /**
     * MediaPipe HandLandmarker pinch-release state machine.
     * Rejects 2-hand claps and open-hand waves.
     */
    _detectHandPinchRelease(hands, now) {
      if (!Array.isArray(hands) || hands.length === 0) {
        if (now - this.pinchAt > 450) this.pinchState = 'IDLE';
        return false;
      }

      // Clap rejection: if 2 hands are close together, reject as a clap!
      if (hands.length >= 2) {
        const palmDist = Math.hypot(hands[0].palmX - hands[1].palmX, hands[0].palmY - hands[1].palmY);
        if (palmDist < 0.34) {
          this.pinchState = 'IDLE';
          return false;
        }
      }

      const d = hands[0].pinchDist;
      const PINCH_ENTER = 0.42 + (this.sensitivity - 6) * 0.015;
      const PINCH_EXIT = 0.46;
      const MIN_RELEASE_SPEED = 0.45; // normalized palm-widths / sec

      if (this.pinchState === 'IDLE') {
        if (d <= PINCH_ENTER) {
          this.pinchState = 'PINCHED';
          this.pinchAt = now;
        }
      } else if (this.pinchState === 'PINCHED') {
        if (now - this.pinchAt > 550) {
          this.pinchState = 'IDLE';
        } else if (d >= PINCH_EXIT && this.prevPinchDist !== null) {
          const dt = Math.max(0.01, (now - this.prevPinchTime) / 1000);
          const speed = (d - this.prevPinchDist) / dt;
          this.pinchState = 'IDLE';
          if (speed >= MIN_RELEASE_SPEED) {
            this.prevPinchDist = d;
            this.prevPinchTime = now;
            return true;
          }
        }
      }

      this.prevPinchDist = d;
      this.prevPinchTime = now;
      return false;
    }

    _detectHandWave(procData, procW, procH, hands) {
      this.frameCount++;
      const n = procW * procH;
      if (!this.prevFrame || this.prevFrame.length !== procData.length) {
        this.prevFrame = new Uint8ClampedArray(procData);
        this.prevMotion = new Float32Array(n);
        return false;
      }
      if (this.frameCount < 30) {
        this._updatePrev(procData);
        return false;
      }

      // If HandLandmarker sees a hand, require it to be open (not pinched)
      if (Array.isArray(hands) && hands.length > 0 && hands[0].pinchDist < 0.40) {
        this._updatePrev(procData);
        this.waveStreak = 0;
        return false;
      }

      const yStart = Math.floor(procH * 0.08);
      const yEnd = Math.floor(procH * 0.80);
      const xStart = Math.floor(procW * 0.06);
      const xEnd = Math.floor(procW * 0.94);

      const cellsX = 16;
      const cellsY = 12;
      const cellW = (xEnd - xStart) / cellsX;
      const cellH = (yEnd - yStart) / cellsY;
      let maxCellAccel = 0;
      let activeCells = 0;

      for (let cy = 0; cy < cellsY; cy++) {
        const py0 = Math.floor(yStart + cy * cellH);
        const py1 = Math.floor(yStart + (cy + 1) * cellH);
        for (let cx = 0; cx < cellsX; cx++) {
          const px0 = Math.floor(xStart + cx * cellW);
          const px1 = Math.floor(xStart + (cx + 1) * cellW);
          let accelSum = 0;
          let count = 0;
          for (let y = py0; y < py1; y += 2) {
            const row = y * procW;
            for (let x = px0; x < px1; x += 2) {
              const idx = row + x;
              const p = idx * 4;
              const dt =
                (Math.abs(procData[p] - this.prevFrame[p]) +
                  Math.abs(procData[p + 1] - this.prevFrame[p + 1]) +
                  Math.abs(procData[p + 2] - this.prevFrame[p + 2])) *
                0.333;
              const at = Math.abs(dt - this.prevMotion[idx]);
              this.prevMotion[idx] = dt;
              if (at > 16) accelSum += at;
              count++;
            }
          }
          const score = count > 0 ? accelSum / count : 0;
          if (score > 13) activeCells++;
          if (score > maxCellAccel) maxCellAccel = score;
        }
      }

      this._updatePrev(procData);

      if (activeCells >= 4 && activeCells <= 28 && maxCellAccel > (28 - this.sensitivity * 1.4)) {
        this.waveStreak++;
        if (this.waveStreak >= 2) {
          this.waveStreak = 0;
          return true;
        }
      } else {
        this.waveStreak = 0;
      }
      return false;
    }

    _detectAudioTransient(now, mode) {
      if (!this.analyser) return false;

      this.analyser.getByteFrequencyData(this.freqData);
      this.analyser.getFloatTimeDomainData(this.timeData);

      const sr = this.sampleRate || 48000;
      const binHz = sr / this.analyser.fftSize;

      let peak = 0;
      let sqSum = 0;
      let zc = 0;
      let prevSign = this.timeData[0] >= 0;
      for (let i = 0; i < this.timeData.length; i++) {
        const s = this.timeData[i];
        const v = Math.abs(s);
        if (v > peak) peak = v;
        sqSum += v * v;
        const sign = s >= 0;
        if (i > 0 && sign !== prevSign) zc++;
        prevSign = sign;
      }
      const rms = Math.sqrt(sqSum / this.timeData.length) + 1e-5;
      const crest = peak / rms;
      const zcr = zc / Math.max(1, this.timeData.length - 1);
      this.lastAudioLevel = Math.min(1, peak * 3.5);

      const lowEndBin = Math.min(this.freqData.length - 1, Math.ceil(1000 / binHz));
      const highStartBin = Math.max(1, Math.floor(2000 / binHz));
      const highEndBin = Math.min(this.freqData.length - 1, Math.ceil(7500 / binHz));

      let lowEnergy = 0;
      for (let i = 1; i <= lowEndBin; i++) {
        const m = this.freqData[i];
        lowEnergy += m * m;
      }
      let highEnergy = 0;
      let snapBandSum = 0;
      let snapPeak = 0;
      for (let i = highStartBin; i <= highEndBin; i++) {
        const m = this.freqData[i];
        highEnergy += m * m;
        snapBandSum += m;
        if (m > snapPeak) snapPeak = m;
      }
      const snapAvg = snapBandSum / Math.max(1, highEndBin - highStartBin + 1);
      const snapScore = snapPeak * 0.7 + snapAvg * 0.3;
      const rHL = highEnergy / (lowEnergy + 100);

      let num = 0, den = 0;
      for (let i = 1; i < this.freqData.length; i++) {
        const m = this.freqData[i];
        num += (i * binHz) * m;
        den += m;
      }
      const centroid = num / (den + 1e-5);

      if (snapScore < this.noiseFloor * 1.7) {
        this.noiseFloor = this.noiseFloor * 0.95 + snapScore * 0.05;
      }

      const mult = 2.6 - this.sensitivity * 0.12;
      let isMatch = false;

      if (mode === 'snap') {
        isMatch =
          snapScore > Math.max(36, this.noiseFloor * mult) &&
          rHL > 0.65 &&
          centroid > 1350 &&
          zcr > 0.05 &&
          crest > 2.4 &&
          peak > 0.02;
      } else {
        isMatch =
          snapScore > Math.max(40, this.noiseFloor * (mult * 0.85)) &&
          crest > 2.9 &&
          peak > 0.04;
      }

      if (isMatch && !this.audioPeakActive) {
        this.audioPeakActive = true;
        this.audioPeakStart = now;
        return true;
      }

      if (!isMatch && this.audioPeakActive && now - this.audioPeakStart > 75) {
        this.audioPeakActive = false;
      }
      return false;
    }
  }

  NS.SnapDetector = SnapDetector;
})();
