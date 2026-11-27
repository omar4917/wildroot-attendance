import { errorJson, json, readJsonBody, requireAuth } from '../../_lib/db.js';
import {
  addDays,
  autoSelectShift,
  evaluateShiftTiming,
  getLocalNowParts,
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
    'SELECT id, shift_name_snapshot, clock_in_at FROM attendance_logs WHERE user_id = ? AND clock_out_at IS NULL LIMIT 1'
  )
    .bind(targetUserId)
    .first();
  if (existingOpen) {
    return errorJson(
      `${user.name} is already clocked in (${existingOpen.shift_name_snapshot}). Clock out first.`,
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
      nowIso,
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

  return json({ ok: true, log: created }, 201);
}
