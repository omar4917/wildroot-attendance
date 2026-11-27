import {
  apiGet,
  apiPost,
  escapeHtml,
  formatTimeInZone,
  getNowPartsClient,
  showToast,
  statusBadgeHtml,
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

  let usersList = [];
  if (isAdmin) {
    const uRes = await apiGet('/api/users');
    usersList = (uRes.users || []).filter((u) => Number(u.is_active) === 1);
  }

  let selectedUserId = isAdmin
    ? state.selectedClockUserId || usersList[0]?.id || ''
    : state.auth.id;

  async function loadAndRender() {
    const qs = isAdmin && selectedUserId ? `?user_id=${selectedUserId}` : '';
    const data = await apiGet(`/api/attendance/status${qs}`);
    const shifts = data.shifts || [];
    const auto = data.auto_selection;
    const openLog = data.open_log;
    const todaySched = data.today_schedule;
    const onDuty = data.currently_on_duty || [];
    const targetUser = data.target_user;

    const canOverride =
      isAdmin || state.settings.allow_manual_shift_override === true;

    let schedBannerHtml = `<div class="alert alert-info"><span>No schedule entry set for today (${escapeHtml(
      data.server_now.dateStr
    )}).</span></div>`;
    if (todaySched) {
      if (todaySched.entry_type === 'off') {
        schedBannerHtml = `<div class="alert alert-warning"><span><strong>Today’s Schedule:</strong> Marked as <strong>OFF DAY</strong>${
          todaySched.note ? ` (${escapeHtml(todaySched.note)})` : ''
        }</span></div>`;
      } else {
        schedBannerHtml = `<div class="alert alert-success"><span><strong>Today’s Schedule:</strong> ${escapeHtml(
          todaySched.shift_name || 'Shift'
        )} <span class="mono">(${escapeHtml(todaySched.start_time)} - ${escapeHtml(
          todaySched.end_time
        )})</span></span></div>`;
      }
    }

    container.innerHTML = `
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
                          ${escapeHtml(auto.start_time)} – ${escapeHtml(auto.end_time)}
                        </span>
                      </div>
                      <span class="badge" style="background:rgba(255,255,255,0.2); color:#fff;">
                        ${auto.is_late ? `Late (+${auto.minutes_late}m)` : 'On Time'}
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
                      usersList.length === 0
                        ? `<p class="text-muted">No active users found. Create users in the <strong>Users</strong> tab first.</p>`
                        : `<select id="clock-user-select">
                            ${usersList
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
                          <span class="mono text-muted">(${escapeHtml(openLog.shift_time_snapshot)})</span>
                        </div>
                      </div>
                      ${statusBadgeHtml(openLog.status)}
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
                    <button type="button" id="btn-clock-out" class="btn btn-danger btn-lg btn-block">
                      Clock Out Now
                    </button>
                  </div>`
                : targetUser
                ? `<div class="stack-sm">
                    ${
                      canOverride && shifts.length > 0
                        ? `<div class="form-group">
                            <label for="clock-shift-select">Shift Selection (Auto-selected by time)</label>
                            <select id="clock-shift-select">
                              ${shifts
                                .map(
                                  (sh) =>
                                    `<option value="${sh.id}" ${
                                      auto && Number(sh.id) === Number(auto.shift_id)
                                        ? 'selected'
                                        : ''
                                    }>${escapeHtml(sh.name)} (${escapeHtml(
                                      sh.start_time
                                    )} - ${escapeHtml(sh.end_time)})${
                                      auto && Number(sh.id) === Number(auto.shift_id)
                                        ? ' ★ Auto'
                                        : ''
                                    }</option>`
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
                        <th>Status</th>
                        ${isAdmin ? '<th>Action</th>' : ''}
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
                              row.shift_time_snapshot
                            )}</div>
                          </td>
                          <td>
                            <span class="mono">${escapeHtml(
                              formatTimeInZone(row.clock_in_at, tz)
                            )}</span>
                            <div class="text-muted mono">${escapeHtml(row.duty_date)}</div>
                          </td>
                          <td>${statusBadgeHtml(row.status)}</td>
                          ${
                            isAdmin
                              ? `<td>
                                  <button type="button" class="btn btn-secondary btn-sm btn-row-clockout" data-log-id="${row.id}">
                                    Clock Out
                                  </button>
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

    // Update live clocks every second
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

    // Event bindings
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
        const label = shiftSel.options[shiftSel.selectedIndex]?.textContent?.split(' (')[0];
        clockInBtn.textContent = `Clock In — ${label || ''}`;
      };
    }

    if (clockInBtn) {
      clockInBtn.onclick = async () => {
        clockInBtn.disabled = true;
        try {
          const note = document.getElementById('clock-note-input')?.value || '';
          const shiftId = shiftSel ? Number(shiftSel.value) : auto?.shift_id;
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
  }

  await loadAndRender();
}
