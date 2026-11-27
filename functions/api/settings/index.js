import { hashPassword, verifyPassword } from '../../_lib/crypto.js';
import {
  errorJson,
  getPublicSettings,
  json,
  readJsonBody,
  requireAdmin,
  requireAuth,
} from '../../_lib/db.js';
import { isValidTimeZone } from '../../_lib/time.js';
import { getWhatsAppConfig } from '../../_lib/notify.js';

export async function onRequestGet(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const res = {
    ok: true,
    settings: getPublicSettings(context.data.settings),
  };
  if (context.data.auth.role === 'admin') {
    res.whatsapp = getWhatsAppConfig(context.data.settings);
  }
  return json(res);
}

export async function onRequestPut(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = await readJsonBody(context.request);
  if (!body || typeof body !== 'object') {
    return errorJson('Invalid JSON body', 400);
  }

  const nowIso = new Date().toISOString();
  const updates = [];

  if (typeof body.site_name === 'string' && body.site_name.trim()) {
    updates.push(['site_name', body.site_name.trim().slice(0, 80)]);
  }
  if (typeof body.timezone === 'string' && body.timezone.trim()) {
    const tz = body.timezone.trim();
    if (!isValidTimeZone(tz)) {
      return errorJson(`Invalid IANA timezone: ${tz}`, 400);
    }
    updates.push(['timezone', tz]);
  }
  if (body.auto_shift_early_minutes !== undefined) {
    const val = Math.max(0, Math.min(360, Number(body.auto_shift_early_minutes)));
    if (!Number.isFinite(val)) return errorJson('Invalid early minutes', 400);
    updates.push(['auto_shift_early_minutes', String(Math.round(val))]);
  }
  if (body.late_grace_minutes !== undefined) {
    const val = Math.max(0, Math.min(240, Number(body.late_grace_minutes)));
    if (!Number.isFinite(val)) return errorJson('Invalid grace minutes', 400);
    updates.push(['late_grace_minutes', String(Math.round(val))]);
  }
  if (body.allow_manual_shift_override !== undefined) {
    updates.push([
      'allow_manual_shift_override',
      body.allow_manual_shift_override ? '1' : '0',
    ]);
  }

  if (body.whatsapp && typeof body.whatsapp === 'object') {
    const wa = body.whatsapp;
    if (wa.enabled !== undefined) {
      updates.push(['wa_enabled', wa.enabled ? '1' : '0']);
    }
    if (
      typeof wa.provider === 'string' &&
      ['green_api', 'ultramsg', 'webhook'].includes(wa.provider)
    ) {
      updates.push(['wa_provider', wa.provider]);
    }
    if (typeof wa.api_url === 'string') {
      updates.push(['wa_api_url', wa.api_url.trim().slice(0, 300)]);
    }
    if (typeof wa.instance_id === 'string') {
      updates.push(['wa_instance_id', wa.instance_id.trim().slice(0, 120)]);
    }
    if (typeof wa.api_token === 'string') {
      updates.push(['wa_api_token', wa.api_token.trim().slice(0, 300)]);
    }
    if (typeof wa.group_id === 'string') {
      updates.push(['wa_group_id', wa.group_id.trim().slice(0, 150)]);
    }
    if (wa.notify_clock_in !== undefined) {
      updates.push(['wa_notify_clock_in', wa.notify_clock_in ? '1' : '0']);
    }
    if (wa.notify_clock_out !== undefined) {
      updates.push(['wa_notify_clock_out', wa.notify_clock_out ? '1' : '0']);
    }
  }

  if (updates.length > 0) {
    const stmts = updates.map(([k, v]) =>
      context.env.DB.prepare(
        'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).bind(k, v, nowIso)
    );
    await context.env.DB.batch(stmts);
    for (const [k, v] of updates) {
      context.data.settings[k] = v;
    }
  }

  // Optional admin credentials update
  if (body.admin_credentials && typeof body.admin_credentials === 'object') {
    const { current_password, new_username, new_password, display_name } =
      body.admin_credentials;
    const adminRow = await context.env.DB.prepare(
      'SELECT id, username, password_hash, display_name FROM admins WHERE id = ?'
    )
      .bind(context.data.auth.id)
      .first();

    if (!adminRow) return errorJson('Admin account not found', 404);
    if (!current_password || !(await verifyPassword(current_password, adminRow.password_hash))) {
      return errorJson('Current admin password is incorrect', 401);
    }

    const nextUsername =
      typeof new_username === 'string' && new_username.trim()
        ? new_username.trim()
        : adminRow.username;
    const nextDisplay =
      typeof display_name === 'string' && display_name.trim()
        ? display_name.trim()
        : adminRow.display_name;

    let nextHash = adminRow.password_hash;
    let isDefault = 0;
    if (typeof new_password === 'string' && new_password.length > 0) {
      if (new_password.length < 4) {
        return errorJson('New admin password must be at least 4 characters', 400);
      }
      nextHash = await hashPassword(new_password);
    } else {
      // Keep existing password; clear default flag only if changed
      const cur = await context.env.DB.prepare(
        'SELECT is_default_password FROM admins WHERE id = ?'
      )
        .bind(adminRow.id)
        .first();
      isDefault = Number(cur?.is_default_password || 0);
    }

    try {
      await context.env.DB.prepare(
        'UPDATE admins SET username = ?, display_name = ?, password_hash = ?, is_default_password = ?, updated_at = ? WHERE id = ?'
      )
        .bind(nextUsername, nextDisplay, nextHash, isDefault, nowIso, adminRow.id)
        .run();
    } catch (e) {
      if (String(e?.message || e).includes('UNIQUE')) {
        return errorJson('Admin username already exists', 409);
      }
      throw e;
    }
  }

  return json({
    ok: true,
    settings: getPublicSettings(context.data.settings),
    whatsapp: getWhatsAppConfig(context.data.settings),
  });
}
