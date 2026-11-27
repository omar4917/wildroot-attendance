export function isValidTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalNowParts(timezone = 'UTC', date = new Date()) {
  const tz = isValidTimeZone(timezone) ? timezone : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const timeStr = `${parts.hour}:${parts.minute}`;
  const timeWithSec = `${parts.hour}:${parts.minute}:${parts.second}`;

  const [y, m, d] = dateStr.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0 = Sun..6 = Sat

  return {
    timezone: tz,
    dateStr,
    timeStr,
    timeWithSec,
    hour,
    minute,
    second,
    minutesOfDay: hour * 60 + minute,
    year: y,
    month: m,
    day: d,
    weekday,
    isoUtc: date.toISOString(),
  };
}

export function addDays(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getMonthBounds(monthStr) {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr || '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startDate = `${match[1]}-${match[2]}-01`;
  const endDate = `${match[1]}-${match[2]}-${String(daysInMonth).padStart(2, '0')}`;
  return { year, month, daysInMonth, monthStr, startDate, endDate };
}

export function parseHHMM(hhmm) {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function isValidDateStr(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

/**
 * Automatically selects the appropriate shift for the given timestamp & timezone.
 * Supports overnight shifts (e.g. 22:00-06:00 or 16:00-00:00) and early check-in windows.
 *
 * @param {Array} shifts - Active shift rows
 * @param {string} timezone - IANA timezone
 * @param {Date} nowDate - Current Date
 * @param {Object} scheduledByDate - Optional map { "YYYY-MM-DD": { entry_type, shift_id } }
 * @returns {Object|null}
 */
export function autoSelectShift(shifts, timezone, nowDate = new Date(), scheduledByDate = {}) {
  const activeShifts = (shifts || []).filter((s) => Number(s.is_active) === 1);
  if (activeShifts.length === 0) return null;

  const now = getLocalNowParts(timezone, nowDate);
  const nowMin = now.minutesOfDay;
  const todayStr = now.dateStr;
  const yesterdayStr = addDays(todayStr, -1);
  const tomorrowStr = addDays(todayStr, 1);

  const candidates = [];

  for (const shift of activeShifts) {
    const startMin = parseHHMM(shift.start_time);
    const endMin = parseHHMM(shift.end_time);
    if (startMin === null || endMin === null) continue;

    const early = Math.max(0, Number(shift.early_minutes ?? 60));
    const grace = Math.max(0, Number(shift.grace_minutes ?? 15));
    const isOvernight = endMin <= startMin;
    const durationMin = isOvernight ? 1440 - startMin + endMin : endMin - startMin;

    // 1. Today's instance
    candidates.push({
      shift,
      dutyDate: todayStr,
      coreStart: startMin,
      coreEnd: startMin + durationMin,
      windowStart: startMin - early,
      grace,
    });

    // 2. Yesterday's instance (if overnight so it extends into today)
    if (isOvernight) {
      candidates.push({
        shift,
        dutyDate: yesterdayStr,
        coreStart: startMin - 1440,
        coreEnd: startMin - 1440 + durationMin,
        windowStart: startMin - 1440 - early,
        grace,
      });
    }

    // 3. Tomorrow's instance (if early check-in window begins before midnight today)
    if (startMin - early < 0) {
      candidates.push({
        shift,
        dutyDate: tomorrowStr,
        coreStart: startMin + 1440,
        coreEnd: startMin + 1440 + durationMin,
        windowStart: startMin + 1440 - early,
        grace,
      });
    }
  }

  const isScheduledMatch = (inst) => {
    const sched = scheduledByDate?.[inst.dutyDate];
    return sched && sched.entry_type === 'shift' && Number(sched.shift_id) === Number(inst.shift.id);
  };

  // Priority 1: Core shift window [coreStart, coreEnd)
  const coreMatches = candidates.filter((c) => nowMin >= c.coreStart && nowMin < c.coreEnd);
  if (coreMatches.length > 0) {
    coreMatches.sort((a, b) => {
      const aSched = isScheduledMatch(a) ? 1 : 0;
      const bSched = isScheduledMatch(b) ? 1 : 0;
      if (aSched !== bSched) return bSched - aSched;
      // Prefer most recently started shift
      return b.coreStart - a.coreStart;
    });
    const chosen = coreMatches[0];
    return {
      shift: chosen.shift,
      dutyDate: chosen.dutyDate,
      reason: isScheduledMatch(chosen) ? 'scheduled_active' : 'active_window',
      isLate: nowMin > chosen.coreStart + chosen.grace,
      minutesLate: Math.max(0, nowMin - chosen.coreStart),
    };
  }

  // Priority 2: Early check-in window [windowStart, coreStart)
  const earlyMatches = candidates.filter((c) => nowMin >= c.windowStart && nowMin < c.coreStart);
  if (earlyMatches.length > 0) {
    earlyMatches.sort((a, b) => {
      const aSched = isScheduledMatch(a) ? 1 : 0;
      const bSched = isScheduledMatch(b) ? 1 : 0;
      if (aSched !== bSched) return bSched - aSched;
      return a.coreStart - b.coreStart;
    });
    const chosen = earlyMatches[0];
    return {
      shift: chosen.shift,
      dutyDate: chosen.dutyDate,
      reason: isScheduledMatch(chosen) ? 'scheduled_early' : 'early_window',
      isLate: false,
      minutesLate: 0,
    };
  }

  // Priority 3: Today's scheduled shift fallback
  const todaySched = scheduledByDate?.[todayStr];
  if (todaySched && todaySched.entry_type === 'shift' && todaySched.shift_id) {
    const schedShift = activeShifts.find((s) => Number(s.id) === Number(todaySched.shift_id));
    if (schedShift) {
      const startMin = parseHHMM(schedShift.start_time);
      const grace = Math.max(0, Number(schedShift.grace_minutes ?? 15));
      return {
        shift: schedShift,
        dutyDate: todayStr,
        reason: 'scheduled_fallback',
        isLate: startMin !== null && nowMin > startMin + grace,
        minutesLate: startMin !== null ? Math.max(0, nowMin - startMin) : 0,
      };
    }
  }

  // Priority 4: Nearest upcoming shift
  const upcoming = candidates
    .filter((c) => c.coreStart >= nowMin)
    .sort((a, b) => a.coreStart - b.coreStart);
  const chosen = upcoming[0] || candidates[0];
  return {
    shift: chosen.shift,
    dutyDate: chosen.dutyDate,
    reason: 'nearest_upcoming',
    isLate: false,
    minutesLate: 0,
  };
}

export function evaluateShiftTiming(shift, timezone, clockInDate = new Date()) {
  const now = getLocalNowParts(timezone, clockInDate);
  const nowMin = now.minutesOfDay;
  const startMin = parseHHMM(shift.start_time) ?? 0;
  const endMin = parseHHMM(shift.end_time) ?? 0;
  const grace = Math.max(0, Number(shift.grace_minutes ?? 15));
  const early = Math.max(0, Number(shift.early_minutes ?? 60));
  const isOvernight = endMin <= startMin;

  let dutyDate = now.dateStr;
  let relStart = startMin;

  if (isOvernight && nowMin < endMin) {
    dutyDate = addDays(now.dateStr, -1);
    relStart = startMin - 1440;
  } else if (startMin - early < 0 && nowMin >= 1440 + startMin - early) {
    dutyDate = addDays(now.dateStr, 1);
    relStart = startMin + 1440;
  }

  const isLate = nowMin > relStart + grace;
  return {
    dutyDate,
    status: isLate ? 'late' : 'on_time',
  };
}

export function localDateTimeToUtcMs(dateStr, hhmm, timezone = 'UTC') {
  if (!isValidDateStr(dateStr) || parseHHMM(hhmm) === null) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const tz = isValidTimeZone(timezone) ? timezone : 'UTC';
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0);

  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = {};
  for (const p of fmt.formatToParts(new Date(utcGuess))) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const tzAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    0
  );
  return utcGuess - (tzAsUtc - utcGuess);
}

export function getShiftScheduledEndMs(shift, dutyDateStr, timezone = 'UTC') {
  if (!shift || !dutyDateStr) return null;
  const startMin = parseHHMM(shift.start_time);
  const endMin = parseHHMM(shift.end_time);
  if (startMin === null || endMin === null) return null;
  const endDateStr = endMin <= startMin ? addDays(dutyDateStr, 1) : dutyDateStr;
  return localDateTimeToUtcMs(endDateStr, shift.end_time, timezone);
}

export function sumMergedIntervalsMinutes(intervals) {
  if (!intervals || intervals.length === 0) return 0;
  const valid = intervals.filter(
    ([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e >= s
  );
  if (valid.length === 0) return 0;

  valid.sort((a, b) => a[0] - b[0]);
  let totalMs = 0;
  let [curStart, curEnd] = valid[0];
  for (let i = 1; i < valid.length; i++) {
    const [s, e] = valid[i];
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      totalMs += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  totalMs += curEnd - curStart;
  return Math.round(totalMs / 60000);
}
