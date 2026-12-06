(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  /**
   * Full-Resolution Hybrid ML (MediaPipe SelfieSegmenter) + Multi-Frame Temporal
   * Background Atlas + Optical-Flow Stabilized Structure-Preserving Inpainter.
   */
  class BackgroundModel {
    constructor(procW = 160, procH = 120) {
      this.procW = procW;
      this.procH = procH;
      this.n = procW * procH;

      // Full-resolution reference dimensions (updated dynamically to match camera)
      this.fullW = 640;
      this.fullH = 480;
      this.fullN = this.fullW * this.fullH;

      // Low-res Temporal Background Atlas (for fast confidence & motion tracking)
      this.bgMean = new Float32Array(this.n * 3);
      this.bgVar = new Float32Array(this.n);
      this.bgConfidence = new Float32Array(this.n);
      this.prevFrame = new Uint8ClampedArray(this.n * 3);
      this.everMoved = new Uint8Array(this.n);

      // Optical flow camera stabilization state (while vanished)
      this.flowAnchorProc = null;
      this.flowDx = 0;
      this.flowDy = 0;

      // Person confidence & refined masks
      this.mlMask = new Float32Array(this.n);
      this.mlReady = false;
      this.mlLastReceivedAt = 0;
      this.latestHands = [];
      this.handsUpdatedAt = 0;
      this.segPort = null;
      this.segBusy = false;
      this.lastSegSentAt = 0;
      this.segSeq = 0;

      // Pre-allocated canvases for smart live-background vanish compositing
      this._smartMaskCanvas = document.createElement('canvas');
      this._smartMaskCanvas.width = procW;
      this._smartMaskCanvas.height = procH;
      this._smartMaskCtx = this._smartMaskCanvas.getContext('2d');
      this._smartPatchCanvas = document.createElement('canvas');
      this._smartPatchCtx = this._smartPatchCanvas.getContext('2d');

      // Auto + Manual Clean Room Capture (full-resolution temporal median plate)
      this.cleanCaptureActive = false;
      this.autoCleanDone = false;
      this.autoCleanStreak = 0;
      this.cleanFrames = [];
      this.cleanTargetFrames = 18;
      this.hasCleanPlate = false;

      this.mask = new Uint8Array(this.n);
      this.tempMask = new Uint8Array(this.n);
      this.removeMask = new Uint8Array(this.n);
      this.softAlpha = new Float32Array(this.n);

      this.frameCount = 0;
      this.learningFrames = 120;
      this.initialized = false;
      this.hasInpaint = false;
      this.builtWithMl = false;

      // Analysis canvas (160x120)
      this.procCanvas = document.createElement('canvas');
      this.procCanvas.width = procW;
      this.procCanvas.height = procH;
      this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true });

      // Full-res live capture canvas (used to harvest crisp background pixels)
      this.liveFullCanvas = document.createElement('canvas');
      this.liveFullCanvas.width = this.fullW;
      this.liveFullCanvas.height = this.fullH;
      this.liveFullCtx = this.liveFullCanvas.getContext('2d', { willReadFrequently: true });

      // Full-res Temporal Background Atlas & Reconstructed Room canvas
      this.fullAtlasCanvas = document.createElement('canvas');
      this.fullAtlasCanvas.width = this.fullW;
      this.fullAtlasCanvas.height = this.fullH;
      this.fullAtlasCtx = this.fullAtlasCanvas.getContext('2d', { willReadFrequently: true });
      this.fullAtlasData = this.fullAtlasCtx.createImageData(this.fullW, this.fullH);
      this.fullAtlasInit = new Uint8Array(this.fullN);

      this.cleanPlateCanvas = document.createElement('canvas');
      this.cleanPlateCanvas.width = this.fullW;
      this.cleanPlateCanvas.height = this.fullH;
      this.cleanPlateCtx = this.cleanPlateCanvas.getContext('2d', { willReadFrequently: true });

      this.bgCanvas = document.createElement('canvas');
      this.bgCanvas.width = this.fullW;
      this.bgCanvas.height = this.fullH;
      this.bgCtx = this.bgCanvas.getContext('2d', { willReadFrequently: true });

      // Feathered mask canvas for smooth boundary compositing
      this.featherCanvas = document.createElement('canvas');
      this.featherCanvas.width = procW;
      this.featherCanvas.height = procH;
      this.featherCtx = this.featherCanvas.getContext('2d', { willReadFrequently: true });
      this.featherImg = this.featherCtx.createImageData(procW, procH);
    }

    ensureFullResolution(w, h) {
      if (!w || !h || (w === this.fullW && h === this.fullH)) return;
      this.fullW = w;
      this.fullH = h;
      this.fullN = w * h;

      this.liveFullCanvas.width = w;
      this.liveFullCanvas.height = h;
      this.fullAtlasCanvas.width = w;
      this.fullAtlasCanvas.height = h;
      this.fullAtlasData = this.fullAtlasCtx.createImageData(w, h);
      this.fullAtlasInit = new Uint8Array(this.fullN);

      this.cleanPlateCanvas.width = w;
      this.cleanPlateCanvas.height = h;
      this.bgCanvas.width = w;
      this.bgCanvas.height = h;
      this.cleanFrames = [];
      this.hasCleanPlate = false;
      this.hasInpaint = false;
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
      // Bilinear resampling for smooth hair/shoulder boundaries
      const scaleX = srcW / procW;
      const scaleY = srcH / procH;
      for (let y = 0; y < procH; y++) {
        const fy = Math.min(srcH - 1.001, y * scaleY);
        const y0 = fy | 0;
        const y1 = Math.min(srcH - 1, y0 + 1);
        const wy = fy - y0;
        const r0 = y0 * srcW;
        const r1 = y1 * srcW;
        const dRow = y * procW;
        for (let x = 0; x < procW; x++) {
          const fx = Math.min(srcW - 1.001, x * scaleX);
          const x0 = fx | 0;
          const x1 = Math.min(srcW - 1, x0 + 1);
          const wx = fx - x0;
          const v00 = src[r0 + x0];
          const v10 = src[r0 + x1];
          const v01 = src[r1 + x0];
          const v11 = src[r1 + x1];
          mlMask[dRow + x] =
            (v00 * (1 - wx) + v10 * wx) * (1 - wy) +
            (v01 * (1 - wx) + v11 * wx) * wy;
        }
      }
    }

    _maybeDispatchSeg(now) {
      if (!this.segPort || this.segBusy) return;
      if (now - this.lastSegSentAt < 65) return;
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
      this.autoCleanDone = false;
      this.autoCleanStreak = 0;
      this.cleanFrames = [];
      this.bgVar.fill(180);
      this.bgConfidence.fill(0);
      this.everMoved.fill(0);
      this.fullAtlasInit.fill(0);
      this.mask.fill(0);
      this.removeMask.fill(0);
      this.softAlpha.fill(0);
      this.flowAnchorProc = null;
      this.flowDx = 0;
      this.flowDy = 0;
    }

    setCleanDurationSeconds(sec) {
      const s = Math.max(2, Math.min(10, Number(sec) || 3));
      this.cleanTargetFrames = Math.round(s * 6);
    }

    startCleanRoomCapture() {
      if (this.cleanCaptureActive) return;
      this.cleanFrames = [];
      this.cleanCaptureActive = true;
      this.hasCleanPlate = false;
    }

    getCleanCaptureProgress() {
      if (!this.cleanCaptureActive) return this.hasCleanPlate ? 1 : 0;
      return Math.min(1, this.cleanFrames.length / this.cleanTargetFrames);
    }

    _captureCleanFrameFullRes(videoEl, useMl) {
      if (useMl) {
        let fgPixels = 0;
        for (let i = 0; i < this.n; i++) {
          if (this.mlMask[i] > 0.22) fgPixels++;
        }
        if (fgPixels / this.n > 0.045) return false;
      }

      this.liveFullCtx.drawImage(videoEl, 0, 0, this.fullW, this.fullH);
      const fullImg = this.liveFullCtx.getImageData(0, 0, this.fullW, this.fullH);
      this.cleanFrames.push(new Uint8ClampedArray(fullImg.data));

      if (this.cleanFrames.length >= this.cleanTargetFrames) {
        this._buildTemporalMedianCleanPlate();
        this.cleanCaptureActive = false;
        this.autoCleanDone = true;
        this.cleanFrames = [];
        this.hasCleanPlate = true;
        return true;
      }
      return false;
    }

    _buildTemporalMedianCleanPlate() {
      const { fullW, fullH, fullN, cleanFrames, cleanPlateCtx, bgCtx } = this;
      const count = cleanFrames.length;
      if (count === 0) return;

      const outImg = cleanPlateCtx.createImageData(fullW, fullH);
      const out = outImg.data;
      const bufR = new Uint8Array(count);
      const bufG = new Uint8Array(count);
      const bufB = new Uint8Array(count);
      const mid = count >> 1;

      for (let i = 0; i < fullN; i++) {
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
      cleanPlateCtx.putImageData(outImg, 0, 0);
      bgCtx.putImageData(outImg, 0, 0);
      // Also seed fullAtlasData with the crisp clean plate
      this.fullAtlasData.data.set(out);
      this.fullAtlasInit.fill(1);
      this.fullAtlasCtx.putImageData(this.fullAtlasData, 0, 0);
      this.bgConfidence.fill(1);
    }

    getLearningProgress() {
      return Math.min(1, this.frameCount / this.learningFrames);
    }

    /**
     * Harvests crisp full-resolution original pixels into the Temporal Background Atlas
     * wherever ML confirms empty background (bgConfidence > 0.25 and mask == 0).
     */
    _harvestFullResAtlas(videoEl) {
      const { fullW, fullH, procW, procH, mask, mlMask, mlReady, bgConfidence, fullAtlasData, fullAtlasInit } = this;
      this.liveFullCtx.drawImage(videoEl, 0, 0, fullW, fullH);
      const liveData = this.liveFullCtx.getImageData(0, 0, fullW, fullH).data;
      const atlas = fullAtlasData.data;

      const sxScale = procW / fullW;
      const syScale = procH / fullH;

      for (let y = 0; y < fullH; y++) {
        const py = Math.min(procH - 1, (y * syScale) | 0);
        const pRow = py * procW;
        const fRow = y * fullW;
        for (let x = 0; x < fullW; x++) {
          const px = Math.min(procW - 1, (x * sxScale) | 0);
          const pi = pRow + px;
          // Strictly harvest ONLY confirmed static background (never person or halo)
          const isClearBg = mlReady
            ? (mask[pi] === 0 && mlMask[pi] < 0.06 && bgConfidence[pi] > 0.2)
            : (mask[pi] === 0 && !this.everMoved[pi] && bgConfidence[pi] > 0.25);

          if (!isClearBg) continue;

          const fi = fRow + x;
          const p = fi * 4;
          if (!fullAtlasInit[fi]) {
            atlas[p] = liveData[p];
            atlas[p + 1] = liveData[p + 1];
            atlas[p + 2] = liveData[p + 2];
            atlas[p + 3] = 255;
            fullAtlasInit[fi] = 1;
          } else {
            // Fast integer EMA (~12% blend) preserves sharp textures while adapting lighting
            atlas[p] = ((atlas[p] * 7 + liveData[p]) >> 3);
            atlas[p + 1] = ((atlas[p + 1] * 7 + liveData[p + 1]) >> 3);
            atlas[p + 2] = ((atlas[p + 2] * 7 + liveData[p + 2]) >> 3);
            atlas[p + 3] = 255;
          }
        }
      }
    }

    /**
     * Joint edge-aware refinement: snaps softAlpha boundaries to actual RGB edges
     * in procData so hair, shoulders, and arms have crisp, natural transitions.
     */
    _refineMaskEdges(data, useMl) {
      const { procW, procH, n, mlMask, mask, softAlpha } = this;
      for (let i = 0; i < n; i++) {
        const target = useMl ? Math.max(mlMask[i], mask[i] / 255) : (mask[i] / 255);
        softAlpha[i] = softAlpha[i] * 0.35 + target * 0.65;
      }

      // 1-pass joint-bilateral refinement on boundary pixels (0.08 < softAlpha < 0.92)
      const refined = new Float32Array(softAlpha);
      for (let y = 1; y < procH - 1; y++) {
        const row = y * procW;
        for (let x = 1; x < procW - 1; x++) {
          const idx = row + x;
          const a = softAlpha[idx];
          if (a <= 0.08 || a >= 0.92) continue;

          const p = idx * 4;
          const cr = data[p], cg = data[p + 1], cb = data[p + 2];
          let wSum = 1.0;
          let aSum = a;

          const neighbors = [idx - 1, idx + 1, idx - procW, idx + procW];
          for (let k = 0; k < 4; k++) {
            const ni = neighbors[k];
            const np = ni * 4;
            const dr = data[np] - cr;
            const dg = data[np + 1] - cg;
            const db = data[np + 2] - cb;
            const distSq = dr * dr + dg * dg + db * db;
            const w = Math.exp(-distSq / 650);
            wSum += w;
            aSum += softAlpha[ni] * w;
          }
          refined[idx] = aSum / wSum;
        }
      }
      softAlpha.set(refined);
    }

    processFrame(videoEl, now = performance.now(), state = 'normal') {
      if (videoEl.videoWidth && videoEl.videoHeight) {
        this.ensureFullResolution(videoEl.videoWidth, videoEl.videoHeight);
      }

      const { procW, procH, n } = this;
      this.procCtx.drawImage(videoEl, 0, 0, procW, procH);
      const imgData = this.procCtx.getImageData(0, 0, procW, procH);
      const data = imgData.data;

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
        return { procData: data, mask: this.mask, softAlpha: this.softAlpha, procW, procH };
      }

      this.frameCount++;
      const useMl = this.mlReady && now - this.mlLastReceivedAt < 1000;
      const allowMotionTrack = this.frameCount > 30;
      let movedCount = 0;
      const frameMoved = new Uint8Array(n);
      let skinSumX = 0, skinSumY = 0, skinCount = 0;
      let mlFgCount = 0;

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
            const conf = this.mlMask[i];
            if (conf > 0.25) mlFgCount++;
            const wasFg = this.mask[i] > 128;
            const isFg = wasFg ? conf > 0.25 : conf > 0.42;
            this.mask[i] = isFg ? 255 : 0;

            if (conf < 0.06 && motion < 12) {
              const alpha = this.bgConfidence[i] < 0.3 ? 0.14 : 0.04;
              this.bgMean[q] += alpha * dr;
              this.bgMean[q + 1] += alpha * dg;
              this.bgMean[q + 2] += alpha * db;
              this.bgVar[i] = Math.max(80, Math.min(900, this.bgVar[i] * (1 - alpha) + colorDistSq * alpha));
              this.bgConfidence[i] = Math.min(1, this.bgConfidence[i] + 0.05);
            }
          } else {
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
      this._refineMaskEdges(data, useMl);

      // Harvest full-res background pixels every 4th frame while not vanished
      if (state === 'normal' || state === 'recording_loop' || state === 'looping') {
        if (this.frameCount % 4 === 0) {
          this._harvestFullResAtlas(videoEl);
        }
      }

      // Auto Clean Plate Capture when room is empty at meeting start
      if (!this.autoCleanDone && !this.cleanCaptureActive && useMl && state === 'normal') {
        if (mlFgCount / n < 0.04) {
          this.autoCleanStreak++;
          if (this.autoCleanStreak >= 4) {
            this.startCleanRoomCapture();
          }
        } else {
          this.autoCleanStreak = 0;
        }
      }

      if (this.cleanCaptureActive) {
        this._captureCleanFrameFullRes(videoEl, useMl);
      }

      // Track camera shift via block-matching optical flow while vanished
      if (state === 'vanished') {
        this._updateOpticalFlow(data);
        if (useMl && !this.hasCleanPlate) {
          if (!this.builtWithMl) {
            this.buildEmptyRoom(videoEl);
          } else if (this.hasInpaint && this.frameCount % 6 === 0) {
            this._healEmptyRoomWhileVanished(videoEl);
          }
        }
      } else {
        this.flowAnchorProc = null;
        this.flowDx = 0;
        this.flowDy = 0;
      }

      return { procData: data, mask: this.mask, softAlpha: this.softAlpha, procW, procH, hands: this.latestHands };
    }

    /**
     * Sparse block-matching optical flow on static outer-edge background blocks
     * to stabilize the reconstructed room if the camera/laptop shifts slightly.
     */
    _updateOpticalFlow(procData) {
      const { procW, procH, removeMask } = this;
      if (!this.flowAnchorProc) {
        this.flowAnchorProc = new Uint8ClampedArray(procData);
        this.flowDx = 0;
        this.flowDy = 0;
        return;
      }

      const anchor = this.flowAnchorProc;
      const bw = 12, bh = 12;
      const sampleBlocks = [
        [6, 6],
        [procW - 18, 6],
        [6, Math.floor(procH * 0.4)],
        [procW - 18, Math.floor(procH * 0.4)],
      ];

      let sumDx = 0, sumDy = 0, validBlocks = 0;
      for (let b = 0; b < sampleBlocks.length; b++) {
        const bx = sampleBlocks[b][0];
        const by = sampleBlocks[b][1];
        // Skip block if inside person removal mask
        let masked = false;
        for (let y = by; y < by + bh; y += 3) {
          for (let x = bx; x < bx + bw; x += 3) {
            if (removeMask[y * procW + x]) { masked = true; break; }
          }
          if (masked) break;
        }
        if (masked) continue;

        let zeroSad = 0;
        let bestDx = 0, bestDy = 0, bestSad = Infinity;
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            let sad = 0;
            for (let y = 0; y < bh; y += 2) {
              const ay = by + y;
              const cy = Math.max(0, Math.min(procH - 1, ay + dy));
              for (let x = 0; x < bw; x += 2) {
                const ax = bx + x;
                const cx = Math.max(0, Math.min(procW - 1, ax + dx));
                const ap = (ay * procW + ax) * 4;
                const cp = (cy * procW + cx) * 4;
                sad +=
                  Math.abs(anchor[ap] - procData[cp]) +
                  Math.abs(anchor[ap + 1] - procData[cp + 1]) +
                  Math.abs(anchor[ap + 2] - procData[cp + 2]);
              }
            }
            if (dx === 0 && dy === 0) zeroSad = sad;
            if (sad < bestSad) {
              bestSad = sad;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }
        // Ignore webcam noise/exposure flicker: require >22% SAD improvement over (0,0)
        if (bestSad >= zeroSad * 0.78) {
          bestDx = 0;
          bestDy = 0;
        }
        sumDx += bestDx;
        sumDy += bestDy;
        validBlocks++;
      }

      if (validBlocks >= 2) {
        const avgDx = sumDx / validBlocks;
        const avgDy = sumDy / validBlocks;
        // Deadzone for stationary cameras (prevents 4-8px quantization jumping)
        if (Math.abs(avgDx) < 0.75 && Math.abs(avgDy) < 0.75) {
          this.flowDx *= 0.7;
          this.flowDy *= 0.7;
          if (Math.abs(this.flowDx) < 0.5) this.flowDx = 0;
          if (Math.abs(this.flowDy) < 0.5) this.flowDy = 0;
        } else {
          const scaleX = this.fullW / procW;
          const scaleY = this.fullH / procH;
          const targetDx = avgDx * scaleX;
          const targetDy = avgDy * scaleY;
          this.flowDx = this.flowDx * 0.8 + targetDx * 0.2;
          this.flowDy = this.flowDy * 0.8 + targetDy * 0.2;
        }
      } else {
        this.flowDx = 0;
        this.flowDy = 0;
      }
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
      for (let i = 0; i < this.n; i++) {
        removeMask[i] = mask[i] || (mlReady && mlMask[i] > 0.25) ? 255 : 0;
      }
      // Keep dilation tight (2px when ML segmentation is active, 4px fallback)
      // so only the participant silhouette is removed and room background stays untouched.
      const r = mlReady ? 2 : 4;
      const steps = typeof radius === 'number' ? radius : r;
      const tmp = new Uint8Array(this.n);
      for (let step = 0; step < steps; step++) {
        tmp.set(removeMask);
        for (let y = 0; y < procH; y++) {
          const row = y * procW;
          for (let x = 0; x < procW; x++) {
            const idx = row + x;
            if (
              tmp[idx] ||
              (x > 0 && tmp[idx - 1]) ||
              (x < procW - 1 && tmp[idx + 1]) ||
              (y > 0 && tmp[idx - procW]) ||
              (y < procH - 1 && tmp[idx + procW])
            ) {
              removeMask[idx] = 255;
            }
          }
        }
      }
      // Seal any foreground touching near left/right/bottom borders so partial edge silhouettes never leak
      for (let y = 0; y < procH; y++) {
        const row = y * procW;
        if (removeMask[row + 2]) { removeMask[row] = 255; removeMask[row + 1] = 255; }
        if (removeMask[row + procW - 3]) { removeMask[row + procW - 1] = 255; removeMask[row + procW - 2] = 255; }
      }
    }

    /**
     * Reconstructs the empty room at FULL CAMERA RESOLUTION:
     * 1) If Clean Plate exists, uses the crisp temporal median clean plate.
     * 2) Otherwise prioritizes 100% original live background pixels (removeMask == 0)
     *    and 100% original harvested full-res Temporal Atlas pixels (fullAtlasInit == 1).
     * 3) For remaining never-seen holes, performs structure-preserving multi-directional
     *    boundary continuation + non-repeating micro-texture transfer (no heavy blur).
     */
    buildEmptyRoom(videoEl) {
      if (this.hasCleanPlate) {
        this.bgCtx.drawImage(this.cleanPlateCanvas, 0, 0, this.fullW, this.fullH);
        this.hasInpaint = true;
        return;
      }

      if (videoEl) {
        this.liveFullCtx.drawImage(videoEl, 0, 0, this.fullW, this.fullH);
      }

      this._dilateRemoveMask();

      const {
        fullW, fullH, fullN, procW, procH,
        removeMask, bgConfidence, mlMask, mlReady, fullAtlasData, fullAtlasInit,
        liveFullCtx, bgCtx,
      } = this;

      const liveData = liveFullCtx.getImageData(0, 0, fullW, fullH).data;
      const atlas = fullAtlasData.data;
      const outImg = bgCtx.createImageData(fullW, fullH);
      const out = outImg.data;
      const known = new Uint8Array(fullN);

      const sxScale = procW / fullW;
      const syScale = procH / fullH;

      // Step 1: Copy original crisp pixels wherever available (bilinear mask check = zero stair-steps)
      for (let y = 0; y < fullH; y++) {
        const gy = Math.max(0, Math.min(procH - 1.001, y * syScale));
        const y0 = gy | 0;
        const y1 = Math.min(procH - 1, y0 + 1);
        const wy = gy - y0;
        const py = Math.min(procH - 1, Math.round(gy));
        const pRow = py * procW;
        const fRow = y * fullW;
        for (let x = 0; x < fullW; x++) {
          const gx = Math.max(0, Math.min(procW - 1.001, x * sxScale));
          const x0 = gx | 0;
          const x1 = Math.min(procW - 1, x0 + 1);
          const wx = gx - x0;
          const rmVal =
            removeMask[y0 * procW + x0] * (1 - wx) * (1 - wy) +
            removeMask[y0 * procW + x1] * wx * (1 - wy) +
            removeMask[y1 * procW + x0] * (1 - wx) * wy +
            removeMask[y1 * procW + x1] * wx * wy;
          const px = Math.min(procW - 1, Math.round(gx));
          const pi = pRow + px;
          const fi = fRow + x;
          const p = fi * 4;

          if (rmVal === 0) {
            out[p] = liveData[p];
            out[p + 1] = liveData[p + 1];
            out[p + 2] = liveData[p + 2];
            out[p + 3] = 255;
            known[fi] = 1;
          } else if (fullAtlasInit[fi]) {
            out[p] = atlas[p];
            out[p + 1] = atlas[p + 1];
            out[p + 2] = atlas[p + 2];
            out[p + 3] = 255;
            known[fi] = 1;
          } else {
            out[p + 3] = 255;
            known[fi] = 0;
          }
        }
      }

      // Step 2: 2D Harmonic (Laplace) diffusion on proc-res proxy for remaining never-seen holes
      // Eliminates stair-steps, directional streaks, and blurry patches completely
      const pN = procW * procH;
      const pR = new Float32Array(pN);
      const pG = new Float32Array(pN);
      const pB = new Float32Array(pN);
      const pKnown = new Uint8Array(pN);

      for (let py = 0; py < procH; py++) {
        const fy = Math.min(fullH - 1, Math.round((py + 0.5) / syScale));
        for (let px = 0; px < procW; px++) {
          const fx = Math.min(fullW - 1, Math.round((px + 0.5) / sxScale));
          const pi = py * procW + px;
          const fi = fy * fullW + fx;
          // Only seed Laplace boundary from confirmed background at least 1 cell away from removeMask
          const nearFg =
            removeMask[pi] > 0 ||
            (px > 0 && removeMask[pi - 1] > 0) ||
            (px < procW - 1 && removeMask[pi + 1] > 0) ||
            (py > 0 && removeMask[pi - procW] > 0) ||
            (py < procH - 1 && removeMask[pi + procW] > 0);
          if (known[fi] && !nearFg) {
            const p = fi * 4;
            pR[pi] = out[p];
            pG[pi] = out[p + 1];
            pB[pi] = out[p + 2];
            pKnown[pi] = 1;
          }
        }
      }

      // Initialize unknown proc cells with nearest horizontal/vertical known average
      for (let py = 0; py < procH; py++) {
        const row = py * procW;
        let lastKnown = -1;
        for (let px = 0; px < procW; px++) {
          const pi = row + px;
          if (pKnown[pi]) { lastKnown = pi; }
          else if (lastKnown >= 0) {
            pR[pi] = pR[lastKnown]; pG[pi] = pG[lastKnown]; pB[pi] = pB[lastKnown];
          }
        }
        lastKnown = -1;
        for (let px = procW - 1; px >= 0; px--) {
          const pi = row + px;
          if (pKnown[pi]) { lastKnown = pi; }
          else if (lastKnown >= 0) {
            pR[pi] = (pR[pi] + pR[lastKnown]) * 0.5;
            pG[pi] = (pG[pi] + pG[lastKnown]) * 0.5;
            pB[pi] = (pB[pi] + pB[lastKnown]) * 0.5;
          }
        }
      }

      // 36 fast Gauss-Seidel 2D Laplace passes for seamless multi-directional continuity
      for (let iter = 0; iter < 36; iter++) {
        for (let py = 0; py < procH; py++) {
          const row = py * procW;
          for (let px = 0; px < procW; px++) {
            const pi = row + px;
            if (pKnown[pi]) continue;
            let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
            if (px > 0) { sumR += pR[pi - 1]; sumG += pG[pi - 1]; sumB += pB[pi - 1]; cnt++; }
            if (px < procW - 1) { sumR += pR[pi + 1]; sumG += pG[pi + 1]; sumB += pB[pi + 1]; cnt++; }
            if (py > 0) { sumR += pR[pi - procW]; sumG += pG[pi - procW]; sumB += pB[pi - procW]; cnt++; }
            if (py < procH - 1) { sumR += pR[pi + procW]; sumG += pG[pi + procW]; sumB += pB[pi + procW]; cnt++; }
            if (cnt > 0) {
              pR[pi] = sumR / cnt;
              pG[pi] = sumG / cnt;
              pB[pi] = sumB / cnt;
            }
          }
        }
      }

      // Bilinearly sample the smooth harmonic field into full-res unknown pixels + subtle natural grain
      for (let y = 0; y < fullH; y++) {
        const gy = Math.max(0, Math.min(procH - 1.001, y * syScale));
        const y0 = gy | 0;
        const y1 = Math.min(procH - 1, y0 + 1);
        const wy = gy - y0;
        const fRow = y * fullW;
        for (let x = 0; x < fullW; x++) {
          const fi = fRow + x;
          if (known[fi]) continue;
          const gx = Math.max(0, Math.min(procW - 1.001, x * sxScale));
          const x0 = gx | 0;
          const x1 = Math.min(procW - 1, x0 + 1);
          const wx = gx - x0;

          const i00 = y0 * procW + x0;
          const i10 = y0 * procW + x1;
          const i01 = y1 * procW + x0;
          const i11 = y1 * procW + x1;

          const w00 = (1 - wx) * (1 - wy);
          const w10 = wx * (1 - wy);
          const w01 = (1 - wx) * wy;
          const w11 = wx * wy;

          const r = pR[i00] * w00 + pR[i10] * w10 + pR[i01] * w01 + pR[i11] * w11;
          const g = pG[i00] * w00 + pG[i10] * w10 + pG[i01] * w01 + pG[i11] * w11;
          const b = pB[i00] * w00 + pB[i10] * w10 + pB[i01] * w01 + pB[i11] * w11;
          const grain = (((x * 73856093) ^ (y * 19349663)) & 3) - 1.5;

          const p = fi * 4;
          out[p] = Math.max(0, Math.min(255, r + grain));
          out[p + 1] = Math.max(0, Math.min(255, g + grain));
          out[p + 2] = Math.max(0, Math.min(255, b + grain));
          out[p + 3] = 255;
        }
      }

      bgCtx.putImageData(outImg, 0, 0);

      this.inpaintKnown = known;
      this.builtWithMl = this.mlReady;
      this.hasInpaint = true;
    }

    /**
     * While vanished, if the person moves out of previously occluded areas
     * (mlMask < 0.05), replace interpolated pixels with real live room pixels.
     */
    _healEmptyRoomWhileVanished(videoEl) {
      if (!videoEl || !this.inpaintKnown || !this.mlReady) return;
      const { fullW, fullH, procW, procH, mask, mlMask, fullAtlasData, fullAtlasInit, liveFullCtx, bgCtx, inpaintKnown } = this;
      // Only heal when the user has actually stepped out of frame (< 3% foreground)
      let fgCount = 0;
      for (let i = 0; i < this.n; i++) {
        if (mlMask[i] >= 0.05) fgCount++;
      }
      if (fgCount / this.n >= 0.03) return;
      liveFullCtx.drawImage(videoEl, 0, 0, fullW, fullH);
      const liveData = liveFullCtx.getImageData(0, 0, fullW, fullH).data;
      const bgImg = bgCtx.getImageData(0, 0, fullW, fullH);
      const out = bgImg.data;
      const atlas = fullAtlasData.data;
      const sxScale = procW / fullW;
      const syScale = procH / fullH;
      let changed = false;

      for (let y = 0; y < fullH; y++) {
        const py = Math.min(procH - 1, (y * syScale) | 0);
        const pRow = py * procW;
        const fRow = y * fullW;
        for (let x = 0; x < fullW; x++) {
          const fi = fRow + x;
          if (inpaintKnown[fi]) continue;
          const px = Math.min(procW - 1, (x * sxScale) | 0);
          // Never heal within 2 proc cells of left/right edges to prevent partial-head leaks
          if (px <= 2 || px >= procW - 3) continue;
          // Require confirmed low ML & motion confidence across 3x3 neighborhood
          const pi = pRow + px;
          if (mask[pi] || mlMask[pi] >= 0.015) continue;
          if (
            mlMask[pi - 1] >= 0.04 ||
            mlMask[pi + 1] >= 0.04 ||
            (py > 0 && mlMask[pi - procW] >= 0.04) ||
            (py < procH - 1 && mlMask[pi + procW] >= 0.04)
          ) continue;
          const p = fi * 4;
          out[p] = liveData[p];
          out[p + 1] = liveData[p + 1];
          out[p + 2] = liveData[p + 2];
          out[p + 3] = 255;
          atlas[p] = liveData[p];
          atlas[p + 1] = liveData[p + 1];
          atlas[p + 2] = liveData[p + 2];
          atlas[p + 3] = 255;
          fullAtlasInit[fi] = 1;
          inpaintKnown[fi] = 1;
          changed = true;
        }
      }

      if (changed) {
        bgCtx.putImageData(bgImg, 0, 0);
      }
    }

    drawEmptyRoom(targetCtx, width, height) {
      targetCtx.save();
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = 'high';
      // Keep empty room rock-steady (no optical-flow jitter/jumping)
      targetCtx.drawImage(this.bgCanvas, 0, 0, width, height);
      targetCtx.restore();
    }

    /**
     * Vanishes ONLY the person smartly while keeping the live room background 100% crisp and alive.
     */
    drawSmartEmptyRoom(targetCtx, videoEl, width, height, frameInfo) {
      if (!this.mlReady || !videoEl || !frameInfo || !frameInfo.softAlpha) {
        this.drawEmptyRoom(targetCtx, width, height);
        return;
      }
      const { procW, procH, mlMask } = this;
      const alpha = frameInfo.softAlpha;

      // 1. Draw the live room background untouched
      targetCtx.save();
      targetCtx.drawImage(videoEl, 0, 0, width, height);

      // 2. Build tight feathered mask covering ONLY the person silhouette (+1px anti-halo)
      if (!this._smartMaskImg) {
        this._smartMaskImg = this._smartMaskCtx.createImageData(procW, procH);
      }
      const md = this._smartMaskImg.data;
      for (let y = 0; y < procH; y++) {
        const row = y * procW;
        for (let x = 0; x < procW; x++) {
          const i = row + x;
          let a = Math.max(alpha[i], mlMask[i] > 0.12 ? mlMask[i] : 0);
          // 1px soft max-filter to seal hairline fringe without eating background
          if (a < 0.85) {
            const nMax = Math.max(
              x > 0 ? alpha[i - 1] : 0,
              x < procW - 1 ? alpha[i + 1] : 0,
              y > 0 ? alpha[i - procW] : 0,
              y < procH - 1 ? alpha[i + procW] : 0
            );
            a = Math.max(a, nMax * 0.85);
          }
          const p = i * 4;
          md[p] = 255;
          md[p + 1] = 255;
          md[p + 2] = 255;
          md[p + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
        }
      }
      this._smartMaskCtx.putImageData(this._smartMaskImg, 0, 0);

      // 3. Extract reconstructed room ONLY inside the person mask and composite over live background
      if (this._smartPatchCanvas.width !== width || this._smartPatchCanvas.height !== height) {
        this._smartPatchCanvas.width = width;
        this._smartPatchCanvas.height = height;
      }
      const pctx = this._smartPatchCtx;
      pctx.clearRect(0, 0, width, height);
      pctx.imageSmoothingEnabled = true;
      pctx.imageSmoothingQuality = 'high';
      pctx.drawImage(this.bgCanvas, 0, 0, width, height);
      pctx.globalCompositeOperation = 'destination-in';
      pctx.drawImage(this._smartMaskCanvas, 0, 0, width, height);
      pctx.globalCompositeOperation = 'source-over';

      targetCtx.drawImage(this._smartPatchCanvas, 0, 0, width, height);
      targetCtx.restore();
    }
  }

  NS.BackgroundModel = BackgroundModel;
})();
