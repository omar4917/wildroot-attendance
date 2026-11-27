import {
  errorJson,
  json,
  readJsonBody,
  requireAdmin,
  requireAuth,
} from '../../_lib/db.js';
import {
  getLocalNowParts,
  getMonthBounds,
  isValidDateStr,
} from '../../_lib/time.js';

export async function onRequestGet(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const url = new URL(context.request.url);
  const nowParts = getLocalNowParts(context.data.settings.timezone);
  const defaultMonth = nowParts.dateStr.slice(0, 7);
  const monthParam = url.searchParams.get('month') || defaultMonth;
  const bounds = getMonthBounds(monthParam);
  if (!bounds) return errorJson('Invalid month format (use YYYY-MM)', 400);

  const userIdFilter = url.searchParams.get('user_id');

  let query = `
    SELECT sc.id, sc.user_id, sc.schedule_date, sc.entry_type, sc.shift_id, sc.note,
           sh.name AS shift_name, sh.code AS shift_code, sh.start_time, sh.end_time, sh.color AS shift_color
    FROM schedules sc
    LEFT JOIN shifts sh ON sh.id = sc.shift_id
    WHERE sc.schedule_date >= ? AND sc.schedule_date <= ?
  `;
  const binds = [bounds.startDate, bounds.endDate];

  if (userIdFilter) {
    query += ' AND sc.user_id = ?';
    binds.push(Number(userIdFilter));
  }
  query += ' ORDER BY sc.schedule_date ASC, sc.user_id ASC';

  const [entriesRes, usersRes, shiftsRes] = await Promise.all([
    context.env.DB.prepare(query).bind(...binds).all(),
    context.env.DB.prepare(
      'SELECT id, name, role_title, is_active FROM users WHERE is_active = 1 OR id IN (SELECT DISTINCT user_id FROM schedules WHERE schedule_date >= ? AND schedule_date <= ?) ORDER BY is_active DESC, name COLLATE NOCASE ASC'
    )
      .bind(bounds.startDate, bounds.endDate)
      .all(),
    context.env.DB.prepare(
      'SELECT * FROM shifts ORDER BY sort_order ASC, start_time ASC, id ASC'
    ).all(),
  ]);

  return json({
    ok: true,
    month: bounds.monthStr,
    year: bounds.year,
    month_num: bounds.month,
    days_in_month: bounds.daysInMonth,
    start_date: bounds.startDate,
    end_date: bounds.endDate,
    today: nowParts.dateStr,
    entries: entriesRes.results || [],
    users: usersRes.results || [],
    shifts: shiftsRes.results || [],
  });
}

export async function onRequestPost(context) {
  const denied = requireAdmin(context);
  if (denied) return denied;

  const body = await readJsonBody(context.request);
  if (!body) return errorJson('Invalid JSON body', 400);

  const nowIso = new Date().toISOString();
  const action = body.action || 'upsert';

  if (action === 'clear_month') {
    const bounds = getMonthBounds(body.month);
    if (!bounds) return errorJson('Valid month (YYYY-MM) is required', 400);

    if (body.user_id) {
      await context.env.DB.prepare(
        'DELETE FROM schedules WHERE schedule_date >= ? AND schedule_date <= ? AND user_id = ?'
      )
        .bind(bounds.startDate, bounds.endDate, Number(body.user_id))
        .run();
    } else {
      await context.env.DB.prepare(
        'DELETE FROM schedules WHERE schedule_date >= ? AND schedule_date <= ?'
      )
        .bind(bounds.startDate, bounds.endDate)
        .run();
    }
    return json({ ok: true, cleared_month: bounds.monthStr });
  }

  if (action === 'fill_pattern') {
    const bounds = getMonthBounds(body.month);
    if (!bounds) return errorJson('Valid month (YYYY-MM) is required', 400);

    const userIds = Array.isArray(body.user_ids)
      ? body.user_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    if (userIds.length === 0) {
      return errorJson('Select at least one user', 400);
    }

    const shiftId = body.shift_id ? Number(body.shift_id) : null;
    if (shiftId !== null) {
      const sh = await context.env.DB.prepare('SELECT id FROM shifts WHERE id = ?')
        .bind(shiftId)
        .first();
      if (!sh) return errorJson('Selected shift not found', 404);
    }

    const offWeekdays = new Set(
      Array.isArray(body.off_weekdays) ? body.off_weekdays.map(Number) : []
    );
    const overwrite = body.overwrite !== false;

    const stmts = [];
    for (let d = 1; d <= bounds.daysInMonth; d++) {
      const dateStr = `${bounds.monthStr}-${String(d).padStart(2, '0')}`;
      const weekday = new Date(
        Date.UTC(bounds.year, bounds.month - 1, d, 12, 0, 0)
      ).getUTCDay();
      const isOff = offWeekdays.has(weekday);

      if (!isOff && shiftId === null) {
        continue; // only marking off days, leave working days untouched
      }

      const entryType = isOff ? 'off' : 'shift';
      const targetShiftId = isOff ? null : shiftId;

      for (const uid of userIds) {
        if (overwrite) {
          stmts.push(
            context.env.DB.prepare(
              `INSERT INTO schedules (user_id, schedule_date, entry_type, shift_id, note, created_at, updated_at)
               VALUES (?, ?, ?, ?, '', ?, ?)
               ON CONFLICT(user_id, schedule_date) DO UPDATE SET
                 entry_type = excluded.entry_type,
                 shift_id = excluded.shift_id,
                 updated_at = excluded.updated_at`
            ).bind(uid, dateStr, entryType, targetShiftId, nowIso, nowIso)
          );
        } else {
          stmts.push(
            context.env.DB.prepare(
              `INSERT OR IGNORE INTO schedules (user_id, schedule_date, entry_type, shift_id, note, created_at, updated_at)
               VALUES (?, ?, ?, ?, '', ?, ?)`
            ).bind(uid, dateStr, entryType, targetShiftId, nowIso, nowIso)
          );
        }
      }
    }

    // D1 batch limit safety: chunk by 100
    for (let i = 0; i < stmts.length; i += 100) {
      await context.env.DB.batch(stmts.slice(i, i + 100));
    }

    return json({ ok: true, applied_count: stmts.length });
  }

  if (action === 'copy_prev_month') {
    const bounds = getMonthBounds(body.target_month || body.month);
    if (!bounds) return errorJson('Valid target_month (YYYY-MM) is required', 400);

    const prevYear = bounds.month === 1 ? bounds.year - 1 : bounds.year;
    const prevMonth = bounds.month === 1 ? 12 : bounds.month - 1;
    const prevMonthStr = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
    const prevBounds = getMonthBounds(prevMonthStr);

    let sql =
      'SELECT user_id, schedule_date, entry_type, shift_id, note FROM schedules WHERE schedule_date >= ? AND schedule_date <= ?';
    const binds = [prevBounds.startDate, prevBounds.endDate];
    if (body.user_id) {
      sql += ' AND user_id = ?';
      binds.push(Number(body.user_id));
    }
    const { results: prevEntries } = await context.env.DB.prepare(sql)
      .bind(...binds)
      .all();

    if (!prevEntries || prevEntries.length === 0) {
      return errorJson(`No schedule entries found in ${prevMonthStr} to copy`, 404);
    }

    const stmts = [];
    for (const row of prevEntries) {
      const dayPart = Number(row.schedule_date.slice(8, 10));
      if (dayPart > bounds.daysInMonth) continue;
      const newDate = `${bounds.monthStr}-${String(dayPart).padStart(2, '0')}`;
      stmts.push(
        context.env.DB.prepare(
          `INSERT INTO schedules (user_id, schedule_date, entry_type, shift_id, note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, schedule_date) DO UPDATE SET
             entry_type = excluded.entry_type,
             shift_id = excluded.shift_id,
             note = excluded.note,
             updated_at = excluded.updated_at`
        ).bind(
          row.user_id,
          newDate,
          row.entry_type,
          row.shift_id,
          row.note || '',
          nowIso,
          nowIso
        )
      );
    }

    for (let i = 0; i < stmts.length; i += 100) {
      await context.env.DB.batch(stmts.slice(i, i + 100));
    }

    return json({ ok: true, copied_count: stmts.length, source_month: prevMonthStr });
  }

  // Default: single or array upsert
  const items = Array.isArray(body.entries) ? body.entries : [body];
  if (items.length === 0) return errorJson('No schedule entries provided', 400);

  const { results: validShifts } = await context.env.DB.prepare(
    'SELECT id FROM shifts'
  ).all();
  const shiftIdSet = new Set((validShifts || []).map((s) => Number(s.id)));

  const stmts = [];
  for (const item of items) {
    const userId = Number(item.user_id);
    const scheduleDate = item.schedule_date;
    const entryType = item.entry_type;

    if (!Number.isInteger(userId) || userId <= 0) {
      return errorJson('Valid user_id is required', 400);
    }
    if (!isValidDateStr(scheduleDate)) {
      return errorJson(`Invalid schedule_date: ${scheduleDate}`, 400);
    }

    if (entryType === 'clear') {
      stmts.push(
        context.env.DB.prepare(
          'DELETE FROM schedules WHERE user_id = ? AND schedule_date = ?'
        ).bind(userId, scheduleDate)
      );
      continue;
    }

    if (entryType !== 'shift' && entryType !== 'off') {
      return errorJson('entry_type must be "shift", "off", or "clear"', 400);
    }

    let shiftId = null;
    if (entryType === 'shift') {
      shiftId = Number(item.shift_id);
      if (!shiftIdSet.has(shiftId)) {
        return errorJson('Valid shift_id is required when entry_type is "shift"', 400);
      }
    }

    const note = typeof item.note === 'string' ? item.note.trim().slice(0, 200) : '';
    stmts.push(
      context.env.DB.prepare(
        `INSERT INTO schedules (user_id, schedule_date, entry_type, shift_id, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, schedule_date) DO UPDATE SET
           entry_type = excluded.entry_type,
           shift_id = excluded.shift_id,
           note = excluded.note,
           updated_at = excluded.updated_at`
      ).bind(userId, scheduleDate, entryType, shiftId, note, nowIso, nowIso)
    );
  }

  for (let i = 0; i < stmts.length; i += 100) {
    await context.env.DB.batch(stmts.slice(i, i + 100));
  }

  return json({ ok: true, updated_count: stmts.length });
}
