'use strict';
/*
 * store.js — state, persistence (localStorage) and domain logic.
 * No UI code here; app.js renders whatever Store exposes.
 */

const Store = (() => {
  const KEY = 'timeBilling.v1';
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

  const blankState = () => ({
    clients: [],      // {id, name, email, currency, rate}
    projects: [],     // {id, clientId, name, rate|null, rounding: '0'|'15'|'30'}
    entries: [],      // {id, projectId, date:'YYYY-MM-DD', minutes, note, invoiceId|null, createdAt}
    invoices: [],     // {id, number, clientId, from, to, items[], currency, totalMinutes, total, createdAt}
    timer: null,      // {projectId, note, startTs} — survives reloads
    settings: { invoiceCounter: 1 },
    seeded: false,
  });

  let state = blankState();

  const save = () => localStorage.setItem(KEY, JSON.stringify(state));

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) state = Object.assign(blankState(), JSON.parse(raw));
    } catch (err) {
      console.warn('Could not load saved data, starting fresh:', err);
    }
    if (!state.seeded) seed();
    return state;
  }

  // ---------- helpers ----------
  function dateStr(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  const client  = id => state.clients.find(c => c.id === id);
  const project = id => state.projects.find(p => p.id === id);
  const entry   = id => state.entries.find(e => e.id === id);

  function rateOf(proj) {
    if (!proj) return 0;
    if (proj.rate != null) return proj.rate;
    const c = client(proj.clientId);
    return c ? c.rate : 0;
  }

  // Round minutes to the nearest step ('0' = exact, '15' / '30' = nearest quarter/half hour).
  function roundMinutes(min, rule) {
    const step = parseInt(rule, 10) || 0;
    if (!step) return Math.max(0, Math.round(min));
    return Math.round(min / step) * step;
  }

  // ---------- clients ----------
  function addClient(data) {
    const c = { id: uid(), ...data };
    state.clients.push(c); save(); return c;
  }
  function updateClient(id, data) { Object.assign(client(id), data); save(); }
  function deleteClient(id) {
    const pids = state.projects.filter(p => p.clientId === id).map(p => p.id);
    state.clients  = state.clients.filter(c => c.id !== id);
    state.projects = state.projects.filter(p => p.clientId !== id);
    state.entries  = state.entries.filter(e => !pids.includes(e.projectId));
    if (state.timer && pids.includes(state.timer.projectId)) state.timer = null;
    save();
  }

  // ---------- projects ----------
  function addProject(data) {
    const p = { id: uid(), rate: null, rounding: '0', ...data };
    state.projects.push(p); save(); return p;
  }
  function updateProject(id, data) { Object.assign(project(id), data); save(); }
  function deleteProject(id) {
    state.projects = state.projects.filter(p => p.id !== id);
    state.entries  = state.entries.filter(e => e.projectId !== id);
    if (state.timer && state.timer.projectId === id) state.timer = null;
    save();
  }

  // ---------- entries ----------
  function addEntry({ projectId, date, minutes, note }) {
    const e = { id: uid(), projectId, date, minutes, note: note || '', invoiceId: null, createdAt: Date.now() };
    state.entries.push(e); save(); return e;
  }
  function updateEntry(id, data) { Object.assign(entry(id), data); save(); }
  function deleteEntry(id) {
    state.entries = state.entries.filter(e => e.id !== id); save();
  }

  // ---------- live timer ----------
  function timerStart(projectId, note) {
    if (state.timer) return null;
    state.timer = { projectId, note: note || '', startTs: Date.now() };
    save(); return state.timer;
  }
  // Stops the timer, applies the project's rounding rule and stores an entry.
  // Returns {entry} or {discarded:true} when the rounded duration is zero.
  function timerStop() {
    const t = state.timer;
    if (!t) return null;
    const elapsedMin = (Date.now() - t.startTs) / 60000;
    const proj = project(t.projectId);
    const minutes = roundMinutes(elapsedMin, proj ? proj.rounding : '0');
    state.timer = null;
    if (minutes <= 0) { save(); return { discarded: true }; }
    const e = addEntry({ projectId: t.projectId, date: dateStr(new Date()), minutes, note: t.note });
    return { entry: e };
  }

  // ---------- invoices ----------
  function unbilledEntries(clientId, from, to) {
    const pids = state.projects.filter(p => p.clientId === clientId).map(p => p.id);
    return state.entries
      .filter(e => pids.includes(e.projectId) && !e.invoiceId && e.date >= from && e.date <= to)
      .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt);
  }

  // Group entries into invoice line items: one line per day + project.
  function buildInvoiceItems(entries) {
    const map = new Map();
    for (const e of entries) {
      const key = e.date + '|' + e.projectId;
      if (!map.has(key)) map.set(key, { date: e.date, projectId: e.projectId, minutes: 0 });
      map.get(key).minutes += e.minutes;
    }
    return [...map.values()].map(it => {
      const rate = rateOf(project(it.projectId));
      return { ...it, rate, amount: +(it.minutes / 60 * rate).toFixed(2) };
    });
  }

  function createInvoice(clientId, from, to, entries) {
    const items = buildInvoiceItems(entries);
    const inv = {
      id: uid(),
      number: 'INV-' + String(state.settings.invoiceCounter++).padStart(4, '0'),
      clientId, from, to, items,
      currency: (client(clientId) || {}).currency || 'USD',
      totalMinutes: items.reduce((s, i) => s + i.minutes, 0),
      total: +items.reduce((s, i) => s + i.amount, 0).toFixed(2),
      createdAt: Date.now(),
    };
    state.invoices.push(inv);
    for (const e of entries) e.invoiceId = inv.id;
    save(); return inv;
  }

  // Deleting an invoice releases its entries back to "unbilled".
  function deleteInvoice(id) {
    for (const e of state.entries) if (e.invoiceId === id) e.invoiceId = null;
    state.invoices = state.invoices.filter(i => i.id !== id);
    save();
  }

  // ---------- data management ----------
  function exportJSON() { return JSON.stringify(state, null, 2); }
  function importJSON(text) {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.clients) || !Array.isArray(data.entries)) {
      throw new Error('Not a valid time-billing backup file');
    }
    state = Object.assign(blankState(), data);
    save();
  }
  function resetAll() { state = blankState(); state.seeded = true; save(); } // wipe, stays empty
  function reseed() { state = blankState(); seed(); } // wipe + fresh sample data

  // ---------- sample data ----------
  function seed() {
    const d = off => { const x = new Date(); x.setDate(x.getDate() + off); return dateStr(x); };

    const acme  = { id: uid(), name: 'Acme Corp',        email: 'billing@acme.example',     currency: 'USD', rate: 120 };
    const oasis = { id: uid(), name: 'Blue Oasis Media', email: 'accounts@blueoasis.example', currency: 'AED', rate: 450 };
    const web = { id: uid(), clientId: acme.id,  name: 'Website Redesign', rate: 120,  rounding: '15' };
    const api = { id: uid(), clientId: acme.id,  name: 'API Integration',  rate: 135,  rounding: '0'  };
    const soc = { id: uid(), clientId: oasis.id, name: 'Social Campaign',  rate: null, rounding: '30' }; // inherits client rate
    state.clients.push(acme, oasis);
    state.projects.push(web, api, soc);

    const mk = (projectId, off, minutes, note) => state.entries.push(
      { id: uid(), projectId, date: d(off), minutes, note, invoiceId: null, createdAt: Date.now() });

    // Current week / recent days — unbilled, so the demo has something to invoice.
    mk(web.id,   0,  90, 'Homepage hero layout');
    mk(web.id,  -1,  75, 'Responsive nav fixes');
    mk(api.id,  -1, 120, 'OAuth flow wiring');
    mk(api.id,  -2,  45, 'Webhook retry logic');
    mk(soc.id,  -3,  60, 'Content calendar draft');
    mk(web.id,  -4, 150, 'Design system tokens');
    mk(soc.id,  -5,  90, 'Ad creatives v2');
    mk(api.id,  -8, 180, 'Rate limiting middleware');
    mk(soc.id, -10, 120, 'Monthly analytics report');
    mk(web.id, -12, 105, 'Checkout page polish');

    // Last month — billed via a seeded invoice so history/billing states are visible.
    const billed = [];
    const pushBilled = (projectId, off, minutes, note) => {
      const e = { id: uid(), projectId, date: d(off), minutes, note, invoiceId: null, createdAt: Date.now() };
      state.entries.push(e); billed.push(e);
    };
    pushBilled(web.id, -34, 120, 'Wireframes review');
    pushBilled(api.id, -36, 180, 'Auth service scaffold');
    pushBilled(web.id, -38,  60, 'Kickoff workshop');
    createInvoice(acme.id, d(-40), d(-30), billed);

    // Two months ago — older history for the reports view.
    mk(soc.id, -62, 120, 'Launch campaign');
    mk(soc.id, -64,  90, 'Brand assets');
    mk(web.id, -65,  90, 'Discovery workshop');
    mk(api.id, -68, 150, 'API contract design');

    state.seeded = true;
    save();
  }

  // ---------- public API ----------
  return {
    load, save, dateStr, roundMinutes,
    client, project, entry, rateOf,
    addClient, updateClient, deleteClient,
    addProject, updateProject, deleteProject,
    addEntry, updateEntry, deleteEntry,
    timerStart, timerStop,
    unbilledEntries, buildInvoiceItems, createInvoice, deleteInvoice,
    exportJSON, importJSON, resetAll, reseed,
    clients:  () => state.clients,
    projects: () => state.projects,
    entries:  () => state.entries,
    invoices: () => state.invoices,
    timer:    () => state.timer,
  };
})();
