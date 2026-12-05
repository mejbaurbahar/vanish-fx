(() => {
  if (window !== window.top) return;
  if (window.__VANISH_COPILOT_LISTENER__) return;
  window.__VANISH_COPILOT_LISTENER__ = true;

  const SYSTEM_NOISE_RE =
    /^(you have joined|no one else is here|your camera is|your microphone is|your hand is|meeting details|turn on|turn off|leave call|active|vanished|ready|capturing)/i;

  const QUESTION_START_RE =
    /^(what|how|why|when|where|who|which|whose|whom|can you|could you|would you|will you|do you|did you|does |are you|is there|is it|have you|tell me|explain|describe|walk me through|what's|how's)\b/i;

  class MeetingCopilotListener {
    constructor(onQuestion) {
      this.onQuestion = onQuestion;
      this.enabled = false;
      this.hasKey = false;
      this.lastSeenText = '';
      this.lastAskedText = '';
      this.lastAskedAt = 0;
      this.settleTimer = null;
      this.pollTimer = null;
      this.recognition = null;
    }

    configure({ enabled, hasKey }) {
      this.enabled = Boolean(enabled);
      this.hasKey = Boolean(hasKey);
      if (this.enabled && this.hasKey) {
        this.start();
      } else {
        this.stop();
      }
    }

    start() {
      if (!this.pollTimer) {
        this.pollTimer = setInterval(() => this._scanCaptions(), 450);
      }
      this._startSpeechFallback();
    }

    stop() {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      if (this.settleTimer) {
        clearTimeout(this.settleTimer);
        this.settleTimer = null;
      }
      this._stopSpeechFallback();
    }

    _isQuestion(text) {
      const clean = (text || '').trim().replace(/\s+/g, ' ');
      if (clean.length < 14) return false;
      if (SYSTEM_NOISE_RE.test(clean)) return false;
      const words = clean.split(' ').length;
      if (words < 3) return false;
      return clean.includes('?') || QUESTION_START_RE.test(clean);
    }

    _extractLatestCaption() {
      // Google Meet, Teams, Zoom live caption containers
      const selectors = [
        '.a4cQT .ygicle',
        '.a4cQT .VbkSUe',
        '.iOzk7 .ygicle',
        '[data-tid="closed-caption-text"]',
        '.caption-window__text',
        '[jsname="tgaKEf"]',
      ];
      for (const sel of selectors) {
        const nodes = document.querySelectorAll(sel);
        if (nodes.length > 0) {
          const last = nodes[nodes.length - 1];
          if (last && !last.closest('#snap-vanish-floating-hud')) {
            const txt = (last.textContent || '').trim();
            if (txt) return txt;
          }
        }
      }
      return '';
    }

    _scanCaptions() {
      if (!this.enabled || !this.hasKey) return;
      const raw = this._extractLatestCaption();
      if (!raw || raw === this.lastSeenText) return;
      this.lastSeenText = raw;

      // Take the last sentence/clause from rolling captions
      const parts = raw.split(/(?<=[.?!])\s+/);
      const candidate = (parts[parts.length - 1] || raw).trim();
      if (!this._isQuestion(candidate)) return;

      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => {
        this._submitQuestion(candidate);
      }, 750);
    }

    _submitQuestion(q) {
      const norm = q.toLowerCase().trim();
      const now = Date.now();
      if (norm === this.lastAskedText && now - this.lastAskedAt < 8000) return;
      if (now - this.lastAskedAt < 2500) return;
      this.lastAskedText = norm;
      this.lastAskedAt = now;
      if (typeof this.onQuestion === 'function') {
        this.onQuestion(q);
      }
    }

    _startSpeechFallback() {
      if (this.recognition) return;
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return;
      try {
        const rec = new SR();
        rec.continuous = true;
        rec.interimResults = false;
        rec.lang = 'en-US';
        rec.onresult = (ev) => {
          if (!this.enabled || !this.hasKey) return;
          const res = ev.results[ev.results.length - 1];
          if (!res || !res.isFinal) return;
          const transcript = (res[0] && res[0].transcript ? res[0].transcript : '').trim();
          if (this._isQuestion(transcript)) {
            this._submitQuestion(transcript);
          }
        };
        rec.onerror = () => {};
        rec.onend = () => {
          if (this.enabled && this.hasKey && this.recognition === rec) {
            try { rec.start(); } catch (_) {}
          }
        };
        rec.start();
        this.recognition = rec;
      } catch (_) {}
    }

    _stopSpeechFallback() {
      if (!this.recognition) return;
      const rec = this.recognition;
      this.recognition = null;
      try { rec.stop(); } catch (_) {}
    }
  }

  window.__VanishCopilotListener = MeetingCopilotListener;
})();
