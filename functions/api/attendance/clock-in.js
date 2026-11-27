import { errorJson, json, readJsonBody, requireAuth } from '../../_lib/db.js';
import { triggerAttendanceWhatsApp } from '../../_lib/notify.js';
import {
  addDays,
  autoSelectShift,
  evaluateShiftTiming,
  getLocalNowParts,
  getShiftScheduledEndMs,
} from '../../_lib/time.js';

export async function onRequestPost(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const { auth, settings } = context.data;
  const body = (await readJsonBody(context.request)) || {};

  const targetUserId =
    auth.role === 'user' ? auth.id : Number(body.user_id || 0);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    return errorJson('Valid user_id is required', 400);
  }

  const user = await context.env.DB.prepare(
    'SELECT id, name, role_title, is_active FROM users WHERE id = ?'
  )
    .bind(targetUserId)
    .first();
  if (!user) return errorJson('User not found', 404);
  if (Number(user.is_active) !== 1) {
    return errorJson('Cannot clock in an inactive user', 403);
  }

  const existingOpen = await context.env.DB.prepare(
    'SELECT * FROM attendance_logs WHERE user_id = ? AND clock_out_at IS NULL ORDER BY clock_in_at DESC LIMIT 1'
  )
    .bind(targetUserId)
    .first();

  const switchShift = Boolean(body.switch_shift);
  if (existingOpen && !switchShift) {
    return errorJson(
      `${user.name} is already clocked in (${existingOpen.shift_name_snapshot}). Clock out first or switch shift.`,
      409
    );
  }

  const { results: activeShifts } = await context.env.DB.prepare(
    'SELECT * FROM shifts WHERE is_active = 1 ORDER BY sort_order ASC, start_time ASC, id ASC'
  ).all();

  if (!activeShifts || activeShifts.length === 0) {
    return errorJson(
      'No active shifts exist. Ask Admin to create shifts before clocking in.',
      400
    );
  }

  const tz = settings.timezone || 'UTC';
  const nowDate = new Date();
  const nowParts = getLocalNowParts(tz, nowDate);
  const todayStr = nowParts.dateStr;
  const yesterdayStr = addDays(todayStr, -1);
  const tomorrowStr = addDays(todayStr, 1);

  const { results: schedRows } = await context.env.DB.prepare(
    'SELECT schedule_date, entry_type, shift_id FROM schedules WHERE user_id = ? AND schedule_date IN (?, ?, ?)'
  )
    .bind(targetUserId, yesterdayStr, todayStr, tomorrowStr)
    .all();

  const scheduledByDate = {};
  for (const r of schedRows || []) {
    scheduledByDate[r.schedule_date] = r;
  }

  const auto = autoSelectShift(activeShifts, tz, nowDate, scheduledByDate);
  const autoShiftId = auto?.shift?.id || null;

  let chosenShift = auto?.shift || null;
  let dutyDate = auto?.dutyDate || todayStr;
  let status = auto?.isLate ? 'late' : 'on_time';

  if (body.shift_id !== undefined && body.shift_id !== null && body.shift_id !== '') {
    const requestedShiftId = Number(body.shift_id);
    const requestedShift = activeShifts.find((s) => Number(s.id) === requestedShiftId);
    if (!requestedShift) {
      return errorJson('Selected shift is not active or does not exist', 404);
    }

    if (
      auth.role === 'user' &&
      settings.allow_manual_shift_override !== '1' &&
      requestedShiftId !== autoShiftId
    ) {
      return errorJson('Manual shift override is disabled by admin', 403);
    }

    chosenShift = requestedShift;
    const evalRes = evaluateShiftTiming(chosenShift, tz, nowDate);
    dutyDate = evalRes.dutyDate;
    status = evalRes.status;
  }

  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 250) : '';
  const nowIso = nowDate.toISOString();
  let newClockInDate = nowDate;
  let switchedPrevDuration = null;

  // If switching directly from an active earlier shift, close the earlier shift cleanly
  // at its scheduled end (if already passed) or now, and start the new shift from that exact moment.
  if (existingOpen && switchShift) {
    const prevInMs = Date.parse(existingOpen.clock_in_at);
    let handoverMs = nowDate.getTime();

    if (existingOpen.shift_id) {
      const prevShift = activeShifts.find(
        (s) => Number(s.id) === Number(existingOpen.shift_id)
      );
      if (prevShift) {
        const schedEndMs = getShiftScheduledEndMs(prevShift, existingOpen.duty_date, tz);
        if (
          Number.isFinite(schedEndMs) &&
          schedEndMs > prevInMs &&
          schedEndMs <= nowDate.getTime()
        ) {
          handoverMs = schedEndMs;
        }
      }
    }

    const handoverIso = new Date(handoverMs).toISOString();
    const prevDurationMin = Number.isFinite(prevInMs)
      ? Math.max(0, Math.round((handoverMs - prevInMs) / 60000))
      : 0;
    switchedPrevDuration = prevDurationMin;

    await context.env.DB.prepare(
      'UPDATE attendance_logs SET clock_out_at = ?, duration_minutes = ?, updated_at = ? WHERE id = ?'
    )
      .bind(handoverIso, prevDurationMin, nowIso, existingOpen.id)
      .run();

    newClockInDate = new Date(handoverMs);
    const evalNew = evaluateShiftTiming(chosenShift, tz, newClockInDate);
    dutyDate = evalNew.dutyDate;
    status = evalNew.status;
  }

  const newClockInIso = newClockInDate.toISOString();
  const shiftTimeSnapshot = `${chosenShift.start_time} - ${chosenShift.end_time}`;

  const res = await context.env.DB.prepare(
    `INSERT INTO attendance_logs (
       user_id, shift_id, shift_name_snapshot, shift_time_snapshot,
       auto_selected_shift_id, duty_date, clock_in_at, clock_out_at,
       duration_minutes, status, notes, created_by_role, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`
  )
    .bind(
      targetUserId,
      chosenShift.id,
      chosenShift.name,
      shiftTimeSnapshot,
      autoShiftId,
      dutyDate,
      newClockInIso,
      status,
      notes,
      auth.role,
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

  triggerAttendanceWhatsApp(
    context,
    existingOpen && switchShift ? 'switch_shift' : 'clock_in',
    {
      user_name: created?.user_name || user.name,
      shift_name: chosenShift.name,
      shift_time: shiftTimeSnapshot,
      duty_date: dutyDate,
      clock_in_at: newClockInIso,
      notes,
      prev_shift_name: existingOpen?.shift_name_snapshot || '',
      prev_duration_minutes: switchedPrevDuration,
    }
  );

  return json({ ok: true, log: created }, 201);
}
