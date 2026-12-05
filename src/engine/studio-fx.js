(() => {
  const NS = (window.__SNAP_VANISH__ = window.__SNAP_VANISH__ || {});

  /**
   * Futuristic On-Device AI Camera Studio FX (WebGL2 + Canvas2D):
   * - 'hologram': Glowing cyan/blue holographic projection, scanlines & neon rim
   * - 'cinema': Studio key light on person + subtle cool rim + depth-toned background
   * - 'cyberpunk': Neon magenta/cyan contour edge glow + digital contrast
   * - 'echo': Temporal motion echo & afterimage trails from segmented silhouette history
   * Plus toggleable overlays:
   * - arOrb: MediaPipe HandLandmarker-tracked arcane energy orb & pinch burst
   * - voiceAura: WebAudio-reactive holographic silhouette pulse
   */
  class StudioFX {
    constructor() {
      this.glCanvas = document.createElement('canvas');
      this.gl = this.glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false });
      this.glReady = false;

      this.maskCanvas = document.createElement('canvas');
      this.maskCtx = this.maskCanvas.getContext('2d');
      this.maskImgData = null;

      this.echoCanvas = document.createElement('canvas');
      this.echoCtx = this.echoCanvas.getContext('2d');
      this.echoHistory = [];
      this.lastEchoAt = 0;

      this.orbSparks = [];
      this.prevPinchByHand = [];
      this.smoothAlpha = null;
      this.activeMode = 'none';
      this.transitionBlend = 1;
      this.transitionStart = 0;
      this.transitionDuration = 350;
      this.smoothHands = [];
      this.lastHandSeenAt = 0;
      this.lastFrameAt = 0;
      this.avgFrameMs = 16;
      this.maxEchoFrames = 6;

      if (this.gl) {
        this._initWebGL2();
      }
    }

    _initWebGL2() {
      const gl = this.gl;
      const vsSource = `#version 300 es
        in vec2 aPos;
        out vec2 vUv;
        void main() {
          vUv = aPos * 0.5 + 0.5;
          gl_Position = vec4(aPos, 0.0, 1.0);
        }
      `;

      const fsSource = `#version 300 es
        precision highp float;
        in vec2 vUv;

        uniform sampler2D uVideo;
        uniform sampler2D uMask;
        uniform vec2 uTexel;
        uniform float uTime;
        uniform int uMode; // 1=hologram, 2=cinema, 3=cyberpunk
        uniform float uAudio;

        out vec4 fragColor;

        float sampleMask(vec2 uv) {
          return texture(uMask, clamp(uv, 0.0, 1.0)).r;
        }

        void main() {
          // Flip Y for canvas/video texture upload
          vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
          vec4 base = texture(uVideo, uv);
          float m = sampleMask(uv);

          // Edge detection on segmentation mask
          float dx = sampleMask(uv + vec2(uTexel.x * 2.0, 0.0)) - sampleMask(uv - vec2(uTexel.x * 2.0, 0.0));
          float dy = sampleMask(uv + vec2(0.0, uTexel.y * 2.0)) - sampleMask(uv - vec2(0.0, uTexel.y * 2.0));
          float edge = clamp(length(vec2(dx, dy)) * 2.4, 0.0, 1.0);

          // Soft halo for voice aura
          float blurM = (
            sampleMask(uv + vec2(uTexel.x * 5.0, 0.0)) +
            sampleMask(uv - vec2(uTexel.x * 5.0, 0.0)) +
            sampleMask(uv + vec2(0.0, uTexel.y * 5.0)) +
            sampleMask(uv - vec2(0.0, uTexel.y * 5.0))
          ) * 0.25;
          float outerRim = clamp((blurM - m) * 2.8, 0.0, 1.0);

          vec3 col = base.rgb;

          if (uMode == 1) {
            // Holographic Human Mode
            float scan = 0.80 + 0.20 * sin(uv.y * 420.0 + uTime * 9.0);
            float flicker = 0.93 + 0.07 * sin(uTime * 27.0) * sin(uTime * 11.0);
            float shift = 0.0045 * (0.5 + 0.5 * sin(uTime * 5.0 + uv.y * 18.0));
            float rCh = texture(uVideo, vec2(uv.x + shift, uv.y)).r;
            float bCh = texture(uVideo, vec2(uv.x - shift, uv.y)).b;
            float lum = dot(vec3(rCh, base.g, bCh), vec3(0.299, 0.587, 0.114));

            vec3 holoBody = mix(vec3(0.02, 0.42, 0.72), vec3(0.18, 0.96, 1.0), pow(lum, 0.85)) * scan * flicker;
            holoBody += vec3(0.35, 0.95, 1.0) * edge * 1.15;
            vec3 bgDim = base.rgb * 0.78;
            col = mix(bgDim, mix(base.rgb * 0.25 + holoBody * 0.88, holoBody, 0.72), m);
            col += vec3(0.15, 0.92, 1.0) * edge * 0.85;
          } else if (uMode == 2) {
            // AI Cinematic Lighting Studio
            // Warm studio key light from upper-left on person + cool rim edge + subtle depth bg
            float keyGrad = clamp(1.18 - length(uv - vec2(0.32, 0.28)) * 0.65, 0.75, 1.22);
            vec3 personLit = base.rgb * vec3(1.06, 1.02, 0.96) * keyGrad;
            personLit = clamp(personLit + vec3(0.03, 0.02, 0.0), 0.0, 1.0);
            // Subtle cool studio rim light along mask boundary
            personLit += vec3(0.22, 0.72, 1.0) * edge * 0.42;
            vec3 bgToned = base.rgb * 0.82;
            col = mix(bgToned, personLit, m);
          } else if (uMode == 3) {
            // Cyberpunk Digital Twin
            float grid = step(0.92, fract(uv.y * 90.0 + uTime * 0.6)) * 0.12;
            vec3 cyberPerson = vec3(
              pow(base.r, 0.9) * 1.15,
              base.g * 0.85,
              pow(base.b, 0.85) * 1.28
            ) + grid * vec3(0.0, 0.9, 1.0);
            vec3 neonEdge = mix(vec3(0.95, 0.15, 0.95), vec3(0.08, 0.92, 1.0), sin(uv.y * 6.0 + uTime * 2.5) * 0.5 + 0.5);
            col = mix(base.rgb * 0.70, cyberPerson, m);
            col += neonEdge * edge * 1.35;
          }

          // Audio-reactive voice aura around silhouette
          if (uAudio > 0.02) {
            vec3 auraCol = uMode == 3 ? vec3(0.95, 0.2, 0.95) : vec3(0.12, 0.92, 1.0);
            col += auraCol * outerRim * min(1.4, uAudio * 2.6);
          }

          fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `;

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          gl.deleteShader(s);
          return null;
        }
        return s;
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
      this.uVideo = gl.getUniformLocation(prog, 'uVideo');
      this.uMask = gl.getUniformLocation(prog, 'uMask');
      this.uTexel = gl.getUniformLocation(prog, 'uTexel');
      this.uTime = gl.getUniformLocation(prog, 'uTime');
      this.uMode = gl.getUniformLocation(prog, 'uMode');
      this.uAudio = gl.getUniformLocation(prog, 'uAudio');

      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      this.videoTex = this._makeTex(gl);
      this.maskTex = this._makeTex(gl);
      this.glReady = true;
    }

    _makeTex(gl) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    }

    _syncMaskCanvas(softAlpha, procW, procH) {
      if (this.maskCanvas.width !== procW || this.maskCanvas.height !== procH) {
        this.maskCanvas.width = procW;
        this.maskCanvas.height = procH;
        this.maskImgData = this.maskCtx.createImageData(procW, procH);
      }
      const d = this.maskImgData.data;
      if (!this.smoothAlpha || this.smoothAlpha.length !== softAlpha.length) {
        this.smoothAlpha = new Float32Array(softAlpha);
      } else {
        for (let i = 0; i < softAlpha.length; i++) {
          this.smoothAlpha[i] = this.smoothAlpha[i] * 0.55 + softAlpha[i] * 0.45;
        }
      }
      for (let i = 0; i < this.smoothAlpha.length; i++) {
        const a = Math.max(0, Math.min(255, (this.smoothAlpha[i] * 255) | 0));
        const p = i * 4;
        d[p] = a;
        d[p + 1] = a;
        d[p + 2] = a;
        d[p + 3] = a;
      }
      this.maskCtx.putImageData(this.maskImgData, 0, 0);
    }

    render(ctx, videoEl, width, height, frameInfo, settings, audioLevel, now) {
      if (this.lastFrameAt > 0) {
        const dt = now - this.lastFrameAt;
        this.avgFrameMs = this.avgFrameMs * 0.9 + dt * 0.1;
        this.maxEchoFrames = this.avgFrameMs > 28 ? 3 : 6;
      }
      this.lastFrameAt = now;

      const mode = (settings && settings.fxMode) || 'none';
      const arOrb = Boolean(settings && settings.arOrb);
      const voiceAura = Boolean(settings && settings.voiceAura);

      if (mode !== this.activeMode) {
        this.activeMode = mode;
        this.transitionStart = now;
        this.transitionBlend = 0;
      }
      if (this.transitionBlend < 1) {
        const t = Math.min(1, (now - this.transitionStart) / this.transitionDuration);
        this.transitionBlend = t * t * (3 - 2 * t);
      }

      if (mode === 'none' && !arOrb && !voiceAura) {
        ctx.drawImage(videoEl, 0, 0, width, height);
        return;
      }

      const softAlpha = frameInfo && frameInfo.softAlpha;
      const procW = (frameInfo && frameInfo.procW) || 160;
      const procH = (frameInfo && frameInfo.procH) || 120;

      if (mode === 'echo' && softAlpha) {
        this._renderEcho(ctx, videoEl, width, height, softAlpha, procW, procH, now);
        if (voiceAura && this.glReady) {
          this._renderVoiceAura2D(ctx, width, height, audioLevel, now);
        }
      } else if (this.glReady && softAlpha && (mode === 'hologram' || mode === 'cinema' || mode === 'cyberpunk' || voiceAura)) {
        const modeInt = mode === 'hologram' ? 1 : mode === 'cinema' ? 2 : mode === 'cyberpunk' ? 3 : 0;
        if (this.transitionBlend < 0.99 && mode !== 'none') {
          ctx.drawImage(videoEl, 0, 0, width, height);
          this._renderWebGL2(ctx, videoEl, width, height, softAlpha, procW, procH, modeInt, voiceAura ? audioLevel : 0, now, this.transitionBlend);
        } else {
          this._renderWebGL2(ctx, videoEl, width, height, softAlpha, procW, procH, modeInt, voiceAura ? audioLevel : 0, now, 1);
        }
      } else {
        ctx.drawImage(videoEl, 0, 0, width, height);
      }

      const hands = frameInfo && Array.isArray(frameInfo.hands) ? frameInfo.hands : [];
      if (arOrb && hands.length > 0) {
        this.lastHandSeenAt = now;
        this._renderHandOrbs(ctx, width, height, hands, audioLevel, now, 1);
      } else if (arOrb && this.smoothHands.length > 0 && now - this.lastHandSeenAt < 220) {
        const fade = Math.max(0, 1 - (now - this.lastHandSeenAt) / 220);
        this._renderHandOrbs(ctx, width, height, this.smoothHands, audioLevel, now, fade);
      } else {
        this.smoothHands = [];
        this._updateAndDrawSparks(ctx, now);
      }
    }

    _renderWebGL2(ctx, videoEl, width, height, softAlpha, procW, procH, modeInt, audioVal, now, blendAlpha = 1) {
      const gl = this.gl;
      if (this.glCanvas.width !== width || this.glCanvas.height !== height) {
        this.glCanvas.width = width;
        this.glCanvas.height = height;
      }
      this._syncMaskCanvas(softAlpha, procW, procH);

      gl.viewport(0, 0, width, height);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
      gl.uniform1i(this.uVideo, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.maskCanvas);
      gl.uniform1i(this.uMask, 1);

      gl.uniform2f(this.uTexel, 1 / procW, 1 / procH);
      gl.uniform1f(this.uTime, now * 0.001);
      gl.uniform1i(this.uMode, modeInt);
      gl.uniform1f(this.uAudio, audioVal || 0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(null);

      if (blendAlpha < 0.99) {
        ctx.save();
        ctx.globalAlpha = blendAlpha;
        ctx.drawImage(this.glCanvas, 0, 0, width, height);
        ctx.restore();
      } else {
        ctx.drawImage(this.glCanvas, 0, 0, width, height);
      }
    }

    _renderEcho(ctx, videoEl, width, height, softAlpha, procW, procH, now) {
      ctx.drawImage(videoEl, 0, 0, width, height);

      if (now - this.lastEchoAt > 65) {
        this.lastEchoAt = now;
        this._syncMaskCanvas(softAlpha, procW, procH);
        const snap = document.createElement('canvas');
        snap.width = Math.min(320, width);
        snap.height = Math.min(180, height);
        const sctx = snap.getContext('2d');
        sctx.drawImage(videoEl, 0, 0, snap.width, snap.height);
        sctx.globalCompositeOperation = 'destination-in';
        sctx.drawImage(this.maskCanvas, 0, 0, snap.width, snap.height);
        this.echoHistory.push(snap);
        while (this.echoHistory.length > this.maxEchoFrames) this.echoHistory.shift();
      }

      ctx.save();
      for (let i = 0; i < this.echoHistory.length - 1; i++) {
        const age = (this.echoHistory.length - 1 - i) / this.echoHistory.length;
        ctx.globalAlpha = Math.pow(1 - age, 1.8) * 0.36;
        ctx.drawImage(this.echoHistory[i], 0, 0, width, height);
      }
      ctx.restore();
    }

    _renderVoiceAura2D(ctx, width, height, audioLevel, now) {
      if (audioLevel < 0.04) return;
      ctx.save();
      const grad = ctx.createRadialGradient(
        width * 0.5, height * 0.55, Math.min(width, height) * 0.25,
        width * 0.5, height * 0.55, Math.max(width, height) * 0.65
      );
      const a = Math.min(0.28, audioLevel * 0.45);
      grad.addColorStop(0, 'rgba(30, 230, 255, 0)');
      grad.addColorStop(1, `rgba(30, 230, 255, ${a.toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    _renderHandOrbs(ctx, width, height, hands, audioLevel, now, fade = 1) {
      const t = now * 0.001;
      ctx.save();
      ctx.globalAlpha = fade;
      const nextSmooth = [];
      for (let i = 0; i < hands.length; i++) {
        const raw = hands[i];
        const prev = this.smoothHands[i];
        const palmX = prev ? prev.palmX * 0.55 + raw.palmX * 0.45 : raw.palmX;
        const palmY = prev ? prev.palmY * 0.55 + raw.palmY * 0.45 : raw.palmY;
        const h = { palmX, palmY, pinchDist: raw.pinchDist };
        nextSmooth.push(h);
        const x = palmX * width;
        const y = palmY * height;
        const pinched = h.pinchDist < 0.42;
        const wasPinched = Boolean(this.prevPinchByHand[i]);
        this.prevPinchByHand[i] = pinched;

        // Release from pinch spawns a burst of sparks
        if (wasPinched && !pinched) {
          for (let s = 0; s < 18; s++) {
            const ang = (s / 18) * Math.PI * 2 + Math.random() * 0.3;
            const spd = 2.2 + Math.random() * 4.5;
            this.orbSparks.push({
              x, y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              life: 1.0,
              hue: 185 + Math.random() * 110,
            });
          }
        }

        const baseR = (pinched ? 22 : 34) + Math.min(18, (audioLevel || 0) * 35);
        const grad = ctx.createRadialGradient(x, y, 2, x, y, baseR * 1.9);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        grad.addColorStop(0.32, pinched ? 'rgba(236, 104, 253, 0.85)' : 'rgba(56, 224, 255, 0.85)');
        grad.addColorStop(0.7, pinched ? 'rgba(129, 104, 253, 0.32)' : 'rgba(16, 185, 255, 0.25)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, baseR * 1.9, 0, Math.PI * 2);
        ctx.fill();

        // Rotating arcane rings
        ctx.strokeStyle = pinched ? 'rgba(236, 104, 253, 0.85)' : 'rgba(120, 240, 255, 0.85)';
        ctx.lineWidth = 2;
        for (let r = 0; r < 2; r++) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(t * (r === 0 ? 2.4 : -1.8) + r);
          ctx.scale(1, r === 0 ? 0.55 : 0.72);
          ctx.beginPath();
          ctx.arc(0, 0, baseR * (0.95 + r * 0.25), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
      this.smoothHands = nextSmooth;
      ctx.restore();
      this._updateAndDrawSparks(ctx, now);
    }

    _updateAndDrawSparks(ctx) {
      if (this.orbSparks.length === 0) return;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (let i = this.orbSparks.length - 1; i >= 0; i--) {
        const sp = this.orbSparks[i];
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vx *= 0.96;
        sp.vy *= 0.96;
        sp.life -= 0.045;
        if (sp.life <= 0) {
          this.orbSparks.splice(i, 1);
          continue;
        }
        ctx.fillStyle = `hsla(${sp.hue}, 95%, 70%, ${sp.life.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 3.5 * sp.life + 1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  NS.StudioFX = StudioFX;
})();
