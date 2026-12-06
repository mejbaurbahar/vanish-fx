(() => {
  if (window !== window.top) return;
  if (window.__VANISH_COPILOT_LISTENER__) return;
  window.__VANISH_COPILOT_LISTENER__ = true;

  const SYSTEM_NOISE_RE =
    /^(you have joined|no one else is here|your camera is|your microphone is|your hand is|meeting details|turn on|turn off|leave call|active|vanished|ready|capturing|captions and translation|speech translation|open caption settings|jump to most recent)/i;

  function isMeetingMicMuted() {
    return Boolean(
      document.querySelector(
        'button[aria-label*="Turn on microphone" i], button[aria-label*="Unmute" i], button[data-is-muted="true"][aria-label*="microphone" i], button[data-tid="toggle-mute"][aria-pressed="true"]'
      )
    );
  }

  const QUESTION_START_RE =
    /^(what|how|why|when|where|who|which|whose|whom|can you|could you|would you|will you|do you|did you|does |are you|is there|is it|have you|tell me|tell us|explain|describe|walk me through|walk us through|give me an example|share a time|how do you|how would you|what's|how's|compare|difference between|in your experience|কি|কী|কেন|কিভাবে|কীভাবে|কোথায়|কখন|কে|কোন|আপনি কি|তুমি কি|বলতে পারেন|বলেন|জানান|দাম কত|কত টাকা|শেয়ার করেন|লিংক দিন|ما|ماذا|كيف|لماذا|متى|أين|من|هل|ممكن|क्या|कैसे|क्यों|कब|कहाँ|कौन|बताइए|qué|cómo|por qué|cuándo|dónde|quién|comment|pourquoi|quand|où|qui)\b/i;

  function detectSpokenLanguage(text) {
    const s = (text || '').trim();
    if (!s) return 'English';
    if (/[\u0980-\u09FF]/.test(s)) return 'Bengali (বাংলা)';
    if (/[\u0900-\u097F]/.test(s)) return 'Hindi (हिन्दी)';
    if (/[\u0600-\u06FF]/.test(s)) return 'Arabic (العربية)';
    if (/[\u4E00-\u9FFF]/.test(s)) return 'Chinese (中文)';
    if (/[\u3040-\u30FF]/.test(s)) return 'Japanese (日本語)';
    if (/[\uAC00-\uD7AF]/.test(s)) return 'Korean (한국어)';
    if (/[\u0400-\u04FF]/.test(s)) return 'Russian';
    if (/\b(kemon|ki korbo|tumi|apni|bhai|korchi|bolen|kothay|keno|amar|tomar|ami|hobe|ache|achen|koto|dam|kobe|jani|janen|bujhte|parchi|parbo|dhonnobad|valo|bhalo|ekta|kintu|kore|korte|shuru|hoyeche|lagbe)\b/i.test(s)) {
      return 'Banglish / Bengali';
    }
    if (/\b(cómo|qué|por qué|cuándo|dónde|gracias|buenos días)\b/i.test(s)) return 'Spanish';
    if (/\b(bonjour|merci|comment|pourquoi|quand|où|avec)\b/i.test(s)) return 'French';
    return 'English';
  }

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
      this.detectedLang = 'English';
      this.pendingCap = null;
      this.pendingTimer = null;
      this.transcript = [];
      this.settleTimer = null;
      this.coachTimer = null;
      this.pollTimer = null;
      this.recognition = null;
    }

    _recordLine(text, speaker = 'Speaker', avatar = '') {
      const clean = (text || '').trim().replace(/\s+/g, ' ');
      if (clean.length < 4 || SYSTEM_NOISE_RE.test(clean)) return;
      const cleanSpeaker = (speaker || 'Speaker').trim().replace(/\s+/g, ' ').slice(0, 48) || 'Speaker';
      const prev = this.transcript[this.transcript.length - 1];
      if (prev && prev.text === clean && prev.speaker === cleanSpeaker) return;
      const now = Date.now();
      const stamp = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const lang = detectSpokenLanguage(clean);
      this.detectedLang = lang;
      if (prev && prev.speaker === cleanSpeaker && now - (prev.ts || 0) < 6000 && clean.startsWith(prev.text)) {
        prev.text = clean;
        prev.lang = lang;
        prev.ts = now;
        if (!prev.avatar && avatar) prev.avatar = avatar;
      } else {
        this.transcript.push({ time: stamp, ts: now, speaker: cleanSpeaker, avatar: avatar || '', text: clean, lang });
        if (this.transcript.length > 160) this.transcript.shift();
      }
      if (typeof this.onTranscript === 'function') {
        this.onTranscript(this.transcript, this.detectedLang);
      }
      this._scheduleAutoCoach();
    }

    _scheduleAutoCoach() {
      if (!this.enabled || !this.canAsk || typeof this.onCoach !== 'function') return;
      const totalChars = this.transcript.reduce((sum, e) => sum + e.text.length, 0);
      if (totalChars - this.lastCoachLen < 70) return;
      clearTimeout(this.coachTimer);
      this.coachTimer = setTimeout(() => {
        if (!this.enabled || !this.canAsk) return;
        const now = Date.now();
        if (now - this.lastCoachAt < 25000 || now - this.lastAskedAt < 10000) return;
        const latestTotal = this.transcript.reduce((sum, e) => sum + e.text.length, 0);
        if (latestTotal - this.lastCoachLen < 70) return;
        this.lastCoachAt = now;
        this.lastCoachLen = latestTotal;
        this.onCoach(this.getTranscriptText().slice(-2400), this.detectedLang);
      }, 2800);
    }

    getTranscriptText() {
      return this.transcript.map((e) => `[${e.time}] ${e.speaker || 'Speaker'}: ${e.text}`).join('\n');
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
          if (this.pendingTimer) {
        clearTimeout(this.pendingTimer);
        this.pendingTimer = null;
      }
      this.pendingCap = null;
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
      if (this.pendingTimer) {
        clearTimeout(this.pendingTimer);
        this.pendingTimer = null;
      }
      this.pendingCap = null;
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
      // Google Meet, Teams, Zoom Web, Jitsi, Whereby live caption containers with speaker attribution
      const blocks = [
        { textSel: '.a4cQT .ygicle', speakerSel: '.a4cQT .adE6Mb, .a4cQT .zs7s8d, .a4cQT .KcIKyf' },
        { textSel: '.a4cQT .VbkSUe', speakerSel: '.a4cQT .zs7s8d, .a4cQT .KcIKyf' },
        { textSel: '.iOzk7 .ygicle', speakerSel: '.iOzk7 .zs7s8d, .iOzk7 .KcIKyf' },
        { textSel: '[data-tid="closed-caption-text"]', speakerSel: '[data-tid="author"]' },
        { textSel: '.caption-window__text', speakerSel: '[class*="speaker" i]' },
        { textSel: '.captions-subtitles', speakerSel: '[class*="speaker" i]' },
      ];
      for (const { textSel, speakerSel } of blocks) {
        const nodes = document.querySelectorAll(textSel);
        if (nodes.length > 0) {
          const last = nodes[nodes.length - 1];
          const txt = (last && last.textContent ? last.textContent : '').trim();
          if (txt) {
            let speaker = 'Speaker';
            let avatar = '';
            const container = last.closest('.nMcdL, .TBMuR, [data-tid="closed-caption-renderer"], .a4cQT > div') || last.parentElement;
            const spEl = (container && container.querySelector(speakerSel.split(',').map((s) => s.trim().split(' ').pop()).join(','))) || null;
            if (spEl && spEl.textContent) {
              speaker = spEl.textContent.trim();
            } else {
              const allSp = document.querySelectorAll(speakerSel);
              if (allSp.length > 0 && allSp[allSp.length - 1].textContent) {
                speaker = allSp[allSp.length - 1].textContent.trim();
              }
            }
            const imgEl = container && container.querySelector('img[src^="http"], img[src^="data:"]');
            if (imgEl && imgEl.src) avatar = imgEl.src;
            return { text: txt, speaker, avatar };
          }
        }
      }
      const fallbackSelectors = ['[class*="captions-subtitles" i]', '[class*="closed-caption" i]', '[jsname="tgaKEf"]'];
      for (const sel of fallbackSelectors) {
        const nodes = document.querySelectorAll(sel);
        if (nodes.length > 0) {
          const last = nodes[nodes.length - 1];
          const txt = (last && last.textContent ? last.textContent : '').trim();
          if (txt) return { text: txt, speaker: 'Speaker' };
        }
      }
      return null;
    }

    getActiveSpeaker() {
      const cap = this._extractLatestCaption();
      if (cap && cap.speaker && cap.speaker !== 'Speaker') {
        return { speaker: cap.speaker, avatar: cap.avatar || '' };
      }
      return { speaker: 'Meeting Audio', avatar: '' };
    }

    _flushPendingCaption() {
      if (!this.pendingCap || !this.pendingCap.text) return;
      const { text, speaker, avatar } = this.pendingCap;
      this.pendingCap = null;
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
      this._recordLine(text, speaker, avatar);
    }

    _scanCaptions() {
      if (!this.enabled || !this.canAsk) return;
      const cap = this._extractLatestCaption();
      if (!cap || !cap.text || cap.text === this.lastSeenText) return;
      this.lastSeenText = cap.text;

      // Take the last sentence/clause from rolling captions (supports ., ?, !, ؟, ？, ।)
      const parts = cap.text.split(/(?<=[.?!؟？।])\s+/);
      const candidate = (parts[parts.length - 1] || cap.text).trim();

      // If speaker changed, flush previous speaker's completed utterance immediately
      if (this.pendingCap && this.pendingCap.speaker !== cap.speaker) {
        this._flushPendingCaption();
      }

      const endsSentence = /[.?!؟？।]\s*$/.test(candidate);
      if (endsSentence) {
        this.pendingCap = { text: candidate, speaker: cap.speaker, avatar: cap.avatar || '' };
        this._flushPendingCaption();
      } else {
        this.pendingCap = { text: candidate, speaker: cap.speaker, avatar: cap.avatar || '' };
        clearTimeout(this.pendingTimer);
        this.pendingTimer = setTimeout(() => this._flushPendingCaption(), 1300);
      }

      if (!this._isQuestion(candidate)) return;

      clearTimeout(this.settleTimer);
      const hasQuestionMark = /[?؟？]\s*$/.test(candidate);
      const settleMs = hasQuestionMark ? 450 : 1050;
      this.settleTimer = setTimeout(() => {
        this._submitQuestion(candidate, cap.speaker);
      }, settleMs);
    }

    _submitQuestion(q, speaker = 'Speaker') {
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
        this.onQuestion(q, speaker);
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
        const auto = !this.listenLang || this.listenLang === 'auto';
        // Auto mode: the browser recogniser only understands ONE language at a time. Bangla spoken into an
        // English recogniser comes out as wrong English, so we try English / Bangla / Hindi in turn and keep
        // whichever one the browser is most confident about.
        if (!this.autoScores) this.autoScores = {};
        const cands = [...new Set([navigator.language || 'en-US', 'en-US', 'bn-BD', 'hi-IN'])];
        if (auto && !this.autoLang) this.autoLang = cands[0];
        rec.lang = auto ? this.autoLang : this.listenLang;
        rec.onresult = (ev) => {
          if (!this.enabled || !this.canAsk || isMeetingMicMuted()) return;
          const res = ev.results[ev.results.length - 1];
          if (!res || !res.isFinal) return;
          const conf = res[0] && typeof res[0].confidence === 'number' ? res[0].confidence : 0.8;
          if (auto) {
            const sc = (this.autoScores[rec.lang] = this.autoScores[rec.lang] || { sum: 0, n: 0 });
            sc.sum += conf; sc.n++;
            const bengaliScript = /[\u0980-\u09FF]/.test((res[0] && res[0].transcript) || '');
            const untried = cands.filter((c) => !this.autoScores[c]);
            if (!bengaliScript && sc.n >= 2 && sc.sum / sc.n < 0.7 && untried.length) {
              this.autoLang = untried[0];              // poor confidence: try the next language
              try { rec.stop(); } catch (_) {}
              return;
            }
            if (sc.n >= 2) {                           // everything tried: settle on the best average
              const best = Object.keys(this.autoScores).filter((k) => this.autoScores[k].n).sort((a, b) => this.autoScores[b].sum / this.autoScores[b].n - this.autoScores[a].sum / this.autoScores[a].n)[0];
              if (best && best !== rec.lang && !untried.length) { this.autoLang = best; try { rec.stop(); } catch (_) {} return; }
            }
          }
          const transcript = (res[0] && res.transcript ? res.transcript : (res[0] && res[0].transcript) || '').trim();
          this._recordLine(transcript, 'You');
          if (this._isQuestion(transcript)) {
            this._submitQuestion(transcript, 'You');
          }
        };
        rec.onerror = () => {};
        rec.onend = () => {
          if (this.enabled && this.canAsk && this.recognition === rec) {
            if (auto && rec.lang !== this.autoLang) {  // language switched: restart with a new recogniser
              this.recognition = null;
              this._startSpeechFallback();
              return;
            }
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
