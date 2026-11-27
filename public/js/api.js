export async function apiRequest(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { ok: false, error: `Unexpected server response (${res.status})` };
  }

  if (!res.ok || data?.ok === false) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const apiGet = (path) => apiRequest(path, { method: 'GET' });
export const apiPost = (path, body) =>
  apiRequest(path, { method: 'POST', body: JSON.stringify(body || {}) });
export const apiPut = (path, body) =>
  apiRequest(path, { method: 'PUT', body: JSON.stringify(body || {}) });
export const apiDelete = (path) => apiRequest(path, { method: 'DELETE' });

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

export function openModal(title, htmlContent, onMount) {
  const backdrop = document.getElementById('modal-root');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const closeBtn = document.getElementById('modal-close');

  titleEl.textContent = title;
  bodyEl.innerHTML = htmlContent;
  backdrop.classList.remove('hidden');

  const close = () => {
    backdrop.classList.add('hidden');
    bodyEl.innerHTML = '';
  };

  closeBtn.onclick = close;
  backdrop.onclick = (e) => {
    if (e.target === backdrop) close();
  };

  if (typeof onMount === 'function') {
    onMount(bodyEl, close);
  }
  return close;
}

export function formatDuration(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  const m = Math.max(0, Math.round(Number(minutes)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  return `${h}h ${String(rem).padStart(2, '0')}m`;
}

export function formatHHMM12(hhmm) {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return hhmm || '';
  let h = Number(match[1]);
  const m = match[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${suffix}`;
}

export function formatShiftRange12(rangeStr) {
  if (!rangeStr) return '';
  const parts = String(rangeStr).split(/\s*[-–]\s*/);
  if (parts.length === 2) {
    return `${formatHHMM12(parts[0])} – ${formatHHMM12(parts[1])}`;
  }
  return formatHHMM12(rangeStr);
}

export function previewAutoShiftClient(shifts, localDateTimeValue) {
  const active = (shifts || []).filter((s) => Number(s.is_active) === 1);
  if (!active.length || !localDateTimeValue) return null;
  const match = /T(\d{2}):(\d{2})$/.exec(localDateTimeValue);
  if (!match) return null;
  const nowMin = Number(match[1]) * 60 + Number(match[2]);

  const toMin = (str) => {
    const m = /^(\d{2}):(\d{2})$/.exec(str || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };

  const candidates = [];
  for (const s of active) {
    const startMin = toMin(s.start_time);
    const endMin = toMin(s.end_time);
    if (startMin === null || endMin === null) continue;
    const early = Math.max(0, Number(s.early_minutes ?? 60));
    const isOvernight = endMin <= startMin;
    const dur = isOvernight ? 1440 - startMin + endMin : endMin - startMin;

    candidates.push({ shift: s, coreStart: startMin, coreEnd: startMin + dur, winStart: startMin - early });
    if (isOvernight) {
      candidates.push({ shift: s, coreStart: startMin - 1440, coreEnd: startMin - 1440 + dur, winStart: startMin - 1440 - early });
    }
    if (startMin - early < 0) {
      candidates.push({ shift: s, coreStart: startMin + 1440, coreEnd: startMin + 1440 + dur, winStart: startMin + 1440 - early });
    }
  }

  const core = candidates
    .filter((c) => nowMin >= c.coreStart && nowMin < c.coreEnd)
    .sort((a, b) => b.coreStart - a.coreStart);
  if (core.length) return core[0].shift;

  const early = candidates
    .filter((c) => nowMin >= c.winStart && nowMin < c.coreStart)
    .sort((a, b) => a.coreStart - b.coreStart);
  if (early.length) return early[0].shift;

  const upcoming = candidates
    .filter((c) => c.coreStart >= nowMin)
    .sort((a, b) => a.coreStart - b.coreStart);
  return (upcoming[0] || candidates[0])?.shift || null;
}

export function formatTimeInZone(isoStr, timezone = 'UTC') {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(dt);
  } catch {
    return dt.toISOString().slice(11, 16);
  }
}

export function getDateStrInZone(isoStr, timezone = 'UTC') {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

export function formatShortDateInZone(isoStr, timezone = 'UTC') {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
    }).format(dt);
  } catch {
    return dt.toISOString().slice(5, 10);
  }
}

export function formatDateTimeInputInZone(isoStr, timezone = 'UTC') {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = {};
    for (const p of fmt.formatToParts(dt)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  } catch {
    return dt.toISOString().slice(0, 16);
  }
}

export function getNowPartsClient(timezone = 'UTC', date = new Date()) {
  try {
    const dateFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const dateStr = dateFmt.format(date);
    const timeWithSec = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date);
    const niceDate = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date);
    return { dateStr, timeWithSec, niceDate };
  } catch {
    return {
      dateStr: date.toISOString().slice(0, 10),
      timeWithSec: date.toISOString().slice(11, 19),
      niceDate: date.toDateString(),
    };
  }
}

/**
 * Convert a local datetime string ("YYYY-MM-DDTHH:MM") in the site timezone to ISO UTC string.
 */
export function localInputToIsoUtc(localValue, timezone = 'UTC') {
  if (!localValue) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(localValue);
  if (!match) return null;
  const [, y, m, d, hh, mm] = match.map(Number);

  // Initial UTC guess
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0);
  // Compare formatted parts in target timezone to find offset
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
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
  const offsetMs = tzAsUtc - utcGuess;
  return new Date(utcGuess - offsetMs).toISOString();
}

export function statusBadgeHtml(status) {
  const labels = {
    on_time: 'On Time',
    late: 'Late',
    manual: 'Manual',
    absent: 'Absent',
  };
  const label = labels[status] || status;
  return `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(label)}</span>`;
}
