import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  escapeHtml,
  formatHHMM12,
  openModal,
  showToast,
} from '../api.js';

const COMMON_TIMEZONES = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Karachi',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
];

export async function renderShiftsView(container) {
  async function loadAndRender() {
    const data = await apiGet('/api/shifts');
    const shifts = data.shifts || [];
    const auto = data.auto_selected;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Prior Shift Creation & Auto-Select Rules</h2>
            <p class="card-subtitle">Create shifts beforehand so attendance auto-selects the active shift by time</p>
          </div>
          <div class="flex-gap">
            ${
              shifts.length === 0
                ? `<button type="button" id="btn-seed-shifts" class="btn btn-secondary btn-sm">Add Standard 3 Shifts</button>`
                : ''
            }
            <button type="button" id="btn-new-shift" class="btn btn-primary btn-sm">+ Create Shift</button>
          </div>
        </div>

        ${
          auto
            ? `<div class="alert alert-success">
                <span><strong>Live Auto-Select Preview:</strong> Right now, incoming check-ins auto-select <strong>${escapeHtml(
                  auto.shift_name
                )}</strong> (Duty date: <span class="mono">${escapeHtml(auto.duty_date)}</span>).</span>
              </div>`
            : `<div class="alert alert-warning"><span>No active shifts configured yet. Create shifts below or click "Add Standard 3 Shifts".</span></div>`
        }

        ${
          shifts.length === 0
            ? `<div class="empty-state">No shifts created yet.</div>`
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Shift</th>
                      <th>Code</th>
                      <th>Time Window</th>
                      <th>Early Auto-Select</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${shifts
                      .map(
                        (sh) => `
                      <tr>
                        <td>
                          <span class="shift-chip" style="background:${escapeHtml(sh.color)};">
                            ${escapeHtml(sh.name)}
                          </span>
                        </td>
                        <td class="mono"><strong>${escapeHtml(sh.code)}</strong></td>
                        <td class="mono">${escapeHtml(formatHHMM12(sh.start_time))} – ${escapeHtml(
                          formatHHMM12(sh.end_time)
                        )}${
                          sh.end_time <= sh.start_time
                            ? ' <span class="text-muted">(overnight)</span>'
                            : ''
                        }</td>
                        <td class="mono">${sh.early_minutes} min before</td>
                        <td>
                          <span class="badge ${
                            Number(sh.is_active) === 1 ? 'badge-active' : 'badge-inactive'
                          }">${Number(sh.is_active) === 1 ? 'Active' : 'Inactive'}</span>
                        </td>
                        <td>
                          <div class="flex-gap">
                            <button type="button" class="btn btn-secondary btn-sm btn-edit-shift" data-id="${sh.id}">Edit</button>
                            <button type="button" class="btn btn-danger btn-sm btn-del-shift" data-id="${sh.id}">Delete</button>
                          </div>
                        </td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    const seedBtn = document.getElementById('btn-seed-shifts');
    if (seedBtn) {
      seedBtn.onclick = async () => {
        try {
          await apiPost('/api/shifts', { preset: 'standard' });
          showToast('Standard shifts created', 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    document.getElementById('btn-new-shift').onclick = () => openShiftModal(null);

    container.querySelectorAll('.btn-edit-shift').forEach((btn) => {
      btn.onclick = () => {
        const sh = shifts.find((s) => Number(s.id) === Number(btn.dataset.id));
        if (sh) openShiftModal(sh);
      };
    });

    container.querySelectorAll('.btn-del-shift').forEach((btn) => {
      btn.onclick = async () => {
        if (
          !confirm(
            'Delete this shift? Existing attendance logs will keep the shift name snapshot, and schedule cells using it will be cleared.'
          )
        ) {
          return;
        }
        try {
          await apiDelete(`/api/shifts/${btn.dataset.id}`);
          showToast('Shift deleted', 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    function openShiftModal(existing) {
      const isEdit = Boolean(existing);
      openModal(
        isEdit ? `Edit Shift — ${existing.name}` : 'Create Shift',
        `
        <form id="shift-form">
          <div class="form-row">
            <div class="form-group">
              <label>Shift Name</label>
              <input type="text" name="name" value="${escapeHtml(existing?.name || '')}" placeholder="e.g. Morning Shift" required />
            </div>
            <div class="form-group">
              <label>Short Code (for Schedule Grid)</label>
              <input type="text" name="code" value="${escapeHtml(existing?.code || '')}" maxlength="6" placeholder="e.g. M" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Start Time (24h)</label>
              <input type="time" name="start_time" value="${escapeHtml(existing?.start_time || '08:00')}" required />
            </div>
            <div class="form-group">
              <label>End Time (24h, overnight supported)</label>
              <input type="time" name="end_time" value="${escapeHtml(existing?.end_time || '16:00')}" required />
            </div>
          </div>
          <div class="form-group">
            <label>Early Auto-Select Window (min before shift start)</label>
            <input type="number" name="early_minutes" min="0" max="360" value="${existing?.early_minutes ?? 60}" required />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>Badge Color</label>
              <input type="color" name="color" value="${escapeHtml(existing?.color || '#15803d')}" />
            </div>
            <div class="form-group">
              <label>Sort Order</label>
              <input type="number" name="sort_order" value="${existing?.sort_order ?? shifts.length + 1}" />
            </div>
          </div>
          <div class="form-group">
            <label style="display:flex; align-items:center; gap:8px;">
              <input type="checkbox" name="is_active" ${
                !existing || Number(existing.is_active) === 1 ? 'checked' : ''
              } style="width:auto;" />
              Shift is active
            </label>
          </div>
          <button type="submit" class="btn btn-primary btn-block">${
            isEdit ? 'Save Shift' : 'Create Shift'
          }</button>
        </form>
      `,
        (bodyEl, close) => {
          bodyEl.querySelector('#shift-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = {
              name: fd.get('name'),
              code: fd.get('code'),
              start_time: fd.get('start_time'),
              end_time: fd.get('end_time'),
              early_minutes: Number(fd.get('early_minutes')),
              grace_minutes: existing?.grace_minutes ?? 15,
              color: fd.get('color'),
              sort_order: Number(fd.get('sort_order')),
              is_active: fd.get('is_active') === 'on',
            };

            try {
              if (isEdit) {
                await apiPut(`/api/shifts/${existing.id}`, payload);
                showToast('Shift updated', 'success');
              } else {
                await apiPost('/api/shifts', payload);
                showToast('Shift created', 'success');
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

export async function renderUsersView(container) {
  async function loadAndRender() {
    const data = await apiGet('/api/users');
    const users = data.users || [];

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Staff Users (Password-Only Login)</h2>
            <p class="card-subtitle">Each staff user signs in with just their unique password — no username needed</p>
          </div>
          <button type="button" id="btn-new-user" class="btn btn-primary btn-sm">+ Add Staff User</button>
        </div>

        ${
          users.length === 0
            ? `<div class="empty-state">No staff users yet. Click "+ Add Staff User" to create your first user.</div>`
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Role / Title</th>
                      <th>Status</th>
                      <th>Created</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${users
                      .map(
                        (u) => `
                      <tr>
                        <td><strong>${escapeHtml(u.name)}</strong></td>
                        <td>${escapeHtml(u.role_title || '—')}</td>
                        <td>
                          <span class="badge ${
                            Number(u.is_active) === 1 ? 'badge-active' : 'badge-inactive'
                          }">${Number(u.is_active) === 1 ? 'Active' : 'Inactive'}</span>
                        </td>
                        <td class="mono text-muted">${escapeHtml(
                          (u.created_at || '').slice(0, 10)
                        )}</td>
                        <td>
                          <div class="flex-gap">
                            <button type="button" class="btn btn-secondary btn-sm btn-edit-user" data-id="${u.id}">Edit / Reset Password</button>
                            <button type="button" class="btn btn-danger btn-sm btn-del-user" data-id="${u.id}">Delete</button>
                          </div>
                        </td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    document.getElementById('btn-new-user').onclick = () => openUserModal(null);

    container.querySelectorAll('.btn-edit-user').forEach((btn) => {
      btn.onclick = () => {
        const u = users.find((x) => Number(x.id) === Number(btn.dataset.id));
        if (u) openUserModal(u);
      };
    });

    container.querySelectorAll('.btn-del-user').forEach((btn) => {
      btn.onclick = async () => {
        const u = users.find((x) => Number(x.id) === Number(btn.dataset.id));
        if (
          !confirm(
            `Delete user "${u?.name || ''}"? This also removes their schedule and attendance logs.`
          )
        ) {
          return;
        }
        try {
          await apiDelete(`/api/users/${btn.dataset.id}`);
          showToast('User deleted', 'success');
          await loadAndRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    function openUserModal(existing) {
      const isEdit = Boolean(existing);
      openModal(
        isEdit ? `Edit Staff User — ${existing.name}` : 'Create Staff User',
        `
        <form id="user-form">
          <div class="form-group">
            <label>Display Name (shown in schedules & counters)</label>
            <input type="text" name="name" value="${escapeHtml(existing?.name || '')}" placeholder="e.g. Ayesha Rahman" required />
          </div>
          <div class="form-group">
            <label>Role / Position (optional)</label>
            <input type="text" name="role_title" value="${escapeHtml(existing?.role_title || '')}" placeholder="e.g. Barista, Cashier, Guard" />
          </div>
          <div class="form-group">
            <label>${
              isEdit
                ? 'New Unique Password (leave blank to keep current)'
                : 'Unique Login Password (min 3 chars)'
            }</label>
            <input type="text" name="password" placeholder="${
              isEdit ? 'Leave empty to keep existing password' : 'e.g. ayesha2026 or 4821'
            }" ${isEdit ? '' : 'required'} autocomplete="off" />
            <p class="text-muted" style="margin-top:4px;">Users log in using only this password, so every user must have a unique password.</p>
          </div>
          <div class="form-group">
            <label style="display:flex; align-items:center; gap:8px;">
              <input type="checkbox" name="is_active" ${
                !existing || Number(existing.is_active) === 1 ? 'checked' : ''
              } style="width:auto;" />
              User is active
            </label>
          </div>
          <button type="submit" class="btn btn-primary btn-block">${
            isEdit ? 'Save Changes' : 'Create User'
          }</button>
        </form>
      `,
        (bodyEl, close) => {
          bodyEl.querySelector('#user-form').onsubmit = async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = {
              name: fd.get('name'),
              role_title: fd.get('role_title'),
              is_active: fd.get('is_active') === 'on',
            };
            const pass = fd.get('password');
            if (pass) payload.password = pass;

            try {
              if (isEdit) {
                await apiPut(`/api/users/${existing.id}`, payload);
                showToast('User updated', 'success');
              } else {
                await apiPost('/api/users', payload);
                showToast('User created', 'success');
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

export async function renderSettingsView(container, state, onSettingsUpdated) {
  const settingsRes = await apiGet('/api/settings');
  const s = settingsRes.settings || state.settings;
  const wa = settingsRes.whatsapp || {
    enabled: false,
    provider: 'green_api',
    api_url: '',
    instance_id: '',
    api_token: '',
    group_id: '',
    notify_clock_in: true,
    notify_clock_out: true,
  };
  const tzInList = COMMON_TIMEZONES.includes(s.timezone);

  container.innerHTML = `
    <div class="stack-md">
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Site & Attendance Settings</h2>
              <p class="card-subtitle">Configure site timezone and auto-shift selection defaults</p>
            </div>
          </div>
          <form id="site-settings-form">
            <div class="form-group">
              <label>Site Name</label>
              <input type="text" name="site_name" value="${escapeHtml(s.site_name)}" required />
            </div>
            <div class="form-group">
              <label>Timezone (IANA)</label>
              <select id="tz-preset">
                ${COMMON_TIMEZONES.map(
                  (tz) =>
                    `<option value="${tz}" ${tz === s.timezone ? 'selected' : ''}>${tz}</option>`
                ).join('')}
                <option value="__custom__" ${!tzInList ? 'selected' : ''}>Custom IANA Timezone...</option>
              </select>
              <input
                type="text"
                name="timezone"
                id="tz-custom-input"
                value="${escapeHtml(s.timezone)}"
                style="margin-top:8px;"
                placeholder="e.g. Asia/Dhaka"
                required
              />
            </div>
            <div class="form-group">
              <label>Default Early Auto-Select Window (min)</label>
              <input type="number" name="auto_shift_early_minutes" min="0" max="360" value="${
                s.auto_shift_early_minutes
              }" required />
            </div>
            <div class="form-group">
              <label style="display:flex; align-items:center; gap:8px;">
                <input type="checkbox" name="allow_manual_shift_override" ${
                  s.allow_manual_shift_override ? 'checked' : ''
                } style="width:auto;" />
                Allow staff to manually switch from the auto-selected shift at clock-in
              </label>
            </div>
            <button type="submit" class="btn btn-primary">Save Settings</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Admin Credentials</h2>
              <p class="card-subtitle">Update your admin username and password</p>
            </div>
          </div>
          <form id="admin-creds-form">
            <div class="form-group">
              <label>Current Admin Password</label>
              <input type="password" name="current_password" required autocomplete="current-password" />
            </div>
            <div class="form-group">
              <label>New Username</label>
              <input type="text" name="new_username" value="${escapeHtml(
                state.auth.username || ''
              )}" required />
            </div>
            <div class="form-group">
              <label>Display Name</label>
              <input type="text" name="display_name" value="${escapeHtml(state.auth.name || '')}" />
            </div>
            <div class="form-group">
              <label>New Password (leave blank to keep current)</label>
              <input type="password" name="new_password" autocomplete="new-password" />
            </div>
            <button type="submit" class="btn btn-primary">Update Admin Credentials</button>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">WhatsApp Team Group Notifications</h2>
            <p class="card-subtitle">Automatically post Clock In, Shift Handover, and Clock Out updates to your team WhatsApp group</p>
          </div>
          <span class="badge ${wa.enabled ? 'badge-active' : 'badge-inactive'}">
            ${wa.enabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>

        <form id="whatsapp-settings-form">
          <div class="form-group">
            <label style="display:flex; align-items:center; gap:8px;">
              <input type="checkbox" name="enabled" ${wa.enabled ? 'checked' : ''} style="width:auto;" />
              Enable automatic WhatsApp group messages on Clock In & Clock Out
            </label>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>WhatsApp Gateway Provider</label>
              <select name="provider" id="wa-provider-select">
                <option value="green_api" ${wa.provider === 'green_api' ? 'selected' : ''}>Green API (Team Group · Free developer plan)</option>
                <option value="ultramsg" ${wa.provider === 'ultramsg' ? 'selected' : ''}>UltraMsg (Team Group)</option>
                <option value="webhook" ${wa.provider === 'webhook' ? 'selected' : ''}>Custom Webhook (n8n / Make / Evolution API)</option>
              </select>
            </div>
            <div class="form-group">
              <label id="wa-url-label">API Host URL (optional for Green API, required for Webhook)</label>
              <input type="text" name="api_url" id="wa-api-url" value="${escapeHtml(
                wa.api_url || ''
              )}" placeholder="https://api.green-api.com" />
            </div>
          </div>

          <div class="alert alert-info" id="wa-guide-box" style="margin-bottom:14px;"></div>

          <div class="form-row" id="wa-creds-row">
            <div class="form-group">
              <label>Instance ID</label>
              <input type="text" name="instance_id" id="wa-instance-id" value="${escapeHtml(
                wa.instance_id || ''
              )}" placeholder="e.g. 7103123456" />
            </div>
            <div class="form-group">
              <label>API Token (or Bearer Token for Webhook)</label>
              <input type="password" name="api_token" id="wa-api-token" value="${escapeHtml(
                wa.api_token || ''
              )}" placeholder="Paste API token" autocomplete="off" />
            </div>
          </div>

          <div class="form-group">
            <label>Team WhatsApp Group ID (ends with @g.us)</label>
            <div class="flex-gap">
              <input type="text" name="group_id" id="wa-group-id" value="${escapeHtml(
                wa.group_id || ''
              )}" placeholder="e.g. 120363012345678901@g.us" style="flex:1; min-width:220px;" />
              <button type="button" id="btn-wa-load-groups" class="btn btn-secondary">Load My Groups</button>
            </div>
            <div id="wa-groups-picker" class="hidden" style="margin-top:8px;">
              <select id="wa-groups-select"></select>
            </div>
          </div>

          <div class="flex-gap" style="margin-bottom:14px;">
            <label style="display:inline-flex; align-items:center; gap:7px; margin:0;">
              <input type="checkbox" name="notify_clock_in" ${
                wa.notify_clock_in ? 'checked' : ''
              } style="width:auto;" />
              Send on Clock In & Shift Switch
            </label>
            <label style="display:inline-flex; align-items:center; gap:7px; margin:0;">
              <input type="checkbox" name="notify_clock_out" ${
                wa.notify_clock_out ? 'checked' : ''
              } style="width:auto;" />
              Send on Clock Out
            </label>
          </div>

          <div class="flex-gap">
            <button type="submit" class="btn btn-primary">Save WhatsApp Settings</button>
            <button type="button" id="btn-wa-test" class="btn btn-secondary">Send Test Message</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const waProviderSel = document.getElementById('wa-provider-select');
  const waGuideBox = document.getElementById('wa-guide-box');
  const waUrlLabel = document.getElementById('wa-url-label');
  const waApiUrl = document.getElementById('wa-api-url');
  const waLoadGroupsBtn = document.getElementById('btn-wa-load-groups');

  const updateWaGuide = () => {
    const p = waProviderSel.value;
    if (p === 'green_api') {
      waUrlLabel.textContent = 'Green API Host URL (from your Green API dashboard, e.g. https://7103.api.greenapi.com)';
      waApiUrl.placeholder = 'https://api.green-api.com';
      waLoadGroupsBtn.classList.remove('hidden');
      waGuideBox.innerHTML = `<span><strong>Green API Quick Setup:</strong> 1) Create a free developer instance at <strong>green-api.com</strong> and scan the QR code with WhatsApp. 2) Paste your <strong>API URL</strong>, <strong>idInstance</strong>, and <strong>apiTokenInstance</strong>. 3) Click <strong>Load My Groups</strong> to pick your team group.</span>`;
    } else if (p === 'ultramsg') {
      waUrlLabel.textContent = 'API URL (not needed for UltraMsg)';
      waApiUrl.placeholder = '(Optional)';
      waLoadGroupsBtn.classList.remove('hidden');
      waGuideBox.innerHTML = `<span><strong>UltraMsg Quick Setup:</strong> 1) Create an instance at <strong>ultramsg.com</strong> and scan the QR code. 2) Paste your <strong>Instance ID</strong> and <strong>Token</strong>. 3) Click <strong>Load My Groups</strong> to select your team group.</span>`;
    } else {
      waUrlLabel.textContent = 'Webhook POST URL (required)';
      waApiUrl.placeholder = 'https://your-n8n-or-gateway-webhook-url';
      waLoadGroupsBtn.classList.add('hidden');
      waGuideBox.innerHTML = `<span><strong>Webhook Setup:</strong> Posts JSON <code>{ event, message, text, group_id, user_name, shift_name, clock_in_at, clock_out_at, duration_minutes }</code> to your n8n, Make, or Evolution API endpoint.</span>`;
    }
  };
  waProviderSel.onchange = updateWaGuide;
  updateWaGuide();

  const readWaPayload = () => {
    const fd = new FormData(document.getElementById('whatsapp-settings-form'));
    return {
      enabled: fd.get('enabled') === 'on',
      provider: fd.get('provider'),
      api_url: fd.get('api_url') || '',
      instance_id: fd.get('instance_id') || '',
      api_token: fd.get('api_token') || '',
      group_id: fd.get('group_id') || '',
      notify_clock_in: fd.get('notify_clock_in') === 'on',
      notify_clock_out: fd.get('notify_clock_out') === 'on',
    };
  };

  waLoadGroupsBtn.onclick = async () => {
    waLoadGroupsBtn.disabled = true;
    waLoadGroupsBtn.textContent = 'Loading...';
    try {
      const res = await apiPost('/api/settings/whatsapp-groups', {
        whatsapp: readWaPayload(),
      });
      const groups = res.groups || [];
      const pickerWrap = document.getElementById('wa-groups-picker');
      const pickerSel = document.getElementById('wa-groups-select');
      if (groups.length === 0) {
        showToast('No WhatsApp groups found on this account yet', 'error');
        pickerWrap.classList.add('hidden');
      } else {
        pickerSel.innerHTML =
          `<option value="">-- Select a WhatsApp Group (${groups.length} found) --</option>` +
          groups
            .map(
              (g) =>
                `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${escapeHtml(
                  g.id
                )})</option>`
            )
            .join('');
        pickerWrap.classList.remove('hidden');
        pickerSel.onchange = () => {
          if (pickerSel.value) {
            document.getElementById('wa-group-id').value = pickerSel.value;
          }
        };
        showToast(`Loaded ${groups.length} WhatsApp group(s)`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      waLoadGroupsBtn.disabled = false;
      waLoadGroupsBtn.textContent = 'Load My Groups';
    }
  };

  document.getElementById('whatsapp-settings-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await apiPut('/api/settings', { whatsapp: readWaPayload() });
      showToast('WhatsApp settings saved', 'success');
      if (onSettingsUpdated) onSettingsUpdated();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('btn-wa-test').onclick = async () => {
    const btn = document.getElementById('btn-wa-test');
    btn.disabled = true;
    btn.textContent = 'Sending...';
    try {
      await apiPost('/api/settings/whatsapp-test', { whatsapp: readWaPayload() });
      showToast('Test WhatsApp message sent to your group!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Test Message';
    }
  };

  const tzPreset = document.getElementById('tz-preset');
  const tzInput = document.getElementById('tz-custom-input');
  tzPreset.onchange = () => {
    if (tzPreset.value !== '__custom__') {
      tzInput.value = tzPreset.value;
    }
  };

  document.getElementById('site-settings-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiPut('/api/settings', {
        site_name: fd.get('site_name'),
        timezone: fd.get('timezone'),
        auto_shift_early_minutes: Number(fd.get('auto_shift_early_minutes')),
        allow_manual_shift_override: fd.get('allow_manual_shift_override') === 'on',
      });
      state.settings = res.settings;
      showToast('Settings saved', 'success');
      if (onSettingsUpdated) onSettingsUpdated();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('admin-creds-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiPut('/api/settings', {
        admin_credentials: {
          current_password: fd.get('current_password'),
          new_username: fd.get('new_username'),
          display_name: fd.get('display_name'),
          new_password: fd.get('new_password'),
        },
      });
      showToast('Admin credentials updated', 'success');
      if (onSettingsUpdated) onSettingsUpdated(true);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
}
