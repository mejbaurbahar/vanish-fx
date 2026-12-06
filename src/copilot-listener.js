(() => {
  if (window !== window.top) return;
  if (window.__VANISH_COPILOT_LISTENER__) return;
  window.__VANISH_COPILOT_LISTENER__ = true;

  const SYSTEM_NOISE_RE =
    /^(you have joined|no one else is here|your camera is|your microphone is|your hand is|meeting details|turn on|turn off|leave call|active|vanished|ready|capturing)/i;

  const QUESTION_START_RE =
    /^(what|how|why|when|where|who|which|whose|whom|can you|could you|would you|will you|do you|did you|does |are you|is there|is it|have you|tell me|tell us|explain|describe|walk me through|walk us through|give me an example|share a time|how do you|how would you|what's|how's|compare|difference between|in your experience|কি|কী|কেন|কিভাবে|কীভাবে|কোথায়|কখন|কে|কোন|আপনি কি|তুমি কি|বলতে পারেন|ما|ماذا|كيف|لماذا|متى|أين|من|هل|ممكن|क्या|कैसे|क्यों|कब|कहाँ|कौन|बताइए|qué|cómo|por qué|cuándo|dónde|quién|comment|pourquoi|quand|où|qui)\b/i;

  class MeetingCopilotListener {
    constructor(onQuestion, onTranscript, onCoach) {
      this.onQuestion = onQuestion;
      this.onTranscript = onTranscript;
      this.onCoach = onCoach;
      this.enabled = false;
      this.canAsk = false;
      this.listenLang = 'auto';
      this.lastSeenText = '';
      this.lastAskedText = '';
      this.lastAskedAt = 0;
      this.lastCoachAt = 0;
      this.lastCoachLen = 0;
      this.transcript = [];
      this.settleTimer = null;
      this.coachTimer = null;
      this.pollTimer = null;
      this.recognition = null;
    }

    _recordLine(text) {
      const clean = (text || '').trim().replace(/\s+/g, ' ');
      if (clean.length < 4 || SYSTEM_NOISE_RE.test(clean)) return;
      const prev = this.transcript[this.transcript.length - 1];
      if (prev && prev.text === clean) return;
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (prev && clean.startsWith(prev.text)) {
        prev.text = clean;
      } else {
        this.transcript.push({ time: stamp, text: clean });
        if (this.transcript.length > 120) this.transcript.shift();
      }
      if (typeof this.onTranscript === 'function') {
        this.onTranscript(this.transcript);
      }
      this._scheduleAutoCoach();
    }

    _scheduleAutoCoach() {
      if (!this.enabled || !this.canAsk || typeof this.onCoach !== 'function') return;
      const totalChars = this.transcript.reduce((sum, e) => sum + e.text.length, 0);
      if (totalChars - this.lastCoachLen < 110) return;
      clearTimeout(this.coachTimer);
      this.coachTimer = setTimeout(() => {
        if (!this.enabled || !this.canAsk) return;
        const now = Date.now();
        if (now - this.lastCoachAt < 18000 || now - this.lastAskedAt < 9000) return;
        const latestTotal = this.transcript.reduce((sum, e) => sum + e.text.length, 0);
        if (latestTotal - this.lastCoachLen < 110) return;
        this.lastCoachAt = now;
        this.lastCoachLen = latestTotal;
        this.onCoach(this.getTranscriptText().slice(-2400));
      }, 3800);
    }

    getTranscriptText() {
      return this.transcript.map((e) => `[${e.time}] ${e.text}`).join('\n');
    }

    configure({ enabled, canAsk, listenLang }) {
      const nextEnabled = Boolean(enabled);
      const nextCanAsk = Boolean(canAsk);
      const nextLang = listenLang || 'auto';
      const langChanged = nextLang !== this.listenLang;
      this.enabled = nextEnabled;
      this.canAsk = nextCanAsk;
      this.listenLang = nextLang;

      if (this.enabled && this.canAsk) {
        if (langChanged && this.recognition) {
          this._stopSpeechFallback();
        }
        this.start();
      } else {
        this.stop();
      }
    }

    start() {
      if (!this.pollTimer) {
        this.pollTimer = setInterval(() => this._scanCaptions(), 250);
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
      if (this.coachTimer) {
        clearTimeout(this.coachTimer);
        this.coachTimer = null;
      }
      this._stopSpeechFallback();
    }

    _isQuestion(text) {
      const clean = (text || '').trim().replace(/\s+/g, ' ');
      if (clean.length < 6) return false;
      if (SYSTEM_NOISE_RE.test(clean)) return false;
      const words = clean.split(' ').length;
      if (words < 2) return false;
      return /[?؟？]/.test(clean) || (words >= 3 && QUESTION_START_RE.test(clean));
    }

    _extractLatestCaption() {
      // Google Meet, Teams, Zoom Web, Jitsi, Whereby live caption containers
      const selectors = [
        '.a4cQT .ygicle',
        '.a4cQT .VbkSUe',
        '.iOzk7 .ygicle',
        '[data-tid="closed-caption-text"]',
        '.caption-window__text',
        '.captions-subtitles',
        '[class*="captions-subtitles" i]',
        '[class*="closed-caption" i]',
        '[jsname="tgaKEf"]',
      ];
      for (const sel of selectors) {
        const nodes = document.querySelectorAll(sel);
        if (nodes.length > 0) {
          const last = nodes[nodes.length - 1];
          if (last) {
            const txt = (last.textContent || '').trim();
            if (txt) return txt;
          }
        }
      }
      return '';
    }

    _scanCaptions() {
      if (!this.enabled || !this.canAsk) return;
      const raw = this._extractLatestCaption();
      if (!raw || raw === this.lastSeenText) return;
      this.lastSeenText = raw;

      // Take the last sentence/clause from rolling captions (supports ., ?, !, ؟, ？, ।)
      const parts = raw.split(/(?<=[.?!؟？।])\s+/);
      const candidate = (parts[parts.length - 1] || raw).trim();
      this._recordLine(candidate);
      if (!this._isQuestion(candidate)) return;

      clearTimeout(this.settleTimer);
      const hasQuestionMark = /[?؟？]\s*$/.test(candidate);
      const settleMs = hasQuestionMark ? 450 : 1050;
      this.settleTimer = setTimeout(() => {
        this._submitQuestion(candidate);
      }, settleMs);
    }

    _submitQuestion(q) {
      const norm = q.toLowerCase().trim();
      const now = Date.now();
      const isExtendedFollowup =
        this.lastAskedText &&
        norm.startsWith(this.lastAskedText) &&
        norm.length >= this.lastAskedText.length + 8 &&
        now - this.lastAskedAt < 7000;
      if (!isExtendedFollowup) {
        if (norm === this.lastAskedText && now - this.lastAskedAt < 8000) return;
        if (now - this.lastAskedAt < 2500) return;
      }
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
        rec.lang = this.listenLang && this.listenLang !== 'auto' ? this.listenLang : (navigator.language || 'en-US');
        rec.onresult = (ev) => {
          if (!this.enabled || !this.canAsk) return;
          const res = ev.results[ev.results.length - 1];
          if (!res || !res.isFinal) return;
          const transcript = (res[0] && res.transcript ? res.transcript : (res[0] && res[0].transcript) || '').trim();
          this._recordLine(transcript);
          if (this._isQuestion(transcript)) {
            this._submitQuestion(transcript);
          }
        };
        rec.onerror = () => {};
        rec.onend = () => {
          if (this.enabled && this.canAsk && this.recognition === rec) {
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
