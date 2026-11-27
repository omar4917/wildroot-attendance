import { errorJson, json, requireAdmin } from '../../_lib/db.js';

export async function onRequestDelete(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid schedule ID', 400);

  await context.env.DB.prepare('DELETE FROM schedules WHERE id = ?').bind(id).run();
  return json({ ok: true, deleted_id: id });
}
