import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  escapeHtml,
  formatDateTimeInputInZone,
  formatDuration,
  formatTimeInZone,
  getNowPartsClient,
  localInputToIsoUtc,
  openModal,
  showToast,
  statusBadgeHtml,
} from '../api.js';

export async function renderCounterView(container, state) {
  const tz = state.settings.timezone || 'UTC';
  const isAdmin = state.auth.role === 'admin';
  const today = getNowPartsClient(tz).dateStr;
  const monthStart = `${today.slice(0, 7)}-01`;

  const [usersRes, shiftsRes] = await Promise.all([
    apiGet('/api/users'),
    apiGet('/api/shifts'),
  ]);
  const users = usersRes.users || [];
  const shifts = shiftsRes.shifts || [];

  const filters = {
    from: monthStart,
    to: today,
    user_id: '',
    shift_id: '',
    status: '',
    scope: isAdmin ? 'all' : 'team',
  };

  async function loadAndRender() {
    const params = new URLSearchParams({
      from: filters.from,
      to: filters.to,
      scope: filters.scope,
    });
    if (filters.user_id) params.set('user_id', filters.user_id);
    if (filters.shift_id) params.set('shift_id', filters.shift_id);
    if (filters.status) params.set('status', filters.status);

    const data = await apiGet(`/api/attendance?${params.toString()}`);
    const summary = data.summary || {};
    const userCounters = data.user_counters || [];
    const shiftCounters = data.shift_counters || [];
    const dutyByDate = data.duty_by_date || [];
    const logs = data.logs || [];

    // Collect distinct shift columns present in counters or active shifts
    const shiftColsMap = new Map();
    for (const sh of shifts) {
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

    container.innerHTML = `
      <div class="stack-md">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Attendance Counter & Duty History</h2>
              <p class="card-subtitle">Track shift-included attendance counts and when who was on duty</p>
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
                ${users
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
                ${shifts
                  .map(
                    (s) =>
                      `<option value="${s.id}" ${
                        String(filters.shift_id) === String(s.id) ? 'selected' : ''
                      }>${escapeHtml(s.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="toolbar-item">
              <label for="f-status">Status</label>
              <select id="f-status">
                <option value="">All Statuses</option>
                <option value="on_time" ${filters.status === 'on_time' ? 'selected' : ''}>On Time</option>
                <option value="late" ${filters.status === 'late' ? 'selected' : ''}>Late</option>
                <option value="manual" ${filters.status === 'manual' ? 'selected' : ''}>Manual</option>
                <option value="absent" ${filters.status === 'absent' ? 'selected' : ''}>Absent</option>
              </select>
            </div>
            <button type="button" id="btn-apply-filters" class="btn btn-primary">Apply</button>
          </div>
        </div>

        <div class="grid-4">
          <div class="kpi-card">
            <div class="kpi-label">Total Duty Entries</div>
            <div class="kpi-value mono">${summary.total_logs || 0}</div>
            <div class="kpi-note">${escapeHtml(filters.from)} to ${escapeHtml(filters.to)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Hours Worked</div>
            <div class="kpi-value mono">${formatDuration(summary.total_minutes || 0)}</div>
            <div class="kpi-note">Completed shifts</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">On Time / Late</div>
            <div class="kpi-value mono">${summary.on_time_count || 0} / ${summary.late_count || 0}</div>
            <div class="kpi-note">Punctuality split</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Active Now</div>
            <div class="kpi-value mono">${summary.active_now_count || 0}</div>
            <div class="kpi-note">Not yet clocked out</div>
          </div>
        </div>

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
                        <span class="mono text-muted">${escapeHtml(sc.shift_time)}</span>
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

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Attendance Counter By Staff (Shift Included)</h3>
              <p class="card-subtitle">Exact shift counts, hours, punctuality, and scheduled off days per user</p>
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
                        <th>On Time</th>
                        <th>Late</th>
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
                          <td class="mono">${uc.on_time_count}</td>
                          <td class="mono">${uc.late_count}</td>
                          <td class="mono">${uc.off_days_scheduled}</td>
                          ${shiftCols
                            .map((sc) => {
                              const cell = uc.by_shift?.[sc.key];
                              return `<td class="mono">${
                                cell ? `<strong>${cell.count}</strong> (${formatDuration(cell.minutes)})` : '0'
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

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">When Who Was In Duty</h3>
              <p class="card-subtitle">Grouped by duty date and shift</p>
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
                        <span class="mono text-muted" style="min-width:95px;">${escapeHtml(
                          sh.shift_time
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
                            ${statusBadgeHtml(st.status)}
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
                        <th>Status</th>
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
                              log.shift_time_snapshot
                            )}</div>
                          </td>
                          <td class="mono">${escapeHtml(
                            formatTimeInZone(log.clock_in_at, tz)
                          )}</td>
                          <td class="mono">${
                            log.clock_out_at
                              ? escapeHtml(formatTimeInZone(log.clock_out_at, tz))
                              : '<span class="badge badge-active">On Duty</span>'
                          }</td>
                          <td class="mono">${formatDuration(log.duration_minutes)}</td>
                          <td>${statusBadgeHtml(log.status)}</td>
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

    document.getElementById('btn-apply-filters').onclick = () => {
      filters.from = document.getElementById('f-from').value || monthStart;
      filters.to = document.getElementById('f-to').value || today;
      const scopeEl = document.getElementById('f-scope');
      if (scopeEl) filters.scope = scopeEl.value;
      filters.user_id = document.getElementById('f-user').value;
      filters.shift_id = document.getElementById('f-shift').value;
      filters.status = document.getElementById('f-status').value;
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
        'Status',
        'Notes',
      ];
      const rows = logs.map((l) => [
        l.duty_date,
        l.user_name,
        l.shift_name_snapshot,
        l.shift_time_snapshot,
        formatTimeInZone(l.clock_in_at, tz),
        l.clock_out_at ? formatTimeInZone(l.clock_out_at, tz) : 'On Duty',
        l.duration_minutes ?? '',
        l.status,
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

      container.querySelectorAll('.btn-edit-log').forEach((btn) => {
        btn.onclick = () => {
          const log = logs.find((l) => Number(l.id) === Number(btn.dataset.id));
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
        : `${defDate}T08:00`;
      const defOut = existingLog?.clock_out_at
        ? formatDateTimeInputInZone(existingLog.clock_out_at, tz)
        : '';

      openModal(
        isEdit ? 'Edit Attendance Record' : 'Add Manual Attendance Record',
        `
        <form id="manual-log-form">
          <div class="form-row">
            <div class="form-group">
              <label>Staff Member</label>
              <select name="user_id" required>
                ${users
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
              <select name="shift_id">
                <option value="">-- Custom / Unassigned --</option>
                ${shifts
                  .map(
                    (s) =>
                      `<option value="${s.id}" ${
                        Number(existingLog?.shift_id) === Number(s.id) ? 'selected' : ''
                      }>${escapeHtml(s.name)} (${escapeHtml(s.start_time)}-${escapeHtml(
                        s.end_time
                      )})</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Duty Date</label>
              <input type="date" name="duty_date" value="${escapeHtml(defDate)}" required />
            </div>
            <div class="form-group">
              <label>Status</label>
              <select name="status">
                <option value="on_time" ${existingLog?.status === 'on_time' ? 'selected' : ''}>On Time</option>
                <option value="late" ${existingLog?.status === 'late' ? 'selected' : ''}>Late</option>
                <option value="manual" ${!existingLog || existingLog?.status === 'manual' ? 'selected' : ''}>Manual</option>
                <option value="absent" ${existingLog?.status === 'absent' ? 'selected' : ''}>Absent</option>
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Clock In (${escapeHtml(tz)})</label>
              <input type="datetime-local" name="clock_in_local" value="${escapeHtml(defIn)}" required />
            </div>
            <div class="form-group">
              <label>Clock Out (optional)</label>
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
              status: fd.get('status'),
              clock_in_at: clockInUtc,
              clock_out_at: clockOutUtc,
              notes: fd.get('notes') || '',
            };

            try {
              if (isEdit) {
                await apiPut(`/api/attendance/${existingLog.id}`, payload);
                showToast('Attendance record updated', 'success');
              } else {
                await apiPost('/api/attendance', payload);
                showToast('Attendance record created', 'success');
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
