/* Nexus CRM - a browser implementation.
   One file, no dependencies, no build step. Data lives in localStorage;
   contact fields, notes and amounts are encrypted with Web Crypto (AES-256-GCM). */
'use strict';

const STORE_KEY = 'nexus.crm.v1';
const DEMO_PASS = 'nexus-demo';
const TIERS = ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'];
const CURRENCIES = {EGP:'E£',SAR:'SAR',AED:'AED',USD:'$',EUR:'€'};
const PRESETS = {orders:'Orders & Fulfilments',subscriptions:'Subscriptions & Plans',projects:'Client Projects & Retainers',services:'Appointments & Service Calls',quotes:'B2B Leads & Quotes'};
const ACCENTS = ['cobalt','emerald','indigo','charcoal','amber','crimson','teal','violet'];
const ACCENT_HEX = {cobalt:'#2563EB',emerald:'#059669',indigo:'#4F46E5',charcoal:'#1E293B',amber:'#B45309',crimson:'#B42318',teal:'#0B7A6F',violet:'#6D28D9'};

/* ---------- crypto ---------- */
const TE = new TextEncoder(), TD = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function deriveKey(pass, saltB64) {
  const base = await crypto.subtle.importKey('raw', TE.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(saltB64), iterations: 150000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt']);
}
async function seal(key, text) {
  if (text === '' || text == null) return '';
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, key, TE.encode(String(text)));
  return b64(iv) + '.' + b64(ct);
}
async function unseal(key, blob) {
  if (!blob) return '';
  const [iv, ct] = blob.split('.');
  const plain = await crypto.subtle.decrypt({ name:'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
  return TD.decode(plain);
}

/* ---------- state ---------- */
const S = {
  db: null, key: null, view: 'customers', openId: null, query: '',
  actingAs: null, modal: null, theme: 'light', lastActive: Date.now(), idleTimer: null
};
const uid = p => p + '-' + Math.random().toString(36).slice(2, 9);
const now = () => Date.now();
const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, {day:'2-digit', month:'short', year:'numeric'});
const fmtWhen = ts => {
  const d = (now() - ts) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return Math.floor(d / 60) + ' min ago';
  if (d < 86400) return Math.floor(d / 3600) + ' h ago';
  if (d < 604800) return Math.floor(d / 86400) + ' d ago';
  return fmtDate(ts);
};
function money(amount) {
  const code = S.db.workspace.currency;
  const n = Number(amount || 0).toLocaleString(undefined, {minimumFractionDigits:2, maximumFractionDigits:2});
  return (CURRENCIES[code] || code) + ' ' + n;
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- permissions ---------- */
const CAN = {
  createCustomer: ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  editCustomer:   ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  addInteraction: ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  addRecord:      ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  voidRecord:     ['OPS_MANAGER','IT_ADMIN','OWNER'],
  addTask:        ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  reassignTask:   ['TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  completeTask:   ['FRONTLINE','TEAM_LEAD','OPS_MANAGER','IT_ADMIN','OWNER'],
  trash:          ['OPS_MANAGER','IT_ADMIN','OWNER'],
  auditLog:       ['IT_ADMIN','OWNER'],
  settings:       ['IT_ADMIN','OWNER'],
  toggleMasking:  ['OWNER'],
  backup:         ['IT_ADMIN','OWNER']
};
const me = () => S.db.users.find(u => u.id === S.actingAs) || S.db.users[0];
function can(action) { return (CAN[action] || []).includes(me().role); }
function require_(action, what) {
  if (can(action)) return true;
  audit('CLEARANCE_DENIED', what || action, me().role + ' cannot ' + action);
  toast('Refused: ' + me().role + ' cannot ' + action.replace(/([A-Z])/g, ' $1').toLowerCase(), true);
  return false;
}

/* ---------- audit ---------- */
function audit(action, target, details) {
  S.db.audit.unshift({ id: uid('a'), ts: now(), actor: me().name, role: me().role, action, target: target || '', details: details || '' });
  if (S.db.audit.length > 400) S.db.audit.length = 400;
  persist();
}

/* ---------- persistence ---------- */
function persist() { if (S.db) localStorage.setItem(STORE_KEY, JSON.stringify(S.db)); }
function loadRaw() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { return null; } }
function clearStore() { localStorage.removeItem(STORE_KEY); }

/* ---------- workspace creation ---------- */
async function newWorkspace({ name, currency, preset, pass, demo }) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(pass, salt);
  const db = {
    version: 1,
    workspace: { id: uid('ws'), name, currency, preset, accent: 'cobalt', theme: 'light', maskFinancialsForIt: true, idleMinutes: 10, salt, createdAt: now() },
    users: [], customers: [], records: [], tasks: [], interactions: [], audit: [], demo: !!demo
  };
  S.db = db; S.key = key;
  const people = [
    { name:'Omar Mostafa', role:'OWNER', team:'Leadership' },
    { name:'Dana Hany', role:'IT_ADMIN', team:'Operations' },
    { name:'Ravi Saleh', role:'OPS_MANAGER', team:'Operations' },
    { name:'Lena Kamal', role:'TEAM_LEAD', team:'Front desk' },
    { name:'Maya Rami', role:'FRONTLINE', team:'Front desk' },
    { name:'Youssef Adel', role:'FRONTLINE', team:'Front desk' }
  ];
  db.users = people.map(p => ({ id: uid('u'), ...p, active: true }));
  S.actingAs = db.users[0].id;
  if (demo) await seedDemo();
  else audit('WORKSPACE_CREATED', name, 'Preset ' + preset + ' · ' + currency);
  persist();
}

async function seedDemo() {
  const k = S.key, db = S.db;
  const staff = db.users;
  const people = [
    ['Nile Lighting', 'Aya Fahmy', 'aya@nilelighting.example', '+20 100 555 0142', 'Gold', 'orders'],
    ['Cairo Print House', 'Hassan Adel', 'hassan@cairoprint.example', '+20 122 448 7710', 'Silver', 'orders'],
    ['Delta Logistics', 'Mona Sharaf', 'mona@deltalog.example', '+20 111 903 2211', 'Gold', 'projects'],
    ['Sahel Studio', 'Tarek Nabil', 'tarek@sahelstudio.example', '+20 128 771 3390', 'Bronze', 'services'],
    ['Lotus Dental', 'Dr. Hala Sami', 'hala@lotusdental.example', '+20 106 220 8877', 'Silver', 'subscriptions'],
    ['Nabta Coffee', 'Karim Fouad', 'karim@nabta.example', '+20 109 334 5566', 'Bronze', 'orders']
  ];
  let n = 0;
  for (const [company, contact, email, phone, tier, preset] of people) {
    n++;
    db.customers.push({
      id: uid('c'), code: 'NX-' + String(1000 + n), company, contact, tier, preset,
      email: await seal(k, email), phone: await seal(k, phone),
      owner: staff[4 + (n % 2)].name, status: 'ACTIVE', deleted: false,
      created: now() - n * 86400000, lastHandledBy: staff[4 + (n % 2)].name, lastHandledAt: now() - n * 3600000
    });
  }
  const recs = [
    [0, 'Q4 office lighting refit', 48250, 'PAID'], [0, 'Spare drivers, 40 units', 6150, 'OPEN'],
    [1, 'Menu print run, 5,000', 12400, 'PAID'], [2, 'Warehouse shelving install', 96000, 'IN PROGRESS'],
    [3, 'Brand shoot, two days', 21000, 'OPEN'], [4, 'Annual clinic plan', 36000, 'PAID'],
    [5, 'Espresso machine service', 3800, 'OPEN']
  ];
  for (const [ci, title, amount, status] of recs) {
    db.records.push({
      id: uid('r'), customerId: db.customers[ci].id, title, status,
      amount: await seal(k, String(amount)), items: await seal(k, '1 × ' + title),
      created: now() - Math.floor(Math.random() * 20) * 86400000, voided: false
    });
  }
  const notes = [
    [0, 'Asked for a quote on the second floor by Thursday.', 'NOTE'],
    [2, 'Forklift arrives Monday; confirm the loading bay booking.', 'CALL'],
    [3, 'Wants the same look as last year, warmer light.', 'MEETING'],
    [4, 'Renewal is up in March, send the plan comparison first.', 'NOTE']
  ];
  for (const [ci, body, type] of notes) {
    db.interactions.push({ id: uid('i'), customerId: db.customers[ci].id, type, body: await seal(k, body), author: staff[4].name, role: 'FRONTLINE', ts: now() - Math.floor(Math.random() * 8) * 3600000 });
  }
  const tasks = [
    [0, 'Send the revised lighting quote', 'OPEN', staff[4].name, 'Quote needs the second-floor line items.'],
    [2, 'Confirm the loading bay booking', 'OPEN', staff[3].name, 'Call the building manager, not the tenant.'],
    [4, 'Prepare the renewal comparison', 'OPEN', staff[2].name, 'Two options: keep the plan, or step down to the small one.'],
    [1, 'Chase the print proof approval', 'DONE', staff[5].name, '']
  ];
  for (const [ci, title, status, to, note] of tasks) {
    db.tasks.push({ id: uid('t'), customerId: db.customers[ci].id, title, status, routedTo: to, note: await seal(k, note), created: now() - 3600000 * 5, completedAt: status === 'DONE' ? now() - 3600000 : 0 });
  }
  db.audit = [
    { id: uid('a'), ts: now() - 86400000 * 3, actor: 'Omar Mostafa', role: 'OWNER', action: 'WORKSPACE_CREATED', target: db.workspace.name, details: 'Demo workspace' },
    { id: uid('a'), ts: now() - 7200000, actor: 'Maya Rami', role: 'FRONTLINE', action: 'CUSTOMER_CREATED', target: 'NX-1006', details: 'Nabta Coffee' },
    { id: uid('a'), ts: now() - 5400000, actor: 'Maya Rami', role: 'FRONTLINE', action: 'CLEARANCE_DENIED', target: 'void_business_record', details: 'FRONTLINE cannot void a record' },
    { id: uid('a'), ts: now() - 3600000, actor: 'Lena Kamal', role: 'TEAM_LEAD', action: 'TASK_HANDOFF', target: 'Confirm the loading bay booking', details: 'Routed to Ravi Saleh' }
  ];
}

/* ---------- reads ---------- */
const customers = () => S.db.customers.filter(c => !c.deleted);
async function decryptCustomer(c) {
  return { ...c, emailPlain: await unseal(S.key, c.email), phonePlain: await unseal(S.key, c.phone) };
}
async function customerView(id) {
  const c = S.db.customers.find(x => x.id === id);
  if (!c) return null;
  const out = await decryptCustomer(c);
  out.records = [];
  for (const r of S.db.records.filter(r => r.customerId === id)) {
    out.records.push({ ...r, amountPlain: Number(await unseal(S.key, r.amount) || 0), itemsPlain: await unseal(S.key, r.items) });
  }
  out.interactions = [];
  for (const i of S.db.interactions.filter(i => i.customerId === id).sort((a, b) => b.ts - a.ts)) {
    out.interactions.push({ ...i, bodyPlain: await unseal(S.key, i.body) });
  }
  out.tasks = [];
  for (const t of S.db.tasks.filter(t => t.customerId === id)) {
    out.tasks.push({ ...t, notePlain: await unseal(S.key, t.note) });
  }
  const live = out.records.filter(r => !r.voided);
  out.total = live.reduce((s, r) => s + r.amountPlain, 0);
  out.openTasks = out.tasks.filter(t => t.status === 'OPEN').length;
  return out;
}
const masked = () => S.db.workspace.maskFinancialsForIt && me().role === 'IT_ADMIN';
const showMoney = v => masked() ? (CURRENCIES[S.db.workspace.currency] || '') + ' ••••' : money(v);

/* ---------- writes ---------- */
async function createCustomer({ company, contact, email, phone, tier }) {
  if (!require_('createCustomer', 'customer')) return;
  const n = S.db.customers.length + 1001;
  const c = {
    id: uid('c'), code: 'NX-' + n, company: company || 'Untitled', contact: contact || '', tier: tier || 'Bronze',
    preset: S.db.workspace.preset, email: await seal(S.key, email || ''), phone: await seal(S.key, phone || ''),
    owner: me().name, status: 'ACTIVE', deleted: false, created: now(), lastHandledBy: me().name, lastHandledAt: now()
  };
  S.db.customers.unshift(c);
  audit('CUSTOMER_CREATED', c.code, c.company);
  closeModal(); S.view = 'customer'; S.openId = c.id; render();
}
async function addInteraction(customerId, type, body) {
  if (!require_('addInteraction', 'interaction')) return;
  S.db.interactions.unshift({ id: uid('i'), customerId, type, body: await seal(S.key, body), author: me().name, role: me().role, ts: now() });
  const c = S.db.customers.find(x => x.id === customerId);
  c.lastHandledBy = me().name; c.lastHandledAt = now();
  audit('INTERACTION_LOGGED', c.code, type);
  closeModal(); render();
}
async function addRecord(customerId, title, amount) {
  if (!require_('addRecord', 'record')) return;
  S.db.records.unshift({ id: uid('r'), customerId, title, status: 'OPEN', amount: await seal(S.key, String(amount || 0)), items: await seal(S.key, '1 × ' + title), created: now(), voided: false });
  audit('BUSINESS_RECORD_UPDATED', S.db.customers.find(c => c.id === customerId).code, title + ' · ' + amount);
  closeModal(); render();
}
function voidRecord(id, reason) {
  if (!require_('voidRecord', 'void_business_record')) return;
  const r = S.db.records.find(x => x.id === id);
  r.voided = true; r.voidReason = reason || 'voided';
  audit('BUSINESS_RECORD_VOIDED', r.title, reason || '');
  closeModal(); render();
}
async function addTask(customerId, title, note, toName) {
  if (!require_('addTask', 'task')) return;
  const target = S.db.users.find(u => u.name === toName) || me();
  if (me().role === 'FRONTLINE' && target.team !== me().team) {
    audit('CLEARANCE_DENIED', 'handoff_task', 'FRONTLINE cannot route outside their team');
    toast('Refused: FRONTLINE can only route inside their own team', true); return;
  }
  S.db.tasks.unshift({ id: uid('t'), customerId, title, status: 'OPEN', routedTo: target.name, note: await seal(S.key, note || ''), created: now(), completedAt: 0 });
  audit('TASK_HANDOFF', title, 'Routed to ' + target.name);
  closeModal(); render();
}
function completeTask(id) {
  if (!require_('completeTask', 'task')) return;
  const t = S.db.tasks.find(x => x.id === id);
  t.status = 'DONE'; t.completedAt = now();
  audit('TASK_COMPLETED', t.title, '');
  render();
}
function reassignTask(id, toName) {
  if (!require_('reassignTask', 'reassign_task')) return;
  const t = S.db.tasks.find(x => x.id === id);
  t.routedTo = toName;
  audit('TASK_HANDOFF', t.title, 'Reassigned to ' + toName);
  closeModal(); render();
}
function softDelete(id) {
  if (!require_('trash', 'customer')) return;
  const c = S.db.customers.find(x => x.id === id);
  c.deleted = true; c.deletedAt = now();
  audit('ACCOUNT_DELETED', c.code, c.company);
  closeModal(); S.view = 'customers'; S.openId = null; render();
}
function restoreCustomer(id) {
  if (!require_('trash', 'customer')) return;
  const c = S.db.customers.find(x => x.id === id);
  c.deleted = false; c.deletedAt = 0;
  audit('ACCOUNT_RESTORED', c.code, c.company);
  render();
}
function setSetting(key, value) {
  if (key === 'maskFinancialsForIt') {
    if (!require_('toggleMasking', 'mask_financials_for_it')) return;
    audit('WORKSPACE_UPDATED', 'financial masking', value ? 'on' : 'off');
  } else {
    if (!require_('settings', 'workspace_settings')) return;
    audit('WORKSPACE_UPDATED', key, String(value));
  }
  S.db.workspace[key] = value; persist(); render();
}
function switchActor(id) {
  const u = S.db.users.find(x => x.id === id);
  if (!u) return;
  S.actingAs = id;
  audit('SESSION_SWITCHED', u.name, 'Now acting as ' + u.role);
  render();
}
function lock() {
  audit('SESSION_LOCKED', me().name, 'Manual lock');
  S.key = null; S.db = null; render();
}

/* ---------- chrome ---------- */
let toastTimer = 0;
function toast(msg, bad) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast on' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
}
const openModal = (html) => { S.modal = html; render(); };
const closeModal = () => { S.modal = null; };
function applyTheme() {
  const w = S.db && S.db.workspace;
  const theme = w ? w.theme : 'light';
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.accent = w ? w.accent : 'cobalt';
}
const ICON = {
  customers:'<svg viewBox="0 0 24 24"><path d="M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1"/><circle cx="9" cy="7" r="3.2"/><path d="M22 20v-1a4 4 0 0 0-3-3.8"/></svg>',
  tasks:'<svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>',
  audit:'<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
  settings:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7 19.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 14H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.6 1.6 0 0 0 21 10h.1a2 2 0 1 1 0 4H21a1.6 1.6 0 0 0-1.6 1z"/></svg>'
};

function shell(inner) {
  const u = me(), w = S.db.workspace;
  const tabs = [['customers','Customers',ICON.customers],['tasks','Tasks',ICON.tasks],['audit','Audit',ICON.audit],['settings','Settings',ICON.settings]];
  const nav = `<nav class="tabbar" aria-label="Sections">${tabs.map(([id, label, ic]) =>
    `<button data-nav="${id}" aria-current="${S.view === id || (S.view === 'customer' && id === 'customers')}">${ic}<span>${label}</span></button>`).join('')}</nav>`;
  const bar = `<header class="appbar"><div class="inner">
      <div class="wordmark"><span class="dot"></span>Nexus</div>
      <div class="wsname">${esc(w.name)}</div>
      <div class="grow"></div>
      <span class="pill accent" title="Signed in as ${esc(u.name)}">${u.role.replace('_',' ')}</span>
      <button class="iconbtn" data-act="lock" title="Lock the workspace">Lock</button>
    </div></header>`;
  const body = `<div class="shell"><div class="side">${nav}</div><main class="main">${inner}</main></div>`;
  const modal = S.modal ? `<div class="modal" role="dialog" aria-modal="true">${S.modal}</div>` : '';
  return `<div class="app">${bar}${body}${modal}<div class="mobilenav">${nav}</div></div>`;
}

/* ---------- gate ---------- */
function gateScreen() {
  const raw = loadRaw();
  if (!raw) return onboarding();
  return unlockScreen(raw.workspace.name);
}
function onboarding() {
  return `<div class="gate"><div class="box">
    <div class="mark"><span class="dot"></span><span>Nexus CRM · local-first</span></div>
    <h1>Your customers, on your device.</h1>
    <p class="lede">A CRM that runs in the browser tab, keeps its data in this browser, and encrypts contact fields, notes and amounts with AES-256-GCM. No account, no server, no upload.</p>
    <form class="card stack" data-form="create">
      <div class="field"><label for="ws-name">Workspace name</label><input id="ws-name" name="name" placeholder="Nile Trading" required></div>
      <div class="grid2">
        <div class="field"><label for="ws-currency">Currency</label><select id="ws-currency" name="currency">${Object.keys(CURRENCIES).map(c => `<option value="${c}">${c}</option>`).join('')}</select></div>
        <div class="field"><label for="ws-preset">Workflow</label><select id="ws-preset" name="preset">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label for="ws-pass">Passphrase (encrypts the data)</label><input id="ws-pass" name="pass" type="password" minlength="8" placeholder="At least 8 characters" required></div>
      <button class="btn" type="submit">Create workspace</button>
    </form>
    <div class="row" style="margin-top:12px;justify-content:center">
      <button class="btn ghost" data-act="demo">Open the demo workspace</button>
    </div>
    <p class="foot">The demo seeds six customers, a ledger and tasks, and unlocks with a passphrase that is printed on screen.</p>
  </div></div>`;
}
function unlockScreen(name) {
  return `<div class="gate"><div class="box">
    <div class="mark"><span class="dot"></span><span>Nexus CRM · locked</span></div>
    <h1>${esc(name)}</h1>
    <p class="lede">The workspace is encrypted. Enter the passphrase to unlock it in this tab.</p>
    <form class="card stack" data-form="unlock">
      <div class="field"><label for="unlock-pass">Passphrase</label><input id="unlock-pass" name="pass" type="password" autofocus required></div>
      <button class="btn" type="submit">Unlock</button>
    </form>
    <div class="row" style="margin-top:12px;justify-content:center">
      <button class="btn ghost" data-act="demo-unlock">Demo passphrase is “${DEMO_PASS}”</button>
    </div>
    <p class="foot"><button class="btn ghost sm" data-act="wipe">Start over</button></p>
  </div></div>`;
}

/* ---------- views ---------- */
async function viewCustomers() {
  const all = customers();
  const q = S.query.toLowerCase();
  const rows = q ? all.filter(c => (c.company + ' ' + c.contact + ' ' + c.code).toLowerCase().includes(q)) : all;
  const items = [];
  for (const c of rows) {
    const r = S.db.records.filter(x => x.customerId === c.id && !x.voided);
    let total = 0;
    for (const x of r) total += Number(await unseal(S.key, x.amount) || 0);
    items.push(`<button class="item" data-open="${c.id}">
      <div class="spread"><div class="row" style="gap:10px">
        <span class="avatar" style="width:34px;height:34px;font-size:14px;border-radius:9px">${esc((c.company || '?')[0])}</span>
        <span><span class="title">${esc(c.company)}</span><span class="sub">${esc(c.contact || 'No contact')} · ${esc(c.code)}</span></span>
      </div><span class="right">${showMoney(total)}</span></div>
    </button>`);
  }
  const deleted = S.db.customers.filter(c => c.deleted);
  return `
    <div class="spread" style="margin-bottom:14px">
      <div><div class="eyebrow">Shared directory</div><h1>Customers</h1></div>
      <button class="btn" data-act="new-customer">New customer</button>
    </div>
    <div class="search" style="margin-bottom:14px">
      <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input id="q" placeholder="Search name, contact or code" value="${esc(S.query)}" autocomplete="off">
    </div>
    <div class="list">${items.join('') || `<div class="empty">No customer matches “${esc(S.query)}”.</div>`}</div>
    ${can('trash') && deleted.length ? `<div class="card" style="margin-top:16px">
      <div class="spread"><h3>Trash</h3><span class="pill">${deleted.length}</span></div>
      <div class="list" style="margin-top:10px">${deleted.map(c => `<div class="spread"><span>${esc(c.company)} <span class="faint small">${esc(c.code)}</span></span><button class="btn ghost sm" data-restore="${c.id}">Restore</button></div>`).join('')}</div>
    </div>` : ''}`;
}

async function viewCustomer() {
  const c = await customerView(S.openId);
  if (!c) { S.view = 'customers'; return viewCustomers(); }
  const recs = c.records.map(r => `<tr>
      <td>${esc(r.title)}${r.voided ? ' <span class="pill bad">voided</span>' : ''}</td>
      <td class="mono">${r.voided ? '—' : showMoney(r.amountPlain)}</td>
      <td><span class="pill ${r.status === 'PAID' ? 'ok' : r.status === 'OPEN' ? 'warn' : ''}">${r.status}</span></td>
      <td class="right">${can('voidRecord') && !r.voided ? `<button class="btn ghost sm" data-void="${r.id}">Void</button>` : ''}</td>
    </tr>`).join('');
  const tls = c.interactions.map(i => `<li class="tl"><div class="when">${fmtWhen(i.ts)} · ${esc(i.type)}</div><div class="what">${esc(i.bodyPlain)}</div><div class="who">${esc(i.author)} · ${i.role.replace('_',' ')}</div></li>`).join('');
  const tks = c.tasks.map(t => `<div class="spread" style="padding:8px 0;border-bottom:1px solid var(--line)">
      <span><span style="font-size:13.5px">${esc(t.title)}</span><span class="sub faint" style="display:block">${esc(t.routedTo)} · ${t.status === 'DONE' ? 'done' : 'open'}</span></span>
      ${t.status === 'OPEN' ? `<button class="btn ghost sm" data-complete="${t.id}">Complete</button>` : `<span class="pill ok">done</span>`}
    </div>`).join('');
  return `
    <button class="btn ghost sm" data-act="back" style="margin-bottom:14px">← All customers</button>
    <div class="card">
      <div class="custhead">
        <div class="spread">
          <div class="row" style="gap:12px">
            <span class="avatar">${esc((c.company || '?')[0])}</span>
            <div><h1 style="font-size:23px">${esc(c.company)}</h1>
              <div class="small muted">${esc(c.contact || 'No contact')} · ${esc(c.code)} · ${esc(c.tier)}</div></div>
          </div>
          <span class="pill ${c.status === 'ACTIVE' ? 'ok' : ''}">${c.status}</span>
        </div>
      </div>
      <div class="kv">
        <span class="k">Email</span><span>${esc(c.emailPlain) || '<span class="faint">none</span>'}</span>
        <span class="k">Phone</span><span class="mono">${esc(c.phonePlain) || '<span class="faint">none</span>'}</span>
        <span class="k">Last handled</span><span>${esc(c.lastHandledBy)} · ${fmtWhen(c.lastHandledAt)}</span>
      </div>
      <div class="metrics">
        <div class="metric"><div class="k">Lifetime</div><div class="v">${showMoney(c.total)}</div></div>
        <div class="metric"><div class="k">Records</div><div class="v">${c.records.filter(r => !r.voided).length}</div></div>
        <div class="metric"><div class="k">Open tasks</div><div class="v">${c.openTasks}</div></div>
      </div>
      <div class="row wrap">
        <button class="btn" data-act="add-note">Log interaction</button>
        <button class="btn ghost" data-act="add-record">Add record</button>
        <button class="btn ghost" data-act="add-task">Hand off a task</button>
        ${can('trash') ? `<button class="btn ghost" data-act="delete-customer">Move to trash</button>` : ''}
      </div>
    </div>
    <div class="card">
      <div class="cardhead"><h3>Ledger</h3><span class="pill">${esc(PRESETS[c.preset] || c.preset)}</span></div>
      ${c.records.length ? `<div class="tblwrap"><table><thead><tr><th>Record</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>${recs}</tbody></table></div>` : `<div class="empty">No records yet.</div>`}
    </div>
    <div class="card">
      <div class="cardhead"><h3>Timeline</h3><span class="pill">${c.interactions.length}</span></div>
      ${c.interactions.length ? `<ul class="timeline">${tls}</ul>` : `<div class="empty">Nothing logged yet.</div>`}
    </div>
    <div class="card">
      <div class="cardhead"><h3>Tasks</h3><span class="pill">${c.openTasks} open</span></div>
      ${c.tasks.length ? tks : `<div class="empty">No tasks on this customer.</div>`}
    </div>`;
}

function viewTasks() {
  const list = S.db.tasks.slice().sort((a, b) => (a.status === b.status ? b.created - a.created : a.status === 'OPEN' ? -1 : 1));
  const rows = list.map(t => {
    const c = S.db.customers.find(x => x.id === t.customerId);
    return `<div class="item">
      <div class="spread"><div>
        <div class="title">${esc(t.title)}</div>
        <div class="sub">${esc(c ? c.company : 'Unknown')} · routed to ${esc(t.routedTo)} · ${fmtWhen(t.created)}</div>
      </div><span class="pill ${t.status === 'DONE' ? 'ok' : 'warn'}">${t.status === 'DONE' ? 'done' : 'open'}</span></div>
      <div class="row" style="margin-top:10px">
        ${t.status === 'OPEN' ? `<button class="btn sm" data-complete="${t.id}">Complete</button>` : ''}
        ${t.status === 'OPEN' && can('reassignTask') ? `<button class="btn ghost sm" data-reassign="${t.id}">Reassign</button>` : ''}
        <button class="btn ghost sm" data-open="${t.customerId}">Open customer</button>
      </div>
    </div>`;
  }).join('');
  const open = list.filter(t => t.status === 'OPEN').length;
  return `<div class="spread" style="margin-bottom:14px"><div><div class="eyebrow">Handoffs</div><h1>Tasks</h1></div><span class="pill">${open} open</span></div>
    <div class="list">${rows || '<div class="empty">No tasks yet.</div>'}</div>`;
}

function viewAudit() {
  if (!can('auditLog')) return `<div class="card"><h2>Audit log</h2>
    <p class="muted" style="margin-top:6px">Only IT_ADMIN and OWNER can read it. You are ${esc(me().role)}.</p>
    <button class="btn" style="margin-top:12px" data-act="try-audit">Try to open it anyway</button></div>`;
  const rows = S.db.audit.map(a => `<tr>
      <td class="mono small">${new Date(a.ts).toLocaleString(undefined, {month:'short', day:'2-digit', hour:'2-digit', minute:'2-digit'})}</td>
      <td>${esc(a.actor)}<div class="faint small">${esc(a.role)}</div></td>
      <td class="mono small">${esc(a.action)}</td>
      <td>${esc(a.target)}<div class="faint small">${esc(a.details)}</div></td>
    </tr>`).join('');
  return `<div class="spread" style="margin-bottom:14px"><div><div class="eyebrow">Append-only</div><h1>Audit log</h1></div><span class="pill">${S.db.audit.length}</span></div>
    <div class="card"><div class="tblwrap"><table class="audit"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function viewSettings() {
  const w = S.db.workspace, u = me();
  return `<div class="spread" style="margin-bottom:14px"><div><div class="eyebrow">Workspace</div><h1>Settings</h1></div></div>
  <div class="card">
    <div class="cardhead"><h3>Acting as</h3><span class="pill accent">${u.role.replace('_',' ')}</span></div>
    <p class="small muted" style="margin-bottom:10px">Switch the signed-in role to see the tiers work. Every switch and every refusal lands in the audit log.</p>
    <div class="segmented">${S.db.users.map(x => `<button data-actor="${x.id}" aria-pressed="${x.id === u.id}">${esc(x.name.split(' ')[0])} · ${x.role.replace('_',' ')}</button>`).join('')}</div>
  </div>
  <div class="card">
    <h3>Appearance</h3>
    <div class="stack" style="margin-top:10px">
      <div class="field"><label>Theme</label><div class="segmented">${['light','dark','auto'].map(t => `<button data-theme="${t}" aria-pressed="${w.theme === t}">${t}</button>`).join('')}</div></div>
      <div class="field"><label>Accent</label><div class="swatches">${ACCENTS.map(a => `<button class="swatch" data-accent="${a}" aria-pressed="${w.accent === a}" style="background:${ACCENT_HEX[a]}" title="${a}"></button>`).join('')}</div></div>
    </div>
  </div>
  <div class="card">
    <h3>Workspace</h3>
    <div class="grid2" style="margin-top:10px">
      <div class="field"><label>Currency</label><select data-setting="currency">${Object.keys(CURRENCIES).map(c => `<option value="${c}" ${w.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>Workflow preset</label><select data-setting="preset">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}" ${w.preset === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    </div>
    <div class="row" style="margin-top:14px"><label class="switch"><input type="checkbox" data-setting="maskFinancialsForIt" ${w.maskFinancialsForIt ? 'checked' : ''}><span>Mask money for IT_ADMIN</span></label></div>
    <p class="small faint" style="margin-top:6px">Owner only. With masking on, the IT admin sees amounts as ${(CURRENCIES[w.currency] || '')} ••••.</p>
  </div>
  <div class="card">
    <h3>Encryption</h3>
    <p class="small muted" style="margin-top:6px">Contact fields, notes, record amounts and line items are stored as AES-256-GCM ciphertext. The key is derived from your passphrase with PBKDF2-SHA256 (150,000 iterations) and lives only in this tab's memory. Lock the workspace and the key is gone; reload and it must be derived again.</p>
    <div class="row wrap" style="margin-top:12px"><button class="btn ghost" data-act="peek">Show what is stored</button><button class="btn ghost" data-act="lock">Lock now</button></div>
  </div>
  <div class="card">
    <h3>Backup</h3>
    <p class="small muted" style="margin-top:6px">Export the whole workspace as one JSON file. It holds ciphertext, so it is useless without the passphrase.</p>
    <div class="row wrap" style="margin-top:12px"><button class="btn ghost" data-act="export">Export JSON</button><label class="btn ghost" style="display:inline-flex;align-items:center">Import<input type="file" accept="application/json" data-import class="hide"></label></div>
  </div>
  <div class="dangerzone">
    <h3>Start over</h3>
    <p class="small muted" style="margin-top:6px">Wipes this browser's workspace, including the demo data. There is no server copy.</p>
    <button class="btn danger" style="margin-top:12px" data-act="wipe">Delete this workspace</button>
  </div>`;
}

/* ---------- modals ---------- */
function modalNewCustomer() {
  return `<div class="sheet">
    <h2>New customer</h2><p class="sub">Contact details are encrypted before they touch storage.</p>
    <form class="stack" data-form="customer">
      <div class="field"><label>Company</label><input name="company" required autofocus placeholder="Nile Lighting"></div>
      <div class="grid2">
        <div class="field"><label>Contact person</label><input name="contact" placeholder="Aya Fahmy"></div>
        <div class="field"><label>Tier</label><select name="tier">${['Bronze','Silver','Gold'].map(t => `<option>${t}</option>`).join('')}</select></div>
      </div>
      <div class="grid2">
        <div class="field"><label>Email</label><input name="email" type="email" placeholder="name@company.example"></div>
        <div class="field"><label>Phone</label><input name="phone" placeholder="+20 100 000 0000"></div>
      </div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn" type="submit">Create customer</button></div>
    </form></div>`;
}
function modalNote() {
  return `<div class="sheet">
    <h2>Log an interaction</h2><p class="sub">Stored encrypted. The customer's “last handled” stamp updates with it.</p>
    <form class="stack" data-form="note">
      <div class="field"><label>Type</label><select name="type">${['NOTE','CALL','MEETING','EMAIL'].map(t => `<option>${t}</option>`).join('')}</select></div>
      <div class="field"><label>What happened</label><textarea name="body" rows="3" required placeholder="Asked for the second-floor quote by Thursday."></textarea></div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn" type="submit">Save</button></div>
    </form></div>`;
}
function modalRecord() {
  return `<div class="sheet">
    <h2>Add a record</h2><p class="sub">Amount and line items are encrypted; the total is computed after decryption.</p>
    <form class="stack" data-form="record">
      <div class="field"><label>What it is</label><input name="title" required placeholder="Q4 office lighting refit"></div>
      <div class="field"><label>Amount (${esc(S.db.workspace.currency)})</label><input name="amount" type="number" step="0.01" min="0" required placeholder="48250"></div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn" type="submit">Add record</button></div>
    </form></div>`;
}
function modalTask() {
  return `<div class="sheet">
    <h2>Hand off a task</h2><p class="sub">The note is encrypted. FRONTLINE can only route inside their own team.</p>
    <form class="stack" data-form="task">
      <div class="field"><label>Task</label><input name="title" required placeholder="Send the revised quote"></div>
      <div class="field"><label>Pinned note</label><textarea name="note" rows="2" placeholder="Needs the second-floor line items."></textarea></div>
      <div class="field"><label>Route to</label><select name="to">${S.db.users.map(u => `<option>${esc(u.name)} · ${u.role.replace('_',' ')}</option>`).join('')}</select></div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn" type="submit">Hand off</button></div>
    </form></div>`;
}
function modalVoid(id) {
  const r = S.db.records.find(x => x.id === id);
  return `<div class="sheet"><h2>Void this record?</h2><p class="sub">${esc(r.title)} stays in the ledger, struck through, with the reason. Nothing is deleted.</p>
    <form class="stack" data-form="void" data-id="${id}">
      <div class="field"><label>Reason</label><input name="reason" required placeholder="Duplicate of NX-1002"></div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn danger" type="submit">Void record</button></div>
    </form></div>`;
}
function modalReassign(id) {
  return `<div class="sheet"><h2>Reassign task</h2><p class="sub">Team leads and above can move work between people.</p>
    <form class="stack" data-form="reassign" data-id="${id}">
      <div class="field"><label>New owner</label><select name="to">${S.db.users.map(u => `<option>${esc(u.name)} · ${u.role.replace('_',' ')}</option>`).join('')}</select></div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">Cancel</button><button class="btn" type="submit">Reassign</button></div>
    </form></div>`;
}
function modalPeek() {
  const c = S.db.customers[0];
  const sample = c ? JSON.stringify({ company: c.company, contact: c.contact, email: c.email.slice(0, 48) + '…', phone: c.phone.slice(0, 40) + '…' }, null, 2) : '{}';
  return `<div class="sheet"><h2>What is actually stored</h2>
    <p class="sub">This is the raw record for the first customer, straight from localStorage. Names and codes stay readable so the app can search them; contact fields are ciphertext.</p>
    <pre class="mono small" style="background:var(--surface-2);border:1px solid var(--line);border-radius:10px;padding:12px;overflow:auto;white-space:pre-wrap">${esc(sample)}</pre>
    <div class="actions"><button class="btn" data-act="close">Close</button></div></div>`;
}

/* ---------- render ---------- */
async function render() {
  const root = document.getElementById('root');
  applyTheme();
  if (!S.db) { root.innerHTML = gateScreen(); return; }
  let inner = '';
  if (S.view === 'customers') inner = await viewCustomers();
  else if (S.view === 'customer') inner = await viewCustomer();
  else if (S.view === 'tasks') inner = viewTasks();
  else if (S.view === 'audit') inner = viewAudit();
  else if (S.view === 'settings') inner = viewSettings();
  root.innerHTML = shell(inner);
  const q = document.getElementById('q');
  if (q) { q.focus({ preventScroll: true }); q.setSelectionRange(q.value.length, q.value.length); }
}

/* ---------- events ---------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-nav],[data-act],[data-open],[data-complete],[data-void],[data-reassign],[data-restore],[data-actor],[data-theme],[data-accent]');
  if (!el) return;
  const d = el.dataset;
  if (d.nav) { S.view = d.nav; S.openId = null; return render(); }
  if (d.open) { S.view = 'customer'; S.openId = d.open; return render(); }
  if (d.complete) return completeTask(d.complete);
  if (d.void) return openModal(modalVoid(d.void));
  if (d.reassign) return openModal(modalReassign(d.reassign));
  if (d.restore) return restoreCustomer(d.restore);
  if (d.actor) return switchActor(d.actor);
  if (d.theme) return setSetting('theme', d.theme);
  if (d.accent) return setSetting('accent', d.accent);
  switch (d.act) {
    case 'back': S.view = 'customers'; S.openId = null; return render();
    case 'lock': return lock();
    case 'close': closeModal(); return render();
    case 'new-customer': if (require_('createCustomer', 'customer')) openModal(modalNewCustomer()); return render();
    case 'add-note': if (require_('addInteraction', 'interaction')) openModal(modalNote()); return render();
    case 'add-record': if (require_('addRecord', 'record')) openModal(modalRecord()); return render();
    case 'add-task': if (require_('addTask', 'task')) openModal(modalTask()); return render();
    case 'delete-customer': if (require_('trash', 'customer')) return softDelete(S.openId);
    case 'try-audit': require_('auditLog', 'get_audit_logs'); return render();
    case 'peek': return openModal(modalPeek());
    case 'export': return exportBackup();
    case 'wipe': clearStore(); S.db = null; S.key = null; return render();
    case 'demo': return startDemo();
    case 'demo-unlock': {
      const raw = loadRaw();
      return unlockWith(DEMO_PASS);
    }
  }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f).entries());
  const kind = f.dataset.form;
  if (kind === 'create') {
    await newWorkspace({ name: v.name.trim(), currency: v.currency, preset: v.preset, pass: v.pass });
    return render();
  }
  if (kind === 'unlock') return unlockWith(v.pass);
  if (kind === 'customer') return createCustomer(v);
  if (kind === 'note') return addInteraction(S.openId, v.type, v.body);
  if (kind === 'record') return addRecord(S.openId, v.title, Number(v.amount));
  if (kind === 'task') return addTask(S.openId, v.title, v.note, v.to.split(' · ')[0]);
  if (kind === 'void') return voidRecord(f.dataset.id, v.reason);
  if (kind === 'reassign') return reassignTask(f.dataset.id, v.to.split(' · ')[0]);
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { S.query = e.target.value; render(); }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.setting) {
    const val = t.type === 'checkbox' ? t.checked : t.value;
    return setSetting(t.dataset.setting, val);
  }
  if (t.matches('[data-import]') && t.files[0]) return importBackup(t.files[0]);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { closeModal(); render(); }
  if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) {
    const q = document.getElementById('q'); if (q) { e.preventDefault(); q.focus(); }
  }
});

/* ---------- unlock, backup, idle ---------- */
async function startDemo() {
  clearStore();
  await newWorkspace({ name: 'Nabta Trading', currency: 'EGP', preset: 'orders', pass: DEMO_PASS, demo: true });
  S.view = 'customers';
  toast('Demo workspace unlocked · passphrase ' + DEMO_PASS);
  render();
}
async function unlockWith(pass) {
  const raw = loadRaw();
  if (!raw) return render();
  try {
    const key = await deriveKey(pass, raw.workspace.salt);
    const probe = raw.customers[0];
    if (probe) await unseal(key, probe.email);
    S.db = raw; S.key = key; S.actingAs = (raw.users[0] || {}).id || null;
    S.lastActive = Date.now();
    audit('LOGIN_SUCCESS', (raw.users[0] || {}).name || 'workspace', 'Unlocked in this tab');
    S.view = 'customers';
    render();
  } catch {
    toast('That passphrase does not open this workspace', true);
  }
}
function exportBackup() {
  if (!require_('backup', 'create_backup')) return;
  const blob = new Blob([JSON.stringify(S.db, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'nexus-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click(); URL.revokeObjectURL(a.href);
  audit('BACKUP_CREATED', a.download, 'Workspace JSON, ciphertext only');
  render();
}
function importBackup(file) {
  if (!require_('backup', 'restore_backup')) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const db = JSON.parse(r.result);
      if (!db.workspace || !db.workspace.salt) throw new Error('not a Nexus backup');
      localStorage.setItem(STORE_KEY, JSON.stringify(db));
      S.db = null; S.key = null;
      toast('Backup restored. Unlock it with its passphrase.');
      render();
    } catch (err) { toast('That file is not a Nexus backup', true); }
  };
  r.readAsText(file);
}
function armIdle() {
  clearInterval(S.idleTimer);
  S.idleTimer = setInterval(() => {
    if (!S.db) return;
    const mins = S.db.workspace.idleMinutes || 10;
    if (Date.now() - S.lastActive > mins * 60000) lock();
  }, 15000);
}
['click','keydown','touchstart'].forEach(ev => document.addEventListener(ev, () => { S.lastActive = Date.now(); }, { passive: true }));

/* ---------- boot ---------- */
window.__nexusLoaded = true;
(async function boot() {
  try {
  applyTheme();
  if (!loadRaw() && location.hash === '#demo') { await startDemo(); armIdle(); return; }
  render();
  armIdle();
  } catch (err) { document.title = 'BOOTERR ' + (err && err.message); }
})();
