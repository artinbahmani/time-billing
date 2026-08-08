# time-billing

Freelance time tracking and billing: live timer, weekly timesheets, client reports, invoice generation. Vanilla JS, no dependencies

## Features

- Clients with email, currency (ISO 4217) and default hourly rate
- Projects per client with rate override (or inherit client rate) and rounding rule: none / 15 min / 30 min
- Live start/stop timer that persists across page reloads via localStorage, with optional work note
- Manual time entry (date + hours/minutes), rounded per the project's rule
- Edit and delete any unbilled entry; billed entries are locked to keep invoices consistent
- Timesheet view: week by day, entries grouped by project, per-day subtotals and week total, prev/next navigation
- Reports: hours and revenue per client for any month, with an inline SVG bar chart
- Invoice generation from unbilled entries: pick client + date range, preview line items grouped per day/project, mark as billed, print to PDF via the browser's print dialog
- Saved invoices list with view / print / delete (deleting releases entries back to unbilled)
- JSON export and import for backup, one-click sample seed data, full wipe
- Keyboard: Space starts/stops the timer

## Run

Open index.html in any modern browser. No build step, no dependencies.

## Usage

1. Start on the **Clients** tab (sample data is pre-loaded) — add clients and projects, set rates and rounding.
2. **Timer** tab: pick a project, hit Start (or Space). The session survives a reload; stopping applies rounding and saves an entry.
3. **Timesheet**: review the week, edit/delete entries inline.
4. **Reports**: pick a month for per-client hours/revenue and the bar chart.
5. **Invoices**: pick a client and date range → Preview → Mark as billed → Print / Save as PDF.

## Tech notes

- Single localStorage key holds the whole state; the live timer stores only `startTs`, so a reload resumes the clock exactly.
- Rounding is applied once at entry creation (timer stop or manual add) — stored durations are always billable durations.
- Invoice line items are grouped by date+project from unbilled entries; entries are then locked with an `invoiceId` so history can't be edited under a saved invoice.
- Print-to-PDF uses a dedicated print stylesheet: the app chrome is hidden and only the invoice sheet renders on paper.

## Roadmap

- CSV export of entries and invoices
- Multiple invoice templates and logo/branding options
- FX-converted grand total for multi-currency months in reports
- Per-entry tags and filtering in the timesheet
- Retainer/recurring invoice support
- Optional per-entry rounding override at entry time
