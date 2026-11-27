import { hashPassword, hmacSha256Hex } from '../../_lib/crypto.js';
import { errorJson, json, readJsonBody, requireAdmin } from '../../_lib/db.js';

export async function onRequestPut(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid user ID', 400);

  const existing = await context.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) return errorJson('User not found', 404);

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const name =
    typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
  const roleTitle =
    typeof body.role_title === 'string' ? body.role_title.trim() : existing.role_title;
  const isActive =
    body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

  let lookupHash = existing.password_lookup_hash;
  let passwordHash = existing.password_hash;

  if (typeof body.password === 'string' && body.password.length > 0) {
    if (body.password.length < 3) {
      return errorJson('Password must be at least 3 characters', 400);
    }
    lookupHash = await hmacSha256Hex(
      context.data.settings.password_pepper,
      body.password
    );
    const conflict = await context.env.DB.prepare(
      'SELECT id FROM users WHERE password_lookup_hash = ? AND id != ?'
    )
      .bind(lookupHash, id)
      .first();
    if (conflict) {
      return errorJson(
        'This password is already assigned to another user. User passwords must be unique.',
        409
      );
    }
    passwordHash = await hashPassword(body.password);
  }

  const nowIso = new Date().toISOString();
  await context.env.DB.prepare(
    'UPDATE users SET name = ?, role_title = ?, password_lookup_hash = ?, password_hash = ?, is_active = ?, updated_at = ? WHERE id = ?'
  )
    .bind(name, roleTitle, lookupHash, passwordHash, isActive, nowIso, id)
    .run();

  const updated = await context.env.DB.prepare(
    'SELECT id, name, role_title, is_active, created_at, updated_at FROM users WHERE id = ?'
  )
    .bind(id)
    .first();

  return json({ ok: true, user: updated });
}

export async function onRequestDelete(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return errorJson('Invalid user ID', 400);

  const existing = await context.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) return errorJson('User not found', 404);

  await context.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
  return json({ ok: true, deleted_id: id });
}
