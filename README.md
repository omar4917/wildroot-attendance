# WildRoot Attendance

A lightweight, zero-build-step shift attendance and 1-month schedule management web application designed for **Cloudflare Pages**, **Cloudflare Pages Functions**, and **Cloudflare D1** with native **GitHub CI/CD**.

---

## Key Features

- **Password-Only Staff Login**
  - Staff members sign in with **just their unique password** — no username required.
  - Passwords are stored using PBKDF2-SHA256 (`100,000` iterations) with an HMAC-SHA256 lookup hash to enforce uniqueness across all staff accounts.
- **Full Admin Authority (Create to Delete)**
  - Admins authenticate with **username + password** and manage everything:
    - **Users**: Create, edit, activate/deactivate, reset passwords, and delete staff accounts.
    - **Shifts**: Prior shift creation with custom start/end times, overnight shift support (e.g., `22:00–06:00` or `16:00–00:00`), early check-in auto-selection windows, late grace periods, and badge colors.
    - **Attendance Logs**: Add manual records, edit clock-in/out times, shift, status, or notes, and delete records.
    - **1-Month Schedule**: Assign shifts and off days, bulk fill, copy previous month, or clear month.
    - **Settings**: Configure site name, IANA timezone, default auto-shift/grace windows, manual shift override toggle, and admin credentials.
- **Time-Aware Auto Shift Selection**
  - Automatically selects the matching pre-created shift at clock-in based on the current time in the configured timezone, early check-in window, overnight rollover, and today's scheduled shift.
- **Attendance Counter (With Shift Included & Duty History)**
  - Live **Currently On Duty** roster.
  - Per-user and per-shift attendance counters (total duties, hours worked, on-time vs. late, scheduled off days, and per-shift breakdown).
  - **"When Who Was In Duty"** timeline grouped by duty date and shift, plus CSV export.
- **1-Month Schedule Maker**
  - Interactive monthly matrix (Staff × Days `1..31`) supporting shifts and **OFF** days.
  - Includes a click-to-paint brush mode, bulk weekly off-day & shift pattern filler, copy from previous month, and month clear.

---

## Tech Stack & Architecture

- **Frontend**: Vanilla HTML, CSS, and ES Modules in `public/` (zero bundler or build step required).
- **Backend**: Cloudflare Pages Functions (`functions/api/*`) using Web Crypto API (`crypto.subtle`) and `Intl.DateTimeFormat`.
- **Database**: Cloudflare D1 (SQLite). Tables, default settings, and the initial admin account are **auto-created on first request** via `functions/_lib/db.js` (also documented in `migrations/0001_init.sql`).

### Project Structure

```text
├── public/                     # Static frontend served by Cloudflare Pages
│   ├── index.html
│   ├── css/styles.css
│   └── js/
│       ├── api.js              # API client, timezone & formatting helpers
│       ├── app.js              # Auth gate, navigation, state management
│       └── views/
│           ├── attendance.js   # Clock in/out console & live duty board
│           ├── counter.js      # Shift counters, duty history & CSV export
│           ├── schedule.js     # 1-month schedule maker (shifts & off days)
│           └── admin.js        # Shifts, users & settings management
├── functions/                  # Cloudflare Pages Functions API
│   ├── _lib/
│   │   ├── crypto.js           # PBKDF2, HMAC-SHA256 & signed HttpOnly cookies
│   │   ├── db.js               # D1 auto-schema bootstrap & auth guards
│   │   └── time.js             # Timezone math & auto shift selection
│   └── api/
│       ├── _middleware.js      # Request bootstrap & JSON error wrapper
│       ├── auth/               # me, login-user, login-admin, logout
│       ├── attendance/         # status, clock-in, clock-out, CRUD & counters
│       ├── schedule/           # 1-month schedule CRUD & bulk operations
│       ├── shifts/             # Prior shift creation & management
│       ├── users/              # Staff management (unique passwords)
│       └── settings/           # Site settings & admin credentials
├── migrations/0001_init.sql    # Reference D1 schema
├── seed.sql                    # Optional starter shifts (Morning/Evening/Night)
└── wrangler.toml               # Cloudflare Pages configuration
```

---

## Zero-CLI Deployment (GitHub → Cloudflare Pages CI/CD)

1. **Create a D1 Database** in **Cloudflare Dashboard → Storage & Databases → D1 SQL Database → Create** (e.g., `wildroot-attendance-db`).
2. **Connect this GitHub Repo to Cloudflare Pages** (**Workers & Pages → Create → Pages → Connect to Git**):
   - **Framework preset**: `None`
   - **Build command**: *(leave empty)*
   - **Build output directory**: `public`
   - Click **Save and Deploy**.
3. **Bind the D1 Database**:
   - Open your Pages project → **Settings → Bindings** (or **Functions → D1 database bindings**).
   - Add a **D1 database** binding:
     - **Variable name**: `DB`
     - **D1 database**: `wildroot-attendance-db`
   - Go to **Deployments** and **Retry deployment** once so the binding becomes active.
4. **First Sign-In & Setup**:
   - Visit your `*.pages.dev` URL. All D1 tables initialize automatically on the first request.
   - Switch to **Admin Login** and sign in with `admin` / `admin123` (or configure `ADMIN_USERNAME` / `ADMIN_PASSWORD` in Pages Environment Variables before first boot).
   - Change the default admin password immediately in **Settings**.
   - Create shifts in **Shifts** (or click **Add Standard 3 Shifts**), add staff in **Users**, and build your monthly roster in **1-Month Schedule**.

---

## Optional Environment Variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `DEFAULT_TIMEZONE` | Default IANA timezone (also editable in Admin Settings) | `Asia/Dhaka` |
| `ADMIN_USERNAME` | Initial admin username on first boot | `admin` |
| `ADMIN_PASSWORD` | Initial admin password on first boot | `admin123` |
| `AUTH_SECRET` | Secret for signing session cookies | Auto-generated in D1 |
| `PASSWORD_PEPPER` | Secret for staff password lookup hashes | Auto-generated in D1 |
