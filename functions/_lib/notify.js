export function getWhatsAppConfig(settings = {}) {
  return {
    enabled: settings.wa_enabled === '1',
    provider: settings.wa_provider || 'green_api',
    api_url: settings.wa_api_url || '',
    instance_id: settings.wa_instance_id || '',
    api_token: settings.wa_api_token || '',
    group_id: settings.wa_group_id || '',
    notify_clock_in: settings.wa_notify_clock_in !== '0',
    notify_clock_out: settings.wa_notify_clock_out !== '0',
  };
}

function format12Time(isoStr, timezone = 'UTC') {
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

function formatHHMM12(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return hhmm || '';
  let h = Number(m[1]);
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m[2]} ${suffix}`;
}

function formatRange12(rangeStr) {
  if (!rangeStr) return '';
  const parts = String(rangeStr).split(/\s*[-–]\s*/);
  if (parts.length === 2) {
    return `${formatHHMM12(parts[0])} – ${formatHHMM12(parts[1])}`;
  }
  return formatHHMM12(rangeStr);
}

function formatDur(minutes) {
  if (minutes === null || minutes === undefined) return '—';
  const m = Math.max(0, Math.round(Number(minutes)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h === 0 ? `${rem}m` : `${h}h ${String(rem).padStart(2, '0')}m`;
}

function normalizeGroupId(raw) {
  const val = (raw || '').trim();
  if (!val) return '';
  if (val.includes('@')) return val;
  return `${val}@g.us`;
}

export function buildAttendanceMessage(eventType, settings, payload) {
  const siteName = settings.site_name || 'WildRoot Attendance';
  const tz = settings.timezone || 'UTC';
  const shiftRange = formatRange12(payload.shift_time || '');
  const shiftLine = shiftRange
    ? `${payload.shift_name} (${shiftRange})`
    : payload.shift_name || 'Shift';
  const noteLine = payload.notes ? `\nNote: ${payload.notes}` : '';

  if (eventType === 'switch_shift') {
    return (
      `🔄 *Shift Handover* — ${siteName}\n` +
      `Staff: *${payload.user_name}*\n` +
      `Closed: ${payload.prev_shift_name} (${formatDur(payload.prev_duration_minutes)})\n` +
      `Started: ${shiftLine}\n` +
      `Time: ${format12Time(payload.clock_in_at, tz)} (${payload.duty_date})` +
      noteLine
    );
  }

  if (eventType === 'clock_out') {
    return (
      `🏁 *Clock Out* — ${siteName}\n` +
      `Staff: *${payload.user_name}*\n` +
      `Shift: ${shiftLine}\n` +
      `In: ${format12Time(payload.clock_in_at, tz)} → Out: ${format12Time(
        payload.clock_out_at,
        tz
      )}\n` +
      `Duration: *${formatDur(payload.duration_minutes)}* (${payload.duty_date})` +
      noteLine
    );
  }

  return (
    `✅ *Clock In* — ${siteName}\n` +
    `Staff: *${payload.user_name}*\n` +
    `Shift: ${shiftLine}\n` +
    `Time: ${format12Time(payload.clock_in_at, tz)} (${payload.duty_date})` +
    noteLine
  );
}

export async function sendWhatsAppMessage(config, text, metadata = {}) {
  const provider = config.provider || 'green_api';

  if (provider === 'green_api') {
    const instanceId = (config.instance_id || '').trim();
    const token = (config.api_token || '').trim();
    const chatId = normalizeGroupId(config.group_id);
    if (!instanceId || !token || !chatId) {
      throw new Error('Green API requires Instance ID, API Token, and Group ID');
    }
    const base = (config.api_url || 'https://api.green-api.com').replace(/\/+$/, '');
    const url = `${base}/waInstance${encodeURIComponent(
      instanceId
    )}/sendMessage/${encodeURIComponent(token)}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId, message: text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || data?.error || `Green API error (${res.status})`);
    }
    return data;
  }

  if (provider === 'ultramsg') {
    const instanceId = (config.instance_id || '').trim();
    const token = (config.api_token || '').trim();
    const to = normalizeGroupId(config.group_id);
    if (!instanceId || !token || !to) {
      throw new Error('UltraMsg requires Instance ID, Token, and Group ID');
    }
    const url = `https://api.ultramsg.com/${encodeURIComponent(instanceId)}/messages/chat`;
    const params = new URLSearchParams({ token, to, body: text });

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
      throw new Error(data?.error || `UltraMsg error (${res.status})`);
    }
    return data;
  }

  if (provider === 'webhook') {
    const webhookUrl = (config.api_url || '').trim();
    if (!webhookUrl) {
      throw new Error('Webhook URL is required');
    }
    const headers = { 'Content-Type': 'application/json' };
    if (config.api_token) {
      headers.Authorization = `Bearer ${config.api_token.trim()}`;
    }
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        text,
        message: text,
        group_id: config.group_id || '',
        ...metadata,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Webhook returned ${res.status}: ${txt.slice(0, 150)}`);
    }
    return { sent: true };
  }

  throw new Error(`Unsupported WhatsApp provider: ${provider}`);
}

export async function fetchWhatsAppGroups(config) {
  const provider = config.provider || 'green_api';

  if (provider === 'green_api') {
    const instanceId = (config.instance_id || '').trim();
    const token = (config.api_token || '').trim();
    if (!instanceId || !token) {
      throw new Error('Enter your Green API Instance ID and API Token first');
    }
    const base = (config.api_url || 'https://api.green-api.com').replace(/\/+$/, '');
    const url = `${base}/waInstance${encodeURIComponent(
      instanceId
    )}/getChats/${encodeURIComponent(token)}`;
    const res = await fetch(url);
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data)) {
      throw new Error(data?.message || `Failed to fetch Green API chats (${res.status})`);
    }
    return data
      .filter((c) => typeof c?.id === 'string' && c.id.endsWith('@g.us'))
      .map((c) => ({
        id: c.id,
        name: c.name || c.id,
      }));
  }

  if (provider === 'ultramsg') {
    const instanceId = (config.instance_id || '').trim();
    const token = (config.api_token || '').trim();
    if (!instanceId || !token) {
      throw new Error('Enter your UltraMsg Instance ID and Token first');
    }
    const url = `https://api.ultramsg.com/${encodeURIComponent(
      instanceId
    )}/groups?token=${encodeURIComponent(token)}`;
    const res = await fetch(url);
    const data = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(data)) {
      throw new Error(data?.error || `Failed to fetch UltraMsg groups (${res.status})`);
    }
    return data.map((g) => ({
      id: g.id,
      name: g.name || g.id,
    }));
  }

  throw new Error('Group fetching is supported for Green API and UltraMsg');
}

export function triggerAttendanceWhatsApp(context, eventType, payload) {
  const settings = context.data.settings || {};
  const config = getWhatsAppConfig(settings);
  if (!config.enabled) return;

  if (
    (eventType === 'clock_in' || eventType === 'switch_shift') &&
    !config.notify_clock_in
  ) {
    return;
  }
  if (eventType === 'clock_out' && !config.notify_clock_out) {
    return;
  }

  const text = buildAttendanceMessage(eventType, settings, payload);
  const task = sendWhatsAppMessage(config, text, { event: eventType, ...payload }).catch(
    (err) => {
      console.error('WhatsApp notification failed:', err?.message || err);
    }
  );

  if (typeof context.waitUntil === 'function') {
    context.waitUntil(task);
  }
}
