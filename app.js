'use strict';
/*
 * app.js — UI rendering and event handling. Depends on Store (store.js).
 * Plain script (no modules) so the app works from file:// with a double-click.
 */

const $ = sel => document.querySelector(sel);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtMin = m => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`;
const fmtHours = m => (m / 60).toFixed(2);

function fmtMoney(amount, currency) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`;
  }
}

const fmtDate = ds => {
  const d = new Date(ds + 'T00:00:00');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

// ---------- UI state ----------
let weekOffset = 0;                     // 0 = current week
let reportMonth = Store.dateStr(new Date()).slice(0, 7); // 'YYYY-MM'
let draftInvoice = null;                // unsaved preview: {clientId, from, to, entries, items, ...}

// ============================================================
// Tabs
// ============================================================
$('#tabs').addEventListener('click', e => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === btn));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab));
});

// ============================================================
// Modal
// ============================================================
const field = (name, label, val = '', type = 'text', attrs = '') =>
  `<label class="fld"><span>${label}</span><input name="${name}" type="${type}" value="${esc(val)}" ${attrs}></label>`;

const selectField = (name, label, options, selected) =>
  `<label class="fld"><span>${label}</span><select name="${name}">${
    options.map(o => `<option value="${esc(o.v)}"${o.v === selected ? ' selected' : ''}>${esc(o.t)}</option>`).join('')
  }</select></label>`;

function projectOptions(selected) {
  return Store.projects().map(p => {
    const c = Store.client(p.clientId);
    return { v: p.id, t: `${c ? c.name : '?'} — ${p.name}` };
  }).map(o => ({ ...o, selected: o.v === selected }));
}

function openModal(title, bodyHTML, onSubmit) {
  const m = $('#modal');
  m.innerHTML = `
    <div class="modal-backdrop" data-close></div>
    <form class="modal-card" id="modal-form">
      <h3>${esc(title)}</h3>
      ${bodyHTML}
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`;
  m.hidden = false;
  m.querySelectorAll('[data-close]').forEach(el =>
    el.addEventListener('click', () => { m.hidden = true; }));
  $('#modal-form').addEventListener('submit', ev => {
    ev.preventDefault();
    // onSubmit returns false when validation fails — keep the modal open then.
    if (onSubmit(new FormData(ev.target)) !== false) m.hidden = true;
  });
  const first = m.querySelector('input, select');
  if (first) first.focus();
}

// ============================================================
// Forms (client / project / entry)
// ============================================================
function clientForm(c = {}) {
  openModal(c.id ? 'Edit client' : 'New client', `
    ${field('name', 'Name', c.name || '', 'text', 'required')}
    ${field('email', 'Email', c.email || '', 'email', 'placeholder="billing@client.com"')}
    ${field('currency', 'Currency (ISO 4217)', c.currency || 'USD', 'text', 'required minlength="3" maxlength="3"')}
    ${field('rate', 'Default hourly rate', c.rate ?? '', 'number', 'required min="0" step="0.01"')}
  `, fd => {
    const data = {
      name: fd.get('name').trim(),
      email: fd.get('email').trim(),
      currency: fd.get('currency').trim().toUpperCase(),
      rate: parseFloat(fd.get('rate')) || 0,
    };
    if (!data.name) return false;
    c.id ? Store.updateClient(c.id, data) : Store.addClient(data);
    renderAll();
  });
}

function projectForm(clientId, p = {}) {
  openModal(p.id ? 'Edit project' : 'New project', `
    ${field('name', 'Project name', p.name || '', 'text', 'required')}
    ${field('rate', `Hourly rate (blank = client default)`, p.rate ?? '', 'number', 'min="0" step="0.01"')}
    ${selectField('rounding', 'Rounding rule', [
      { v: '0',  t: 'None (exact minutes)' },
      { v: '15', t: 'Round to 15 minutes' },
      { v: '30', t: 'Round to 30 minutes' },
    ], p.rounding || '0')}
  `, fd => {
    const name = fd.get('name').trim();
    if (!name) return false;
    const rawRate = fd.get('rate');
    const data = {
      name,
      rate: rawRate === '' || rawRate === null ? null : parseFloat(rawRate),
      rounding: fd.get('rounding'),
    };
    p.id ? Store.updateProject(p.id, data) : Store.addProject({ clientId, ...data });
    renderAll();
  });
}

function entryForm(e) {
  openModal('Edit entry', `
    ${selectField('projectId', 'Project', projectOptions(e.projectId), e.projectId)}
    ${field('date', 'Date', e.date, 'date', 'required')}
    <div class="fld-row">
      ${field('hours', 'Hours', Math.floor(e.minutes / 60), 'number', 'required min="0" max="23"')}
      ${field('minutes', 'Minutes', e.minutes % 60, 'number', 'required min="0" max="59"')}
    </div>
    ${field('note', 'Note', e.note, 'text')}
  `, fd => {
    const minutes = (parseInt(fd.get('hours'), 10) || 0) * 60 + (parseInt(fd.get('minutes'), 10) || 0);
    if (minutes <= 0) { alert('Duration must be greater than zero.'); return false; }
    Store.updateEntry(e.id, {
      projectId: fd.get('projectId'),
      date: fd.get('date'),
      minutes,
      note: fd.get('note').trim(),
    });
    renderAll();
  });
}

// ============================================================
// Rendering
// ============================================================
function entryRowHTML(e, { showProject = true } = {}) {
  const p = Store.project(e.projectId);
  const c = p && Store.client(p.clientId);
  const billed = !!e.invoiceId;
  return `<div class="entry-row">
    <span class="e-note">${e.note ? esc(e.note) : '<em>no note</em>'}</span>
    ${showProject ? `<span class="e-proj">${esc(c ? c.name : '?')} · ${esc(p ? p.name : '?')}</span>` : ''}
    <span class="e-dur">${fmtMin(e.minutes)}</span>
    ${billed
      ? '<span class="tag billed">billed</span>'
      : `<button class="icon" data-action="entry-edit" data-id="${e.id}" title="Edit">✎</button>
         <button class="icon danger" data-action="entry-del" data-id="${e.id}" title="Delete">✕</button>`}
  </div>`;
}

// Rebuilds a project <select> only when the project list actually changed,
// so the 500ms timer tick doesn't close an open dropdown.
const projSigCache = {};
function projectSelectHTML(sel, selected) {
  const el = $(sel);
  const sig = Store.projects().map(p => p.id + p.name + p.clientId).join('|');
  if (projSigCache[sel] !== sig) {
    projSigCache[sel] = sig;
    el.innerHTML = Store.projects().map(p => {
      const c = Store.client(p.clientId);
      return `<option value="${p.id}">${esc(c ? c.name : '?')} — ${esc(p.name)}</option>`;
    }).join('') || '<option value="">— create a project first —</option>';
  }
  if (selected && el.value !== selected) el.value = selected;
}

// ---------- timer tab ----------
function renderTimer() {
  const t = Store.timer();
  const btn = $('#timer-toggle');
  const display = $('#timer-display');
  const status = $('#timer-status');

  if (t) {
    const secs = Math.max(0, Math.floor((Date.now() - t.startTs) / 1000));
    const h = String(Math.floor(secs / 3600)).padStart(2, '0');
    const m = String(Math.floor(secs / 60) % 60).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    display.textContent = `${h}:${m}:${s}`;
    const p = Store.project(t.projectId);
    const c = p && Store.client(p.clientId);
    status.textContent = `Running: ${c ? c.name : '?'} — ${p ? p.name : '?'}${t.note ? ' · ' + t.note : ''}`;
    btn.textContent = '■ Stop & save';
    btn.classList.add('running');
  } else {
    display.textContent = '00:00:00';
    status.textContent = 'No active session';
    btn.textContent = '▶ Start';
    btn.classList.remove('running');
  }

  const sel = $('#timer-project');
  const keep = sel.value;
  projectSelectHTML('#timer-project', (t && t.projectId) || keep);
  $('#timer-note').value = t ? t.note : $('#timer-note').value;
}

function renderManualForm() {
  projectSelectHTML('#manual-project', $('#manual-project').value);
  if (!$('#manual-date').value) $('#manual-date').value = Store.dateStr(new Date());
}

function renderRecent() {
  const list = Store.entries()
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 8);
  $('#recent-entries').innerHTML = list.length
    ? list.map(e => entryRowHTML(e)).join('')
    : '<div class="empty">No entries yet — start the timer or add one manually.</div>';
}

// ---------- timesheet ----------
function mondayOf(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

function renderTimesheet() {
  const mon = mondayOf(new Date());
  mon.setDate(mon.getDate() + weekOffset * 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon); d.setDate(d.getDate() + i); return d;
  });
  const todayStr = Store.dateStr(new Date());

  $('#week-label').textContent =
    `${fmtDate(Store.dateStr(days[0]))} — ${fmtDate(Store.dateStr(days[6]))}` +
    (weekOffset === 0 ? ' · this week' : '');

  let weekMin = 0;
  $('#week-grid').innerHTML = days.map(d => {
    const ds = Store.dateStr(d);
    const dayEntries = Store.entries()
      .filter(e => e.date === ds)
      .sort((a, b) => a.createdAt - b.createdAt);
    const dayMin = dayEntries.reduce((s, e) => s + e.minutes, 0);
    weekMin += dayMin;

    // Group the day's entries by project.
    const groups = new Map();
    for (const e of dayEntries) {
      if (!groups.has(e.projectId)) groups.set(e.projectId, []);
      groups.get(e.projectId).push(e);
    }
    const body = [...groups.entries()].map(([pid, list]) => {
      const p = Store.project(pid);
      const c = p && Store.client(p.clientId);
      const sub = list.reduce((s, e) => s + e.minutes, 0);
      return `<div class="proj-group">
        <div class="proj-group-head"><span>${esc(c ? c.name : '?')} · ${esc(p ? p.name : '?')}</span><span>${fmtMin(sub)}</span></div>
        ${list.map(e => entryRowHTML(e, { showProject: false })).join('')}
      </div>`;
    }).join('');

    return `<div class="day-card${ds === todayStr ? ' today' : ''}">
      <div class="day-head">
        <span class="d-name">${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
        <span class="d-total">${dayMin ? fmtMin(dayMin) : ''}</span>
      </div>
      ${body || '<div class="day-empty">— no time logged —</div>'}
    </div>`;
  }).join('');

  $('#week-total').innerHTML = `Week total: <span>${fmtMin(weekMin)}</span> (${fmtHours(weekMin)} h)`;
}

// ---------- reports ----------
function reportRows(month) {
  return Store.clients().map(c => {
    const pids = Store.projects().filter(p => p.clientId === c.id).map(p => p.id);
    const list = Store.entries().filter(e => pids.includes(e.projectId) && e.date.startsWith(month));
    const minutes = list.reduce((s, e) => s + e.minutes, 0);
    const revenue = list.reduce((s, e) => {
      const p = Store.project(e.projectId);
      return s + e.minutes / 60 * Store.rateOf(p);
    }, 0);
    return { client: c, minutes, revenue };
  }).filter(r => r.minutes > 0);
}

function barChartSVG(rows) {
  if (!rows.length) return '<div class="empty">No billable time in this month.</div>';
  const barH = 30, gap = 14, padL = 170, padR = 110, padY = 12;
  const W = 760, H = padY * 2 + rows.length * (barH + gap) - gap;
  const max = Math.max(...rows.map(r => r.revenue), 1);
  const barW = W - padL - padR;

  const bars = rows.map((r, i) => {
    const y = padY + i * (barH + gap);
    const w = Math.max(2, r.revenue / max * barW);
    return `
      <text x="${padL - 10}" y="${y + barH / 2}" text-anchor="end" dominant-baseline="middle"
            fill="#e6e9f2" font-size="13">${esc(r.client.name)}</text>
      <rect x="${padL}" y="${y}" width="${w.toFixed(1)}" height="${barH}" rx="6"
            fill="url(#grad)" opacity="0.9">
        <title>${esc(r.client.name)}: ${fmtMin(r.minutes)}</title>
      </rect>
      <text x="${padL + w + 8}" y="${y + barH / 2}" dominant-baseline="middle"
            fill="#5eead4" font-size="13" font-weight="600">${esc(fmtMoney(r.revenue, r.client.currency))}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Revenue per client">
    <defs><linearGradient id="grad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#818cf8"/><stop offset="100%" stop-color="#5eead4"/>
    </linearGradient></defs>
    ${bars}
  </svg>`;
}

function renderReports() {
  $('#report-month').value = reportMonth;
  const rows = reportRows(reportMonth);

  $('#report-chart').innerHTML = barChartSVG(rows);

  if (!rows.length) {
    $('#report-table').innerHTML = '<div class="empty">Nothing logged in this month.</div>';
    return;
  }
  $('#report-table').innerHTML = `<table class="report-table">
    <thead><tr>
      <th>Client</th><th class="num">Entries</th><th class="num">Hours</th><th class="num">Revenue</th><th>Currency</th>
    </tr></thead>
    <tbody>${rows.map(r => {
      const pids = Store.projects().filter(p => p.clientId === r.client.id).map(p => p.id);
      const count = Store.entries().filter(e => pids.includes(e.projectId) && e.date.startsWith(reportMonth)).length;
      return `<tr>
        <td>${esc(r.client.name)}</td>
        <td class="num">${count}</td>
        <td class="num">${fmtHours(r.minutes)}</td>
        <td class="num">${esc(fmtMoney(r.revenue, r.client.currency))}</td>
        <td>${esc(r.client.currency)}</td>
      </tr>`;
    }).join('')}</tbody>
    <tfoot><tr>
      <td>Total</td><td></td>
      <td class="num">${fmtHours(rows.reduce((s, r) => s + r.minutes, 0))}</td>
      <td colspan="2" style="color:var(--muted);font-size:.8rem">multi-currency — see per-client totals</td>
    </tr></tfoot>
  </table>`;
}

// ---------- invoices ----------
function invoiceSheetHTML(inv, { draft = false } = {}) {
  const c = Store.client(inv.clientId);
  const rows = inv.items.map(it => {
    const p = Store.project(it.projectId);
    return `<tr>
      <td>${esc(fmtDate(it.date))}</td>
      <td>${esc(p ? p.name : '(deleted project)')}</td>
      <td class="r">${fmtHours(it.minutes)}</td>
      <td class="r">${esc(fmtMoney(it.rate, inv.currency))}</td>
      <td class="r">${esc(fmtMoney(it.amount, inv.currency))}</td>
    </tr>`;
  }).join('');

  return `<div class="invoice-sheet">
    <div class="inv-top">
      <div>
        <div class="inv-title">INVOICE${draft ? '<span class="draft-badge">DRAFT</span>' : ''}</div>
        <div class="inv-num">${esc(inv.number)} · issued ${esc(fmtDate(Store.dateStr(new Date(inv.createdAt || Date.now()))))}</div>
      </div>
      <div style="text-align:right">
        <h4 style="font-size:.68rem;text-transform:uppercase;letter-spacing:.08em;color:#6b7280">From</h4>
        <div><strong>Artin Bahmani</strong></div>
        <div style="color:#6b7280">Freelance Systems Builder · Dubai, UAE</div>
      </div>
    </div>
    <div class="inv-parties">
      <div>
        <h4>Bill to</h4>
        <div><strong>${esc(c ? c.name : '(deleted client)')}</strong></div>
        ${c && c.email ? `<div style="color:#6b7280">${esc(c.email)}</div>` : ''}
      </div>
      <div>
        <h4>Period</h4>
        <div>${esc(fmtDate(inv.from))} — ${esc(fmtDate(inv.to))}</div>
      </div>
    </div>
    <table>
      <thead><tr><th>Date</th><th>Project</th><th class="r">Hours</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr class="inv-total-row">
          <td colspan="2">Total</td>
          <td class="r">${fmtHours(inv.totalMinutes)}</td>
          <td></td>
          <td class="r">${esc(fmtMoney(inv.total, inv.currency))}</td>
        </tr>
      </tfoot>
    </table>
    <div class="inv-foot">Generated by time-billing · durations rounded per project rules · thank you for your business.</div>
  </div>`;
}

function renderInvoiceFormDefaults() {
  const sel = $('#invoice-client');
  const keep = sel.value;
  sel.innerHTML = Store.clients().map(c =>
    `<option value="${c.id}"${c.id === keep ? ' selected' : ''}>${esc(c.name)} (${esc(c.currency)})</option>`
  ).join('') || '<option value="">— create a client first —</option>';

  if (!$('#invoice-from').value) {
    const now = new Date();
    $('#invoice-from').value = Store.dateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  }
  if (!$('#invoice-to').value) $('#invoice-to').value = Store.dateStr(new Date());
}

function renderInvoiceList() {
  const list = Store.invoices().slice().sort((a, b) => b.createdAt - a.createdAt);
  $('#invoice-list').innerHTML = list.length ? list.map(inv => {
    const c = Store.client(inv.clientId);
    return `<div class="inv-row">
      <span class="inv-no">${esc(inv.number)}</span>
      <span class="inv-meta">${esc(c ? c.name : '(deleted client)')} · ${esc(fmtDate(inv.from))} — ${esc(fmtDate(inv.to))} · ${fmtMin(inv.totalMinutes)}</span>
      <span class="inv-amt">${esc(fmtMoney(inv.total, inv.currency))}</span>
      <button class="icon" data-action="invoice-view" data-id="${inv.id}">View</button>
      <button class="icon" data-action="invoice-print" data-id="${inv.id}">Print</button>
      <button class="icon danger" data-action="invoice-del" data-id="${inv.id}" title="Delete (entries become unbilled again)">✕</button>
    </div>`;
  }).join('') : '<div class="empty">No invoices yet.</div>';
}

function showInvoiceSheet(inv, opts) {
  $('#invoice-preview').innerHTML =
    `<div class="inv-actions">
      ${opts && opts.draft ? '<button class="btn primary" data-action="invoice-save">Mark as billed & save</button>' : ''}
      <button class="btn ghost" data-action="invoice-print-preview">Print / Save as PDF</button>
    </div>` + invoiceSheetHTML(inv, opts);
  $('#invoice-preview').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function printSheet(sheetHTML) {
  $('#print-root').innerHTML = sheetHTML;
  document.body.classList.add('printing');
  window.print();
  // `afterprint` isn't fired reliably on every browser — clean up on a delay too.
  setTimeout(() => document.body.classList.remove('printing'), 500);
}

// ---------- clients ----------
function renderClients() {
  const list = Store.clients();
  $('#client-list').innerHTML = list.length ? list.map(c => {
    const projs = Store.projects().filter(p => p.clientId === c.id);
    return `<div class="client-card">
      <div class="c-head"><span class="c-name">${esc(c.name)}</span><span class="tag rate">${esc(c.currency)} ${c.rate}/h default</span></div>
      <div class="c-meta">${esc(c.email || 'no email')}</div>
      <div class="c-actions">
        <button class="btn ghost" data-action="client-edit" data-id="${c.id}">Edit</button>
        <button class="btn ghost" data-action="project-add" data-id="${c.id}">+ Project</button>
        <button class="btn danger" data-action="client-del" data-id="${c.id}">Delete</button>
      </div>
      ${projs.length ? projs.map(p => `<div class="proj-row">
        <span class="p-name">${esc(p.name)}</span>
        <span class="tag rate">${p.rounding === '0' ? 'exact' : '±' + p.rounding + 'min'}</span>
        <span class="p-rate">${p.rate != null ? esc(c.currency) + ' ' + p.rate + '/h' : 'inherits ' + esc(c.currency) + ' ' + c.rate + '/h'}</span>
        <button class="icon" data-action="project-edit" data-id="${p.id}">✎</button>
        <button class="icon danger" data-action="project-del" data-id="${p.id}">✕</button>
      </div>`).join('') : '<div class="empty">No projects yet.</div>'}
    </div>`;
  }).join('') : '<div class="empty">No clients yet — add your first one.</div>';
}

// ---------- data tab ----------
function renderData() {
  const entries = Store.entries();
  const unbilled = entries.filter(e => !e.invoiceId);
  const stats = [
    { n: Store.clients().length,  l: 'clients' },
    { n: Store.projects().length, l: 'projects' },
    { n: entries.length,          l: 'time entries' },
    { n: unbilled.length,         l: 'unbilled entries' },
    { n: Store.invoices().length, l: 'invoices' },
    { n: fmtMin(entries.reduce((s, e) => s + e.minutes, 0)), l: 'total tracked' },
  ];
  $('#data-stats').innerHTML = `<div class="stats-grid">${
    stats.map(s => `<div class="stat"><div class="s-num">${s.n}</div><div class="s-lbl">${s.l}</div></div>`).join('')
  }</div>`;
}

function renderAll() {
  renderTimer();
  renderManualForm();
  renderRecent();
  renderTimesheet();
  renderReports();
  renderInvoiceFormDefaults();
  renderInvoiceList();
  renderClients();
  renderData();
  draftInvoice = null;
}

// ============================================================
// Events
// ============================================================
function toggleTimer() {
  if (Store.timer()) {
    const res = Store.timerStop();
    if (res && res.discarded) alert('Session was shorter than the project rounding step — discarded.');
  } else {
    const pid = $('#timer-project').value;
    if (!pid) return alert('Create a client and project first (Clients tab).');
    Store.timerStart(pid, $('#timer-note').value.trim());
  }
  renderAll();
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id } = el.dataset;

  switch (action) {
    case 'timer-toggle': toggleTimer(); break;

    case 'week-prev': weekOffset--; renderTimesheet(); break;
    case 'week-next': weekOffset++; renderTimesheet(); break;
    case 'week-this': weekOffset = 0; renderTimesheet(); break;

    case 'entry-edit': {
      const en = Store.entry(id);
      if (en && !en.invoiceId) entryForm(en);
      break;
    }
    case 'entry-del': {
      const en = Store.entry(id);
      if (en && !en.invoiceId && confirm('Delete this time entry?')) {
        Store.deleteEntry(id); renderAll();
      }
      break;
    }

    case 'client-add': clientForm(); break;
    case 'client-edit': clientForm(Store.client(id)); break;
    case 'client-del':
      if (confirm('Delete this client, its projects and all their time entries?')) {
        Store.deleteClient(id); renderAll();
      }
      break;

    case 'project-add': projectForm(id); break;
    case 'project-edit': {
      const p = Store.project(id);
      if (p) projectForm(p.clientId, p);
      break;
    }
    case 'project-del':
      if (confirm('Delete this project and all its time entries?')) {
        Store.deleteProject(id); renderAll();
      }
      break;

    case 'invoice-save': {
      if (!draftInvoice) break;
      const inv = Store.createInvoice(draftInvoice.clientId, draftInvoice.from, draftInvoice.to, draftInvoice.entries);
      draftInvoice = null;
      renderInvoiceList(); renderRecent(); renderTimesheet(); renderData();
      showInvoiceSheet(inv, { draft: false });
      break;
    }
    case 'invoice-view': {
      const inv = Store.invoices().find(i => i.id === id);
      if (inv) showInvoiceSheet(inv, { draft: false });
      break;
    }
    case 'invoice-print': {
      const inv = Store.invoices().find(i => i.id === id);
      if (inv) printSheet(invoiceSheetHTML(inv));
      break;
    }
    case 'invoice-print-preview': {
      const sheet = $('#invoice-preview .invoice-sheet');
      if (sheet) printSheet(sheet.outerHTML);
      break;
    }
    case 'invoice-del':
      if (confirm('Delete this invoice? Its entries become unbilled again.')) {
        Store.deleteInvoice(id);
        $('#invoice-preview').innerHTML = '';
        renderInvoiceList(); renderRecent(); renderTimesheet(); renderData();
      }
      break;

    case 'export-json': {
      const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `time-billing-${Store.dateStr(new Date())}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      break;
    }
    case 'reseed':
      if (confirm('Replace ALL current data with fresh sample data?')) {
        Store.reseed(); location.reload();
      }
      break;
    case 'wipe':
      if (confirm('Delete ALL data permanently? This cannot be undone.')) {
        Store.resetAll(); location.reload();
      }
      break;
  }
});

// Manual entry — duration rounded per the project's rule.
$('#manual-form').addEventListener('submit', e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const pid = fd.get('projectId');
  const p = Store.project(pid);
  if (!p) return alert('Create a project first.');
  const raw = (parseInt(fd.get('hours'), 10) || 0) * 60 + (parseInt(fd.get('minutes'), 10) || 0);
  const minutes = Store.roundMinutes(raw, p.rounding);
  if (minutes <= 0) return alert('Duration rounds to zero — nothing added.');
  Store.addEntry({ projectId: pid, date: fd.get('date'), minutes, note: fd.get('note').trim() });
  if (minutes !== raw) alert(`Rounded ${fmtMin(raw)} → ${fmtMin(minutes)} per project rule.`);
  e.target.reset();
  $('#manual-date').value = Store.dateStr(new Date());
  renderAll();
});

// Invoice preview.
$('#invoice-form').addEventListener('submit', e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const clientId = fd.get('clientId'), from = fd.get('from'), to = fd.get('to');
  const notice = $('#invoice-notice');
  notice.hidden = true;
  if (!clientId) { notice.textContent = 'Create a client first.'; notice.hidden = false; return; }
  if (from > to) { notice.textContent = '"From" must be before "to".'; notice.hidden = false; return; }
  const entries = Store.unbilledEntries(clientId, from, to);
  if (!entries.length) {
    notice.textContent = 'No unbilled entries for this client in that range.';
    notice.hidden = false;
    $('#invoice-preview').innerHTML = '';
    return;
  }
  const items = Store.buildInvoiceItems(entries);
  draftInvoice = { clientId, from, to, entries, items };
  showInvoiceSheet({
    number: 'DRAFT', clientId, from, to, items,
    currency: (Store.client(clientId) || {}).currency || 'USD',
    totalMinutes: items.reduce((s, i) => s + i.minutes, 0),
    total: +items.reduce((s, i) => s + i.amount, 0).toFixed(2),
  }, { draft: true });
});

// Month picker.
$('#report-month').addEventListener('change', e => {
  if (e.target.value) { reportMonth = e.target.value; renderReports(); }
});

// JSON import.
$('#import-file').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      Store.importJSON(reader.result);
      location.reload();
    } catch (err) {
      alert('Import failed: ' + err.message);
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

// Keyboard: Escape closes an open modal.
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#modal').hidden) $('#modal').hidden = true;
});

// Keyboard: Space toggles the timer (unless typing in a field).
document.addEventListener('keydown', e => {
  if (e.code !== 'Space') return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (['input', 'textarea', 'select', 'button'].includes(tag)) return;
  if (!$('#modal').hidden) return;
  e.preventDefault();
  toggleTimer();
});

// ============================================================
// Init
// ============================================================
Store.load();
renderAll();
setInterval(renderTimer, 500); // live ticking clock
