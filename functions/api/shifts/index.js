import {
  errorJson,
  json,
  readJsonBody,
  requireAdmin,
  requireAuth,
} from '../../_lib/db.js';
import { autoSelectShift, parseHHMM } from '../../_lib/time.js';

export async function onRequestGet(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const { results } = await context.env.DB.prepare(
    'SELECT * FROM shifts ORDER BY sort_order ASC, start_time ASC, id ASC'
  ).all();

  const shifts = results || [];
  const tz = context.data.settings.timezone || 'UTC';
  const auto = autoSelectShift(shifts, tz, new Date(), {});

  return json({
    ok: true,
    shifts,
    auto_selected: auto
      ? {
          shift_id: auto.shift.id,
          shift_name: auto.shift.name,
          duty_date: auto.dutyDate,
          reason: auto.reason,
          is_late: auto.isLate,
        }
      : null,
  });
}

export async function onRequestPost(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const nowIso = new Date().toISOString();

  if (body.preset === 'standard') {
    const early = Number(context.data.settings.auto_shift_early_minutes ?? 60);
    const grace = Number(context.data.settings.late_grace_minutes ?? 15);
    const presets = [
      ['Morning Shift', 'M', '08:00', '16:00', early, grace, '#15803d', 1],
      ['Evening Shift', 'E', '16:00', '00:00', early, grace, '#0369a1', 2],
      ['Night Shift', 'N', '00:00', '08:00', early, grace, '#6d28d9', 3],
    ];
    const stmts = presets.map((p) =>
      context.env.DB.prepare(
        'INSERT OR IGNORE INTO shifts (name, code, start_time, end_time, early_minutes, grace_minutes, color, sort_order, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
      ).bind(...p, nowIso, nowIso)
    );
    await context.env.DB.batch(stmts);
    const { results } = await context.env.DB.prepare(
      'SELECT * FROM shifts ORDER BY sort_order ASC, start_time ASC, id ASC'
    ).all();
    return json({ ok: true, shifts: results || [] }, 201);
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const startTime = typeof body.start_time === 'string' ? body.start_time.trim() : '';
  const endTime = typeof body.end_time === 'string' ? body.end_time.trim() : '';

  if (!name) return errorJson('Shift name is required', 400);
  if (parseHHMM(startTime) === null || parseHHMM(endTime) === null) {
    return errorJson('Start time and end time must be in HH:MM (24h) format', 400);
  }

  const code =
    typeof body.code === 'string' && body.code.trim()
      ? body.code.trim().slice(0, 6).toUpperCase()
      : name.slice(0, 2).toUpperCase();
  const earlyMinutes = Math.max(
    0,
    Math.min(360, Number(body.early_minutes ?? context.data.settings.auto_shift_early_minutes ?? 60))
  );
  const graceMinutes = Math.max(
    0,
    Math.min(240, Number(body.grace_minutes ?? context.data.settings.late_grace_minutes ?? 15))
  );
  const color =
    typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color.trim())
      ? body.color.trim()
      : '#15803d';
  const sortOrder = Number.isFinite(Number(body.sort_order)) ? Number(body.sort_order) : 0;
  const isActive = body.is_active === false || body.is_active === 0 ? 0 : 1;

  try {
    const res = await context.env.DB.prepare(
      'INSERT INTO shifts (name, code, start_time, end_time, early_minutes, grace_minutes, color, sort_order, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(
        name,
        code,
        startTime,
        endTime,
        Math.round(earlyMinutes),
        Math.round(graceMinutes),
        color,
        sortOrder,
        isActive,
        nowIso,
        nowIso
      )
      .run();

    const created = await context.env.DB.prepare('SELECT * FROM shifts WHERE id = ?')
      .bind(res.meta.last_row_id)
      .first();

    return json({ ok: true, shift: created }, 201);
  } catch (e) {
    if (String(e?.message || e).includes('UNIQUE')) {
      return errorJson(`Shift "${name}" already exists`, 409);
    }
    throw e;
  }
}
