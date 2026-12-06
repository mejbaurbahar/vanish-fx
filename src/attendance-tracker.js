(() => {
  if (window !== window.top) return;
  if (window.__VANISH_ATTENDANCE_TRACKER__) return;
  window.__VANISH_ATTENDANCE_TRACKER__ = true;

  const UI_NOISE_RE =
    /^(turn on|turn off|more options|audio settings|video settings|share screen|captions|raise hand|leave call|chat with|meeting details|meeting tools|send a reaction|skin tone|you|presentation|presenting|pin|mute|remove|more actions|expand|collapse|\d+)$/i;

  function cleanName(raw) {
    let s = (raw || '').split('\n')[0].replace(/\s+/g, ' ').trim();
    s = s.replace(/\s*\((you|presenting|host|guest)\)\s*$/i, '').trim();
    if (!s || s.length < 2 || s.length > 60) return '';
    if (UI_NOISE_RE.test(s)) return '';
    if (/^[a-z0-9_]+$/i.test(s) && s.includes('_')) return ''; // material icon names like call_end, more_vert
    return s;
  }

  function canonicalKey(name) {
    return name.toLowerCase().replace(/[^a-z0-9\u0980-\u09ff\u0900-\u097f\u0600-\u06ff]+/gi, ' ').trim();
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
      this.missCounts = new Map();
    }

    start() {
      if (this.timer) return;
      this.scan();
      this.timer = setInterval(() => this.scan(), 2000);
    }

    stop() {
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    }

    _extractNames() {
      const byKey = new Map();
      const add = (raw) => {
        const n = cleanName(raw);
        if (!n) return;
        const k = canonicalKey(n);
        if (k && !byKey.has(k)) byKey.set(k, n);
      };
      // 1. Google Meet tiles & participant list
      document
        .querySelectorAll(
          '[data-participant-id] .zWGUib, [data-participant-id] .XEazBc, [data-requested-participant-id] .zWGUib, [data-self-name], .zWGUib, .cS7aqe, .Kv4Aaf'
        )
        .forEach((el) => add(el.getAttribute('data-self-name') || el.textContent));

      // 2. Microsoft Teams participant list & tiles
      document
        .querySelectorAll('[data-tid="participant-name"], [data-tid="roster-participant"] span, [data-cid="roster-participant"] span')
        .forEach((el) => add(el.textContent));

      // 3. Zoom Web participant list & video tiles
      document
        .querySelectorAll('[class*="participants-item__display-name" i], [class*="video-avatar__name" i]')
        .forEach((el) => add(el.textContent));

      return Array.from(byKey.entries());
    }

    scan() {
      const inCall = Boolean(
        document.querySelector(
          'button[aria-label*="Leave call" i], button[data-tid="hangup-button"], button[aria-label*="Leave meeting" i]'
        )
      );
      if (!inCall && this.records.size === 0) return;

      const now = Date.now();
      const visible = inCall ? this._extractNames() : [];
      const visibleKeys = new Set(visible.map(([k]) => k));
      let changed = false;

      for (const [key, name] of visible) {
        this.missCounts.set(key, 0);
        const existing = this.records.get(key);
        if (!existing) {
          this.records.set(key, {
            name,
            present: true,
            firstJoinedAt: now,
            lastJoinedAt: now,
            lastLeftAt: null,
            rejoinCount: 0,
            leaveCount: 0,
            accumulatedMs: 0,
          });
          changed = true;
        } else if (!existing.present) {
          existing.present = true;
          existing.lastJoinedAt = now;
          existing.rejoinCount += 1;
          changed = true;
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

    exportCsv() {
      const { list } = this.getSummary();
      const rows = [['Participant', 'Status', 'First Joined', 'Last Left', 'Rejoins', 'Leaves', 'Total Duration']];
      for (const r of list) {
        rows.push([
          `"${r.name.replace(/"/g, '""')}"`,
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
