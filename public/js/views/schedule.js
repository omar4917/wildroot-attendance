import {
  apiGet,
  apiPost,
  escapeHtml,
  formatHHMM12,
  getNowPartsClient,
  openModal,
  showToast,
} from '../api.js';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function shiftMonthStr(monthStr, delta) {
  const [y, m] = monthStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function renderScheduleView(container, state) {
  const tz = state.settings.timezone || 'UTC';
  const isAdmin = state.auth.role === 'admin';
  let currentMonth = state.scheduleMonth || getNowPartsClient(tz).dateStr.slice(0, 7);
  // Brush mode for fast 1-month schedule making: 'menu' | 'off' | 'clear' | `shift:${id}`
  let activeBrush = 'menu';

  async function loadAndRender() {
    state.scheduleMonth = currentMonth;
    const data = await apiGet(`/api/schedule?month=${encodeURIComponent(currentMonth)}`);
    const { days_in_month: daysInMonth, year, month_num: monthNum, today, users, shifts, entries } = data;
    const activeShifts = shifts.filter((s) => Number(s.is_active) === 1);

    // Map `${user_id}:${date}` -> entry
    const entryMap = new Map();
    for (const e of entries) {
      entryMap.set(`${e.user_id}:${e.schedule_date}`, e);
    }

    const days = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${currentMonth}-${String(d).padStart(2, '0')}`;
      const weekday = new Date(Date.UTC(year, monthNum - 1, d, 12, 0, 0)).getUTCDay();
      days.push({
        day: d,
        dateStr,
        weekday,
        weekdayLabel: WEEKDAY_NAMES[weekday],
        isToday: dateStr === today,
        isWeekend: weekday === 0 || weekday === 6,
      });
    }

    const monthTitle = new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, monthNum - 1, 15)));

    container.innerHTML = `
      <div class="stack-md">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">1-Month Schedule Maker</h2>
              <p class="card-subtitle">${
                isAdmin
                  ? 'Assign shifts and off days for each user across the full month'
                  : 'Monthly shift & off-day schedule'
              }</p>
            </div>
            <div class="flex-gap">
              <button type="button" id="btn-prev-month" class="btn btn-secondary btn-sm">&larr; Prev</button>
              <input type="month" id="input-month" value="${escapeHtml(currentMonth)}" style="width:auto;" />
              <button type="button" id="btn-next-month" class="btn btn-secondary btn-sm">Next &rarr;</button>
            </div>
          </div>

          ${
            isAdmin
              ? `<div class="brush-bar">
                  <span style="font-size:12px; font-weight:700; color:var(--text-muted);">CLICK MODE:</span>
                  <button type="button" class="brush-pill ${
                    activeBrush === 'menu' ? 'active' : ''
                  }" data-brush="menu">Cell Picker</button>
                  ${activeShifts
                    .map(
                      (sh) => `
                    <button type="button" class="brush-pill ${
                      activeBrush === `shift:${sh.id}` ? 'active' : ''
                    }" data-brush="shift:${sh.id}">
                      <span class="badge-dot" style="background:${escapeHtml(sh.color)};"></span>
                      ${escapeHtml(sh.code || sh.name)} · ${escapeHtml(sh.name)}
                    </button>`
                    )
                    .join('')}
                  <button type="button" class="brush-pill ${
                    activeBrush === 'off' ? 'active' : ''
                  }" data-brush="off">OFF Day</button>
                  <button type="button" class="brush-pill ${
                    activeBrush === 'clear' ? 'active' : ''
                  }" data-brush="clear">Eraser</button>

                  <div style="margin-left:auto;" class="flex-gap">
                    <button type="button" id="btn-fill-pattern" class="btn btn-primary btn-sm">Bulk Fill / Off Days</button>
                    <button type="button" id="btn-copy-prev" class="btn btn-secondary btn-sm">Copy Prev Month</button>
                    <button type="button" id="btn-clear-month" class="btn btn-danger btn-sm">Clear Month</button>
                  </div>
                </div>`
              : ''
          }

          <div class="flex-between" style="margin-bottom:10px;">
            <strong style="font-size:15px;">${escapeHtml(monthTitle)}</strong>
            <div class="flex-gap">
              ${shifts
                .map(
                  (sh) =>
                    `<span class="shift-chip" style="background:${escapeHtml(
                      sh.color
                    )};">${escapeHtml(sh.code || sh.name)}: ${escapeHtml(sh.name)} (${escapeHtml(
                      formatHHMM12(sh.start_time)
                    )} – ${escapeHtml(formatHHMM12(sh.end_time))})</span>`
                )
                .join('')}
              <span class="badge badge-off">OFF = Off Day</span>
            </div>
          </div>

          ${
            users.length === 0
              ? `<div class="empty-state">No active staff users yet. Add users first to build the monthly schedule.</div>`
              : `<div class="schedule-wrap">
                  <table class="schedule-table">
                    <thead>
                      <tr>
                        <th class="sticky-col">Staff Member</th>
                        ${days
                          .map(
                            (d) => `
                          <th class="day-col ${d.isToday ? 'is-today' : ''} ${
                              d.isWeekend ? 'is-weekend' : ''
                            }">
                            <div class="mono">${d.day}</div>
                            <div style="font-size:10px; font-weight:500;">${d.weekdayLabel}</div>
                          </th>`
                          )
                          .join('')}
                        <th>Summary</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${users
                        .map((u) => {
                          let shiftCount = 0;
                          let offCount = 0;
                          const isMe =
                            state.auth.role === 'user' &&
                            Number(u.id) === Number(state.auth.id);

                          const cellsHtml = days
                            .map((d) => {
                              const entry = entryMap.get(`${u.id}:${d.dateStr}`);
                              let btnClass = 'sched-cell';
                              let styleAttr = '';
                              let text = '+';
                              let title = `${u.name} · ${d.dateStr}`;

                              if (entry) {
                                if (entry.entry_type === 'off') {
                                  offCount += 1;
                                  btnClass += ' is-off';
                                  text = 'OFF';
                                  title += ' · Off Day';
                                } else {
                                  shiftCount += 1;
                                  btnClass += ' is-shift';
                                  styleAttr = `background:${escapeHtml(
                                    entry.shift_color || '#15803d'
                                  )};`;
                                  text = escapeHtml(
                                    entry.shift_code ||
                                      (entry.shift_name || 'S').slice(0, 2).toUpperCase()
                                  );
                                  title += ` · ${entry.shift_name || 'Shift'} (${
                                    entry.start_time ? formatHHMM12(entry.start_time) : ''
                                  } – ${entry.end_time ? formatHHMM12(entry.end_time) : ''})`;
                                }
                              } else if (!isAdmin) {
                                text = '·';
                              }

                              if (!isAdmin) btnClass += ' readonly';

                              return `<td class="day-col ${d.isToday ? 'is-today' : ''} ${
                                d.isWeekend ? 'is-weekend' : ''
                              }">
                                <button
                                  type="button"
                                  class="${btnClass}"
                                  style="${styleAttr}"
                                  title="${escapeHtml(title)}"
                                  data-user-id="${u.id}"
                                  data-user-name="${escapeHtml(u.name)}"
                                  data-date="${d.dateStr}"
                                  ${!isAdmin ? 'disabled' : ''}
                                >${text}</button>
                              </td>`;
                            })
                            .join('');

                          return `
                            <tr style="${isMe ? 'background:#f0fdf4;' : ''}">
                              <td class="sticky-col" style="${isMe ? 'background:#f0fdf4;' : ''}">
                                <strong>${escapeHtml(u.name)}</strong>${
                            isMe ? ' <span class="badge badge-on_time">You</span>' : ''
                          }
                                ${
                                  u.role_title
                                    ? `<div class="text-muted">${escapeHtml(u.role_title)}</div>`
                                    : ''
                                }
                              </td>
                              ${cellsHtml}
                              <td class="mono" style="white-space:nowrap; padding:6px 10px; font-size:12px;">
                                <strong>${shiftCount}</strong> Shifts / <strong>${offCount}</strong> Off
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </div>
    `;

    // Month navigation
    document.getElementById('btn-prev-month').onclick = () => {
      currentMonth = shiftMonthStr(currentMonth, -1);
      loadAndRender();
    };
    document.getElementById('btn-next-month').onclick = () => {
      currentMonth = shiftMonthStr(currentMonth, 1);
      loadAndRender();
    };
    document.getElementById('input-month').onchange = (e) => {
      if (e.target.value) {
        currentMonth = e.target.value;
        loadAndRender();
      }
    };

    if (!isAdmin) return;

    // Brush selection
    container.querySelectorAll('.brush-pill').forEach((pill) => {
      pill.onclick = () => {
        activeBrush = pill.dataset.brush;
        container.querySelectorAll('.brush-pill').forEach((p) => {
          p.classList.toggle('active', p.dataset.brush === activeBrush);
        });
      };
    });

    // Cell clicks
    container.querySelectorAll('.sched-cell').forEach((cell) => {
      cell.onclick = async () => {
        const userId = Number(cell.dataset.userId);
        const userName = cell.dataset.userName;
        const scheduleDate = cell.dataset.date;
        const existing = entryMap.get(`${userId}:${scheduleDate}`);

        if (activeBrush === 'menu') {
          openCellModal(userId, userName, scheduleDate, existing);
          return;
        }

        try {
          if (activeBrush === 'off') {
            await apiPost('/api/schedule', {
              user_id: userId,
              schedule_date: scheduleDate,
              entry_type: 'off',
            });
          } else if (activeBrush === 'clear') {
            await apiPost('/api/schedule', {
              user_id: userId,
              schedule_date: scheduleDate,
              entry_type: 'clear',
            });
          } else if (activeBrush.startsWith('shift:')) {
            const shiftId = Number(activeBrush.split(':')[1]);
            await apiPost('/api/schedule', {
              user_id: userId,
              schedule_date: scheduleDate,
              entry_type: 'shift',
              shift_id: shiftId,
            });
          }
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    // Copy previous month
    document.getElementById('btn-copy-prev').onclick = async () => {
      if (!confirm(`Copy previous month schedule into ${currentMonth}?`)) return;
      try {
        const res = await apiPost('/api/schedule', {
          action: 'copy_prev_month',
          target_month: currentMonth,
        });
        showToast(`Copied ${res.copied_count} entries from ${res.source_month}`, 'success');
        await loadAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Clear month
    document.getElementById('btn-clear-month').onclick = async () => {
      if (!confirm(`Clear ALL schedule entries for ${currentMonth}?`)) return;
      try {
        await apiPost('/api/schedule', {
          action: 'clear_month',
          month: currentMonth,
        });
        showToast(`Cleared schedule for ${currentMonth}`, 'success');
        await loadAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Bulk fill pattern modal
    document.getElementById('btn-fill-pattern').onclick = () => {
      openModal(
        `Bulk Fill Schedule — ${currentMonth}`,
        `
        <form id="bulk-fill-form">
          <div class="form-group">
            <label>Apply to Staff Members</label>
            <div style="max-height:140px; overflow-y:auto; border:1px solid var(--border); border-radius:8px; padding:8px;">
              <label style="display:flex; align-items:center; gap:8px; font-weight:600; margin-bottom:6px;">
                <input type="checkbox" id="bulk-select-all" checked style="width:auto;" /> Select All
              </label>
              ${users
                .map(
                  (u) => `
                <label style="display:flex; align-items:center; gap:8px; font-weight:500; margin-bottom:4px;">
                  <input type="checkbox" name="user_ids" value="${u.id}" checked style="width:auto;" />
                  ${escapeHtml(u.name)}
                </label>`
                )
                .join('')}
            </div>
          </div>
          <div class="form-group">
            <label>Working Days Shift (leave empty to only mark off days)</label>
            <select name="shift_id">
              <option value="">-- Keep working days unchanged --</option>
              ${activeShifts
                .map(
                  (s) =>
                    `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(
                      formatHHMM12(s.start_time)
                    )} – ${escapeHtml(formatHHMM12(s.end_time))})</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Weekly Off Days</label>
            <div class="flex-gap">
              ${WEEKDAY_NAMES.map(
                (w, idx) => `
                <label style="display:inline-flex; align-items:center; gap:5px; padding:5px 9px; border:1px solid var(--border); border-radius:7px; margin:0;">
                  <input type="checkbox" name="off_weekdays" value="${idx}" ${
                  idx === 5 ? 'checked' : ''
                } style="width:auto;" /> ${w}
                </label>`
              ).join('')}
            </div>
          </div>
          <div class="form-group">
            <label style="display:flex; align-items:center; gap:8px;">
              <input type="checkbox" name="overwrite" checked style="width:auto;" />
              Overwrite existing entries for this month
            </label>
          </div>
          <button type="submit" class="btn btn-primary btn-block">Apply to ${escapeHtml(
            currentMonth
          )}</button>
        </form>
      `,
        (bodyEl, close) => {
          const allChk = bodyEl.querySelector('#bulk-select-all');
          const userChks = bodyEl.querySelectorAll('input[name="user_ids"]');
          allChk.onchange = () => {
            userChks.forEach((c) => {
              c.checked = allChk.checked;
            });
          };

          bodyEl.querySelector('#bulk-fill-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const userIds = fd.getAll('user_ids').map(Number);
            const offWeekdays = fd.getAll('off_weekdays').map(Number);
            const shiftId = fd.get('shift_id') ? Number(fd.get('shift_id')) : null;
            const overwrite = fd.get('overwrite') === 'on';

            if (!shiftId && offWeekdays.length === 0) {
              showToast('Choose a shift or at least one off day', 'error');
              return;
            }

            try {
              const res = await apiPost('/api/schedule', {
                action: 'fill_pattern',
                month: currentMonth,
                user_ids: userIds,
                shift_id: shiftId,
                off_weekdays: offWeekdays,
                overwrite,
              });
              showToast(`Updated ${res.applied_count} schedule entries`, 'success');
              close();
              await loadAndRender();
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        }
      );
    };

    function openCellModal(userId, userName, scheduleDate, existing) {
      openModal(
        `${userName} — ${scheduleDate}`,
        `
        <form id="cell-edit-form">
          <div class="form-group">
            <label>Assignment</label>
            <select name="choice" id="cell-choice-select">
              <option value="off" ${existing?.entry_type === 'off' ? 'selected' : ''}>OFF DAY</option>
              ${activeShifts
                .map(
                  (s) =>
                    `<option value="shift:${s.id}" ${
                      existing?.entry_type === 'shift' &&
                      Number(existing.shift_id) === Number(s.id)
                        ? 'selected'
                        : ''
                    }>${escapeHtml(s.name)} (${escapeHtml(formatHHMM12(s.start_time))} – ${escapeHtml(
                      formatHHMM12(s.end_time)
                    )})</option>`
                )
                .join('')}
              <option value="clear">Clear / Unassigned</option>
            </select>
          </div>
          <div class="form-group">
            <label>Note (optional)</label>
            <input type="text" name="note" value="${escapeHtml(existing?.note || '')}" placeholder="e.g. Leave, Cover shift" />
          </div>
          <button type="submit" class="btn btn-primary btn-block">Save Assignment</button>
        </form>
      `,
        (bodyEl, close) => {
          bodyEl.querySelector('#cell-edit-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const choice = fd.get('choice');
            const note = fd.get('note') || '';

            const payload = {
              user_id: userId,
              schedule_date: scheduleDate,
              note,
            };
            if (choice === 'clear') {
              payload.entry_type = 'clear';
            } else if (choice === 'off') {
              payload.entry_type = 'off';
            } else if (String(choice).startsWith('shift:')) {
              payload.entry_type = 'shift';
              payload.shift_id = Number(String(choice).split(':')[1]);
            }

            try {
              await apiPost('/api/schedule', payload);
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
