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

let __loadingCount = 0;
let __loadingTimer = null;
function ensureLoadingBar() {
  let el = document.getElementById('globalLoading');
  if (!el) {
    el = document.createElement('div');
    el.id = 'globalLoading';
    el.className = 'global-loading';
    el.innerHTML = '<div class="global-loading-bar"></div><div class="global-loading-pill"><span class="spinner"></span><span>Memproses...</span></div>';
    document.body.appendChild(el);
  }
  return el;
}
function setGlobalLoading(active) {
  const el = ensureLoadingBar();
  if (active) {
    if (__loadingTimer) clearTimeout(__loadingTimer);
    __loadingTimer = setTimeout(() => el.classList.add('show'), 180); // hindari flicker untuk request cepat
  } else {
    if (__loadingTimer) { clearTimeout(__loadingTimer); __loadingTimer = null; }
    el.classList.remove('show');
  }
}
function beginLoading() { __loadingCount++; if (__loadingCount === 1) setGlobalLoading(true); }
function endLoading() { __loadingCount = Math.max(0, __loadingCount - 1); if (__loadingCount === 0) setGlobalLoading(false); }

async function api(path, opts = {}) {
  if (!path.startsWith('/api')) path = '/api' + (path.startsWith('/') ? path : '/' + path);
  const headers = {};
  if (token) headers['Authorization'] = 'Bearer ' + token;
  let body;
  if (opts.form) { body = opts.form; }
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const showLoading = opts.loading !== false;
  if (showLoading) beginLoading();
  try {
    const res = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
    if (res.status === 401 && !path.includes('/auth/login')) { logout(); throw new Error('Sesi berakhir, silakan login kembali'); }
    if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
  } finally {
    if (showLoading) endLoading();
  }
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
    const rows = o.rows ? ` rows="${Number(o.rows)}"` : '';
    input = `<textarea name="${name}" ${req}${rows} placeholder="${esc(o.placeholder || '')}">${esc(v)}</textarea>`;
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
  { key: 'stok', label: 'Stok Gudang', icon: '🏬', roles: ['SUPER_ADMIN','WAREHOUSE','BUYER','MANAGER'] },
  { key: 'mr', label: 'Material Request (MR)', icon: '📋' },
  { key: 'evaluasi', label: 'Evaluasi Vendor', icon: '⭐' },
  { section: 'Analitik & Sistem' },
  { key: 'laporan', label: 'Laporan', icon: '📊' },
  { key: 'sistem', label: 'Sistem', icon: '🧭' },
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
  stok:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 9l9-5 9 5-9 5-9-5z"/><path d="M3 9v6l9 5 9-5V9"/><path d="M3 15l9 5 9-5"/></svg>',
  mr:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1"/><path d="M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2"/><path d="M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2"/><path d="M9 14l2 2 4-4"/></svg>',
  evaluasi:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.8l6.5-.9z"/></svg>',
  laporan:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19h16"/><path d="M7 16V9"/><path d="M12 16V5"/><path d="M17 16v-7"/></svg>',
  sistem:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M8 6h8M7.2 7.6l3.6 7.2M16.8 7.6l-3.6 7.2"/></svg>',
  pengaturan:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/><path d="M19.4 15a1 1 0 0 0 .2 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1 1 0 0 0-1.8.2 1 1 0 0 0-.2.6V21a2 2 0 0 1-4 0v-.1a1 1 0 0 0-1.8-.2 1 1 0 0 0-1.8-.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1 1 0 0 0-.2-1.8 1 1 0 0 0-.6-.2H3a2 2 0 0 1 0-4h.1a1 1 0 0 0 .2-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1 1 0 0 0 1.8-.2 1 1 0 0 0 .2-.6V3a2 2 0 0 1 4 0v.1a1 1 0 0 0 1.8.2 1 1 0 0 0 1.8.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1 1 0 0 0 .2 1.8 1 1 0 0 0 .6.2H21a2 2 0 0 1 0 4h-.1a1 1 0 0 0-.6.2z"/></svg>',
};
const NAV_MODULE_MAP = {
  dashboard: 'dashboard',
  master: 'master',
  dokumen: 'vendor_documents',
  pr: 'purchase_requests',
  rfq: 'rfqs',
  po: 'purchase_orders',
  penerimaan: 'goods_receipts',
  stok: 'stocks',
  mr: 'material_requests',
  evaluasi: 'evaluations',
  laporan: 'reports',
  sistem: 'dashboard', // info sistem/workflow umum
  pengaturan: 'settings',
};
function canReadModule(module) {
  if (!currentUser) return false;
  if (currentUser.role === 'SUPER_ADMIN') return true;
  const perms = currentUser.permissions || {};
  if (perms['*']?.read) return true;
  return !!(perms[module]?.read);
}
function canAccessNav(key) {
  const mod = NAV_MODULE_MAP[key];
  if (!mod) return true;
  if (mod === 'settings') return currentUser?.role === 'SUPER_ADMIN';
  return canReadModule(mod);
}

function buildNav() {
  const nav = $('#mainNav');
  const visible = [];
  for (const item of NAV) {
    if (item.section) { visible.push(item); continue; }
    if (item.roles && !item.roles.includes(currentUser.role)) continue;
    if (!canAccessNav(item.key)) continue;
    visible.push(item);
  }
  // buang section header yang tidak punya item di bawahnya
  const cleaned = visible.filter((item, idx) => {
    if (!item.section) return true;
    for (let i = idx + 1; i < visible.length; i++) {
      if (visible[i].section) break;
      return true;
    }
    return false;
  });
  nav.innerHTML = cleaned.map(item => {
    if (item.section) return `<div class="nav-section"><span class="nav-section-line"></span><span class="nav-section-text">${esc(item.section)}</span></div>`;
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
  const ha = $('#headerAvatar');
  if (ha) {
    if (currentUser && currentUser.avatar_path) {
      ha.innerHTML = `<img src="/api/users/${currentUser.id}/avatar-file?token=${encodeURIComponent(token||'')}" alt="Avatar" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block">`;
      ha.style.padding='0'; ha.style.overflow='hidden';
    } else {
      ha.textContent = avatar; ha.style.padding=''; ha.style.overflow='';
    }
  }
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
const ROUTES = ['dashboard','master','dokumen','pr','rfq','po','penerimaan','stok','mr','evaluasi','laporan','sistem','pengaturan'];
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
  if (r !== 'dashboard' && !canAccessNav(r)) {
    toast('Anda tidak memiliki akses ke menu ini', 'warning');
    r = 'dashboard';
  }
  route = r; Object.assign(routeParams, params);
  syncPath(r);
  const [title, sub] = PAGE_TITLES[r] || [r, ''];
  $('#pageTitle').textContent = title; $('#pageSub').textContent = sub;
  buildNav();
  const renderers = { dashboard: renderDashboard, master: renderMaster, dokumen: renderDokumen, pr: renderPR, rfq: renderRFQ, po: renderPO, penerimaan: renderPenerimaan, stok: renderStok, mr: renderMR, evaluasi: renderEvaluasi, laporan: renderLaporan, sistem: renderSistem, pengaturan: renderPengaturan };
  const fn = renderers[r] || renderDashboard;
  Promise.resolve(fn()).catch(e => { $('#page').innerHTML = `<div class="card"><div class="empty">⚠ ${esc(e.message)}</div></div>`; });
  refreshBell();
}
window.addEventListener('popstate', () => {
  if (!currentUser) return;
  let r = routeFromPath();
  if (r !== 'dashboard' && !canAccessNav(r)) r = 'dashboard';
  if (r !== route) {
    route = r;
    const [title, sub] = PAGE_TITLES[r] || [r, ''];
    $('#pageTitle').textContent = title; $('#pageSub').textContent = sub;
    buildNav();
    const renderers = { dashboard: renderDashboard, master: renderMaster, dokumen: renderDokumen, pr: renderPR, rfq: renderRFQ, po: renderPO, penerimaan: renderPenerimaan, stok: renderStok, mr: renderMR, evaluasi: renderEvaluasi, laporan: renderLaporan, sistem: renderSistem, pengaturan: renderPengaturan };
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
    const r = await api('/notifications?limit=30', { loading: false });
    const badge = $('#bellBadge');
    badge.textContent = r.unread;
    badge.classList.toggle('hidden', !r.unread);
    badge.classList.toggle('prio-high', (r.critical_unread || 0) > 0);
    const pLabel = (p) => ({critical:'KRITIS',high:'TINGGI',normal:'NORMAL',low:'RENDAH'}[p] || 'NORMAL');
    const pClass = (p) => ({critical:'danger',high:'warn',normal:'info',low:'gray'}[p] || 'info');
    $('#bellPanel').innerHTML = `<div class="bell-head"><strong>Notifikasi</strong><div class="flex" style="gap:6px;align-items:center">${r.critical_unread?`<span class="pill danger">${r.critical_unread} prioritas</span>`:''}<button class="btn btn-ghost btn-sm" id="readAllBtn" ${r.unread ? '' : 'disabled'}>Tandai dibaca semua</button></div></div>` +
      (r.data.length ? r.data.map(n => `<div class="bell-item ${n.is_read ? '' : 'unread'} prio-${esc(n.priority||'normal')}" data-notif="${n.id}" data-link="${esc(n.link||'')}" style="cursor:pointer">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><strong>${esc(n.title)}</strong><span class="pill ${pClass(n.priority)}">${pLabel(n.priority)}</span></div>
        <p>${esc(n.body)}</p><small>${esc((n.created_at || '').replace('T', ' ').slice(0, 16))}</small>
      </div>`).join('') : `<div class="empty">Tidak ada notifikasi</div>`);
    const ra = $('#readAllBtn'); if (ra) ra.onclick = async () => { await api('/notifications/read-all', { method: 'POST', body: {} }); refreshBell(); };
    const notifRouteMap = { 'dokumen-vendor':'dokumen', 'pengadaan':'pr', 'po':'po', 'penerimaan':'penerimaan', 'evaluasi':'evaluasi', 'rfq':'rfq', 'grn':'penerimaan', 'dashboard':'dashboard' };
    $$('[data-notif]').forEach(el => el.onclick = async () => {
      const link = el.dataset.link || '';
      try { await api(`/notifications/${el.dataset.notif}/read`, { method: 'POST', body: {} }); } catch (_) {}
      $('#bellPanel')?.classList.add('hidden');
      refreshBell();
      const target = notifRouteMap[link] || (ROUTES.includes(link) ? link : '');
      if (target) navigate(target);
    });
  } catch { /* abaikan */ }
}

// ---------- Dashboard ----------
async function renderDashboard() {
  $('#page').innerHTML = loadingHtml();
  const role = currentUser.role;
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';

  // Dashboard khusus Gudang: hanya antrean PO & GRN, tanpa harga.
  if (role === 'WAREHOUSE') {
    let poRows = []; let grnRows = [];
    try { const r = await api('/purchase-orders?limit=200'); poRows = r.data || r || []; } catch (e) { poRows = []; }
    try { const r = await api('/goods-receipts?limit=200'); grnRows = r.data || r || []; } catch (e) { grnRows = []; }
    const poQueue = (Array.isArray(poRows) ? poRows : []).filter(po => ['Disetujui', 'Dikirim ke Vendor', 'Diterima Sebagian'].includes(po.status));
    const grnQueue = (Array.isArray(grnRows) ? grnRows : []).filter(g => g.status === 'Pending');
    $('#page').innerHTML = `
      <div class="dash-hero">
        <div class="dash-hero-copy">
          <div class="eyebrow">Dashboard Gudang</div>
          <h2 class="dash-greet">${greet}, ${esc((currentUser.name||'').split(' ')[0] || 'User')} 👋</h2>
          <p class="dash-hero-sub">Pantau antrean PO yang perlu diterima dan GRN yang menunggu proses. Informasi harga disembunyikan untuk peran gudang.</p>
          <div class="dash-hero-chips">
            <span class="pill blue">Role: ${esc(ROLE_LABELS[role] || role)}</span>
            <span class="pill ${poQueue.length ? 'yellow' : 'green'}">${num(poQueue.length)} antrean PO</span>
            <span class="pill ${grnQueue.length ? 'yellow' : 'green'}">${num(grnQueue.length)} GRN pending</span>
          </div>
        </div>
        <div class="dash-hero-side">
          <div class="dash-hero-actions">
            <button class="btn btn-ghost btn-sm" data-action="dash-refresh">↻ Refresh</button>
            <button class="btn btn-primary btn-sm" data-action="dash-nav" data-nav="penerimaan">Buka Penerimaan</button>
          </div>
        </div>
      </div>

      <div class="dash-kpis">
        <button class="dash-kpi tone-orange" data-action="dash-nav" data-nav="po" title="Buka PO">
          <div class="dash-kpi-top"><span class="dash-kpi-label">Antrean PO</span><span class="dash-kpi-icon">🧾</span></div>
          <div class="dash-kpi-value">${num(poQueue.length)}</div>
          <div class="dash-kpi-sub">PO siap/parsial diterima</div>
        </button>
        <button class="dash-kpi tone-amber" data-action="dash-nav" data-nav="penerimaan" title="Buka Penerimaan">
          <div class="dash-kpi-top"><span class="dash-kpi-label">GRN Pending</span><span class="dash-kpi-icon">📦</span></div>
          <div class="dash-kpi-value">${num(grnQueue.length)}</div>
          <div class="dash-kpi-sub">Menunggu posting/approve</div>
        </button>
      </div>

      <div class="grid-2">
        <div class="card dash-card">
          <div class="dash-card-head"><div><div class="eyebrow">Antrean PO</div><h3 class="mb0">PO Siap Diterima</h3></div><button class="btn btn-ghost btn-sm" data-action="dash-nav" data-nav="po">Lihat Semua</button></div>
          <div class="table-wrap"><table class="data"><thead><tr><th>No. PO</th><th>Tanggal</th><th>Vendor</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
            ${poQueue.length ? poQueue.slice(0,10).map(po => `<tr><td class="bold">${esc(po.number)}</td><td>${tgl(po.order_date)}</td><td>${esc(po.vendor_name || '-')}</td><td>${pill(po.status)}</td><td><button class="btn btn-ghost btn-sm" data-action="po-detail" data-id="${po.id}">Detail</button></td></tr>`).join('') : '<tr><td colspan="99"><div class="empty">Tidak ada antrean PO.</div></td></tr>'}
          </tbody></table></div>
        </div>
        <div class="card dash-card">
          <div class="dash-card-head"><div><div class="eyebrow">Antrean GRN</div><h3 class="mb0">GRN Pending</h3></div><button class="btn btn-ghost btn-sm" data-action="dash-nav" data-nav="penerimaan">Lihat Semua</button></div>
          <div class="table-wrap"><table class="data"><thead><tr><th>No. GRN</th><th>Tanggal</th><th>No. PO</th><th>Vendor</th><th>Status</th></tr></thead><tbody>
            ${grnQueue.length ? grnQueue.slice(0,10).map(g => `<tr><td class="bold">${esc(g.number)}</td><td>${tgl(g.receipt_date)}</td><td>${esc(g.po_number || '-')}</td><td>${esc(g.vendor_name || '-')}</td><td>${pill(g.status)}</td></tr>`).join('') : '<tr><td colspan="99"><div class="empty">Tidak ada GRN pending.</div></td></tr>'}
          </tbody></table></div>
        </div>
      </div>`;
    return;
  }

  const o = await api('/dashboard/overview');
  const k = o.kpis;
  const maxTrend = Math.max(1, ...o.trend_po_per_month.map(t => Number(t.total) || 0));
  const compTotal = o.composition_barang_jasa.reduce((s, c) => s + (Number(c.total) || 0), 0) || 1;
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
        <div class="eyebrow">Dashboard Procurement</div>
        <div class="dash-title-row">
          <div class="dash-avatar">${currentUser.avatar_path ? `<img src="/api/users/${currentUser.id}/avatar-file?token=${encodeURIComponent(token||'')}" alt="Avatar" style="width:100%;height:100%;object-fit:cover;border-radius:999px;display:block">` : esc(((currentUser.name||'U').trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('') || 'U').toUpperCase())}</div>
          <div>
            <h2 class="dash-title">${greet}, ${esc((currentUser.name||'').split(' ')[0] || 'User')}</h2>
            <p class="dash-sub">Pantau PR, RFQ, PO, dan penerimaan secara real-time.</p>
          </div>
        </div>
        <div class="dash-hero-meta">
          <span class="dash-pill"><span class="dot-live"></span>Live</span>
          <span class="dash-pill">${esc(now.toLocaleDateString('id-ID',{day:'2-digit', month:'long', year:'numeric'}))}</span>
          <span class="dash-pill">${esc(ROLE_LABELS[role] || role)}</span>
        </div>
      </div>
      <div class="dash-hero-right">
        <div class="dash-hero-illust" aria-hidden="true">
          <svg viewBox="0 0 220 140" xmlns="http://www.w3.org/2000/svg" class="hero-svg">
            <defs>
              <linearGradient id="hg1" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#fff7ed" stop-opacity="0.95"/>
                <stop offset="100%" stop-color="#fed7aa" stop-opacity="0.55"/>
              </linearGradient>
            </defs>
            <rect x="18" y="24" rx="14" ry="14" width="184" height="92" fill="url(#hg1)" stroke="rgba(255,255,255,.55)" />
            <g class="svg-float">
              <rect x="34" y="42" rx="8" width="46" height="56" fill="#ffffff" fill-opacity="0.72" stroke="#fb923c" stroke-width="1.5"/>
              <path d="M44 56h26M44 66h26M44 76h16" stroke="#f97316" stroke-width="1.8" stroke-linecap="round"/>
              <path d="M64 42v12h12" fill="#ffedd5" stroke="#fb923c" stroke-width="1.2"/>
            </g>
            <g class="svg-float svg-delay">
              <rect x="92" y="52" rx="8" width="40" height="40" fill="#ffffff" fill-opacity="0.72" stroke="#fb923c" stroke-width="1.5"/>
              <path d="M102 72l7 7 13-16" fill="none" stroke="#ea580c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="svg-draw"/>
            </g>
            <g class="svg-float svg-delay2">
              <rect x="144" y="40" rx="8" width="44" height="60" fill="#ffffff" fill-opacity="0.72" stroke="#fb923c" stroke-width="1.5"/>
              <path d="M154 82V62M166 82V56M178 82V68" stroke="#f97316" stroke-width="2.4" stroke-linecap="round" class="svg-bars"/>
              <circle cx="166" cy="50" r="3" fill="#ea580c" class="svg-pulse"/>
            </g>
            <path d="M80 70h12M132 72h12" stroke="#fdba74" stroke-width="2" stroke-dasharray="4 4" class="svg-flow"/>
          </svg>
        </div>
        <div class="dash-hero-actions">
          <button class="btn btn-ghost btn-sm" data-action="dash-refresh">↻ Refresh</button>
          <button class="btn btn-primary btn-sm" data-action="dash-nav" data-nav="pr">+ Buat / Lihat PR</button>
        </div>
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
        <div class="dash-chart-wrap dash-chart-wrap-line">
          <canvas id="trendPoChart" height="120" aria-label="Grafik tren PO per bulan" role="img"></canvas>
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

        <div class="section-title" style="margin-top:16px">Grafik Pembelian: Barang vs Jasa</div>
        ${o.composition_barang_jasa.length ? (() => {
          const palette = ['#1f5f99','#f28c28','#16a34a','#7c5cff'];
          const rows = o.composition_barang_jasa.map((c,i)=>({label:c.type||'-', value:Number(c.total)||0, color:palette[i%palette.length]}));
          const total = rows.reduce((s,r)=>s+r.value,0) || 1;
          let acc = 0;
          const r=42, cx=60, cy=60, cLen = 2*Math.PI*r;
          const segs = rows.map((row)=>{
            const pct = row.value/total;
            const dash = pct*cLen;
            const gap = cLen-dash;
            const offset = -acc*cLen;
            acc += pct;
            return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${row.color}" stroke-width="14" stroke-dasharray="${dash} ${gap}" stroke-dashoffset="${offset}" />`;
          }).join('');
          return `
          <div class="donut-wrap">
            <div class="donut-chart">
              <svg viewBox="0 0 120 120" width="150" height="150" aria-label="Grafik pembelian barang vs jasa">
                <circle cx="60" cy="60" r="42" fill="none" stroke="#edf2f7" stroke-width="14" />
                ${segs}
              </svg>
              <div class="donut-center"><strong>${rows.length}</strong><span>Kategori</span></div>
            </div>
            <div class="donut-legend">
              ${rows.map((row)=>{
                const pct = (row.value/total*100);
                return `<div class="donut-legend-row">
                  <div class="donut-legend-top">
                    <span class="donut-dot" style="background:${row.color}"></span>
                    <span class="donut-name">${esc(row.label)}</span>
                    <strong>${pct.toFixed(1)}%</strong>
                  </div>
                  <div class="hbar"><i style="width:${Math.max(2,pct)}%;background:${row.color}"></i></div>
                  <div class="small muted">${rp(row.value)}</div>
                </div>`;
              }).join('')}
            </div>
          </div>`;
        })() : '<div class="empty">Belum ada PO yang disetujui</div>'}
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

  // Chart.js line chart - tren PO per bulan (Barang vs Jasa)
  try {
    const ctx = document.getElementById('trendPoChart');
    if (ctx && typeof Chart !== 'undefined') {
      if (trendChart) { trendChart.destroy(); trendChart = null; }
      const trendType = o.trend_po_per_month_by_type || (o.trend_po_per_month||[]).map(t=>({bulan:t.bulan, barang:Number(t.total)||0, jasa:0}));
      const labels = trendType.map(t => String(t.bulan||'').slice(5));
      const barang = trendType.map(t => Number(t.barang)||0);
      const jasa = trendType.map(t => Number(t.jasa)||0);
      trendChart = new Chart(ctx, {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: 'Barang',
              data: barang,
              borderColor: '#1f5f99',
              backgroundColor: 'rgba(31,95,153,0.12)',
              pointBackgroundColor: '#1f5f99',
              pointBorderColor: '#fff',
              pointBorderWidth: 2,
              pointRadius: 3,
              pointHoverRadius: 5,
              fill: true,
              tension: 0.35,
              borderWidth: 3,
            },
            {
              label: 'Jasa',
              data: jasa,
              borderColor: '#f28c28',
              backgroundColor: 'rgba(242,140,40,0.12)',
              pointBackgroundColor: '#f28c28',
              pointBorderColor: '#fff',
              pointBorderWidth: 2,
              pointRadius: 3,
              pointHoverRadius: 5,
              fill: true,
              tension: 0.35,
              borderWidth: 3,
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: true, position: 'top', labels: { usePointStyle: true, boxWidth: 8 } },
            tooltip: {
              callbacks: {
                label: (ctx) => ` ${ctx.dataset.label}: ${rp(ctx.parsed.y || 0)}`
              }
            }
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: {
                callback: (v) => {
                  const n = Number(v)||0;
                  if (n >= 1e9) return 'Rp ' + (n/1e9).toFixed(1) + 'M';
                  if (n >= 1e6) return 'Rp ' + Math.round(n/1e6) + 'jt';
                  if (n >= 1e3) return 'Rp ' + Math.round(n/1e3) + 'rb';
                  return 'Rp ' + n;
                }
              },
              grid: { color: 'rgba(22,58,94,0.08)' }
            },
            x: { grid: { display: false } }
          }
        }
      });
    }
  } catch (e) { console.warn('Chart init failed', e); }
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
/* ================= MASTER DATA ================= */
const SIMPLE_MASTERS = {
  'vendor-types': {
    label: 'Jenis Vendor', endpoint: '/vendor-types',
    columns: [['code', 'Kode'], ['name', 'Nama Jenis'], ['description', 'Keterangan'], ['status', 'Status']],
    fields: [
      { name: 'code', label: 'Kode Jenis', required: true }, { name: 'name', label: 'Nama Jenis Vendor', required: true },
      { name: 'description', label: 'Keterangan', type: 'textarea', full: true },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
  'vendor-categories': {
    label: 'Kategori Vendor', endpoint: '/vendor-categories',
    columns: [['code', 'Kode'], ['name', 'Nama Kategori'], ['description', 'Deskripsi'], ['status', 'Status']],
    fields: [
      { name: 'code', label: 'Kode Kategori', required: true }, { name: 'name', label: 'Nama Kategori', required: true },
      { name: 'description', label: 'Deskripsi', type: 'textarea', full: true },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
  'procurement-categories': {
    label: 'Kategori Pengadaan', endpoint: '/procurement-categories',
    columns: [['code', 'Kode'], ['name', 'Nama Kategori'], ['type', 'Tipe'], ['sku_prefix', 'Prefix SKU Item'], ['default_budget_account', 'Akun Anggaran Default'], ['status', 'Status']],
    fields: [
      { name: 'code', label: 'Kode Kategori', required: true }, { name: 'name', label: 'Nama Kategori', required: true },
      { name: 'type', label: 'Tipe', type: 'select', options: [{ value: 'Barang', label: 'Barang' }, { value: 'Jasa', label: 'Jasa' }] },
      { name: 'sku_prefix', label: 'Prefix SKU Item', placeholder: 'cth. CAP — kosong = ikuti Tipe (BRG/JSA)' },
      { name: 'default_budget_account', label: 'Akun Anggaran Default (opsional)' },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
  'uom-units': {
    label: 'Satuan Standar', endpoint: '/uom-units',
    columns: [['code', 'Kode'], ['name', 'Satuan'], ['description', 'Keterangan'], ['status', 'Status']],
    fields: [
      { name: 'code', label: 'Kode Satuan', required: true, placeholder: 'cth. PCS' }, { name: 'name', label: 'Nama Satuan', required: true, placeholder: 'cth. Pcs' },
      { name: 'description', label: 'Keterangan', type: 'textarea', full: true },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
  'payment-terms': {
    label: 'Term Pembayaran', endpoint: '/payment-terms',
    columns: [['code', 'Kode'], ['name', 'Nama Term'], ['days', 'Hari (TOP)'], ['description', 'Keterangan'], ['status', 'Status']],
    fields: [
      { name: 'code', label: 'Kode Term', required: true, placeholder: 'cth. TOP30' },
      { name: 'name', label: 'Nama Term Pembayaran', required: true, placeholder: 'cth. TOP 30 Hari' },
      { name: 'days', label: 'Jumlah Hari (TOP)', type: 'number', placeholder: '0 untuk COD/CBD' },
      { name: 'description', label: 'Keterangan', type: 'textarea', full: true },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
  'departments': {
    label: 'Unit Kerja / Departemen', endpoint: '/departments',
    columns: [['code', 'Kode'], ['name', 'Nama Unit Kerja'], ['status', 'Status']],
    fields: [
      { name: 'code', label: 'Kode', required: true }, { name: 'name', label: 'Nama Unit Kerja', required: true },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
  'doc-types': {
    label: 'Persyaratan Dokumen', endpoint: '/doc-types',
    columns: [['name', 'Jenis Dokumen'], ['is_required', 'Kewajiban'], ['description', 'Keterangan'], ['status', 'Status']],
    fields: [
      { name: 'name', label: 'Jenis Dokumen', required: true, full: true },
      { name: 'is_required', label: 'Dokumen Wajib', type: 'checkbox' },
      { name: 'description', label: 'Keterangan', type: 'textarea', full: true },
      { name: 'status', label: 'Status', type: 'select', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] },
    ],
  },
};
function simpleFieldValue(row) { return (f) => row ? (f.name === 'is_required' ? (row[f.name] ? 1 : '') : (row[f.name] ?? '')) : (f.type === 'select' ? f.options[0].value : ''); }
async function openSimpleMasterForm(cfg, row = null) {
  const val = simpleFieldValue(row);
  openModal({
    title: `${row ? 'Ubah' : 'Tambah'} ${cfg.label}`,
    body: `<div class="f-grid">${cfg.fields.map(f => field(f.name, f.label, { ...f, value: val(f), full: f.full })).join('')}</div>`,
    onSubmit: async (form) => {
      const data = collectForm(form);
      cfg.fields.filter(f => f.type === 'checkbox').forEach(f => { data[f.name] = data[f.name] ? 1 : 0; });
      if (row) await api(`${cfg.endpoint}/${row.id}`, { method: 'PUT', body: data });
      else await api(cfg.endpoint, { body: data });
      closeModal(); toast('Data tersimpan', 'success');
      if (route === 'master') renderMaster(); else if (route === 'pengaturan') renderPengaturan();
    },
  });
}
async function loadSimpleMaster(el, cfg) {
  el.dataset.simpleFor = cfg.endpoint;
  const key = cfg.endpoint;
  const q = el.querySelector('[data-q]')?.value || routeParams['simpleQ:' + cfg.endpoint] || '';
  const list = await fetchList(cfg.endpoint, getParams(key, { q }));
  setListState(key, list);
  el.innerHTML = `
    <div class="toolbar"><div class="filters"><div class="ac-wrap"><input data-q autocomplete="off" placeholder="Cari ${esc(cfg.label.toLowerCase())}…" value="${esc(q)}" style="min-width:240px"><div class="ac-list hidden" data-ac-list></div></div>
      <button class="btn btn-ghost btn-sm" data-action="simple-search" data-endpoint="${cfg.endpoint}">Cari</button></div>
      <button class="btn btn-primary btn-sm" data-action="simple-add" data-endpoint="${cfg.endpoint}">+ Tambah ${esc(cfg.label)}</button></div>
    <div class="table-wrap"><table class="data"><thead><tr>${cfg.columns.map(c => `<th>${esc(c[1])}</th>`).join('')}<th>Aksi</th></tr></thead><tbody>
    ${list.data.map(row => `<tr>${cfg.columns.map(c => {
      if (c[0] === 'status') return `<td>${pill(row.status)}</td>`;
      if (c[0] === 'is_required') return `<td>${row.is_required ? pill('Disetujui', 'Wajib') : pill('Draft', 'Opsional')}</td>`;
      return `<td>${esc(row[c[0]] ?? '-')}</td>`;
    }).join('')}
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="simple-edit" data-endpoint="${cfg.endpoint}" data-id="${row.id}">Ubah</button>
      <button class="btn btn-ghost btn-sm" data-action="simple-delete" data-endpoint="${cfg.endpoint}" data-id="${row.id}">Hapus</button></div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada data</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}`;
  wireSimpleMasterAutocomplete(el, cfg);
}

// ---------- Vendors ----------
async function loadVendors(el) {
  const key = '/vendors';
  const typeR = await fetchAll('/vendor-types/all');
  const params = getParams(key, {
    q: el.querySelector('[data-q]')?.value || routeParams.vendorQ || '', status: el.querySelector('[data-status]')?.value || routeParams.vendorStatus || '',
    type_id: el.querySelector('[data-type]')?.value || routeParams.vendorType || '',
  });
  const list = await fetchList('/vendors', params); setListState(key, list);
  el.innerHTML = `
    <div class="toolbar"><div class="filters">
      <div class="ac-wrap"><input data-q autocomplete="off" placeholder="Cari nama/kode/PIC vendor…" value="${esc(params.q)}" style="min-width:260px"><div class="ac-list hidden" data-ac-list></div></div>
      <select data-type><option value="">Semua Jenis</option>${typeR.map(t => `<option value="${t.id}" ${String(params.type_id) === String(t.id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <select data-status>${['', 'Pending', 'Aktif', 'Non-Aktif', 'Blacklist'].map(s => `<option value="${s}" ${params.status === s ? 'selected' : ''}>${s || 'Semua Status'}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" data-action="vendor-search">Filter</button></div>
      <button class="btn btn-primary btn-sm" data-action="vendor-add">+ Tambah Vendor</button></div>
    <div class="alert-row info"><span>ℹ</span><div>Vendor <strong>Blacklist / Non-Aktif</strong> tidak dapat dipilih pada pembuatan RFQ dan PO baru.</div></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Kode</th><th>Vendor</th><th>Kategori</th><th>PIC</th><th>Email</th><th>Rekening</th><th>Status</th><th>Catatan / Case</th><th>Aksi</th></tr></thead><tbody>
    ${list.data.map((v, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(v.code)}</td><td><strong>${esc(v.name)}</strong><div class="small muted">${esc(v.type_name || '-')} • ${esc(v.city_province || '-')}</div></td>
      <td>${(v.categories || []).map(c => pill('Dalam Proses RFQ', c.name)).join(' ') || '-'}</td>
      <td>${esc(v.pic_name || '-')}<div class="small muted">${esc(v.pic_phone || '')}</div></td><td>${esc(v.pic_email || '-')}</td>
      <td>${esc(v.bank_name || '-')}<div class="small muted">${esc(v.bank_account || '')}</div></td>
      <td>${pill(v.status)}</td>
      <td>${v.notes ? esc(v.notes) : (['Blacklist','Non-Aktif'].includes(v.status) ? '<span class="pill red">Case wajib diisi</span>' : '<span class="muted">-</span>')}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="vendor-edit" data-id="${v.id}">Ubah</button>
      <button class="btn btn-ghost btn-sm" data-action="vendor-delete" data-id="${v.id}">Hapus</button></div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada vendor</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}`;
  wireVendorAutocomplete(el);
}
function wireSimpleMasterAutocomplete(el, cfg) {
  const input = el.querySelector('[data-q]');
  const list = el.querySelector('[data-ac-list]');
  if (!input || !list) return;
  let timer = null, activeIdx = -1, sugg = [], allRows = null;
  const hide = () => { list.classList.add('hidden'); list.innerHTML = ''; activeIdx = -1; sugg = []; };
  const labelOf = (row) => row.name || row.code || row.sku_prefix || String(row.id || '');
  const metaOf = (row) => cfg.columns.map(c => row[c[0]]).filter(v => v !== null && v !== undefined && v !== '').slice(0, 3).join(' • ');
  const renderSugg = () => {
    if (!sugg.length) { list.innerHTML = '<div class="ac-empty">Tidak ada data cocok</div>'; list.classList.remove('hidden'); return; }
    list.innerHTML = sugg.map((row, i) => `<div class="ac-item ${i === activeIdx ? 'active' : ''}" data-ac-idx="${i}">
      <strong>${esc(labelOf(row))}</strong>
      <div class="ac-meta">${esc(metaOf(row) || cfg.label)}</div></div>`).join('');
    list.classList.remove('hidden');
    $$('.ac-item', list).forEach(node => node.addEventListener('mousedown', (e) => { e.preventDefault(); selectSugg(sugg[Number(node.dataset.acIdx)]); }));
  };
  const applySearch = (q) => {
    routeParams['simpleQ:' + cfg.endpoint] = q;
    listState[cfg.endpoint] = { page: 1, totalPages: 1 };
    hide();
    loadSimpleMaster(el, cfg);
  };
  const selectSugg = (row) => { if (!row) return; input.value = labelOf(row); applySearch(input.value.trim()); };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim().toLowerCase();
    if (q.length < 1) { hide(); return; }
    timer = setTimeout(async () => {
      try {
        if (!allRows) allRows = await fetchAll(cfg.endpoint + '/all');
        sugg = allRows.filter(r => JSON.stringify(r).toLowerCase().includes(q)).slice(0, 10);
        activeIdx = sugg.length ? 0 : -1;
        renderSugg();
      } catch { hide(); }
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && sugg.length) { e.preventDefault(); activeIdx = Math.min(sugg.length - 1, activeIdx + 1); renderSugg(); }
    else if (e.key === 'ArrowUp' && sugg.length) { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); renderSugg(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (activeIdx >= 0 && sugg[activeIdx]) selectSugg(sugg[activeIdx]); else applySearch(input.value.trim()); }
    else if (e.key === 'Escape') hide();
  });
  input.addEventListener('blur', () => setTimeout(hide, 180));
  input.addEventListener('focus', () => { if (sugg.length) renderSugg(); });
}

function wireVendorAutocomplete(el) {
  const input = el.querySelector('[data-q]');
  const list = el.querySelector('[data-ac-list]');
  if (!input || !list) return;
  let timer = null, activeIdx = -1, sugg = [];
  const hide = () => { list.classList.add('hidden'); list.innerHTML = ''; activeIdx = -1; sugg = []; };
  const renderSugg = () => {
    if (!sugg.length) { list.innerHTML = '<div class="ac-empty">Tidak ada vendor cocok</div>'; list.classList.remove('hidden'); return; }
    list.innerHTML = sugg.map((v, i) => `<div class="ac-item ${i === activeIdx ? 'active' : ''}" data-ac-idx="${i}">
      <span class="ac-code">${esc(v.code || '')}</span><strong>${esc(v.name || '')}</strong>
      <div class="ac-meta">${esc(v.type_name || '-')} • ${esc(v.pic_name || '-')} • ${esc(v.status || '')}</div></div>`).join('');
    list.classList.remove('hidden');
    $$('.ac-item', list).forEach(node => node.addEventListener('mousedown', (e) => { e.preventDefault(); selectSugg(sugg[Number(node.dataset.acIdx)]); }));
  };
  const applySearch = (q) => {
    routeParams.vendorQ = q;
    routeParams.vendorStatus = el.querySelector('[data-status]')?.value || '';
    routeParams.vendorType = el.querySelector('[data-type]')?.value || '';
    listState['/vendors'] = { page: 1, totalPages: 1 };
    hide();
    loadVendors(el);
  };
  const selectSugg = (v) => { if (!v) return; input.value = v.name || v.code || ''; applySearch(input.value.trim()); };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 1) { hide(); return; }
    timer = setTimeout(async () => {
      try {
        const res = await api(`/vendors?limit=8&q=${encodeURIComponent(q)}`);
        sugg = Array.isArray(res) ? res : (res.data || []);
        activeIdx = sugg.length ? 0 : -1;
        renderSugg();
      } catch { hide(); }
    }, 220);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && sugg.length) { e.preventDefault(); activeIdx = Math.min(sugg.length - 1, activeIdx + 1); renderSugg(); }
    else if (e.key === 'ArrowUp' && sugg.length) { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); renderSugg(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (activeIdx >= 0 && sugg[activeIdx]) selectSugg(sugg[activeIdx]); else applySearch(input.value.trim()); }
    else if (e.key === 'Escape') hide();
  });
  input.addEventListener('blur', () => setTimeout(hide, 180));
  input.addEventListener('focus', () => { if (sugg.length) renderSugg(); });
}

function initCheckList(wrap) {
  if (!wrap) return;
  const boxes = () => Array.from(wrap.querySelectorAll('input[type="checkbox"]'));
  const countEl = wrap.querySelector('[data-check-count]');
  const sync = () => { if (countEl) countEl.textContent = String(boxes().filter(b => b.checked).length); };
  wrap.querySelector('[data-check-all]')?.addEventListener('click', () => { boxes().forEach(b => { b.checked = true; }); sync(); });
  wrap.querySelector('[data-check-none]')?.addEventListener('click', () => { boxes().forEach(b => { b.checked = false; }); sync(); });
  boxes().forEach(b => b.addEventListener('change', sync));
  sync();
}

async function openVendorForm(vendor = null) {
  const [types, cats] = await Promise.all([fetchAll('/vendor-types/all'), fetchAll('/vendor-categories/all')]);
  const v = vendor || {};
  const selCats = new Set(v.category_ids || []);
  openModal({
    title: vendor ? `Ubah Vendor — ${vendor.name}` : 'Tambah Vendor', wide: true,
    body: `<div class="f-grid">
      ${field('name', 'Nama Vendor', { required: true, value: v.name, full: true })}
      ${field('type_id', 'Jenis Vendor', { type: 'select', value: v.type_id, options: types.map(t => ({ value: t.id, label: t.name })) })}
      ${field('status', 'Status Vendor', { type: 'select', value: v.status || 'Pending', options: ['Pending', 'Aktif', 'Non-Aktif', 'Blacklist'].map(s => ({ value: s, label: s })) })}
      ${field('npwp', 'NPWP', { value: v.npwp })} ${field('nib', 'NIB', { value: v.nib })}
      ${field('address', 'Alamat Lengkap', { value: v.address, full: true })}
      ${field('city_province', 'Kota / Provinsi', { value: v.city_province })}
      ${field('pic_name', 'Nama PIC', { value: v.pic_name })} ${field('pic_position', 'Jabatan PIC', { value: v.pic_position })}
      ${field('pic_phone', 'Telepon / WhatsApp PIC', { value: v.pic_phone })} ${field('pic_email', 'Email PIC (RFQ/PO)', { type: 'email', value: v.pic_email })}
      ${field('bank_name', 'Nama Bank', { value: v.bank_name })} ${field('bank_account', 'No. Rekening', { value: v.bank_account })}
      ${field('bank_holder', 'Atas Nama Rekening', { value: v.bank_holder, full: true })}
      ${field('notes', 'Catatan / Case (wajib jika bermasalah)', { type: 'textarea', value: v.notes || '', full: true, placeholder: 'Jelaskan catatan vendor. Jika status Blacklist/Non-Aktif, wajib isi case/masalahnya.' })}
      <div class="f-field full">
        <label>Kategori Vendor <span class="muted" style="font-weight:500">(boleh pilih lebih dari satu)</span></label>
        <div class="check-list" data-check-wrap>
          ${cats.length ? cats.map(c => `<label class="check-item"><input type="checkbox" name="cat-${c.id}" ${selCats.has(c.id) ? 'checked' : ''}> <span>${esc(c.name)}</span></label>`).join('') : '<div class="check-list-empty">Belum ada kategori vendor. Tambahkan dulu di tab Jenis/Kategori.</div>'}
        </div>
      </div>
      ${vendor ? `<p class="small muted full">Kode vendor: <strong>${esc(vendor.code)}</strong></p>` : ''}
    </div>`,
    onSubmit: async (form) => {
      const data = collectForm(form);
      data.category_ids = cats.filter(c => form[`cat-${c.id}`]?.checked).map(c => c.id);
      delete data.cat;
      Object.keys(data).forEach(k => { if (k.startsWith('cat-')) delete data[k]; });
      if (['Blacklist', 'Non-Aktif'].includes(data.status) && !String(data.notes || '').trim()) {
        throw new Error('Catatan/Case wajib diisi jika vendor bermasalah (status Blacklist/Non-Aktif).');
      }
      if (vendor) await api(`/vendors/${vendor.id}`, { method: 'PUT', body: data });
      else await api('/vendors', { body: data });
      closeModal(); toast('Vendor tersimpan', 'success'); renderMaster();
    },
  });
}

// ---------- Items ----------
async function loadItems(el) {
  const key = '/items';
  const cats = await fetchAll('/procurement-categories/all');
  const params = getParams(key, {
    q: el.querySelector('[data-q]')?.value || routeParams.itemQ || '', type: el.querySelector('[data-type]')?.value || routeParams.itemType || '',
    status: el.querySelector('[data-status]')?.value || routeParams.itemStatus || '', category_id: el.querySelector('[data-category]')?.value || routeParams.itemCategory || '',
  });
  const list = await fetchList('/items', params); setListState(key, list);
  el.innerHTML = `
    <div class="toolbar"><div class="filters">
      <div class="ac-wrap"><input data-q autocomplete="off" placeholder="Ketik kode/nama item… (autocomplete)" value="${esc(params.q)}" style="min-width:260px">
      <div class="ac-list hidden" data-ac-list></div></div>
      <select data-type><option value="">Semua Tipe</option>${['Barang', 'Jasa'].map(t => `<option ${params.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select data-category><option value="">Semua Kategori</option>${cats.map(c => `<option value="${c.id}" ${String(params.category_id) === String(c.id) ? 'selected' : ''}>${esc(c.name)}${c.sku_prefix ? ' (' + esc(c.sku_prefix) + ')' : ''}</option>`).join('')}</select>
      <select data-status><option value="">Semua Status</option>${['Aktif', 'Non-Aktif'].map(s => `<option ${params.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" data-action="item-search">Filter</button></div>
      <button class="btn btn-primary btn-sm" data-action="item-add">+ Tambah Barang/Jasa</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Kode/SKU</th><th>Nama Item</th><th>Tipe</th><th>Kategori Pengadaan</th><th>Satuan</th><th class="num">Harga Referensi</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
    ${list.data.map((i, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(i.code)}</td><td><strong>${esc(i.name)}</strong>${i.spec ? `<div class="small muted">${esc(i.spec)}</div>` : ''}</td>
      <td>${pill(i.type === 'Jasa' ? 'Dalam Proses RFQ' : 'Aktif', i.type)}</td><td>${esc(i.category_name || '-')}</td><td>${esc(i.uom)}</td>
      <td class="num">${rp(i.ref_price)}</td><td>${pill(i.status)}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="item-edit" data-id="${i.id}">Ubah</button>
      <button class="btn btn-ghost btn-sm" data-action="item-delete" data-id="${i.id}">Hapus</button></div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada item katalog</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}`;
  el._cats = cats;
  wireItemAutocomplete(el);
}
function wireItemAutocomplete(el) {
  const input = el.querySelector('[data-q]');
  const list = el.querySelector('[data-ac-list]');
  if (!input || !list) return;
  let timer = null, activeIdx = -1, sugg = [];
  const hide = () => { list.classList.add('hidden'); list.innerHTML = ''; activeIdx = -1; sugg = []; };
  const renderSugg = () => {
    if (!sugg.length) { list.innerHTML = '<div class="ac-empty">Tidak ada item cocok</div>'; list.classList.remove('hidden'); return; }
    list.innerHTML = sugg.map((it, i) => `<div class="ac-item ${i === activeIdx ? 'active' : ''}" data-ac-idx="${i}">
      <span class="ac-code">${esc(it.code)}</span><strong>${esc(it.name)}</strong>
      <div class="ac-meta">${esc(it.type || '')} • ${esc(it.category_name || '-')} • ${esc(it.uom || '')} • ${rp(it.ref_price || 0)}</div></div>`).join('');
    list.classList.remove('hidden');
    $$('.ac-item', list).forEach(node => node.addEventListener('mousedown', (e) => { e.preventDefault(); selectSugg(sugg[Number(node.dataset.acIdx)]); }));
  };
  const applySearch = (q) => {
    const filtersEl = input.closest('.filters');
    routeParams.itemQ = q;
    if (filtersEl) {
      routeParams.itemType = filtersEl.querySelector('[data-type]')?.value || '';
      routeParams.itemStatus = filtersEl.querySelector('[data-status]')?.value || '';
      routeParams.itemCategory = filtersEl.querySelector('[data-category]')?.value || '';
    }
    listState['/items'] = { page: 1, totalPages: 1 };
    hide();
    loadItems(el);
  };
  const selectSugg = (it) => { if (!it) return; input.value = it.code; applySearch(it.code); };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 1) { hide(); return; }
    timer = setTimeout(async () => {
      try {
        sugg = await api(`/items/autocomplete?q=${encodeURIComponent(q)}`);
        activeIdx = sugg.length ? 0 : -1;
        renderSugg();
      } catch { hide(); }
    }, 220);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && sugg.length) { e.preventDefault(); activeIdx = Math.min(sugg.length - 1, activeIdx + 1); renderSugg(); }
    else if (e.key === 'ArrowUp' && sugg.length) { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); renderSugg(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (activeIdx >= 0 && sugg[activeIdx]) selectSugg(sugg[activeIdx]); else applySearch(input.value.trim()); }
    else if (e.key === 'Escape') hide();
  });
  input.addEventListener('blur', () => setTimeout(hide, 180));
  input.addEventListener('focus', () => { if (sugg.length) renderSugg(); });
}
async function openItemForm(item = null) {
  const [cats, units] = await Promise.all([fetchAll('/procurement-categories/all'), fetchAll('/uom-units/all').catch(() => [])]);
  const i = item || {};
  const uomOptions = (units && units.length)
    ? units.map(u => ({ value: u.name, label: u.code && u.code.toLowerCase() !== u.name.toLowerCase() ? `${u.name} (${u.code})` : u.name }))
    : ['Pcs', 'Unit', 'Set', 'Paket', 'Box', 'Dus', 'Rim', 'Roll', 'Meter', 'Kg', 'Liter', 'Lembar', 'Buah', 'Batang', 'Bulan', 'Tahun', 'Hari', 'Jam', 'Trip', 'Orang'].map(n => ({ value: n, label: n }));
  openModal({
    title: item ? `Ubah Item — ${item.name}` : 'Tambah Barang/Jasa',
    body: `<div class="f-grid">
      <div class="f-field"><label>Kode Item / SKU</label>
        <div class="sku-wrap"><span class="sku-prefix ${(i.type || 'Barang') === 'Jasa' ? 'jasa' : ''}" id="skuPrefix">${(i.type || 'Barang') === 'Jasa' ? 'JSA-' : 'BRG-'}</span>
        <input name="code" value="${esc(i.code || '')}" placeholder="otomatis bila kosong, atau isi nomor: 1 / 001 / LAP-001"></div>
        <div class="help">Prefix otomatis mengikuti <strong>Kategori Pengadaan</strong> item (diatur di Master → Kategori Pengadaan → Prefix SKU). Tanpa kategori/prefix kategori: Barang = BRG-, Jasa = JSA-. Kosongkan untuk nomor urut otomatis.</div></div>
      ${field('name', 'Nama Item', { required: true, value: i.name })}
      ${field('type', 'Tipe', { type: 'select', value: i.type || 'Barang', options: [{ value: 'Barang', label: 'Barang' }, { value: 'Jasa', label: 'Jasa' }] })}
      ${field('category_id', 'Kategori Pengadaan', { type: 'select', value: i.category_id, options: cats.map(c => ({ value: c.id, label: c.name })) })}
      ${field('uom', 'Satuan / UoM (Standar)', { type: 'select', required: true, value: i.uom || 'Pcs', options: uomOptions, help: 'Wajib dipilih dari daftar Satuan Standar (Master Data → Satuan Standar).' })}
      ${field('ref_price', 'Harga Referensi/Estimasi (Rp)', { type: 'number', value: i.ref_price || 0 })}
      ${field('spec', 'Spesifikasi Standar', { type: 'textarea', value: i.spec, full: true })}
      ${field('status', 'Status', { type: 'select', value: i.status || 'Aktif', options: [{ value: 'Aktif', label: 'Aktif' }, { value: 'Non-Aktif', label: 'Non-Aktif' }] })}
    </div>`,
    onOpen: (form) => {
      const typeSel = form.querySelector('[name=type]');
      const catSel = form.querySelector('[name=category_id]');
      const codeInput = form.querySelector('[name=code]');
      const prefixSpan = form.querySelector('#skuPrefix');
      const currentPrefix = () => {
        const cat = cats.find(c => c.id == catSel.value);
        const cp = String((cat && cat.sku_prefix) || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        return cp || (typeSel.value === 'Jasa' ? 'JSA' : 'BRG');
      };
      const applyPrefix = () => {
        const prefix = currentPrefix();
        prefixSpan.textContent = prefix + '-';
        prefixSpan.classList.toggle('jasa', typeSel.value === 'Jasa');
        let v = (codeInput.value || '').trim().toUpperCase();
        if (!v) return;
        const m2 = v.match(/^[A-Z]{2,6}-(\d+)$/);
        const m1 = v.match(/^([A-Z]{2,6})-(.+)$/);
        if (m2) codeInput.value = `${prefix}-${m2[1]}`;
        else if (m1) codeInput.value = `${prefix}-${m1[2]}`;
        else if (/^\d+$/.test(v)) codeInput.value = `${prefix}-${v.padStart(4, '0')}`;
      };
      typeSel.addEventListener('change', applyPrefix);
      if (catSel) catSel.addEventListener('change', applyPrefix);
      applyPrefix();
    },
    onSubmit: async (form) => {
      const data = collectForm(form); data.ref_price = Number(data.ref_price || 0);
      if (!String(data.code || '').trim()) data.code = ''; // backend men-generate BRG-/JSA- berikutnya
      if (item) await api(`/items/${item.id}`, { method: 'PUT', body: data });
      else await api('/items', { body: data });
      closeModal(); toast('Item tersimpan', 'success'); renderMaster();
    },
  });
}

async function renderMaster() {
  const tab = routeParams.masterTab || 'vendors';
  $('#page').innerHTML = `
    <div class="tab-layout">
      <div class="tabs">
        ${[['vendors', 'Data Vendor'], ['items', 'Barang & Jasa'], ['warehouses', 'Gudang'], ['uom-units', 'Satuan Standar'], ['payment-terms', 'Term Pembayaran'], ['vendor-types', 'Jenis Vendor'], ['vendor-categories', 'Kategori Vendor'], ['procurement-categories', 'Kategori Pengadaan']].map(([k, l]) =>
          `<button class="tab-btn ${tab === k ? 'active' : ''}" data-master-tab="${k}">${l}</button>`).join('')}
      </div>
      <div class="tab-content card mb0" id="masterContent"><div class="empty">Memuat…</div></div>
    </div>`;
  $$('[data-master-tab]').forEach(b => b.onclick = () => { routeParams.masterTab = b.dataset.masterTab; renderMaster(); });
  const el = $('#masterContent');
  try {
    if (tab === 'vendors') await loadVendors(el);
    else if (tab === 'items') await loadItems(el);
    else if (tab === 'warehouses') await loadWarehousesMaster(el);
    else await loadSimpleMaster(el, SIMPLE_MASTERS[tab]);
  } catch (e) { el.innerHTML = `<div class="empty">⚠ ${esc(e.message)}</div>`; }
}

async function loadWarehousesMaster(el) {
  const res = await api('/warehouses').catch(()=>({data:[]}));
  const rows = res.data || [];
  const canManage = currentUser.role === 'SUPER_ADMIN';
  el.innerHTML = `
    <div class="toolbar"><h3 class="mb0">Master Gudang</h3>
      <button class="btn btn-primary btn-sm ${canManage ? '' : 'is-locked'}" data-action="${canManage ? 'wh-add' : 'wh-locked'}" title="${canManage ? 'Tambah gudang' : 'Terkunci: hanya Super Admin'}">${canManage ? '+ Tambah Gudang' : '🔒 Tambah Gudang'}</button>
    </div>
    <p class="small muted">Gudang digunakan untuk alokasi PR dan penerimaan GRN serta kontrol stok.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Kode</th><th>Nama Gudang</th><th>Lokasi</th><th>PIC</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
      ${rows.map((w,idx)=>`<tr><td>${idx+1}</td><td>${esc(w.code||'-')}</td><td class="bold">${esc(w.name)}</td><td>${esc(w.location||'-')}</td><td>${esc(w.pic||'-')}</td><td>${w.is_active?pill('Aktif'):pill('Non-Aktif')}</td><td><div class="row-actions"><button class="btn btn-ghost btn-sm ${canManage ? '' : 'is-locked'}" data-action="${canManage ? 'wh-edit' : 'wh-locked'}" data-id="${w.id}" title="${canManage ? 'Ubah gudang' : 'Terkunci: hanya Super Admin'}">${canManage ? 'Ubah' : '🔒 Ubah'}</button><button class="btn btn-ghost btn-sm ${canManage ? '' : 'is-locked'}" data-action="${canManage ? 'wh-delete' : 'wh-locked'}" data-id="${w.id}" title="${canManage ? 'Hapus gudang' : 'Terkunci: hanya Super Admin'}">${canManage ? 'Hapus' : '🔒 Hapus'}</button></div></td></tr>`).join('') || `<tr><td colspan="99"><div class="empty">Belum ada data gudang.</div></td></tr>`}
    </tbody></table></div>`;
}

/* ================= DOKUMEN VENDOR ================= */
async function renderDokumen() {
  $('#page').innerHTML = loadingHtml('Memuat dokumen vendor…');
  const [vendors, docTypes] = await Promise.all([fetchAll('/vendors/all'), fetchAll('/doc-types/all')]);
  const monitoring = await api('/vendor-documents/monitoring?within_days=60');
  const reds = monitoring.filter(d => d.expiry.color === 'red').length;
  const yellows = monitoring.filter(d => d.expiry.color === 'yellow').length;

  $('#page').innerHTML = `
    <div class="kpi-grid">
      <div class="kpi danger"><div class="k-label">🔴 Kadaluarsa</div><div class="k-value">${reds}</div><div class="k-sub">dokumen lewat masa berlaku</div></div>
      <div class="kpi warn"><div class="k-label">🟡 Mendekati Kadaluarsa</div><div class="k-value">${yellows}</div><div class="k-sub">habis dalam 1–60 hari</div></div>
      <div class="kpi ok"><div class="k-label">🟢 Aman</div><div class="k-value">${Math.max(0, (await fetchList('/vendor-documents', { limit: 1 })).total - reds - yellows)}</div><div class="k-sub">masa berlaku &gt; 60 hari / seumur hidup</div></div>
    </div>
    <div class="card"><h3>Monitoring Kadaluarsa <span class="sub">— peringatan H-60/H-30/H-7 via notifikasi in-app & email</span></h3>
      ${monitoring.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>No</th><th></th><th>Vendor</th><th>Dokumen</th><th>No. Dokumen</th><th>Kadaluarsa</th><th>Status</th><th>Verifikasi</th></tr></thead><tbody>
        ${monitoring.slice(0, 12).map((d, idx) => `<tr><td>${idx + 1}</td><td>${trafficDot(d.expiry.color)}</td><td class="bold">${esc(d.vendor_name)}</td><td>${esc(d.doc_type_name)}</td><td>${esc(d.doc_number || '-')}</td><td>${tgl(d.expiry_date)}</td><td>${expiryPill(d.expiry)}</td><td>${pill(d.verification_status)}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">Tidak ada dokumen yang akan kadaluarsa dalam 60 hari 🎉</div>'}
    </div>
    <div class="card mb0"><div class="toolbar"><h3 class="mb0">Daftar Dokumen</h3>
      <div class="filters">
        <input data-dq placeholder="Cari vendor/no. dokumen…" value="${esc(routeParams.docQ || '')}" style="min-width:200px">
        <select data-dvendor><option value="">Semua Vendor</option>${vendors.map(v => `<option value="${v.id}" ${String(routeParams.docVendor || '') === String(v.id) ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
        <select data-dstatus><option value="">Semua Verifikasi</option>${['Menunggu Review', 'Valid', 'Ditolak', 'Kadaluarsa'].map(s => `<option ${routeParams.docStatus === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <button class="btn btn-ghost btn-sm" data-action="doc-search">Filter</button>
        <button class="btn btn-primary btn-sm" data-action="doc-add">+ Tambah Dokumen</button>
      </div></div>
      <div id="docList"></div>
    </div>`;
  window._docVendors = vendors; window._docTypes = docTypes;
  keyLoadDocs();
}
async function keyLoadDocs() {
  const el = $('#docList'); if (!el) return;
  const key = '/vendor-documents';
  const params = getParams(key, {
    q: $('[data-dq]')?.value || routeParams.docQ || '', vendor_id: $('[data-dvendor]')?.value || routeParams.docVendor || '', verification_status: $('[data-dstatus]')?.value || routeParams.docStatus || '',
  });
  const list = await fetchList('/vendor-documents', params); setListState(key, list);
  const canVerify = ['BUYER', 'MANAGER', 'SUPER_ADMIN'].includes(currentUser.role);
  el.innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>No</th><th></th><th>Vendor</th><th>Jenis Dokumen</th><th>No. Dokumen</th><th>Terbit</th><th>Kadaluarsa</th><th>Status Verifikasi</th><th>File</th><th>Aksi</th></tr></thead><tbody>
    ${list.data.map((d, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td>${trafficDot(d.expiry.color)}</td><td class="bold">${esc(d.vendor_name)}</td><td>${esc(d.doc_type_name)} ${d.is_required ? '<span class="pill red">Wajib</span>' : ''}</td>
      <td>${esc(d.doc_number || '-')}</td><td>${tgl(d.issue_date)}</td><td>${d.lifetime ? 'Seumur Hidup' : tgl(d.expiry_date)}</td>
      <td>${pill(d.verification_status)}${d.verifier_note ? `<div class="small muted">${esc(d.verifier_note)}</div>` : ''}</td>
      <td>${d.file_path ? `<div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="doc-preview" data-id="${d.id}">👁 Preview</button><button class="btn btn-ghost btn-sm" data-action="doc-download" data-id="${d.id}">⬇ Unduh</button></div>` : '<span class="muted small">—</span>'}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="doc-edit" data-id="${d.id}">Ubah</button>
      ${canVerify ? `<button class="btn btn-ghost btn-sm" data-action="doc-verify" data-id="${d.id}">Verifikasi</button>` : ''}
      <button class="btn btn-ghost btn-sm" data-action="doc-delete" data-id="${d.id}">Hapus</button></div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Tidak ada dokumen</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}`;
}
function openDocForm() {
  const vendors = window._docVendors || []; const docTypes = window._docTypes || [];
  openModal({
    title: 'Tambah Dokumen Vendor — Unggah Legalitas',
    body: `<div class="f-grid">
      ${field('vendor_id', 'Vendor', { type: 'select', required: true, options: vendors.map(v => ({ value: v.id, label: v.name })) })}
      ${field('doc_type_id', 'Jenis Dokumen', { type: 'select', required: true, options: docTypes.map(t => ({ value: t.id, label: t.name })) })}
      ${field('doc_number', 'Nomor Dokumen')} ${field('issue_date', 'Tanggal Terbit', { type: 'date' })}
      ${field('expiry_date', 'Tanggal Kadaluarsa', { type: 'date' })}
      <div class="f-field"><label>&nbsp;</label><label class="f-check"><input type="checkbox" name="lifetime" value="1" id="docLifetime"> Berlaku Seumur Hidup</label></div>
      <div class="f-field full"><label>Unggah File (PDF/JPG/PNG, maks. 5MB)</label><input type="file" name="file" accept=".pdf,.jpg,.jpeg,.png"></div>
    </div>`,
    onOpen: (form) => {
      form.querySelector('#docLifetime').addEventListener('change', (e) => {
        const exp = form.querySelector('[name=expiry_date]'); exp.disabled = e.target.checked; if (e.target.checked) exp.value = '';
      });
    },
    onSubmit: async (form) => {
      const fd = new FormData(form);
      fd.set('lifetime', form.querySelector('#docLifetime').checked ? '1' : '0');
      await api('/vendor-documents', { method: 'POST', form: fd });
      closeModal(); toast('Dokumen tersimpan — menunggu verifikasi', 'success'); renderDokumen();
    },
  });
}
async function openDocEdit(id) {
  const doc = await api(`/vendor-documents/${id}`);
  const vendors = window._docVendors || await fetchAll('/vendors/all');
  const docTypes = window._docTypes || await fetchAll('/doc-types/all');
  openModal({
    title: `Ubah Dokumen Vendor — ${doc.vendor_name || ''}`,
    body: `<div class="f-grid">
      ${field('vendor_id', 'Vendor', { type: 'select', required: true, value: doc.vendor_id, options: vendors.map(v => ({ value: v.id, label: v.name })) })}
      ${field('doc_type_id', 'Jenis Dokumen', { type: 'select', required: true, value: doc.doc_type_id, options: docTypes.map(t => ({ value: t.id, label: t.name })) })}
      ${field('doc_number', 'Nomor Dokumen', { value: doc.doc_number })} ${field('issue_date', 'Tanggal Terbit', { type: 'date', value: (doc.issue_date || '').slice(0, 10) })}
      ${field('expiry_date', 'Tanggal Kadaluarsa', { type: 'date', value: (doc.expiry_date || '').slice(0, 10) })}
      <div class="f-field"><label>&nbsp;</label><label class="f-check"><input type="checkbox" name="lifetime" value="1" id="docLifetimeEdit" ${doc.lifetime ? 'checked' : ''}> Berlaku Seumur Hidup</label></div>
      <p class="small muted full">File terunggah saat ini: <strong>${esc(doc.file_name || '—')}</strong> (preview/unduh dari tabel). Status verifikasi: ${esc(doc.verification_status)}</p>
    </div>`,
    onOpen: (form) => {
      form.querySelector('#docLifetimeEdit').addEventListener('change', (e) => {
        const exp = form.querySelector('[name=expiry_date]'); exp.disabled = e.target.checked; if (e.target.checked) exp.value = '';
      });
    },
    onSubmit: async (form) => {
      const data = collectForm(form);
      data.lifetime = form.querySelector('#docLifetimeEdit').checked ? 1 : 0;
      if (data.lifetime) data.expiry_date = null;
      await api(`/vendor-documents/${id}`, { method: 'PUT', body: data });
      closeModal(); toast('Dokumen vendor diperbarui', 'success'); renderDokumen();
    },
  });
}
async function openVerifyDoc(id) {
  openModal({
    title: 'Verifikasi Dokumen Vendor',
    body: `<div class="f-grid">
      ${field('verification_status', 'Status Verifikasi', { type: 'select', required: true, options: ['Valid', 'Ditolak', 'Menunggu Review'].map(s => ({ value: s, label: s })) })}
      ${field('verifier_note', 'Catatan Verifikator', { type: 'textarea', full: true, placeholder: 'Alasan penolakan / catatan (wajib jika Ditolak)' })}
    </div>`,
    onSubmit: async (form) => {
      const d = collectForm(form);
      await api(`/vendor-documents/${id}/verify`, { method: 'PUT', body: d });
      closeModal(); toast('Verifikasi tersimpan', 'success'); renderDokumen();
    },
  });
}

// --- Vite/global exposure ---
try{window.simpleFieldValue = simpleFieldValue;}catch(e){}
try{window.openSimpleMasterForm = openSimpleMasterForm;}catch(e){}
try{window.loadSimpleMaster = loadSimpleMaster;}catch(e){}
try{window.loadVendors = loadVendors;}catch(e){}
try{window.openVendorForm = openVendorForm;}catch(e){}
try{window.loadItems = loadItems;}catch(e){}
try{window.wireItemAutocomplete = wireItemAutocomplete;}catch(e){}
try{window.openItemForm = openItemForm;}catch(e){}
try{window.renderMaster = renderMaster;}catch(e){}
try{window.renderDokumen = renderDokumen;}catch(e){}
try{window.keyLoadDocs = keyLoadDocs;}catch(e){}
try{window.openDocForm = openDocForm;}catch(e){}
try{window.openDocEdit = openDocEdit;}catch(e){}
try{window.openVerifyDoc = openVerifyDoc;}catch(e){}
try{window.SIMPLE_MASTERS = SIMPLE_MASTERS;}catch(e){}

'use strict';
/* ================= PR ================= */
const PR_STATUSES = ['Draft', 'Menunggu Persetujuan', 'Disetujui', 'Ditolak', 'Dalam Proses RFQ', 'Selesai'];
const PO_STATUSES = ['Draft', 'Menunggu Persetujuan Manager', 'Menunggu Persetujuan Direksi', 'Revisi', 'Disetujui', 'Ditolak', 'Dikirim ke Vendor', 'Diterima Sebagian', 'Selesai', 'Dibatalkan'];
let ITEMS_CACHE = [];
let UOM_CACHE = ['Pcs', 'Unit', 'Set', 'Paket', 'Box', 'Dus', 'Rim', 'Roll', 'Meter', 'Kg', 'Liter', 'Lembar', 'Buah', 'Batang', 'Bulan', 'Tahun', 'Hari', 'Jam', 'Trip', 'Orang'];
function uomOptionsHtml(selected) {
  const vals = [...new Set([...UOM_CACHE, selected].filter(Boolean))];
  return vals.map(u => `<option ${u === selected ? 'selected' : ''}>${esc(u)}</option>`).join('');
}
async function refreshUomCache() {
  try { const units = await fetchAll('/uom-units/all'); if (units && units.length) UOM_CACHE = units.map(u => u.name); } catch { /* pakai daftar bawaan */ }
}

function repeaterHtml(items, mode, pricelabel) {
  const priceKey = mode === 'pr' ? 'est_price' : 'unit_price';
  const showPrice = mode !== 'pr';
  return `<div class="repeater-head" style="gap:10px;align-items:flex-end;flex-wrap:wrap">
    <div style="flex:1;min-width:240px">
      <h4 style="margin:0 0 6px">Detail Item</h4>
      <div class="ac-wrap" style="max-width:420px">
        <input class="catalog-lookup" data-mode="${mode}" autocomplete="off" placeholder="🔎 Cari & tambah dari katalog (kode/nama)…" style="width:100%">
        <div class="ac-list hidden catalog-lookup-list"></div>
      </div>
      <div class="small muted" style="margin-top:4px">Ketik untuk mencari katalog, lalu pilih untuk menambah baris item.</div>
    </div>
    <button type="button" class="btn btn-ghost btn-sm" data-action="add-item-row" data-mode="${mode}">+ Tambah Item Manual</button>
  </div>
  <div class="table-wrap"><table class="data items-ed"><thead><tr><th style="min-width:170px">Katalog Barang/Jasa</th><th style="min-width:190px">Deskripsi / Spesifikasi Item</th><th>Qty</th><th>Satuan</th>${showPrice ? `<th>${pricelabel}</th><th>Total</th>` : ''}<th></th></tr></thead><tbody class="items-body">
  ${items.map(i => `
    <tr class="item-row" data-pr-item-id="${esc(i.pr_item_id || '')}">
      <td><select class="item-catalog"><option value="">— Manual / Non-katalog —</option>${ITEMS_CACHE.map(it => `<option value="${it.id}" ${it.id == i.item_id ? 'selected' : ''}>${esc(it.code)} — ${esc(it.name)}</option>`).join('')}</select></td>
      <td><input class="item-desc wide-in" value="${esc(i.description || '')}" placeholder="Deskripsi / spesifikasi item"></td>
      <td><input class="item-qty" type="number" step="any" min="0" value="${i.qty ?? ''}"></td>
      <td><select class="item-uom" style="min-width:96px;padding:6px 8px;border:1px solid var(--line);border-radius:7px;font-size:12.5px">${uomOptionsHtml(i.uom || 'Pcs')}</select></td>
      ${showPrice ? `<td><input class="item-price" type="number" step="any" min="0" value="${i[priceKey] ?? ''}"></td>
      <td class="bold line-total-val">${rp((Number(i.qty || 0) * Number(i[priceKey] || 0)))}</td>` : `<td style="display:none"><input class="item-price" type="hidden" value="0"></td><td style="display:none" class="line-total-val">Rp 0</td>`}
      <td><button type="button" class="btn btn-ghost btn-sm" data-action="remove-item-row">✕</button></td>
    </tr>`).join('')}
  </tbody></table></div>
  ${showPrice ? `<p class="small muted mt8">Total estimasi: <strong class="repeater-grand">Rp 0</strong></p>` : ''}`;
}
function itemRowHtml(mode) {
  const showPrice = mode !== 'pr';
  return `<tr class="item-row" data-pr-item-id="">
    <td><select class="item-catalog"><option value="">— Manual / Non-katalog —</option>${ITEMS_CACHE.map(it => `<option value="${it.id}">${esc(it.code)} — ${esc(it.name)}</option>`).join('')}</select></td>
    <td><input class="item-desc wide-in" placeholder="Deskripsi / spesifikasi item"></td>
    <td><input class="item-qty" type="number" step="any" min="0"></td>
    <td><select class="item-uom" style="min-width:96px;padding:6px 8px;border:1px solid var(--line);border-radius:7px;font-size:12.5px">${uomOptionsHtml('Pcs')}</select></td>
    ${showPrice ? `<td><input class="item-price" type="number" step="any" min="0"></td>
    <td class="bold line-total-val">Rp 0</td>` : `<td style="display:none"><input class="item-price" type="hidden" value="0"></td><td style="display:none" class="line-total-val">Rp 0</td>`}
    <td><button type="button" class="btn btn-ghost btn-sm" data-action="remove-item-row">✕</button></td></tr>`;
}
function wireRepeater(form, mode) {
  const priceKey = mode === 'pr' ? 'est_price' : 'unit_price';
  const recalc = () => {
    let grand = 0;
    $$('.item-row', form).forEach(row => {
      const q = Number(row.querySelector('.item-qty')?.value || 0), p = Number(row.querySelector('.item-price')?.value || 0);
      grand += q * p;
      const cell = row.querySelector('.line-total-val'); if (cell) cell.textContent = rp(q * p);
    });
    const g = form.querySelector('.repeater-grand'); if (g) g.textContent = rp(grand);
  };
  form.addEventListener('change', (e) => {
    if (e.target.classList.contains('item-catalog')) {
      const it = ITEMS_CACHE.find(x => x.id == e.target.value);
      const row = e.target.closest('.item-row');
      if (it && row) {
        row.querySelector('.item-desc').value = it.name;
        const priceInput = row.querySelector('.item-price');
        if (priceInput) priceInput.value = (mode === 'pr') ? 0 : (it.ref_price || '');
        const uomSel = row.querySelector('.item-uom');
        if (uomSel) {
          if (it.uom && ![...uomSel.options].some(o => o.value === it.uom)) { const op = document.createElement('option'); op.value = it.uom; op.textContent = it.uom; uomSel.appendChild(op); }
          uomSel.value = it.uom || 'Pcs';
        }
      }
      recalc();
    }
  });
  form.addEventListener('input', (e) => { if (e.target.classList.contains('item-qty') || e.target.classList.contains('item-price')) recalc(); });
  wireCatalogLookup(form, mode, recalc);
  recalc();
}

function wireCatalogLookup(form, mode, recalc) {
  const input = form.querySelector('.catalog-lookup');
  const list = form.querySelector('.catalog-lookup-list');
  const body = form.querySelector('.items-body');
  if (!input || !list || !body) return;
  let timer = null, activeIdx = -1, sugg = [];
  const hide = () => { list.classList.add('hidden'); list.innerHTML = ''; activeIdx = -1; sugg = []; };
  const renderSugg = () => {
    if (!sugg.length) { list.innerHTML = '<div class="ac-empty">Tidak ada item cocok</div>'; list.classList.remove('hidden'); return; }
    list.innerHTML = sugg.map((it, i) => `<div class="ac-item ${i === activeIdx ? 'active' : ''}" data-ac-idx="${i}">
      <span class="ac-code">${esc(it.code)}</span><strong>${esc(it.name)}</strong>
      <div class="ac-meta">${esc(it.type || '')} • ${esc(it.category_name || '-')} • ${esc(it.uom || '')} • ${rp(it.ref_price || 0)}</div></div>`).join('');
    list.classList.remove('hidden');
    $$('.ac-item', list).forEach(node => node.addEventListener('mousedown', (e) => { e.preventDefault(); selectSugg(sugg[Number(node.dataset.acIdx)]); }));
  };
  const selectSugg = (it) => {
    if (!it) return;
    // isi baris kosong terakhir bila ada, kalau tidak tambah baris baru
    let row = [...$$('.item-row', body)].find(r => !r.querySelector('.item-desc')?.value.trim() && !r.querySelector('.item-catalog')?.value);
    if (!row) {
      const tpl = document.createElement('tbody');
      tpl.innerHTML = itemRowHtml(mode);
      row = tpl.firstElementChild;
      body.appendChild(row);
    }
    const sel = row.querySelector('.item-catalog');
    if (sel) {
      if (![...sel.options].some(o => String(o.value) === String(it.id))) {
        const op = document.createElement('option'); op.value = it.id; op.textContent = `${it.code} — ${it.name}`; sel.appendChild(op);
      }
      sel.value = String(it.id);
    }
    row.querySelector('.item-desc').value = it.name || '';
    row.querySelector('.item-price').value = it.ref_price || '';
    const uomSel = row.querySelector('.item-uom');
    if (uomSel) {
      if (it.uom && ![...uomSel.options].some(o => o.value === it.uom)) { const op = document.createElement('option'); op.value = it.uom; op.textContent = it.uom; uomSel.appendChild(op); }
      uomSel.value = it.uom || 'Pcs';
    }
    const qty = row.querySelector('.item-qty'); if (qty && !qty.value) qty.value = 1;
    input.value = '';
    hide();
    recalc();
    row.querySelector('.item-qty')?.focus();
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 1) { hide(); return; }
    timer = setTimeout(async () => {
      try {
        sugg = await api(`/items/autocomplete?q=${encodeURIComponent(q)}`);
        activeIdx = sugg.length ? 0 : -1;
        renderSugg();
      } catch { hide(); }
    }, 220);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && sugg.length) { e.preventDefault(); activeIdx = Math.min(sugg.length - 1, activeIdx + 1); renderSugg(); }
    else if (e.key === 'ArrowUp' && sugg.length) { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); renderSugg(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (activeIdx >= 0 && sugg[activeIdx]) selectSugg(sugg[activeIdx]); }
    else if (e.key === 'Escape') hide();
  });
  input.addEventListener('blur', () => setTimeout(hide, 180));
  input.addEventListener('focus', () => { if (sugg.length) renderSugg(); });
}
function collectItems(form, mode) {
  const items = [];
  $$('.item-row', form).forEach(row => {
    const desc = row.querySelector('.item-desc')?.value.trim();
    const qty = Number(row.querySelector('.item-qty')?.value || 0);
    const price = Number(row.querySelector('.item-price')?.value || 0);
    if (!desc && !qty && !price) return;
    if (!desc) throw new Error('Deskripsi item wajib diisi');
    if (qty <= 0) throw new Error(`Qty untuk "${desc}" harus > 0`);
    const prItemId = row.dataset.prItemId || row.querySelector('.item-pr-item-id')?.value || '';
    const base = {
      item_id: row.querySelector('.item-catalog')?.value || null,
      pr_item_id: prItemId ? Number(prItemId) : null,
      description: desc,
      qty,
      uom: row.querySelector('.item-uom')?.value || 'Pcs',
    };
    if (mode === 'pr') items.push({ ...base, est_price: price });
    else items.push({ ...base, unit_price: price });
  });
  if (!items.length) throw new Error('Minimal satu item');
  return items;
}

async function renderPR() {
  $('#page').innerHTML = loadingHtml();
  const depts = await fetchAll('/departments/all').catch(() => []);
  const key = '/purchase-requests';
  const params = getParams(key, { q: routeParams.prQ || '', status: routeParams.prStatus || '', dept_id: routeParams.prDept || '' });
  const list = await fetchList('/purchase-requests', params); setListState(key, list);
  const isRequester = currentUser.role === 'REQUESTER';
  $('#page').innerHTML = `
    <div class="card mb0"><div class="toolbar"><div class="filters">
      <input data-prq placeholder="Cari no. PR / keterangan…" value="${esc(params.q)}" style="min-width:220px">
      <select data-prstatus><option value="">Semua Status</option>${PR_STATUSES.map(s => `<option ${params.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <select data-prdept><option value="">Semua Unit Kerja</option>${depts.map(d => `<option value="${d.id}" ${String(params.dept_id) === String(d.id) ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" data-action="pr-search">Filter</button></div>
      <button class="btn btn-primary btn-sm" data-action="pr-add">+ Buat PR Baru</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>No. PR</th><th>Tanggal</th><th>Unit Kerja</th><th>Gudang</th><th>Pemohon</th><th>Prioritas</th>${isRequester ? '' : '<th class="num">Total Estimasi</th>'}<th>Status</th><th>Aksi</th></tr></thead><tbody>
    ${list.data.map((pr, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(pr.number)}</td><td>${tgl(pr.request_date)}</td><td>${esc(pr.dept_name || '-')}</td><td>${esc(pr.warehouse_name || '-')}</td><td>${esc(pr.requester_name)}</td>
      <td>${pill(pr.priority)}</td>${isRequester ? '' : `<td class="num">${rp(pr.total_estimate)}</td>`}<td>${pill(pr.status)}${pr.status === 'Ditolak' && pr.rejection_reason ? `<div class="small muted">${esc(pr.rejection_reason)}</div>` : ''}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="pr-detail" data-id="${pr.id}">Detail</button>
      <button class="btn btn-ghost btn-sm" data-action="pr-preview" data-id="${pr.id}" title="Preview dokumen PR (TTD QR)">👁 Pratinjau</button>
      <button class="btn btn-ghost btn-sm" data-action="pr-download" data-id="${pr.id}" title="Unduh PDF PR">⬇ PDF</button>
      ${['Draft', 'Ditolak'].includes(pr.status) ? `<button class="btn btn-ghost btn-sm" data-action="pr-submit" data-id="${pr.id}">Ajukan</button><button class="btn btn-ghost btn-sm" data-action="pr-edit" data-id="${pr.id}">Ubah</button><button class="btn btn-ghost btn-sm" data-action="pr-delete" data-id="${pr.id}">Hapus</button>` : ''}
      ${pr.status === 'Disetujui' && !isRequester ? `<span class="small muted">PO wajib via RFQ</span>` : ''}
      </div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada Permintaan Pembelian</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}</div>`;
}
async function openPRForm(pr = null) {
  const [depts, items, whRes] = await Promise.all([fetchAll('/departments/all'), fetchAll('/items/all'), api('/warehouses?only_active=1').catch(()=>({data:[]}))]);
  ITEMS_CACHE = items;
  await refreshUomCache();
  const warehouses = whRes.data || [];
  const p = pr || {};
  openModal({
    title: pr ? `Ubah PR — ${pr.number}` : 'Buat Permintaan Pembelian (PR)', xwide: true,
    body: `<div class="f-grid">
      ${field('request_date', 'Tanggal Pengajuan', { type: 'date', required: true, value: p.request_date || new Date().toISOString().slice(0, 10) })}
      ${field('dept_id', 'Unit Kerja / Departemen', { type: 'select', required: true, value: p.dept_id, options: depts.map(d => ({ value: d.id, label: d.name })) })}
      ${field('warehouse_id', 'Alokasi Gudang (Wajib)', { type: 'select', required: true, value: p.warehouse_id, placeholder: warehouses.length ? '— Pilih gudang —' : 'Belum ada gudang aktif', options: warehouses.map(w => ({ value: w.id, label: `${w.code ? w.code+' - ' : ''}${w.name}` })) })}
      ${field('need_date', 'Tanggal Dibutuhkan', { type: 'date', value: p.need_date })}
      ${field('priority', 'Tingkat Prioritas', { type: 'select', value: p.priority || 'Normal', options: [{ value: 'Normal', label: 'Normal' }, { value: 'Urgent', label: 'Urgent' }] })}
      ${pr ? '' : `<div class="f-field full"><label>Lampiran KAK / Spesifikasi Teknis (PDF/JPG/PNG maks 5MB)</label><input type="file" name="file" accept=".pdf,.jpg,.jpeg,.png"></div>
      <div class="f-field full"><label class="f-check"><input type="checkbox" name="submit" value="1"> Langsung ajukan (Draf → Menunggu Persetujuan)</label></div>`}
    </div>${repeaterHtml(pr ? pr.items : [{ qty: '', uom: 'Pcs', est_price: '' }], 'pr', 'Estimasi Harga Satuan (Rp)')}
    <div class="f-grid mt8">
      ${field('description', 'Keterangan / Tujuan PR Dibuat', { type: 'textarea', rows: 4, value: p.description, full: true, placeholder: 'Jelaskan tujuan kebutuhan, latar belakang, spesifikasi singkat, atau alasan PR ini dibuat...' })}
    </div>`,
    onOpen: (form) => wireRepeater(form, 'pr'),
    onSubmit: async (form) => {
      const itemsData = collectItems(form, 'pr');
      if (pr) {
        const data = collectForm(form); data.items = itemsData;
        await api(`/purchase-requests/${pr.id}`, { method: 'PUT', body: data });
      } else {
        const fd = new FormData(form);
        fd.set('items', JSON.stringify(itemsData));
        fd.set('submit', form.querySelector('[name=submit]')?.checked ? '1' : '0');
        await api('/purchase-requests', { method: 'POST', form: fd });
      }
      closeModal(); toast('PR tersimpan', 'success'); renderPR();
    },
  });
}
async function openPRDetail(id) {
  const pr = await api(`/purchase-requests/${id}`);
  const isRequester = currentUser.role === 'REQUESTER';
  const canApprove = ['MANAGER', 'SUPER_ADMIN'].includes(currentUser.role); // Manager Departemen menyetujui/menolak PR
  const canReview = canApprove; // Manager Departemen memberi catatan review
  openModal({
    title: `Detail PR — ${pr.number}`, xwide: true, hideFooter: true,
    body: `
      <div class="detail-grid">
        <div><div class="d-label">Tanggal Pengajuan</div><div class="d-value">${tgl(pr.request_date)}</div></div>
        <div><div class="d-label">Unit Kerja</div><div class="d-value">${esc(pr.dept_name || '-')}</div></div>
        <div><div class="d-label">Alokasi Gudang</div><div class="d-value">${esc(pr.warehouse_name || '-')}</div></div>
        <div><div class="d-label">Pemohon</div><div class="d-value">${esc(pr.requester_name)}</div></div>
        <div><div class="d-label">Tanggal Dibutuhkan</div><div class="d-value">${tgl(pr.need_date)}</div></div>
        <div><div class="d-label">Prioritas</div><div class="d-value">${pill(pr.priority)}</div></div>
        <div><div class="d-label">Status</div><div class="d-value">${pill(pr.status)}</div></div>
        <div><div class="d-label">Dibuat oleh</div><div class="d-value">${esc(pr.creator_name || pr.requester_name)}<div class="small muted">${esc(pr.creator_position || '')}</div></div></div>
        <div><div class="d-label">Disetujui oleh</div><div class="d-value">${pr.approver_name ? `${esc(pr.approver_name)}<div class="small muted">${esc(pr.approver_position || '')} • ${tgl(pr.approved_at)}</div>` : '<span class="muted">Belum disetujui</span>'}</div></div>
        ${isRequester ? '' : `<div><div class="d-label">Total Estimasi</div><div class="d-value">${rp(pr.total_estimate)}</div></div>`}
        <div class="full"><div class="d-label">Keterangan / Tujuan PR</div><div class="d-value" style="white-space:pre-wrap">${esc(pr.description || '-')}</div></div>
      </div>
      ${pr.rejection_reason ? `<div class="alert-row danger"><span>⛔</span><div><strong>Alasan penolakan:</strong> ${esc(pr.rejection_reason)}</div></div>` : ''}
      <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Item</th><th class="num">Qty PR</th><th class="num">Qty Sudah PO</th><th class="num">Sisa</th><th>Satuan</th>${isRequester ? '' : '<th class="num">Est. Harga</th><th class="num">Total</th>'}<th style="min-width:260px">Catatan Review (per item)</th></tr></thead><tbody>
      ${pr.items.map((i, idx) => `<tr>
        <td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td class="num">${num(i.qty_ordered || 0)}</td><td class="num">${num(i.qty_remaining ?? i.qty)}</td><td>${esc(i.uom)}</td>${isRequester ? '' : `<td class="num">${rp(i.est_price)}</td><td class="num">${rp(i.line_total)}</td>`}
        <td>${canReview
          ? `<textarea class="pr-review-item f-textarea compact" data-item-id="${i.id}" rows="2" placeholder="Tulis catatan untuk item ini (opsional)…">${esc(i.review_note || '')}</textarea>`
          : (i.review_note ? `<div style="white-space:pre-wrap">${esc(i.review_note)}</div>` : '<span class="muted">-</span>')}</td>
      </tr>`).join('')}
      ${isRequester ? '' : `<tr class="total-row"><td colspan="7" class="num">Total Estimasi</td><td class="num">${rp(pr.total_estimate)}</td><td></td></tr>`}</tbody></table></div>

      <div class="review-block mt16">
        <div class="review-block-head">
          <div>
            <h4>Review Manager Purchasing</h4>
            <div class="review-meta">${pr.reviewer_name ? `Review terakhir oleh: <strong>${esc(pr.reviewer_name)}</strong>${pr.reviewer_position ? ` (${esc(pr.reviewer_position)})` : ''}${pr.reviewed_at ? ` • ${tgl(pr.reviewed_at)}` : ''}` : 'Belum ada catatan review.'}</div>
          </div>
        </div>
        ${canReview
          ? `<label class="review-label" for="prReviewNote">Catatan review umum</label>
             <textarea id="prReviewNote" class="f-textarea" rows="4" placeholder="Tulis catatan review umum untuk PR ini, mis. alasan persetujuan, koreksi spesifikasi, atau tindak lanjut…">${esc(pr.review_note || '')}</textarea>
             <div class="flex mt8" style="justify-content:flex-end"><button class="btn btn-primary btn-sm" data-action="pr-save-review" data-id="${pr.id}">Simpan Catatan Review</button></div>`
          : `<div class="d-value" style="white-space:pre-wrap">${pr.review_note ? esc(pr.review_note) : '<span class="muted">-</span>'}</div>`}
      </div>

      <div class="flex mt16">
        <button class="btn btn-navy btn-sm" data-action="pr-preview" data-id="${pr.id}">👁 Preview Dokumen PR (TTD QR)</button>
        <button class="btn btn-ghost btn-sm" data-action="pr-download" data-id="${pr.id}">⬇ Download PDF</button>
        ${pr.attachment_path ? `<button class="btn btn-ghost btn-sm" data-action="pr-attachment" data-id="${pr.id}">⬇ Lampiran KAK (${esc(pr.attachment_name || 'file')})</button>` : ''}
        ${['Draft', 'Ditolak'].includes(pr.status) ? `<button class="btn btn-primary btn-sm" data-action="pr-submit" data-id="${pr.id}">Ajukan PR</button><button class="btn btn-ghost btn-sm" data-action="pr-edit" data-id="${pr.id}">Ubah</button><button class="btn btn-danger btn-sm" data-action="pr-delete" data-id="${pr.id}">Hapus PR</button>` : ''}
        ${pr.status === 'Menunggu Persetujuan' && canApprove ? `<button class="btn btn-success btn-sm" data-action="pr-approve" data-id="${pr.id}">✓ Setujui PR</button><button class="btn btn-danger btn-sm" data-action="pr-reject" data-id="${pr.id}">✕ Tolak PR</button>` : ''}
        ${pr.status === 'Disetujui' && currentUser.role !== 'REQUESTER' ? `<span class="small muted">Buat PO melalui RFQ (PO wajib PR & RFQ).</span>` : ''}
      </div>
      ${ (pr.linked_pos && pr.linked_pos.length) ? `
      <div class="card mt16 mb0" style="padding:14px">
        <h4 style="margin:0 0 8px">PO Terkait</h4>
        <div class="table-wrap"><table class="data"><thead><tr><th>No. PO</th><th>Tanggal PO</th><th>Status PO</th></tr></thead><tbody>
          ${pr.linked_pos.map(po => `<tr><td class="bold">${esc(po.number||'-')}</td><td>${tgl(po.order_date)}</td><td>${pill(po.status||'-')}</td></tr>`).join('')}
        </tbody></table></div>
      </div>` : (currentUser.role === 'REQUESTER' ? `<div class="card mt16 mb0" style="padding:14px"><h4 style="margin:0 0 8px">PO Terkait</h4><div class="small muted">Belum ada PO untuk PR ini.</div></div>` : '') }`,
    onSubmit: null,
  });
}

/* ================= RFQ ================= */
async function renderRFQ() {
  if (routeParams.rfqId) return renderRFQDetail(routeParams.rfqId);
  $('#page').innerHTML = loadingHtml();
  const key = '/rfqs';
  const params = getParams(key, { q: routeParams.rfqQ || '', status: routeParams.rfqStatus || '' });
  const list = await fetchList('/rfqs', params); setListState(key, list);
  $('#page').innerHTML = `
    <div class="card mb0"><div class="toolbar"><div class="filters">
      <input data-rfq-q placeholder="Cari no. RFQ…" value="${esc(params.q)}" style="min-width:200px">
      <select data-rfq-status><option value="">Semua Status</option>${['Buka', 'Tutup', 'Selesai'].map(s => `<option ${params.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" data-action="rfq-search">Filter</button></div>
      <button class="btn btn-primary btn-sm" data-action="rfq-add">+ Buat RFQ dari PR Disetujui</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>No. RFQ</th><th>Tanggal</th><th>Batas Akhir</th><th>Kategori</th><th class="num">Diundang</th><th class="num">Merrespons</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
    ${list.data.map((r, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(r.number)}</td><td>${tgl(r.created_at)}</td><td>${r.closing_at ? esc(r.closing_at.replace('T', ' ')) : '-'}</td><td>${esc(r.category_name || '-')}</td>
      <td class="num">${r.invited_count}</td><td class="num">${r.offer_count}</td><td>${pill(r.status)}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="rfq-open" data-id="${r.id}">Buka & Kelola</button>
      ${r.status === 'Buka' && r.offer_count === 0 ? `<button class="btn btn-ghost btn-sm" data-action="rfq-delete" data-id="${r.id}">Hapus</button>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada RFQ. Buat RFQ dari PR berstatus Disetujui.</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}</div>`;
}
async function openRFQForm() {
  const [prList, vendors, cats] = await Promise.all([
    fetchList('/purchase-requests', { limit: 100 }), fetchAll('/vendors/all?only_active=1'), fetchAll('/procurement-categories/all'),
  ]);
  const approved = prList.data.filter(p => ['Disetujui', 'Dalam Proses RFQ'].includes(p.status));
  openModal({
    title: 'Buat RFQ (Request for Quotation)', wide: true,
    body: `<div class="f-grid">
      ${field('closing_at', 'Batas Akhir Pemasukan Penawaran', { type: 'datetime-local', full: true })}
      ${field('category_id', 'Kategori Pengadaan', { type: 'select', options: cats.map(c => ({ value: c.id, label: `${c.name} (${c.type})` })) })}
      ${field('payment_terms', 'Syarat Pembayaran yang Diharapkan', { value: 'TOP 30 hari' })}
      ${field('delivery_terms', 'Syarat Pengiriman', { value: 'FOB alamat perusahaan' })}
      ${field('notes', 'Catatan RFQ', { type: 'textarea', full: true })}
      <div class="f-field full"><label>PR yang Digabung (wajib Disetujui)</label>
        <div class="check-list">${approved.map(p => `<label><input type="checkbox" name="pr-${p.id}"> ${esc(p.number)} — ${esc(p.dept_name || '')} (${rp(p.total_estimate)})</label>`).join('') || '<span class="muted small">Tidak ada PR Disetujui. Setujui PR terlebih dahulu.</span>'}</div></div>
      <div class="f-field full"><label>Vendor yang Diundang (hanya Aktif — Blacklist/Non-Aktif otomatis tersaring)</label>
        <div class="check-list">${vendors.map(v => `<label><input type="checkbox" name="ven-${v.id}"> ${esc(v.name)} <span class="muted">(${esc(v.pic_email || 'tanpa email')})</span></label>`).join('') || '<span class="muted small">Tidak ada vendor Aktif</span>'}</div></div>
    </div>`,
    onSubmit: async (form) => {
      const pr_ids = approved.filter(p => form[`pr-${p.id}`]?.checked).map(p => p.id);
      const vendor_ids = vendors.filter(v => form[`ven-${v.id}`]?.checked).map(v => v.id);
      if (!pr_ids.length) throw new Error('Pilih minimal satu PR');
      if (!vendor_ids.length) throw new Error('Pilih minimal satu vendor');
      const data = collectForm(form);
      const rfq = await api('/rfqs', { body: { ...data, pr_ids, vendor_ids, category_id: data.category_id || null } });
      closeModal(); toast(`RFQ ${rfq.number} dibuat`, 'success');
      routeParams.rfqId = rfq.id; renderRFQ();
    },
  });
}
async function openRFQEdit(id) {
  const [rfq, cats] = await Promise.all([api(`/rfqs/${id}`), fetchAll('/procurement-categories/all')]);
  openModal({
    title: `Ubah RFQ — ${rfq.number}`,
    body: `<div class="f-grid">
      ${field('closing_at', 'Batas Akhir Penawaran', { type: 'datetime-local', value: (rfq.closing_at || '').replace(' ', 'T').slice(0, 16), full: true })}
      ${field('category_id', 'Kategori Pengadaan', { type: 'select', placeholder: 'Tanpa kategori', value: rfq.category_id, options: cats.map(c => ({ value: c.id, label: c.name })) })}
      ${field('payment_terms', 'Syarat Pembayaran', { value: rfq.payment_terms || '' })}
      ${field('delivery_terms', 'Syarat Pengiriman', { value: rfq.delivery_terms || '' })}
      ${field('notes', 'Catatan RFQ', { type: 'textarea', value: rfq.notes || '', full: true })}
    </div>`,
    onSubmit: async (form) => {
      const data = collectForm(form);
      if (!data.category_id) data.category_id = null;
      await api(`/rfqs/${id}`, { method: 'PUT', body: data });
      closeModal(); toast('RFQ diperbarui', 'success'); renderRFQDetail(id);
    },
  });
}
async function renderRFQDetail(id) {
  $('#page').innerHTML = loadingHtml('Memuat detail RFQ…');
  const rfq = await api(`/rfqs/${id}`);
  const estTotal = rfq.items.reduce((s, i) => s + i.qty * i.est_price, 0);
  $('#page').innerHTML = `
    <button class="btn btn-ghost btn-sm mb0" style="margin-bottom:12px" data-action="rfq-back">‹ Kembali ke daftar RFQ</button>
    <div class="card"><div class="flex" style="justify-content:space-between"><h3 class="mb0">${esc(rfq.number)} ${pill(rfq.status)}</h3>
      <div class="flex">
        ${rfq.status === 'Buka' ? `<button class="btn btn-warning btn-sm" data-action="rfq-send" data-id="${rfq.id}">✉ Kirim Undangan via Email</button>
        <button class="btn btn-ghost btn-sm" data-action="rfq-edit" data-id="${rfq.id}">Ubah RFQ</button>
        <button class="btn btn-ghost btn-sm" data-action="rfq-close" data-id="${rfq.id}">Tutup RFQ</button>
        ${rfq.offers.length === 0 ? `<button class="btn btn-danger btn-sm" data-action="rfq-delete" data-id="${rfq.id}">Hapus RFQ</button>` : ''}` : ''}
        ${rfq.awards.length ? `<button class="btn btn-primary btn-sm" data-action="rfq-create-po" data-id="${rfq.id}">Buat PO dari Pemenang</button>` : ''}
      </div></div>
      <div class="detail-grid mt8">
        <div><div class="d-label">Referensi PR</div><div class="d-value">${((rfq.pr_numbers && rfq.pr_numbers.length) ? rfq.pr_numbers : (rfq.pr_ids||[]).map(x=>'PR#'+x)).map(x=>esc(x)).join(', ') || '-'}</div></div>
        <div><div class="d-label">Batas Akhir Penawaran</div><div class="d-value">${rfq.closing_at ? esc(rfq.closing_at.replace('T', ' ')) : '-'}</div></div>
        <div><div class="d-label">Kategori</div><div class="d-value">${esc(rfq.category_name || '-')}</div></div>
        <div><div class="d-label">Syarat Pengiriman</div><div class="d-value">${esc(rfq.delivery_terms || '-')}</div></div>
        <div><div class="d-label">Syarat Pembayaran</div><div class="d-value">${esc(rfq.payment_terms || '-')}</div></div>
        <div><div class="d-label">Undangan Terkirim</div><div class="d-value">${rfq.sent_at ? esc(rfq.sent_at.replace('T', ' ')) : 'Belum'}</div></div>
        <div><div class="d-label">Total Estimasi PR</div><div class="d-value">${rp(estTotal)}</div></div>
        <div><div class="d-label">Catatan</div><div class="d-value">${esc(rfq.notes || '-')}</div></div>
      </div>
      <div class="section-title">Item yang Diminta Harga</div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th class="num">Qty</th><th>Satuan</th><th class="num">Est. Harga PR</th></tr></thead><tbody>
      ${rfq.items.map(i => `<tr><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td>${esc(i.uom)}</td><td class="num">${rp(i.est_price)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="section-title">Vendor Diundang & Respons</div>
      <div class="flex">${rfq.vendors.map(v => `<span class="pill ${v.responded ? 'green' : 'grey'}">${v.responded ? '✓' : '○'} ${esc(v.name)}</span>`).join('') || '<span class="muted">Tidak ada vendor</span>'}</div>
      ${rfq.offers.length ? `<div class="section-title">Penawaran Masuk</div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Vendor</th><th class="num">Subtotal</th><th>Lead Time</th><th>TOP</th><th>File</th>${rfq.status === 'Buka' ? '<th>Aksi</th>' : ''}</tr></thead><tbody>
      ${rfq.offers.map(o => `<tr><td class="bold">${esc(o.vendor_name)}</td><td class="num">${rp(o.items.reduce((s, i) => s + i.line_total, 0))}</td><td>${o.lead_time_days} hari</td><td>${esc(o.payment_terms || '-')}</td>
        <td>${o.file_path ? `<button class="btn btn-ghost btn-sm" data-action="offer-file" data-rfq="${rfq.id}" data-offer="${o.id}">⬇ File</button>` : '-'}</td>
        ${rfq.status === 'Buka' ? `<td><button class="btn btn-ghost btn-sm" data-action="offer-delete" data-rfq="${rfq.id}" data-offer="${o.id}">Hapus Penawaran</button></td>` : ''}</tr>`).join('')}
      </tbody></table></div>` : ''}
      ${rfq.awards.length ? `<div class="alert-row ok mt16"><span>🏆</span><div><strong>Pemenang telah ditentukan:</strong> ${rfq.awards.map(a => { const vn = (rfq.vendors.find(v => v.id === a.vendor_id) || {}).name || ('Vendor#' + a.vendor_id); const item = a.rfq_item_id ? (rfq.items.find(i => i.id === a.rfq_item_id) || {}).description : 'SELURUH RFQ'; return `<button class="link-btn" data-action="rfq-create-po" data-id="${rfq.id}" title="Klik untuk buat PO dari pemenang" style="font-weight:700">${esc(vn)}</button> — ${esc(item)}`; }).join('; ')}<div class="small muted mt4">Klik nama pemenang untuk membuat PO.</div></div></div>` : ''}
    </div>

    ${rfq.status === 'Buka' ? `<div class="card"><h3>Catat Penawaran Vendor</h3>
      <form id="offerForm"><div class="f-grid">
        ${field('vendor_id', 'Vendor Penawar', { type: 'select', required: true, placeholder: (rfq.vendors.filter(v => !(rfq.offers||[]).some(o => Number(o.vendor_id) === Number(v.id))).length ? '— Pilih vendor (belum input penawaran) —' : 'Semua vendor diundang sudah input penawaran'), options: rfq.vendors.filter(v => !(rfq.offers||[]).some(o => Number(o.vendor_id) === Number(v.id))).map(v => ({ value: v.id, label: `${v.name}${v.responded ? ' (sudah respons)' : ' (diundang)'}` })) })}
        ${field('validity_until', 'Masa Berlaku Penawaran', { type: 'date' })}
        ${field('lead_time_days', 'Lead Time Kirim (hari)', { type: 'number', value: 14 })}
        ${field('payment_terms', 'Termin Pembayaran (TOP)', { value: 'TOP 30 hari' })}
        ${field('discount_amount', 'Diskon Total (Rp)', { type: 'number', value: 0 })}
        ${field('tax_percent', 'PPN (%)', { type: 'number', value: 11 })}
        ${field('shipping_cost', 'Ongkos Kirim (Rp)', { type: 'number', value: 0 })}
        ${field('notes', 'Catatan Penawaran')}
        <div class="f-field full"><label> Surat Penawaran Resmi Vendor (PDF/JPG/PNG maks 5MB)</label><input type="file" name="file" accept=".pdf,.jpg,.jpeg,.png"></div>
      </div>
      <div class="section-title">Harga Penawaran per Item (Rp/satuan)</div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th>Qty</th><th>Harga Satuan Penawaran</th></tr></thead><tbody>
      ${rfq.items.map(i => `<tr><td>${esc(i.description)}</td><td>${num(i.qty)} ${esc(i.uom)}</td>
        <td><input type="number" step="any" min="0" name="price-${i.id}" style="width:200px;padding:7px 9px;border:1px solid var(--line);border-radius:8px" placeholder="cth. ${num(i.est_price)}"></td></tr>`).join('')}
      </tbody></table></div>
      <div class="flex mt16"><button type="submit" class="btn btn-primary">Simpan Penawaran</button><span class="muted small">Hanya vendor diundang yang belum memiliki penawaran yang ditampilkan. Untuk mengubah penawaran, hapus penawaran lama lalu input ulang.</span></div>
      </form></div>` : ''}

    <div class="card mb0"><div class="flex" style="justify-content:space-between"><h3 class="mb0">Perbandingan Harga (Bid Tabulation)</h3>
      <button class="btn btn-navy btn-sm" data-action="rfq-compare" data-id="${rfq.id}">Tampilkan Matriks Perbandingan</button></div>
      <div id="rfqCompare"><p class="muted small mt8">Klik untuk menampilkan matriks side-by-side. Harga terendah per item & total terendah otomatis disorot hijau.</p></div>
    </div>`;
  const of = $('#offerForm');
  if (of) of.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(of);
    const items = rfq.items.map(i => ({ rfq_item_id: i.id, unit_price: Number(fd.get(`price-${i.id}`) || 0) }));
    if (items.some(i => i.unit_price <= 0)) return toast('Semua harga penawaran per item harus diisi > 0', 'error');
    fd.set('items', JSON.stringify(items));
    try {
      await api(`/rfqs/${rfq.id}/offers`, { method: 'POST', form: fd });
      toast('Penawaran vendor tersimpan', 'success'); renderRFQDetail(rfq.id);
    } catch (err) { toast(err.message, 'error'); }
  });
}
async function renderComparison(id) {
  const el = $('#rfqCompare'); if (!el) return;
  el.innerHTML = '<div class="empty">Memuat matriks…</div>';
  const c = await api(`/rfqs/${id}/comparison`);
  const active = c.rfq.status === 'Buka';
  el.innerHTML = `
    <p class="small muted mt8">Estimasi PR: <strong>${rp(c.estimate_total)}</strong> • Kolom hijau = harga terendah.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Item</th>${c.items.map(() => '').join('')}
      ${c.vendors.map(v => `<th class="num">${esc(v.vendor_name)}</th>`).join('')}</tr></thead><tbody>
    ${c.items.map(item => `<tr><td><strong>${esc(item.description)}</strong><div class="small muted">${num(item.qty)} ${esc(item.uom)} • est ${rp(item.est_price)}</div></td>
      ${c.vendors.map(v => {
        const rfqOfferItems = null;
        return `<td class="num" data-ucell="${item.id}-${v.vendor_id}">…</td>`;
      }).join('')}</tr>`).join('')}
    </tbody></table></div>
    <div id="compSummary"></div>`;
  // Isi harga dari offers RFQ (ambil ulang detail untuk item offers)
  const rfq = await api(`/rfqs/${id}`);
  $$('[data-ucell]').forEach(cell => {
    const [itemId, vendorId] = cell.dataset.ucell.split('-').map(Number);
    const offer = rfq.offers.find(o => o.vendor_id === vendorId);
    const oi = offer ? offer.items.find(x => x.rfq_item_id === itemId) : null;
    const low = c.lowest_per_item[itemId];
    cell.textContent = oi ? rp(oi.unit_price) : '—';
    if (low && low.vendor_id === vendorId) cell.classList.add('cell-low');
  });
  const summary = $('#compSummary');
  summary.innerHTML = `
    <div class="table-wrap mt8"><table class="data"><thead><tr><th>Ringkasan per Vendor</th>${c.vendors.map(v => `<th class="num">${esc(v.vendor_name)}</th>`).join('')}</tr></thead><tbody>
    ${[['Subtotal', v => rp(v.subtotal)], ['Diskon', v => '− ' + rp(v.discount_amount)], ['PPN (' + '%' + ')', v => rp(v.tax_amount)], ['Ongkos Kirim', v => rp(v.shipping_cost)],
      ['Grand Total', v => rp(v.grand_total)], ['Cost Saving vs Estimasi', v => rp(v.cost_saving) + ` (${v.cost_saving_percent.toFixed(1)}%)`],
      ['Lead Time', v => v.lead_time_days + ' hari'], ['Syarat Pembayaran', v => esc(v.payment_terms || '-')], ['Masa Berlaku', v => v.validity_until ? tgl(v.validity_until) : '-'],
      ['Surat Penawaran', v => v.has_file ? `<button class="btn btn-ghost btn-sm" data-action="offer-file" data-rfq="${id}" data-offer="${v.offer_id}">⬇ File</button>` : '-']]
      .map(([label, fn]) => `<tr${label === 'Grand Total' ? ' class="total-row"' : ''}><td class="bold">${esc(label)}</td>
        ${c.vendors.map(v => `<td class="num" ${label === 'Grand Total' && v.vendor_id === c.lowest_total_vendor_id ? 'class="num cell-low"' : ''}>${fn(v)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    ${active && c.vendors.length ? `
    <div class="section-title">Pemilihan Vendor Pemenang</div>
    <div class="f-grid">
      <div class="f-field"><label>Mode Award</label><select id="awardMode"><option value="whole">Seluruh RFQ (1 pemenang)</option><option value="split">Split award per item</option></select></div>
      <div class="f-field" id="awardWholeWrap"><label>Pemenang Seluruh RFQ</label><select id="awardWholeVendor">
        ${c.vendors.map(v => `<option value="${v.vendor_id}">${esc(v.vendor_name)} — ${rp(v.grand_total)}${v.vendor_id === c.lowest_total_vendor_id ? ' (termurah)' : ''}</option>`).join('')}</select></div>
    </div>
    <div id="awardSplitWrap" class="hidden mt8"><div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th>Pemenang Item Ini</th></tr></thead><tbody>
      ${c.items.map(it => `<tr><td>${esc(it.description)}</td><td><select class="award-item-vendor" data-item="${it.id}">
        ${c.vendors.map(v => `<option value="${v.vendor_id}">${esc(v.vendor_name)}</option>`).join('')}</select></td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="f-field mt8"><label>Alasan Pemilihan Pemenang * <span class="muted">(wajib — terutama jika bukan penawar termurah)</span></label>
      <textarea id="awardReason" placeholder="cth. Harga terendah, lead time tercepat, garansi terbaik…"></textarea></div>
    <div class="flex mt8"><button class="btn btn-success" data-action="rfq-award" data-id="${id}">🏆 Tetapkan Pemenang</button></div>` : ''}
    ${c.awards && c.awards.length ? `<div class="section-title">Award Tersimpan</div>${c.awards.map(a => `<div class="alert-row ok"><span>🏆</span><div>${esc((c.vendors.find(v => v.vendor_id === a.vendor_id) || {}).vendor_name || 'Vendor#' + a.vendor_id)} — ${a.rfq_item_id ? esc((c.items.find(i => i.id === a.rfq_item_id) || {}).description || '') : 'SELURUH RFQ'}<div class="small">Alasan: ${esc(a.reason)}</div></div></div>`).join('')}` : ''}`;
  const modeSel = $('#awardMode');
  if (modeSel) modeSel.addEventListener('change', () => {
    const split = modeSel.value === 'split';
    $('#awardSplitWrap').classList.toggle('hidden', !split);
    $('#awardWholeWrap').classList.toggle('hidden', split);
  });
}

/* ================= PO ================= */
async function renderPO() {
  $('#page').innerHTML = loadingHtml();
  const isApprover = ['MANAGER', 'DIRECTION', 'SUPER_ADMIN'].includes(currentUser.role);
  const isWarehouse = currentUser.role === 'WAREHOUSE';
  let queue = [];
  if (isApprover) { try { queue = await api('/purchase-orders/approval-queue'); } catch { queue = []; } }
  const queuePaged = clientPage(queue, '/po-queue');
  const key = '/purchase-orders';
  const params = getParams(key, { q: routeParams.poQ || '', status: routeParams.poStatus || '' });
  const list = await fetchList('/purchase-orders', params); setListState(key, list);
  const isRequester = currentUser.role === 'REQUESTER';
  $('#page').innerHTML = `
    ${queue.length ? `<div class="card" style="border-color:#f0d48a;background:#fffdf4"><h3>🕐 Antrean Persetujuan Anda <span class="pill yellow">${queue.length} PO</span></h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>No. PO</th><th>Vendor</th><th class="num">Grand Total</th><th>Tanggal</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
      ${queuePaged.rows.map((po, idx) => `<tr><td>${(queuePaged.list.page - 1) * queuePaged.list.limit + idx + 1}</td><td class="bold">${esc(po.number)}</td><td>${esc(po.vendor_name)}</td><td class="num">${rp(po.grand_total)}</td><td>${tgl(po.order_date)}</td><td>${pill(po.status)}</td>
        <td><button class="btn btn-primary btn-sm" data-action="po-detail" data-id="${po.id}">Tinjau & Putuskan</button></td></tr>`).join('')}
      </tbody></table></div>${pagerHtml(queuePaged.list, '/po-queue')}</div>` : ''}
    <div class="card mb0"><div class="toolbar"><div class="filters">
      <input data-poq placeholder="Cari no. PO / vendor…" value="${esc(params.q)}" style="min-width:210px">
      <select data-postatus><option value="">Semua Status</option>${PO_STATUSES.map(s => `<option ${params.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" data-action="po-search">Filter</button></div>
      ${(isRequester || isWarehouse) ? '' : `<button class="btn btn-primary btn-sm" data-action="po-add">+ Buat PO dari RFQ</button>`}</div>
    <div class="table-wrap"><table class="data"><thead><tr>${isRequester ? '<th>No</th><th>No. PO</th><th>Tanggal PO</th><th>Status PO</th><th>Aksi</th>' : (isWarehouse ? '<th>No</th><th>No. PO</th><th>Tanggal</th><th>Vendor</th><th>Referensi</th><th>Status</th><th>Penerimaan</th><th>Aksi</th>' : '<th>No</th><th>No. PO</th><th>Tanggal</th><th>Vendor</th><th>Referensi</th><th class="num">Grand Total</th><th>Status</th><th>Penerimaan</th><th>Aksi</th>')}</tr></thead><tbody>
    ${list.data.map((po, idx) => isRequester
      ? `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(po.number)}</td><td>${tgl(po.order_date)}</td><td>${pill(po.status)}</td><td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="po-detail" data-id="${po.id}">Lihat Status</button></div></td></tr>`
      : (isWarehouse
        ? `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(po.number)}</td><td>${tgl(po.order_date)}</td><td>${esc(po.vendor_name)}</td>
      <td class="small">${po.rfq_number ? esc(po.rfq_number) + ' ' : (po.rfq_id ? 'RFQ#' + po.rfq_id + ' ' : '')}${((po.pr_numbers && po.pr_numbers.length) ? po.pr_numbers : (po.pr_ids || []).map(x => 'PR#' + x)).map(x => esc(x)).join(', ')}</td>
      <td>${pill(po.status)}</td>
      <td>${po.status === 'Selesai' ? pill('Selesai', '100%') : po.status === 'Diterima Sebagian' ? pill('Diterima Sebagian') : '<span class="muted small">—</span>'}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="po-detail" data-id="${po.id}">Detail</button></div></td></tr>`
        : `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(po.number)}</td><td>${tgl(po.order_date)}</td><td>${esc(po.vendor_name)}</td>
      <td class="small">${po.rfq_number ? esc(po.rfq_number) + ' ' : (po.rfq_id ? 'RFQ#' + po.rfq_id + ' ' : '')}${((po.pr_numbers && po.pr_numbers.length) ? po.pr_numbers : (po.pr_ids || []).map(x => 'PR#' + x)).map(x => esc(x)).join(', ')}</td>
      <td class="num">${rp(po.grand_total)}</td><td>${pill(po.status)}</td>
      <td>${po.status === 'Selesai' ? pill('Selesai', '100%') : po.status === 'Diterima Sebagian' ? pill('Diterima Sebagian') : '<span class="muted small">—</span>'}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="po-detail" data-id="${po.id}">Detail</button>
      <button class="btn btn-ghost btn-sm" data-action="po-preview" data-id="${po.id}" title="Preview PO (TTD QR)">👁 Pratinjau</button>
      <button class="btn btn-ghost btn-sm" data-action="po-download" data-id="${po.id}" title="Unduh PDF PO">⬇ PDF</button></div></td></tr>`)).join('') || `<tr><td colspan="99"><div class="empty">${isRequester ? 'Belum ada PO terkait PR Anda.' : 'Belum ada PO. Buat dari pemenang RFQ atau PO langsung dari PR Disetujui.'}</div></td></tr>`}
    </tbody></table></div>${pagerHtml(list, key)}</div>`;
}
async function openPOForm(preset = {}) {
  const [vendors, items, prsRes, rfqsRes, paymentTermsRes] = await Promise.all([
    fetchAll('/vendors/all?only_active=1'),
    fetchAll('/items/all'),
    api('/purchase-requests?status=Disetujui&limit=100').catch(() => ({ data: [] })),
    api('/rfqs?limit=100').catch(() => ({ data: [] })),
    fetchAll('/payment-terms/all').catch(() => []),
  ]);
  ITEMS_CACHE = items;
  await refreshUomCache();
  const rfqs = (rfqsRes.data || []).filter(r => ['Buka', 'Tutup', 'Selesai'].includes(r.status));
  const approvedPRs = (prsRes.data || []).filter(pr => ['Disetujui', 'Dalam Proses RFQ'].includes(pr.status));
  const paymentTerms = (paymentTermsRes || []).filter(t => (t.status || 'Aktif') === 'Aktif');
  const selectedPaymentTerm = preset.payment_terms || (po ? po.payment_terms : (paymentTerms.find(t => t.code === 'TOP30')?.name || 'TOP 30 hari'));
  const paymentTermOptions = paymentTerms.length
    ? paymentTerms.map(t => ({ value: t.name, label: `${t.name}${t.days != null && t.days !== '' ? ` (${t.days} hari)` : ''}` }))
    : [{ value: 'TOP 30 hari', label: 'TOP 30 hari' }];
  if (selectedPaymentTerm && !paymentTermOptions.some(o => String(o.value) === String(selectedPaymentTerm))) {
    paymentTermOptions.unshift({ value: selectedPaymentTerm, label: `${selectedPaymentTerm} (tersimpan)` });
  }
  const po = preset.po || null;
  const presetItems = preset.items || (po ? po.items.map(i => ({ item_id: i.item_id, pr_item_id: i.pr_item_id || null, description: i.description, qty: i.qty, uom: i.uom, unit_price: i.unit_price })) : [{ qty: '', uom: 'Pcs', unit_price: '' }]);
  const selectedPrIds = (preset.pr_ids || (po ? po.pr_ids : []) || []).map(String);
  const selectedRfqId = preset.rfq_id || (po ? po.rfq_id : '') || '';
  const refPr = (po && po.pr_numbers && po.pr_numbers.length ? po.pr_numbers : (preset.pr_numbers || [])).join(', ');
  const refRfq = (po && po.rfq_number) ? po.rfq_number : (preset.rfq_number || (preset.rfq_id ? 'RFQ#' + preset.rfq_id : ''));
  const refLabel = [refRfq, refPr].filter(Boolean).join(' / ');
  openModal({
    title: preset.title || (po ? `Ubah PO — ${po.number}` : 'Buat Purchase Order (Draft)'), xwide: true,
    body: `${refLabel ? `<div class="alert-row ok mb8"><span>🔗</span><div><strong>Referensi:</strong> ${esc(refLabel)}</div></div>` : `<div class="alert-row warn mb8"><span>ℹ</span><div><strong>Aturan:</strong> PO wajib memiliki referensi <strong>PR</strong> dan <strong>RFQ</strong>.</div></div>`}
    <div class="f-grid">
      ${field('vendor_id', 'Vendor', { type: 'select', required: true, value: preset.vendor_id || (po ? po.vendor_id : ''), options: vendors.map(v => ({ value: v.id, label: v.name })) })}
      ${field('rfq_id', 'Referensi RFQ (Wajib)', { type: 'select', required: true, value: selectedRfqId, options: rfqs.map(r => ({ value: r.id, label: `${r.number} — ${r.status}` })) })}
      ${field('order_date', 'Tanggal PO', { type: 'date', required: true, value: (po ? po.order_date : preset.order_date) || new Date().toISOString().slice(0, 10) })}
      ${field('expected_delivery', 'Estimasi Tiba (Expected Delivery)', { type: 'date', value: preset.expected_delivery || (po ? po.expected_delivery : '') })}
      ${field('payment_terms', 'Syarat Pembayaran (Term)', { type: 'select', required: true, value: selectedPaymentTerm, options: paymentTermOptions })}
      ${field('delivery_address', 'Alamat Pengiriman', { value: preset.delivery_address || (po ? po.delivery_address : ''), full: true })}
      ${field('discount_amount', 'Diskon (Rp)', { type: 'number', value: preset.discount_amount ?? (po ? po.discount_amount : 0) })}
      ${field('tax_percent', 'PPN (%)', { type: 'number', value: preset.tax_percent ?? (po ? po.tax_percent : 11) })}
      ${field('shipping_cost', 'Ongkos Kirim (Rp)', { type: 'number', value: preset.shipping_cost ?? (po ? po.shipping_cost : 0) })}
      ${field('terms', 'Syarat & Ketentuan', { type: 'textarea', value: preset.terms || (po ? po.terms : 'Pembayaran setelah barang diterima & BAST lengkap.'), full: true })}
      <div class="f-field full">
        <label>Referensi PR (Otomatis dari RFQ)</label>
        <div id="poPrRefs" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px;max-height:180px;overflow:auto;padding:10px;border:1px solid #dbe5ef;border-radius:10px;background:#fbfdff">
          ${approvedPRs.length ? approvedPRs.map(pr => `
            <label class="f-check po-pr-ref-row" data-pr-id="${pr.id}" style="align-items:flex-start">
              <input type="checkbox" name="pr_ref_ids" value="${pr.id}" ${selectedPrIds.includes(String(pr.id)) ? 'checked' : ''}>
              <span><strong>${esc(pr.number)}</strong><div class="small muted">${esc(pr.dept_name || '-')} • ${esc(pr.warehouse_name || 'Gudang -')}</div></span>
            </label>`).join('') : '<div class="small muted">Tidak ada PR Disetujui.</div>'}
        </div>
        <div class="help" id="poPrRefHelp">Pilih RFQ terlebih dahulu. PR akan otomatis difilter & dikunci sesuai PR pada RFQ.</div>
        <div class="mt8"><button type="button" class="btn btn-ghost btn-sm" id="poLoadPrItems">Muat Item dari PR Terpilih</button></div>
      </div>
    </div>${repeaterHtml(presetItems, 'po', 'Harga Final Satuan (Rp)')}`,
    onOpen: (form) => {
      wireRepeater(form, 'po');
      const rfqSel = form.querySelector('[name="rfq_id"]');
      const prHelp = form.querySelector('#poPrRefHelp');
      const syncPrsForRfq = async () => {
        const rfqId = rfqSel?.value;
        const rows = Array.from(form.querySelectorAll('.po-pr-ref-row'));
        if (!rfqId) {
          rows.forEach(row => { row.style.display = ''; const cb = row.querySelector('input'); if (cb) { cb.disabled = true; cb.checked = false; } });
          if (prHelp) prHelp.textContent = 'Pilih RFQ terlebih dahulu. PR akan otomatis difilter & dikunci sesuai PR pada RFQ.';
          return;
        }
        try {
          const rfq = await api(`/rfqs/${rfqId}`);
          const prIds = (rfq.pr_ids || []).map(String);
          rows.forEach(row => {
            const cb = row.querySelector('input[name="pr_ref_ids"]');
            const match = prIds.includes(String(row.dataset.prId || cb?.value || ''));
            row.style.display = match ? '' : 'none';
            if (cb) { cb.checked = match; cb.disabled = true; } // dikunci agar selalu sesuai RFQ
          });
          if (prHelp) prHelp.textContent = prIds.length
            ? `PR dikunci otomatis dari RFQ ${rfq.number || ''} (${prIds.length} PR).`
            : 'RFQ ini belum memiliki PR terkait.';
        } catch (_) { /* abaikan */ }
      };
      rfqSel?.addEventListener('change', syncPrsForRfq);
      syncPrsForRfq();
      const loadBtn = form.querySelector('#poLoadPrItems');
      if (loadBtn) loadBtn.addEventListener('click', async () => {
        const ids = Array.from(form.querySelectorAll('[name="pr_ref_ids"]:checked')).map(x => Number(x.value)).filter(Boolean);
        if (!ids.length) { toast('Pilih minimal satu PR terlebih dahulu', 'error'); return; }
        loadBtn.disabled = true; loadBtn.textContent = 'Memuat item PR...';
        try {
          const prs = await Promise.all(ids.map(id => api(`/purchase-requests/${id}`)));
          const body = form.querySelector('.items-body');
          if (!body) return;
          // remove empty starter row if it is the only blank row
          const rows = Array.from(body.querySelectorAll('.item-row'));
          if (rows.length === 1) {
            const only = rows[0];
            const desc = only.querySelector('.item-desc')?.value?.trim();
            const qty = Number(only.querySelector('.item-qty')?.value || 0);
            if (!desc && !qty) only.remove();
          }
          let skipped = 0;
          prs.forEach(pr => {
            (pr.items || []).forEach(i => {
              const remaining = Number(i.qty_remaining ?? i.qty ?? 0);
              if (remaining <= 0) { skipped++; return; }
              body.insertAdjacentHTML('beforeend', itemRowHtml('po'));
              const row = body.lastElementChild;
              if (!row) return;
              row.dataset.prItemId = i.id || '';
              const cat = row.querySelector('.item-catalog');
              if (cat && i.item_id) cat.value = String(i.item_id);
              row.querySelector('.item-desc').value = i.description || '';
              row.querySelector('.item-qty').value = remaining;
              row.querySelector('.item-uom').value = i.uom || 'Pcs';
              row.querySelector('.item-price').value = i.est_price ?? i.unit_price ?? '';
              row.querySelector('.item-desc').title = `Sisa PR: ${remaining} ${i.uom || ''}`;
            });
          });
          if (skipped) toast(`${skipped} item PR dilewati karena sisa qty 0 (sudah diproses PO).`, 'warning');
          // recalc totals
          form.dispatchEvent(new Event('change', { bubbles: true }));
          toast(`Item dari ${prs.length} PR berhasil dimuat`, 'success');
        } catch (e) {
          toast(e.message || 'Gagal memuat item PR', 'error');
        } finally {
          loadBtn.disabled = false; loadBtn.textContent = 'Muat Item dari PR Terpilih';
        }
      });
    },
    onSubmit: async (form) => {
      const data = collectForm(form);
      data.items = collectItems(form, 'po');
      ['discount_amount', 'tax_percent', 'shipping_cost'].forEach(k => data[k] = Number(data[k] || 0));
      const checkedPrIds = Array.from(form.querySelectorAll('[name="pr_ref_ids"]:checked')).map(x => Number(x.value)).filter(Boolean);
      if (checkedPrIds.length) data.pr_ids = checkedPrIds;
      else if (preset.pr_ids) data.pr_ids = preset.pr_ids;
      if (data.rfq_id) data.rfq_id = Number(data.rfq_id);
      else if (preset.rfq_id) data.rfq_id = preset.rfq_id;
      if (!data.rfq_id) { toast('Referensi RFQ wajib dipilih', 'error'); return; }
      if (!Array.isArray(data.pr_ids) || !data.pr_ids.length) { toast('Minimal 1 PR wajib dipilih (terkait RFQ)', 'error'); return; }
      if (po) await api(`/purchase-orders/${po.id}`, { method: 'PUT', body: data });
      else { const created = await api('/purchase-orders', { body: data }); data._created = created; }
      closeModal(); toast('PO tersimpan sebagai Draft — ajukan untuk approval Manager', 'success'); renderPO();
    },
  });
}
async function openPODetail(id) {
  const po = await api(`/purchase-orders/${id}`);
  if (currentUser.role === 'REQUESTER') {
    openModal({
      title: `Purchase Order — ${po.number}`, hideFooter: true,
      body: `
        <div class="detail-grid">
          <div><div class="d-label">No. PO</div><div class="d-value bold">${esc(po.number || '-')}</div></div>
          <div><div class="d-label">Tanggal PO</div><div class="d-value">${tgl(po.order_date)}</div></div>
          <div><div class="d-label">Status PO</div><div class="d-value">${pill(po.status || '-')}</div></div>
        </div>
        <div class="flex mt16"><button class="btn btn-ghost btn-sm" data-action="modal-close">Tutup</button></div>
      `
    });
    return;
  }
  if (currentUser.role === 'WAREHOUSE') {
    openModal({
      title: `Purchase Order — ${po.number}`, xwide: true, hideFooter: true,
      body: `
        <div class="detail-grid">
          <div><div class="d-label">Tanggal PO</div><div class="d-value">${tgl(po.order_date)}</div></div>
          <div><div class="d-label">Status</div><div class="d-value">${pill(po.status)}</div></div>
          <div><div class="d-label">Vendor</div><div class="d-value">${esc(po.vendor_name)}</div></div>
          <div><div class="d-label">Referensi</div><div class="d-value">${esc(po.rfq_number || (po.rfq_id ? 'RFQ#' + po.rfq_id : '') || '')} ${((po.pr_numbers && po.pr_numbers.length) ? po.pr_numbers : (po.pr_ids||[]).map(x=>'PR#'+x)).map(x=>esc(x)).join(', ') || '-'}</div></div>
          <div><div class="d-label">Estimasi Tiba</div><div class="d-value">${tgl(po.expected_delivery)}</div></div>
          <div><div class="d-label">Alamat Pengiriman</div><div class="d-value">${esc(po.delivery_address || '-')}</div></div>
        </div>
        <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Item</th><th class="num">Qty Pesan</th><th>Satuan</th><th class="num">Diterima</th><th class="num">Sisa</th></tr></thead><tbody>
        ${po.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td>${esc(i.uom)}</td><td class="num">${num(i.qty_received)}</td><td class="num">${num(i.qty_remaining)}</td></tr>`).join('')}
        </tbody></table></div>
        <p class="small muted mt8"><strong>S&K:</strong> ${esc(po.terms || '-')}</p>
        ${po.receipts && po.receipts.length ? `<div class="section-title">Penerimaan Terkait</div>${po.receipts.map(g => `<p class="small"><strong>${esc(g.number)}</strong> • ${tgl(g.receipt_date)} • ${esc(g.receiver_name || '-')} • Surat Jalan ${esc(g.delivery_note_no || '-')}</p>`).join('')}` : ''}
        <div class="flex mt16"><button class="btn btn-ghost btn-sm" data-action="modal-close">Tutup</button></div>
      `
    });
    return;
  }
  const isManagerStage = po.status === 'Menunggu Persetujuan Manager' && ['MANAGER', 'SUPER_ADMIN'].includes(currentUser.role);
  const isDirectorStage = po.status === 'Menunggu Persetujuan Direksi' && ['DIRECTION', 'SUPER_ADMIN'].includes(currentUser.role);
  const canApprove = isManagerStage || isDirectorStage;
  const taxAmt = (po.subtotal - po.discount_amount) * (po.tax_percent || 0) / 100;
  openModal({
    title: `Purchase Order — ${po.number}`, xwide: true, hideFooter: true,
    body: `
      <div class="detail-grid">
        <div><div class="d-label">Tanggal PO</div><div class="d-value">${tgl(po.order_date)}</div></div>
        <div><div class="d-label">Status</div><div class="d-value">${pill(po.status)}</div></div>
        <div><div class="d-label">Vendor</div><div class="d-value">${esc(po.vendor_name)}</div></div>
        <div><div class="d-label">Email Vendor</div><div class="d-value">${esc(po.vendor_email || '-')}</div></div>
        <div><div class="d-label">Referensi</div><div class="d-value">${esc(po.rfq_number || (po.rfq_id ? 'RFQ#' + po.rfq_id : '') || '')} ${((po.pr_numbers && po.pr_numbers.length) ? po.pr_numbers : (po.pr_ids||[]).map(x=>'PR#'+x)).map(x=>esc(x)).join(', ') || '-'}</div></div>
        <div><div class="d-label">Estimasi Tiba</div><div class="d-value">${tgl(po.expected_delivery)}</div></div>
        <div><div class="d-label">Syarat Pembayaran</div><div class="d-value">${esc(po.payment_terms || '-')}</div></div>
        <div><div class="d-label">Dibuat Oleh</div><div class="d-value">${esc(po.created_by_name || '-')}</div></div>
        ${po.approved_by_name ? `<div><div class="d-label">Disetujui Oleh</div><div class="d-value">${esc(po.approved_by_name)} <span class="small muted">(${esc((po.approved_at || '').replace('T', ' ').slice(0, 16))})</span></div></div>` : ''}
        <div><div class="d-label">Alamat Pengiriman</div><div class="d-value">${esc(po.delivery_address || '-')}</div></div>
      </div>
      ${po.rejection_reason ? `<div class="alert-row danger"><span>⛔</span><div><strong>Alasan penolakan:</strong> ${esc(po.rejection_reason)}</div></div>` : ''}
      ${po.revision_note ? `<div class="alert-row warn"><span>✏</span><div><strong>Catatan revisi:</strong> ${esc(po.revision_note)}</div></div>` : ''}
      ${po.approval_note ? `<div class="alert-row ok"><span>📝</span><div><strong>Catatan persetujuan:</strong> ${esc(po.approval_note)}</div></div>` : ''}
      <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Item</th><th class="num">Qty Pesan</th><th>Satuan</th><th class="num">Harga Final</th><th class="num">Total</th><th class="num">Diterima</th><th class="num">Sisa</th></tr></thead><tbody>
      ${po.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td>${esc(i.uom)}</td><td class="num">${rp(i.unit_price)}</td><td class="num">${rp(i.line_total)}</td><td class="num">${num(i.qty_received)}</td><td class="num">${num(i.qty_remaining)}</td></tr>`).join('')}
      <tr><td colspan="5" class="num">Subtotal</td><td class="num" colspan="3">${rp(po.subtotal)}</td></tr>
      <tr><td colspan="5" class="num">Diskon</td><td class="num" colspan="3">− ${rp(po.discount_amount)}</td></tr>
      <tr><td colspan="5" class="num">PPN ${po.tax_percent}%</td><td class="num" colspan="3">${rp(taxAmt)}</td></tr>
      <tr><td colspan="5" class="num">Ongkos Kirim</td><td class="num" colspan="3">${rp(po.shipping_cost)}</td></tr>
      <tr class="total-row"><td colspan="5" class="num">GRAND TOTAL</td><td class="num" colspan="3">${rp(po.grand_total)}</td></tr>
      </tbody></table></div>
      <p class="small muted mt8"><strong>S&K:</strong> ${esc(po.terms || '-')}</p>
      ${po.supporting && po.supporting.prs && po.supporting.prs.length ? `<div class="section-title">Dokumen Pendukung — PR Asli</div>
        ${po.supporting.prs.map(pr => `<p class="small"><strong>${esc(pr.number)}</strong> (${tgl(pr.request_date)}, ${esc(pr.description || '-')}) — ${pr.items.map(i => `${esc(i.description)} ${num(i.qty)}${esc(i.uom)}`).join('; ')}</p>`).join('')}` : ''}
      ${po.supporting && po.supporting.comparison ? `<div class="section-title">Dokumen Pendukung — Matriks Perbandingan & Penawaran (${esc(po.supporting.comparison.number)})</div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Vendor Penawar</th><th class="num">Subtotal</th><th>Lead Time</th><th>TOP</th><th>Surat Penawaran</th></tr></thead><tbody>
        ${po.supporting.comparison.offers.map(o => `<tr><td>${esc(o.vendor_name)}</td><td class="num">${rp(o.items.reduce((s, i) => s + i.line_total, 0))}</td><td>${o.lead_time_days} hari</td><td>${esc(o.payment_terms || '-')}</td>
          <td>${o.file_path ? `<button class="btn btn-ghost btn-sm" data-action="offer-file" data-rfq="${po.supporting.comparison.id}" data-offer="${o.id}">⬇ Lihat File</button>` : '-'}</td></tr>`).join('')}
        </tbody></table></div>
        ${po.supporting.comparison.awards.map(a => `<p class="small">🏆 Pemenang: <strong>${esc((po.supporting.comparison.vendors.find(v => v.id === a.vendor_id) || {}).name || a.vendor_id)}</strong> — ${esc(a.reason)}</p>`).join('')}` : ''}
      ${(po.supporting && po.supporting.vendor_history && po.supporting.vendor_history.length) ? `
        <div class="section-title">Riwayat Pembelian Terakhir Vendor Ini</div>
        <div class="small muted mb8">Referensi untuk Manager saat approval: pembelian sebelumnya ke <strong>${esc(po.vendor_name || '-')}</strong>.</div>
        <div class="table-wrap"><table class="data"><thead><tr><th>No. PO</th><th>Tanggal</th><th>Status</th><th>Item</th><th class="num">Harga Satuan</th><th class="num">Total PO</th></tr></thead><tbody>
          ${po.supporting.vendor_history.map(h => {
            const items = h.items || [];
            const itemText = items.map(i=>`${esc(i.description)} (${num(i.qty)} ${esc(i.uom||'')})`).join('<br>');
            const priceText = items.map(i=>rp(i.unit_price)).join('<br>');
            return `<tr><td class="bold">${esc(h.number)}</td><td>${tgl(h.order_date)}</td><td>${pill(h.status)}</td><td>${itemText || '-'}</td><td class="num">${priceText || '-'}</td><td class="num"><strong>${rp(h.grand_total)}</strong></td></tr>`;
          }).join('')}
        </tbody></table></div>` : (po.supporting && po.supporting.vendor_history ? `<div class="section-title">Riwayat Pembelian Terakhir Vendor Ini</div><div class="small muted">Belum ada riwayat pembelian sebelumnya untuk vendor ini.</div>` : '')}
      ${(po.supporting && po.supporting.item_price_history && po.supporting.item_price_history.length) ? `
        <div class="section-title">Riwayat Harga Item yang Sama (Vendor Berbeda)</div>
        <div class="small muted mb8">Perbandingan harga untuk item yang sama dari vendor lain (referensi approval).</div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th>Vendor</th><th>No. PO</th><th>Tanggal</th><th>Status</th><th class="num">Qty</th><th class="num">Harga Satuan</th></tr></thead><tbody>
          ${po.supporting.item_price_history.map(h => `<tr>
            <td>${esc(h.description || '-')}</td>
            <td class="bold">${esc(h.vendor_name || '-')}</td>
            <td>${esc(h.po_number || '-')}</td>
            <td>${tgl(h.order_date)}</td>
            <td>${pill(h.status)}</td>
            <td class="num">${num(h.qty)} ${esc(h.uom||'')}</td>
            <td class="num"><strong>${rp(h.unit_price)}</strong></td>
          </tr>`).join('')}
        </tbody></table></div>` : (po.supporting && po.supporting.item_price_history ? `<div class="section-title">Riwayat Harga Item yang Sama (Vendor Berbeda)</div><div class="small muted">Belum ada riwayat harga item yang sama dari vendor lain.</div>` : '')}
      ${po.receipts && po.receipts.length ? `<div class="section-title">Penerimaan Terkait</div>${po.receipts.map(g => `<p class="small"><strong>${esc(g.number)}</strong> • ${tgl(g.receipt_date)} • ${esc(g.receiver_name || '-')} • Surat Jalan ${esc(g.delivery_note_no || '-')}</p>`).join('')}` : ''}
      ${po.status === 'Dibatalkan' ? `<div class="alert-row danger mt12"><span>⛔</span><div><strong>PO dibatalkan.</strong><div class="small">Alasan: ${esc(po.cancel_reason || '-')}</div></div></div>` : ''}
      <div class="flex mt16">
        <button class="btn btn-navy btn-sm" data-action="po-preview" data-id="${po.id}">👁 Preview PO (TTD QR)</button>
        <button class="btn btn-ghost btn-sm" data-action="po-download" data-id="${po.id}">⬇ Download PDF PO</button>
        ${['Draft', 'Revisi'].includes(po.status) ? `<button class="btn btn-primary btn-sm" data-action="po-submit" data-id="${po.id}">Ajukan ke Manager</button>
          <button class="btn btn-ghost btn-sm" data-action="po-edit" data-id="${po.id}">Ubah Draft</button>` : ''}
        ${(currentUser.role === 'SUPER_ADMIN' && ['Draft', 'Revisi', 'Ditolak'].includes(po.status)) ? `<button class="btn btn-danger btn-sm" data-action="po-delete" data-id="${po.id}">Hapus PO</button>` : ''}
        ${isManagerStage ? `<button class="btn btn-ghost btn-sm" data-action="po-edit-qty" data-id="${po.id}">✎ Ubah Qty Item</button>` : ''}
        ${canApprove ? `<button class="btn btn-success btn-sm" data-action="po-approve" data-id="${po.id}">✓ Approve PO</button>
          <button class="btn btn-warning btn-sm" data-action="po-revision" data-id="${po.id}">↩ Minta Revisi</button>
          <button class="btn btn-danger btn-sm" data-action="po-reject" data-id="${po.id}">✕ Reject PO</button>` : ''}
        ${po.status === 'Disetujui' ? `<button class="btn btn-primary btn-sm" data-action="po-send-vendor" data-id="${po.id}">✉ Kirim PO ke Vendor</button>` : ''}
        ${(['BUYER','SUPER_ADMIN'].includes(currentUser.role) && !['Selesai', 'Dibatalkan', 'Ditolak'].includes(po.status)) ? `<button class="btn btn-ghost btn-sm" data-action="po-cancel" data-id="${po.id}">Batalkan PO</button>` : ''}
      </div>`,
    onSubmit: null,
  });
}
/* ===== Dokumen cetak: PR / PO / GRN dengan TTD QR per penandatangan ===== */
function companyInfo(company) {
  const s = SETTINGS.company || {};
  const c = company || {};
  return {
    name: c.name || s.name || 'Perusahaan',
    address: [c.address || s.address || '', c.city || s.city || ''].filter(Boolean).join(', '),
    npwp: c.npwp || s.npwp || '',
    email: c.email || s.email || '',
    phone: c.phone || s.phone || '',
    website: c.website || s.website || '',
    logo_path: c.logo_path || s.logo_path || '',
    logo_text: c.logo_text || s.logo_text || 'CIN',
  };
}
function kopHtml(company, qr) {
  const c = companyInfo(company);
  const line2 = [c.address, c.npwp ? ('NPWP: ' + c.npwp) : ''].filter(Boolean).join(' • ');
  const line3 = [c.email ? ('Email: ' + c.email) : '', c.phone ? ('Telp: ' + c.phone) : '', c.website ? ('Web: ' + c.website) : ''].filter(Boolean).join(' • ');
  const logoUrl = c.logo_path ? `/api/settings/company/logo-file?token=${encodeURIComponent(token||'')}` : '';
  const logo = logoUrl
    ? `<img src="${logoUrl}" class="print-logo-img" alt="Logo">`
    : `<div class="print-logo-fallback">${esc((c.logo_text||'CIN').toString().slice(0,5).toUpperCase())}</div>`;
  return `<div class="print-kop modern">
    <div class="print-kop-left">
      <div class="print-logo-wrap">${logo}</div>
      <div class="print-company">
        <div class="co">${esc(c.name)}</div>
        <div class="co-sub">${esc(line2)}</div>
        ${line3 ? `<div class="co-sub">${esc(line3)}</div>` : ''}
      </div>
    </div>
    ${qr ? `<div class="print-qr-wrap"><img src="${qr}" alt="QR verifikasi dokumen"><span>Scan verifikasi</span></div>` : ''}
  </div>`;
}
function signBox(signer) {
  if (!signer) return '';
  return `<div class="sign-box">
    <div class="sign-label">${esc(signer.label || 'Ditandatangani oleh')}</div>
    <div class="sign-mark">${signer.qr_code ? `<img class="qr" src="${signer.qr_code}" alt="QR tanda tangan">` : '<div class="qr-placeholder" aria-label="QR belum tersedia"></div>'}</div>
    <div class="sign-name">${esc(signer.name || '( ......... )')}</div>
    <div class="sign-pos">${esc(signer.position || '')}${signer.date ? `<span class="sign-date">${tgl(signer.date)}</span>` : ''}</div>
  </div>`;
}
function signBoxBlank(label, nameText, posText) {
  return `<div class="sign-box">
    <div class="sign-label">${esc(label)}</div>
    <div class="sign-mark"><div class="qr-placeholder" aria-label="Menunggu tanda tangan"></div></div>
    <div class="sign-name">( ......... )</div>
    <div class="sign-pos">${esc(nameText || '')}${posText ? `<span class="sign-date">${esc(posText)}</span>` : ''}</div>
  </div>`;
}
function signersHtml(signers) { return (signers || []).map(s => signBox(s)).join(''); }
function printFooterHtml(extra='') {
  const by = (currentUser && (currentUser.name || currentUser.email)) || '-';
  const at = new Date().toLocaleString('id-ID');
  return `<div class="print-footer"><span>Dicetak oleh: <strong>${esc(by)}</strong></span><span>Timestamp: ${esc(at)}</span>${extra?`<span>${extra}</span>`:''}</div>`;
}

function buildPODoc(d) {
  const { company, po, qr_code } = d;
  const taxAmt = (po.subtotal - po.discount_amount) * (po.tax_percent || 0) / 100;
  const signers = d.signers || [];
  const creator = signers.find(s => (s.label||'').toLowerCase().includes('dibuat'));
  const manager = signers.find(s => (s.label||'').toLowerCase().includes('procurement manager'));
  const director = signers.find(s => (s.label||'').toLowerCase().includes('direksi'));
  const managerBox = manager ? signBox(manager) : signBoxBlank('Disetujui oleh', 'Procurement Manager', 'Menunggu persetujuan');
  const creatorBox = creator ? signBox(creator) : signBoxBlank('Dibuat oleh', po.created_by_name || '', '');
  const directorBox = director ? signBox(director) : ((po.director_approved_by || po.status === 'Menunggu Persetujuan Direksi') ? signBoxBlank('Disetujui oleh', 'Direksi', 'Menunggu persetujuan') : '');
  return `
    ${kopHtml(company, qr_code)}
    <div class="doc-title-block">
      <div class="doc-title">PURCHASE ORDER</div>
      <div class="doc-meta">
        <span class="doc-meta-chip"><b>No. PO</b> ${esc(po.number)}</span>
        <span class="doc-meta-chip"><b>Tanggal</b> ${tgl(po.order_date)}</span>
        <span class="doc-meta-chip status"><b>Status</b> ${esc(po.status || '-')}</span>
      </div>
    </div>
    <table class="doc-info-table"><tr><th style="width:32%">Dipesan dari (Vendor)</th><th>Alamat Pengiriman</th></tr>
    <tr><td><strong>${esc(po.vendor_name)}</strong><br>${esc(po.vendor_address || '')}<br>Email: ${esc(po.vendor_email || '-')}<br>Bank: ${esc(po.bank_name || '')} ${esc(po.bank_account || '')} a.n. ${esc(po.bank_holder || '')}</td>
    <td>${esc(po.delivery_address || '-')}<br><br>Estimasi tiba: <strong>${tgl(po.expected_delivery)}</strong><br>Syarat pembayaran: ${esc(po.payment_terms || '-')}</td></tr></table>
    <table><thead><tr><th>No</th><th>Item / Jasa</th><th class="num">Qty</th><th>Satuan</th><th class="num">Harga Satuan</th><th class="num">Jumlah</th></tr></thead><tbody>
    ${po.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td>${esc(i.uom)}</td><td class="num">${rp(i.unit_price)}</td><td class="num">${rp(i.line_total)}</td></tr>`).join('')}
    <tr><td colspan="5" class="num">Subtotal</td><td class="num">${rp(po.subtotal)}</td></tr>
    <tr><td colspan="5" class="num">Diskon</td><td class="num">${rp(po.discount_amount)}</td></tr>
    <tr><td colspan="5" class="num">PPN ${po.tax_percent}%</td><td class="num">${rp(taxAmt)}</td></tr>
    <tr><td colspan="5" class="num">Ongkos Kirim</td><td class="num">${rp(po.shipping_cost)}</td></tr>
    <tr><td colspan="5" class="num"><strong>GRAND TOTAL</strong></td><td class="num"><strong>${rp(po.grand_total)}</strong></td></tr>
    </tbody></table>
    <p><strong>Syarat & Ketentuan:</strong><br>${esc(po.terms || '-')}</p>
    <p class="small">Referensi: ${esc(po.rfq_number || (po.rfq_id ? 'RFQ#' + po.rfq_id : '') || '')} ${((po.pr_numbers && po.pr_numbers.length) ? po.pr_numbers : (po.pr_ids||[]).map(x=>'PR#'+x)).join(', ')} • Verifikasi dokumen dengan memindai QR pada blok tanda tangan.</p>
    <div class="sign-grid">${creatorBox}${managerBox}${directorBox}${signBoxBlank('Tanda Terima Vendor', po.vendor_name, '')}</div>
    ${printFooterHtml()}`

}
function buildPRDoc(d) {
  const { company, pr } = d;
  const approverBox = d.second_signer ? signBox(d.second_signer) : signBoxBlank('Disetujui oleh', 'Menunggu persetujuan', '');
  const hasItemReview = (pr.items || []).some(i => i.review_note && String(i.review_note).trim());
  return `
    ${kopHtml(company, (d.signers[0] || {}).qr_code)}
    <div class="doc-title-block">
      <div class="doc-title">PERMINTAAN PEMBELIAN (PR)</div>
      <div class="doc-meta">
        <span class="doc-meta-chip"><b>No. PR</b> ${esc(pr.number)}</span>
        <span class="doc-meta-chip"><b>Tanggal</b> ${tgl(pr.request_date)}</span>
        <span class="doc-meta-chip status"><b>Status</b> ${esc(pr.status)}</span>
      </div>
    </div>
    <table>
      <tr><th style="width:24%">Unit Kerja</th><td>${esc(pr.dept_name || '-')}</td><th style="width:20%">Pemohon</th><td>${esc(pr.requester_name || '-')}</td></tr>
      <tr><th>Tanggal Dibutuhkan</th><td>${tgl(pr.need_date)}</td><th>Prioritas</th><td>${esc(pr.priority)}</td></tr>
      <tr><th>Keterangan</th><td colspan="3">${esc(pr.description || '-')}</td></tr>
    </table>
    <table><thead><tr><th>No</th><th>Item / Jasa</th><th class="num">Qty</th><th>Satuan</th><th class="num">Estimasi Satuan</th><th class="num">Total</th><th>Catatan Review</th></tr></thead><tbody>
    ${pr.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td>${esc(i.uom)}</td><td class="num">${rp(i.est_price)}</td><td class="num">${rp(i.line_total)}</td><td>${esc(i.review_note || '-')}</td></tr>`).join('')}
    <tr><td colspan="5" class="num"><strong>Total Estimasi</strong></td><td class="num"><strong>${rp(pr.total_estimate)}</strong></td><td></td></tr>
    </tbody></table>
    ${pr.attachment_name ? `<p class="small">Lampiran KAK/Spesifikasi: <strong>${esc(pr.attachment_name)}</strong></p>` : ''}
    ${pr.review_note ? `<p class="small"><strong>Catatan Review Manager Purchasing:</strong> ${esc(pr.review_note)}${pr.reviewer_name ? ` <em>(oleh ${esc(pr.reviewer_name)}${pr.reviewer_position ? ', ' + esc(pr.reviewer_position) : ''}${pr.reviewed_at ? ', ' + tgl(pr.reviewed_at) : ''})</em>` : ''}</p>` : (hasItemReview ? `<p class="small"><strong>Catatan Review Manager Purchasing:</strong> (lihat catatan per item)</p>` : '')}
    ${pr.rejection_reason ? `<p class="small"><strong>Catatan penolakan:</strong> ${esc(pr.rejection_reason)}</p>` : ''}
    <p class="small">Pindai QR pada blok tanda tangan untuk memverifikasi keaslian dokumen ini.</p>
    <div class="sign-grid">${signBox(d.signers[0])}${approverBox}</div>
    ${printFooterHtml()}`;
}
function buildGRNDoc(d) {
  const { company, grn } = d;
  return `
    ${kopHtml(company, (d.signers[0] || {}).qr_code)}
    <div class="doc-title-block">
      <div class="doc-title">BUKTI PENERIMAAN BARANG / JASA (GRN)</div>
      <div class="doc-meta">
        <span class="doc-meta-chip"><b>No. GRN</b> ${esc(grn.number)}</span>
        <span class="doc-meta-chip"><b>Tgl Terima</b> ${tgl(grn.receipt_date)}</span>
        <span class="doc-meta-chip"><b>Ref. PO</b> ${esc(grn.po_number)}</span>
      </div>
    </div>
    <table>
      <tr><th style="width:24%">Vendor Penyerah</th><td>${esc(grn.vendor_name)}<br><small>PIC: ${esc(grn.vendor_pic || '-')} • ${esc(grn.vendor_address || '')}</small></td><th style="width:20%">No. Surat Jalan</th><td>${esc(grn.delivery_note_no || '-')}</td></tr>
      <tr><th>Gudang Penerima</th><td>${esc(grn.warehouse_name || '-')}</td><th>Estimasi Tiba PO</th><td>${tgl(grn.expected_delivery)}</td></tr>
      <tr><th>Penerima / PIC Gudang</th><td>${esc(grn.receiver_name || '-')}</td><th>Kondisi</th><td>${esc(grn.condition)}</td></tr>
      <tr><th>Status PO</th><td>${esc(d.po_status || '-')}</td><th>Catatan</th><td>${esc(grn.notes || '-')}</td></tr>
    </table>
    <table><thead><tr><th>No</th><th>Item / Jasa</th><th class="num">Qty PO</th><th class="num">Qty Diterima</th><th>Satuan</th><th>Kondisi</th><th>Alasan Qty Kurang</th></tr></thead><tbody>
    ${grn.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty_ordered)}</td><td class="num">${num(i.qty_received)}</td><td>${esc(i.uom)}</td><td>${esc(i.condition || '-')}</td><td>${esc(i.shortage_reason || '-')}</td></tr>`).join('')}
    </tbody></table>
    ${(grn.attachments || []).length ? `
      <div class="section-title">Bukti Penerimaan</div>
      <div class="grn-proof-list">
        ${(grn.attachments || []).map(a => {
          const url = `/api/attachments/${a.id}/file?token=${encodeURIComponent(token||'')}`;
          const mime = (a.file_mime || '').toLowerCase();
          const name = a.file_name || 'lampiran';
          const isImg = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
          return isImg
            ? `<div class="grn-proof-item"><img src="${url}" alt="${esc(name)}" class="grn-proof-img"><div class="small"><a href="${url}" target="_blank" rel="noopener">${esc(name)}</a></div></div>`
            : `<div class="grn-proof-item file"><div class="grn-proof-file">📄</div><div class="small"><a href="${url}" target="_blank" rel="noopener">${esc(name)}</a></div></div>`;
        }).join('')}
      </div>` : '<p class="small">Bukti penerimaan fisik (Surat Jalan/BAST) belum dilampirkan.</p>'}
    <div class="sign-grid">${signersHtml(d.signers)}</div>
    ${printFooterHtml()}`;
}
function buildMRDoc(d) {
  const { company, mr } = d;
  return `
    ${kopHtml(company, (d.signers && d.signers[0] || {}).qr_code)}
    <div class="doc-title-block">
      <div class="doc-title">MATERIAL REQUEST (PERMINTAAN BARANG)</div>
      <div class="doc-meta">
        <span class="doc-meta-chip"><b>No. MR</b> ${esc(mr.number || '-')}</span>
        <span class="doc-meta-chip"><b>Tanggal</b> ${tgl(mr.request_date)}</span>
        <span class="doc-meta-chip"><b>Status</b> ${esc(mr.status || '-')}</span>
      </div>
    </div>
    <table>
      <tr><th style="width:22%">Pemohon</th><td>${esc(mr.requester_name || mr.creator_name || '-')}</td><th style="width:20%">Unit Kerja</th><td>${esc(mr.dept_name || '-')}</td></tr>
      <tr><th>Gudang Sumber</th><td>${esc(((mr.warehouse_code ? mr.warehouse_code+' - ' : '') + (mr.warehouse_name || '')) || '-')}</td><th>Tanggal Dibutuhkan</th><td>${tgl(mr.need_date)}</td></tr>
      <tr><th>Catatan</th><td colspan="3">${esc(mr.notes || '-')}</td></tr>
    </table>
    <table><thead><tr><th>No</th><th>Kode</th><th>Nama Barang</th><th class="num">Qty Diminta</th><th class="num">Qty Dikeluarkan</th><th>Satuan</th><th>Keterangan</th></tr></thead><tbody>
    ${(mr.items || []).map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.item_code || '-')}</td><td>${esc(i.item_name || i.description || '-')}</td><td class="num">${num(i.qty)}</td><td class="num">${num(i.qty_issued ?? 0)}</td><td>${esc(i.uom || '')}</td><td>${esc(i.notes || i.note || '-')}</td></tr>`).join('') || '<tr><td colspan="99">Tidak ada item</td></tr>'}
    </tbody></table>
    <div class="sign-grid">${signersHtml(d.signers || [])}</div>
    ${printFooterHtml()}`;
}

async function fetchDocHtml(type, id) {
  const pathMap = { pr: `/purchase-requests/${id}/print-data`, po: `/purchase-orders/${id}/print-data`, grn: `/goods-receipts/${id}/print-data`, mr: `/material-requests/${id}/print-data` };
  if (!SETTINGS || !SETTINGS.company) {
    try { SETTINGS = await api('/settings'); } catch (_) {}
  }
  const d = await api(pathMap[type]);
  const html = type === 'pr' ? buildPRDoc(d) : type === 'grn' ? buildGRNDoc(d) : type === 'mr' ? buildMRDoc(d) : buildPODoc(d);
  const num = type === 'pr' ? d.pr.number : type === 'grn' ? d.grn.number : type === 'mr' ? (d.mr && d.mr.number) : d.po.number;
  return { html, num, data: d };
}
async function previewDoc(type, id) {
  const { html, num } = await fetchDocHtml(type, id);
  window._previewHtml = html;
  openModal({
    title: `Preview Dokumen — ${num}`, xwide: true, hideFooter: true,
    body: `<div class="doc-preview"><div class="print-area">${html}</div></div>
      <div class="flex mt16" style="justify-content:flex-end">
        <button class="btn btn-ghost btn-sm" data-action="modal-close">Tutup</button>
        <button class="btn btn-primary btn-sm" data-action="doc-download-now">⬇ Download PDF (via Cetak)</button>
      </div>`,
    onSubmit: null,
  });
}
async function downloadDoc(type, id) {
  const { html } = await fetchDocHtml(type, id);
  $('#printArea').innerHTML = html;
  window.print();
}
async function printPO(id) { await downloadDoc('po', id); }

/* ================= GRN ================= */
async function renderPenerimaan() {
  $('#page').innerHTML = loadingHtml();
  const canCreateGrn = ['WAREHOUSE', 'SUPER_ADMIN'].includes(currentUser.role);
  const [eligible, whRes] = await Promise.all([canCreateGrn ? fetchAll('/goods-receipts/eligible-pos').catch(() => []) : Promise.resolve([]), api('/warehouses?only_active=1').catch(()=>({data:[]}))]);
  const warehouses = whRes.data || [];
  const key = '/goods-receipts';
  const list = await fetchList('/goods-receipts', getParams(key)); setListState(key, list);
  $('#page').innerHTML = `
    ${canCreateGrn ? `<div class="card"><h3>Catat Penerimaan Baru</h3>
      <div class="f-grid" style="max-width:640px">
        ${field('grn_po_id', 'Pilih No. PO (Disetujui / Dikirim / Diterima Sebagian)', { type: 'select', placeholder: '— Pilih PO —', options: eligible.map(p => ({ value: p.id, label: `${p.number} — ${p.vendor_name} (${rp(p.grand_total)})` })) })}
      </div>
      <div id="grnFormArea" class="mt8"><p class="muted small">Pilih PO untuk memuat sisa quantity yang belum diterima. Penerimaan parsial didukung; qty tidak boleh melebihi sisa PO.</p></div>
    </div>` : ''}
    <div class="card mb0"><h3>Riwayat Penerimaan (GRN/BAST)</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>No. GRN</th><th>No. PO</th><th>Vendor</th><th>Gudang</th><th>Tanggal Terima</th><th>Penerima</th><th>No. Surat Jalan</th><th>Kondisi</th><th>Status</th><th>Lampiran</th><th>Aksi</th></tr></thead><tbody>
      ${list.data.map((g, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td class="bold">${esc(g.number)}</td><td>${esc(g.po_number)}</td><td>${esc(g.vendor_name)}</td><td>${esc(g.warehouse_name || '-')}</td><td>${tgl(g.receipt_date)}</td><td>${esc(g.receiver_name || '-')}</td><td>${esc(g.delivery_note_no || '-')}</td><td>${g.condition === 'Baik' ? pill('Aktif', 'Baik') : pill('Ditolak', g.condition)}</td>
        <td>${['Approved','Closed'].includes(g.status||'Approved') ? pill('Selesai','Closed') : pill('Pending','Pending')}</td>
        <td><div class="row-actions">${(g.attachments || []).map(a => `<button class="btn btn-ghost btn-sm" data-action="attachment-file" data-id="${a.id}" title="${esc(a.file_name||'Lampiran')}">📎</button>`).join('') || '<span class="muted small">—</span>'}</div></td>
        <td><div class="row-actions">
        ${!['Approved','Closed'].includes(g.status||'Approved') && ['WAREHOUSE','MANAGER','SUPER_ADMIN'].includes(currentUser.role) ? `<button class="btn btn-primary btn-sm" data-action="grn-approve" data-id="${g.id}">Approve</button>` : ''}
        ${!['Approved','Closed'].includes(g.status||'Approved') && ['WAREHOUSE', 'SUPER_ADMIN'].includes(currentUser.role) ? `<button class="btn btn-ghost btn-sm" data-action="grn-edit" data-id="${g.id}">Ubah</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-action="grn-preview" data-id="${g.id}" title="Preview GRN (TTD QR)">👁 Pratinjau</button>
        <button class="btn btn-ghost btn-sm" data-action="grn-download" data-id="${g.id}" title="Unduh PDF GRN">⬇ PDF</button>
        ${['WAREHOUSE', 'SUPER_ADMIN'].includes(currentUser.role) ? `<button class="btn btn-ghost btn-sm" data-action="grn-delete" data-id="${g.id}">Hapus</button>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada penerimaan tercatat</div></td></tr>'}
      </tbody></table></div>${pagerHtml(list, key)}</div>`;
  const sel = $('[name=grn_po_id]');
  if (sel) sel.addEventListener('change', () => renderGRNForm(eligible.find(p => p.id == sel.value), warehouses));
}
function renderGRNForm(po, warehouses = []) {
  const area = $('#grnFormArea'); if (!area) return;
  if (!po) { area.innerHTML = '<p class="muted small">Pilih PO terlebih dahulu.</p>'; return; }
  const receivableItems = (po.items || []).filter(i => Number(i.qty_remaining || 0) > 0);
  area.innerHTML = `
    <form id="grnForm">
      <div class="f-grid">
        ${field('receipt_date', 'Tanggal Terima', { type: 'date', required: true, value: new Date().toISOString().slice(0, 10) })}
        ${field('warehouse_id', 'Alokasi Gudang Penerima (Wajib)', { type: 'select', required: true, placeholder: warehouses.length ? '— Pilih gudang —' : 'Belum ada gudang aktif', options: warehouses.map(w => ({ value: w.id, label: `${w.code ? w.code + ' - ' : ''}${w.name}` })) })}
        ${field('receiver_name', 'Nama Penerima / PIC Gudang', { required: true, value: currentUser.name })}
        ${field('delivery_note_no', 'No. Surat Jalan Vendor')}
        ${field('condition', 'Kondisi Umum', { type: 'select', options: [{ value: 'Baik', label: 'Baik' }, { value: 'Rusak/Cacat', label: 'Rusak/Cacat' }, { value: 'Tidak Sesuai Spek', label: 'Tidak Sesuai Spek' }] })}
        ${field('notes', 'Catatan Penerimaan', { type: 'textarea', rows: 3, full: true, placeholder: 'Catatan umum penerimaan (opsional)...' })}
        <div class="f-field full"><label>Bukti Penerimaan — Wajib* (Surat Jalan ditandatangani / BAST / foto pekerjaan; PDF/JPG/PNG, bisa banyak)</label>
          <input type="file" name="files" multiple accept=".pdf,.jpg,.jpeg,.png" required></div>
      </div>
      <div class="section-title">Item PO — Qty Diterima Saat Ini</div>
      <p class="small muted" style="margin:-4px 0 10px">Qty bisa diubah sesuai penerimaan aktual. Jika qty diterima kurang dari sisa PO, alasan per item wajib diisi.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Item</th><th class="num">Qty Dipesan</th><th class="num">Sudah Diterima</th><th class="num">Sisa</th><th style="min-width:130px">Qty Diterima</th><th>Kondisi Item</th><th style="min-width:220px">Alasan Jika Qty Kurang</th></tr></thead><tbody>
      ${receivableItems.map((i, idx) => `<tr>
        <td>${idx + 1}</td>
        <td>${esc(i.description)}</td>
        <td class="num">${num(i.qty)}</td>
        <td class="num">${num(i.qty_received)}</td>
        <td class="num bold">${num(i.qty_remaining)}</td>
        <td><input type="number" step="any" min="0" max="${i.qty_remaining}" name="qty-${i.id}" value="${i.qty_remaining}" class="f-input grn-qty-input" data-remaining="${esc(String(i.qty_remaining))}" style="width:120px"></td>
        <td><select name="cond-${i.id}" class="f-input" style="min-width:150px"><option>Baik</option><option>Rusak/Cacat</option><option>Tidak Sesuai Spek</option></select></td>
        <td>
          <textarea name="reason-${i.id}" class="f-textarea compact grn-reason-input" rows="2" data-remaining="${esc(String(i.qty_remaining))}" placeholder="Wajib diisi jika qty kurang dari sisa PO"></textarea>
          <div class="small muted grn-reason-hint" data-hint-for="${i.id}" style="margin-top:4px"></div>
        </td>
      </tr>`).join('') || '<tr><td colspan="8"><div class="empty">Semua item PO ini sudah diterima penuh.</div></td></tr>'}
      </tbody></table></div>
      <div class="flex mt8"><button type="submit" class="btn btn-primary" ${receivableItems.length ? '' : 'disabled'}>Simpan Penerimaan</button>
      <span class="muted small">GRN akan berstatus <strong>Pending</strong>. Setelah di-<strong>Approve</strong>, status GRN menjadi <strong>Closed</strong> dan stok otomatis masuk ke gudang alokasi (status PO dihitung ulang).</span></div>
    </form>`;
  const syncReasonState = () => {
    receivableItems.forEach((i) => {
      const qtyEl = form[`qty-${i.id}`];
      const reasonEl = form[`reason-${i.id}`];
      const hint = form.querySelector(`[data-hint-for="${i.id}"]`);
      if (!qtyEl || !reasonEl) return;
      const qty = Number(qtyEl.value || 0);
      const remaining = Number(i.qty_remaining || 0);
      const reduced = qty < remaining;
      reasonEl.required = reduced;
      reasonEl.placeholder = reduced ? 'Wajib: jelaskan alasan qty kurang / belum lengkap' : 'Opsional (qty sudah sesuai sisa PO)';
      if (hint) hint.textContent = reduced ? `Qty dikurangi (${num(qty)} dari sisa ${num(remaining)}). Alasan wajib.` : 'Qty sesuai sisa PO.';
    });
  };
  const form = $('#grnForm');
  form.addEventListener('input', (e) => {
    if (e.target && e.target.classList && e.target.classList.contains('grn-qty-input')) syncReasonState();
  });
  syncReasonState();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const files = form.querySelector('[name=files]').files;
    if (!files.length) return toast('Bukti penerimaan wajib diunggah (Surat Jalan/BAST/foto)', 'error');
    const items = receivableItems.map(i => ({
      po_item_id: i.id,
      qty_received: Number(form[`qty-${i.id}`]?.value || 0),
      condition: form[`cond-${i.id}`]?.value || 'Baik',
      shortage_reason: (form[`reason-${i.id}`]?.value || '').trim(),
    }));
    const receivedItems = items.filter(i => i.qty_received > 0);
    if (!receivedItems.length) return toast('Isi qty diterima minimal untuk satu item', 'error');
    const missingReason = items.find(i => i.qty_received < Number((receivableItems.find(x => x.id === i.po_item_id) || {}).qty_remaining || 0) && !i.shortage_reason);
    if (missingReason) return toast('Alasan wajib diisi untuk item yang qty-nya dikurangi', 'error');
    const fd = new FormData(form);
    fd.set('po_id', po.id); fd.set('items', JSON.stringify(items));
    [...files].forEach(f => fd.append('files[]', f));
    try {
      const r = await api('/goods-receipts', { method: 'POST', form: fd });
      toast(`Penerimaan ${r.number} tersimpan (Pending). Approve GRN untuk memasukkan stok ke gudang.`, 'success');
      renderPenerimaan();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function openGRNEdit(id) {
  const [grn, whRes] = await Promise.all([
    api(`/goods-receipts/${id}`),
    api('/warehouses?only_active=1').catch(() => ({ data: [] })),
  ]);
  if (!grn) return toast('GRN tidak ditemukan', 'error');
  if (['Approved', 'Closed'].includes(grn.status || 'Approved')) return toast('GRN yang sudah Closed tidak dapat diubah', 'error');
  const po = await api(`/purchase-orders/${grn.po_id}`);
  const warehouses = whRes.data || [];
  // qty_remaining dari PO saat ini + qty yang sudah dicatat di GRN ini (karena GRN pending belum masuk stok, tapi tetap kita hitung aman)
  const grnItems = grn.items || [];
  const items = (po.items || []).map(i => {
    const gi = grnItems.find(x => Number(x.po_item_id) === Number(i.id));
    const remainingNow = Number(i.qty_remaining || 0);
    const currentQty = gi ? Number(gi.qty_received || 0) : 0;
    return { ...i, _currentQty: currentQty, _max: remainingNow + currentQty, _reason: gi?.shortage_reason || '' , _condition: gi?.condition || grn.condition || 'Baik' };
  }).filter(i => i._max > 0 || i._currentQty > 0);

  openModal({
    title: `Ubah GRN — ${grn.number}`, xwide: true,
    body: `<form id="grnEditForm">
      <div class="alert-row ok mb8"><span>📦</span><div><strong>PO:</strong> ${esc(grn.po_number || '-')} • <strong>Vendor:</strong> ${esc(grn.vendor_name || '-')}</div></div>
      <div class="f-grid">
        ${field('receipt_date', 'Tanggal Terima', { type: 'date', required: true, value: grn.receipt_date || new Date().toISOString().slice(0, 10) })}
        ${field('warehouse_id', 'Alokasi Gudang Penerima (Wajib)', { type: 'select', required: true, value: grn.warehouse_id, options: warehouses.map(w => ({ value: w.id, label: `${w.code ? w.code + ' - ' : ''}${w.name}` })) })}
        ${field('receiver_name', 'Nama Penerima / PIC Gudang', { required: true, value: grn.receiver_name || '' })}
        ${field('delivery_note_no', 'No. Surat Jalan Vendor', { value: grn.delivery_note_no || '' })}
        ${field('condition', 'Kondisi Umum', { type: 'select', value: grn.condition || 'Baik', options: [{ value: 'Baik', label: 'Baik' }, { value: 'Rusak/Cacat', label: 'Rusak/Cacat' }, { value: 'Tidak Sesuai Spek', label: 'Tidak Sesuai Spek' }] })}
        ${field('notes', 'Catatan Penerimaan', { type: 'textarea', rows: 3, full: true, value: grn.notes || '' })}
      </div>
      <div class="section-title">Item PO — Qty Diterima</div>
      <p class="small muted" style="margin:-4px 0 10px">Jika qty diterima kurang dari sisa PO, alasan per item wajib diisi.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Item</th><th class="num">Qty Dipesan</th><th class="num">Sisa Saat Ini</th><th style="min-width:130px">Qty Diterima</th><th>Kondisi Item</th><th style="min-width:220px">Alasan Jika Qty Kurang</th></tr></thead><tbody>
      ${items.map((i, idx) => `<tr>
        <td>${idx + 1}</td><td>${esc(i.description)}</td><td class="num">${num(i.qty)}</td><td class="num">${num(i._max)}</td>
        <td><input type="number" step="any" min="0" max="${i._max}" name="qty-${i.id}" value="${i._currentQty}" class="f-input grn-qty-input" style="width:120px"></td>
        <td><select name="cond-${i.id}" class="f-input" style="min-width:150px"><option ${i._condition==='Baik'?'selected':''}>Baik</option><option ${i._condition==='Rusak/Cacat'?'selected':''}>Rusak/Cacat</option><option ${i._condition==='Tidak Sesuai Spek'?'selected':''}>Tidak Sesuai Spek</option></select></td>
        <td><textarea name="reason-${i.id}" class="f-textarea compact grn-reason-input" rows="2" placeholder="Wajib diisi jika qty kurang dari sisa PO">${esc(i._reason || '')}</textarea>
          <div class="small muted grn-reason-hint" data-hint-for="${i.id}" style="margin-top:4px"></div></td>
      </tr>`).join('')}
      </tbody></table></div>
      <div class="flex mt8" style="justify-content:flex-end;gap:8px"><button type="button" class="btn btn-ghost" data-action="modal-close">Batal</button><button type="submit" class="btn btn-primary">Simpan Perubahan GRN</button></div>
    </form>`,
    hideFooter: true,
    onOpen: (form) => {
      const sync = () => {
        items.forEach((i) => {
          const qtyEl = form[`qty-${i.id}`];
          const reasonEl = form[`reason-${i.id}`];
          const hint = form.querySelector(`[data-hint-for="${i.id}"]`);
          if (!qtyEl || !reasonEl) return;
          const qty = Number(qtyEl.value || 0);
          const remaining = Number(i._max || 0);
          const reduced = qty < remaining;
          reasonEl.required = reduced;
          reasonEl.placeholder = reduced ? 'Wajib: jelaskan alasan qty kurang / belum lengkap' : 'Opsional (qty sudah sesuai sisa PO)';
          if (hint) hint.textContent = reduced ? `Qty dikurangi (${num(qty)} dari sisa ${num(remaining)}). Alasan wajib.` : 'Qty sesuai sisa PO.';
        });
      };
      form.addEventListener('input', (e) => { if (e.target?.classList?.contains('grn-qty-input')) sync(); });
      sync();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          receipt_date: form.receipt_date.value,
          warehouse_id: Number(form.warehouse_id.value),
          receiver_name: form.receiver_name.value,
          delivery_note_no: form.delivery_note_no.value,
          condition: form.condition.value,
          notes: form.notes.value,
          items: items.map(i => ({
            po_item_id: i.id,
            qty_received: Number(form[`qty-${i.id}`]?.value || 0),
            condition: form[`cond-${i.id}`]?.value || 'Baik',
            shortage_reason: (form[`reason-${i.id}`]?.value || '').trim(),
          })),
        };
        const missing = payload.items.find(it => it.qty_received < Number((items.find(x=>x.id===it.po_item_id)||{})._max || 0) && !it.shortage_reason);
        if (missing) return toast('Alasan wajib diisi untuk item yang qty-nya dikurangi', 'error');
        if (!payload.items.some(it => it.qty_received > 0)) return toast('Isi qty diterima minimal untuk satu item', 'error');
        await api(`/goods-receipts/${id}`, { method: 'PUT', body: payload });
        closeModal();
        toast('GRN berhasil diperbarui', 'success');
        renderPenerimaan();
      });
    },
  });
}

/* ================= STOK GUDANG ================= */
async function renderStok() {
  $('#page').innerHTML = loadingHtml('Memuat stok gudang…');
  const [whRes, stockRes, movRes, items, opRes] = await Promise.all([
    api('/warehouses').catch(()=>({data:[]})),
    api('/stocks').catch(()=>({data:[]})),
    api('/stock-movements').catch(()=>({data:[]})),
    fetchAll('/items/all').catch(()=>[]),
    api('/stock-opnames').catch(()=>({data:[]})),
  ]);
  const warehouses = whRes.data || [];
  const stocks = stockRes.data || [];
  const moves = movRes.data || [];
  const opnames = opRes.data || [];
  const canManageWarehouse = currentUser.role === 'SUPER_ADMIN';
  const canManageOpname = ['SUPER_ADMIN','WAREHOUSE'].includes(currentUser.role);
  const canAdjustStock = currentUser.role === 'SUPER_ADMIN';
  const totalQty = stocks.reduce((s,r)=>s+(Number(r.qty_on_hand)||0),0);
  const activeWarehouses = warehouses.filter(w=>Number(w.is_active)===1).length;
  const lowStock = stocks.filter(s=>Number(s.qty_on_hand||0) <= 0).length;
  $('#page').innerHTML = `
    <div class="stock-kpis">
      <div class="stock-kpi tone-navy"><div class="stock-kpi-icon">🏬</div><div class="stock-kpi-body"><div class="kpi-label">Total Gudang</div><div class="kpi-value">${num(warehouses.length)}</div><div class="kpi-sub">${num(activeWarehouses)} aktif</div></div><div class="stock-kpi-fx fx-building"></div></div>
      <div class="stock-kpi tone-blue"><div class="stock-kpi-icon">📦</div><div class="stock-kpi-body"><div class="kpi-label">Item Stok</div><div class="kpi-value">${num(stocks.length)}</div><div class="kpi-sub">Baris stok per gudang</div></div><div class="stock-kpi-fx fx-box"></div></div>
      <div class="stock-kpi tone-green"><div class="stock-kpi-icon">📊</div><div class="stock-kpi-body"><div class="kpi-label">Total Qty On Hand</div><div class="kpi-value">${num(totalQty)}</div><div class="kpi-sub">Akumulasi semua gudang</div></div><div class="stock-kpi-fx fx-bars"><span></span><span></span><span></span></div></div>
      <div class="stock-kpi tone-orange"><div class="stock-kpi-icon">🔄</div><div class="stock-kpi-body"><div class="kpi-label">Mutasi Terakhir</div><div class="kpi-value">${num(moves.length)}</div><div class="kpi-sub">${lowStock ? `${num(lowStock)} stok kosong/minus` : '200 mutasi terakhir'}</div></div><div class="stock-kpi-fx fx-spin"></div></div>
    </div>

    <div class="card">
      <div class="toolbar"><h3 class="mb0">Master Gudang</h3>
        <button class="btn btn-primary btn-sm ${canManageWarehouse ? '' : 'is-locked'}" data-action="${canManageWarehouse ? 'wh-add' : 'wh-locked'}" title="${canManageWarehouse ? 'Tambah gudang' : 'Terkunci: hanya Super Admin'}">${canManageWarehouse ? '+ Tambah Gudang' : '🔒 Tambah Gudang'}</button>
      </div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Kode</th><th>Nama Gudang</th><th>Lokasi</th><th>PIC</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
        ${warehouses.map(w=>`<tr><td>${esc(w.code||'-')}</td><td class="bold">${esc(w.name)}</td><td>${esc(w.location||'-')}</td><td>${esc(w.pic||'-')}</td><td>${w.is_active?pill('Aktif'):pill('Non-Aktif')}</td><td><div class="row-actions"><button class="btn btn-ghost btn-sm ${canManageWarehouse ? '' : 'is-locked'}" data-action="${canManageWarehouse ? 'wh-edit' : 'wh-locked'}" data-id="${w.id}" title="${canManageWarehouse ? 'Ubah gudang' : 'Terkunci: hanya Super Admin'}">${canManageWarehouse ? 'Ubah' : '🔒 Ubah'}</button><button class="btn btn-ghost btn-sm ${canManageWarehouse ? '' : 'is-locked'}" data-action="${canManageWarehouse ? 'wh-delete' : 'wh-locked'}" data-id="${w.id}" title="${canManageWarehouse ? 'Hapus gudang' : 'Terkunci: hanya Super Admin'}">${canManageWarehouse ? 'Hapus' : '🔒 Hapus'}</button></div></td></tr>`).join('') || `<tr><td colspan="99"><div class="empty">Belum ada gudang.</div></td></tr>`}
      </tbody></table></div>
    </div>

    <div class="card">
      <div class="toolbar"><div><h3 class="mb0">Jadwal Stock Opname</h3><p class="small muted">Jadwalkan stok opname per gudang. Tanggal bebas (bisa tanggal berapa saja).</p></div></div>
      ${canManageOpname ? `<form id="opnameForm" class="f-grid" style="margin-bottom:12px">
        ${field('warehouse_id','Gudang',{type:'select',required:true,options:warehouses.filter(w=>Number(w.is_active)===1).map(w=>({value:w.id,label:`${w.code?w.code+' - ':''}${w.name}`}))})}
        ${field('scheduled_date','Tanggal Opname (Bebas)',{type:'date',required:true,value:new Date().toISOString().slice(0,10)})}
        ${field('notes','Catatan',{type:'text',placeholder:'Opsional, mis. opname bulanan / opname mendadak'})}
        <div class="f-field" style="align-self:end"><label>&nbsp;</label><button class="btn btn-primary btn-sm" type="submit">+ Jadwalkan Opname</button></div>
      </form>` : ''}
      <div class="table-wrap"><table class="data"><thead><tr><th>Tanggal Jadwal</th><th>Gudang</th><th>Status</th><th>Catatan</th><th>Dibuat Oleh</th>${canManageOpname?'<th>Aksi</th>':''}</tr></thead><tbody>
        ${opnames.map(o=>`<tr>
          <td class="bold">${tgl(o.scheduled_date)}</td>
          <td>${esc(o.warehouse_code?o.warehouse_code+' - ':'')}${esc(o.warehouse_name||'-')}</td>
          <td>${o.status==='Selesai'?pill('Selesai'):o.status==='Dibatalkan'?pill('Ditolak','Dibatalkan'):pill('Pending','Dijadwalkan')}</td>
          <td>${esc(o.notes||'-')}</td>
          <td>${esc(o.created_by_name||'-')}</td>
          ${canManageOpname?`<td><div class="row-actions">
            ${o.status==='Dijadwalkan'?`<button class="btn btn-ghost btn-sm" data-action="opname-done" data-id="${o.id}">Selesai</button><button class="btn btn-ghost btn-sm" data-action="opname-cancel" data-id="${o.id}">Batalkan</button>`:''}
            <button class="btn btn-ghost btn-sm" data-action="opname-delete" data-id="${o.id}">Hapus</button>
          </div></td>`:''}
        </tr>`).join('') || `<tr><td colspan="99"><div class="empty">Belum ada jadwal stock opname.</div></td></tr>`}
      </tbody></table></div>
    </div>

    <div class="card">
      <div class="toolbar"><div><h3 class="mb0">Stok per Gudang</h3><p class="small muted">Stok bertambah otomatis saat GRN disimpan, dan berkurang saat GRN dihapus.</p></div>
        <div class="flex">
          <select id="stockWhFilter" style="min-width:220px"><option value="">Semua Gudang</option>${warehouses.map(w=>`<option value="${w.id}">${esc(w.name)}</option>`).join('')}</select>
          ${canManageOpname ? `<button class="btn btn-ghost btn-sm ${canAdjustStock ? '' : 'is-locked'}" data-action="${canAdjustStock ? 'stock-adjust' : 'stock-adjust-locked'}" title="${canAdjustStock ? 'Penyesuaian stok' : 'Terkunci: hanya IT (Super Admin)'}">${canAdjustStock ? '+ Penyesuaian Stok' : '🔒 Penyesuaian Stok (IT)'}</button>` : ''}
        </div>
      </div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Gudang</th><th>Kode Item</th><th>Nama Item</th><th>Tipe</th><th class="num">Qty On Hand</th><th>Satuan</th><th>Update</th><th>Aksi</th></tr></thead><tbody id="stockTableBody">
        ${renderStockRows(stocks)}
      </tbody></table></div>
    </div>

    <div class="card mb0">
      <div class="toolbar"><h3 class="mb0">Riwayat Mutasi Stok</h3><span class="small muted">IN/OUT/ADJUST</span></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Waktu</th><th>Gudang</th><th>Item</th><th>Tipe</th><th class="num">Qty</th><th>Ref</th><th>Catatan</th><th>Oleh</th></tr></thead><tbody>
        ${moves.map(m=>`<tr><td>${esc((m.created_at||'').replace('T',' ').slice(0,16))}</td><td>${esc(m.warehouse_name)}</td><td>${esc(m.item_code||'-')} — ${esc(m.item_name||'-')}</td><td>${m.movement_type==='IN'?pill('Aktif','IN'):m.movement_type==='OUT'?pill('Ditolak','OUT'):pill('Pending','ADJUST')}</td><td class="num">${num(m.qty)}</td><td>${esc(m.ref_type||'-')} ${esc(m.ref_number||'')}</td><td>${esc(m.note||'-')}</td><td>${esc(m.created_by_name||'-')}</td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada mutasi stok</div></td></tr>'}
      </tbody></table></div>
    </div>`;

  $('#stockWhFilter')?.addEventListener('change', async (e) => {
    const wid = e.target.value;
    const r = await api('/stocks' + (wid ? `?warehouse_id=${encodeURIComponent(wid)}` : '')).catch(()=>({data:[]}));
    $('#stockTableBody').innerHTML = renderStockRows(r.data || []);
  });

  $('#opnameForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = collectForm(e.target);
    if (!data.warehouse_id || !data.scheduled_date) return toast('Gudang dan tanggal jadwal wajib diisi', 'error');
    await api('/stock-opnames', { method: 'POST', body: data });
    toast('Jadwal stok opname berhasil disimpan', 'success');
    renderStok();
  });
}

async function openStockTracking(itemId, warehouseId='') {
  const qs = warehouseId ? `?warehouse_id=${encodeURIComponent(warehouseId)}` : '';
  const d = await api(`/items/${itemId}/tracking${qs}`);
  const item = d.item || {};
  const sum = d.summary || {};
  const stocks = d.stocks || [];
  const prs = (d.tree && d.tree.prs) || [];
  const orphanPos = (d.tree && d.tree.orphan_pos) || [];
  const mrs = d.mr_history || [];
  const movements = d.movements || [];

  const prHtml = prs.length ? prs.map(pr => `
    <div class="card" style="margin:10px 0;padding:14px;border-left:4px solid #f97316">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div><strong>PR ${esc(pr.pr_number||'-')}</strong> <span class="small muted">(${tgl(pr.request_date)})</span></div>
        <div>${pill(pr.pr_status||'-')}</div>
      </div>
      <div class="small muted mt8">Dept: ${esc(pr.dept_name||'-')} • Pemohon: ${esc(pr.requester_name||'-')} • Gudang PR: ${esc(pr.warehouse_name||'-')}</div>
      <div class="small mt8">Item diminta: <strong>${num(pr.qty)} ${esc(pr.uom||'')}</strong>${currentUser.role !== 'WAREHOUSE' ? ` • Est. harga: ${rp(pr.est_price)}` : ''}</div>
      <div style="margin-top:10px;padding-left:14px;border-left:2px dashed #cbd5e1">
        <div class="small bold mb8">PO terkait</div>
        ${(pr.pos && pr.pos.length) ? pr.pos.map(po => `
          <div style="margin:8px 0;padding:10px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px">
            <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
              <div><strong>PO ${esc(po.po_number||'-')}</strong> <span class="small muted">(${tgl(po.order_date)})</span></div>
              <div>${pill(po.po_status||'-')}</div>
            </div>
            <div class="small muted mt8">Vendor: ${esc(po.vendor_name||'-')} • Qty PO: ${num(po.qty)} ${esc(po.uom||'')}${currentUser.role !== 'WAREHOUSE' ? ` • Harga: ${rp(po.unit_price)}` : ''}</div>
            <div style="margin-top:10px;padding-left:14px;border-left:2px dashed #d1d5db">
              <div class="small bold mb8">GRN / Penerimaan</div>
              ${(po.grns && po.grns.length) ? po.grns.map(grn => `
                <div style="margin:6px 0;padding:8px 10px;background:#fff;border:1px solid #e5e7eb;border-radius:8px">
                  <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
                    <div><strong>GRN ${esc(grn.grn_number||'-')}</strong> <span class="small muted">(${tgl(grn.receipt_date)})</span></div>
                    <div>${pill(grn.grn_condition||grn.item_condition||'-')}</div>
                  </div>
                  <div class="small muted mt8">Gudang penerima: ${esc(grn.warehouse_name||'-')} • Qty diterima: <strong>${num(grn.qty_received)}</strong> • Penerima: ${esc(grn.receiver_name_input||grn.receiver_name||'-')}</div>
                </div>`).join('') : `<div class="small muted">Belum ada GRN untuk PO ini.</div>`}
            </div>
          </div>`).join('') : `<div class="small muted">Belum ada PO terkait PR ini untuk item ini.</div>`}
      </div>
    </div>`).join('') : `<div class="empty">Belum ada riwayat PR untuk item ini.</div>`;

  const orphanHtml = orphanPos.length ? `
    <div class="card" style="margin:10px 0;padding:14px;border-left:4px solid #64748b">
      <div class="bold mb8">PO tanpa tautan PR (langsung / sumber lain)</div>
      ${orphanPos.map(po => `
        <div style="margin:8px 0;padding:10px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px">
          <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <div><strong>PO ${esc(po.po_number||'-')}</strong> <span class="small muted">(${tgl(po.order_date)})</span></div>
            <div>${pill(po.po_status||'-')}</div>
          </div>
          <div class="small muted mt8">Vendor: ${esc(po.vendor_name||'-')} • Qty: ${num(po.qty)} ${esc(po.uom||'')}${currentUser.role !== 'WAREHOUSE' ? ` • Harga: ${rp(po.unit_price)}` : ''}</div>
          <div style="margin-top:10px;padding-left:14px;border-left:2px dashed #d1d5db">
            <div class="small bold mb8">GRN / Penerimaan</div>
            ${(po.grns && po.grns.length) ? po.grns.map(grn => `
              <div style="margin:6px 0;padding:8px 10px;background:#fff;border:1px solid #e5e7eb;border-radius:8px">
                <div><strong>GRN ${esc(grn.grn_number||'-')}</strong> <span class="small muted">(${tgl(grn.receipt_date)})</span> • Qty diterima: <strong>${num(grn.qty_received)}</strong> • Gudang: ${esc(grn.warehouse_name||'-')}</div>
              </div>`).join('') : `<div class="small muted">Belum ada GRN untuk PO ini.</div>`}
          </div>
        </div>`).join('')}
    </div>` : '';

  const mrHtml = mrs.length ? `
    <div class="table-wrap"><table class="data"><thead><tr><th>No. MR</th><th>Tanggal</th><th>Gudang</th><th>Pemohon</th><th class="num">Qty Diminta</th><th class="num">Qty Dikeluarkan</th><th>Status</th></tr></thead><tbody>
      ${mrs.map(m=>`<tr><td class="bold">${esc(m.mr_number||'-')}</td><td>${tgl(m.request_date)}</td><td>${esc(m.warehouse_name||'-')}</td><td>${esc(m.requester_name||'-')}</td><td class="num">${num(m.qty)}</td><td class="num">${num(m.qty_issued||0)}</td><td>${pill(m.mr_status||'-')}</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="small muted">Belum ada permintaan MR untuk item ini.</div>`;

  const movHtml = movements.length ? `
    <div class="table-wrap"><table class="data"><thead><tr><th>Waktu</th><th>Gudang</th><th>Tipe</th><th class="num">Qty</th><th>Ref</th><th>Catatan</th></tr></thead><tbody>
      ${movements.map(m=>`<tr><td>${esc((m.created_at||'').replace('T',' ').slice(0,16))}</td><td>${esc(m.warehouse_name||'-')}</td><td>${m.movement_type==='IN'?pill('Aktif','IN'):m.movement_type==='OUT'?pill('Ditolak','OUT'):pill('Pending','ADJUST')}</td><td class="num">${num(m.qty)}</td><td>${esc(m.ref_type||'-')} ${esc(m.ref_number||'')}</td><td>${esc(m.note||'-')}</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="small muted">Belum ada mutasi stok.</div>`;

  openModal({
    title: `Tracking Item — ${item.code || ''} ${item.name || ''}`,
    xwide: true,
    hideFooter: true,
    body: `
      <div class="stock-kpis" style="margin-bottom:12px">
        <div class="stock-kpi tone-navy"><div class="stock-kpi-icon">🗓️</div><div class="stock-kpi-body"><div class="kpi-label">Dilacak Sejak</div><div class="kpi-value" style="font-size:18px">${esc(sum.first_tracked_date ? tgl(sum.first_tracked_date) : '-')}</div><div class="kpi-sub">Tanggal transaksi pertama</div></div></div>
        <div class="stock-kpi tone-blue"><div class="stock-kpi-icon">📄</div><div class="stock-kpi-body"><div class="kpi-label">PR / PO / GRN</div><div class="kpi-value" style="font-size:20px">${num(sum.total_pr)} / ${num(sum.total_po)} / ${num(sum.total_grn)}</div><div class="kpi-sub">Jumlah dokumen terkait</div></div></div>
        <div class="stock-kpi tone-green"><div class="stock-kpi-icon">📥</div><div class="stock-kpi-body"><div class="kpi-label">Total Diterima (GRN)</div><div class="kpi-value" style="font-size:20px">${num(sum.total_received_qty)}</div><div class="kpi-sub">${esc(item.uom||'unit')}</div></div></div>
        <div class="stock-kpi tone-orange"><div class="stock-kpi-icon">📤</div><div class="stock-kpi-body"><div class="kpi-label">Total Dikeluarkan (MR)</div><div class="kpi-value" style="font-size:20px">${num(sum.total_issued_qty)}</div><div class="kpi-sub">Berdasarkan MR</div></div></div>
      </div>

      <div class="detail-grid mb8">
        <div><div class="d-label">Kode Item</div><div class="d-value">${esc(item.code||'-')}</div></div>
        <div><div class="d-label">Nama Item</div><div class="d-value">${esc(item.name||'-')}</div></div>
        <div><div class="d-label">Kategori</div><div class="d-value">${esc(item.category_name||'-')}</div></div>
        <div><div class="d-label">Satuan</div><div class="d-value">${esc(item.uom||'-')}</div></div>
      </div>

      <div class="section-title">Stok per Gudang</div>
      <div class="table-wrap mb8"><table class="data"><thead><tr><th>Gudang</th><th class="num">Qty On Hand</th><th>Update Terakhir</th></tr></thead><tbody>
        ${stocks.length ? stocks.map(s=>`<tr><td>${esc((s.warehouse_code? s.warehouse_code+' - ' : '') + (s.warehouse_name||''))}</td><td class="num"><strong>${num(s.qty_on_hand)}</strong></td><td>${esc((s.updated_at||'').replace('T',' ').slice(0,16))}</td></tr>`).join('') : '<tr><td colspan="99"><div class="empty">Belum ada stok gudang untuk item ini.</div></td></tr>'}
      </tbody></table></div>

      <div class="section-title">Hirarki Pembelian (PR → PO → GRN)</div>
      <div class="small muted mb8">Menampilkan jejak pembelian item ini dari permintaan (PR), pemesanan (PO), sampai penerimaan gudang (GRN).</div>
      ${prHtml}
      ${orphanHtml}

      <div class="section-title">Riwayat Pengeluaran (Material Request)</div>
      ${mrHtml}

      <div class="section-title">Mutasi Stok</div>
      ${movHtml}

      <div class="flex mt16"><button class="btn btn-ghost btn-sm" data-action="modal-close">Tutup</button></div>
    `
  });
}

function renderStockRows(stocks) {
  return (stocks || []).map(s=>`<tr><td>${esc(s.warehouse_name)}</td><td>${esc(s.item_code||'-')}</td><td class="bold">${esc(s.item_name||'-')}</td><td>${esc(s.item_type||'-')}</td><td class="num ${Number(s.qty_on_hand)<0?'text-danger':''}"><strong>${num(s.qty_on_hand)}</strong></td><td>${esc(s.uom||'-')}</td><td>${esc((s.updated_at||'').replace('T',' ').slice(0,16))}</td><td><button class="btn btn-ghost btn-sm" data-action="stock-track" data-item-id="${s.item_id}" data-warehouse-id="${s.warehouse_id}">Lacak</button></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada data stok</div></td></tr>';
}

/* ================= MATERIAL REQUEST (MR) ================= */
const MR_STATUSES = ['Draft','Diajukan','Disetujui','Ditolak','Dikeluarkan','Selesai'];
async function renderMR() {
  $('#page').innerHTML = loadingHtml('Memuat Material Request...');
  const key = '/material-requests';
  const params = getParams(key, { q: routeParams.mrQ || '', status: routeParams.mrStatus || '' });
  const list = await fetchList('/material-requests', params); setListState(key, list);
  $('#page').innerHTML = `
    <div class="card mb0"><div class="toolbar"><div class="filters">
      <input data-mrq placeholder="Cari no. MR / pemohon..." value="${esc(params.q||'')}" style="min-width:220px">
      <select data-mrstatus><option value="">Semua Status</option>${MR_STATUSES.map(s=>`<option ${params.status===s?'selected':''}>${s}</option>`).join('')}</select>
      <button class="btn btn-ghost btn-sm" data-action="mr-search">Filter</button>
    </div><button class="btn btn-primary btn-sm" data-action="mr-add">+ Buat MR</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>No. MR</th><th>Tanggal</th><th>Pemohon</th><th>Gudang</th><th>Dibutuhkan</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
      ${list.data.map((mr,idx)=>`<tr><td>${(list.page-1)*list.limit+idx+1}</td><td class="bold">${esc(mr.number)}</td><td>${tgl(mr.request_date)}</td><td>${esc(mr.requester_name||'-')}</td><td>${esc(mr.warehouse_name||'-')}</td><td>${tgl(mr.needed_date)}</td><td>${pill(mr.status)}${mr.status==='Ditolak' && mr.rejection_reason ? `<div class="small muted">${esc(mr.rejection_reason)}</div>`:''}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" data-action="mr-detail" data-id="${mr.id}">Detail</button>
        <button class="btn btn-ghost btn-sm" data-action="mr-preview" data-id="${mr.id}" title="Preview MR">👁 Pratinjau</button>
        <button class="btn btn-ghost btn-sm" data-action="mr-download" data-id="${mr.id}" title="Unduh PDF MR">⬇ PDF</button>
        ${['Draft','Ditolak'].includes(mr.status) && (mr.created_by===currentUser.id || currentUser.role==='SUPER_ADMIN') ? `<button class="btn btn-ghost btn-sm" data-action="mr-submit" data-id="${mr.id}">Ajukan</button><button class="btn btn-ghost btn-sm" data-action="mr-edit" data-id="${mr.id}">Ubah</button><button class="btn btn-ghost btn-sm" data-action="mr-delete" data-id="${mr.id}">Hapus</button>`:''}
      </div></td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada Material Request</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list,key)}</div>`;
}

async function openMRForm(mr=null){
  const [depts, whRes, stockRes] = await Promise.all([
    fetchAll('/departments/all').catch(()=>[]),
    api('/warehouses?only_active=1').catch(()=>({data:[]})),
    api('/stocks').catch(()=>({data:[]})),
  ]);
  const warehouses = whRes.data || [];
  const allStocks = stockRes.data || [];
  const presetItems = mr ? (mr.items||[]).map(i=>({item_id:i.item_id, description:i.description, qty:i.qty, uom:i.uom})) : [{item_id:'',description:'',qty:1,uom:'Pcs'}];

  const stockOptionsHtml = (warehouseId, selectedItemId='') => {
    const wid = String(warehouseId || '');
    if (!wid) return `<option value="">— Pilih gudang dulu untuk melihat stok —</option>`;
    const rows = allStocks.filter(s => String(s.warehouse_id) === wid && (Number(s.qty_on_hand || 0) > 0 || String(s.item_id) === String(selectedItemId||'')));
    const opts = rows.map(s => {
      const bal = Number(s.qty_on_hand || 0);
      const label = `${s.item_code ? s.item_code+' - ' : ''}${s.item_name || 'Item'} (Stok: ${num(bal)} ${s.uom || ''})`;
      return `<option value="${s.item_id}" data-stock="${bal}" data-uom="${esc(s.uom||'Pcs')}" data-name="${esc(s.item_name||'')}" data-code="${esc(s.item_code||'')}" ${String(selectedItemId)===String(s.item_id)?'selected':''}>${esc(label)}</option>`;
    }).join('');
    const empty = rows.length ? '' : `<option value="" disabled>(Tidak ada item dengan stok di gudang ini)</option>`;
    return `<option value="">— Pilih item dari stok gudang —</option>` + empty + opts;
  };
  const getStock = (warehouseId, itemId) => allStocks.find(s => String(s.warehouse_id)===String(warehouseId||'') && String(s.item_id)===String(itemId||''));
  const mrItemRow = (warehouseId, it={}) => {
    const st = getStock(warehouseId, it.item_id);
    const bal = st ? Number(st.qty_on_hand||0) : null;
    return `<tr>
      <td><select class="mr-item-select" style="width:100%">${stockOptionsHtml(warehouseId, it.item_id)}</select><div class="small muted mt4 mr-stock-info">${bal===null ? 'Pilih gudang & item untuk lihat saldo stok.' : `Saldo tersedia: <strong>${num(bal)} ${esc(st.uom||'')}</strong>`}</div></td>
      <td><input class="mr-desc" value="${esc(it.description||'')}" placeholder="Deskripsi item" style="width:100%"></td>
      <td><input class="mr-qty" type="number" min="0.01" step="any" value="${it.qty ?? 1}" style="width:100%"></td>
      <td><input class="mr-uom" value="${esc(it.uom||st?.uom||'Pcs')}" style="width:100%"></td>
      <td><button type="button" class="btn btn-ghost btn-sm" data-action="mr-remove-row">✕</button></td>
    </tr>`;
  };
  const refreshMrRows = (form) => {
    const wid = form.querySelector('[name="warehouse_id"]')?.value || '';
    form.querySelectorAll('#mrItemsTable tbody tr').forEach(row => {
      const sel = row.querySelector('.mr-item-select');
      const current = sel?.value || '';
      if (sel) sel.innerHTML = stockOptionsHtml(wid, current);
      const info = row.querySelector('.mr-stock-info');
      const st = getStock(wid, sel?.value);
      if (info) info.innerHTML = !wid ? 'Pilih gudang dulu untuk melihat stok.' : (st ? `Saldo tersedia: <strong>${num(st.qty_on_hand)} ${esc(st.uom||'')}</strong>` : 'Pilih item untuk lihat saldo stok.');
      if (!st && sel) {
        // keep selected only if still present
        if (current && !Array.from(sel.options).some(o=>o.value===current)) sel.value='';
      }
    });
  };

  openModal({
    title: mr ? `Ubah MR — ${mr.number}` : 'Buat Material Request (MR)', wide:true,
    body: `<div class="f-grid">
      ${field('request_date','Tanggal Permintaan',{type:'date',required:true,value:mr?.request_date || new Date().toISOString().slice(0,10)})}
      ${field('dept_id','Departemen',{type:'select',value:mr?.dept_id, options:depts.map(d=>({value:d.id,label:d.name}))})}
      ${field('warehouse_id','Gudang Sumber (Wajib)',{type:'select',required:true,value:mr?.warehouse_id, options:warehouses.map(w=>({value:w.id,label:`${w.code?w.code+' - ':''}${w.name}`}))})}
      ${field('needed_date','Tanggal Dibutuhkan',{type:'date',value:mr?.needed_date || ''})}
      ${field('notes','Keterangan / Tujuan Permintaan',{type:'textarea',full:true,value:mr?.notes || '',placeholder:'Jelaskan kebutuhan material...'})}
    </div>
    <div class="section-title">Item yang Diminta</div>
    <div class="small muted mb8">Pilih item berdasarkan stok gudang yang dipilih. Saldo stok saat ini ditampilkan sebagai indikator.</div>
    <div class="table-wrap"><table class="data" id="mrItemsTable"><thead><tr><th style="min-width:280px">Item (lookup stok)</th><th style="min-width:180px">Deskripsi</th><th style="width:110px">Qty</th><th style="width:120px">Satuan</th><th></th></tr></thead><tbody>
      ${presetItems.map(it=>mrItemRow(mr?.warehouse_id || '', it)).join('')}
    </tbody></table></div>
    <div class="mt8"><button type="button" class="btn btn-ghost btn-sm" id="mrAddRow">+ Tambah Item</button></div>`,
    onOpen: (form) => {
      refreshMrRows(form);
      form.querySelector('[name="warehouse_id"]')?.addEventListener('change', () => refreshMrRows(form));
      form.querySelector('#mrAddRow')?.addEventListener('click', ()=>{
        const wid = form.querySelector('[name="warehouse_id"]')?.value || '';
        form.querySelector('#mrItemsTable tbody').insertAdjacentHTML('beforeend', mrItemRow(wid,{}));
      });
      form.addEventListener('click',(e)=>{
        const b=e.target.closest('[data-action="mr-remove-row"]'); if(!b) return;
        b.closest('tr')?.remove();
      });
      form.addEventListener('change',(e)=>{
        if(!e.target.classList.contains('mr-item-select')) return;
        const row=e.target.closest('tr');
        const opt = e.target.selectedOptions?.[0];
        const wid = form.querySelector('[name="warehouse_id"]')?.value || '';
        const st = getStock(wid, e.target.value);
        if(opt && e.target.value){
          row.querySelector('.mr-desc').value = opt.dataset.name || '';
          row.querySelector('.mr-uom').value = opt.dataset.uom || 'Pcs';
        }
        const info = row.querySelector('.mr-stock-info');
        if (info) info.innerHTML = st ? `Saldo tersedia: <strong>${num(st.qty_on_hand)} ${esc(st.uom||'')}</strong>` : (e.target.value ? 'Item tidak ditemukan pada stok gudang ini.' : 'Pilih item untuk lihat saldo stok.');
      });
    },
    submitLabel: mr ? 'Simpan Perubahan' : 'Simpan MR',
    onSubmit: async (form) => {
      const d = collectForm(form);
      const wid = d.warehouse_id;
      const rows = Array.from(form.querySelectorAll('#mrItemsTable tbody tr'));
      const mrItems = rows.map(r=>({
        item_id: r.querySelector('.mr-item-select')?.value || null,
        description: r.querySelector('.mr-desc')?.value?.trim() || '',
        qty: Number(r.querySelector('.mr-qty')?.value||0),
        uom: r.querySelector('.mr-uom')?.value || 'Pcs'
      })).filter(x=>x.item_id && x.qty>0);
      if(!mrItems.length){ toast('Minimal satu item MR dengan qty valid (pilih item dari stok).','error'); return; }
      // soft warning/validation against stock
      for (const it of mrItems) {
        const st = getStock(wid, it.item_id);
        const bal = Number(st?.qty_on_hand || 0);
        if (st && Number(it.qty) > bal) { toast(`Qty melebihi stok tersedia untuk ${it.description || 'item'} (stok: ${bal}).`, 'error'); return; }
      }
      if(mr) await api(`/material-requests/${mr.id}`, {method:'PUT', body:{...d, items: mrItems}});
      else await api('/material-requests', {method:'POST', body:{...d, items: mrItems, submit: '0'}});
      closeModal(); toast('MR tersimpan','success'); renderMR();
    }
  });
}
async function openMRDetail(id){
  const mr = await api(`/material-requests/${id}`);
  const canApprove = ['SUPER_ADMIN','WAREHOUSE','MANAGER'].includes(currentUser.role) && mr.status==='Diajukan';
  const canIssue = ['SUPER_ADMIN','WAREHOUSE'].includes(currentUser.role) && mr.status==='Disetujui';
  openModal({
    title: `Material Request — ${mr.number}`, wide:true, hideFooter:true,
    body: `
      <div class="detail-grid">
        <div><div class="d-label">Tanggal</div><div class="d-value">${tgl(mr.request_date)}</div></div>
        <div><div class="d-label">Status</div><div class="d-value">${pill(mr.status)}</div></div>
        <div><div class="d-label">Pemohon</div><div class="d-value">${esc(mr.requester_name||'-')}</div></div>
        <div><div class="d-label">Departemen</div><div class="d-value">${esc(mr.dept_name||'-')}</div></div>
        <div><div class="d-label">Gudang</div><div class="d-value">${esc(mr.warehouse_name||'-')}</div></div>
        <div><div class="d-label">Dibutuhkan</div><div class="d-value">${tgl(mr.needed_date)}</div></div>
      </div>
      ${mr.notes ? `<div class="alert-row ok mt8"><span>📝</span><div><strong>Keterangan:</strong> ${esc(mr.notes)}</div></div>`:''}
      ${mr.rejection_reason ? `<div class="alert-row danger mt8"><span>⛔</span><div><strong>Alasan penolakan:</strong> ${esc(mr.rejection_reason)}</div></div>`:''}
      <div class="table-wrap mt12"><table class="data"><thead><tr><th>No</th><th>Item</th><th>Deskripsi</th><th class="num">Qty Diminta</th><th class="num">Qty Dikeluarkan</th><th>Satuan</th></tr></thead><tbody>
        ${(mr.items||[]).map((it,idx)=>`<tr><td>${idx+1}</td><td>${esc(it.item_code||'-')} ${esc(it.item_name||'')}</td><td>${esc(it.description||'-')}</td><td class="num">${num(it.qty)}</td><td class="num">${num(it.qty_issued||0)}</td><td>${esc(it.uom||'-')}</td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Tidak ada item</div></td></tr>'}
      </tbody></table></div>
      <div class="flex mt16">
        <button class="btn btn-ghost btn-sm" data-action="modal-close">Tutup</button>
        <button class="btn btn-navy btn-sm" data-action="mr-preview" data-id="${mr.id}">👁 Pratinjau</button>
        <button class="btn btn-ghost btn-sm" data-action="mr-download" data-id="${mr.id}">⬇ PDF</button>
        ${mr.status==='Draft' && (mr.created_by===currentUser.id || currentUser.role==='SUPER_ADMIN') ? `<button class="btn btn-primary btn-sm" data-action="mr-submit" data-id="${mr.id}">Ajukan MR</button>`:''}
        ${canApprove ? `<button class="btn btn-success btn-sm" data-action="mr-approve" data-id="${mr.id}">Setujui</button><button class="btn btn-danger btn-sm" data-action="mr-reject" data-id="${mr.id}">Tolak</button>`:''}
        ${canIssue ? `<button class="btn btn-primary btn-sm" data-action="mr-issue" data-id="${mr.id}">Keluarkan Barang (Stok)</button>`:''}
      </div>`
  });
}

/* ================= EVALUASI VENDOR ================= */
async function renderEvaluasi() {
  $('#page').innerHTML = loadingHtml();
  const key = '/evaluations';
  const list = await fetchList('/evaluations', getParams(key)); setListState(key, list);
  const canCreate = ['BUYER', 'SUPER_ADMIN'].includes(currentUser.role);
  const gradeLegend = { A: 'Sangat Baik', B: 'Baik', C: 'Cukup', D: 'Kurang / Evaluasi Ulang — pertimbangkan pembinaan / blacklist' };
  $('#page').innerHTML = `
    <div class="card mb0"><div class="toolbar"><h3 class="mb0">Hasil Evaluasi Vendor</h3>
      ${canCreate ? '<button class="btn btn-primary btn-sm" data-action="eval-add">+ Evaluasi Vendor Baru</button>' : ''}</div>
    <p class="small muted">Skala Konversi: ${Object.entries(gradeLegend).map(([g, l]) => `${g}: ${l}`).join(' • ')}</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>No</th><th>Tanggal</th><th>Vendor</th><th>No. PO</th><th class="num">Skor (0–100)</th><th>Grade</th><th>Rekomendasi</th><th>Catatan</th><th>Aksi</th></tr></thead><tbody>
    ${list.data.map((ev, idx) => `<tr><td>${(list.page - 1) * list.limit + idx + 1}</td><td>${tgl(ev.created_at)}</td><td class="bold">${esc(ev.vendor_name)}</td><td>${esc(ev.po_number || '-')}</td>
      <td class="num"><strong>${ev.total_score}</strong><div class="small muted">${(ev.criteria || []).map(c => `${esc(c.name)} ${c.weight}%: ${ev.scores[c.name] ?? '-'}`).join(' • ')}</div></td>
      <td>${gradePill(ev.grade)}</td><td>${esc(ev.recommendation || '-')}</td><td>${esc(ev.notes || '-')}</td>
      <td>${canCreate ? `<div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="eval-edit" data-id="${ev.id}">Ubah</button><button class="btn btn-ghost btn-sm" data-action="eval-delete" data-id="${ev.id}">Hapus</button></div>` : '<span class="muted small">—</span>'}</td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada evaluasi vendor</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}</div>`;
}
async function openEvalForm(preset = null) {
  const [vendors, pos, crit] = await Promise.all([
    fetchAll('/vendors/all'), fetchList('/purchase-orders', { limit: 100 }), api('/evaluations/criteria'),
  ]);
  const p = preset || {};
  openModal({
    title: preset ? 'Ubah Evaluasi Vendor (skala 1–5 per kriteria berbobot)' : 'Evaluasi Kinerja Vendor (skala 1–5 per kriteria berbobot)', wide: true,
    body: `<div class="f-grid">
      ${field('vendor_id', 'Vendor', { type: 'select', required: true, value: p.vendor_id, options: vendors.map(v => ({ value: v.id, label: `${v.name} (${v.status})` })) })}
      ${field('po_id', 'No. PO Terkait (opsional)', { type: 'select', placeholder: 'Tanpa PO / umum', value: p.po_id, options: pos.data.map(po => ({ value: po.id, label: `${po.number} — ${po.vendor_name}` })) })}
      ${field('recommendation', 'Rekomendasi', { type: 'select', value: p.recommendation || 'Lanjut kerjasama', options: [{ value: 'Lanjut kerjasama', label: 'Lanjut kerjasama' }, { value: 'Pembinaan', label: 'Pembinaan' }, { value: 'Rekomendasi Blacklist', label: 'Rekomendasi Blacklist' }] })}
    </div>
    <div class="section-title">Skor per Kriteria (total bobot 100%)</div>
    ${crit.criteria.map((c, idx) => `<div class="flex" style="justify-content:space-between;border-bottom:1px solid #eef2f6;padding:8px 0">
      <div><strong>${esc(c.name)}</strong> <span class="muted small">bobot ${c.weight}%</span></div>
      <div class="score-range">${[1, 2, 3, 4, 5].map(s => `<label><input type="radio" name="score-${idx}" value="${s}" ${Number((p.scores || {})[c.name] || 4) === s ? 'checked' : ''}>${s}</label>`).join('')}</div></div>`).join('')}
    <div class="f-field mt8"><label>Catatan Evaluasi</label><textarea name="notes" placeholder="Observasi kinerja, kendala, tindak lanjut…">${esc(p.notes || '')}</textarea></div>`,
    onSubmit: async (form) => {
      const scores = {};
      crit.criteria.forEach((c, idx) => { scores[c.name] = Number(form[`score-${idx}`]?.value || 0); });
      const data = collectForm(form); data.scores = scores;
      const r = preset ? await api(`/evaluations/${preset.id}`, { method: 'PUT', body: data }) : await api('/evaluations', { body: data });
      closeModal(); toast(`Evaluasi ${preset ? 'diperbarui' : 'tersimpan'} — Skor ${r.total_score}, Grade ${r.grade}`, 'success'); renderEvaluasi();
    },
  });
}

// --- Vite/global exposure ---
try{window.uomOptionsHtml = uomOptionsHtml;}catch(e){}
try{window.refreshUomCache = refreshUomCache;}catch(e){}
try{window.repeaterHtml = repeaterHtml;}catch(e){}
try{window.itemRowHtml = itemRowHtml;}catch(e){}
try{window.wireRepeater = wireRepeater;}catch(e){}
try{window.wireCatalogLookup = wireCatalogLookup;}catch(e){}
try{window.collectItems = collectItems;}catch(e){}
try{window.renderPR = renderPR;}catch(e){}
try{window.openPRForm = openPRForm;}catch(e){}
try{window.openPRDetail = openPRDetail;}catch(e){}
try{window.renderRFQ = renderRFQ;}catch(e){}
try{window.openRFQForm = openRFQForm;}catch(e){}
try{window.openRFQEdit = openRFQEdit;}catch(e){}
try{window.renderRFQDetail = renderRFQDetail;}catch(e){}
try{window.renderComparison = renderComparison;}catch(e){}
try{window.renderPO = renderPO;}catch(e){}
try{window.openPOForm = openPOForm;}catch(e){}
try{window.openPODetail = openPODetail;}catch(e){}
try{window.kopHtml = kopHtml;}catch(e){}
try{window.signBox = signBox;}catch(e){}
try{window.signBoxBlank = signBoxBlank;}catch(e){}
try{window.signersHtml = signersHtml;}catch(e){}
try{window.buildPODoc = buildPODoc;}catch(e){}
try{window.buildPRDoc = buildPRDoc;}catch(e){}
try{window.buildGRNDoc = buildGRNDoc;}catch(e){}
try{window.fetchDocHtml = fetchDocHtml;}catch(e){}
try{window.previewDoc = previewDoc;}catch(e){}
try{window.downloadDoc = downloadDoc;}catch(e){}
try{window.printPO = printPO;}catch(e){}
try{window.renderPenerimaan = renderPenerimaan;}catch(e){}
try{window.renderGRNForm = renderGRNForm;}catch(e){}
try{window.renderEvaluasi = renderEvaluasi;}catch(e){}
try{window.openEvalForm = openEvalForm;}catch(e){}
try{window.PR_STATUSES = PR_STATUSES;}catch(e){}
try{window.PO_STATUSES = PO_STATUSES;}catch(e){}
try{window.ITEMS_CACHE = ITEMS_CACHE;}catch(e){}
try{window.UOM_CACHE = UOM_CACHE;}catch(e){}

'use strict';
/* ================= LAPORAN ================= */
let REPORT_LIST = [];
function reportFilterValues() {
  const g = (sel) => $(sel)?.value || '';
  return {
    from: g('#repFrom'), to: g('#repTo'), vendor_id: g('#repVendor'), dept_id: g('#repDept'),
    status: g('#repStatus'), within_days: g('#repWithin') || '60', category_id: g('#repCategory'),
  };
}
function isMoneyCol(label) { return /Total|Nilai|Harga|Saving|Estimasi|Penawaran|Pemenang|Subtotal|Pengadaan YTD|Cost/i.test(label); }
function fmtReportCell(col, v) {
  if (v === null || v === undefined || v === '') return '-';
  if (isMoneyCol(col) && !isNaN(Number(v))) return rp(v);
  if (typeof v === 'number') return num(v);
  return esc(v);
}
async function renderLaporan() {
  $('#page').innerHTML = loadingHtml('Memuat laporan…');
  const [reports, vendors, depts, cats] = await Promise.all([
    api('/reports'), fetchAll('/vendors/all').catch(() => []), fetchAll('/departments/all').catch(() => []), fetchAll('/procurement-categories/all').catch(() => []),
  ]);
  REPORT_LIST = reports;
  const activeKey = routeParams.reportKey || (reports[0] && reports[0].key) || 'pr-period';
  const groups = [];
  reports.forEach(r => {
    const g = r.group || 'Lainnya';
    let found = groups.find(x => x.name === g);
    if (!found) { found = { name: g, key: r.group_key || g, items: [] }; groups.push(found); }
    found.items.push(r);
  });
  $('#page').innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap">
        <div>
          <h3 style="margin:0 0 4px">Laporan Manajemen per Modul</h3>
          <div class="small muted">Pilih laporan berdasarkan section modul yang relevan. Gunakan filter untuk mempersempit data; ekspor mengikuti laporan aktif.</div>
        </div>
        <div class="small muted" id="repMeta"></div>
      </div>
      <div class="report-summary-grid">
        <div class="report-summary-item"><div class="k">Total Laporan</div><div class="v">${num(reports.length)}</div></div>
        <div class="report-summary-item"><div class="k">Section Modul</div><div class="v">${num(groups.length)}</div></div>
        <div class="report-summary-item"><div class="k">Laporan Aktif</div><div class="v" id="repActiveSummary">${esc((reports.find(r=>r.key===activeKey)||{}).title || '-')}</div></div>
      </div>
    </div>

    <div class="report-layout">
      <div class="card report-sections">
        <div style="font-weight:700;margin-bottom:10px">Section Modul</div>
        ${groups.map((g, gi) => {
          const tone = ['blue', 'teal', 'amber', 'violet', 'rose', 'slate'][gi % 6];
          return `
          <div class="report-section-group tone-${tone}">
            <div class="report-section-title"><span class="report-section-dot"></span>${esc(g.name)} <span class="report-section-count">${g.items.length}</span></div>
            <div class="report-section-items">
              ${g.items.map(r => `
                <button type="button" class="report-item tone-${tone} ${r.key === activeKey ? 'active' : ''}" data-action="report-select" data-key="${esc(r.key)}">
                  <span class="report-item-title">${esc(r.title)}</span>
                  <span class="report-item-sub">${esc(g.name)}</span>
                </button>`).join('')}
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="card report-main">
        <div class="toolbar" style="margin-bottom:10px">
          <div>
            <div class="small muted" id="repActiveGroup">${esc((reports.find(r=>r.key===activeKey)||{}).group || 'Section Modul')}</div>
            <div id="repActiveTitle" style="font-weight:800;font-size:16px">${esc((reports.find(r=>r.key===activeKey)||{}).title || '-')}</div>
          </div>
          <div class="flex">
            <button class="btn btn-success btn-sm" data-action="report-export-xlsx">⬇ Ekspor Excel (.xlsx)</button>
            <button class="btn btn-ghost btn-sm" data-action="report-export-csv">Ekspor CSV</button>
            <button class="btn btn-ghost btn-sm" data-action="report-print">🖨 Cetak / Simpan PDF</button>
          </div>
        </div>

        <div class="filters" style="margin-bottom:10px">
          <label class="small muted">Dari <input type="date" id="repFrom"></label>
          <label class="small muted">Sampai <input type="date" id="repTo"></label>
          <select id="repVendor"><option value="">Semua Vendor</option>${vendors.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select>
          <select id="repDept"><option value="">Semua Unit Kerja</option>${depts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
          <select id="repCategory"><option value="">Semua Kategori</option>${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
          <input id="repStatus" placeholder="Status (mis. Disetujui)" style="width:170px">
          <select id="repWithin" title="Ambang hari (khusus laporan kadaluarsa)"><option value="30">≤ 30 hari</option><option value="60" selected>≤ 60 hari</option><option value="90">≤ 90 hari</option></select>
          <button class="btn btn-primary btn-sm" data-action="report-load">Terapkan Filter</button>
        </div>
        <div id="repFilterSummary" class="report-filter-summary small muted"></div>

        <input type="hidden" id="repKey" value="${esc(activeKey)}">
        <div id="reportResult"><div class="empty">Memuat laporan...</div></div>
      </div>
    </div>`;
  await loadReport();
}
async function loadReport() {
  const key = $('#repKey')?.value || routeParams.reportKey || 'pr-period';
  routeParams.reportKey = key;
  const f = reportFilterValues();
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v != null)).toString();
  const r = await api(`/reports/${key}` + (qs ? '?' + qs : ''));
  window._lastReport = r;
  const activeDef = (REPORT_LIST || []).find(x => x.key === key) || {};
  const meta = $('#repMeta'); if (meta) meta.textContent = `${r.rows.length} baris • ${r.columns.length} kolom`;
  const title = $('#repActiveTitle'); if (title) title.textContent = r.title || key;
  const group = $('#repActiveGroup'); if (group) group.textContent = activeDef.group || 'Section Modul';
  const summary = $('#repActiveSummary'); if (summary) summary.textContent = r.title || key;
  const filterSummary = $('#repFilterSummary');
  if (filterSummary) {
    const labels = [];
    if (f.from || f.to) labels.push(`Periode: ${f.from || '...'} s/d ${f.to || '...'}`);
    if (f.vendor_id) labels.push(`Vendor: ${$('#repVendor option:checked')?.textContent || f.vendor_id}`);
    if (f.dept_id) labels.push(`Unit Kerja: ${$('#repDept option:checked')?.textContent || f.dept_id}`);
    if (f.category_id) labels.push(`Kategori: ${$('#repCategory option:checked')?.textContent || f.category_id}`);
    if (f.status) labels.push(`Status: ${f.status}`);
    if (key === 'expiring-docs' && f.within_days) labels.push(`Ambang kadaluarsa: ≤ ${f.within_days} hari`);
    filterSummary.innerHTML = labels.length ? labels.map(x => `<span class="report-filter-chip">${esc(x)}</span>`).join('') : '<span class="muted">Tanpa filter (menampilkan data sesuai cakupan laporan).</span>';
  }
  $$('.report-item[data-action="report-select"]').forEach(btn => btn.classList.toggle('active', btn.dataset.key === key));
  const el = $('#reportResult'); if (!el) return;
  if (!r.rows.length) { el.innerHTML = '<div class="empty">Tidak ada data untuk filter ini</div>'; return; }
  const repPaged = clientPage(r.rows, 'report');
  const startNo = (repPaged.list.page - 1) * repPaged.list.limit;
  el.innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>No</th>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
    ${repPaged.rows.map((row, idx) => `<tr><td>${startNo + idx + 1}</td>${r.columns.map(c => `<td>${fmtReportCell(c, row[c])}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>${pagerHtml(repPaged.list, 'report')}`;
}
async function printReport() {
  const r = window._lastReport; if (!r) return toast('Tampilkan laporan terlebih dahulu', 'error');
  if (!SETTINGS || !SETTINGS.company) {
    try { SETTINGS = await api('/settings'); } catch (_) {}
  }
  const c = companyInfo((SETTINGS && SETTINGS.company) || {});
  const companyName = c.name || 'Perusahaan';
  const printedAt = new Date().toLocaleString('id-ID');
  const f = reportFilterValues();
  const filterText = Object.entries(f).filter(([,v]) => v !== '' && v != null).map(([k,v]) => `${k}: ${v}`).join(' • ') || 'Tanpa filter';
  $('#printArea').innerHTML = `
    ${kopHtml(c, null)}
    <div class="doc-title-block">
      <div class="doc-title" style="font-size:16px">${esc(r.title)}</div>
      <div class="doc-meta">
        <span class="doc-meta-chip"><b>Sumber</b> ${esc(companyName)}</span>
        <span class="doc-meta-chip"><b>Jumlah Data</b> ${esc(String(r.rows.length))} baris</span>
        <span class="doc-meta-chip"><b>Dicetak oleh</b> ${esc((currentUser&& (currentUser.name||currentUser.email))||'-')}</span>
        <span class="doc-meta-chip"><b>Timestamp</b> ${esc(printedAt)}</span>
      </div>
    </div>
    <table><thead><tr><th>No</th>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
    ${r.rows.map((row, idx) => `<tr><td>${idx + 1}</td>${r.columns.map(c => `<td>${esc(rp(row[c]) && isMoneyCol(c) && !isNaN(Number(row[c])) ? rp(row[c]) : (row[c] ?? '-'))}</td>`).join('')}</tr>`).join('')}
    </tbody></table>
    <p class="small"><strong>Filter:</strong> ${esc(filterText)}</p>
    ${printFooterHtml()}`;
  window.print();
}

/* ================= PENGATURAN ================= */
let SETTINGS = {};
async function saveSetting(key, value) {
  await api(`/settings/${key}`, { method: 'PUT', body: { value } });
  SETTINGS[key] = value;
}
const SETTINGS_TABS = [
  ['general', 'Umum & Perusahaan'],
  ['numbering', 'Penomoran Dokumen'],
  ['approval', 'Approval & Workflow'],
  ['procurement', 'Pengadaan & PO'],
  ['documents', 'Dokumen & Kadaluarsa'],
  ['smtp', 'Email / SMTP'],
  ['whatsapp', 'WhatsApp Notifikasi'],
  ['users', 'Pengguna & RBAC'],
  ['departments', 'Unit Kerja'],
  ['criteria', 'Kriteria Evaluasi'],
  ['system', 'Workflow & Changelog'],
  ['audit', 'Audit Log'],
];
const RBAC_MODULES = [
  ['dashboard', 'Dashboard'], ['master', 'Master Data'], ['vendor_documents', 'Dokumen Vendor'],
  ['purchase_requests', 'PR'], ['rfqs', 'RFQ'], ['purchase_orders', 'PO'],
  ['goods_receipts', 'Penerimaan (GRN)'], ['material_requests', 'Material Request (MR)'], ['stocks', 'Stok Gudang'],
  ['evaluations', 'Evaluasi'], ['reports', 'Laporan'], ['notifications', 'Notifikasi'],
];
const RBAC_ACTIONS = [['create', 'Create'], ['read', 'Read'], ['update', 'Update'], ['delete', 'Delete'], ['approve', 'Approve'], ['export', 'Export']];

async function renderSistem() {
  $('#page').innerHTML = loadingHtml('Memuat informasi sistem…');
  const logs = await api('/system-changelogs').catch(()=>({data:[]}));
  const rows = logs.data || [];
  const canManage = (currentUser && currentUser.role === 'SUPER_ADMIN');
  const typePill = (t) => ({major:'danger',minor:'warn',patch:'info'}[t]||'gray');
  const catPill = (c) => ({update:'blue',bugfix:'danger',improvement:'green',security:'warn',other:'gray'}[c]||'gray');
  const catLabel = (c) => ({update:'Update',bugfix:'Bug Fix',improvement:'Improvement',security:'Security',other:'Other'}[c]||c||'-');
  $('#page').innerHTML = `
    <div class="card wf-card">
      <div class="set-card-head">
        <div>
          <div class="eyebrow">System Workflow</div>
          <h3 class="mb0">Workflow Procurement (Visual)</h3>
          <div class="small muted mt4">Alur proses end-to-end sesuai aturan sistem saat ini (PR/RFQ/PO/GRN/Stok/MR/Evaluasi).</div>
        </div>
        <span class="pill info">PR → RFQ → PO → GRN → Stok/MR → Evaluasi</span>
      </div>
      <div class="wf-flow wf-compact">
        <div class="wf-step tone-blue"><div class="wf-icon">📝</div><div class="wf-body"><div class="wf-top"><div class="wf-title">1. PR (Purchase Request)</div><div class="wf-role">Requester</div></div><div class="wf-desc">Buat PR + item + lampiran, lalu submit approval.</div></div></div>
        <div class="wf-arrow"></div>
        <div class="wf-step tone-green"><div class="wf-icon">✅</div><div class="wf-body"><div class="wf-top"><div class="wf-title">2. Approval PR</div><div class="wf-role">Manager</div></div><div class="wf-desc">Review/approve/reject (catatan per item). Buyer memonitor.</div></div></div>
        <div class="wf-arrow"></div>
        <div class="wf-step tone-amber"><div class="wf-icon">⚖️</div><div class="wf-body"><div class="wf-top"><div class="wf-title">3. RFQ & Award</div><div class="wf-role">Buyer</div></div><div class="wf-desc">RFQ ke vendor, bandingkan penawaran, tetapkan pemenang.</div></div></div>
        <div class="wf-arrow"></div>
        <div class="wf-step tone-violet"><div class="wf-icon">🧾</div><div class="wf-body"><div class="wf-top"><div class="wf-title">4. PO (Wajib PR+RFQ)</div><div class="wf-role">Buyer / Manager / Direksi</div></div><div class="wf-desc">PO dari RFQ, bisa split PR (ledger sisa qty), approval berjenjang sesuai limit.</div></div></div>
        <div class="wf-arrow"></div>
        <div class="wf-step tone-teal"><div class="wf-icon">📦</div><div class="wf-body"><div class="wf-top"><div class="wf-title">5. GRN / Penerimaan</div><div class="wf-role">Warehouse</div></div><div class="wf-desc">GRN Pending → Approve/Close: stok IN otomatis. Qty kurang wajib alasan.</div></div></div>
        <div class="wf-arrow"></div>
        <div class="wf-step tone-slate"><div class="wf-icon">🏷️</div><div class="wf-body"><div class="wf-top"><div class="wf-title">6. Stok & Material Request</div><div class="wf-role">Warehouse / Requester</div></div><div class="wf-desc">Stok terupdate dari GRN; MR issue stok OUT (anti minus).</div></div></div>
        <div class="wf-arrow"></div>
        <div class="wf-step tone-rose"><div class="wf-icon">⭐</div><div class="wf-body"><div class="wf-top"><div class="wf-title">7. Evaluasi & Laporan</div><div class="wf-role">Buyer / Manager</div></div><div class="wf-desc">Evaluasi vendor dan laporan per modul untuk monitoring/ekspor.</div></div></div>
      </div>
      <div class="wf-legend">
        <span class="pill gray">Audit log otomatis</span>
        <span class="pill green">Notifikasi status</span>
        <span class="pill blue">RBAC per role</span>
        <span class="pill warn">PO wajib PR & RFQ + guard sisa qty PR</span>
      </div>
    </div>

    <div class="card mt16">
      <div class="set-card-head">
        <div>
          <h3 class="mb0">System Changelogs</h3>
          <div class="small muted mt4">Riwayat update, bug fix, improvement, dan security.</div>
        </div>
        <div class="flex">
          ${canManage ? `<button class="btn btn-primary btn-sm" data-action="changelog-create">+ Changelog Created</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-action="changelog-refresh">Refresh</button>
        </div>
      </div>
      <div class="changelog-filters flex mb12">
        <select id="clTypeFilter" class="f-control" style="max-width:180px"><option value="">Semua Tipe</option><option value="major">Major</option><option value="minor">Minor</option><option value="patch">Patch</option></select>
        <select id="clCatFilter" class="f-control" style="max-width:200px"><option value="">Semua Kategori</option><option value="update">Update</option><option value="bugfix">Bug Fix</option><option value="improvement">Improvement</option><option value="security">Security</option><option value="other">Other</option></select>
      </div>
      <div id="changelogList">
        ${rows.length ? rows.map(r => `
          <div class="changelog-item" data-cl-type="${esc(r.type||'')}" data-cl-cat="${esc(r.category||'')}">
            <div class="changelog-head">
              <div class="changelog-title-wrap">
                <span class="pill ${typePill(r.type)}">${esc((r.type||'').toUpperCase())}</span>
                <span class="pill ${catPill(r.category)}">${esc(catLabel(r.category))}</span>
                ${r.version ? `<span class="pill gray">v${esc(r.version)}</span>` : ''}
                <strong class="changelog-title">${esc(r.title || '-')}</strong>
              </div>
              <div class="changelog-meta">
                <span class="small muted">${tgl(r.created_at)} ${r.created_by_name ? '• '+esc(r.created_by_name) : ''}</span>
                ${canManage ? `<button class="btn btn-ghost btn-sm" data-action="changelog-delete" data-id="${r.id}">Hapus</button>` : ''}
              </div>
            </div>
            ${r.summary ? `<div class="changelog-summary">${esc(r.summary)}</div>` : ''}
            ${(r.changes && r.changes.length) ? `<ul class="changelog-points">${r.changes.map(c=>`<li>${esc(c)}</li>`).join('')}</ul>` : ''}
          </div>`).join('') : `<div class="empty">Belum ada changelog. ${canManage ? 'Klik <strong>+ Changelog Created</strong> untuk menambah catatan perubahan.' : ''}</div>`}
      </div>
    </div>`;
  const applyClFilter = () => {
    const tf = $('#clTypeFilter')?.value || '';
    const cf = $('#clCatFilter')?.value || '';
    $$('#changelogList .changelog-item').forEach(it => {
      const ok = (!tf || it.dataset.clType === tf) && (!cf || it.dataset.clCat === cf);
      it.style.display = ok ? '' : 'none';
    });
  };
  $('#clTypeFilter')?.addEventListener('change', applyClFilter);
  $('#clCatFilter')?.addEventListener('change', applyClFilter);
}

async function renderPengaturan() {
  $('#page').innerHTML = loadingHtml('Memuat pengaturan…');
  SETTINGS = await api('/settings');
  applyBranding();
  const tab = routeParams.settingsTab || 'general';
  const meta = await api('/health').catch(() => null);
  $('#page').innerHTML = `
    <div class="set-layout">
      <div class="set-hero card">
        <div>
          <div class="eyebrow">Enterprise Configuration</div>
          <h3 style="margin:4px 0 4px;font-size:20px">Pengaturan Sistem</h3>
          <div class="muted small">Kelola profil perusahaan, workflow approval, penomoran dokumen, notifikasi, pengguna, dan kontrol akses dari satu tempat.</div>
        </div>
        <div class="set-hero-meta">
          <span class="pill blue">Laravel + Vite SPA</span>
          <span class="pill ${meta?.ok ? 'green' : 'yellow'}">${meta?.ok ? 'API Terhubung' : 'API Tidak Tercek'}</span>
          <span class="pill gray">Waktu server: ${esc((meta?.time || '').replace('T',' ').slice(0,19) || '-')}</span>
        </div>
      </div>
      <div class="tab-layout">
        <div class="tabs set-tabs">${SETTINGS_TABS.map(([k, l]) => `<button class="tab-btn ${tab === k ? 'active' : ''}" data-set-tab="${k}">${l}</button>`).join('')}</div>
        <div class="tab-content" id="setContent"></div>
      </div>
    </div>`;
  $$('[data-set-tab]').forEach(b => b.onclick = () => { routeParams.settingsTab = b.dataset.setTab; renderPengaturan(); });
  const el = $('#setContent');
  try {
    if (tab === 'general') renderGeneralTab(el, meta);
    else if (tab === 'numbering') renderNumberingTab(el);
    else if (tab === 'approval') renderApprovalTab(el);
    else if (tab === 'procurement') renderProcurementTab(el);
    else if (tab === 'documents') await renderDocumentsSettingsTab(el);
    else if (tab === 'smtp') renderSmtpTab(el);
    else if (tab === 'whatsapp') renderWhatsappTab(el);
    else if (tab === 'users') await renderUsersTab(el);
    else if (tab === 'departments') { el.innerHTML = '<div class="card mb0" id="simpleDeptWrap"></div>'; await loadSimpleMaster($('#simpleDeptWrap'), SIMPLE_MASTERS['departments']); }
    else if (tab === 'criteria') renderCriteriaTab(el);
    else if (tab === 'system') await renderSystemTab(el);
    else if (tab === 'audit') await renderAuditTab(el);
    else renderGeneralTab(el, meta);
  } catch (e) { el.innerHTML = `<div class="card"><div class="empty">⚠ ${esc(e.message)}</div></div>`; }
}

function setSection(title, sub, body, extra='') {
  return `<div class="card set-card"><div class="set-card-head"><div><h3 class="mb0">${esc(title)}</h3>${sub ? `<div class="small muted mt4">${sub}</div>` : ''}</div>${extra}</div>${body}</div>`;
}

function renderGeneralTab(el, meta) {
  const c = SETTINGS.company || {}, t = SETTINGS.tax_currency || {}, loc = SETTINGS.localization || {};
  const user = currentUser || {};
  el.innerHTML = `
    <div class="set-grid-2">
      ${setSection('Profil Perusahaan', 'Informasi ini tampil pada kop/identitas dokumen (PR/RFQ/PO/GRN) dan komunikasi resmi.', `
        <form id="companyForm"><div class="f-grid">
          ${field('comp_name', 'Nama Perusahaan / Entitas', { required: true, value: c.name, full: true })}
          ${field('comp_legal_name', 'Nama Legal (opsional)', { value: c.legal_name || '', full: true })}
          ${field('comp_address', 'Alamat Lengkap', { type: 'textarea', value: c.address, full: true })}
          ${field('comp_city', 'Kota / Provinsi', { value: c.city || '' })}
          ${field('comp_npwp', 'NPWP Perusahaan', { value: c.npwp })}
          ${field('comp_email', 'Email Resmi', { type: 'email', value: c.email })}
          ${field('comp_phone', 'Telepon', { value: c.phone })}
          ${field('comp_website', 'Website', { value: c.website || '' })}
          ${field('comp_logo_text', 'Logo (Teks/Inisial)', { value: c.logo_text, help: 'Teks/inisial fallback untuk badge aplikasi (sidebar/login). Contoh: CIN, ABC.' })}
          <div class="f-field full">
            <label>Logo Gambar (Upload)</label>
            <div class="logo-upload-row">
              <div class="logo-preview-box">${c.logo_path ? `<img src="/api/settings/company/logo-file?token=${encodeURIComponent(token||'')}" alt="Logo" class="logo-preview-img">` : `<div class="logo-preview-fallback">${esc((c.logo_text||'CIN').slice(0,5) || 'CIN')}</div>`}</div>
              <div class="logo-upload-actions">
                <input type="file" id="companyLogoFile" accept=".png,.jpg,.jpeg,.webp,.svg">
                <div class="flex mt8">
                  <button type="button" class="btn btn-ghost btn-sm" data-action="upload-company-logo">Upload Logo</button>
                  ${c.logo_path ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete-company-logo">Hapus Logo</button>` : ''}
                </div>
                <div class="help">PNG/JPG/WEBP/SVG, maks 2MB. Jika ada logo gambar, logo akan dipakai di sidebar/login.</div>
              </div>
            </div>
          </div>
        </div><div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan Profil Perusahaan</button></div></form>
      `)}
      ${setSection('Lokal & Pajak Default', 'Pengaturan default untuk mata uang, pajak, dan format regional.', `
        <form id="localeForm"><div class="f-grid">
          ${field('currency_symbol', 'Simbol Mata Uang', { value: t.currency_symbol || 'Rp' })}
          ${field('currency_code', 'Kode Mata Uang', { value: t.currency || loc.currency || 'IDR' })}
          ${field('ppn_percent', 'PPN Default (%)', { type: 'number', value: t.ppn_percent ?? 11 })}
          ${field('timezone', 'Timezone', { value: loc.timezone || 'Asia/Jakarta' })}
          ${field('date_format', 'Format Tanggal', { type: 'select', value: loc.date_format || 'DD/MM/YYYY', options: ['DD/MM/YYYY','YYYY-MM-DD','DD MMM YYYY'].map(v=>({value:v,label:v})) })}
          ${field('number_format', 'Format Angka', { type: 'select', value: loc.number_format || 'id-ID', options: [{value:'id-ID',label:'Indonesia (1.234,56)'},{value:'en-US',label:'US (1,234.56)'}] })}
        </div><div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan Lokal & Pajak</button></div></form>
      `)}
    </div>
    ${setSection('Informasi Sistem', 'Ringkasan environment aplikasi (read-only).', `
      <div class="table-wrap"><table class="data"><tbody>
        <tr><th style="width:240px">Nama Aplikasi</th><td>${esc(c.name || 'Procurement System')}</td></tr>
        <tr><th>Mode Aplikasi</th><td>Laravel 13 + Vite SPA (vanilla JS)</td></tr>
        <tr><th>Base URL</th><td>${esc(window.location.origin)}</td></tr>
        <tr><th>API Health</th><td>${meta?.ok ? '<span class="pill green">OK</span>' : '<span class="pill red">Tidak terjangkau</span>'} <span class="muted small">${esc((meta?.time||'').replace('T',' ').slice(0,19))}</span></td></tr>
        <tr><th>Timezone Browser</th><td>${esc(Intl.DateTimeFormat().resolvedOptions().timeZone || '-')}</td></tr>
        <tr><th>Login Saat Ini</th><td>${esc(user.name || '-')} <span class="muted">(${esc(user.role || '-')})</span></td></tr>
        <tr><th>Database</th><td>SQLite (lokal, dikonfigurasi via .env server)</td></tr>
      </tbody></table></div>
      <div class="small muted mt8">Pengaturan teknis server (APP_URL, DB, JWT_SECRET, dsb.) dikelola melalui file <code>.env</code> di server.</div>
    `)}
  `;
  $('#companyForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('company', { ...(SETTINGS.company||{}), name: d.comp_name, legal_name: d.comp_legal_name, address: d.comp_address, city: d.comp_city, npwp: d.comp_npwp, logo_text: d.comp_logo_text, email: d.comp_email, phone: d.comp_phone, website: d.comp_website });
    toast('Profil perusahaan tersimpan', 'success'); renderPengaturan();
  });
  $('#localeForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('tax_currency', { ppn_percent: Number(d.ppn_percent || 11), currency_symbol: d.currency_symbol || 'Rp', currency: d.currency_code || 'IDR' });
    await saveSetting('localization', { timezone: d.timezone || 'Asia/Jakarta', date_format: d.date_format || 'DD/MM/YYYY', number_format: d.number_format || 'id-ID', currency: d.currency_code || 'IDR' });
    toast('Pengaturan lokal & pajak tersimpan', 'success');
  });
}

function renderNumberingTab(el) {
  const n = SETTINGS.numbering || {};
  const rows = [
    ['pr', 'Purchase Request (PR)', n.pr || 'PR/{YYYY}/{MM}/{0001}'],
    ['rfq', 'Request for Quotation (RFQ)', n.rfq || 'RFQ/{YYYY}/{MM}/{0001}'],
    ['po', 'Purchase Order (PO)', n.po || 'PO/{YYYY}/{MM}/{0001}'],
    ['grn', 'Goods Receipt (GRN)', n.grn || 'GRN/{YYYY}/{MM}/{0001}'],
    ['vendor', 'Kode Vendor', n.vendor || 'VND-{0001}'],
  ];
  const preview = (fmt) => fmt.replace('{YYYY}','2026').replace('{YY}','26').replace('{MM}','12').replace('{DD}','17').replace('{0001}','0001').replace('{00001}','00001');
  el.innerHTML = `
    ${setSection('Format Penomoran Dokumen', 'Atur pola nomor dokumen otomatis. Gunakan placeholder: <code>{YYYY}</code> tahun, <code>{MM}</code> bulan, <code>{DD}</code> tanggal, <code>{0001}</code> nomor urut.', `
      <form id="numberingForm">
        <div class="table-wrap"><table class="data"><thead><tr><th>Dokumen</th><th>Format</th><th>Preview</th></tr></thead><tbody>
          ${rows.map(([k,label,val]) => `<tr>
            <td class="bold">${esc(label)}</td>
            <td style="min-width:260px"><input class="f-control" name="num_${k}" value="${esc(val)}" data-num-input="${k}"></td>
            <td><code data-num-preview="${k}">${esc(preview(val))}</code></td>
          </tr>`).join('')}
        </tbody></table></div>
        <div class="alert-row info mt12"><span>ℹ</span><div>Perubahan format berlaku untuk nomor <strong>baru</strong>. Nomor dokumen yang sudah terbit tidak berubah (audit trail aman).</div></div>
        <div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan Penomoran</button></div>
      </form>
    `)}
  `;
  $$('#numberingForm [data-num-input]').forEach(inp => inp.addEventListener('input', () => {
    const p = $(`#numberingForm [data-num-preview="${inp.dataset.numInput}"]`); if (p) p.textContent = preview(inp.value);
  }));
  $('#numberingForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('numbering', { pr: d.num_pr, rfq: d.num_rfq, po: d.num_po, grn: d.num_grn, vendor: d.num_vendor });
    toast('Format penomoran tersimpan', 'success');
  });
}

function renderApprovalTab(el) {
  const a = SETTINGS.approval || {};
  el.innerHTML = `
    <div class="set-grid-2">
      ${setSection('Matriks Approval Purchase Order', 'Kontrol batas wewenang persetujuan PO berdasarkan nilai.', `
        <form id="approvalForm"><div class="f-grid">
          ${field('manager_limit', 'Batas Approval Manager (Rp)', { type: 'number', value: a.manager_limit ?? 50000000, help: 'PO ≤ nilai ini: cukup disetujui Manager.' })}
          ${field('director_limit', 'Ambang Eskalasi Direksi (Rp)', { type: 'number', value: a.director_limit ?? 500000000, help: 'PO di atas batas manager diteruskan ke Direksi (berjenjang).' })}
          ${field('sla_hours', 'SLA Approval (jam)', { type: 'number', value: a.sla_hours ?? 24, help: 'Target waktu respons approval (untuk monitoring).' })}
          ${field('grn_tolerance_percent', 'Toleransi Qty Penerimaan GRN (%)', { type: 'number', value: a.grn_tolerance_percent ?? 0, help: '0 = qty terima tidak boleh melebihi sisa PO.' })}
        </div><div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan Approval & Toleransi</button></div></form>
      `)}
      ${setSection('Kebijakan Workflow (Aktif)', 'Ringkasan aturan proses yang diberlakukan sistem.', `
        <div class="policy-list">
          <div class="policy-item"><span class="pill green">Aktif</span><div><strong>PR: Requester membuat, Manager Departemen menyetujui</strong><div class="small muted">PR dibuat oleh user departemen (Requester), lalu direview/approve/reject oleh Manager Departemen. Purchasing memonitor PR.</div></div></div>
          <div class="policy-item"><span class="pill green">Aktif</span><div><strong>Self-approval diblokir</strong><div class="small muted">Pemohon tidak dapat menyetujui PR miliknya sendiri (kecuali SUPER_ADMIN).</div></div></div>
          <div class="policy-item"><span class="pill green">Aktif</span><div><strong>PO berjenjang sesuai nilai</strong><div class="small muted">PO di atas batas Manager butuh persetujuan Direksi.</div></div></div>
          <div class="policy-item"><span class="pill green">Aktif</span><div><strong>GRN wajib bukti penerimaan</strong><div class="small muted">Penerimaan barang/jasa mewajibkan lampiran bukti (surat jalan/BAST/foto).</div></div></div>
          <div class="policy-item"><span class="pill blue">Terkontrol</span><div><strong>Audit log & notifikasi status</strong><div class="small muted">Perubahan status utama dicatat di audit log dan notifikasi in-app.</div></div></div>
        </div>
      `)}
    </div>
  `;
  $('#approvalForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('approval', { manager_limit: Number(d.manager_limit), director_limit: Number(d.director_limit), sla_hours: Number(d.sla_hours), grn_tolerance_percent: Number(d.grn_tolerance_percent || 0) });
    toast('Konfigurasi approval tersimpan', 'success');
  });
}

function renderProcurementTab(el) {
  const p = SETTINGS.procurement || {};
  const t = SETTINGS.tax_currency || {};
  el.innerHTML = `
    <div class="set-grid-2">
      ${setSection('Default Pengadaan & PO', 'Nilai default yang membantu pengguna saat membuat RFQ/PO.', `
        <form id="procForm"><div class="f-grid">
          ${field('default_payment_terms', 'Termin Pembayaran Default', { value: p.default_payment_terms || 'TOP 30 hari setelah invoice diterima', full: true })}
          ${field('default_delivery_terms', 'Ketentuan Pengiriman / Incoterms', { value: p.default_delivery_terms || 'DAP - Dikirim ke gudang pemesan' })}
          ${field('default_rfq_validity_days', 'Masa Berlaku RFQ (hari)', { type: 'number', value: p.default_rfq_validity_days ?? 14 })}
          ${field('default_po_notes', 'Catatan Default PO', { type: 'textarea', value: p.default_po_notes || 'Harga sudah termasuk pajak sesuai ketentuan. Barang/jasa harus sesuai spesifikasi PO.', full: true })}
          ${field('default_pr_notes', 'Catatan/Ketentuan PR', { type: 'textarea', value: p.default_pr_notes || 'Lampirkan KAK/spesifikasi untuk pengadaan jasa/pekerjaan.', full: true })}
        </div><div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan Default Pengadaan</button></div></form>
      `)}
      ${setSection('Kontrol Dokumen & Kepatuhan', 'Pengaturan operasional untuk proses pengadaan.', `
        <form id="controlForm"><div class="f-grid">
          ${field('require_kak_jasa', 'Wajib lampiran KAK untuk Jasa/Pekerjaan', { type: 'checkbox', value: (p.require_kak_jasa ?? 1) ? 1 : '' })}
          ${field('require_grn_attachment', 'Wajib bukti foto/dokumen saat GRN', { type: 'checkbox', value: (p.require_grn_attachment ?? 1) ? 1 : '' })}
          ${field('allow_partial_grn', 'Izinkan penerimaan parsial (GRN partial)', { type: 'checkbox', value: (p.allow_partial_grn ?? 1) ? 1 : '' })}
          ${field('vendor_must_be_active', 'Vendor harus berstatus Aktif untuk RFQ/PO', { type: 'checkbox', value: (p.vendor_must_be_active ?? 1) ? 1 : '' })}
        </div>
        <div class="small muted mt8">Catatan: beberapa kontrol sudah diberlakukan sebagai aturan sistem (hard rule) untuk keamanan proses.</div>
        <div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan Kontrol</button></div></form>
      `)}
    </div>
  `;
  $('#procForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('procurement', { ...(SETTINGS.procurement||{}), default_payment_terms: d.default_payment_terms, default_delivery_terms: d.default_delivery_terms, default_rfq_validity_days: Number(d.default_rfq_validity_days || 14), default_po_notes: d.default_po_notes, default_pr_notes: d.default_pr_notes });
    toast('Default pengadaan tersimpan', 'success');
  });
  $('#controlForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    const prev = SETTINGS.procurement || {};
    await saveSetting('procurement', { ...prev, require_kak_jasa: d.require_kak_jasa ? 1 : 0, require_grn_attachment: d.require_grn_attachment ? 1 : 0, allow_partial_grn: d.allow_partial_grn ? 1 : 0, vendor_must_be_active: d.vendor_must_be_active ? 1 : 0 });
    toast('Kontrol pengadaan tersimpan', 'success');
  });
}

async function renderUsersTab(el) {
  const [users, depts] = await Promise.all([api('/users'), fetchAll('/departments/all').catch(() => [])]);
  window._depts = depts;
  const usersPaged = clientPage(users, '/users');
  el.innerHTML = `
    ${setSection('Manajemen Pengguna', 'Kelola akun, role, jabatan, dan status aktif pengguna sistem.', `<button class="btn btn-primary btn-sm" data-action="user-add">+ Tambah Pengguna</button>`)}
    <div class="card mb0"><div class="table-wrap"><table class="data"><thead><tr><th>Nama</th><th>Email</th><th>Role</th><th>Jabatan</th><th>Unit Kerja</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
    ${usersPaged.rows.map(u => `<tr><td class="bold">${esc(u.name)}</td><td>${esc(u.email)}</td><td>${pill(u.role === 'SUPER_ADMIN' ? 'Menunggu Persetujuan Direksi' : 'Dalam Proses RFQ', ROLE_LABELS[u.role] || u.role)}</td><td>${esc(u.position || '-')}</td>
      <td>${esc(u.dept_name || '-')}</td><td>${u.is_active ? pill('Aktif') : pill('Non-Aktif')}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-action="user-edit" data-id="${u.id}">Ubah</button>
      <button class="btn btn-ghost btn-sm" data-action="user-reset" data-id="${u.id}">Reset Password</button>
      <button class="btn btn-ghost btn-sm" data-action="user-toggle" data-id="${u.id}" data-active="${u.is_active}">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
      ${u.id !== (currentUser && currentUser.id) ? `<button class="btn btn-danger btn-sm" data-action="user-delete" data-id="${u.id}">Hapus</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div>${pagerHtml(usersPaged.list, '/users')}</div>
    <div class="card mt16"><h3>Matriks Hak Akses (RBAC) — divalidasi di backend (API level)</h3>
      <div class="f-field" style="max-width:320px"><label>Role</label><select id="rbacRole">
        ${Object.keys(SETTINGS.permissions || {}).filter(r => r !== 'SUPER_ADMIN').map(r => `<option value="${r}">${esc(ROLE_LABELS[r] || r)} (${r})</option>`).join('')}</select></div>
      <div id="rbacMatrix" class="mt8"></div>
      <div class="flex mt8"><button class="btn btn-primary btn-sm" data-action="rbac-save">Simpan Matriks RBAC</button>
      <span class="muted small">Super Admin selalu memiliki akses penuh dan tidak dapat dibatasi.</span></div></div>`;
  const renderMatrix = () => renderRbacMatrix($('#rbacRole').value);
  $('#rbacRole').addEventListener('change', renderMatrix); renderMatrix();
  el._users = users;
}
function getRbacModules(role) {
  const known = new Map(RBAC_MODULES.map(([k,l])=>[k,l]));
  const roleMatrix = (SETTINGS.permissions && SETTINGS.permissions[role]) || {};
  Object.keys(roleMatrix).forEach((k) => { if (k !== '*' && !known.has(k)) known.set(k, k.replace(/_/g,' ').replace(/\b\w/g, c=>c.toUpperCase())); });
  return Array.from(known.entries());
}
function renderRbacMatrix(role) {
  const matrix = (SETTINGS.permissions && SETTINGS.permissions[role]) || {};
  const modules = getRbacModules(role);
  $('#rbacMatrix').innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>Modul</th>${RBAC_ACTIONS.map(([, l]) => `<th class="num">${l}</th>`).join('')}</tr></thead><tbody>
    ${modules.map(([mod, label]) => `<tr><td class="bold">${esc(label)} <span class="muted small">(${mod})</span></td>
      ${RBAC_ACTIONS.map(([act]) => `<td class="num"><input type="checkbox" class="rbac-cell" data-mod="${mod}" data-act="${act}" ${matrix[mod] && matrix[mod][act] ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
}
async function saveRbac() {
  const role = $('#rbacRole').value;
  const matrix = { ...(SETTINGS.permissions || {}) };
  const existing = { ...((matrix[role] || {})) };
  const m = {};
  // preserve unknown keys (e.g. '*') and modules not rendered unexpectedly
  Object.keys(existing).forEach((k) => { if (k === '*') m[k] = existing[k]; });
  $$('.rbac-cell').forEach(cb => { if (cb.checked) { m[cb.dataset.mod] = m[cb.dataset.mod] || {}; m[cb.dataset.mod][cb.dataset.act] = 1; } });
  matrix[role] = m;
  await saveSetting('permissions', matrix);
  SETTINGS.permissions = matrix;
  toast(`Matriks RBAC untuk ${role} tersimpan (berlaku pada request API berikutnya)`, 'success');
}
function openUserForm(user = null) {
  const depts = window._depts || [];
  const u = user || {};
  openModal({
    title: user ? `Ubah Pengguna — ${u.name}` : 'Tambah Pengguna',
    body: `<div class="f-grid">
      ${field('name', 'Nama Lengkap', { required: true, value: u.name })}
      ${field('email', 'Email', { type: 'email', required: true, value: u.email })}
      ${field('phone', 'No. WhatsApp (untuk notifikasi approval)', { value: u.phone || '', placeholder: 'cth. 081234567890' })}
      ${user ? '' : field('password', 'Password Awal', { type: 'password', required: true })}
      ${field('role', 'Role', { type: 'select', value: u.role || 'REQUESTER', options: Object.entries(ROLE_LABELS).map(([v, l]) => ({ value: v, label: `${l} (${v})` })) })}
      ${field('position', 'Jabatan (tampil pada dokumen & TTD QR)', { value: u.position || '', placeholder: 'cth. Procurement Manager' })}
      ${field('dept_id', 'Unit Kerja', { type: 'select', placeholder: 'Tanpa unit', value: u.dept_id, options: depts.map(d => ({ value: d.id, label: d.name })) })}
      ${field('is_active', 'Akun Aktif', { type: 'checkbox', value: user ? u.is_active : 1 })}
      <div class="f-field full">
        <label>Avatar User</label>
        ${user ? `
          <div class="logo-upload-row">
            <div class="logo-preview-box" style="border-radius:999px">${u.avatar_path ? `<img src="/api/users/${u.id}/avatar-file?token=${encodeURIComponent(token||'')}" alt="Avatar" class="logo-preview-img" style="border-radius:999px">` : `<div class="logo-preview-fallback">${esc((u.name||'U').trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase() || 'U')}</div>`}</div>
            <div class="logo-upload-actions">
              <input type="file" id="userAvatarFile" accept=".png,.jpg,.jpeg,.webp">
              <div class="flex mt8">
                <button type="button" class="btn btn-ghost btn-sm" data-action="upload-user-avatar" data-id="${u.id}">Upload Avatar</button>
                ${u.avatar_path ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete-user-avatar" data-id="${u.id}">Hapus Avatar</button>` : ''}
              </div>
              <div class="help">PNG/JPG/WEBP, maks 2MB. Simpan perubahan data user dulu jika ada perubahan form.</div>
            </div>
          </div>` : `<div class="help">Simpan user dulu, lalu edit untuk upload avatar.</div>`}
      </div>
    </div>`,
    onSubmit: async (form) => {
      const data = collectForm(form); data.is_active = data.is_active ? 1 : 0;
      if (!data.dept_id) data.dept_id = null;
      if (user) await api(`/users/${user.id}`, { method: 'PUT', body: data });
      else await api('/users', { body: data });
      closeModal(); toast('Pengguna tersimpan', 'success'); renderPengaturan();
    },
  });
}

async function renderDocumentsSettingsTab(el) {
  const cfg = SETTINGS.expiry || { yellow_days: 60, notify_at: [60, 30, 7] };
  el.innerHTML = `
    <div class="card"><h3>Master Persyaratan Dokumen <span class="sub">(Wajib dipakai pada Laporan Kelengkapan)</span></h3>
      <div id="simpleDocWrap"></div></div>
    <div class="card"><h3>Ambang Kadaluarsa & Notifikasi Otomatis</h3>
      <form id="expiryForm"><div class="f-grid">
        ${field('yellow_days', 'Batas Kuning (hari sebelum kadaluarsa)', { type: 'number', value: cfg.yellow_days ?? 60, help: 'Merah = sudah lewat; Kuning = ≤ batas ini; Hijau = > batas ini.' })}
        <div class="f-field"><label>Notifikasi Email/In-app pada H-</label>
          <div class="flex">${[60, 30, 7].map(d => `<label class="f-check"><input type="checkbox" name="notify-${d}" value="${d}" ${(cfg.notify_at || []).includes(d) ? 'checked' : ''}> H-${d}</label>`).join('')}</div></div>
        ${field('cc_vendor_pic', 'CC ke Email PIC Vendor', { type: 'checkbox', value: cfg.cc_vendor_pic ? 1 : '' })}
      </div><div class="flex mt8"><button class="btn btn-primary btn-sm" type="submit">Simpan Pengaturan Kadaluarsa</button>
      <button class="btn btn-ghost btn-sm" type="button" data-action="expiry-run">▶ Jalankan Pengecekan Kadaluarsa Sekarang</button></div></form></div>`;
  await loadSimpleMaster($('#simpleDocWrap'), SIMPLE_MASTERS['doc-types']);
  $('#expiryForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const form = e.target;
    const notify_at = [60, 30, 7].filter(d => form[`notify-${d}`]?.checked);
    await saveSetting('expiry', { yellow_days: Number(form.yellow_days.value), notify_at, cc_vendor_pic: form.querySelector('[name=cc_vendor_pic]').checked });
    toast('Pengaturan kadaluarsa tersimpan', 'success');
  });
}
function renderCriteriaTab(el) {
  const crit = SETTINGS.evaluation_criteria || [];
  el.innerHTML = `<div class="card"><h3>Kriteria Evaluasi Vendor <span class="sub">(total bobot wajib = 100%)</span></h3>
    <form id="criteriaForm">
      <div id="critRows">${crit.map(c => critRowHtml(c)).join('')}</div>
      <p class="small muted mt8">Total bobot: <strong id="critTotal">0%</strong></p>
      <div class="flex mt8"><button type="button" class="btn btn-ghost btn-sm" data-action="crit-add">+ Tambah Kriteria</button>
      <button class="btn btn-primary btn-sm" type="submit">Simpan Kriteria</button></div>
    </form></div>`;
  const upd = () => { const total = $$('#critRows .crit-weight').reduce((s, i) => s + Number(i.value || 0), 0); $('#critTotal').textContent = total + '%'; $('#critTotal').style.color = total === 100 ? 'var(--green)' : 'var(--red)'; };
  $('#criteriaForm').addEventListener('input', upd); upd();
  $('#criteriaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rows = $$('#critRows .crit-row').map(r => ({ name: r.querySelector('.crit-name').value.trim(), weight: Number(r.querySelector('.crit-weight').value || 0) })).filter(c => c.name);
    await saveSetting('evaluation_criteria', rows);
    toast('Kriteria evaluasi tersimpan', 'success');
  });
}
function critRowHtml(c = {}) {
  return `<div class="flex crit-row" style="margin-bottom:8px">
    <input class="crit-name f-control" style="flex:1;min-width:220px" placeholder="Nama kriteria" value="${esc(c.name || '')}">
    <input class="crit-weight f-control" type="number" step="any" min="0" max="100" style="width:110px" placeholder="Bobot %" value="${c.weight ?? ''}">
    <button type="button" class="btn btn-ghost btn-sm" data-action="crit-remove">✕</button></div>`;
}
function renderSmtpTab(el) {
  const s = SETTINGS.smtp || {};
  el.innerHTML = `
    ${setSection('Konfigurasi SMTP', 'Dipakai untuk pengiriman undangan RFQ, PO ke vendor, dan pengingat dokumen. Jika host kosong, pengiriman dicatat sebagai antrean simulasi pada Audit Log.', `
      <form id="smtpForm"><div class="f-grid">
        ${field('smtp_host', 'Host SMTP', { value: s.host })}
        ${field('smtp_port', 'Port', { type: 'number', value: s.port || 587 })}
        ${field('smtp_user', 'Username', { value: s.user })}
        ${field('smtp_pass', 'Password', { type: 'password', value: s.pass || '', help: s.pass_set ? 'Password tersimpan (********) — isi baru untuk mengganti.' : '' })}
        ${field('from_name', 'Nama Pengirim', { value: s.from_name || 'Procurement System' })}
        ${field('from_email', 'Email Pengirim', { type: 'email', value: s.from_email || '' })}
        ${field('smtp_encryption', 'Enkripsi', { type: 'select', value: s.encryption || (s.use_tls === false ? 'none' : 'tls'), options: [{value:'tls',label:'TLS (disarankan)'},{value:'ssl',label:'SSL'},{value:'none',label:'Tanpa enkripsi'}] })}
      </div><div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan SMTP</button></div></form>
    `)}
    ${setSection('Ringkasan Notifikasi', 'Event yang menghasilkan notifikasi/audit sistem.', `
      <div class="policy-list">
        <div class="policy-item"><span class="pill blue">In-App</span><div><strong>Status PR/PO/RFQ</strong><div class="small muted">Notifikasi ke user terkait saat submit, approval, reject, dan pengiriman PO.</div></div></div>
        <div class="policy-item"><span class="pill blue">In-App</span><div><strong>Dokumen vendor kadaluarsa</strong><div class="small muted">Peringatan H-60/H-30/H-7 sesuai pengaturan kadaluarsa.</div></div></div>
        <div class="policy-item"><span class="pill gray">Email</span><div><strong>RFQ / PO ke vendor</strong><div class="small muted">Menggunakan SMTP di atas (atau mode simulasi bila SMTP belum diisi).</div></div></div>
      </div>
    `)}
  `;
  $('#smtpForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('smtp', { host: d.smtp_host, port: Number(d.smtp_port || 587), user: d.smtp_user, pass: d.smtp_pass, from_name: d.from_name, from_email: d.from_email, use_tls: d.smtp_encryption !== 'none', encryption: d.smtp_encryption || 'tls' });
    toast('Konfigurasi SMTP tersimpan', 'success');
  });
}

function renderWhatsappTab(el) {
  const w = SETTINGS.whatsapp || {};
  el.innerHTML = `
    ${setSection('Konfigurasi WhatsApp Notifikasi', 'Otomatis kirim notifikasi WhatsApp saat ada transaksi yang membutuhkan persetujuan/proses (PR/PO/MR). Gunakan provider gateway WhatsApp (default: Fonnte).', `
      <form id="waForm"><div class="f-grid">
        ${field('wa_enabled', 'Aktifkan Notifikasi WhatsApp', { type:'checkbox', value: w.enabled ? 1 : 0 })}
        ${field('wa_provider', 'Provider', { type:'select', value: w.provider || 'fonnte', options:[{value:'fonnte',label:'Fonnte'},{value:'webhook',label:'Webhook/Generic'}] })}
        ${field('wa_api_url', 'API URL', { value: w.api_url || 'https://api.fonnte.com/send', placeholder:'https://api.fonnte.com/send' })}
        ${field('wa_token', 'Token API', { type:'password', value: w.token || '', help: w.token_set ? 'Token tersimpan (********) — isi baru untuk mengganti.' : 'Isi token API WhatsApp gateway.' })}
        ${field('wa_country_code', 'Kode Negara (default)', { value: w.country_code || '62', placeholder:'62' })}
        <div class="f-field full">
          <label>Catatan</label>
          <div class="help">Nomor tujuan diambil dari field <strong>No. WhatsApp</strong> pada user dengan role penerima (Manager/Warehouse/Direksi). Pastikan nomor user approver sudah diisi. Contoh format: 0812xxxx / 62812xxxx.</div>
        </div>
      </div><div class="flex mt12"><button class="btn btn-primary btn-sm" type="submit">Simpan WhatsApp</button></div></form>
    `)}
    ${setSection('Trigger Otomatis', 'Event yang akan mengirim WhatsApp.', `
      <div class="policy-list">
        <div class="policy-item"><span class="pill blue">PR</span><div><strong>PR diajukan / menunggu persetujuan</strong><div class="small muted">Kirim WA ke role <strong>MANAGER</strong>.</div></div></div>
        <div class="policy-item"><span class="pill blue">PO</span><div><strong>PO diajukan / menunggu persetujuan Manager</strong><div class="small muted">Kirim WA ke role <strong>MANAGER</strong>.</div></div></div>
        <div class="policy-item"><span class="pill warn">PO</span><div><strong>PO eskalasi ke Direksi</strong><div class="small muted">Kirim WA ke role <strong>DIRECTION</strong>.</div></div></div>
        <div class="policy-item"><span class="pill green">MR</span><div><strong>Material Request diajukan</strong><div class="small muted">Kirim WA ke role <strong>WAREHOUSE</strong> dan <strong>MANAGER</strong>.</div></div></div>
      </div>
    `)}
  `;
  $('#waForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const d = collectForm(e.target);
    await saveSetting('whatsapp', {
      enabled: !!d.wa_enabled,
      provider: d.wa_provider || 'fonnte',
      api_url: d.wa_api_url || 'https://api.fonnte.com/send',
      token: d.wa_token || '',
      country_code: d.wa_country_code || '62',
    });
    toast('Konfigurasi WhatsApp tersimpan', 'success');
  });
}
async function renderSystemTab(el) {
  const logs = await api('/system-changelogs').catch(()=>({data:[]}));
  const rows = logs.data || [];
  const canManage = (currentUser && currentUser.role === 'SUPER_ADMIN');
  const typePill = (t) => ({major:'danger',minor:'warn',patch:'info'}[t]||'gray');
  const catPill = (c) => ({update:'blue',bugfix:'danger',improvement:'green',security:'warn',other:'gray'}[c]||'gray');
  const catLabel = (c) => ({update:'Update',bugfix:'Bug Fix',improvement:'Improvement',security:'Security',other:'Other'}[c]||c||'-');

  el.innerHTML = `
    ${setSection('Workflow System (Visual)', 'Alur proses procurement end-to-end beserta peran yang bertanggung jawab.', ``)}
    <div class="card wf-card">
      <div class="wf-flow">
        <div class="wf-step">
          <div class="wf-icon">📝</div>
          <div class="wf-title">1. Purchase Request (PR)</div>
          <div class="wf-desc">User/Requester membuat PR, melengkapi item & lampiran KAK.</div>
          <div class="wf-role">Requester / Unit Kerja</div>
        </div>
        <div class="wf-arrow">➜</div>
        <div class="wf-step">
          <div class="wf-icon">✅</div>
          <div class="wf-title">2. Review & Approval PR</div>
          <div class="wf-desc">Manager Departemen review per item, approve/reject. Purchasing memonitor.</div>
          <div class="wf-role">Manager Departemen</div>
        </div>
        <div class="wf-arrow">➜</div>
        <div class="wf-step">
          <div class="wf-icon">⚖️</div>
          <div class="wf-title">3. RFQ & Penawaran</div>
          <div class="wf-desc">Purchasing kirim RFQ ke vendor, kumpulkan penawaran, bandingkan & pilih pemenang.</div>
          <div class="wf-role">Purchasing / Buyer</div>
        </div>
        <div class="wf-arrow">➜</div>
        <div class="wf-step">
          <div class="wf-icon">🧾</div>
          <div class="wf-title">4. Purchase Order (PO)</div>
          <div class="wf-desc">PO dibuat dari RFQ/pemenang, diajukan approval sesuai limit, lalu dikirim ke vendor.</div>
          <div class="wf-role">Buyer + Manager/Direksi</div>
        </div>
        <div class="wf-arrow">➜</div>
        <div class="wf-step">
          <div class="wf-icon">📦</div>
          <div class="wf-title">5. GRN / Penerimaan</div>
          <div class="wf-desc">Gudang menerima barang/jasa, upload bukti, cek qty/kondisi. Status PO bisa selesai.</div>
          <div class="wf-role">Gudang / Warehouse</div>
        </div>
        <div class="wf-arrow">➜</div>
        <div class="wf-step">
          <div class="wf-icon">⭐</div>
          <div class="wf-title">6. Evaluasi Vendor</div>
          <div class="wf-desc">Purchasing menilai performa vendor untuk histori & keputusan pengadaan berikutnya.</div>
          <div class="wf-role">Purchasing / Buyer</div>
        </div>
      </div>
      <div class="wf-legend">
        <span class="pill info">PR → RFQ → PO → GRN → Evaluasi</span>
        <span class="pill gray">Audit log tercatat otomatis</span>
        <span class="pill green">Notifikasi status otomatis</span>
      </div>
    </div>

    <div class="card mt16">
      <div class="set-card-head">
        <div>
          <h3 class="mb0">System Changelogs</h3>
          <div class="small muted mt4">Riwayat perubahan sistem (update, bug fix, improvement, security). ${canManage ? 'Super Admin dapat menambah catatan perubahan.' : ''}</div>
        </div>
        ${canManage ? `<button class="btn btn-primary btn-sm" data-action="changelog-create">+ Changelog Created</button>` : ''}
      </div>
      <div class="changelog-filters flex mb12">
        <select id="clTypeFilter" class="f-control" style="max-width:180px"><option value="">Semua Tipe</option><option value="major">Major</option><option value="minor">Minor</option><option value="patch">Patch</option></select>
        <select id="clCatFilter" class="f-control" style="max-width:200px"><option value="">Semua Kategori</option><option value="update">Update</option><option value="bugfix">Bug Fix</option><option value="improvement">Improvement</option><option value="security">Security</option><option value="other">Other</option></select>
        <button class="btn btn-ghost btn-sm" data-action="changelog-refresh">Refresh</button>
      </div>
      <div id="changelogList">
        ${rows.length ? rows.map(r => `
          <div class="changelog-item" data-cl-type="${esc(r.type||'')}" data-cl-cat="${esc(r.category||'')}">
            <div class="changelog-head">
              <div class="changelog-title-wrap">
                <span class="pill ${typePill(r.type)}">${esc((r.type||'').toUpperCase())}</span>
                <span class="pill ${catPill(r.category)}">${esc(catLabel(r.category))}</span>
                ${r.version ? `<span class="pill gray">v${esc(r.version)}</span>` : ''}
                <strong class="changelog-title">${esc(r.title || '-')}</strong>
              </div>
              <div class="changelog-meta">
                <span class="small muted">${tgl(r.created_at)} ${r.created_by_name ? '• '+esc(r.created_by_name) : ''}</span>
                ${canManage ? `<button class="btn btn-ghost btn-sm" data-action="changelog-delete" data-id="${r.id}">Hapus</button>` : ''}
              </div>
            </div>
            ${r.summary ? `<div class="changelog-summary">${esc(r.summary)}</div>` : ''}
            ${(r.changes && r.changes.length) ? `<ul class="changelog-points">${r.changes.map(c=>`<li>${esc(c)}</li>`).join('')}</ul>` : ''}
          </div>`).join('') : `<div class="empty">Belum ada changelog. ${canManage ? 'Klik <strong>+ Changelog Created</strong> untuk menambah catatan perubahan.' : ''}</div>`}
      </div>
    </div>`;

  const applyClFilter = () => {
    const tf = $('#clTypeFilter')?.value || '';
    const cf = $('#clCatFilter')?.value || '';
    $$('#changelogList .changelog-item').forEach(it => {
      const ok = (!tf || it.dataset.clType === tf) && (!cf || it.dataset.clCat === cf);
      it.style.display = ok ? '' : 'none';
    });
  };
  $('#clTypeFilter')?.addEventListener('change', applyClFilter);
  $('#clCatFilter')?.addEventListener('change', applyClFilter);
}

async function renderAuditTab(el) {
  const key = '/audit-logs';
  const list = await fetchList('/audit-logs', getParams(key, { q: routeParams.auditQ || '' }));
  setListState(key, list);
  el.innerHTML = `<div class="card mb0"><div class="toolbar"><h3 class="mb0">Audit Log / Riwayat Aktivitas</h3>
    <div class="filters"><input data-auditq placeholder="Cari user/aksi/entitas…" value="${esc(routeParams.auditQ || '')}" style="min-width:220px">
    <button class="btn btn-ghost btn-sm" data-action="audit-search">Cari</button></div></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Waktu</th><th>User</th><th>Role</th><th>Aksi</th><th>Entitas</th><th>ID</th><th>IP</th><th>Nilai Lama → Baru</th></tr></thead><tbody>
    ${list.data.map(a => `<tr><td class="small">${esc((a.created_at || '').replace('T', ' ').slice(0, 19))}</td><td>${esc(a.user_name || '-')}</td><td class="small">${esc(a.role || '-')}</td>
      <td><span class="pill blue">${esc(a.action)}</span></td><td>${esc(a.entity || '-')}</td><td>${a.entity_id ?? '-'}</td><td class="small">${esc(a.ip || '-')}</td>
      <td class="small muted" style="max-width:340px;word-break:break-word">${a.old_value ? esc(JSON.stringify(a.old_value).slice(0, 140)) : '∅'} → ${a.new_value ? esc(JSON.stringify(a.new_value).slice(0, 140)) : '∅'}</td></tr>`).join('') || '<tr><td colspan="99"><div class="empty">Belum ada aktivitas tercatat</div></td></tr>'}
    </tbody></table></div>${pagerHtml(list, key)}</div>`;
}
/* ================= ACTION DISPATCHER ================= */
function cfgByEndpoint(ep) { return Object.values(SIMPLE_MASTERS).find(c => c.endpoint === ep); }
async function rerenderCurrent() {
  closeModal();
  if (route === 'master') await renderMaster();
  else if (route === 'pengaturan') await renderPengaturan();
  else if (route === 'dokumen') await renderDokumen();
  else navigate(route);
}
document.addEventListener('change', async (e) => {
  const sel = e.target.closest?.('[data-pagesize]');
  if (!sel) return;
  setPageSize(sel.dataset.pagesize, sel.value);
  try { await rerenderCurrent(); } catch (err) { toast(err.message || String(err), 'error'); }
});
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action, id = el.dataset.id ? Number(el.dataset.id) : null;
  try {
    switch (a) {
      case 'dash-refresh': await renderDashboard(); toast('Dashboard diperbarui', 'success'); break;
      case 'dash-nav': if (el.dataset.nav) navigate(el.dataset.nav); break;
      case 'page-prev': { const k = el.dataset.key; listState[k].page = Math.max(1, (listState[k]?.page || 1) - 1); await rerenderCurrent(); break; }
      case 'page-next': { const k = el.dataset.key; listState[k].page = (listState[k]?.page || 1) + 1; await rerenderCurrent(); break; }
      // --- Simple master ---
      case 'simple-search': { const cfg = cfgByEndpoint(el.dataset.endpoint); const wrap = document.querySelector(`[data-simple-for="${cfg.endpoint}"]`); if (wrap) { routeParams['simpleQ:' + cfg.endpoint] = wrap.querySelector('[data-q]')?.value || ''; listState[cfg.endpoint] = { page: 1, totalPages: 1 }; await loadSimpleMaster(wrap, cfg); } break; }
      case 'simple-add': await openSimpleMasterForm(cfgByEndpoint(el.dataset.endpoint)); break;
      case 'simple-edit': { const cfg = cfgByEndpoint(el.dataset.endpoint); const rows = await fetchAll(cfg.endpoint + '/all'); await openSimpleMasterForm(cfg, rows.find(r => r.id === id)); break; }
      case 'simple-delete': if (await confirmModal('Hapus data master ini secara permanen?')) { await api(`${el.dataset.endpoint}/${id}`, { method: 'DELETE' }); toast('Data terhapus', 'success'); rerenderCurrent(); } break;
      // --- Vendor/Item ---
      case 'vendor-search': routeParams.vendorQ = $('[data-q]')?.value || ''; routeParams.vendorStatus = $('[data-status]')?.value || ''; routeParams.vendorType = $('[data-type]')?.value || ''; renderMaster(); break;
      case 'vendor-add': await openVendorForm(); break;
      case 'vendor-edit': { const rows = await fetchAll('/vendors/all'); await openVendorForm(rows.find(v => v.id === id)); break; }
      case 'vendor-delete': if (await confirmModal('Hapus vendor ini? Dokumen vendor terkait ikut tidak tampil.')) { await api(`/vendors/${id}`, { method: 'DELETE' }); toast('Vendor terhapus', 'success'); renderMaster(); } break;
      case 'item-search': routeParams.itemQ = $('[data-q]')?.value || ''; routeParams.itemType = $('[data-type]')?.value || ''; routeParams.itemStatus = $('[data-status]')?.value || ''; routeParams.itemCategory = $('[data-category]')?.value || ''; renderMaster(); break;
      case 'item-add': await openItemForm(); break;
      case 'item-edit': { const r = await fetchList('/items', { limit: 100 }); await openItemForm(r.data.find(i => i.id === id)); break; }
      case 'item-delete': if (await confirmModal('Hapus item katalog ini secara permanen?')) { await api(`/items/${id}`, { method: 'DELETE' }); toast('Item terhapus', 'success'); renderMaster(); } break;
      // --- Dokumen ---
      case 'doc-search': routeParams.docQ = $('[data-dq]')?.value || ''; routeParams.docVendor = $('[data-dvendor]')?.value || ''; routeParams.docStatus = $('[data-dstatus]')?.value || ''; listState['/vendor-documents'] = { page: 1, totalPages: 1 }; keyLoadDocs(); break;
      case 'doc-add': openDocForm(); break;
      case 'doc-preview': await previewAuthed(`/api/vendor-documents/${id}/file`, 'Preview Dokumen Vendor'); break;
      case 'doc-download': { const d = (await fetchList('/vendor-documents', { limit: 100 })).data.find(x => x.id === id); await downloadAuthed(`/api/vendor-documents/${id}/file`, (d && d.file_name) || 'dokumen'); break; }
      case 'doc-edit': await openDocEdit(id); break;
      case 'doc-verify': await openVerifyDoc(id); break;
      case 'doc-delete': if (await confirmModal('Hapus dokumen vendor ini?')) { await api(`/vendor-documents/${id}`, { method: 'DELETE' }); toast('Dokumen terhapus', 'success'); renderDokumen(); } break;
      // --- PR ---
      case 'pr-search': routeParams.prQ = $('[data-prq]')?.value || ''; routeParams.prStatus = $('[data-prstatus]')?.value || ''; routeParams.prDept = $('[data-prdept]')?.value || ''; renderPR(); break;
      case 'pr-add': await openPRForm(); break;
      case 'pr-detail': await openPRDetail(id); break;
      case 'pr-edit': { const pr = await api(`/purchase-requests/${id}`); await openPRForm(pr); break; }
      case 'pr-submit': await api(`/purchase-requests/${id}/submit`, { method: 'POST', body: {} }); closeModal(); toast('PR diajukan — menunggu persetujuan', 'success'); renderPR(); break;
      case 'pr-approve': await api(`/purchase-requests/${id}/approve`, { method: 'POST', body: {} }); closeModal(); toast('PR disetujui', 'success'); renderPR(); break;
      case 'pr-reject': {
        openModal({
          title: 'Tolak PR',
          body: `<div class="f-grid">
            ${field('reason_select','Alasan Penolakan (wajib)',{type:'select',required:true, options:[
              {value:'Anggaran tidak tersedia',label:'Anggaran tidak tersedia'},
              {value:'Spesifikasi tidak jelas / belum lengkap',label:'Spesifikasi tidak jelas / belum lengkap'},
              {value:'Duplikasi dengan PR lain',label:'Duplikasi dengan PR lain'},
              {value:'Tidak sesuai kebutuhan / prioritas',label:'Tidak sesuai kebutuhan / prioritas'},
              {value:'Data vendor/item tidak sesuai',label:'Data vendor/item tidak sesuai'},
              {value:'Lainnya',label:'Lainnya (isi catatan)'},
            ]})}
            ${field('note','Catatan Manager (opsional / wajib jika Lainnya)',{type:'textarea',full:true,placeholder:'Tambahkan catatan penolakan...'})}
          </div>`,
          submitLabel:'Tolak PR',
          onSubmit: async (form) => {
            const d = collectForm(form);
            const reasonSel = d.reason_select || '';
            const note = (d.note || '').trim();
            if (!reasonSel) { toast('Pilih alasan penolakan', 'error'); return; }
            if (reasonSel === 'Lainnya' && !note) { toast('Catatan wajib diisi jika memilih Lainnya', 'error'); return; }
            const reason = reasonSel === 'Lainnya' ? note : (note ? `${reasonSel} — ${note}` : reasonSel);
            await api(`/purchase-requests/${id}/reject`, { method: 'POST', body: { reason } });
            closeModal(); toast('PR ditolak', 'success'); renderPR();
          }
        });
        break;
      }
      case 'pr-save-review': {
        const items = $$('.pr-review-item', $('#modalRoot')).map(t => ({ id: Number(t.dataset.itemId), review_note: t.value }));
        const review_note = $('#prReviewNote') ? $('#prReviewNote').value : '';
        await api(`/purchase-requests/${id}/review`, { method: 'POST', body: { review_note, items } });
        toast('Catatan review PR tersimpan', 'success');
        await openPRDetail(id);
        break;
      }
      case 'pr-po':
        toast('PO wajib dibuat dari RFQ (referensi PR & RFQ wajib).', 'warning');
        break;
      case 'pr-attachment': await downloadAuthed(`/api/purchase-requests/${id}/attachment`); break;
      case 'pr-preview': await previewDoc('pr', id); break;
      case 'pr-download': await downloadDoc('pr', id); break;
      case 'pr-delete': if (await confirmModal(`Hapus PR ini (${id})? Hanya PR Draft/Ditolak yang dapat dihapus.`)) { await api(`/purchase-requests/${id}`, { method: 'DELETE' }); closeModal(); toast('PR terhapus', 'success'); renderPR(); } break;
      // --- RFQ ---
      case 'rfq-search': routeParams.rfqQ = $('[data-rfq-q]')?.value || ''; routeParams.rfqStatus = $('[data-rfq-status]')?.value || ''; renderRFQ(); break;
      case 'rfq-add': await openRFQForm(); break;
      case 'rfq-open': routeParams.rfqId = id; renderRFQ(); break;
      case 'rfq-back': routeParams.rfqId = null; renderRFQ(); break;
      case 'rfq-send': { const r = await api(`/rfqs/${id}/send-invitations`, { method: 'POST', body: {} }); toast(r.note || 'Undangan RFQ diantrekan', 'success'); renderRFQDetail(id); break; }
      case 'rfq-close': if (await confirmModal('Tutup RFQ ini dari penawaran baru?')) { await api(`/rfqs/${id}/close`, { method: 'POST', body: {} }); toast('RFQ ditutup', 'success'); renderRFQDetail(id); } break;
      case 'rfq-compare': await renderComparison(id); break;
      case 'rfq-award': {
        const reason = $('#awardReason')?.value.trim();
        if (!reason) return toast('Alasan pemilihan pemenang wajib diisi', 'error');
        const mode = $('#awardMode')?.value;
        let awards = [];
        if (mode === 'split') awards = $$('.award-item-vendor').map(s => ({ rfq_item_id: Number(s.dataset.item), vendor_id: Number(s.value), reason }));
        else awards = [{ vendor_id: Number($('#awardWholeVendor').value), reason }];
        await api(`/rfqs/${id}/award`, { method: 'POST', body: { awards } });
        toast('Pemenang ditetapkan — RFQ selesai. Buat PO dari pemenang.', 'success');
        await renderRFQDetail(id); await renderComparison(id); break;
      }
      case 'rfq-create-po': { const created = await api('/purchase-orders/from-rfq', { method: 'POST', body: { rfq_id: id } }); toast(`PO dibuat: ${created.map(p => p.number).join(', ')}`, 'success'); routeParams.rfqId = null; navigate('po'); break; }
      case 'offer-file': await downloadAuthed(`/api/rfqs/${el.dataset.rfq}/offers/${el.dataset.offer}/file`); break;
      case 'rfq-edit': await openRFQEdit(id); break;
      case 'rfq-delete': if (await confirmModal('Hapus RFQ ini? PR terkait kembali berstatus Disetujui.')) { await api(`/rfqs/${id}`, { method: 'DELETE' }); routeParams.rfqId = null; toast('RFQ terhapus', 'success'); renderRFQ(); } break;
      case 'offer-delete': if (await confirmModal('Hapus penawaran vendor ini dari RFQ?')) { await api(`/rfqs/${el.dataset.rfq}/offers/${el.dataset.offer}`, { method: 'DELETE' }); toast('Penawaran terhapus', 'success'); renderRFQDetail(Number(el.dataset.rfq)); } break;
      // --- PO ---
      case 'po-search': routeParams.poQ = $('[data-poq]')?.value || ''; routeParams.poStatus = $('[data-postatus]')?.value || ''; renderPO(); break;
      case 'po-add': {
        const rfqs = await api('/rfqs?limit=100').catch(() => ({ data: [] }));
        const options = (rfqs.data || []).filter(r => ['Buka', 'Tutup', 'Selesai'].includes(r.status));
        if (!options.length) { toast('Belum ada RFQ. Buat RFQ dari PR terlebih dahulu (PO wajib PR & RFQ).', 'warning'); return; }
        openModal({
          title: 'Buat PO dari RFQ',
          body: `
            <div class="alert-row ok mb8"><span>ℹ</span><div>Pilih RFQ sebagai referensi PO. PR terkait RFQ akan otomatis dipilih dan dikunci sesuai RFQ.</div></div>
            ${field('rfq_pick', 'Pilih RFQ', { type: 'select', required: true, options: options.map(r => ({ value: r.id, label: `${r.number} — ${r.status}` })) })}
          `,
          submitLabel: 'Lanjutkan',
          onSubmit: async (form) => {
            const rfqId = Number(form.rfq_pick?.value || 0);
            if (!rfqId) { toast('Pilih RFQ terlebih dahulu', 'error'); return; }
            const rfq = await api(`/rfqs/${rfqId}`);
            closeModal();
            await openPOForm({ rfq_id: rfqId, rfq_number: rfq.number, pr_ids: (rfq.pr_ids || []).map(Number), pr_numbers: rfq.pr_numbers || [] });
          },
        });
        break;
      }
      case 'po-detail': await openPODetail(id); break;
      case 'po-edit': { const po = await api(`/purchase-orders/${id}`); await openPOForm({ po }); break; }
      case 'po-submit': await api(`/purchase-orders/${id}/submit`, { method: 'POST', body: {} }); closeModal(); toast('PO diajukan ke Procurement Manager', 'success'); renderPO(); break;
      case 'po-edit-qty': {
        const po = await api(`/purchase-orders/${id}`);
        openModal({
          title: `Ubah Qty PO — ${po.number}`,
          wide: true,
          body: `<p class="small muted mb8">Ubah qty item sebelum approval. Total PO akan dihitung ulang otomatis.</p>
            <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th class="num">Harga Satuan</th><th style="width:140px">Qty</th><th>Satuan</th></tr></thead><tbody>
              ${(po.items||[]).map(it => `<tr>
                <td>${esc(it.description||'-')}</td>
                <td class="num">${rp(it.unit_price)}</td>
                <td><input type="number" min="0.01" step="any" name="qty_${it.id}" value="${it.qty}" style="width:120px"></td>
                <td>${esc(it.uom||'')}</td>
              </tr>`).join('')}
            </tbody></table></div>`,
          submitLabel:'Simpan Qty',
          onSubmit: async (form) => {
            const items = (po.items||[]).map(it => ({ id: it.id, qty: Number(form.querySelector(`[name="qty_${it.id}"]`)?.value || 0) }));
            const r = await api(`/purchase-orders/${id}/update-items`, { method:'POST', body:{ items } });
            closeModal();
            toast('Qty PO diperbarui. Total dihitung ulang.', 'success');
            openPODetail(id);
          }
        });
        break;
      }
      case 'po-approve': { const note = await promptModal('Approve PO', 'Catatan persetujuan (wajib)', 'cth. Disetujui, silakan lanjut proses PO.'); if (!note) break; const r = await api(`/purchase-orders/${id}/approve`, { method: 'POST', body: { note } }); closeModal(); toast(`PO disetujui — status: ${r.status}`, 'success'); renderPO(); break; }
      case 'po-reject': { const reason = await promptModal('Reject PO', 'Alasan penolakan (wajib)', 'cth. Harga melebihi estimasi…'); if (reason) { await api(`/purchase-orders/${id}/reject`, { method: 'POST', body: { reason } }); toast('PO ditolak', 'success'); renderPO(); } break; }
      case 'po-revision': { const note = await promptModal('Minta Revisi PO', 'Catatan revisi untuk Staff Procurement', 'cth. Perbaiki ongkos kirim…'); if (note) { await api(`/purchase-orders/${id}/request-revision`, { method: 'POST', body: { note } }); toast('PO dikembalikan untuk revisi', 'success'); renderPO(); } break; }
      case 'po-send-vendor': { const r = await api(`/purchase-orders/${id}/send-to-vendor`, { method: 'POST', body: {} }); closeModal(); toast(r.email_note || 'PO dikirim ke vendor', 'success'); renderPO(); break; }
      case 'po-cancel': {
        const reason = await promptModal('Batalkan PO', 'Alasan pembatalan (wajib)', 'Contoh: vendor tidak dapat memenuhi jadwal / permintaan dibatalkan user');
        if (reason === null) break;
        if (!reason.trim()) { toast('Alasan pembatalan wajib diisi', 'error'); break; }
        await api(`/purchase-orders/${id}/cancel`, { method: 'POST', body: { reason: reason.trim() } });
        closeModal(); toast('PO dibatalkan', 'success'); renderPO();
        break;
      }
      case 'po-print': await printPO(id); break;
      case 'po-preview': await previewDoc('po', id); break;
      case 'po-download': await downloadDoc('po', id); break;
      case 'grn-preview': await previewDoc('grn', id); break;
      case 'grn-download': await downloadDoc('grn', id); break;
      case 'doc-download-now': $('#printArea').innerHTML = window._previewHtml || ''; window.print(); break;
      case 'modal-close': closeModal(); break;
      case 'po-delete': if (await confirmModal('Hapus PO Draft/Revisi ini secara permanen?')) { await api(`/purchase-orders/${id}`, { method: 'DELETE' }); closeModal(); toast('PO terhapus', 'success'); renderPO(); } break;
      case 'attachment-file': await downloadAuthed(`/api/attachments/${id}/file`); break;
      case 'grn-edit': await openGRNEdit(id); break;
      case 'grn-approve': {
        if (!(await confirmModal('Approve GRN ini? Stok akan masuk ke gudang alokasi dan status PO akan dihitung ulang otomatis.'))) break;
        const r = await api(`/goods-receipts/${id}/approve`, { method: 'POST', body: {} });
        toast(`GRN di-approve & Closed. Stok otomatis masuk gudang. Status PO: ${r.po_status_after || '-'}`, 'success');
        renderPenerimaan();
        break;
      }
      case 'grn-delete': if (await confirmModal('Hapus catatan penerimaan (GRN) ini? Quantity diterima & status PO akan dihitung ulang.')) { const r = await api(`/goods-receipts/${id}`, { method: 'DELETE' }); toast(`GRN terhapus — status PO kini: ${r.po_status_after}`, 'success'); renderPenerimaan(); } break;
      // --- Repeater ---
      case 'add-item-row': { const form = el.closest('form'); const body = (form && form.querySelector('.items-body')) || el.closest('tbody'); const mode = el.dataset.mode; const tpl = document.createElement('tbody'); tpl.innerHTML = itemRowHtml(mode); if (body && tpl.firstElementChild) body.appendChild(tpl.firstElementChild); if (form) { let grand = 0; $$('.item-row', form).forEach(r => grand += Number(r.querySelector('.item-qty')?.value || 0) * Number(r.querySelector('.item-price')?.value || 0)); const g = form.querySelector('.repeater-grand'); if (g) g.textContent = rp(grand); } break; }
      case 'remove-item-row': { const row = el.closest('.item-row'); const form = el.closest('form'); if (row) row.remove(); if (form) { let grand = 0; $$('.item-row', form).forEach(r => grand += Number(r.querySelector('.item-qty')?.value || 0) * Number(r.querySelector('.item-price')?.value || 0)); const g = form.querySelector('.repeater-grand'); if (g) g.textContent = rp(grand); } break; }
      // --- Evaluasi ---
      case 'eval-add': await openEvalForm(); break;
      case 'eval-edit': { const r = await fetchList('/evaluations', { limit: 100 }); await openEvalForm(r.data.find(x => x.id === id)); break; }
      case 'eval-delete': if (await confirmModal('Hapus hasil evaluasi vendor ini?')) { await api(`/evaluations/${id}`, { method: 'DELETE' }); toast('Evaluasi terhapus', 'success'); renderEvaluasi(); } break;
      // --- Laporan ---
      case 'report-select': {
        const key = el.dataset.key;
        if (!key) break;
        routeParams.reportKey = key;
        const input = $('#repKey'); if (input) input.value = key;
        $$('.report-item[data-action="report-select"]').forEach(btn => btn.classList.toggle('active', btn.dataset.key === key));
        const r = (REPORT_LIST || []).find(x => x.key === key);
        const title = $('#repActiveTitle'); if (title) title.textContent = r ? r.title : key;
        await loadReport();
        break;
      }
      case 'report-load': await loadReport(); break;
      case 'report-export-xlsx': await exportReport($('#repKey').value, 'xlsx'); break;
      case 'report-export-csv': await exportReport($('#repKey').value, 'csv'); break;
      case 'report-print': await printReport(); break;
      // --- Pengguna/RBAC/Settings ---
      case 'user-add': openUserForm(); break;
      case 'user-edit': { const users = await api('/users'); await openUserForm(users.find(u => u.id === id)); break; }
      case 'user-reset': { const pw = await promptModal('Reset Password Pengguna', 'Password baru', 'Minimal 8 karakter kuat'); if (pw) { await api(`/users/${id}/reset-password`, { method: 'POST', body: { password: pw } }); toast('Password berhasil direset', 'success'); } break; }
      case 'user-toggle': { const users = await api('/users'); const u = users.find(x => x.id === id); await api(`/users/${id}`, { method: 'PUT', body: { is_active: u.is_active ? 0 : 1 } }); toast('Status pengguna diubah', 'success'); renderPengaturan(); break; }
      case 'user-delete': {
        const users = await api('/users');
        const u = users.find(x => x.id === id);
        if (!u) { toast('Pengguna tidak ditemukan', 'error'); break; }
        if (!(await confirmModal(`Hapus pengguna ${u.name} (${u.email}) secara permanen?`))) break;
        await api(`/users/${id}`, { method: 'DELETE' });
        toast('Pengguna dihapus', 'success');
        renderPengaturan();
        break;
      }
      case 'rbac-save': await saveRbac(); break;
      case 'upload-company-logo': {
        const inp = document.getElementById('companyLogoFile');
        const f = inp && inp.files && inp.files[0];
        if (!f) { toast('Pilih file logo dulu', 'error'); break; }
        const fd = new FormData(); fd.append('logo', f);
        const r = await api('/settings/company/logo', { method: 'POST', form: fd });
        if (r.company) SETTINGS.company = r.company;
        applyBranding();
        toast('Logo berhasil diupload', 'success');
        renderPengaturan();
        break;
      }
      case 'delete-company-logo': {
        if (!(await confirmModal('Hapus logo gambar perusahaan?'))) break;
        await api('/settings/company/logo', { method: 'DELETE' });
        if (SETTINGS.company) { SETTINGS.company.logo_path = null; SETTINGS.company.logo_name = null; }
        applyBranding();
        toast('Logo dihapus', 'success');
        renderPengaturan();
        break;
      }
      case 'mr-search': routeParams.mrQ = $('[data-mrq]')?.value || ''; routeParams.mrStatus = $('[data-mrstatus]')?.value || ''; renderMR(); break;
      case 'mr-add': openMRForm(); break;
      case 'mr-detail': openMRDetail(id); break;
      case 'mr-preview': await previewDoc('mr', id); break;
      case 'mr-download': await downloadDoc('mr', id); break;
      case 'mr-edit': { const mr = await api(`/material-requests/${id}`); openMRForm(mr); break; }
      case 'mr-submit': { await api(`/material-requests/${id}/submit`, { method:'POST', body:{} }); closeModal(); toast('MR diajukan','success'); renderMR(); break; }
      case 'mr-delete': { if(!(await confirmModal('Hapus MR ini?'))) break; await api(`/material-requests/${id}`, { method:'DELETE' }); closeModal(); toast('MR dihapus','success'); renderMR(); break; }
      case 'mr-approve': { await api(`/material-requests/${id}/approve`, { method:'POST', body:{} }); closeModal(); toast('MR disetujui','success'); renderMR(); break; }
      case 'mr-reject': { const reason = await promptModal('Tolak MR','Alasan penolakan (wajib)','cth. Stok tidak tersedia'); if(!reason) break; await api(`/material-requests/${id}/reject`, { method:'POST', body:{ reason } }); closeModal(); toast('MR ditolak','success'); renderMR(); break; }
      case 'mr-issue': {
        const mr = await api(`/material-requests/${id}`);
        openModal({
          title:`Keluarkan Barang — ${mr.number}`,
          wide:true,
          body:`<p class="small muted mb8">Konfirmasi qty yang dikeluarkan. Stok gudang akan berkurang otomatis.</p>
          <div class="table-wrap"><table class="data"><thead><tr><th>Item</th><th class="num">Diminta</th><th style="width:140px">Qty Dikeluarkan</th></tr></thead><tbody>
            ${(mr.items||[]).map(it=>`<tr><td>${esc(it.description||it.item_name||'-')}</td><td class="num">${num(it.qty)}</td><td><input type="number" min="0" step="any" name="iss_${it.id}" value="${it.qty}" style="width:120px"></td></tr>`).join('')}
          </tbody></table></div>`,
          submitLabel:'Keluarkan Barang',
          onSubmit: async (form) => {
            const items = (mr.items||[]).map(it=>({ id: it.id, qty_issued: Number(form.querySelector(`[name="iss_${it.id}"]`)?.value||0) }));
            await api(`/material-requests/${id}/issue`, { method:'POST', body:{ items } });
            closeModal(); toast('Barang dikeluarkan & stok diperbarui','success'); renderMR();
          }
        });
        break;
      }
      case 'wh-add': {
        openModal({
          title: 'Tambah Gudang',
          body: `<div class="f-grid">
            ${field('code','Kode Gudang',{placeholder:'cth. WH-01'})}
            ${field('name','Nama Gudang',{required:true, placeholder:'cth. Gudang Utama'})}
            ${field('location','Lokasi',{placeholder:'cth. Jakarta'})}
            ${field('pic','PIC / Penanggung Jawab',{placeholder:'cth. Budi'})}
            ${field('is_active','Aktif',{type:'checkbox', value:1})}
          </div>`,
          submitLabel:'Simpan Gudang',
          onSubmit: async (form) => {
            const d = collectForm(form);
            await api('/warehouses', { method:'POST', body:{ code:d.code||null, name:d.name, location:d.location||null, pic:d.pic||null, is_active:d.is_active?1:0 } });
            closeModal(); toast('Gudang ditambahkan','success'); (route==='master' && routeParams.masterTab==='warehouses') ? renderMaster() : renderStok();
          }
        });
        break;
      }
      case 'wh-edit': {
        const w = (await api('/warehouses')).data.find(x=>String(x.id)===String(id));
        if(!w){ toast('Gudang tidak ditemukan','error'); break; }
        openModal({
          title: `Ubah Gudang — ${w.name || ''}`,
          body: `<div class="f-grid">
            ${field('code','Kode Gudang',{value:w.code||'', placeholder:'cth. WH-01'})}
            ${field('name','Nama Gudang',{required:true, value:w.name||'', placeholder:'cth. Gudang Utama'})}
            ${field('location','Lokasi',{value:w.location||'', placeholder:'cth. Jakarta'})}
            ${field('pic','PIC / Penanggung Jawab',{value:w.pic||'', placeholder:'cth. Budi'})}
            ${field('is_active','Aktif',{type:'checkbox', value:w.is_active?1:0})}
          </div>`,
          submitLabel:'Simpan Perubahan',
          onSubmit: async (form) => {
            const d = collectForm(form);
            await api(`/warehouses/${id}`, { method:'PUT', body:{ code:d.code||null, name:d.name, location:d.location||null, pic:d.pic||null, is_active:d.is_active?1:0 } });
            closeModal(); toast('Gudang diperbarui','success'); (route==='master' && routeParams.masterTab==='warehouses') ? renderMaster() : renderStok();
          }
        });
        break;
      }
      case 'wh-delete': {
        if(!(await confirmModal('Hapus gudang ini?'))) break;
        await api(`/warehouses/${id}`, { method:'DELETE' });
        toast('Gudang dihapus','success'); (route==='master' && routeParams.masterTab==='warehouses') ? renderMaster() : renderStok();
        break;
      }
      case 'stock-track': {
        const itemId = el?.dataset?.itemId || id;
        const whId = el?.dataset?.warehouseId || '';
        await openStockTracking(itemId, whId);
        break;
      }
      case 'opname-done':
        await api(`/stock-opnames/${id}`, { method: 'PUT', body: { status: 'Selesai' } });
        toast('Stock opname ditandai selesai', 'success'); renderStok();
        break;
      case 'opname-cancel':
        await api(`/stock-opnames/${id}`, { method: 'PUT', body: { status: 'Dibatalkan' } });
        toast('Jadwal stock opname dibatalkan', 'success'); renderStok();
        break;
      case 'opname-delete':
        if (await confirmModal('Hapus jadwal stock opname ini?')) {
          await api(`/stock-opnames/${id}`, { method: 'DELETE' });
          toast('Jadwal stock opname dihapus', 'success'); renderStok();
        }
        break;
      case 'stock-adjust-locked':
        toast('Penyesuaian stok terkunci. Hanya IT (Super Admin) yang dapat melakukan penyesuaian stok.', 'warning');
        break;
      case 'wh-locked':
        toast('Aksi master gudang terkunci. Hanya Super Admin yang dapat menambah/mengubah/menghapus gudang.', 'warning');
        break;
      case 'stock-adjust': {
        const whRes = await api('/warehouses?only_active=1');
        const warehouses = whRes.data || [];
        const items = await fetchAll('/items/all').catch(()=>[]);
        openModal({
          title: 'Penyesuaian Stok',
          body: `<div class="f-grid">
            ${field('warehouse_id','Gudang',{type:'select',required:true, options:warehouses.map(w=>({value:w.id,label:w.name}))})}
            ${field('item_id','Item',{type:'select',required:true, options:items.map(i=>({value:i.id,label:`${i.code||''} - ${i.name}`}))})}
            ${field('qty','Qty (+ tambah / - kurang)',{type:'number',required:true})}
            ${field('note','Catatan',{type:'textarea',full:true,placeholder:'Alasan penyesuaian stok'})}
          </div>`,
          submitLabel:'Simpan Penyesuaian',
          onSubmit: async (form) => {
            const d = collectForm(form);
            await api('/stock-movements/adjust', { method:'POST', body:{ ...d, qty:Number(d.qty) } });
            closeModal(); toast('Penyesuaian stok disimpan','success'); renderStok();
          }
        });
        break;
      }
      case 'upload-user-avatar': {
        const inp = document.getElementById('userAvatarFile');
        const f = inp && inp.files && inp.files[0];
        if (!f) { toast('Pilih file avatar dulu', 'error'); break; }
        const fd = new FormData(); fd.append('avatar', f);
        await api(`/users/${id}/avatar`, { method:'POST', form: fd });
        toast('Avatar berhasil diupload', 'success');
        closeModal(); renderPengaturan();
        break;
      }
      case 'delete-user-avatar': {
        if (!(await confirmModal('Hapus avatar user ini?'))) break;
        await api(`/users/${id}/avatar`, { method:'DELETE' });
        toast('Avatar dihapus', 'success');
        closeModal(); renderPengaturan();
        break;
      }
      case 'changelog-create': {
        openModal({
          title: 'Buat Changelog',
          body: `
            <div class="f-grid">
              ${field('version','Versi (opsional)',{placeholder:'contoh: 1.2.0'})}
              ${field('type','Tipe',{type:'select', value:'minor', options:[{value:'major',label:'Major'},{value:'minor',label:'Minor'},{value:'patch',label:'Patch'}]})}
              ${field('category','Kategori',{type:'select', value:'update', options:[{value:'update',label:'Update'},{value:'bugfix',label:'Bug Fix'},{value:'improvement',label:'Improvement'},{value:'security',label:'Security'},{value:'other',label:'Other'}]})}
              ${field('title','Judul Perubahan',{required:true, full:true, placeholder:'Contoh: Perbaikan approval PO & sinkronisasi template laporan'})}
              ${field('summary','Ringkasan',{type:'textarea', full:true, placeholder:'Ringkasan singkat perubahan...'})}
              ${field('changes','Detail Perubahan (1 baris = 1 poin)',{type:'textarea', full:true, placeholder:'- Perbaiki ...\n- Tambah ...'})}
            </div>`,
          submitLabel: 'Simpan Changelog',
          onSubmit: async (form) => {
            const d = collectForm(form);
            const changes = String(d.changes||'').split(/\r?\n/).map(s=>s.replace(/^[-*]\s*/,'').trim()).filter(Boolean);
            await api('/system-changelogs', { method:'POST', body: { ...d, changes } });
            closeModal(); toast('Changelog berhasil dibuat', 'success');
            if (route === 'sistem') renderSistem(); else renderPengaturan();
          }
        });
        break;
      }
      case 'changelog-refresh': if (route === 'sistem') renderSistem(); else renderPengaturan(); break;
      case 'changelog-delete': {
        if (!(await confirmModal('Hapus changelog ini?'))) break;
        await api(`/system-changelogs/${id}`, { method:'DELETE' });
        toast('Changelog dihapus', 'success');
        if (route === 'sistem') renderSistem(); else renderPengaturan();
        break;
      }
      case 'crit-add': $('#critRows').insertAdjacentHTML('beforeend', critRowHtml()); break;
      case 'crit-remove': { el.closest('.crit-row').remove(); const total = $$('#critRows .crit-weight').reduce((s, i) => s + Number(i.value || 0), 0); const t = $('#critTotal'); if (t) t.textContent = total + '%'; break; }
      case 'expiry-run': { const r = await api('/notifications/generate-expiry', { method: 'POST', body: {} }); toast(`Pengecekan selesai — ${r.created} notifikasi kadaluarsa baru dibuat untuk Staff Procurement`, 'success'); refreshBell(); break; }
      case 'audit-search': routeParams.auditQ = $('[data-auditq]')?.value || ''; renderPengaturan(); break;
    }
  } catch (err) { toast(err.message || String(err), 'error'); }
});

/* ================= AUTH & INIT ================= */
import Chart from 'chart.js/auto';

let trendChart = null;
const DEMO_ACCOUNTS = [
  ['Super Admin', 'hashpoint.id@gmail.com', 'M4ster1010'],
  ['Unit Kerja (Agung TS)', 'ga@ptsat.id', 'password'],
  ['Buyer (Meygi A)', 'buyer@ptsat.id', 'password'],
  ['Manager (Heru Permana)', 'manager@ptsat.id', 'password'],
  ['Gudang (Irman)', 'gudang@psat.id', 'password'],
  ['Direksi', 'direksi@proc.local', 'password'],
];
function applyBranding() {
  const c = (SETTINGS && SETTINGS.company) || {};
  const logoText = (c.logo_text || 'CIN').toString().trim().slice(0, 5) || 'CIN';
  const name = c.name || 'Procurement System';
  const logoUrl = c.logo_path
    ? (token ? `/api/settings/company/logo-file?token=${encodeURIComponent(token)}` : '/api/public/company-logo')
    : '';
  const sideCompany = document.getElementById('sideCompany');
  if (sideCompany) sideCompany.textContent = name;
  const setLogo = (el) => {
    if (!el) return;
    if (logoUrl) {
      el.innerHTML = `<img src="${esc(logoUrl)}" alt="Logo" style="width:100%;height:100%;object-fit:contain;border-radius:inherit;display:block">`;
      el.style.background = '#fff';
      el.style.padding = '4px';
    } else {
      el.textContent = logoText;
      el.style.background = '';
      el.style.padding = '';
      el.innerHTML = esc(logoText);
    }
  };
  setLogo(document.getElementById('sideLogoBadge'));
  setLogo(document.getElementById('loginLogoBadge'));
}
async function loadPublicBranding() {
  try {
    const b = await api('/public/branding', { loading: false });
    if (!b || typeof b !== 'object') return;
    SETTINGS = SETTINGS || {};
    SETTINGS.company = { ...(SETTINGS.company || {}), name: b.name, logo_text: b.logo_text, logo_path: b.has_logo ? '__public__' : '' };
    // use public logo endpoint on login when not authenticated
    applyBranding();
  } catch (_) {}
}
async function loadAppSettings() {
  try {
    SETTINGS = await api('/settings');
    applyBranding();
  } catch (_) {}
}
function showApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  const name = currentUser.name || '-';
  const roleLabel = ROLE_LABELS[currentUser.role] || currentUser.role || '-';
  const avatar = name.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase() || 'U';
  $('#userName').textContent = name;
  $('#userRole').textContent = roleLabel;
  const ha = $('#headerAvatar');
  if (ha) {
    if (currentUser && currentUser.avatar_path) {
      ha.innerHTML = `<img src="/api/users/${currentUser.id}/avatar-file?token=${encodeURIComponent(token||'')}" alt="Avatar" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block">`;
      ha.style.padding='0'; ha.style.overflow='hidden';
    } else {
      ha.textContent = avatar; ha.style.padding=''; ha.style.overflow='';
    }
  }
  const sur = $('#sideUserRole'); if (sur) sur.textContent = roleLabel;
  loadAppSettings();
  buildNav();
  navigate(routeFromPath());
}
function logout() {
  token = ''; currentUser = null;
  localStorage.removeItem('proc_token');
  window.location.reload();
}
function init() {
  loadPublicBranding();
  const pwToggle = $('#loginPasswordToggle');
  if (pwToggle) pwToggle.onclick = () => {
    const inp = $('#loginPassword'); if (!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    pwToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    pwToggle.classList.toggle('show', show);
  };
  $('#demoAccounts').innerHTML = DEMO_ACCOUNTS.map(([label, email, pw]) =>
    `<button type="button" class="demo-acct" data-email="${email}" data-pw="${pw}">${label}</button>`).join('');
  $$('.demo-acct').forEach(b => b.onclick = () => {
    $('#loginEmail').value = b.dataset.email;
    $('#loginPassword').value = b.dataset.pw || '';
    // trigger floating labels
    $('#loginEmail').dispatchEvent(new Event('input', { bubbles: true }));
    $('#loginPassword').dispatchEvent(new Event('input', { bubbles: true }));
    if (b.dataset.pw) { $('#loginForm').requestSubmit(); }
    else { $('#loginPassword').focus(); toast('Email terisi dari database. Masukkan password untuk akun ini.', 'info'); }
  });
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginError').textContent = '';
    try {
      const r = await api('/api/auth/login', { method: 'POST', body: { email: $('#loginEmail').value.trim(), password: $('#loginPassword').value } });
      token = r.token; currentUser = r.user;
      localStorage.setItem('proc_token', token);
      showApp();
      toast(`Selamat datang, ${currentUser.name}`, 'success');
    } catch (err) { $('#loginError').textContent = err.message; }
  });
  $('#logoutBtn').onclick = logout;
  $('#bellBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#bellPanel').classList.toggle('hidden'); refreshBell(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.bell-wrap')) $('#bellPanel')?.classList.add('hidden'); });
  initHeaderWidgets();
  initThemeFab();
  if (token) {
    api('/api/auth/me').then(u => { currentUser = u; showApp(); }).catch(() => { token = ''; localStorage.removeItem('proc_token'); });
  }
}

function initHeaderWidgets() {
  const dateEl = document.getElementById('headerDateText');
  const clockEl = document.getElementById('headerClockText');
  const tick = () => {
    const now = new Date();
    if (dateEl) dateEl.textContent = now.toLocaleDateString('id-ID', { weekday:'short', day:'2-digit', month:'short', year:'numeric' });
    if (clockEl) clockEl.textContent = now.toLocaleTimeString('id-ID', { hour:'2-digit', minute:'2-digit' });
  };
  tick(); setInterval(tick, 30000);

  const calBtn = document.getElementById('calendarWidget');
  const popup = document.getElementById('calendarPopup');
  const renderCalendar = (base) => {
    const y = base.getFullYear(), m = base.getMonth();
    const first = new Date(y, m, 1);
    const startDay = (first.getDay() + 6) % 7; // Monday start
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const today = new Date();
    const title = base.toLocaleDateString('id-ID', { month:'long', year:'numeric' });
    let cells = '';
    for (let i=0;i<startDay;i++) cells += '<span class="cal-cell empty"></span>';
    for (let d=1; d<=daysInMonth; d++) {
      const isToday = d===today.getDate() && m===today.getMonth() && y===today.getFullYear();
      cells += `<span class="cal-cell ${isToday?'today':''}">${d}</span>`;
    }
    popup.innerHTML = `
      <div class="cal-head"><strong>${title}</strong></div>
      <div class="cal-grid cal-dow"><span>Sen</span><span>Sel</span><span>Rab</span><span>Kam</span><span>Jum</span><span>Sab</span><span>Min</span></div>
      <div class="cal-grid">${cells}</div>`;
  };
  if (calBtn && popup) {
    renderCalendar(new Date());
    calBtn.addEventListener('click', (e) => { e.stopPropagation(); popup.classList.toggle('hidden'); renderCalendar(new Date()); });
    document.addEventListener('click', (e) => { if (!e.target.closest('#calendarWidget') && !e.target.closest('#calendarPopup')) popup.classList.add('hidden'); });
  }

  loadWeather();
}

function initThemeFab() {
  const fab = document.getElementById('themeFab');
  const btn = document.getElementById('themeFabBtn');
  const panel = document.getElementById('themePanel');
  const label = document.getElementById('themeNameLabel');
  if (!fab || !btn || !panel) return;
  const names = {orange:'Orange',blue:'Blue',green:'Green',teal:'Teal',purple:'Purple',slate:'Slate'};
  const apply = (theme) => {
    document.body.classList.remove('theme-orange','theme-blue','theme-green','theme-teal','theme-purple','theme-slate');
    document.body.classList.add('theme-' + theme);
    localStorage.setItem('proc_theme', theme);
    if (label) label.textContent = names[theme] || theme;
    $$('.theme-swatch', panel).forEach(s => s.classList.toggle('active', s.dataset.theme === theme));
  };
  apply(localStorage.getItem('proc_theme') || 'orange');

  btn.addEventListener('click', (e) => { e.stopPropagation(); panel.classList.toggle('hidden'); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#themeFab')) panel.classList.add('hidden'); });
  $$('.theme-swatch', panel).forEach(s => s.addEventListener('click', () => apply(s.dataset.theme)));

  // draggable vertical (floating scroll)
  let dragging=false, moved=false, startY=0, startTop=0;
  const setTop = (v) => { const max = window.innerHeight - 70; const top = Math.min(max, Math.max(70, v)); fab.style.top = top+'px'; fab.style.bottom='auto'; localStorage.setItem('proc_theme_top', String(top)); };
  const savedTop = Number(localStorage.getItem('proc_theme_top'));
  if (savedTop) setTop(savedTop);
  btn.addEventListener('mousedown', (e) => { dragging=true; moved=false; startY=e.clientY; startTop=fab.getBoundingClientRect().top; fab.classList.add('dragging'); });
  window.addEventListener('mousemove', (e) => { if(!dragging) return; const dy=e.clientY-startY; if (Math.abs(dy)>4) moved=true; if(moved) setTop(startTop + dy); });
  window.addEventListener('mouseup', () => { if(dragging && moved){ btn._suppressClick=true; setTimeout(()=>btn._suppressClick=false,0); } dragging=false; fab.classList.remove('dragging'); });
  btn.addEventListener('click', (e) => { if(btn._suppressClick){ e.stopPropagation(); e.preventDefault(); } }, true);
  // touch
  btn.addEventListener('touchstart', (e)=>{ const t=e.touches[0]; dragging=true; moved=false; startY=t.clientY; startTop=fab.getBoundingClientRect().top; }, {passive:true});
  window.addEventListener('touchmove', (e)=>{ if(!dragging) return; const t=e.touches[0]; const dy=t.clientY-startY; if(Math.abs(dy)>4) moved=true; if(moved) setTop(startTop + dy); }, {passive:true});
  window.addEventListener('touchend', ()=>{ if(dragging && moved){ btn._suppressClick=true; setTimeout(()=>btn._suppressClick=false,0); } dragging=false; });
}

async function loadWeather() {
  const tempEl = document.getElementById('weatherTemp');
  const descEl = document.getElementById('weatherDesc');
  const iconEl = document.getElementById('weatherIcon');
  if (!tempEl || !descEl) return;
  const setW = (icon,temp,desc) => { if(iconEl) iconEl.textContent = icon; tempEl.textContent = temp; descEl.textContent = desc; };
  try {
    // Jakarta default; try geolocation quickly
    let lat = -6.2, lon = 106.8167, label = 'Jakarta';
    try {
      const pos = await new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject();
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 2500 });
      });
      lat = pos.coords.latitude; lon = pos.coords.longitude; label = 'Lokasi Anda';
    } catch (_) {}
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;
    const res = await fetch(url);
    const data = await res.json();
    const t = Math.round(data?.current?.temperature_2m);
    const code = Number(data?.current?.weather_code);
    const map = [
      [[0],'☀️','Cerah'], [[1,2],'🌤️','Cerah berawan'], [[3],'☁️','Berawan'],
      [[45,48],'🌫️','Berkabut'], [[51,53,55,56,57],'🌦️','Gerimis'], [[61,63,65,66,67],'🌧️','Hujan'],
      [[71,73,75,77],'🌨️','Salju'], [[80,81,82],'🌧️','Hujan deras'], [[95,96,99],'⛈️','Badai']
    ];
    let icon='⛅', desc='Berawan';
    for (const [codes,i,d] of map) { if (codes.includes(code)) { icon=i; desc=d; break; } }
    setW(icon, `${t}°C`, `${desc} • ${label}`);
  } catch (_) {
    setW('⛅', 'Cuaca', 'Tidak tersedia');
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

// --- Vite/global exposure ---
try{window.reportFilterValues = reportFilterValues;}catch(e){}
try{window.isMoneyCol = isMoneyCol;}catch(e){}
try{window.fmtReportCell = fmtReportCell;}catch(e){}
try{window.renderLaporan = renderLaporan;}catch(e){}
try{window.loadReport = loadReport;}catch(e){}
try{window.printReport = printReport;}catch(e){}
try{window.saveSetting = saveSetting;}catch(e){}
try{window.renderPengaturan = renderPengaturan;}catch(e){}
try{window.renderUsersTab = renderUsersTab;}catch(e){}
try{window.renderRbacMatrix = renderRbacMatrix;}catch(e){}
try{window.saveRbac = saveRbac;}catch(e){}
try{window.openUserForm = openUserForm;}catch(e){}
try{window.renderCompanyTab = renderCompanyTab;}catch(e){}
try{window.renderNumberingTab = renderNumberingTab;}catch(e){}
try{window.renderApprovalTab = renderApprovalTab;}catch(e){}
try{window.renderDocumentsSettingsTab = renderDocumentsSettingsTab;}catch(e){}
try{window.renderCriteriaTab = renderCriteriaTab;}catch(e){}
try{window.critRowHtml = critRowHtml;}catch(e){}
try{window.renderSmtpTab = renderSmtpTab;}catch(e){}
try{window.renderAuditTab = renderAuditTab;}catch(e){}
try{window.cfgByEndpoint = cfgByEndpoint;}catch(e){}
try{window.rerenderCurrent = rerenderCurrent;}catch(e){}
try{window.showApp = showApp;}catch(e){}
try{window.logout = logout;}catch(e){}
try{window.init = init;}catch(e){}
try{window.REPORT_LIST = REPORT_LIST;}catch(e){}
try{window.SETTINGS = SETTINGS;}catch(e){}
try{window.SETTINGS_TABS = SETTINGS_TABS;}catch(e){}
try{window.RBAC_MODULES = RBAC_MODULES;}catch(e){}
try{window.RBAC_ACTIONS = RBAC_ACTIONS;}catch(e){}
try{window.DEMO_ACCOUNTS = DEMO_ACCOUNTS;}catch(e){}

