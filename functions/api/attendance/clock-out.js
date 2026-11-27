import { errorJson, json, readJsonBody, requireAuth } from '../../_lib/db.js';
import { triggerAttendanceWhatsApp } from '../../_lib/notify.js';
import { getShiftScheduledEndMs } from '../../_lib/time.js';

export async function onRequestPost(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const { auth, settings } = context.data;
  const tz = settings.timezone || 'UTC';
  const body = (await readJsonBody(context.request)) || {};

  let openLog = null;

  if (auth.role === 'admin' && body.log_id) {
    openLog = await context.env.DB.prepare(
      'SELECT * FROM attendance_logs WHERE id = ? AND clock_out_at IS NULL'
    )
      .bind(Number(body.log_id))
      .first();
  } else {
    const targetUserId =
      auth.role === 'user' ? auth.id : Number(body.user_id || 0);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return errorJson('Valid user_id or log_id is required', 400);
    }
    openLog = await context.env.DB.prepare(
      'SELECT * FROM attendance_logs WHERE user_id = ? AND clock_out_at IS NULL ORDER BY clock_in_at DESC LIMIT 1'
    )
      .bind(targetUserId)
      .first();
  }

  if (!openLog) {
    return errorJson('No active clock-in session found to clock out', 404);
  }

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const clockInMs = Date.parse(openLog.clock_in_at);
  let effectiveClockOutMs = nowDate.getTime();

  // If a newer attendance log already exists for this user starting after openLog.clock_in_at,
  // cap openLog's clock-out at the next shift's clock-in time so hours are never double-counted.
  const nextLog = await context.env.DB.prepare(
    'SELECT id, clock_in_at FROM attendance_logs WHERE user_id = ? AND id != ? AND clock_in_at > ? ORDER BY clock_in_at ASC LIMIT 1'
  )
    .bind(openLog.user_id, openLog.id, openLog.clock_in_at)
    .first();

  if (nextLog) {
    const nextInMs = Date.parse(nextLog.clock_in_at);
    if (Number.isFinite(nextInMs) && nextInMs < effectiveClockOutMs) {
      effectiveClockOutMs = nextInMs;
    }
  } else {
    // If another open log exists with the exact same clock_in_at, cap an earlier shift at its scheduled end
    const siblingOpen = await context.env.DB.prepare(
      'SELECT id FROM attendance_logs WHERE user_id = ? AND id != ? AND clock_out_at IS NULL AND clock_in_at = ? LIMIT 1'
    )
      .bind(openLog.user_id, openLog.id, openLog.clock_in_at)
      .first();

    if (siblingOpen && openLog.shift_id) {
      const sh = await context.env.DB.prepare('SELECT * FROM shifts WHERE id = ?')
        .bind(openLog.shift_id)
        .first();
      if (sh) {
        const schedEndMs = getShiftScheduledEndMs(sh, openLog.duty_date, tz);
        if (
          Number.isFinite(schedEndMs) &&
          schedEndMs > clockInMs &&
          schedEndMs < effectiveClockOutMs
        ) {
          effectiveClockOutMs = schedEndMs;
        }
      }
    }
  }

  const clockOutIso = new Date(effectiveClockOutMs).toISOString();
  const durationMinutes = Number.isFinite(clockInMs)
    ? Math.max(0, Math.round((effectiveClockOutMs - clockInMs) / 60000))
    : 0;

  const nextNotes =
    typeof body.notes === 'string' && body.notes.trim()
      ? openLog.notes
        ? `${openLog.notes} | ${body.notes.trim()}`
        : body.notes.trim()
      : openLog.notes;

  await context.env.DB.prepare(
    'UPDATE attendance_logs SET clock_out_at = ?, duration_minutes = ?, notes = ?, updated_at = ? WHERE id = ?'
  )
    .bind(clockOutIso, durationMinutes, nextNotes.slice(0, 250), nowIso, openLog.id)
    .run();

  const updated = await context.env.DB.prepare(
    `SELECT al.*, u.name AS user_name, sh.color AS shift_color
     FROM attendance_logs al
     JOIN users u ON u.id = al.user_id
     LEFT JOIN shifts sh ON sh.id = al.shift_id
     WHERE al.id = ?`
  )
    .bind(openLog.id)
    .first();

  triggerAttendanceWhatsApp(context, 'clock_out', {
    user_name: updated?.user_name || 'Staff',
    shift_name: openLog.shift_name_snapshot,
    shift_time: openLog.shift_time_snapshot,
    duty_date: openLog.duty_date,
    clock_in_at: openLog.clock_in_at,
    clock_out_at: clockOutIso,
    duration_minutes: durationMinutes,
    notes: nextNotes,
  });

  return json({ ok: true, log: updated });
}
