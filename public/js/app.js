import { apiGet, apiPost, escapeHtml, showToast } from './api.js';
import {
  renderSettingsView,
  renderShiftsView,
  renderUsersView,
} from './views/admin.js';
import { renderAttendanceView } from './views/attendance.js';
import { renderCounterView } from './views/counter.js';
import { renderScheduleView } from './views/schedule.js';

const appEl = document.getElementById('app');

const state = {
  auth: null,
  settings: {
    site_name: 'WildRoot Attendance',
    timezone: 'Asia/Dhaka',
    auto_shift_early_minutes: 60,
    late_grace_minutes: 15,
    allow_manual_shift_override: true,
  },
  activeTab: 'attendance',
  loginMode: 'user', // 'user' | 'admin'
  selectedClockUserId: null,
  scheduleMonth: null,
  tickerId: null,
};

function clearTicker() {
  if (state.tickerId) {
    clearInterval(state.tickerId);
    state.tickerId = null;
  }
}

function registerTicker(fn) {
  clearTicker();
  state.tickerId = setInterval(fn, 1000);
}

async function boot() {
  clearTicker();
  try {
    const me = await apiGet('/api/auth/me');
    state.settings = me.settings || state.settings;
    state.auth = me.authenticated ? me.auth : null;
    document.title = state.settings.site_name || 'WildRoot Attendance';

    if (!state.auth) {
      renderLogin();
    } else {
      await renderShell();
    }
  } catch (err) {
    renderSetupError(err.message);
  }
}

function renderSetupError(message) {
  appEl.innerHTML = `
    <div class="auth-shell">
      <div class="auth-card" style="max-width:560px;">
        <div class="brand-mark">
          <div class="brand-icon">WR</div>
          <div>
            <div class="brand-title">Setup Required</div>
            <div class="brand-sub">Cloudflare D1 database configuration needed</div>
          </div>
        </div>
        <div class="alert alert-danger">
          <span>${escapeHtml(message)}</span>
        </div>
        <p class="text-muted" style="margin-bottom:14px;">
          In <strong>Cloudflare Pages Dashboard → Settings → Bindings</strong>, bind a D1 database with variable name <code>DB</code> and redeploy. All tables are created automatically on first load.
        </p>
        <button type="button" id="btn-retry-boot" class="btn btn-primary btn-block">Retry Connection</button>
      </div>
    </div>
  `;
  document.getElementById('btn-retry-boot').onclick = boot;
}

function renderLogin() {
  clearTicker();
  const isUserMode = state.loginMode === 'user';

  appEl.innerHTML = `
    <div class="auth-shell">
      <div class="auth-card">
        <div class="brand-mark">
          <div class="brand-icon">WR</div>
          <div>
            <div class="brand-title">${escapeHtml(state.settings.site_name)}</div>
            <div class="brand-sub">Shift Attendance & 1-Month Schedule</div>
          </div>
        </div>

        <div class="segmented" role="tablist">
          <button type="button" id="tab-mode-user" class="${isUserMode ? 'active' : ''}">
            Staff Password
          </button>
          <button type="button" id="tab-mode-admin" class="${!isUserMode ? 'active' : ''}">
            Admin Login
          </button>
        </div>

        <div id="login-error" class="alert alert-danger hidden"></div>

        ${
          isUserMode
            ? `<form id="login-user-form">
                <div class="form-group">
                  <label for="user-password">Staff Password (No Username Needed)</label>
                  <input
                    type="password"
                    id="user-password"
                    name="password"
                    placeholder="Enter your staff password"
                    autocomplete="current-password"
                    autofocus
                    required
                  />
                </div>
                <button type="submit" class="btn btn-primary btn-block btn-lg">Sign In</button>
              </form>`
            : `<form id="login-admin-form">
                <div class="form-group">
                  <label for="admin-username">Admin Username</label>
                  <input
                    type="text"
                    id="admin-username"
                    name="username"
                    placeholder="Enter admin username"
                    autocomplete="username"
                    autofocus
                    required
                  />
                </div>
                <div class="form-group">
                  <label for="admin-password">Admin Password</label>
                  <input
                    type="password"
                    id="admin-password"
                    name="password"
                    placeholder="Enter admin password"
                    autocomplete="current-password"
                    required
                  />
                </div>
                <button type="submit" class="btn btn-primary btn-block btn-lg">Sign In as Admin</button>
              </form>`
        }
      </div>
    </div>
  `;

  document.getElementById('tab-mode-user').onclick = () => {
    state.loginMode = 'user';
    renderLogin();
  };
  document.getElementById('tab-mode-admin').onclick = () => {
    state.loginMode = 'admin';
    renderLogin();
  };

  const errBox = document.getElementById('login-error');
  const showErr = (msg) => {
    errBox.textContent = msg;
    errBox.classList.remove('hidden');
  };

  const userForm = document.getElementById('login-user-form');
  if (userForm) {
    userForm.onsubmit = async (e) => {
      e.preventDefault();
      errBox.classList.add('hidden');
      const btn = userForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const fd = new FormData(userForm);
        await apiPost('/api/auth/login-user', { password: fd.get('password') });
        state.activeTab = 'attendance';
        await boot();
      } catch (err) {
        showErr(err.message);
        btn.disabled = false;
      }
    };
  }

  const adminForm = document.getElementById('login-admin-form');
  if (adminForm) {
    adminForm.onsubmit = async (e) => {
      e.preventDefault();
      errBox.classList.add('hidden');
      const btn = adminForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const fd = new FormData(adminForm);
        await apiPost('/api/auth/login-admin', {
          username: fd.get('username'),
          password: fd.get('password'),
        });
        state.activeTab = 'attendance';
        await boot();
      } catch (err) {
        showErr(err.message);
        btn.disabled = false;
      }
    };
  }
}

async function renderShell() {
  const isAdmin = state.auth.role === 'admin';
  const tabs = isAdmin
    ? [
        { id: 'attendance', label: 'Attendance' },
        { id: 'counter', label: 'Counter & Duty Log' },
        { id: 'schedule', label: '1-Month Schedule' },
        { id: 'shifts', label: 'Shifts' },
        { id: 'users', label: 'Users' },
        { id: 'settings', label: 'Settings' },
      ]
    : [
        { id: 'attendance', label: 'Attendance' },
        { id: 'counter', label: 'Counter & Duty Log' },
        { id: 'schedule', label: '1-Month Schedule' },
      ];

  if (!tabs.some((t) => t.id === state.activeTab)) {
    state.activeTab = 'attendance';
  }

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="topbar-brand">
          <div class="brand-icon">WR</div>
          <div>
            <div style="font-weight:700; font-size:15px; line-height:1.2;">${escapeHtml(
              state.settings.site_name
            )}</div>
            <div class="text-muted mono" style="font-size:11px;">${escapeHtml(
              state.settings.timezone
            )}</div>
          </div>
        </div>

        <nav class="nav-tabs" aria-label="Primary Navigation">
          ${tabs
            .map(
              (t) => `
            <button type="button" class="nav-tab ${
              state.activeTab === t.id ? 'active' : ''
            }" data-tab="${t.id}">
              ${escapeHtml(t.label)}
            </button>`
            )
            .join('')}
        </nav>

        <div class="topbar-user">
          <span class="user-pill">
            <span>${escapeHtml(state.auth.name)}</span>
            <span class="role-tag ${isAdmin ? 'admin' : ''}">${
    isAdmin ? 'Admin' : 'Staff'
  }</span>
          </span>
          <button type="button" id="btn-logout" class="btn btn-secondary btn-sm">Logout</button>
        </div>
      </div>
    </header>

    <main class="main-container">
      ${
        isAdmin && state.auth.is_default_password
          ? `<div class="alert alert-warning" id="default-pass-banner">
              <span><strong>Security Reminder:</strong> You are using the initial default admin password. Please change it in Settings.</span>
              <button type="button" id="btn-goto-settings" class="btn btn-secondary btn-sm">Change Password</button>
            </div>`
          : ''
      }
      <div id="view-root"></div>
    </main>
  `;

  document.getElementById('btn-logout').onclick = async () => {
    clearTicker();
    await apiPost('/api/auth/logout', {});
    state.auth = null;
    renderLogin();
  };

  const gotoSettingsBtn = document.getElementById('btn-goto-settings');
  if (gotoSettingsBtn) {
    gotoSettingsBtn.onclick = () => {
      state.activeTab = 'settings';
      renderShell();
    };
  }

  appEl.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.onclick = () => {
      state.activeTab = btn.dataset.tab;
      renderShell();
    };
  });

  await renderActiveView();
}

async function renderActiveView() {
  clearTicker();
  const viewRoot = document.getElementById('view-root');
  viewRoot.innerHTML = `<div class="card"><div class="empty-state">Loading...</div></div>`;

  try {
    if (state.activeTab === 'attendance') {
      await renderAttendanceView(viewRoot, state, registerTicker);
    } else if (state.activeTab === 'counter') {
      await renderCounterView(viewRoot, state);
    } else if (state.activeTab === 'schedule') {
      await renderScheduleView(viewRoot, state);
    } else if (state.activeTab === 'shifts') {
      await renderShiftsView(viewRoot);
    } else if (state.activeTab === 'users') {
      await renderUsersView(viewRoot);
    } else if (state.activeTab === 'settings') {
      await renderSettingsView(viewRoot, state, (reloadAuth) => {
        if (reloadAuth) boot();
        else renderShell();
      });
    }
  } catch (err) {
    if (err.status === 401) {
      state.auth = null;
      renderLogin();
      return;
    }
    showToast(err.message, 'error');
    viewRoot.innerHTML = `<div class="alert alert-danger"><span>${escapeHtml(
      err.message
    )}</span></div>`;
  }
}

boot();
