(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  /**
   * Hybrid ML (MediaPipe SelfieSegmenter via extension iframe) + Temporal
   * Background Atlas + On-device Empty-Room Inpainter.
   */
  class BackgroundModel {
    constructor(procW = 160, procH = 120) {
      this.procW = procW;
      this.procH = procH;
      this.n = procW * procH;

      // Temporal Background Atlas
      this.bgMean = new Float32Array(this.n * 3);
      this.bgVar = new Float32Array(this.n);
      this.bgConfidence = new Float32Array(this.n); // 0..1 trust in bgMean as true empty room
      this.prevFrame = new Uint8ClampedArray(this.n * 3);
      this.everMoved = new Uint8Array(this.n);

      // Person confidence & masks
      this.mlMask = new Float32Array(this.n); // latest ML confidence [0..1]
      this.mlReady = false;
      this.mlLastReceivedAt = 0;
      this.latestHands = [];
      this.handsUpdatedAt = 0;
      this.segPort = null;
      this.segBusy = false;
      this.lastSegSentAt = 0;
      this.segSeq = 0;

      // Clean Room Capture (3s empty-room temporal median plate)
      this.cleanCaptureActive = false;
      this.cleanFrames = [];
      this.cleanTargetFrames = 24;
      this.hasCleanPlate = false;
      this.cleanPlateCanvas = document.createElement('canvas');
      this.cleanPlateCanvas.width = procW;
      this.cleanPlateCanvas.height = procH;
      this.cleanPlateCtx = this.cleanPlateCanvas.getContext('2d');

      this.mask = new Uint8Array(this.n);
      this.tempMask = new Uint8Array(this.n);
      this.removeMask = new Uint8Array(this.n);
      this.softAlpha = new Float32Array(this.n);

      this.inpaintedRGBA = new Uint8ClampedArray(this.n * 4);
      this.hasInpaint = false;

      this.frameCount = 0;
      this.learningFrames = 150;
      this.initialized = false;

      this.procCanvas = document.createElement('canvas');
      this.procCanvas.width = procW;
      this.procCanvas.height = procH;
      this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true });

      this.bgCanvas = document.createElement('canvas');
      this.bgCanvas.width = procW;
      this.bgCanvas.height = procH;
      this.bgCtx = this.bgCanvas.getContext('2d', { willReadFrequently: true });
      this.bgImageData = this.bgCtx.createImageData(procW, procH);
    }

    setSegPort(port) {
      if (!port) return;
      this.segPort = port;
      port.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg) return;
        if (msg.type === 'MASK' && msg.data) {
          this.segBusy = false;
          const src = new Float32Array(msg.data);
          this._resampleMlMask(src, msg.width, msg.height);
          this.mlReady = true;
          this.mlLastReceivedAt = performance.now();
          this.latestHands = Array.isArray(msg.hands) ? msg.hands : [];
          this.handsUpdatedAt = this.mlLastReceivedAt;
        } else if (msg.type === 'MASK_EMPTY' || msg.type === 'SEG_ERROR') {
          this.segBusy = false;
          if (msg.hands) {
            this.latestHands = msg.hands;
            this.handsUpdatedAt = performance.now();
          }
        }
      };
    }

    _resampleMlMask(src, srcW, srcH) {
      const { procW, procH, mlMask } = this;
      if (srcW === procW && srcH === procH) {
        mlMask.set(src);
        return;
      }
      for (let y = 0; y < procH; y++) {
        const sy = Math.min(srcH - 1, Math.floor((y * srcH) / procH));
        const sRow = sy * srcW;
        const dRow = y * procW;
        for (let x = 0; x < procW; x++) {
          const sx = Math.min(srcW - 1, Math.floor((x * srcW) / procW));
          mlMask[dRow + x] = src[sRow + sx];
        }
      }
    }

    _maybeDispatchSeg(now) {
      if (!this.segPort || this.segBusy) return;
      if (now - this.lastSegSentAt < 68) return; // ~14 FPS inference cap
      if (typeof createImageBitmap !== 'function') return;

      this.segBusy = true;
      this.lastSegSentAt = now;
      const id = ++this.segSeq;

      createImageBitmap(this.procCanvas)
        .then((bitmap) => {
          if (!this.segPort) {
            bitmap.close();
            this.segBusy = false;
            return;
          }
          this.segPort.postMessage({ type: 'SEGMENT', id, bitmap }, [bitmap]);
        })
        .catch(() => {
          this.segBusy = false;
        });
    }

    reset() {
      this.frameCount = 0;
      this.initialized = false;
      this.hasInpaint = false;
      this.hasCleanPlate = false;
      this.cleanCaptureActive = false;
      this.cleanFrames = [];
      this.bgVar.fill(180);
      this.bgConfidence.fill(0);
      this.everMoved.fill(0);
      this.mask.fill(0);
      this.removeMask.fill(0);
      this.softAlpha.fill(0);
    }

    startCleanRoomCapture() {
      this.cleanFrames = [];
      this.cleanCaptureActive = true;
      this.hasCleanPlate = false;
    }

    getCleanCaptureProgress() {
      if (!this.cleanCaptureActive) return this.hasCleanPlate ? 1 : 0;
      return Math.min(1, this.cleanFrames.length / this.cleanTargetFrames);
    }

    _processCleanCapture(data, useMl) {
      if (!this.cleanCaptureActive) return;
      if (useMl) {
        let fgPixels = 0;
        for (let i = 0; i < this.n; i++) {
          if (this.mlMask[i] > 0.25) fgPixels++;
        }
        if (fgPixels / this.n > 0.05) return; // Wait until user steps out of frame
      }

      const snap = new Uint8ClampedArray(data);
      this.cleanFrames.push(snap);
      if (this.cleanFrames.length >= this.cleanTargetFrames) {
        this._buildTemporalMedianCleanPlate();
        this.cleanCaptureActive = false;
        this.cleanFrames = [];
        this.hasCleanPlate = true;
      }
    }

    _buildTemporalMedianCleanPlate() {
      const { procW, procH, n, cleanFrames, bgImageData } = this;
      const out = bgImageData.data;
      const count = cleanFrames.length;
      const bufR = new Uint8Array(count);
      const bufG = new Uint8Array(count);
      const bufB = new Uint8Array(count);
      const mid = count >> 1;

      for (let i = 0; i < n; i++) {
        const p = i * 4;
        for (let k = 0; k < count; k++) {
          bufR[k] = cleanFrames[k][p];
          bufG[k] = cleanFrames[k][p + 1];
          bufB[k] = cleanFrames[k][p + 2];
        }
        bufR.sort();
        bufG.sort();
        bufB.sort();
        out[p] = bufR[mid];
        out[p + 1] = bufG[mid];
        out[p + 2] = bufB[mid];
        out[p + 3] = 255;
      }
      this.cleanPlateCtx.putImageData(bgImageData, 0, 0);
      this.bgCtx.putImageData(bgImageData, 0, 0);
    }

    getLearningProgress() {
      return Math.min(1, this.frameCount / this.learningFrames);
    }

    processFrame(videoEl, now = performance.now()) {
      const { procW, procH, n } = this;
      this.procCtx.drawImage(videoEl, 0, 0, procW, procH);
      const imgData = this.procCtx.getImageData(0, 0, procW, procH);
      const data = imgData.data;

      // Dispatch async ML segmentation with backpressure
      this._maybeDispatchSeg(now);

      let lumaSum = 0;
      for (let i = 0; i < n; i += 8) {
        const p = i * 4;
        lumaSum += data[p] + data[p + 1] + data[p + 2];
      }
      const avgBrightness = lumaSum / (n / 8) / 3;

      if (!this.initialized) {
        if (avgBrightness < 6) {
          return { procData: data, mask: this.mask, softAlpha: this.softAlpha, procW, procH };
        }
        for (let i = 0; i < n; i++) {
          const p = i * 4;
          const q = i * 3;
          this.bgMean[q] = data[p];
          this.bgMean[q + 1] = data[p + 1];
          this.bgMean[q + 2] = data[p + 2];
          this.prevFrame[q] = data[p];
          this.prevFrame[q + 1] = data[p + 1];
          this.prevFrame[q + 2] = data[p + 2];
          this.bgVar[i] = 140;
          this.bgConfidence[i] = 0.05;
        }
        this.initialized = true;
        this.frameCount = 1;
        if (!this.hasInpaint) this._syncBgCanvas();
        return { procData: data, mask: this.mask, softAlpha: this.softAlpha, procW, procH };
      }

      this.frameCount++;
      const useMl = this.mlReady && now - this.mlLastReceivedAt < 1000;
      const allowMotionTrack = this.frameCount > 30;
      let movedCount = 0;
      const frameMoved = new Uint8Array(n);
      let skinSumX = 0, skinSumY = 0, skinCount = 0;

      for (let y = 0; y < procH; y++) {
        const row = y * procW;
        for (let x = 0; x < procW; x++) {
          const i = row + x;
          const p = i * 4;
          const q = i * 3;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];

          const dr = r - this.bgMean[q];
          const dg = g - this.bgMean[q + 1];
          const db = b - this.bgMean[q + 2];
          const colorDistSq = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;

          const motion =
            Math.abs(r - this.prevFrame[q]) +
            Math.abs(g - this.prevFrame[q + 1]) +
            Math.abs(b - this.prevFrame[q + 2]);

          this.prevFrame[q] = r;
          this.prevFrame[q + 1] = g;
          this.prevFrame[q + 2] = b;

          if (allowMotionTrack && motion > 36) {
            frameMoved[i] = 1;
            movedCount++;
          }

          if (useMl) {
            // Hysteresis on floating-point ML confidence mask [0..1]
            const conf = this.mlMask[i];
            const wasFg = this.mask[i] > 128;
            const isFg = wasFg ? conf > 0.35 : conf > 0.58;
            this.mask[i] = isFg ? 255 : 0;

            // Update Temporal Background Atlas ONLY where ML strongly confirms empty room (< 0.08)
            if (conf < 0.08 && motion < 10) {
              const alpha = this.bgConfidence[i] < 0.3 ? 0.12 : 0.03;
              this.bgMean[q] += alpha * dr;
              this.bgMean[q + 1] += alpha * dg;
              this.bgMean[q + 2] += alpha * db;
              this.bgVar[i] = Math.max(80, Math.min(900, this.bgVar[i] * (1 - alpha) + colorDistSq * alpha));
              this.bgConfidence[i] = Math.min(1, this.bgConfidence[i] + 0.04);
            }
          } else {
            // Heuristic fallback while ML warms up
            const lumDiff = Math.abs((r + g + b) - (this.bgMean[q] + this.bgMean[q + 1] + this.bgMean[q + 2])) * 0.333;
            const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
            const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
            const isCenterZone = x > procW * 0.18 && x < procW * 0.82 && y > procH * 0.06 && y < procH * 0.88;
            const isSkin = isCenterZone && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 175 && (r + g + b) > 90;

            if (isSkin && y < procH * 0.7) {
              skinSumX += x;
              skinSumY += y;
              skinCount++;
            }

            const thresh = Math.max(450, this.bgVar[i] * 3.0);
            const isFg = (colorDistSq > thresh && lumDiff > 10) || isSkin;
            this.mask[i] = isFg ? 255 : 0;

            if (!isFg && !this.everMoved[i] && motion < 14) {
              const alpha = 0.03;
              this.bgMean[q] += alpha * dr;
              this.bgMean[q + 1] += alpha * dg;
              this.bgMean[q + 2] += alpha * db;
              this.bgConfidence[i] = Math.min(0.5, this.bgConfidence[i] + 0.02);
            }
          }
        }
      }

      if (allowMotionTrack && movedCount < n * 0.45) {
        for (let i = 0; i < n; i++) {
          if (frameMoved[i]) this.everMoved[i] = 1;
        }
      }

      // Only apply portrait ellipse fallback when ML is not yet active
      if (!useMl) {
        const faceX = skinCount > 20 ? skinSumX / skinCount : procW * 0.5;
        const faceY = skinCount > 20 ? skinSumY / skinCount : procH * 0.42;

        for (let y = 0; y < procH; y++) {
          const row = y * procW;
          for (let x = 0; x < procW; x++) {
            const i = row + x;
            if (x < procW * 0.10 || x > procW * 0.90) continue;
            if (this.everMoved[i] && x > procW * 0.15 && x < procW * 0.85) {
              this.mask[i] = 255;
              continue;
            }
            const hx = (x - faceX) / (procW * 0.17);
            const hy = (y - faceY) / (procH * 0.25);
            if (hx * hx + hy * hy < 1.0) {
              this.mask[i] = 255;
              continue;
            }
            if (y >= faceY) {
              const t = Math.min(1, (y - faceY) / (procH * 0.38));
              const halfW = procW * (0.17 + 0.24 * t);
              if (Math.abs(x - faceX) < halfW) this.mask[i] = 255;
            }
          }
        }
      }

      this._morphClean();

      for (let i = 0; i < n; i++) {
        const target = useMl ? Math.max(this.mlMask[i], this.mask[i] / 255) : (this.mask[i] / 255);
        this.softAlpha[i] = this.softAlpha[i] * 0.4 + target * 0.6;
      }

      if (this.cleanCaptureActive) {
        this._processCleanCapture(data, useMl);
      }

      if (!this.hasInpaint && !this.hasCleanPlate) {
        this._syncBgCanvas();
      }
      return { procData: data, mask: this.mask, softAlpha: this.softAlpha, procW, procH, hands: this.latestHands };
    }

    _morphClean() {
      const { procW, procH, mask, tempMask } = this;
      for (let y = 1; y < procH - 1; y++) {
        const row = y * procW;
        for (let x = 1; x < procW - 1; x++) {
          const idx = row + x;
          let count = 0;
          if (mask[idx - procW - 1]) count++;
          if (mask[idx - procW]) count++;
          if (mask[idx - procW + 1]) count++;
          if (mask[idx - 1]) count++;
          if (mask[idx]) count++;
          if (mask[idx + 1]) count++;
          if (mask[idx + procW - 1]) count++;
          if (mask[idx + procW]) count++;
          if (mask[idx + procW + 1]) count++;
          tempMask[idx] = count >= 4 ? 255 : 0;
        }
      }
      for (let y = 1; y < procH - 1; y++) {
        const row = y * procW;
        for (let x = 1; x < procW - 1; x++) {
          const idx = row + x;
          const any =
            tempMask[idx] ||
            tempMask[idx - 1] ||
            tempMask[idx + 1] ||
            tempMask[idx - procW] ||
            tempMask[idx + procW];
          mask[idx] = any ? 255 : 0;
        }
      }
    }

    _dilateRemoveMask(radius) {
      const { procW, procH, mask, mlMask, mlReady, removeMask } = this;
      // Conservative privacy mask: include low-confidence hair/shoulder/chair halo (ml > 0.16)
      for (let i = 0; i < this.n; i++) {
        removeMask[i] = mask[i] || (mlReady && mlMask[i] > 0.16) ? 255 : 0;
      }
      const r = Math.max(8, Math.round(procW * 0.055)); // ~9px at 160w -> completely clears halo
      const steps = typeof radius === 'number' ? radius : r;
      const tmp = new Uint8Array(this.n);
      for (let step = 0; step < steps; step++) {
        tmp.set(removeMask);
        for (let y = 1; y < procH - 1; y++) {
          const row = y * procW;
          for (let x = 2; x < procW - 2; x++) {
            const idx = row + x;
            if (tmp[idx] || tmp[idx - 1] || tmp[idx + 1] || tmp[idx - procW] || tmp[idx + procW]) {
              removeMask[idx] = 255;
            }
          }
        }
      }
      for (let y = 0; y < procH; y++) {
        removeMask[y * procW] = 0;
        removeMask[y * procW + 1] = 0;
        removeMask[y * procW + procW - 2] = 0;
        removeMask[y * procW + procW - 1] = 0;
      }
    }

    _syncBgCanvas() {
      const { n, bgImageData, bgMean } = this;
      const d = bgImageData.data;
      for (let i = 0; i < n; i++) {
        const p = i * 4;
        const q = i * 3;
        d[p] = bgMean[q];
        d[p + 1] = bgMean[q + 1];
        d[p + 2] = bgMean[q + 2];
        d[p + 3] = 255;
      }
      this.bgCtx.putImageData(bgImageData, 0, 0);
    }

    /**
     * Reconstructs the empty room using:
     * 1) Live background pixels where removeMask == 0
     * 2) High-confidence Temporal Background Atlas pixels where previously observed
     * 3) Horizontal scanline interpolation + vertical smoothing for remaining holes
     */
    buildEmptyRoom(currentProcData) {
      if (this.hasCleanPlate) {
        this.bgCtx.drawImage(this.cleanPlateCanvas, 0, 0);
        this.hasInpaint = true;
        return;
      }
      const { procW, procH, n, removeMask, bgMean, bgConfidence, inpaintedRGBA } = this;
      this._dilateRemoveMask();

      const known = new Uint8Array(n);

      for (let i = 0; i < n; i++) {
        const p = i * 4;
        const q = i * 3;
        if (removeMask[i] === 0) {
          inpaintedRGBA[p] = currentProcData ? currentProcData[p] : bgMean[q];
          inpaintedRGBA[p + 1] = currentProcData ? currentProcData[p + 1] : bgMean[q + 1];
          inpaintedRGBA[p + 2] = currentProcData ? currentProcData[p + 2] : bgMean[q + 2];
          inpaintedRGBA[p + 3] = 255;
          known[i] = 1;
        } else if (bgConfidence[i] >= 0.55) {
          // Real previously-observed empty room behind the person!
          inpaintedRGBA[p] = bgMean[q];
          inpaintedRGBA[p + 1] = bgMean[q + 1];
          inpaintedRGBA[p + 2] = bgMean[q + 2];
          inpaintedRGBA[p + 3] = 255;
          known[i] = 1;
        } else {
          inpaintedRGBA[p] = bgMean[q];
          inpaintedRGBA[p + 1] = bgMean[q + 1];
          inpaintedRGBA[p + 2] = bgMean[q + 2];
          inpaintedRGBA[p + 3] = 255;
          known[i] = 0;
        }
      }

      for (let y = 0; y < procH; y++) {
        const row = y * procW;
        let x = 0;
        while (x < procW) {
          if (known[row + x]) {
            x++;
            continue;
          }
          const startX = x;
          while (x < procW && !known[row + x]) x++;
          const endX = x - 1;

          const hasLeft = startX > 0;
          const hasRight = endX < procW - 1;
          if (!hasLeft && !hasRight) continue;

          const lp = (row + (hasLeft ? startX - 1 : endX + 1)) * 4;
          const rp = (row + (hasRight ? endX + 1 : startX - 1)) * 4;
          const span = Math.max(1, endX - startX + 1);

          for (let kx = startX; kx <= endX; kx++) {
            const t = (kx - startX + 1) / (span + 1);
            const p = (row + kx) * 4;
            const grain = (((row + kx) * 1103515245 + 12345) & 7) - 3.5;
            inpaintedRGBA[p] = Math.max(0, Math.min(255, inpaintedRGBA[lp] * (1 - t) + inpaintedRGBA[rp] * t + grain));
            inpaintedRGBA[p + 1] = Math.max(0, Math.min(255, inpaintedRGBA[lp + 1] * (1 - t) + inpaintedRGBA[rp + 1] * t + grain));
            inpaintedRGBA[p + 2] = Math.max(0, Math.min(255, inpaintedRGBA[lp + 2] * (1 - t) + inpaintedRGBA[rp + 2] * t + grain));
            known[row + kx] = 1;
          }
        }
      }

      const smoothed = new Uint8ClampedArray(inpaintedRGBA);
      for (let pass = 0; pass < 3; pass++) {
        for (let y = 1; y < procH - 1; y++) {
          const row = y * procW;
          for (let x = 1; x < procW - 1; x++) {
            const idx = row + x;
            if (removeMask[idx] === 0 || bgConfidence[idx] >= 0.55) continue;
            const p = idx * 4;
            const pu = (idx - procW) * 4;
            const pd = (idx + procW) * 4;
            const pl = (idx - 1) * 4;
            const pr = (idx + 1) * 4;
            smoothed[p] = (inpaintedRGBA[p] * 2 + inpaintedRGBA[pu] + inpaintedRGBA[pd] + inpaintedRGBA[pl] + inpaintedRGBA[pr]) / 6;
            smoothed[p + 1] = (inpaintedRGBA[p + 1] * 2 + inpaintedRGBA[pu + 1] + inpaintedRGBA[pd + 1] + inpaintedRGBA[pl + 1] + inpaintedRGBA[pr + 1]) / 6;
            smoothed[p + 2] = (inpaintedRGBA[p + 2] * 2 + inpaintedRGBA[pu + 2] + inpaintedRGBA[pd + 2] + inpaintedRGBA[pl + 2] + inpaintedRGBA[pr + 2]) / 6;
          }
        }
        inpaintedRGBA.set(smoothed);
      }

      const d = this.bgImageData.data;
      d.set(inpaintedRGBA);
      this.bgCtx.putImageData(this.bgImageData, 0, 0);
      this.hasInpaint = true;
    }

    drawEmptyRoom(targetCtx, width, height) {
      targetCtx.save();
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = 'high';
      targetCtx.drawImage(this.bgCanvas, 0, 0, width, height);
      targetCtx.restore();
    }
  }

  NS.BackgroundModel = BackgroundModel;
})();
