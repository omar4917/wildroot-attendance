import {
  hashPassword,
  parseCookies,
  randomHex,
  SESSION_COOKIE_NAME,
  verifySession,
} from './crypto.js';
import { addDays, autoSelectShift, getLocalNowParts } from './time.js';

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

export function errorJson(message, status = 400, extra = {}) {
  return json({ ok: false, error: message, ...extra }, status);
}

export async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT 'Administrator',
    is_default_password INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    role_title TEXT NOT NULL DEFAULT '',
    password_lookup_hash TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL DEFAULT '',
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    early_minutes INTEGER NOT NULL DEFAULT 60,
    grace_minutes INTEGER NOT NULL DEFAULT 15,
    color TEXT NOT NULL DEFAULT '#15803d',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    schedule_date TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK (entry_type IN ('shift', 'off')),
    shift_id INTEGER,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, schedule_date),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (shift_id) REFERENCES shifts(id) ON DELETE SET NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attendance_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    shift_id INTEGER,
    shift_name_snapshot TEXT NOT NULL DEFAULT '',
    shift_time_snapshot TEXT NOT NULL DEFAULT '',
    auto_selected_shift_id INTEGER,
    duty_date TEXT NOT NULL,
    clock_in_at TEXT NOT NULL,
    clock_out_at TEXT,
    duration_minutes INTEGER,
    status TEXT NOT NULL DEFAULT 'on_time' CHECK (status IN ('on_time', 'late', 'manual', 'absent')),
    notes TEXT NOT NULL DEFAULT '',
    created_by_role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (shift_id) REFERENCES shifts(id) ON DELETE SET NULL,
    FOREIGN KEY (auto_selected_shift_id) REFERENCES shifts(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_schedules_date ON schedules(schedule_date)`,
  `CREATE INDEX IF NOT EXISTS idx_schedules_user_date ON schedules(user_id, schedule_date)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_duty_date ON attendance_logs(duty_date)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_logs(user_id, duty_date)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_open ON attendance_logs(user_id, clock_out_at)`,
];

async function initSchema(db) {
  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
}

export async function ensureBootstrapped(env) {
  if (!env || !env.DB) {
    const err = new Error(
      'D1 database binding "DB" is not configured. In Cloudflare Pages Dashboard -> Settings -> Bindings, add a D1 database binding named "DB" and redeploy.'
    );
    err.status = 503;
    throw err;
  }

  let rows;
  try {
    const res = await env.DB.prepare('SELECT key, value FROM app_settings').all();
    rows = res.results || [];
  } catch (e) {
    const msg = String(e?.message || e);
    if (msg.includes('no such table')) {
      await initSchema(env.DB);
      const res = await env.DB.prepare('SELECT key, value FROM app_settings').all();
      rows = res.results || [];
    } else {
      throw e;
    }
  }

  const settings = {};
  for (const r of rows) {
    settings[r.key] = r.value;
  }

  const defaultTz = env.DEFAULT_TIMEZONE || 'Asia/Dhaka';
  const defaults = {
    site_name: 'WildRoot Attendance',
    timezone: defaultTz,
    auto_shift_early_minutes: '60',
    late_grace_minutes: '15',
    allow_manual_shift_override: '1',
    auth_secret: env.AUTH_SECRET || randomHex(32),
    password_pepper: env.PASSWORD_PEPPER || randomHex(32),
  };

  const nowIso = new Date().toISOString();
  const inserts = [];
  for (const [k, v] of Object.entries(defaults)) {
    if (!(k in settings)) {
      settings[k] = v;
      inserts.push(
        env.DB.prepare(
          'INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)'
        ).bind(k, v, nowIso)
      );
    }
  }
  if (inserts.length > 0) {
    await env.DB.batch(inserts);
    const refreshed = await env.DB.prepare('SELECT key, value FROM app_settings').all();
    for (const r of refreshed.results || []) {
      settings[r.key] = r.value;
    }
  }

  // Always prefer env secrets if provided at runtime
  if (env.AUTH_SECRET) settings.auth_secret = env.AUTH_SECRET;
  if (env.PASSWORD_PEPPER) settings.password_pepper = env.PASSWORD_PEPPER;

  // Ensure at least one admin account exists
  const adminCountRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM admins').first();
  if (!adminCountRow || Number(adminCountRow.cnt) === 0) {
    const username = (env.ADMIN_USERNAME || 'admin').trim();
    const rawPass = env.ADMIN_PASSWORD || 'admin123';
    const isDefault = env.ADMIN_PASSWORD ? 0 : 1;
    const passwordHash = await hashPassword(rawPass);
    await env.DB.prepare(
      'INSERT OR IGNORE INTO admins (username, password_hash, display_name, is_default_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(username, passwordHash, 'Administrator', isDefault, nowIso, nowIso)
      .run();
  }

  return settings;
}

export function getPublicSettings(settings) {
  return {
    site_name: settings.site_name || 'WildRoot Attendance',
    timezone: settings.timezone || 'Asia/Dhaka',
    auto_shift_early_minutes: Number(settings.auto_shift_early_minutes ?? 60),
    late_grace_minutes: Number(settings.late_grace_minutes ?? 15),
    allow_manual_shift_override: settings.allow_manual_shift_override === '1',
  };
}

export async function getAuthSession(request, env, settings) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const claims = await verifySession(token, settings.auth_secret);
  if (!claims || !claims.role || !claims.id) return null;

  if (claims.role === 'admin') {
    const admin = await env.DB.prepare(
      'SELECT id, username, display_name, is_default_password FROM admins WHERE id = ?'
    )
      .bind(claims.id)
      .first();
    if (!admin) return null;
    return {
      role: 'admin',
      id: admin.id,
      username: admin.username,
      name: admin.display_name || admin.username,
      is_default_password: Number(admin.is_default_password) === 1,
    };
  }

  if (claims.role === 'user') {
    const user = await env.DB.prepare(
      'SELECT id, name, role_title, is_active FROM users WHERE id = ?'
    )
      .bind(claims.id)
      .first();
    if (!user || Number(user.is_active) !== 1) return null;
    return {
      role: 'user',
      id: user.id,
      name: user.name,
      role_title: user.role_title,
    };
  }

  return null;
}

export function requireAuth(ctx) {
  if (!ctx.data.auth) {
    return errorJson('Authentication required', 401);
  }
  return null;
}

export function requireAdmin(ctx) {
  if (!ctx.data.auth) {
    return errorJson('Authentication required', 401);
  }
  if (ctx.data.auth.role !== 'admin') {
    return errorJson('Admin authority required', 403);
  }
  return null;
}

export async function resolveManualOrAutoShift(
  db,
  timezone,
  userId,
  requestedShiftId,
  clockInDate
) {
  if (requestedShiftId) {
    const sh = await db
      .prepare('SELECT * FROM shifts WHERE id = ?')
      .bind(Number(requestedShiftId))
      .first();
    if (!sh) {
      const err = new Error('Shift not found');
      err.status = 404;
      throw err;
    }
    return {
      shiftId: sh.id,
      shiftName: sh.name,
      shiftTime: `${sh.start_time} - ${sh.end_time}`,
      autoSelectedShiftId: null,
    };
  }

  const { results: activeShifts } = await db
    .prepare(
      'SELECT * FROM shifts WHERE is_active = 1 ORDER BY sort_order ASC, start_time ASC, id ASC'
    )
    .all();

  if (!activeShifts || activeShifts.length === 0) {
    return {
      shiftId: null,
      shiftName: 'Unassigned',
      shiftTime: '',
      autoSelectedShiftId: null,
    };
  }

  const localParts = getLocalNowParts(timezone, clockInDate);
  const { results: schedRows } = await db
    .prepare(
      'SELECT schedule_date, entry_type, shift_id FROM schedules WHERE user_id = ? AND schedule_date IN (?, ?, ?)'
    )
    .bind(
      userId,
      addDays(localParts.dateStr, -1),
      localParts.dateStr,
      addDays(localParts.dateStr, 1)
    )
    .all();

  const scheduledByDate = {};
  for (const r of schedRows || []) {
    scheduledByDate[r.schedule_date] = r;
  }

  const auto = autoSelectShift(activeShifts, timezone, clockInDate, scheduledByDate);
  if (!auto?.shift) {
    return {
      shiftId: null,
      shiftName: 'Unassigned',
      shiftTime: '',
      autoSelectedShiftId: null,
    };
  }

  return {
    shiftId: auto.shift.id,
    shiftName: auto.shift.name,
    shiftTime: `${auto.shift.start_time} - ${auto.shift.end_time}`,
    autoSelectedShiftId: auto.shift.id,
  };
}
