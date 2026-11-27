import { errorJson, json, requireAuth } from '../../_lib/db.js';
import { addDays, autoSelectShift, getLocalNowParts } from '../../_lib/time.js';

export async function onRequestGet(context) {
  const denied = requireAuth(context);
  if (denied) return denied;

  const { auth, settings } = context.data;
  const tz = settings.timezone || 'UTC';
  const nowDate = new Date();
  const nowParts = getLocalNowParts(tz, nowDate);

  const url = new URL(context.request.url);
  let targetUserId = auth.role === 'user' ? auth.id : Number(url.searchParams.get('user_id') || 0);

  if (auth.role === 'admin' && !targetUserId) {
    const firstUser = await context.env.DB.prepare(
      'SELECT id FROM users WHERE is_active = 1 ORDER BY name COLLATE NOCASE ASC, id ASC LIMIT 1'
    ).first();
    targetUserId = firstUser ? firstUser.id : 0;
  }

  const { results: shifts } = await context.env.DB.prepare(
    'SELECT * FROM shifts WHERE is_active = 1 ORDER BY sort_order ASC, start_time ASC, id ASC'
  ).all();

  const todayStr = nowParts.dateStr;
  const yesterdayStr = addDays(todayStr, -1);
  const tomorrowStr = addDays(todayStr, 1);

  let scheduledByDate = {};
  let todaySchedule = null;
  let openLog = null;
  let targetUser = null;

  if (targetUserId > 0) {
    targetUser = await context.env.DB.prepare(
      'SELECT id, name, role_title, is_active FROM users WHERE id = ?'
    )
      .bind(targetUserId)
      .first();

    if (!targetUser) {
      return errorJson('User not found', 404);
    }

    const { results: schedRows } = await context.env.DB.prepare(
      `SELECT sc.*, sh.name AS shift_name, sh.code AS shift_code, sh.start_time, sh.end_time, sh.color AS shift_color
       FROM schedules sc
       LEFT JOIN shifts sh ON sh.id = sc.shift_id
       WHERE sc.user_id = ? AND sc.schedule_date IN (?, ?, ?)`
    )
      .bind(targetUserId, yesterdayStr, todayStr, tomorrowStr)
      .all();

    for (const r of schedRows || []) {
      scheduledByDate[r.schedule_date] = r;
    }
    todaySchedule = scheduledByDate[todayStr] || null;

    openLog = await context.env.DB.prepare(
      `SELECT al.*, sh.color AS shift_color
       FROM attendance_logs al
       LEFT JOIN shifts sh ON sh.id = al.shift_id
       WHERE al.user_id = ? AND al.clock_out_at IS NULL
       ORDER BY al.clock_in_at DESC
       LIMIT 1`
    )
      .bind(targetUserId)
      .first();
  }

  const auto = autoSelectShift(shifts || [], tz, nowDate, scheduledByDate);

  const { results: onDutyRows } = await context.env.DB.prepare(
    `SELECT al.id, al.user_id, u.name AS user_name, u.role_title,
            al.shift_id, al.shift_name_snapshot, al.shift_time_snapshot,
            al.duty_date, al.clock_in_at, al.status, sh.color AS shift_color
     FROM attendance_logs al
     JOIN users u ON u.id = al.user_id
     LEFT JOIN shifts sh ON sh.id = al.shift_id
     WHERE al.clock_out_at IS NULL
     ORDER BY al.clock_in_at DESC`
  ).all();

  return json({
    ok: true,
    server_now: nowParts,
    target_user: targetUser,
    shifts: shifts || [],
    today_schedule: todaySchedule,
    open_log: openLog || null,
    auto_selection: auto
      ? {
          shift_id: auto.shift.id,
          shift_name: auto.shift.name,
          shift_code: auto.shift.code,
          start_time: auto.shift.start_time,
          end_time: auto.shift.end_time,
          color: auto.shift.color,
          duty_date: auto.dutyDate,
          reason: auto.reason,
          is_late: auto.isLate,
          minutes_late: auto.minutesLate,
        }
      : null,
    currently_on_duty: onDutyRows || [],
  });
}
