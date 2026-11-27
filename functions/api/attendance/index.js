import {
  errorJson,
  json,
  readJsonBody,
  requireAdmin,
  requireAuth,
  resolveManualOrAutoShift,
} from '../../_lib/db.js';
import {
  getLocalNowParts,
  isValidDateStr,
  sumMergedIntervalsMinutes,
} from '../../_lib/time.js';

export async function onRequestGet(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const { auth, settings } = context.data;
  const tz = settings.timezone || 'UTC';
  const nowParts = getLocalNowParts(tz);
  const url = new URL(context.request.url);

  const defaultFrom = `${nowParts.dateStr.slice(0, 7)}-01`;
  const from = url.searchParams.get('from') || defaultFrom;
  const to = url.searchParams.get('to') || nowParts.dateStr;

  if (!isValidDateStr(from) || !isValidDateStr(to)) {
    return errorJson('Invalid from/to date format (use YYYY-MM-DD)', 400);
  }

  const filterShiftId = url.searchParams.get('shift_id');
  const filterStatus = url.searchParams.get('status');
  let filterUserId = url.searchParams.get('user_id');

  // Users default to their own filter if specified, or can view team duty roster
  const scope = url.searchParams.get('scope') || (auth.role === 'admin' ? 'all' : 'mine');
  if (auth.role === 'user' && scope === 'mine') {
    filterUserId = String(auth.id);
  }

  let sql = `
    SELECT al.*, u.name AS user_name, u.role_title, u.is_active AS user_active,
           sh.color AS shift_color, sh.code AS shift_code
    FROM attendance_logs al
    JOIN users u ON u.id = al.user_id
    LEFT JOIN shifts sh ON sh.id = al.shift_id
    WHERE al.duty_date >= ? AND al.duty_date <= ?
  `;
  const binds = [from, to];

  if (filterUserId) {
    sql += ' AND al.user_id = ?';
    binds.push(Number(filterUserId));
  }
  if (filterShiftId) {
    sql += ' AND al.shift_id = ?';
    binds.push(Number(filterShiftId));
  }
  if (filterStatus) {
    sql += ' AND al.status = ?';
    binds.push(filterStatus);
  }

  sql += ' ORDER BY al.duty_date DESC, al.clock_in_at DESC, al.id DESC';

  const [logsRes, shiftsRes, schedOffRes] = await Promise.all([
    context.env.DB.prepare(sql).bind(...binds).all(),
    context.env.DB.prepare(
      'SELECT id, name, code, start_time, end_time, color, is_active FROM shifts ORDER BY sort_order ASC, start_time ASC, id ASC'
    ).all(),
    context.env.DB.prepare(
      `SELECT user_id, COUNT(*) AS off_days
       FROM schedules
       WHERE schedule_date >= ? AND schedule_date <= ? AND entry_type = 'off'
       ${filterUserId ? 'AND user_id = ?' : ''}
       GROUP BY user_id`
    )
      .bind(...(filterUserId ? [from, to, Number(filterUserId)] : [from, to]))
      .all(),
  ]);

  const logs = logsRes.results || [];
  const shifts = shiftsRes.results || [];
  const offDaysByUser = new Map(
    (schedOffRes.results || []).map((r) => [Number(r.user_id), Number(r.off_days)])
  );

  // Build counters (user x shift breakdown, per-shift totals, and date+shift duty roster)
  const userCounterMap = new Map();
  const shiftCounterMap = new Map();
  const dutyByDateMap = new Map();

  for (const sh of shifts) {
    shiftCounterMap.set(String(sh.id), {
      shift_id: sh.id,
      shift_name: sh.name,
      shift_code: sh.code,
      shift_time: `${sh.start_time} - ${sh.end_time}`,
      shift_color: sh.color,
      duty_count: 0,
      total_minutes: 0,
      unique_users: new Set(),
    });
  }

  const userIntervalsMap = new Map();
  let onTimeCount = 0;
  let lateCount = 0;
  let activeCount = 0;

  for (const log of logs) {
    const mins = Number(log.duration_minutes || 0);
    if (log.status === 'on_time') onTimeCount += 1;
    if (log.status === 'late') lateCount += 1;
    if (!log.clock_out_at) activeCount += 1;

    if (log.status !== 'absent' && log.clock_out_at) {
      const startMs = Date.parse(log.clock_in_at);
      const endMs = Date.parse(log.clock_out_at);
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
        if (!userIntervalsMap.has(log.user_id)) {
          userIntervalsMap.set(log.user_id, []);
        }
        userIntervalsMap.get(log.user_id).push([startMs, endMs]);
      }
    }

    const shiftKey = log.shift_id ? String(log.shift_id) : `snap:${log.shift_name_snapshot}`;
    const shiftLabel = log.shift_name_snapshot || 'Unassigned';

    // Per-user counter
    if (!userCounterMap.has(log.user_id)) {
      userCounterMap.set(log.user_id, {
        user_id: log.user_id,
        user_name: log.user_name,
        role_title: log.role_title,
        total_duties: 0,
        total_minutes: 0,
        on_time_count: 0,
        late_count: 0,
        manual_count: 0,
        absent_count: 0,
        off_days_scheduled: offDaysByUser.get(Number(log.user_id)) || 0,
        by_shift: {},
      });
    }
    const uc = userCounterMap.get(log.user_id);
    if (log.status !== 'absent') {
      uc.total_duties += 1;
    }
    if (log.status === 'on_time') uc.on_time_count += 1;
    else if (log.status === 'late') uc.late_count += 1;
    else if (log.status === 'manual') uc.manual_count += 1;
    else if (log.status === 'absent') uc.absent_count += 1;

    if (!uc.by_shift[shiftKey]) {
      uc.by_shift[shiftKey] = {
        shift_id: log.shift_id,
        shift_name: shiftLabel,
        shift_color: log.shift_color || '#64748b',
        count: 0,
        minutes: 0,
      };
    }
    if (log.status !== 'absent') {
      uc.by_shift[shiftKey].count += 1;
      uc.by_shift[shiftKey].minutes += mins;
    }

    // Per-shift counter
    if (!shiftCounterMap.has(shiftKey)) {
      shiftCounterMap.set(shiftKey, {
        shift_id: log.shift_id,
        shift_name: shiftLabel,
        shift_code: log.shift_code || '',
        shift_time: log.shift_time_snapshot || '',
        shift_color: log.shift_color || '#64748b',
        duty_count: 0,
        total_minutes: 0,
        unique_users: new Set(),
      });
    }
    const sc = shiftCounterMap.get(shiftKey);
    if (log.status !== 'absent') {
      sc.duty_count += 1;
      sc.total_minutes += mins;
      sc.unique_users.add(log.user_id);
    }

    // Duty by date -> shift ("when who was in duty")
    if (!dutyByDateMap.has(log.duty_date)) {
      dutyByDateMap.set(log.duty_date, new Map());
    }
    const dateShifts = dutyByDateMap.get(log.duty_date);
    if (!dateShifts.has(shiftKey)) {
      dateShifts.set(shiftKey, {
        shift_id: log.shift_id,
        shift_name: shiftLabel,
        shift_time: log.shift_time_snapshot || '',
        shift_color: log.shift_color || '#64748b',
        staff: [],
      });
    }
    dateShifts.get(shiftKey).staff.push({
      log_id: log.id,
      user_id: log.user_id,
      user_name: log.user_name,
      clock_in_at: log.clock_in_at,
      clock_out_at: log.clock_out_at,
      duration_minutes: log.duration_minutes,
      status: log.status,
    });
  }

  let totalMinutes = 0;
  for (const uc of userCounterMap.values()) {
    const mergedMins = sumMergedIntervalsMinutes(userIntervalsMap.get(uc.user_id) || []);
    uc.total_minutes = mergedMins;
    totalMinutes += mergedMins;
  }

  const userCounters = Array.from(userCounterMap.values()).sort((a, b) =>
    a.user_name.localeCompare(b.user_name)
  );
  const shiftCounters = Array.from(shiftCounterMap.values()).map((s) => ({
    ...s,
    unique_users_count: s.unique_users.size,
    unique_users: undefined,
  }));

  const dutyByDate = Array.from(dutyByDateMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([duty_date, shiftMap]) => ({
      duty_date,
      shifts: Array.from(shiftMap.values()),
    }));

  return json({
    ok: true,
    range: { from, to },
    summary: {
      total_logs: logs.length,
      total_minutes: totalMinutes,
      on_time_count: onTimeCount,
      late_count: lateCount,
      active_now_count: activeCount,
    },
    user_counters: userCounters,
    shift_counters: shiftCounters,
    duty_by_date: dutyByDate,
    logs,
  });
}

export async function onRequestPost(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const userId = Number(body.user_id);
  const shiftId = body.shift_id ? Number(body.shift_id) : null;
  const dutyDate = body.duty_date;
  const clockInAt = body.clock_in_at;
  const clockOutAt = body.clock_out_at || null;
  const status = ['on_time', 'late', 'manual', 'absent'].includes(body.status)
    ? body.status
    : 'on_time';
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 250) : '';

  if (!Number.isInteger(userId) || userId <= 0) {
    return errorJson('Valid user_id is required', 400);
  }
  if (!isValidDateStr(dutyDate)) {
    return errorJson('Valid duty_date (YYYY-MM-DD) is required', 400);
  }
  if (!clockInAt || Number.isNaN(Date.parse(clockInAt))) {
    return errorJson('Valid clock_in_at ISO timestamp is required', 400);
  }
  if (clockOutAt && Number.isNaN(Date.parse(clockOutAt))) {
    return errorJson('Invalid clock_out_at timestamp', 400);
  }

  const user = await context.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(userId)
    .first();
  if (!user) return errorJson('User not found', 404);

  const tz = context.data.settings.timezone || 'UTC';
  const resolved = await resolveManualOrAutoShift(
    context.env.DB,
    tz,
    userId,
    shiftId,
    new Date(clockInAt)
  );

  let durationMinutes = null;
  if (clockOutAt) {
    const diff = Date.parse(clockOutAt) - Date.parse(clockInAt);
    if (diff < 0) return errorJson('Clock out time cannot be before clock in time', 400);
    durationMinutes = Math.round(diff / 60000);
  }

  const nowIso = new Date().toISOString();
  const clockInIso = new Date(clockInAt).toISOString();

  // If creating an open entry (no clock_out_at), close any earlier open entry for this user at clockInIso
  if (!clockOutAt) {
    const openPrev = await context.env.DB.prepare(
      'SELECT id, clock_in_at FROM attendance_logs WHERE user_id = ? AND clock_out_at IS NULL ORDER BY clock_in_at DESC LIMIT 1'
    )
      .bind(userId)
      .first();

    if (openPrev) {
      const prevInMs = Date.parse(openPrev.clock_in_at);
      const newInMs = Date.parse(clockInIso);
      if (Number.isFinite(prevInMs) && newInMs > prevInMs) {
        const prevMins = Math.round((newInMs - prevInMs) / 60000);
        await context.env.DB.prepare(
          'UPDATE attendance_logs SET clock_out_at = ?, duration_minutes = ?, updated_at = ? WHERE id = ?'
        )
          .bind(clockInIso, prevMins, nowIso, openPrev.id)
          .run();
      }
    }
  }

  const res = await context.env.DB.prepare(
    `INSERT INTO attendance_logs (
       user_id, shift_id, shift_name_snapshot, shift_time_snapshot,
       auto_selected_shift_id, duty_date, clock_in_at, clock_out_at,
       duration_minutes, status, notes, created_by_role, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?)`
  )
    .bind(
      userId,
      resolved.shiftId,
      resolved.shiftName,
      resolved.shiftTime,
      resolved.autoSelectedShiftId,
      dutyDate,
      clockInIso,
      clockOutAt ? new Date(clockOutAt).toISOString() : null,
      durationMinutes,
      status,
      notes,
      nowIso,
      nowIso
    )
    .run();

  const created = await context.env.DB.prepare(
    `SELECT al.*, u.name AS user_name, sh.color AS shift_color
     FROM attendance_logs al
     JOIN users u ON u.id = al.user_id
     LEFT JOIN shifts sh ON sh.id = al.shift_id
     WHERE al.id = ?`
  )
    .bind(res.meta.last_row_id)
    .first();

  return json({ ok: true, log: created }, 201);
}
