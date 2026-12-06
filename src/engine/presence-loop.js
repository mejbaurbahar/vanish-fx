(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  /**
   * Rolling Natural Activity Buffer + Multi-Segment Crossfade Presence Loop.
   * Continuously captures recent natural posture, eye blinks, and breathing,
   * selects best-matching loop boundaries via frame similarity, and plays
   * non-robotic cross-faded segments with subtle breathing micro-motion.
   */
  class PresenceLoopEngine {
    constructor({ maxFrames = 120, captureIntervalMs = 100, durationSeconds = 3 } = {}) {
      this.maxFrames = maxFrames; // up to 12s @ 10 FPS
      this.captureIntervalMs = captureIntervalMs;
      this.targetFrames = Math.max(20, Math.min(100, Math.round(durationSeconds * 10)));
      this.posePart = 'full'; // 'full' | 'upper' | 'person'
      this.lastCaptureAt = 0;
      this.capturing = false;

      // Rolling ring buffer of { bitmap, feat, motion, t }
      this.ring = [];

      // Frozen playback segments when active
      this.active = false;
      this.segments = []; // array of arrays of { bitmap }
      this.segIdx = 0;
      this.frameInSeg = 0;
      this.lastPlayTick = 0;
      this.fadeFrames = 6; // smooth crossfade between segments

      this.featCanvas = document.createElement('canvas');
      this.featCanvas.width = 32;
      this.featCanvas.height = 24;
      this.featCtx = this.featCanvas.getContext('2d', { willReadFrequently: true });
    }

    /**
     * Continuously record natural background activity while in 'normal' state.
     */
    pushLiveFrame(videoEl, now = performance.now()) {
      if (this.active || this.capturing) return;
      if (!videoEl || videoEl.readyState < 2) return;
      if (now - this.lastCaptureAt < this.captureIntervalMs) return;
      if (typeof createImageBitmap !== 'function') return;

      this.lastCaptureAt = now;
      this.capturing = true;

      // Compute 32x24 grayscale posture/activity feature vector
      this.featCtx.drawImage(videoEl, 0, 0, 32, 24);
      const rgba = this.featCtx.getImageData(0, 0, 32, 24).data;
      const feat = new Uint8Array(32 * 24);
      for (let i = 0; i < feat.length; i++) {
        const p = i * 4;
        feat[i] = (rgba[p] * 0.3 + rgba[p + 1] * 0.59 + rgba[p + 2] * 0.11) | 0;
      }

      let motion = 0;
      if (this.ring.length > 0) {
        const prev = this.ring[this.ring.length - 1].feat;
        for (let i = 0; i < feat.length; i++) {
          motion += Math.abs(feat[i] - prev[i]);
        }
        motion /= feat.length;
      }

      createImageBitmap(videoEl)
        .then((bitmap) => {
          this.capturing = false;
          if (this.active) {
            bitmap.close();
            return;
          }
          this.ring.push({ bitmap, feat, motion, t: now });
          while (this.ring.length > this.maxFrames) {
            const old = this.ring.shift();
            try { old.bitmap.close(); } catch (_) {}
          }
        })
        .catch(() => {
          this.capturing = false;
        });
    }

    setDurationSeconds(sec) {
      const s = Math.max(3, Math.min(10, Number(sec) || 3));
      this.targetFrames = Math.round(s * 10);
    }

    setPosePart(part) {
      this.posePart = part === 'upper' || part === 'person' ? part : 'full';
    }

    resetRing() {
      this.stopPlayback();
      while (this.ring.length > 0) {
        const item = this.ring.shift();
        try { item.bitmap.close(); } catch (_) {}
      }
      this.lastCaptureAt = 0;
    }

    getBufferProgress() {
      return Math.min(1, this.ring.length / this.targetFrames);
    }

    hasEnoughHistory() {
      return this.ring.length >= this.targetFrames;
    }

    /**
     * Lock in the best natural multi-segment loop from the rolling activity buffer.
     */
    startPlayback(now = performance.now()) {
      if (this.ring.length < 2) return false;

      const N = this.ring.length;
      const startScan = Math.max(0, N - this.targetFrames);
      // Find best loop boundary pair (i, j) within the selected duration window
      let bestI = startScan;
      let bestJ = N - 1;
      let bestScore = Infinity;

      const minGap = Math.min(N - startScan - 1, Math.max(15, Math.floor(this.targetFrames * 0.6)));
      for (let i = startScan; i < N - minGap; i += 2) {
        for (let j = i + minGap; j < N; j += 2) {
          const fa = this.ring[i].feat;
          const fb = this.ring[j].feat;
          let diff = 0;
          for (let k = 0; k < fa.length; k += 2) {
            diff += Math.abs(fa[k] - fb[k]);
          }
          // Slightly prefer longer natural spans & low boundary motion
          const spanBonus = (j - i) * 0.4;
          const score = diff - spanBonus + (this.ring[i].motion + this.ring[j].motion) * 12;
          if (score < bestScore) {
            bestScore = score;
            bestI = i;
            bestJ = j;
          }
        }
      }

      // Build 2-3 natural segments from [bestI..bestJ] (forward, subtle mid-slice, reverse-soft)
      const mainSlice = this.ring.slice(bestI, bestJ + 1).map((item) => item.bitmap);
      this.segments = [mainSlice];

      if (mainSlice.length >= 30) {
        // Add a second overlapping natural sub-segment from the middle for non-repetitive cadence
        const midA = Math.floor(mainSlice.length * 0.2);
        const midB = Math.floor(mainSlice.length * 0.85);
        this.segments.push(mainSlice.slice(midA, midB));
      }

      this.segIdx = 0;
      this.frameInSeg = 0;
      this.lastPlayTick = now;
      this.active = true;
      return true;
    }

    stopPlayback() {
      this.active = false;
      this.segments = [];
      this.segIdx = 0;
      this.frameInSeg = 0;
    }

    /**
     * Render the lifelike presence loop with smooth segment crossfading
     * and subtle organic breathing micro-motion.
     */
    render(ctx, width, height, now = performance.now(), liveVideo = null) {
      if (!this.active || this.segments.length === 0) return;

      const seg = this.segments[this.segIdx];
      if (!seg || seg.length === 0) return;

      // Advance at 10 FPS (matching capture rate)
      if (now - this.lastPlayTick >= this.captureIntervalMs) {
        const steps = Math.min(3, Math.floor((now - this.lastPlayTick) / this.captureIntervalMs));
        this.lastPlayTick = now;
        this.frameInSeg += steps;

        if (this.frameInSeg >= seg.length) {
          this.segIdx = (this.segIdx + 1) % this.segments.length;
          this.frameInSeg = 0;
        }
      }

      const curSeg = this.segments[this.segIdx];
      const idx = Math.min(curSeg.length - 1, this.frameInSeg);
      const bmp = curSeg[idx];

      // Subtle organic breathing micro-scale (~0.25%) so pose never feels frozen
      const breath = 1.0 + 0.0025 * Math.sin(now * 0.0016);
      const dw = width * breath;
      const dh = height * breath;
      const dx = (width - dw) * 0.5;
      const dy = (height - dh) * 0.5;

      // Never crop/zoom: a zoomed loop is an obvious tell that the camera changed. 'upper' loops only the top
      // ~72% of the picture and keeps the lower part live (feathered seam), everything else loops fully.
      const isUpper = this.posePart === 'upper' && liveVideo && liveVideo.readyState >= 2;
      ctx.save();
      if (isUpper) {
        ctx.drawImage(liveVideo, 0, 0, width, height);
        const cut = height * 0.72, feather = height * 0.1;
        const layer = this._layer || (this._layer = document.createElement('canvas'));
        if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height; }
        const lc = layer.getContext('2d');
        lc.globalCompositeOperation = 'source-over';
        lc.clearRect(0, 0, width, height);
        lc.drawImage(bmp, dx, dy, dw, dh);
        if (idx < this.fadeFrames) {
          const prevSeg = this.segments[(this.segIdx - 1 + this.segments.length) % this.segments.length];
          lc.globalAlpha = Math.max(0, Math.min(1, 1 - idx / this.fadeFrames));
          lc.drawImage(prevSeg[prevSeg.length - 1], dx, dy, dw, dh);
          lc.globalAlpha = 1;
        }
        lc.globalCompositeOperation = 'destination-in';
        const g = lc.createLinearGradient(0, cut - feather, 0, cut);
        g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        lc.fillStyle = g;
        lc.fillRect(0, 0, width, cut);
        lc.globalCompositeOperation = 'source-over';
        ctx.drawImage(layer, 0, 0);
      } else {
        ctx.drawImage(bmp, dx, dy, dw, dh);
        // Cross-fade the loop point (also for a single segment) so it never pops
        if (idx < this.fadeFrames) {
          const prevSeg = this.segments[(this.segIdx - 1 + this.segments.length) % this.segments.length];
          ctx.globalAlpha = Math.max(0, Math.min(1, 1 - idx / this.fadeFrames));
          ctx.drawImage(prevSeg[prevSeg.length - 1], dx, dy, dw, dh);
        }
      }
      ctx.restore();
    }

    destroy() {
      this.stopPlayback();
      while (this.ring.length > 0) {
        const item = this.ring.shift();
        try { item.bitmap.close(); } catch (_) {}
      }
    }
  }

  NS.PresenceLoopEngine = PresenceLoopEngine;
})();
