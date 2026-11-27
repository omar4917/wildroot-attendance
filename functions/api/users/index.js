import { hashPassword, hmacSha256Hex } from '../../_lib/crypto.js';
import {
  errorJson,
  json,
  readJsonBody,
  requireAdmin,
  requireAuth,
} from '../../_lib/db.js';

export async function onRequestGet(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const isAdmin = context.data.auth.role === 'admin';
  const sql = isAdmin
    ? 'SELECT id, name, role_title, is_active, created_at, updated_at FROM users ORDER BY is_active DESC, name COLLATE NOCASE ASC, id ASC'
    : 'SELECT id, name, role_title, is_active FROM users WHERE is_active = 1 ORDER BY name COLLATE NOCASE ASC, id ASC';

  const { results } = await context.env.DB.prepare(sql).all();
  return json({ ok: true, users: results || [] });
}

export async function onRequestPost(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const roleTitle = typeof body.role_title === 'string' ? body.role_title.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;

  if (!name) return errorJson('User name is required', 400);
  if (!password || password.length < 3) {
    return errorJson('Password is required (at least 3 characters)', 400);
  }

  const lookupHash = await hmacSha256Hex(
    context.data.settings.password_pepper,
    password
  );
  const existingPass = await context.env.DB.prepare(
    'SELECT id FROM users WHERE password_lookup_hash = ?'
  )
    .bind(lookupHash)
    .first();
  if (existingPass) {
    return errorJson(
      'This password is already used by another user. Each user must have a unique password because users log in without a username.',
      409
    );
  }

  const passwordHash = await hashPassword(password);
  const nowIso = new Date().toISOString();

  const res = await context.env.DB.prepare(
    'INSERT INTO users (name, role_title, password_lookup_hash, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(name, roleTitle, lookupHash, passwordHash, isActive, nowIso, nowIso)
    .run();

  const user = await context.env.DB.prepare(
    'SELECT id, name, role_title, is_active, created_at, updated_at FROM users WHERE id = ?'
  )
    .bind(res.meta.last_row_id)
    .first();

  return json({ ok: true, user }, 201);
}
