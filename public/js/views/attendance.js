import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  escapeHtml,
  formatDateTimeInputInZone,
  formatDuration,
  formatHHMM12,
  formatShiftRange12,
  formatShortDateInZone,
  formatTimeInZone,
  getDateStrInZone,
  getNowPartsClient,
  localInputToIsoUtc,
  openModal,
  previewAutoShiftClient,
  showToast,
} from '../api.js';

const REASON_LABELS = {
  scheduled_active: 'Matched active shift & today’s schedule',
  active_window: 'Auto-selected from current time window',
  scheduled_early: 'Early check-in for scheduled shift',
  early_window: 'Early check-in window for upcoming shift',
  scheduled_fallback: 'Matched today’s scheduled shift',
  nearest_upcoming: 'Nearest upcoming shift',
};

export async function renderAttendanceView(container, state, registerTicker) {
  const tz = state.settings.timezone || 'UTC';
  const isAdmin = state.auth.role === 'admin';
  const today = getNowPartsClient(tz).dateStr;
  const monthStart = `${today.slice(0, 7)}-01`;

  const [usersRes, shiftsRes] = await Promise.all([
    apiGet('/api/users'),
    apiGet('/api/shifts'),
  ]);
  const allUsers = usersRes.users || [];
  const activeUsers = allUsers.filter((u) => Number(u.is_active) === 1);
  const allShifts = shiftsRes.shifts || [];

  let selectedUserId = isAdmin
    ? state.selectedClockUserId || activeUsers[0]?.id || ''
    : state.auth.id;

  const filters = {
    from: monthStart,
    to: today,
    user_id: '',
    shift_id: '',
    scope: isAdmin ? 'all' : 'team',
  };

  async function loadAndRender() {
    const statusQs = isAdmin && selectedUserId ? `?user_id=${selectedUserId}` : '';
    const params = new URLSearchParams({
      from: filters.from,
      to: filters.to,
      scope: filters.scope,
    });
    if (filters.user_id) params.set('user_id', filters.user_id);
    if (filters.shift_id) params.set('shift_id', filters.shift_id);

    const [statusData, reportData] = await Promise.all([
      apiGet(`/api/attendance/status${statusQs}`),
      apiGet(`/api/attendance?${params.toString()}`),
    ]);

    const shifts = statusData.shifts || [];
    const auto = statusData.auto_selection;
    const openLog = statusData.open_log;
    const todaySched = statusData.today_schedule;
    const onDuty = statusData.currently_on_duty || [];
    const targetUser = statusData.target_user;

    const summary = reportData.summary || {};
    const userCounters = reportData.user_counters || [];
    const shiftCounters = reportData.shift_counters || [];
    const dutyByDate = reportData.duty_by_date || [];
    const logs = reportData.logs || [];

    const canOverride =
      isAdmin || state.settings.allow_manual_shift_override === true;

    // Distinct shift columns for Staff Counter table
    const shiftColsMap = new Map();
    for (const sh of allShifts) {
      shiftColsMap.set(String(sh.id), { key: String(sh.id), name: sh.name, color: sh.color });
    }
    for (const uc of userCounters) {
      for (const [k, v] of Object.entries(uc.by_shift || {})) {
        if (!shiftColsMap.has(k)) {
          shiftColsMap.set(k, { key: k, name: v.shift_name, color: v.shift_color });
        }
      }
    }
    const shiftCols = Array.from(shiftColsMap.values());

    let schedBannerHtml = `<div class="alert alert-info"><span>No schedule entry set for today (${escapeHtml(
      statusData.server_now.dateStr
    )}).</span></div>`;
    if (todaySched) {
      if (todaySched.entry_type === 'off') {
        schedBannerHtml = `<div class="alert alert-warning"><span><strong>Today’s Schedule:</strong> Marked as <strong>OFF DAY</strong>${
          todaySched.note ? ` (${escapeHtml(todaySched.note)})` : ''
        }</span></div>`;
      } else {
        schedBannerHtml = `<div class="alert alert-success"><span><strong>Today’s Schedule:</strong> ${escapeHtml(
          todaySched.shift_name || 'Shift'
        )} <span class="mono">(${escapeHtml(formatHHMM12(todaySched.start_time))} – ${escapeHtml(
          formatHHMM12(todaySched.end_time)
        )})</span></span></div>`;
      }
    }

    const totalOffDays = userCounters.reduce(
      (sum, u) => sum + Number(u.off_days_scheduled || 0),
      0
    );

    container.innerHTML = `
      <div class="stack-md">
        <!-- Total Attendance Dashboard KPIs -->
        <div class="grid-4">
          <div class="kpi-card">
            <div class="kpi-label">Total Attendance</div>
            <div class="kpi-value mono">${summary.total_logs || 0}</div>
            <div class="kpi-note">${escapeHtml(filters.from)} to ${escapeHtml(filters.to)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Hours Worked</div>
            <div class="kpi-value mono">${formatDuration(summary.total_minutes || 0)}</div>
            <div class="kpi-note">Across all recorded duties</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Currently On Duty</div>
            <div class="kpi-value mono">${onDuty.length}</div>
            <div class="kpi-note">Active staff right now</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Active Staff / Off Days</div>
            <div class="kpi-value mono">${activeUsers.length} / ${totalOffDays}</div>
            <div class="kpi-note">${allShifts.length} shift(s) configured</div>
          </div>
        </div>

        <!-- Clock Console + Live Currently On Duty -->
        <div class="grid-2">
          <div class="stack-md">
            <div class="clock-hero">
              <div class="flex-between">
                <div>
                  <div class="clock-time" id="live-clock-time">--:--:--</div>
                  <div class="clock-date" id="live-clock-date">Loading date...</div>
                </div>
                <div style="text-align:right;">
                  <div class="auto-shift-label">Timezone</div>
                  <div class="mono" style="font-size:12.5px; opacity:0.9;">${escapeHtml(tz)}</div>
                </div>
              </div>

              ${
                auto
                  ? `<div class="auto-shift-box">
                      <div class="auto-shift-label">Auto-Selected Shift For Current Time</div>
                      <div class="flex-between">
                        <div>
                          <span class="shift-chip" style="background:${escapeHtml(auto.color)};">
                            ${escapeHtml(auto.shift_name)}
                          </span>
                          <span class="mono" style="margin-left:8px; font-size:13px;">
                            ${escapeHtml(formatHHMM12(auto.start_time))} – ${escapeHtml(
                          formatHHMM12(auto.end_time)
                        )}
                          </span>
                        </div>
                        <span class="badge" style="background:rgba(255,255,255,0.2); color:#fff;">
                          Auto-Selected
                        </span>
                      </div>
                      <div style="font-size:12px; opacity:0.85; margin-top:6px;">
                        ${escapeHtml(REASON_LABELS[auto.reason] || 'Auto-selected')} · Duty date: <span class="mono">${escapeHtml(
                      auto.duty_date
                    )}</span>
                      </div>
                    </div>`
                  : `<div class="auto-shift-box">
                      <div class="auto-shift-label">No Shifts Created Yet</div>
                      <div style="font-size:13px;">Admin needs to create shifts in the <strong>Shifts</strong> tab before clock-in.</div>
                    </div>`
              }
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">${
                    isAdmin ? 'Admin Quick Clock Console' : `Welcome, ${escapeHtml(state.auth.name)}`
                  }</h2>
                  <p class="card-subtitle">${
                    isAdmin
                      ? 'Clock any staff member in or out using auto shift selection'
                      : 'Auto shift selection matches your current duty window'
                  }</p>
                </div>
              </div>

              ${
                isAdmin
                  ? `<div class="form-group">
                      <label for="clock-user-select">Staff Member</label>
                      ${
                        activeUsers.length === 0
                          ? `<p class="text-muted">No active users found. Create users in the <strong>Users</strong> tab first.</p>`
                          : `<select id="clock-user-select">
                              ${activeUsers
                                .map(
                                  (u) =>
                                    `<option value="${u.id}" ${
                                      Number(u.id) === Number(selectedUserId) ? 'selected' : ''
                                    }>${escapeHtml(u.name)}${
                                      u.role_title ? ` (${escapeHtml(u.role_title)})` : ''
                                    }</option>`
                                )
                                .join('')}
                            </select>`
                      }
                    </div>`
                  : ''
              }

              ${targetUser ? schedBannerHtml : ''}

              ${
                openLog
                  ? `<div class="card" style="background:var(--primary-soft); border-color:#86efac;">
                      <div class="flex-between" style="margin-bottom:10px;">
                        <div>
                          <div style="font-size:12px; font-weight:700; color:var(--primary); text-transform:uppercase;">Currently On Duty</div>
                          <div style="font-size:16px; font-weight:700; margin-top:2px;">
                            ${escapeHtml(openLog.shift_name_snapshot)}
                            <span class="mono text-muted">(${escapeHtml(
                              formatShiftRange12(openLog.shift_time_snapshot)
                            )})</span>
                          </div>
                        </div>
                        <span class="badge badge-active">On Duty</span>
                      </div>
                      <div class="flex-between text-muted" style="margin-bottom:14px;">
                        <span>Clocked in at <strong class="mono">${escapeHtml(
                          formatTimeInZone(openLog.clock_in_at, tz)
                        )}</strong> (${escapeHtml(openLog.duty_date)})</span>
                        <span>Elapsed: <strong class="mono" id="active-elapsed">--:--:--</strong></span>
                      </div>
                      <div class="form-group">
                        <label for="clock-note-input">Clock-Out Note (optional)</label>
                        <input type="text" id="clock-note-input" placeholder="Optional handover or duty note" />
                      </div>
                      <div class="stack-sm">
                        <button type="button" id="btn-clock-out" class="btn btn-danger btn-lg btn-block">
                          Clock Out Now
                        </button>
                        ${
                          auto && Number(auto.shift_id) !== Number(openLog.shift_id)
                            ? `<button type="button" id="btn-switch-shift" class="btn btn-secondary btn-block">
                                Switch to ${escapeHtml(auto.shift_name)} (${escapeHtml(
                                formatHHMM12(auto.start_time)
                              )} – ${escapeHtml(formatHHMM12(auto.end_time))})
                              </button>`
                            : ''
                        }
                      </div>
                    </div>`
                  : targetUser
                  ? `<div class="stack-sm">
                      ${
                        canOverride && shifts.length > 0
                          ? `<div class="form-group">
                              <label for="clock-shift-select">Shift Selection (leave on Auto to match current time)</label>
                              <select id="clock-shift-select">
                                <option value="" selected>
                                  ★ Auto by time${
                                    auto
                                      ? ` (${escapeHtml(auto.shift_name)} · ${escapeHtml(
                                          formatHHMM12(auto.start_time)
                                        )} – ${escapeHtml(formatHHMM12(auto.end_time))})`
                                      : ''
                                  }
                                </option>
                                ${shifts
                                  .map(
                                    (sh) =>
                                      `<option value="${sh.id}">${escapeHtml(sh.name)} (${escapeHtml(
                                        formatHHMM12(sh.start_time)
                                      )} – ${escapeHtml(formatHHMM12(sh.end_time))})</option>`
                                  )
                                  .join('')}
                              </select>
                            </div>`
                          : ''
                      }
                      <div class="form-group">
                        <label for="clock-note-input">Note (optional)</label>
                        <input type="text" id="clock-note-input" placeholder="Optional duty note" />
                      </div>
                      <button
                        type="button"
                        id="btn-clock-in"
                        class="btn btn-primary btn-lg btn-block"
                        ${shifts.length === 0 ? 'disabled' : ''}
                      >
                        Clock In${auto ? ` — ${escapeHtml(auto.shift_name)}` : ''}
                      </button>
                    </div>`
                  : ''
              }
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Currently On Duty</h2>
                <p class="card-subtitle">Live active shift coverage (${onDuty.length} active)</p>
              </div>
              <button type="button" id="btn-refresh-duty" class="btn btn-secondary btn-sm">Refresh</button>
            </div>

            ${
              onDuty.length === 0
                ? `<div class="empty-state">No staff members are currently clocked in.</div>`
                : `<div class="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Staff</th>
                          <th>Shift</th>
                          <th>Clock In</th>
                          ${isAdmin ? '<th>Actions</th>' : ''}
                        </tr>
                      </thead>
                      <tbody>
                        ${onDuty
                          .map(
                            (row) => `
                          <tr>
                            <td>
                              <strong>${escapeHtml(row.user_name)}</strong>
                              ${
                                row.role_title
                                  ? `<div class="text-muted">${escapeHtml(row.role_title)}</div>`
                                  : ''
                              }
                            </td>
                            <td>
                              <span class="shift-chip" style="background:${escapeHtml(
                                row.shift_color || '#15803d'
                              )};">
                                ${escapeHtml(row.shift_name_snapshot)}
                              </span>
                              <div class="mono text-muted" style="margin-top:2px;">${escapeHtml(
                                formatShiftRange12(row.shift_time_snapshot)
                              )}</div>
                            </td>
                            <td>
                              <span class="mono">${escapeHtml(
                                formatTimeInZone(row.clock_in_at, tz)
                              )}</span>
                              <div class="text-muted mono">${escapeHtml(row.duty_date)}</div>
                            </td>
                            ${
                              isAdmin
                                ? `<td>
                                    <div class="flex-gap">
                                      <button type="button" class="btn btn-secondary btn-sm btn-edit-onduty" data-id="${row.id}">Edit</button>
                                      <button type="button" class="btn btn-secondary btn-sm btn-row-clockout" data-log-id="${row.id}">Clock Out</button>
                                    </div>
                                  </td>`
                                : ''
                            }
                          </tr>
                        `
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
            }
          </div>
        </div>

        <!-- Dashboard Filter & Export Bar -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Attendance Counter & Duty History</h2>
              <p class="card-subtitle">Filter attendance records, view shift counts, and edit entries</p>
            </div>
            <div class="flex-gap">
              <button type="button" id="btn-export-csv" class="btn btn-secondary btn-sm">Export CSV</button>
              ${
                isAdmin
                  ? `<button type="button" id="btn-add-manual-log" class="btn btn-primary btn-sm">+ Add Attendance Entry</button>`
                  : ''
              }
            </div>
          </div>

          <div class="toolbar">
            <div class="toolbar-item">
              <label for="f-from">From Date</label>
              <input type="date" id="f-from" value="${escapeHtml(filters.from)}" />
            </div>
            <div class="toolbar-item">
              <label for="f-to">To Date</label>
              <input type="date" id="f-to" value="${escapeHtml(filters.to)}" />
            </div>
            ${
              !isAdmin
                ? `<div class="toolbar-item">
                    <label for="f-scope">View Scope</label>
                    <select id="f-scope">
                      <option value="team" ${filters.scope === 'team' ? 'selected' : ''}>Team Duty Roster</option>
                      <option value="mine" ${filters.scope === 'mine' ? 'selected' : ''}>Only My Records</option>
                    </select>
                  </div>`
                : ''
            }
            <div class="toolbar-item">
              <label for="f-user">Staff Member</label>
              <select id="f-user">
                <option value="">All Staff</option>
                ${allUsers
                  .map(
                    (u) =>
                      `<option value="${u.id}" ${
                        String(filters.user_id) === String(u.id) ? 'selected' : ''
                      }>${escapeHtml(u.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="toolbar-item">
              <label for="f-shift">Shift</label>
              <select id="f-shift">
                <option value="">All Shifts</option>
                ${allShifts
                  .map(
                    (s) =>
                      `<option value="${s.id}" ${
                        String(filters.shift_id) === String(s.id) ? 'selected' : ''
                      }>${escapeHtml(s.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <button type="button" id="btn-apply-filters" class="btn btn-primary">Apply</button>
          </div>
        </div>

        <!-- Counter By Shift -->
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Counter By Shift</h3>
              <p class="card-subtitle">Total duties and hours logged per shift</p>
            </div>
          </div>
          ${
            shiftCounters.length === 0
              ? `<div class="empty-state">No shift data in this range.</div>`
              : `<div class="grid-3">
                  ${shiftCounters
                    .map(
                      (sc) => `
                    <div class="kpi-card" style="border-left:4px solid ${escapeHtml(
                      sc.shift_color || '#15803d'
                    )};">
                      <div class="flex-between">
                        <strong>${escapeHtml(sc.shift_name)}</strong>
                        <span class="mono text-muted">${escapeHtml(
                          formatShiftRange12(sc.shift_time)
                        )}</span>
                      </div>
                      <div class="kpi-value mono" style="font-size:22px; margin-top:6px;">
                        ${sc.duty_count} duties
                      </div>
                      <div class="kpi-note">
                        ${sc.unique_users_count} staff · ${formatDuration(sc.total_minutes)}
                      </div>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }
        </div>

        <!-- Attendance Counter By Staff (Shift Included) -->
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Attendance Counter By Staff (Shift Included)</h3>
              <p class="card-subtitle">Exact shift counts, hours worked, and scheduled off days per user</p>
            </div>
          </div>
          ${
            userCounters.length === 0
              ? `<div class="empty-state">No attendance records match your filters.</div>`
              : `<div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Staff</th>
                        <th>Total Duties</th>
                        <th>Hours</th>
                        <th>Off Days</th>
                        ${shiftCols
                          .map(
                            (sc) =>
                              `<th><span class="badge-dot" style="background:${escapeHtml(
                                sc.color
                              )};"></span> ${escapeHtml(sc.name)}</th>`
                          )
                          .join('')}
                      </tr>
                    </thead>
                    <tbody>
                      ${userCounters
                        .map(
                          (uc) => `
                        <tr>
                          <td>
                            <strong>${escapeHtml(uc.user_name)}</strong>
                            ${
                              uc.role_title
                                ? `<div class="text-muted">${escapeHtml(uc.role_title)}</div>`
                                : ''
                            }
                          </td>
                          <td class="mono"><strong>${uc.total_duties}</strong></td>
                          <td class="mono">${formatDuration(uc.total_minutes)}</td>
                          <td class="mono">${uc.off_days_scheduled}</td>
                          ${shiftCols
                            .map((sc) => {
                              const cell = uc.by_shift?.[sc.key];
                              return `<td class="mono">${
                                cell
                                  ? `<strong>${cell.count}</strong> (${formatDuration(cell.minutes)})`
                                  : '0'
                              }</td>`;
                            })
                            .join('')}
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>

        <!-- When Who Was In Duty -->
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">When Who Was In Duty</h3>
              <p class="card-subtitle">Grouped by duty date and shift${
                isAdmin ? ' (click Edit on any log below or click a badge to edit)' : ''
              }</p>
            </div>
          </div>
          ${
            dutyByDate.length === 0
              ? `<div class="empty-state">No duty records found for this period.</div>`
              : dutyByDate
                  .map(
                    (day) => `
                  <div class="duty-date-block">
                    <div class="duty-date-header">
                      <span class="mono">${escapeHtml(day.duty_date)}</span>
                      <span class="text-muted">${day.shifts.reduce(
                        (acc, s) => acc + s.staff.length,
                        0
                      )} duty log(s)</span>
                    </div>
                    ${day.shifts
                      .map(
                        (sh) => `
                      <div class="duty-shift-row">
                        <span class="shift-chip" style="background:${escapeHtml(
                          sh.shift_color || '#15803d'
                        )};">
                          ${escapeHtml(sh.shift_name)}
                        </span>
                        <span class="mono text-muted" style="min-width:135px;">${escapeHtml(
                          formatShiftRange12(sh.shift_time)
                        )}</span>
                        ${sh.staff
                          .map(
                            (st) => `
                          <span class="duty-staff-pill">
                            <strong>${escapeHtml(st.user_name)}</strong>
                            <span class="mono text-muted">
                              ${escapeHtml(formatTimeInZone(st.clock_in_at, tz))}–${
                              st.clock_out_at
                                ? escapeHtml(formatTimeInZone(st.clock_out_at, tz))
                                : 'On Duty'
                            }
                            </span>
                            ${
                              isAdmin
                                ? `<button type="button" class="btn btn-ghost btn-sm btn-edit-pill" data-id="${st.log_id}" style="padding:2px 6px; font-size:11.5px;">Edit</button>`
                                : ''
                            }
                          </span>
                        `
                          )
                          .join('')}
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                `
                  )
                  .join('')
          }
        </div>

        <!-- Detailed Attendance Logs -->
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Detailed Attendance Logs</h3>
              <p class="card-subtitle">${logs.length} record(s)</p>
            </div>
          </div>
          ${
            logs.length === 0
              ? `<div class="empty-state">No detailed logs to display.</div>`
              : `<div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Staff</th>
                        <th>Shift</th>
                        <th>Clock In</th>
                        <th>Clock Out</th>
                        <th>Duration</th>
                        <th>Notes</th>
                        ${isAdmin ? '<th>Actions</th>' : ''}
                      </tr>
                    </thead>
                    <tbody>
                      ${logs
                        .map(
                          (log) => `
                        <tr>
                          <td class="mono">${escapeHtml(log.duty_date)}</td>
                          <td><strong>${escapeHtml(log.user_name)}</strong></td>
                          <td>
                            <span class="shift-chip" style="background:${escapeHtml(
                              log.shift_color || '#475569'
                            )};">${escapeHtml(log.shift_name_snapshot)}</span>
                            <div class="mono text-muted">${escapeHtml(
                              formatShiftRange12(log.shift_time_snapshot)
                            )}</div>
                          </td>
                          <td class="mono">${escapeHtml(
                            formatTimeInZone(log.clock_in_at, tz)
                          )}</td>
                          <td class="mono">${
                            log.clock_out_at
                              ? `${escapeHtml(formatTimeInZone(log.clock_out_at, tz))}${
                                  getDateStrInZone(log.clock_out_at, tz) !== log.duty_date
                                    ? `<div class="text-muted">${escapeHtml(
                                        formatShortDateInZone(log.clock_out_at, tz)
                                      )}</div>`
                                    : ''
                                }`
                              : '<span class="badge badge-active">On Duty</span>'
                          }</td>
                          <td class="mono">${formatDuration(log.duration_minutes)}</td>
                          <td>${escapeHtml(log.notes || '')}</td>
                          ${
                            isAdmin
                              ? `<td>
                                  <div class="flex-gap">
                                    <button type="button" class="btn btn-secondary btn-sm btn-edit-log" data-id="${log.id}">Edit</button>
                                    <button type="button" class="btn btn-danger btn-sm btn-del-log" data-id="${log.id}">Delete</button>
                                  </div>
                                </td>`
                              : ''
                          }
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </div>
    `;

    // Live clock & active duty elapsed ticker
    const updateTick = () => {
      const timeEl = document.getElementById('live-clock-time');
      const dateEl = document.getElementById('live-clock-date');
      if (timeEl && dateEl) {
        const parts = getNowPartsClient(tz);
        timeEl.textContent = parts.timeWithSec;
        dateEl.textContent = parts.niceDate;
      }
      const elapsedEl = document.getElementById('active-elapsed');
      if (elapsedEl && openLog) {
        const diffSec = Math.max(
          0,
          Math.floor((Date.now() - Date.parse(openLog.clock_in_at)) / 1000)
        );
        const h = String(Math.floor(diffSec / 3600)).padStart(2, '0');
        const m = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
        const s = String(diffSec % 60).padStart(2, '0');
        elapsedEl.textContent = `${h}:${m}:${s}`;
      }
    };
    updateTick();
    registerTicker(updateTick);

    // Clock console listeners
    const userSel = document.getElementById('clock-user-select');
    if (userSel) {
      userSel.onchange = () => {
        selectedUserId = userSel.value;
        state.selectedClockUserId = selectedUserId;
        loadAndRender();
      };
    }

    const shiftSel = document.getElementById('clock-shift-select');
    const clockInBtn = document.getElementById('btn-clock-in');
    if (shiftSel && clockInBtn) {
      shiftSel.onchange = () => {
        if (!shiftSel.value) {
          clockInBtn.textContent = `Clock In${auto ? ` — ${auto.shift_name}` : ''}`;
        } else {
          const label = shiftSel.options[shiftSel.selectedIndex]?.textContent?.split(' (')[0];
          clockInBtn.textContent = `Clock In — ${label || ''}`;
        }
      };
    }

    if (clockInBtn) {
      clockInBtn.onclick = async () => {
        clockInBtn.disabled = true;
        try {
          const note = document.getElementById('clock-note-input')?.value || '';
          const shiftId =
            shiftSel && shiftSel.value ? Number(shiftSel.value) : null;
          await apiPost('/api/attendance/clock-in', {
            user_id: isAdmin ? Number(selectedUserId) : undefined,
            shift_id: shiftId,
            notes: note,
          });
          showToast('Clocked in successfully', 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
          clockInBtn.disabled = false;
        }
      };
    }

    const clockOutBtn = document.getElementById('btn-clock-out');
    if (clockOutBtn) {
      clockOutBtn.onclick = async () => {
        clockOutBtn.disabled = true;
        try {
          const note = document.getElementById('clock-note-input')?.value || '';
          await apiPost('/api/attendance/clock-out', {
            user_id: isAdmin ? Number(selectedUserId) : undefined,
            notes: note,
          });
          showToast('Clocked out successfully', 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
          clockOutBtn.disabled = false;
        }
      };
    }

    const switchShiftBtn = document.getElementById('btn-switch-shift');
    if (switchShiftBtn && auto) {
      switchShiftBtn.onclick = async () => {
        switchShiftBtn.disabled = true;
        try {
          const note = document.getElementById('clock-note-input')?.value || '';
          await apiPost('/api/attendance/clock-in', {
            user_id: isAdmin ? Number(selectedUserId) : undefined,
            shift_id: auto.shift_id,
            switch_shift: true,
            notes: note,
          });
          showToast(`Switched to ${auto.shift_name}`, 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
          switchShiftBtn.disabled = false;
        }
      };
    }

    const refreshBtn = document.getElementById('btn-refresh-duty');
    if (refreshBtn) {
      refreshBtn.onclick = loadAndRender;
    }

    container.querySelectorAll('.btn-row-clockout').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await apiPost('/api/attendance/clock-out', {
            log_id: Number(btn.dataset.logId),
          });
          showToast('User clocked out', 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      };
    });

    // Dashboard filter & export listeners
    document.getElementById('btn-apply-filters').onclick = () => {
      filters.from = document.getElementById('f-from').value || monthStart;
      filters.to = document.getElementById('f-to').value || today;
      const scopeEl = document.getElementById('f-scope');
      if (scopeEl) filters.scope = scopeEl.value;
      filters.user_id = document.getElementById('f-user').value;
      filters.shift_id = document.getElementById('f-shift').value;
      loadAndRender();
    };

    document.getElementById('btn-export-csv').onclick = () => {
      const headers = [
        'Duty Date',
        'Staff',
        'Shift',
        'Shift Time',
        'Clock In',
        'Clock Out',
        'Duration (min)',
        'Notes',
      ];
      const rows = logs.map((l) => [
        l.duty_date,
        l.user_name,
        l.shift_name_snapshot,
        formatShiftRange12(l.shift_time_snapshot),
        formatTimeInZone(l.clock_in_at, tz),
        l.clock_out_at ? formatTimeInZone(l.clock_out_at, tz) : 'On Duty',
        l.duration_minutes ?? '',
        (l.notes || '').replace(/"/g, '""'),
      ]);
      const csv = [headers, ...rows]
        .map((r) => r.map((c) => `"${String(c)}"`).join(','))
        .join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wildroot-attendance-${filters.from}-to-${filters.to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    };

    if (isAdmin) {
      document.getElementById('btn-add-manual-log').onclick = () =>
        openLogModal(null);

      const findLogById = (id) =>
        logs.find((l) => Number(l.id) === Number(id)) ||
        onDuty.find((l) => Number(l.id) === Number(id));

      container
        .querySelectorAll('.btn-edit-log, .btn-edit-onduty, .btn-edit-pill')
        .forEach((btn) => {
          btn.onclick = () => {
            const log = findLogById(btn.dataset.id);
            if (log) openLogModal(log);
          };
        });

      container.querySelectorAll('.btn-del-log').forEach((btn) => {
        btn.onclick = async () => {
          if (!confirm('Delete this attendance record?')) return;
          try {
            await apiDelete(`/api/attendance/${btn.dataset.id}`);
            showToast('Attendance record deleted', 'success');
            await loadAndRender();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
      });
    }

    function openLogModal(existingLog) {
      const isEdit = Boolean(existingLog);
      const defDate = existingLog?.duty_date || today;
      const defIn = existingLog?.clock_in_at
        ? formatDateTimeInputInZone(existingLog.clock_in_at, tz)
        : formatDateTimeInputInZone(new Date().toISOString(), tz);
      const defOut = existingLog?.clock_out_at
        ? formatDateTimeInputInZone(existingLog.clock_out_at, tz)
        : '';

      openModal(
        isEdit ? 'Edit Attendance Information' : 'Add Attendance Entry',
        `
        <form id="manual-log-form">
          <div class="form-row">
            <div class="form-group">
              <label>Staff Member</label>
              <select name="user_id" required>
                ${allUsers
                  .map(
                    (u) =>
                      `<option value="${u.id}" ${
                        Number(existingLog?.user_id) === Number(u.id) ? 'selected' : ''
                      }>${escapeHtml(u.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Shift</label>
              <select name="shift_id" id="modal-shift-select">
                <option value="" ${!isEdit || !existingLog?.shift_id ? 'selected' : ''}>★ Auto-select by clock-in time</option>
                ${allShifts
                  .map(
                    (s) =>
                      `<option value="${s.id}" ${
                        isEdit && Number(existingLog?.shift_id) === Number(s.id) ? 'selected' : ''
                      }>${escapeHtml(s.name)} (${escapeHtml(formatHHMM12(s.start_time))} – ${escapeHtml(
                        formatHHMM12(s.end_time)
                      )})</option>`
                  )
                  .join('')}
              </select>
              <p class="text-muted" id="modal-auto-shift-hint" style="margin-top:4px;"></p>
            </div>
          </div>
          <div class="form-group">
            <label>Duty Date</label>
            <input type="date" name="duty_date" value="${escapeHtml(defDate)}" required />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Clock In (${escapeHtml(tz)})</label>
              <input type="datetime-local" name="clock_in_local" id="modal-clock-in-input" value="${escapeHtml(defIn)}" required />
            </div>
            <div class="form-group">
              <label>Clock Out (leave blank if still on duty)</label>
              <input type="datetime-local" name="clock_out_local" value="${escapeHtml(defOut)}" />
            </div>
          </div>
          <div class="form-group">
            <label>Notes</label>
            <input type="text" name="notes" value="${escapeHtml(existingLog?.notes || '')}" placeholder="Optional note" />
          </div>
          <div class="flex-between" style="margin-top:16px;">
            <span class="text-muted">Times interpreted in ${escapeHtml(tz)}</span>
            <button type="submit" class="btn btn-primary">${
              isEdit ? 'Save Changes' : 'Create Entry'
            }</button>
          </div>
        </form>
      `,
        (bodyEl, close) => {
          const form = bodyEl.querySelector('#manual-log-form');
          const modalShiftSel = bodyEl.querySelector('#modal-shift-select');
          const modalClockIn = bodyEl.querySelector('#modal-clock-in-input');
          const hintEl = bodyEl.querySelector('#modal-auto-shift-hint');

          const updateAutoHint = () => {
            if (!modalShiftSel.value) {
              const matched = previewAutoShiftClient(allShifts, modalClockIn.value);
              hintEl.textContent = matched
                ? `Auto-selects: ${matched.name} (${formatHHMM12(matched.start_time)} – ${formatHHMM12(matched.end_time)})`
                : 'No active shifts configured.';
            } else {
              hintEl.textContent = '';
            }
          };
          modalShiftSel.onchange = updateAutoHint;
          modalClockIn.oninput = updateAutoHint;
          updateAutoHint();

          form.onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(form);
            const clockInUtc = localInputToIsoUtc(fd.get('clock_in_local'), tz);
            const clockOutLocal = fd.get('clock_out_local');
            const clockOutUtc = clockOutLocal ? localInputToIsoUtc(clockOutLocal, tz) : null;

            const payload = {
              user_id: Number(fd.get('user_id')),
              shift_id: fd.get('shift_id') ? Number(fd.get('shift_id')) : null,
              duty_date: fd.get('duty_date'),
              clock_in_at: clockInUtc,
              clock_out_at: clockOutUtc,
              notes: fd.get('notes') || '',
            };

            try {
              if (isEdit) {
                await apiPut(`/api/attendance/${existingLog.id}`, payload);
                showToast('Attendance updated', 'success');
              } else {
                await apiPost('/api/attendance', payload);
                showToast('Attendance entry created', 'success');
              }
              close();
              await loadAndRender();
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        }
      );
    }
  }

  await loadAndRender();
}
