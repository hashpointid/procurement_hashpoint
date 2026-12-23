import '../css/app.css';

'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const num = (n) => Number(n || 0).toLocaleString('id-ID');
const tgl = (d) => { if (!d) return '-'; const s = String(d).slice(0, 10); const [y, m, day] = s.split('-'); return day && m && y ? `${day}/${m}/${y}` : s; };
const ROLE_LABELS = { SUPER_ADMIN: 'Super Admin / IT', REQUESTER: 'User Departemen (Pemohon)', BUYER: 'Purchasing (Monitor PR)', MANAGER: 'Manager Departemen', WAREHOUSE: 'Tim Penerima/Gudang', DIRECTION: 'Manajemen/Direksi' };

let token = localStorage.getItem('proc_token') || '';
let currentUser = null;
let route = 'dashboard';
const routeParams = {};
let modalOnSubmit = null;
const PAGE_TITLES = {
  dashboard: ['Executive Dashboard', 'Ringkasan Manajemen — KPI, tren & analisis pengadaan'],
  master: ['Master Data', 'Single source of truth: vendor, kategori & katalog barang/jasa'],
  dokumen: ['Dokumen Vendor', 'Legalitas, verifikasi & monitoring kadaluarsa (traffic light)'],
  pr: ['Permintaan Pembelian (PR)', 'Pengajuan kebutuhan oleh Unit Kerja'],
  rfq: ['RFQ & Perbandingan Harga', 'Undangan vendor, penawaran, bid tabulation & pemilihan pemenang'],
  po: ['Purchase Order', 'Penerbitan PO & antrean persetujuan Manager'],
  penerimaan: ['Penerimaan Barang & Jasa', 'Goods Receipt / BAST berdasarkan PO — mendukung penerimaan parsial'],
  evaluasi: ['Evaluasi Vendor', 'Penilaian kinerja vendor berbobot (skala 1–5 → Grade A–D)'],
  laporan: ['Laporan & Analitik', '13 laporan manajemen dengan filter & ekspor Excel/PDF'],
  pengaturan: ['Pengaturan Sistem', 'Pengguna & RBAC, profil perusahaan, penomoran, approval, SMTP, audit log'],
};

async function api(path, opts = {}) {
  if (!path.startsWith('/api')) path = '/api' + (path.startsWith('/') ? path : '/' + path);
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  let body;
  if (opts.form) { body = opts.form; }
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const res = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (res.status === 401 && !path.includes('/auth/login')) { logout(); throw new Error('Sesi berakhir, silakan login kembali'); }
  if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
  return data;
}
async function fetchList(path, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString();
  const r = await api(path + (qs ? '?' + qs : ''));
  return Array.isArray(r) ? { data: r, total: r.length, page: 1, limit: r.length || 50, totalPages: 1 } : r;
}
async function fetchAll(path, params = {}) {
  const r = await fetchList(path, params);
  return r.data;
}
function toast(msg, type = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.textContent = msg;
  $('#toastRoot').appendChild(t);
  setTimeout(() => t.remove(), 4200);
}
function pill(status, label) {
  const s = String(status || '');
  const map = {
    'Aktif': 'green', 'Valid': 'green', 'Disetujui': 'green', 'Selesai': 'green', 'Buka': 'green', 'Dikirim ke Vendor': 'blue',
    'Blacklist': 'red', 'Non-Aktif': 'red', 'Ditolak': 'red', 'Kadaluarsa': 'red', 'Dibatalkan': 'red', 'Rusak/Cacat': 'red',
    'Pending': 'yellow', 'Menunggu Review': 'yellow', 'Menunggu Persetujuan': 'yellow', 'Menunggu Persetujuan Manager': 'yellow', 'Menunggu Persetujuan Direksi': 'yellow',
    'Draft': 'grey', 'Revisi': 'orange', 'Dalam Proses RFQ': 'blue', 'Diterima Sebagian': 'blue', 'Tutup': 'grey',
    'Mendekati Kadaluarsa': 'yellow', 'Urgent': 'red', 'Normal': 'grey', 'Aman': 'green',
  };
  return `<span class="pill ${map[s] || 'grey'}">${esc(label || s)}</span>`;
}
function trafficDot(color) { return `<span class="dot ${color}" title="${color}"></span>`; }
function expiryPill(e) {
  if (!e) return pill('Draft', '-');
  const lbl = e.label + (e.days !== null && e.days !== undefined ? ` (${e.days} hari)` : '');
  return `${trafficDot(e.color)} ${pill(e.label, lbl)}`;
}
function gradePill(g) {
  const map = { A: ['green', 'A — Sangat Baik'], B: ['blue', 'B — Baik'], C: ['yellow', 'C — Cukup'], D: ['red', 'D — Kurang'] };
  const [c, l] = map[g] || ['grey', g || '-'];
  return `<span class="pill ${c}">${esc(l)}</span>`;
}

function openModal({ title, body, wide = false, xwide = false, submitLabel = 'Simpan', onSubmit = null, onOpen = null, hideFooter = false }) {
  modalOnSubmit = onSubmit;
  $('#modalRoot').innerHTML = `
    <div class="modal-backdrop" id="modalBackdrop">
      <div class="modal ${wide ? 'wide' : ''} ${xwide ? 'xwide' : ''}" role="dialog" aria-modal="true">
        <form id="modalForm" novalidate>
          <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="modal-x" id="modalClose">✕</button></div>
          <div class="modal-body">${body}</div>
          ${hideFooter ? '' : `<div class="modal-foot"><button type="button" class="btn btn-ghost" id="modalCancel">Batal</button><button type="submit" class="btn btn-primary">${esc(submitLabel)}</button></div>`}
        </form>
      </div>
    </div>`;
  $('#modalClose').onclick = closeModal;
  const cancel = $('#modalCancel'); if (cancel) cancel.onclick = closeModal;
  $('#modalBackdrop').addEventListener('mousedown', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
  $('#modalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!modalOnSubmit) return;
    const btn = e.target.querySelector('[type=submit]'); if (btn) btn.disabled = true;
    try { await modalOnSubmit(e.target); }
    catch (err) { toast(err.message || String(err), 'error'); }
    finally { if (btn) btn.disabled = false; }
  });
  if (onOpen) onOpen($('#modalForm'));
}
function closeModal() { $('#modalRoot').innerHTML = ''; modalOnSubmit = null; }
function confirmModal(msg) {
  return new Promise(resolve => {
    openModal({
      title: 'Konfirmasi', body: `<p style="margin:4px 0">${esc(msg)}</p>`, submitLabel: 'Ya, lanjutkan',
      onSubmit: async () => { closeModal(); resolve(true); },
    });
    const cancel = $('#modalCancel'); if (cancel) cancel.onclick = () => { closeModal(); resolve(false); };
    $('#modalClose').onclick = () => { closeModal(); resolve(false); };
  });
}
function promptModal(title, label, placeholder = '') {
  return new Promise(resolve => {
    openModal({
      title, body: `<div class="f-field"><label>${esc(label)}</label><textarea name="note" required placeholder="${esc(placeholder)}"></textarea></div>`, submitLabel: 'Kirim',
      onSubmit: async (form) => { const v = form.note.value.trim(); closeModal(); resolve(v); },
    });
    const done = () => resolve(null);
    const cancel = $('#modalCancel'); if (cancel) cancel.onclick = () => { closeModal(); done(); };
    $('#modalClose').onclick = () => { closeModal(); done(); };
  });
}
function field(name, label, o = {}) {
  const v = o.value ?? '';
  const req = o.required ? 'required' : '';
  let input = '';
  const t = o.type || 'text';
  if (t === 'select') {
    input = `<select name="${name}" ${req} ${o.disabled ? 'disabled' : ''}>${o.placeholder !== false ? `<option value="">— ${esc(o.placeholder || 'Pilih')} —</option>` : ''}
      ${(o.options || []).map(opt => `<option value="${esc(opt.value)}" ${String(opt.value) === String(v) ? 'selected' : ''}>${esc(opt.label)}</option>`).join('')}</select>`;
  } else if (t === 'textarea') {
    input = `<textarea name="${name}" ${req} placeholder="${esc(o.placeholder || '')}">${esc(v)}</textarea>`;
  } else if (t === 'checkbox') {
    return `<div class="f-field ${o.full ? 'full' : ''}"><label class="f-check"><input type="checkbox" name="${name}" value="1" ${v ? 'checked' : ''}> ${esc(label)}</label></div>`;
  } else {
    input = `<input type="${t}" name="${name}" value="${esc(v)}" ${req} placeholder="${esc(o.placeholder || '')}" ${o.step ? `step="${o.step}"` : ''} ${o.min !== undefined ? `min="${o.min}"` : ''}>`;
  }
  return `<div class="f-field ${o.full ? 'full' : ''}"><label>${esc(label)}${o.required ? ' *' : ''}</label>${input}${o.help ? `<div class="help">${esc(o.help)}</div>` : ''}</div>`;
}
function collectForm(form) {
  const out = {};
  new FormData(form).forEach((v, k) => { out[k] = v; });
  $$('input[type=checkbox][name]', form).forEach(cb => { if (!cb.checked) out[cb.name] = ''; });
  return out;
}
const PAGE_SIZE_OPTIONS = [5, 10, 15, 20, 25, 50, 100];
let globalPageSize = parseInt(localStorage.getItem('proc_page_size') || '15', 10);
if (!PAGE_SIZE_OPTIONS.includes(globalPageSize)) globalPageSize = 15;
const pageSizeState = {};
function getPageSize(key) { return pageSizeState[key] || globalPageSize; }
function setPageSize(key, v) {
  const n = parseInt(v, 10);
  const val = PAGE_SIZE_OPTIONS.includes(n) ? n : 15;
  pageSizeState[key] = val;
  globalPageSize = val;
  try { localStorage.setItem('proc_page_size', String(val)); } catch { /* abaikan */ }
  if (listState[key]) listState[key].page = 1;
}
function pagerHtml(list, key) {
  const totalPages = list.totalPages || 1;
  const curSize = list.limit || getPageSize(key);
  return `<div class="pager"><span>Halaman ${list.page} dari ${totalPages} • ${num(list.total)} data</span>
    <label class="ps-label">Tampilkan
      <select data-pagesize="${esc(key)}" class="ps-select" title="Jumlah data per halaman (kelipatan 5)">
        ${PAGE_SIZE_OPTIONS.map(n => `<option value="${n}" ${n === curSize ? 'selected' : ''}>${n}</option>`).join('')}
      </select> per halaman</label>
    <button class="btn btn-ghost btn-sm" data-action="page-prev" data-key="${esc(key)}" ${list.page <= 1 ? 'disabled' : ''}>‹ Sebelumnya</button>
    <button class="btn btn-ghost btn-sm" data-action="page-next" data-key="${esc(key)}" ${list.page >= totalPages ? 'disabled' : ''}>Berikutnya ›</button></div>`;
}
const listState = {};
function getParams(key, extra = {}) { return { page: listState[key]?.page || 1, limit: getPageSize(key), ...extra }; }
function setListState(key, list) { listState[key] = { page: list.page, totalPages: list.totalPages }; }
/** Pagination client-side untuk daftar yang dimuat sekaligus (Pengguna, Antrean Approval, hasil Laporan). */
function clientPage(rows, key) {
  const ps = getPageSize(key);
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / ps));
  const page = Math.min(Math.max(1, listState[key]?.page || 1), totalPages);
  listState[key] = { page, totalPages };
  return { rows: rows.slice((page - 1) * ps, page * ps), list: { page, totalPages, total, limit: ps } };
}

async function downloadAuthed(url, filename) {
  const res = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!res.ok) throw new Error('Gagal mengunduh file');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename || 'file'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function previewAuthed(url, title) {
  toast('Memuat preview dokumen…');
  const res = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!res.ok) throw new Error('Gagal membuka dokumen');
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const isImg = blob.type.startsWith('image/');
  openModal({
    title: title || 'Preview Dokumen', wide: true, hideFooter: true,
    body: isImg ? `<img src="${objUrl}" style="width:100%;border-radius:8px">` : `<iframe src="${objUrl}" style="width:100%;height:520px;border:1px solid var(--line);border-radius:8px"></iframe>`,
    onSubmit: null,
  });
}
async function exportReport(key, ext) {
  const f = reportFilterValues();
  const qs = new URLSearchParams(f).toString();
  const url = `/api/reports/${key}/export.${ext}` + (qs ? '?' + qs : '');
  await downloadAuthed(url, `laporan-${key}.${ext}`);
  toast('Laporan berhasil diunduh', 'success');
}

// ---------- Navigasi ----------
const NAV = [
  { section: 'Utama' },
  { key: 'dashboard', label: 'Dashboard', icon: '▦' },
  { section: 'Master & Kepatuhan' },
  { key: 'master', label: 'Master Data', icon: '🗂' },
  { key: 'dokumen', label: 'Dokumen Vendor', icon: '📄' },
  { section: 'Transaksi Pengadaan' },
  { key: 'pr', label: 'Permintaan (PR)', icon: '📝' },
  { key: 'rfq', label: 'RFQ & Seleksi', icon: '⚖' },
  { key: 'po', label: 'Purchase Order', icon: '🧾' },
  { key: 'penerimaan', label: 'Penerimaan (GRN)', icon: '📦' },
  { key: 'evaluasi', label: 'Evaluasi Vendor', icon: '⭐' },
  { section: 'Analitik & Sistem' },
  { key: 'laporan', label: 'Laporan', icon: '📊' },
  { key: 'pengaturan', label: 'Pengaturan', icon: '⚙', roles: ['SUPER_ADMIN'] },
];
const NAV_ICONS = {
  dashboard:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/></svg>',
  master:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="7" cy="7" r="1"/><circle cx="7" cy="12" r="1"/><circle cx="7" cy="17" r="1"/></svg>',
  dokumen:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"/><path d="M14 2v5h5M9 13h6M9 17h6"/></svg>',
  pr:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 11l2 2 4-5"/><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>',
  rfq:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 7h12M8 12h12M8 17h12"/><path d="M3 7h.01M3 12h.01M3 17h.01"/></svg>',
  po:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 2h12v20l-2-1-2 1-2-1-2 1-2-1-2 1V2z"/><path d="M9 7h6M9 11h6M9 15h4"/></svg>',
  penerimaan:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/></svg>',
  evaluasi:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.8l6.5-.9z"/></svg>',
  laporan:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19h16"/><path d="M7 16V9"/><path d="M12 16V5"/><path d="M17 16v-7"/></svg>',
  pengaturan:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/><path d="M19.4 15a1 1 0 0 0 .2 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1 1 0 0 0-1.8.2 1 1 0 0 0-.2.6V21a2 2 0 0 1-4 0v-.1a1 1 0 0 0-1.8-.2 1 1 0 0 0-1.8-.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1 1 0 0 0-.2-1.8 1 1 0 0 0-.6-.2H3a2 2 0 0 1 0-4h.1a1 1 0 0 0 .2-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1 1 0 0 0 1.8-.2 1 1 0 0 0 .2-.6V3a2 2 0 0 1 4 0v.1a1 1 0 0 0 1.8.2 1 1 0 0 0 1.8.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1 1 0 0 0 .2 1.8 1 1 0 0 0 .6.2H21a2 2 0 0 1 0 4h-.1a1 1 0 0 0-.6.2z"/></svg>',
};
function buildNav() {
  const nav = $('#mainNav');
  nav.innerHTML = NAV.map(item => {
    if (item.section) return `<div class="nav-section"><span class="nav-section-line"></span><span class="nav-section-text">${esc(item.section)}</span></div>`;
    if (item.roles && !item.roles.includes(currentUser.role)) return '';
    const icon = NAV_ICONS[item.key] || `<span>${esc(item.icon || '•')}</span>`;
    const active = route === item.key;
    return `<button class="nav-item ${active ? 'active' : ''}" data-nav="${item.key}" data-tip="${esc(item.label)}">
      <span class="ico">${icon}</span>
      <span class="lbl">${esc(item.label)}</span>
      <span class="nav-active-dot"></span>
    </button>`;
  }).join('');
  $$('[data-nav]').forEach(b => b.onclick = () => navigate(b.dataset.nav));

  const name = (currentUser && currentUser.name) || '-';
  const roleLabel = (ROLE_LABELS[currentUser?.role] || currentUser?.role || '-');
  const avatar = name.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase() || 'U';
  const av = $('#sideAvatar'); if (av) av.textContent = avatar;
  const sn = $('#sideUserName'); if (sn) sn.textContent = name;
  const sr = $('#sideUserRole'); if (sr) sr.textContent = roleLabel;
  const ha = $('#headerAvatar'); if (ha) ha.textContent = avatar;
  const un = $('#userName'); if (un) un.textContent = name;
  const ur = $('#userRole'); if (ur) ur.textContent = roleLabel;
  initSidebar();
}

function initSidebar() {
  const btn = document.getElementById('sidebarToggle');
  const shell = document.querySelector('.app-shell');
  if (!btn || !shell) return;
  const key = 'proc_sidebar_collapsed';
  const apply = (v) => {
    shell.classList.toggle('sidebar-collapsed', !!v);
    localStorage.setItem(key, v ? '1' : '0');
  };
  if (!btn.dataset.bound) {
    apply(localStorage.getItem(key) === '1');
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => apply(!shell.classList.contains('sidebar-collapsed')));
  }
}
const ROUTES = ['dashboard','master','dokumen','pr','rfq','po','penerimaan','evaluasi','laporan','pengaturan'];
function routeFromPath() {
  const seg = (location.pathname || '/').replace(/^\/+|\/+$/g, '').split('/')[0].trim();
  return ROUTES.includes(seg) ? seg : 'dashboard';
}
function syncPath(r, replace = false) {
  const want = '/' + r;
  if (location.pathname !== want) {
    if (replace) history.replaceState({ route: r }, '', want);
    else history.pushState({ route: r }, '', want);
  }
}
function navigate(r, params = {}) {
  route = r; Object.assign(routeParams, params);
  syncPath(r);
  const [title, sub] = PAGE_TITLES[r] || [r, ''];
  $('#pageTitle').textContent = title; $('#pageSub').textContent = sub;
  buildNav();
  const renderers = { dashboard: renderDashboard, master: renderMaster, dokumen: renderDokumen, pr: renderPR, rfq: renderRFQ, po: renderPO, penerimaan: renderPenerimaan, evaluasi: renderEvaluasi, laporan: renderLaporan, pengaturan: renderPengaturan };
  const fn = renderers[r] || renderDashboard;
  Promise.resolve(fn()).catch(e => { $('#page').innerHTML = `<div class="card"><div class="empty">⚠ ${esc(e.message)}</div></div>`; });
  refreshBell();
}
window.addEventListener('popstate', () => {
  if (!currentUser) return;
  const r = routeFromPath();
  if (r !== route) {
    route = r;
    const [title, sub] = PAGE_TITLES[r] || [r, ''];
    $('#pageTitle').textContent = title; $('#pageSub').textContent = sub;
    buildNav();
    const renderers = { dashboard: renderDashboard, master: renderMaster, dokumen: renderDokumen, pr: renderPR, rfq: renderRFQ, po: renderPO, penerimaan: renderPenerimaan, evaluasi: renderEvaluasi, laporan: renderLaporan, pengaturan: renderPengaturan };
    const fn = renderers[r] || renderDashboard;
    Promise.resolve(fn()).catch(e => { $('#page').innerHTML = `<div class="card"><div class="empty">⚠ ${esc(e.message)}</div></div>`; });
    refreshBell();
  }
});
function loadingHtml(text = 'Memuat data…') { return `<div class="card"><div class="empty">${esc(text)}</div></div>`; }

// ---------- Notifikasi ----------
async function refreshBell() {
  if (!token) return;
  try {
    const r = await api('/api/notifications?limit=30');
    const badge = $('#bellBadge');
    badge.textContent = r.unread; badge.classList.toggle('hidden', !r.unread);
    $('#bellPanel').innerHTML = `<div class="bell-head"><strong>Notifikasi</strong><button class="btn btn-ghost btn-sm" id="readAllBtn" ${r.unread ? '' : 'disabled'}>Tandai dibaca semua</button></div>` +
      (r.data.length ? r.data.map(n => `<div class="bell-item ${n.is_read ? '' : 'unread'}" data-notif="${n.id}"><strong>${esc(n.title)}</strong><p>${esc(n.body)}</p><small>${esc((n.created_at || '').replace('T', ' ').slice(0, 16))}</small></div>`).join('') : `<div class="empty">Tidak ada notifikasi</div>`);
    const ra = $('#readAllBtn'); if (ra) ra.onclick = async () => { await api('/api/notifications/read-all', { method: 'POST', body: {} }); refreshBell(); };
    $$('[data-notif]').forEach(el => el.onclick = async () => { await api(`/api/notifications/${el.dataset.notif}/read`, { method: 'POST', body: {} }); refreshBell(); });
  } catch { /* abaikan */ }
}

// ---------- Dashboard ----------
async function renderDashboard() {
  $('#page').innerHTML = loadingHtml();
  const o = await api('/dashboard/overview');
  const k = o.kpis;
  const maxTrend = Math.max(1, ...o.trend_po_per_month.map(t => Number(t.total) || 0));
  const compTotal = o.composition_barang_jasa.reduce((s, c) => s + (Number(c.total) || 0), 0) || 1;
  const role = currentUser.role;
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';
  const todos = [];
  if (k.pr_awaiting_approval) todos.push({ cls: 'info', icon: '📝', text: `<strong>${num(k.pr_awaiting_approval)} PR menunggu persetujuan</strong>`, sub: 'Perlu review manager departemen.', action: "navigate('pr')" , actionLabel: 'Buka PR' });
  if (k.po_awaiting_approval) todos.push({ cls: 'warn', icon: '🧾', text: `<strong>${num(k.po_awaiting_approval)} PO menunggu persetujuan</strong>`, sub: 'Tinjau antrean approval PO.', action: "navigate('po')", actionLabel: 'Buka PO' });
  if (k.expiry_warnings) todos.push({ cls: 'danger', icon: '📄', text: `<strong>${num(k.expiry_warnings)} dokumen vendor perlu perhatian</strong>`, sub: 'Kadaluarsa / mendekati kadaluarsa (≤60 hari).', action: "navigate('dokumen')", actionLabel: 'Lihat Dokumen' });
  if (!todos.length) todos.push({ cls: 'ok', icon: '✅', text: '<strong>Semua antrean bersih</strong>', sub: 'Tidak ada tugas mendesak saat ini.', action: "navigate('laporan')", actionLabel: 'Lihat Laporan' });

  const topVendorMax = Math.max(1, ...(o.top_vendors || []).map(v => Number(v['Total Nilai PO']) || 0));
  const topCatMax = Math.max(1, ...(o.top_categories || []).map(c => Number(c['Total Nilai']) || 0));
  const savingRate = (Number(k.total_ytd) || 0) > 0 ? ((Number(k.total_saving) || 0) / Number(k.total_ytd) * 100) : 0;
  const trendTotal = (o.trend_po_per_month || []).reduce((s,t)=>s+(Number(t.total)||0),0);
  const bestMonth = (o.trend_po_per_month || []).reduce((best, t) => (Number(t.total)||0) > (Number(best?.total)||0) ? t : best, null);

  const kpis = [
    { label:'Total Pengadaan YTD', value: rp(k.total_ytd), sub:'Nilai PO disetujui tahun ini', icon:'📈', tone:'navy', nav:'po' },
    { label:'Total Pengadaan MTD', value: rp(k.total_mtd), sub:'Bulan berjalan', icon:'🗓️', tone:'blue', nav:'po' },
    { label:'Total Cost Saving', value: rp(k.total_saving), sub:`Estimasi PR vs harga pemenang${savingRate?` • ${savingRate.toFixed(1)}%`:''}`, icon:'💡', tone:'green', nav:'laporan' },
    { label:'PR Aktif', value: num(k.pr_active), sub:`${num(k.pr_awaiting_approval)} menunggu persetujuan`, icon:'📝', tone:'amber', nav:'pr' },
    { label:'PO Diterbitkan (YTD)', value: num(k.po_issued_ytd), sub:`${num(k.po_awaiting_approval)} dalam antrean approval`, icon:'🧾', tone:'violet', nav:'po' },
    { label:'Vendor Aktif', value: num(k.vendor_active), sub:'Vendor terdaftar & aktif', icon:'🏢', tone:'teal', nav:'master' },
    { label:'Dokumen Kadaluarsa', value: num(k.expiry_warnings), sub:'Expired / ≤60 hari lagi', icon:'⚠️', tone: k.expiry_warnings ? 'red' : 'green', nav:'dokumen' },
  ];

  $('#page').innerHTML = `
    <div class="dash-hero">
      <div class="dash-hero-copy">
        <div class="eyebrow">Procurement Command Center</div>
        <h2 class="dash-title">${greet}, ${esc((currentUser.name||'').split(' ')[0] || 'User')}</h2>
        <p class="dash-sub">Ringkasan real-time proses PR → RFQ → PO → Penerimaan. Pantau nilai pengadaan, antrean persetujuan, dan risiko vendor dari satu layar.</p>
        <div class="dash-hero-meta">
          <span class="dash-pill"><span class="dot-live"></span>Live data</span>
          <span class="dash-pill">${esc(now.toLocaleDateString('id-ID',{weekday:'long', day:'2-digit', month:'long', year:'numeric'}))}</span>
          <span class="dash-pill">Role: ${esc(ROLE_LABELS[role] || role)}</span>
        </div>
      </div>
      <div class="dash-hero-actions">
        <button class="btn btn-ghost btn-sm" data-action="dash-refresh">↻ Refresh</button>
        <button class="btn btn-primary btn-sm" data-action="dash-nav" data-nav="pr">+ Buat / Lihat PR</button>
      </div>
    </div>

    <div class="dash-kpis">
      ${kpis.map(card => `
        <button class="dash-kpi tone-${card.tone}" data-action="dash-nav" data-nav="${esc(card.nav)}" title="Buka ${esc(card.label)}">
          <div class="dash-kpi-top">
            <span class="dash-kpi-label">${esc(card.label)}</span>
            <span class="dash-kpi-icon">${card.icon}</span>
          </div>
          <div class="dash-kpi-value">${card.value}</div>
          <div class="dash-kpi-sub">${esc(card.sub)}</div>
        </button>`).join('')}
    </div>

    <div class="dash-main-grid">
      <div class="card dash-card">
        <div class="dash-card-head">
          <div>
            <div class="eyebrow">Tren Pengadaan</div>
            <h3 class="mb0">Nilai PO per Bulan <span class="sub">(${now.getFullYear()})</span></h3>
          </div>
          <div class="dash-card-meta">
            <span class="muted small">Total ${rp(trendTotal)}</span>
            ${bestMonth ? `<span class="pill blue">Tertinggi: ${esc(String(bestMonth.bulan||'').slice(5))}</span>` : ''}
          </div>
        </div>
        <div class="dash-chart-wrap">
          <div class="dash-yaxis"><span>${rp(maxTrend)}</span><span>${rp(maxTrend/2)}</span><span>Rp 0</span></div>
          <div class="bars dash-bars">${(o.trend_po_per_month||[]).map(t => {
            const val = Number(t.total)||0;
            const h = Math.max(2, (val / maxTrend) * 100);
            const short = val >= 1e9 ? (val/1e9).toFixed(1)+'M' : val >= 1e6 ? Math.round(val/1e6)+'jt' : (val>0?Math.round(val/1e3)+'rb':'');
            return `<div class="bar-col dash-bar-col" title="${esc(t.bulan)}: ${rp(val)}">
              <div class="bar-val">${short}</div>
              <div class="bar-track"><div class="bar dash-bar" style="height:${h}%"><span class="bar-glow"></span></div></div>
              <div class="bar-lbl">${esc(String(t.bulan||'').slice(5))}</div>
            </div>`;
          }).join('')}</div>
        </div>
      </div>

      <div class="card dash-card">
        <div class="dash-card-head">
          <div>
            <div class="eyebrow">Fokus Hari Ini</div>
            <h3 class="mb0">Tugas & Peringatan</h3>
          </div>
          <span class="pill ${todos.some(t=>t.cls==='danger'||t.cls==='warn')?'yellow':'green'}">${todos.length} item</span>
        </div>
        <div class="dash-todo-list">
          ${todos.map(t => `
            <div class="dash-todo ${t.cls}">
              <div class="dash-todo-icon">${t.icon}</div>
              <div class="dash-todo-body">
                <div class="dash-todo-text">${t.text}</div>
                <div class="small muted">${esc(t.sub||'')}</div>
              </div>
              <button class="btn btn-ghost btn-sm" onclick="${t.action}">${esc(t.actionLabel||'Buka')}</button>
            </div>`).join('')}
        </div>

        <div class="section-title" style="margin-top:16px">Komposisi Pengadaan</div>
        ${o.composition_barang_jasa.length ? `
          <div class="dash-composition">
            ${o.composition_barang_jasa.map((c, i) => {
              const val = Number(c.total)||0; const pct = (val/compTotal*100);
              return `<div class="dash-comp-row">
                <div class="dash-comp-label"><span class="dot ${i===0?'navy':'orange'}"></span><span>${esc(c.type)}</span><strong>${pct.toFixed(1)}%</strong></div>
                <div class="hbar"><i style="width:${Math.max(2,pct)}%;${i===1?'background:linear-gradient(90deg,#f59e0b,#fbbf24)':''}"></i></div>
                <div class="small muted">${rp(val)}</div>
              </div>`;
            }).join('')}
          </div>` : '<div class="empty">Belum ada PO yang disetujui</div>'}
      </div>
    </div>

    <div class="grid-2">
      <div class="card dash-card">
        <div class="dash-card-head"><div><div class="eyebrow">Vendor Teratas</div><h3 class="mb0">Top 5 Vendor <span class="sub">(nilai PO disetujui)</span></h3></div><button class="btn btn-ghost btn-sm" data-action="dash-nav" data-nav="master">Lihat Master</button></div>
        ${o.top_vendors.length ? `<div class="dash-rank-list">${o.top_vendors.map((v, i) => {
          const val = Number(v['Total Nilai PO'])||0; const pct = Math.max(2, val/topVendorMax*100);
          return `<div class="dash-rank-row">
            <div class="dash-rank-no">${i+1}</div>
            <div class="dash-rank-main">
              <div class="dash-rank-top"><span class="dash-rank-name">${esc(v['Vendor']||'-')}</span><span class="dash-rank-val">${rp(val)}</span></div>
              <div class="hbar orange"><i style="width:${pct}%"></i></div>
            </div>
          </div>`;
        }).join('')}</div>` : '<div class="empty">Belum ada data spend</div>'}
      </div>
      <div class="card dash-card">
        <div class="dash-card-head"><div><div class="eyebrow">Kategori Teratas</div><h3 class="mb0">Top 5 Kategori Pengadaan</h3></div><button class="btn btn-ghost btn-sm" data-action="dash-nav" data-nav="laporan">Buka Laporan</button></div>
        ${o.top_categories.length ? `<div class="dash-rank-list">${o.top_categories.map((c, i) => {
          const val = Number(c['Total Nilai'])||0; const pct = Math.max(2, val/topCatMax*100);
          return `<div class="dash-rank-row">
            <div class="dash-rank-no">${i+1}</div>
            <div class="dash-rank-main">
              <div class="dash-rank-top"><span class="dash-rank-name">${esc(c['Kategori Pengadaan']||'-')}</span><span class="dash-rank-val">${rp(val)}</span></div>
              <div class="hbar"><i style="width:${pct}%"></i></div>
            </div>
          </div>`;
        }).join('')}</div>` : '<div class="empty">Belum ada data kategori</div>'}
      </div>
    </div>
  `;
}

// --- Vite/global exposure ---
try{window.api = api;}catch(e){}
try{window.fetchList = fetchList;}catch(e){}
try{window.fetchAll = fetchAll;}catch(e){}
try{window.toast = toast;}catch(e){}
try{window.pill = pill;}catch(e){}
try{window.trafficDot = trafficDot;}catch(e){}
try{window.expiryPill = expiryPill;}catch(e){}
try{window.gradePill = gradePill;}catch(e){}
try{window.openModal = openModal;}catch(e){}
try{window.closeModal = closeModal;}catch(e){}
try{window.confirmModal = confirmModal;}catch(e){}
try{window.promptModal = promptModal;}catch(e){}
try{window.field = field;}catch(e){}
try{window.collectForm = collectForm;}catch(e){}
try{window.getPageSize = getPageSize;}catch(e){}
try{window.setPageSize = setPageSize;}catch(e){}
try{window.pagerHtml = pagerHtml;}catch(e){}
try{window.getParams = getParams;}catch(e){}
try{window.setListState = setListState;}catch(e){}
try{window.clientPage = clientPage;}catch(e){}
try{window.downloadAuthed = downloadAuthed;}catch(e){}
try{window.previewAuthed = previewAuthed;}catch(e){}
try{window.exportReport = exportReport;}catch(e){}
try{window.buildNav = buildNav;}catch(e){}
try{window.routeFromPath = routeFromPath;}catch(e){}
try{window.syncPath = syncPath;}catch(e){}
try{window.navigate = navigate;}catch(e){}
try{window.loadingHtml = loadingHtml;}catch(e){}
try{window.refreshBell = refreshBell;}catch(e){}
try{window.renderDashboard = renderDashboard;}catch(e){}
try{window.$ = $;}catch(e){}
try{window.$$ = $$;}catch(e){}
try{window.esc = esc;}catch(e){}
try{window.rp = rp;}catch(e){}
try{window.num = num;}catch(e){}
try{window.tgl = tgl;}catch(e){}
try{window.ROLE_LABELS = ROLE_LABELS;}catch(e){}
try{window.token = token;}catch(e){}
try{window.currentUser = currentUser;}catch(e){}
try{window.route = route;}catch(e){}
try{window.routeParams = routeParams;}catch(e){}
try{window.modalOnSubmit = modalOnSubmit;}catch(e){}
try{window.PAGE_TITLES = PAGE_TITLES;}catch(e){}
try{window.PAGE_SIZE_OPTIONS = PAGE_SIZE_OPTIONS;}catch(e){}
try{window.globalPageSize = globalPageSize;}catch(e){}
try{window.pageSizeState = pageSizeState;}catch(e){}
try{window.listState = listState;}catch(e){}
try{window.NAV = NAV;}catch(e){}
try{window.ROUTES = ROUTES;}catch(e){}

'use strict';
