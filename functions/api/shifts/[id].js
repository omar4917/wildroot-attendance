import { errorJson, json, readJsonBody, requireAdmin } from '../../_lib/db.js';
import { parseHHMM } from '../../_lib/time.js';

export async function onRequestPut(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid shift ID', 400);

  const existing = await context.env.DB.prepare('SELECT * FROM shifts WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) return errorJson('Shift not found', 404);

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
  const code =
    typeof body.code === 'string' && body.code.trim()
      ? body.code.trim().slice(0, 6).toUpperCase()
      : existing.code;
  const startTime =
    typeof body.start_time === 'string' ? body.start_time.trim() : existing.start_time;
  const endTime =
    typeof body.end_time === 'string' ? body.end_time.trim() : existing.end_time;

  if (parseHHMM(startTime) === null || parseHHMM(endTime) === null) {
    return errorJson('Start time and end time must be in HH:MM (24h) format', 400);
  }

  const earlyMinutes =
    body.early_minutes !== undefined
      ? Math.max(0, Math.min(360, Math.round(Number(body.early_minutes))))
      : existing.early_minutes;
  const graceMinutes =
    body.grace_minutes !== undefined
      ? Math.max(0, Math.min(240, Math.round(Number(body.grace_minutes))))
      : existing.grace_minutes;
  const color =
    typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color.trim())
      ? body.color.trim()
      : existing.color;
  const sortOrder =
    body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))
      ? Number(body.sort_order)
      : existing.sort_order;
  const isActive =
    body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

  const nowIso = new Date().toISOString();
  try {
    await context.env.DB.prepare(
      'UPDATE shifts SET name = ?, code = ?, start_time = ?, end_time = ?, early_minutes = ?, grace_minutes = ?, color = ?, sort_order = ?, is_active = ?, updated_at = ? WHERE id = ?'
    )
      .bind(
        name,
        code,
        startTime,
        endTime,
        earlyMinutes,
        graceMinutes,
        color,
        sortOrder,
        isActive,
        nowIso,
        id
      )
      .run();

    const updated = await context.env.DB.prepare('SELECT * FROM shifts WHERE id = ?')
      .bind(id)
      .first();
    return json({ ok: true, shift: updated });
  } catch (e) {
    if (String(e?.message || e).includes('UNIQUE')) {
      return errorJson(`Shift "${name}" already exists`, 409);
    }
    throw e;
  }
}

export async function onRequestDelete(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid shift ID', 400);

  const existing = await context.env.DB.prepare('SELECT id FROM shifts WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) return errorJson('Shift not found', 404);

  // Clean up future/existing schedule references to the deleted shift; attendance_logs retain snapshot names
  await context.env.DB.batch([
    context.env.DB.prepare('DELETE FROM schedules WHERE shift_id = ?').bind(id),
    context.env.DB.prepare('DELETE FROM shifts WHERE id = ?').bind(id),
  ]);

  return json({ ok: true, deleted_id: id });
}
