(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  /**
   * WebGL2 Instanced Thanos Dust Particle Engine (8,000+ GPU particles)
   * with organic noise-perturbed disintegration wipe and Canvas2D fallback.
   */
  class DustEffect {
    constructor() {
      this.particles = [];
      this.particleCount = 0;

      this.frozenCanvas = document.createElement('canvas');
      this.frozenCtx = this.frozenCanvas.getContext('2d');
      this.maskCanvas = document.createElement('canvas');
      this.maskCtx = this.maskCanvas.getContext('2d');
      this.compCanvas = document.createElement('canvas');
      this.compCtx = this.compCanvas.getContext('2d');

      // Offscreen WebGL2 particle canvas
      this.glCanvas = document.createElement('canvas');
      this.gl = this.glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
      this.glReady = false;
      if (this.gl) {
        this._initWebGL2();
      }
    }

    _initWebGL2() {
      const gl = this.gl;
      const vsSource = `#version 300 es
        in vec2 aQuad;
        in vec2 aOrigin;
        in vec2 aVel;
        in vec4 aColor;
        in float aMeta; // packed: t0 in [0..0.55] + seed*0.001, or separate attrs
        in float aSeed;
        in float aSize;

        uniform vec2 uRes;
        uniform float uProgress;

        out vec4 vColor;
        out float vAlpha;

        void main() {
          float t0 = aMeta;
          if (uProgress <= t0) {
            gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
            vAlpha = 0.0;
            return;
          }
          float localT = clamp((uProgress - t0) / max(0.001, 1.0 - t0), 0.0, 1.0);
          float ease = 1.0 - pow(1.0 - localT, 2.0);

          // Curl-like turbulence + acceleration
          float phase = aSeed * 6.28318;
          float amp = 14.0 + fract(aSeed * 17.3) * 26.0;
          vec2 turb = vec2(
            sin(localT * 6.0 + phase) * amp * localT,
            cos(localT * 5.0 + phase) * amp * 0.55 * localT - 18.0 * localT * localT
          );

          vec2 pos = aOrigin + aVel * ease + turb;
          float sz = aSize * (1.0 - localT * 0.45);
          vec2 corner = pos + aQuad * sz;

          vec2 ndc = (corner / uRes) * 2.0 - 1.0;
          ndc.y = -ndc.y;
          gl_Position = vec4(ndc, 0.0, 1.0);

          float a = localT < 0.14 ? (localT / 0.14) : max(0.0, 1.0 - (localT - 0.14) / 0.86);
          // Subtle warm ember shimmer on leading disintegration edge
          float ember = exp(-localT * 7.0) * 0.32;
          vec3 emberCol = mix(aColor.rgb, vec3(0.98, 0.72, 0.35), ember);
          vColor = vec4(emberCol, aColor.a);
          vAlpha = a;
        }
      `;

      const fsSource = `#version 300 es
        precision mediump float;
        in vec4 vColor;
        in float vAlpha;
        out vec4 outColor;
        void main() {
          if (vAlpha <= 0.01) discard;
          outColor = vec4(vColor.rgb * vAlpha, vAlpha);
        }
      `;

      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
        return sh;
      };

      const vs = compile(gl.VERTEX_SHADER, vsSource);
      const fs = compile(gl.FRAGMENT_SHADER, fsSource);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

      this.prog = prog;
      this.uRes = gl.getUniformLocation(prog, 'uRes');
      this.uProgress = gl.getUniformLocation(prog, 'uProgress');

      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      // Unit quad (-0.5..0.5)
      const quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]),
        gl.STATIC_DRAW
      );
      const locQuad = gl.getAttribLocation(prog, 'aQuad');
      gl.enableVertexAttribArray(locQuad);
      gl.vertexAttribPointer(locQuad, 2, gl.FLOAT, false, 0, 0);

      // Interleaved instance buffer: origin(2), vel(2), color(4), t0(1), seed(1), size(1) = 11 floats
      this.instBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      const stride = 11 * 4;
      const bindAttr = (name, size, offsetFloats) => {
        const loc = gl.getAttribLocation(prog, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offsetFloats * 4);
        gl.vertexAttribDivisor(loc, 1);
      };
      bindAttr('aOrigin', 2, 0);
      bindAttr('aVel', 2, 2);
      bindAttr('aColor', 4, 4);
      bindAttr('aMeta', 1, 8);
      bindAttr('aSeed', 1, 9);
      bindAttr('aSize', 1, 10);

      gl.bindVertexArray(null);
      this.glReady = true;
    }

    /**
     * Sample up to 8,000 particles from the person silhouette.
     */
    prepare(videoEl, width, height, procData, softAlpha, procW, procH, direction = 'right') {
      this.frozenCanvas.width = width;
      this.frozenCanvas.height = height;
      this.frozenCtx.drawImage(videoEl, 0, 0, width, height);

      this.compCanvas.width = width;
      this.compCanvas.height = height;
      this.maskCanvas.width = procW;
      this.maskCanvas.height = procH;
      this.glCanvas.width = width;
      this.glCanvas.height = height;

      let fgCount = 0;
      for (let i = 0; i < softAlpha.length; i++) {
        if (softAlpha[i] > 0.3) fgCount++;
      }
      const useFallbackPortrait = fgCount < procW * procH * 0.04;

      const maskImg = this.maskCtx.createImageData(procW, procH);
      const md = maskImg.data;
      const fgIndices = [];

      for (let y = 0; y < procH; y++) {
        for (let x = 0; x < procW; x++) {
          const i = y * procW + x;
          let a = softAlpha[i];
          if (useFallbackPortrait) {
            const nx = (x / procW - 0.5) / 0.32;
            const ny = (y / procH - 0.62) / 0.52;
            const d = nx * nx + ny * ny;
            a = Math.max(a, d < 1 ? Math.max(0, 1 - d * d) : 0);
          }
          const p = i * 4;
          md[p] = 255;
          md[p + 1] = 255;
          md[p + 2] = 255;
          md[p + 3] = Math.round(a * 255);
          if (a > 0.25) fgIndices.push(i);
        }
      }
      this.maskCtx.putImageData(maskImg, 0, 0);

      // Sample up to 8,000 GPU particles (or 2,800 if CPU fallback)
      const maxParticles = this.glReady ? 8000 : 2800;
      const step = Math.max(1, Math.floor(fgIndices.length / maxParticles));
      this.particles = [];

      const scaleX = width / procW;
      const scaleY = height / procH;
      const instData = [];

      for (let k = 0; k < fgIndices.length; k += step) {
        const idx = fgIndices[k];
        const px = idx % procW;
        const py = (idx / procW) | 0;
        const p = idx * 4;

        const ox = (px + Math.random()) * scaleX;
        const oy = (py + Math.random()) * scaleY;
        const r = procData[p];
        const g = procData[p + 1];
        const b = procData[p + 2];

        const nx = px / procW;
        const ny = py / procH;
        let waveCoord = 1 - nx;
        let vx = 130 + Math.random() * 240;
        let vy = -45 + (Math.random() - 0.5) * 140;

        if (direction === 'left') {
          waveCoord = nx;
          vx = -(130 + Math.random() * 240);
        } else if (direction === 'up') {
          waveCoord = 1 - ny;
          vx = (Math.random() - 0.5) * 160;
          vy = -(160 + Math.random() * 250);
        } else if (direction === 'swirl') {
          const dx = nx - 0.5;
          const dy = ny - 0.5;
          waveCoord = Math.min(1, Math.hypot(dx, dy) * 1.4);
          const ang = Math.atan2(dy, dx) + 1.1;
          const spd = 140 + Math.random() * 230;
          vx = Math.cos(ang) * spd;
          vy = Math.sin(ang) * spd - 40;
        }

        const t0 = Math.max(0, Math.min(0.55, waveCoord * 0.46 + (Math.random() - 0.5) * 0.16));
        const seed = Math.random();
        const size = 2.2 + Math.random() * 3.4;

        instData.push(ox, oy, vx, vy, r / 255, g / 255, b / 255, 1.0, t0, seed, size);
        if (!this.glReady) {
          this.particles.push({ ox, oy, r, g, b, size, t0, vx, vy, swirlPhase: seed * Math.PI * 2, swirlAmp: 14 + seed * 26 });
        }
      }

      this.particleCount = instData.length / 11;
      if (this.glReady && this.particleCount > 0) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(instData), gl.DYNAMIC_DRAW);
      }
    }

    render(targetCtx, width, height, bgModel, rawProgress, direction = 'right') {
      const clamped = Math.max(0, Math.min(1, rawProgress));
      const progress = clamped * clamped * (3 - 2 * clamped); // smoothstep01
      // 1. Draw reconstructed empty room underneath
      bgModel.drawEmptyRoom(targetCtx, width, height);

      // 2. Dissolve remaining subject silhouette
      if (progress < 0.68) {
        const comp = this.compCtx;
        comp.clearRect(0, 0, width, height);
        comp.globalCompositeOperation = 'source-over';
        comp.drawImage(this.frozenCanvas, 0, 0, width, height);

        comp.globalCompositeOperation = 'destination-in';
        comp.drawImage(this.maskCanvas, 0, 0, width, height);

        comp.globalCompositeOperation = 'destination-out';
        const wipe = Math.min(1, progress / 0.62);
        let grad;
        if (direction === 'left') {
          const edge = width * wipe;
          grad = comp.createLinearGradient(edge + 80, 0, edge - 80, 0);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(0,0,0,1)');
        } else if (direction === 'up') {
          const edge = height * (1 - wipe);
          grad = comp.createLinearGradient(0, edge - 80, 0, edge + 80);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(0,0,0,1)');
        } else if (direction === 'swirl') {
          const maxR = Math.hypot(width, height) * 0.55;
          const rad = maxR * (1 - wipe);
          grad = comp.createRadialGradient(width / 2, height / 2, Math.max(0, rad - 80), width / 2, height / 2, rad + 40);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(0,0,0,1)');
        } else {
          const edge = width * (1 - wipe);
          grad = comp.createLinearGradient(edge - 80, 0, edge + 80, 0);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(0,0,0,1)');
        }
        comp.fillStyle = grad;
        comp.fillRect(0, 0, width, height);

        targetCtx.save();
        targetCtx.globalAlpha = Math.max(0, 1 - progress * 1.25);
        targetCtx.drawImage(this.compCanvas, 0, 0);
        targetCtx.restore();
      }

      // 3. Render GPU-instanced dust particles (or CPU fallback)
      if (this.glReady && this.particleCount > 0) {
        const gl = this.gl;
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        gl.useProgram(this.prog);
        gl.uniform2f(this.uRes, width, height);
        gl.uniform1f(this.uProgress, progress);
        gl.bindVertexArray(this.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleCount);
        gl.bindVertexArray(null);

        targetCtx.drawImage(this.glCanvas, 0, 0);
      } else {
        targetCtx.save();
        for (let i = 0; i < this.particles.length; i++) {
          const pt = this.particles[i];
          if (progress <= pt.t0) continue;
          const localT = Math.min(1, (progress - pt.t0) / (1 - pt.t0));
          const ease = 1 - Math.pow(1 - localT, 2);
          const x = pt.ox + pt.vx * ease + Math.sin(localT * 6 + pt.swirlPhase) * pt.swirlAmp * localT;
          const y = pt.oy + pt.vy * ease + Math.cos(localT * 5 + pt.swirlPhase) * pt.swirlAmp * 0.5 * localT;
          const alpha = localT < 0.14 ? localT / 0.14 : Math.max(0, 1 - (localT - 0.14) / 0.86);
          if (alpha <= 0.01) continue;
          const sz = pt.size * (1 - localT * 0.45);
          targetCtx.fillStyle = `rgba(${pt.r},${pt.g},${pt.b},${alpha.toFixed(3)})`;
          targetCtx.fillRect(x, y, sz, sz);
        }
        targetCtx.restore();
      }
    }
  }

  NS.DustEffect = DustEffect;
})();
