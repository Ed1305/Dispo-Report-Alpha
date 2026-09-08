# Move Dispo-Report Alpha to another PC

Use this guide on the **new PC** (VS Code). The old PC must **not** run the scheduler at the same time or WhatsApp will get duplicate reports.

---

## Part A — Stop scheduler on the OLD PC (this machine)

1. Open the project folder in File Explorer.
2. Double-click **`stop-scheduler-here.bat`**.
3. Confirm PM2 shows no `dispo-report-alpha` process:
   ```powershell
   pm2 status
   ```

---

## Part B — Copy project to the NEW PC

Copy the whole folder **`Dispo-Report - Alpha`** to the new PC, for example:

```
C:\Projects\Dispo-Report - Alpha
```

**Include:**
- All `.cjs` files, `package.json`, `ecosystem.config.cjs`, `scripts\`, etc.
- **`.env`** (required — has Vicidial + WhatsApp credentials)

**Do not copy:**
- `node_modules\` (reinstall on the new PC)
- Optional: `logs\` (fresh logs on new PC is fine)

You can use a USB drive, OneDrive, or zip the folder.

---

## Part C — Install on the NEW PC (VS Code)

### 1. Prerequisites

Install on the new PC if missing:

| Tool | Download |
|------|----------|
| **Node.js** LTS (20 or 22) | https://nodejs.org |
| **Git** (optional) | https://git-scm.com |

Open **VS Code** → **Terminal** → **New Terminal** (PowerShell or CMD).

### 2. One-command setup

```bat
cd "C:\Projects\Dispo-Report - Alpha"
setup-other-pc.bat
```

This will:
- run `npm install`
- apply the Node 26 image-rendering fix
- validate `.env` with `check-system.cjs`
- install PM2 if needed
- start **`dispo-report-alpha`** in the background (no window)
- save PM2 so it survives restarts
- add a silent **Startup** script so it runs after reboot/logon

### 3. Verify it works

```powershell
pm2 status
```

You should see `dispo-report-alpha` **online**.

```powershell
curl http://localhost:3849/health
```

Or open in a browser: **http://localhost:3849/health**

Check:
- `"enabled": true`
- `"schedules"`: 09:00, 12:00, 15:00 Mon–Fri
- `"nextRuns"` shows upcoming times

### 4. Send a missed slot (if needed)

If you set up after 09:00 and need that slot today:

```bat
node run-cron-now.cjs 09
node run-cron-now.cjs 12
node run-cron-now.cjs 15
```

Use only the slot(s) that were skipped. Duplicate protection prevents sending the same slot twice on the same day.

---

## Schedule (Africa/Johannesburg)

| Slot | Cron | Weekdays |
|------|------|----------|
| Morning | 09:00 | Mon–Fri |
| Midday | 12:00 | Mon–Fri |
| Afternoon | 15:00 | Mon–Fri |

WhatsApp group: **Alpha Internal Production**  
Port: **3849** (dashboard + health API)

---

## Useful commands (new PC)

```powershell
pm2 status                          # is it running?
pm2 logs dispo-report-alpha         # live logs
pm2 restart dispo-report-alpha      # restart scheduler
pm2 stop dispo-report-alpha           # stop (maintenance)
node run-cron-now.cjs 09              # manual send, slot 09
node check-system.cjs                 # test Vicidial + Green API config
```

---

## `.env` on the new PC (must match)

Your `.env` should look like this (values already set on the old PC):

```env
PORT=3849

VICIDIAL_SERVER_URL=http://alpha1.onvoip.co.za/vicidial/AST_agent_performance_detail.php
VICIDIAL_USERNAME=kamjal001
VICIDIAL_PASSWORD=...

GREEN_API_ID_INSTANCE=7107643662
GREEN_API_TOKEN=...
GREEN_API_GROUP_ID=120363028290712457@g.us

CRON_ENABLED=true
CRON_TIMEZONE=Africa/Johannesburg
CRON_SEND_DELAY_MS=5000
CRON_DISPOSITIONS=CALLBK,CC,CNP,DNC,DNQ,DNQCV,NI,SALE
VICIDIAL_USER_GROUPS=TeamThanduxolo,TeamAyabonga,TeamKhayalethu,TeamIsipho,Trainees
CRON_FETCH_RETRIES=3
CRON_SEND_RETRIES=3
```

Copy the real `.env` from the old PC — do not commit it to Git.

---

## Resilience (same as old PC)

- **PM2** auto-restarts the app if it crashes.
- **Catch-up**: if the PC was off or offline at 09:00/12:00/15:00, the scheduler retries incomplete slots within ~2 hours after boot.
- **Startup folder**: `pm2-resurrect-hidden.vbs` starts the app silently at Windows logon (no CMD window).
- **Cursor / VS Code closed**: scheduler keeps running — PM2 is independent of the editor.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Missing required environment variables` | Copy `.env` from old PC into project root |
| Image send fails on Node 26 | Run `node scripts/fix-yargs-node26.cjs` then `pm2 restart dispo-report-alpha` |
| Port 3849 in use | Change `PORT=` in `.env` and restart PM2 |
| Duplicate WhatsApp messages | Stop scheduler on **old** PC with `stop-scheduler-here.bat` |
| Missed slot after move | `node run-cron-now.cjs 09` (or 12 / 15) |

---

## Important: only ONE PC should run Alpha

Never run `dispo-report-alpha` on two machines at once. Both would send to the same WhatsApp group at 09:00, 12:00, and 15:00.
