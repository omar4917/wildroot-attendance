import { errorJson, json, readJsonBody, requireAdmin } from '../../_lib/db.js';
import { isValidDateStr } from '../../_lib/time.js';

export async function onRequestPut(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid log ID', 400);

  const existing = await context.env.DB.prepare(
    'SELECT * FROM attendance_logs WHERE id = ?'
  )
    .bind(id)
    .first();
  if (!existing) return errorJson('Attendance record not found', 404);

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const userId = body.user_id !== undefined ? Number(body.user_id) : existing.user_id;
  const shiftId =
    body.shift_id !== undefined
      ? body.shift_id
        ? Number(body.shift_id)
        : null
      : existing.shift_id;
  const dutyDate = body.duty_date !== undefined ? body.duty_date : existing.duty_date;
  const clockInAt = body.clock_in_at !== undefined ? body.clock_in_at : existing.clock_in_at;
  const clockOutAt =
    body.clock_out_at !== undefined ? body.clock_out_at || null : existing.clock_out_at;
  const status =
    body.status && ['on_time', 'late', 'manual', 'absent'].includes(body.status)
      ? body.status
      : existing.status;
  const notes =
    typeof body.notes === 'string' ? body.notes.trim().slice(0, 250) : existing.notes;

  if (!isValidDateStr(dutyDate)) {
    return errorJson('Valid duty_date (YYYY-MM-DD) is required', 400);
  }
  if (!clockInAt || Number.isNaN(Date.parse(clockInAt))) {
    return errorJson('Valid clock_in_at timestamp is required', 400);
  }
  if (clockOutAt && Number.isNaN(Date.parse(clockOutAt))) {
    return errorJson('Invalid clock_out_at timestamp', 400);
  }

  const user = await context.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(userId)
    .first();
  if (!user) return errorJson('User not found', 404);

  let shiftName = existing.shift_name_snapshot;
  let shiftTime = existing.shift_time_snapshot;
  if (body.shift_id !== undefined) {
    if (shiftId) {
      const sh = await context.env.DB.prepare('SELECT * FROM shifts WHERE id = ?')
        .bind(shiftId)
        .first();
      if (!sh) return errorJson('Shift not found', 404);
      shiftName = sh.name;
      shiftTime = `${sh.start_time} - ${sh.end_time}`;
    } else {
      shiftName =
        typeof body.shift_name_snapshot === 'string' && body.shift_name_snapshot.trim()
          ? body.shift_name_snapshot.trim()
          : 'Custom Duty';
      shiftTime = '';
    }
  }

  let durationMinutes = null;
  if (clockOutAt) {
    const diff = Date.parse(clockOutAt) - Date.parse(clockInAt);
    if (diff < 0) return errorJson('Clock out time cannot be before clock in time', 400);
    durationMinutes = Math.round(diff / 60000);
  }

  const nowIso = new Date().toISOString();
  await context.env.DB.prepare(
    `UPDATE attendance_logs
     SET user_id = ?, shift_id = ?, shift_name_snapshot = ?, shift_time_snapshot = ?,
         duty_date = ?, clock_in_at = ?, clock_out_at = ?, duration_minutes = ?,
         status = ?, notes = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      userId,
      shiftId,
      shiftName,
      shiftTime,
      dutyDate,
      new Date(clockInAt).toISOString(),
      clockOutAt ? new Date(clockOutAt).toISOString() : null,
      durationMinutes,
      status,
      notes,
      nowIso,
      id
    )
    .run();

  const updated = await context.env.DB.prepare(
    `SELECT al.*, u.name AS user_name, sh.color AS shift_color
     FROM attendance_logs al
     JOIN users u ON u.id = al.user_id
     LEFT JOIN shifts sh ON sh.id = al.shift_id
     WHERE al.id = ?`
  )
    .bind(id)
    .first();

  return json({ ok: true, log: updated });
}

export async function onRequestDelete(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid log ID', 400);

  const existing = await context.env.DB.prepare(
    'SELECT id FROM attendance_logs WHERE id = ?'
  )
    .bind(id)
    .first();
  if (!existing) return errorJson('Attendance record not found', 404);

  await context.env.DB.prepare('DELETE FROM attendance_logs WHERE id = ?')
    .bind(id)
    .run();
  return json({ ok: true, deleted_id: id });
}
