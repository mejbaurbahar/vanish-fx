(() => {
  if (window !== window.top) return;
  if (window.__VANISH_ATTENDANCE_TRACKER__) return;
  window.__VANISH_ATTENDANCE_TRACKER__ = true;

  const UI_NOISE_RE =
    /^(turn on|turn off|more options|audio settings|video settings|share screen|captions|raise hand|leave call|chat with|meeting details|meeting tools|send a reaction|skin tone|you|presentation|presenting|pin|mute|remove|more actions|expand|collapse|\d+)$/i;

  function cleanName(raw) {
    let s = (raw || '').split('\n')[0].replace(/\s+/g, ' ').trim();
    s = s.replace(/^(Pin|Unpin|More options for)\s+/i, '');
    s = s.replace(/\s+(to your main screen|is presenting)$/i, '');
    s = s.replace(/\s*\((you|presenting|host|guest)\)\s*$/i, '').trim();
    // Collapse exact duplicated half-strings with or without a space ("NameName" or "Name Name")
    if (s.length >= 4) {
      const half = Math.floor(s.length / 2);
      if (s.length % 2 === 0 && s.slice(0, half) === s.slice(half)) {
        s = s.slice(0, half);
      } else if (s.length % 2 === 1 && s[half] === ' ' && s.slice(0, half) === s.slice(half + 1)) {
        s = s.slice(0, half);
      }
    }
    if (!s || s.length < 2 || s.length > 60) return '';
    if (UI_NOISE_RE.test(s)) return '';
    if (/^[a-z0-9_]+$/i.test(s) && s.includes('_')) return ''; // material icon names like call_end, more_vert
    return s;
  }

  function extractEmailFromEl(el) {
    if (!el) return '';
    const attrs = ['data-email', 'data-hovercard-id', 'aria-label', 'title'];
    for (const a of attrs) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v) {
        const m = v.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
        if (m) return m[0];
      }
    }
    const txt = el.textContent || '';
    const m = txt.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    return m ? m[0] : '';
  }

  function extractAvatarFromContainer(el) {
    let cur = el;
    for (let i = 0; i < 9 && cur && cur !== document.body && cur.getAttribute?.('role') !== 'main'; i++) {
      const img = cur.querySelector && cur.querySelector('img[src*="googleusercontent"], img[src^="http"], img[src^="data:"]');
      if (img && img.src) return img.src;
      cur = cur.parentElement;
    }
    return '';
  }

  function canonicalKey(name) {
    // any letter/number in any script (Chinese, Cyrillic, Korean... used to collapse to an empty key and be dropped)
    return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  // Quote for CSV and neutralise spreadsheet formulas (a name like =HYPERLINK(...) would otherwise execute in Excel)
  function csvCell(v) {
    let t = String(v || '').replace(/[\r\n]+/g, ' ');
    if (/^[=+\-@\t]/.test(t)) t = "'" + t;
    return `"${t.replace(/"/g, '""')}"`;
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function formatTime(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  class MeetingAttendanceTracker {
    constructor(onChange) {
      this.onChange = onChange;
      this.records = new Map();
      this.timer = null;
      this.tickTimer = null;
      this.missCounts = new Map();
    }

    start() {
      if (this.timer) return;
      this.scan();
      this.timer = setInterval(() => this.scan(), 2000);
      this.tickTimer = setInterval(() => {
        if (this.records.size > 0 && typeof this.onChange === 'function') {
          this.onChange(this.getSummary());
        }
      }, 1000);
    }

    stop() {
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
    }

    _extractParticipants() {
      const byKey = new Map();
      const add = (rawName, container) => {
        const n = cleanName(rawName);
        if (!n) return;
        const k = canonicalKey(n);
        if (!k) return;
        const avatar = extractAvatarFromContainer(container);
        const email = extractEmailFromEl(container);
        const existing = byKey.get(k);
        if (!existing) {
          byKey.set(k, { name: n, avatar, email });
        } else {
          if (!existing.avatar && avatar) existing.avatar = avatar;
          if (!existing.email && email) existing.email = email;
        }
      };
      // 1. Google Meet tiles & participant list (2025/2026 classes + tile action buttons + legacy)
      document
        .querySelectorAll('button[aria-label^="More options for " i]')
        .forEach((btn) => {
          const aria = btn.getAttribute('aria-label') || '';
          const name = aria.replace(/^More options for\s+/i, '').trim();
          const container = btn.closest('[data-participant-id], [data-requested-participant-id], [role="listitem"], [jsaction]') || btn.parentElement;
          add(name, container);
        });
      document
        .querySelectorAll(
          '[data-participant-id] span.notranslate, [data-requested-participant-id] span.notranslate, [data-participant-id] .zWGUib, [data-participant-id] .XEazBc, [data-requested-participant-id] .zWGUib, [data-self-name], .zWGUib, .cS7aqe, .Kv4Aaf'
        )
        .forEach((el) => {
          const container = el.closest('[data-participant-id], [data-requested-participant-id], [role="listitem"], .dkjMxf, .oZRSLe, .axUSnc') || el.parentElement?.parentElement || el.parentElement;
          add(el.getAttribute('data-self-name') || el.textContent, container);
        });

      // 2. Microsoft Teams participant list & tiles
      document
        .querySelectorAll('[data-tid="participant-name"], [data-tid="roster-participant"] span, [data-cid="roster-participant"] span')
        .forEach((el) => {
          const container = el.closest('[data-tid="roster-participant"], [data-cid="roster-participant"], [role="listitem"]') || el.parentElement;
          add(el.textContent, container);
        });

      // 3. Zoom Web participant list & video tiles
      document
        .querySelectorAll('[class*="participants-item__display-name" i], [class*="video-avatar__name" i]')
        .forEach((el) => {
          const container = el.closest('[role="listitem"], li') || el.parentElement;
          add(el.textContent, container);
        });

      return Array.from(byKey.entries());
    }

    scan() {
      const inCall = Boolean(
        document.querySelector(
          'button[aria-label*="Leave call" i], button[data-tid="hangup-button"], button[aria-label*="Leave meeting" i]'
        )
      );
      if (!inCall && this.records.size === 0) return;
      // A new call in the same tab must not inherit the previous call's attendance
      if (inCall && this.wasInCall === false && this.records.size > 0) {
        this.records.clear();
        this.missCounts.clear();
      }
      this.wasInCall = inCall;

      const now = Date.now();
      const visible = inCall ? this._extractParticipants() : [];
      const visibleKeys = new Set(visible.map(([k]) => k));
      let changed = false;

      for (const [key, info] of visible) {
        this.missCounts.set(key, 0);
        const existing = this.records.get(key);
        if (!existing) {
          this.records.set(key, {
            name: info.name,
            avatar: info.avatar || '',
            email: info.email || '',
            present: true,
            firstJoinedAt: now,
            lastJoinedAt: now,
            lastLeftAt: null,
            rejoinCount: 0,
            leaveCount: 0,
            accumulatedMs: 0,
          });
          changed = true;
        } else {
          if (!existing.avatar && info.avatar) { existing.avatar = info.avatar; changed = true; }
          if (!existing.email && info.email) { existing.email = info.email; changed = true; }
          if (!existing.present) {
            existing.present = true;
            existing.lastJoinedAt = now;
            existing.rejoinCount += 1;
            changed = true;
          }
        }
      }

      // Require 2 consecutive misses (4s) before marking Left to avoid UI flicker during layout switches
      for (const [key, rec] of this.records.entries()) {
        if (!rec.present || visibleKeys.has(key)) continue;
        const misses = (this.missCounts.get(key) || 0) + 1;
        this.missCounts.set(key, misses);
        if (!inCall || misses >= 2) {
          rec.accumulatedMs += Math.max(0, now - rec.lastJoinedAt);
          rec.present = false;
          rec.lastLeftAt = now;
          rec.leaveCount += 1;
          changed = true;
        }
      }

      if ((changed || this.records.size > 0) && typeof this.onChange === 'function') {
        this.onChange(this.getSummary());
      }
    }

    getSummary() {
      const now = Date.now();
      const list = Array.from(this.records.values()).map((r) => {
        const liveMs = r.present ? r.accumulatedMs + Math.max(0, now - r.lastJoinedAt) : r.accumulatedMs;
        return {
          name: r.name,
          avatar: r.avatar || '',
          email: r.email || '',
          present: r.present,
          joinedStr: formatTime(r.firstJoinedAt),
          leftStr: r.present ? 'In Call' : formatTime(r.lastLeftAt),
          rejoinCount: r.rejoinCount,
          leaveCount: r.leaveCount,
          totalMs: liveMs,
          totalStr: formatDuration(liveMs),
        };
      });
      list.sort((a, b) => Number(b.present) - Number(a.present) || b.totalMs - a.totalMs);
      return {
        presentCount: list.filter((x) => x.present).length,
        totalCount: list.length,
        list,
      };
    }

    getAvatarForName(name) {
      const k = canonicalKey(cleanName(name));
      if (k) {
        const exact = this.records.get(k);
        if (exact && exact.avatar) return exact.avatar;
        // Partial word match (e.g. first name in captions vs full name in attendance)
        for (const [rk, rec] of this.records.entries()) {
          if (rec.avatar && (rk.includes(k) || k.includes(rk))) return rec.avatar;
        }
      }
      if (/^you$/i.test((name || '').trim())) {
        const selfEl = document.querySelector('[data-self-name]');
        if (selfEl) {
          const sk = canonicalKey(cleanName(selfEl.getAttribute('data-self-name')));
          const srec = sk ? this.records.get(sk) : null;
          if (srec && srec.avatar) return srec.avatar;
        }
        const acctImg = document.querySelector('a[aria-label*="Google Account" i] img[src^="http"], img.gb_Q[src^="http"], img[src*="googleusercontent"]');
        if (acctImg && acctImg.src) return acctImg.src;
      }
      return '';
    }

    exportCsv() {
      const { list } = this.getSummary();
      const rows = [['Participant', 'Email', 'Status', 'First Joined', 'Last Left', 'Rejoins', 'Leaves', 'Total Duration']];
      for (const r of list) {
        rows.push([
          csvCell(r.name),
          csvCell(r.email),
          r.present ? 'Present' : 'Left',
          r.joinedStr,
          r.leftStr,
          String(r.rejoinCount),
          String(r.leaveCount),
          r.totalStr,
        ]);
      }
      return rows.map((r) => r.join(',')).join('\n');
    }
  }

  window.__VanishAttendanceTracker = MeetingAttendanceTracker;
})();
