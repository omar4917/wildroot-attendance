import { errorJson, json, readJsonBody, requireAuth } from '../../_lib/db.js';

export async function onRequestPost(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const { auth } = context.data;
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
  const durationMinutes = Number.isFinite(clockInMs)
    ? Math.max(0, Math.round((nowDate.getTime() - clockInMs) / 60000))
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
    .bind(nowIso, durationMinutes, nextNotes.slice(0, 250), nowIso, openLog.id)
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

  return json({ ok: true, log: updated });
}
