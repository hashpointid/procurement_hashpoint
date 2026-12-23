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
  const key = routeParams.reportKey || 'pr-period';
  $('#page').innerHTML = `
    <div class="card"><h3>Pilih Laporan — 13 Laporan Manajemen</h3>
      <div class="filters" style="margin-bottom:6px">
        <select id="repKey" style="min-width:290px;font-weight:700">${reports.map(r => `<option value="${r.key}" ${r.key === key ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}</select>
        <label class="small muted">Dari <input type="date" id="repFrom"></label>
        <label class="small muted">Sampai <input type="date" id="repTo"></label>
        <select id="repVendor"><option value="">Semua Vendor</option>${vendors.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select>
        <select id="repDept"><option value="">Semua Unit Kerja</option>${depts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>
        <select id="repCategory"><option value="">Semua Kategori</option>${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
        <input id="repStatus" placeholder="Status (mis. Disetujui)" style="width:170px">
        <select id="repWithin" title="Ambang hari (khusus laporan kadaluarsa)"><option value="30">≤ 30 hari</option><option value="60" selected>≤ 60 hari</option><option value="90">≤ 90 hari</option></select>
      </div>
      <div class="flex mt8">
        <button class="btn btn-primary btn-sm" data-action="report-load">Tampilkan</button>
        <button class="btn btn-success btn-sm" data-action="report-export-xlsx">⬇ Ekspor Excel (.xlsx)</button>
        <button class="btn btn-ghost btn-sm" data-action="report-export-csv">Ekspor CSV</button>
        <button class="btn btn-ghost btn-sm" data-action="report-print">🖨 Cetak / Simpan PDF</button>
        <span class="muted small" id="repMeta"></span>
      </div>
    </div>
    <div class="card mb0"><div id="reportResult"><div class="empty">Pilih laporan lalu klik <strong>Tampilkan</strong>.</div></div></div>`;
  $('#repKey').addEventListener('change', () => { routeParams.reportKey = $('#repKey').value; });
  await loadReport();
}
async function loadReport() {
  const key = $('#repKey')?.value || routeParams.reportKey || 'pr-period';
  const f = reportFilterValues();
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v != null)).toString();
  const r = await api(`/reports/${key}` + (qs ? '?' + qs : ''));
  window._lastReport = r;
  const meta = $('#repMeta'); if (meta) meta.textContent = `${r.title} • ${r.rows.length} baris`;
  const el = $('#reportResult'); if (!el) return;
  if (!r.rows.length) { el.innerHTML = '<div class="empty">Tidak ada data untuk filter ini</div>'; return; }
  const repPaged = clientPage(r.rows, 'report');
  const startNo = (repPaged.list.page - 1) * repPaged.list.limit;
  el.innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>No</th>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
    ${repPaged.rows.map((row, idx) => `<tr><td>${startNo + idx + 1}</td>${r.columns.map(c => `<td>${fmtReportCell(c, row[c])}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>${pagerHtml(repPaged.list, 'report')}`;
}
function printReport() {
  const r = window._lastReport; if (!r) return toast('Tampilkan laporan terlebih dahulu', 'error');
  $('#printArea').innerHTML = `
    <div class="print-kop"><div><div class="co">PT Contoh Industri Nusantara</div><small>Sistem Pengadaan Barang & Jasa</small></div>
    <div class="small">_dicetak ${new Date().toLocaleString('id-ID')}</div></div>
    <h1 style="font-size:16px">${esc(r.title)}</h1>
    <table><thead><tr><th>No</th>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
    ${r.rows.map((row, idx) => `<tr><td>${idx + 1}</td>${r.columns.map(c => `<td>${esc(rp(row[c]) && isMoneyCol(c) && !isNaN(Number(row[c])) ? rp(row[c]) : (row[c] ?? '-'))}</td>`).join('')}</tr>`).join('')}
    </tbody></table><p class="small">${r.rows.length} baris • Filter: ${esc(JSON.stringify(reportFilterValues()))}</p>`;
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
  ['users', 'Pengguna & RBAC'],
  ['departments', 'Unit Kerja'],
  ['criteria', 'Kriteria Evaluasi'],
  ['audit', 'Audit Log'],
];
const RBAC_MODULES = [
  ['dashboard', 'Dashboard'], ['master', 'Master Data'], ['vendor_documents', 'Dokumen Vendor'],
  ['purchase_requests', 'PR'], ['rfqs', 'RFQ'], ['purchase_orders', 'PO'],
  ['goods_receipts', 'Penerimaan'], ['evaluations', 'Evaluasi'], ['reports', 'Laporan'],
];
const RBAC_ACTIONS = [['create', 'Create'], ['read', 'Read'], ['update', 'Update'], ['delete', 'Delete'], ['approve', 'Approve'], ['export', 'Export']];

async function renderPengaturan() {
  $('#page').innerHTML = loadingHtml('Memuat pengaturan…');
  SETTINGS = await api('/settings');
  const _sc = document.getElementById('sideCompany'); if (_sc) _sc.textContent = (SETTINGS.company && SETTINGS.company.name) || 'Procurement System';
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
      <div class="tabs set-tabs">${SETTINGS_TABS.map(([k, l]) => `<button class="tab-btn ${tab === k ? 'active' : ''}" data-set-tab="${k}">${l}</button>`).join('')}</div>
      <div id="setContent"></div>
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
    else if (tab === 'users') await renderUsersTab(el);
    else if (tab === 'departments') { el.innerHTML = '<div class="card mb0" id="simpleDeptWrap"></div>'; await loadSimpleMaster($('#simpleDeptWrap'), SIMPLE_MASTERS['departments']); }
    else if (tab === 'criteria') renderCriteriaTab(el);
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
          ${field('comp_logo_text', 'Inisial Logo', { value: c.logo_text, help: 'Dipakai sebagai badge/logo teks pada aplikasi/dokumen.' })}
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
      <button class="btn btn-ghost btn-sm" data-action="user-toggle" data-id="${u.id}" data-active="${u.is_active}">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button></div></td></tr>`).join('')}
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
function renderRbacMatrix(role) {
  const matrix = (SETTINGS.permissions && SETTINGS.permissions[role]) || {};
  $('#rbacMatrix').innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>Modul</th>${RBAC_ACTIONS.map(([, l]) => `<th class="num">${l}</th>`).join('')}</tr></thead><tbody>
    ${RBAC_MODULES.map(([mod, label]) => `<tr><td class="bold">${esc(label)} <span class="muted small">(${mod})</span></td>
      ${RBAC_ACTIONS.map(([act]) => `<td class="num"><input type="checkbox" class="rbac-cell" data-mod="${mod}" data-act="${act}" ${matrix[mod] && matrix[mod][act] ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
}
async function saveRbac() {
  const role = $('#rbacRole').value;
  const matrix = { ...(SETTINGS.permissions || {}) };
  const m = {};
  $$('.rbac-cell').forEach(cb => { if (cb.checked) { m[cb.dataset.mod] = m[cb.dataset.mod] || {}; m[cb.dataset.mod][cb.dataset.act] = 1; } });
  matrix[role] = m;
  await saveSetting('permissions', matrix);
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
      ${user ? '' : field('password', 'Password Awal', { type: 'password', required: true })}
      ${field('role', 'Role', { type: 'select', value: u.role || 'REQUESTER', options: Object.entries(ROLE_LABELS).map(([v, l]) => ({ value: v, label: `${l} (${v})` })) })}
      ${field('position', 'Jabatan (tampil pada dokumen & TTD QR)', { value: u.position || '', placeholder: 'cth. Procurement Manager' })}
      ${field('dept_id', 'Unit Kerja', { type: 'select', placeholder: 'Tanpa unit', value: u.dept_id, options: depts.map(d => ({ value: d.id, label: d.name })) })}
      ${field('is_active', 'Akun Aktif', { type: 'checkbox', value: user ? u.is_active : 1 })}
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
      case 'pr-reject': { const reason = await promptModal('Tolak PR', 'Alasan penolakan (wajib)', 'cth. Duplikasi dengan PR lain…'); if (reason) { await api(`/purchase-requests/${id}/reject`, { method: 'POST', body: { reason } }); toast('PR ditolak', 'success'); renderPR(); } break; }
      case 'pr-save-review': {
        const items = $$('.pr-review-item', $('#modalRoot')).map(t => ({ id: Number(t.dataset.itemId), review_note: t.value }));
        const review_note = $('#prReviewNote') ? $('#prReviewNote').value : '';
        await api(`/purchase-requests/${id}/review`, { method: 'POST', body: { review_note, items } });
        toast('Catatan review PR tersimpan', 'success');
        await openPRDetail(id);
        break;
      }
      case 'pr-po': { const pr = await api(`/purchase-requests/${id}`); await openPOForm({ title: `Buat PO Langsung dari ${pr.number}`, pr_ids: [pr.id], items: pr.items.map(i => ({ item_id: i.item_id, description: i.description, qty: i.qty, uom: i.uom, unit_price: i.est_price })) }); break; }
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
      case 'po-add': await openPOForm(); break;
      case 'po-detail': await openPODetail(id); break;
      case 'po-edit': { const po = await api(`/purchase-orders/${id}`); await openPOForm({ po }); break; }
      case 'po-submit': await api(`/purchase-orders/${id}/submit`, { method: 'POST', body: {} }); closeModal(); toast('PO diajukan ke Procurement Manager', 'success'); renderPO(); break;
      case 'po-approve': { const r = await api(`/purchase-orders/${id}/approve`, { method: 'POST', body: {} }); closeModal(); toast(`PO disetujui — status: ${r.status}`, 'success'); renderPO(); break; }
      case 'po-reject': { const reason = await promptModal('Reject PO', 'Alasan penolakan (wajib)', 'cth. Harga melebihi estimasi…'); if (reason) { await api(`/purchase-orders/${id}/reject`, { method: 'POST', body: { reason } }); toast('PO ditolak', 'success'); renderPO(); } break; }
      case 'po-revision': { const note = await promptModal('Minta Revisi PO', 'Catatan revisi untuk Staff Procurement', 'cth. Perbaiki ongkos kirim…'); if (note) { await api(`/purchase-orders/${id}/request-revision`, { method: 'POST', body: { note } }); toast('PO dikembalikan untuk revisi', 'success'); renderPO(); } break; }
      case 'po-send-vendor': { const r = await api(`/purchase-orders/${id}/send-to-vendor`, { method: 'POST', body: {} }); closeModal(); toast(r.email_note || 'PO dikirim ke vendor', 'success'); renderPO(); break; }
      case 'po-cancel': if (await confirmModal('Batalkan PO ini?')) { await api(`/purchase-orders/${id}/cancel`, { method: 'POST', body: {} }); closeModal(); toast('PO dibatalkan', 'success'); renderPO(); } break;
      case 'po-print': await printPO(id); break;
      case 'po-preview': await previewDoc('po', id); break;
      case 'po-download': await downloadDoc('po', id); break;
      case 'grn-preview': await previewDoc('grn', id); break;
      case 'grn-download': await downloadDoc('grn', id); break;
      case 'doc-download-now': $('#printArea').innerHTML = window._previewHtml || ''; window.print(); break;
      case 'modal-close': closeModal(); break;
      case 'po-delete': if (await confirmModal('Hapus PO Draft/Revisi ini secara permanen?')) { await api(`/purchase-orders/${id}`, { method: 'DELETE' }); closeModal(); toast('PO terhapus', 'success'); renderPO(); } break;
      case 'attachment-file': await downloadAuthed(`/api/attachments/${id}/file`); break;
      case 'grn-delete': if (await confirmModal('Hapus catatan penerimaan (GRN) ini? Quantity diterima & status PO akan dihitung ulang.')) { const r = await api(`/goods-receipts/${id}`, { method: 'DELETE' }); toast(`GRN terhapus — status PO kini: ${r.po_status_after}`, 'success'); renderPenerimaan(); } break;
      // --- Repeater ---
      case 'add-item-row': { const form = el.closest('form'); const body = (form && form.querySelector('.items-body')) || el.closest('tbody'); const mode = el.dataset.mode; const tpl = document.createElement('tbody'); tpl.innerHTML = itemRowHtml(mode); if (body && tpl.firstElementChild) body.appendChild(tpl.firstElementChild); if (form) { let grand = 0; $$('.item-row', form).forEach(r => grand += Number(r.querySelector('.item-qty')?.value || 0) * Number(r.querySelector('.item-price')?.value || 0)); const g = form.querySelector('.repeater-grand'); if (g) g.textContent = rp(grand); } break; }
      case 'remove-item-row': { const row = el.closest('.item-row'); const form = el.closest('form'); if (row) row.remove(); if (form) { let grand = 0; $$('.item-row', form).forEach(r => grand += Number(r.querySelector('.item-qty')?.value || 0) * Number(r.querySelector('.item-price')?.value || 0)); const g = form.querySelector('.repeater-grand'); if (g) g.textContent = rp(grand); } break; }
      // --- Evaluasi ---
      case 'eval-add': await openEvalForm(); break;
      case 'eval-edit': { const r = await fetchList('/evaluations', { limit: 100 }); await openEvalForm(r.data.find(x => x.id === id)); break; }
      case 'eval-delete': if (await confirmModal('Hapus hasil evaluasi vendor ini?')) { await api(`/evaluations/${id}`, { method: 'DELETE' }); toast('Evaluasi terhapus', 'success'); renderEvaluasi(); } break;
      // --- Laporan ---
      case 'report-load': await loadReport(); break;
      case 'report-export-xlsx': await exportReport($('#repKey').value, 'xlsx'); break;
      case 'report-export-csv': await exportReport($('#repKey').value, 'csv'); break;
      case 'report-print': await printReport(); break;
      // --- Pengguna/RBAC/Settings ---
      case 'user-add': openUserForm(); break;
      case 'user-edit': { const users = await api('/users'); await openUserForm(users.find(u => u.id === id)); break; }
      case 'user-reset': { const pw = await promptModal('Reset Password Pengguna', 'Password baru', 'Minimal 8 karakter kuat'); if (pw) { await api(`/users/${id}/reset-password`, { method: 'POST', body: { password: pw } }); toast('Password berhasil direset', 'success'); } break; }
      case 'user-toggle': { const users = await api('/users'); const u = users.find(x => x.id === id); await api(`/users/${id}`, { method: 'PUT', body: { is_active: u.is_active ? 0 : 1 } }); toast('Status pengguna diubah', 'success'); renderPengaturan(); break; }
      case 'rbac-save': await saveRbac(); break;
      case 'crit-add': $('#critRows').insertAdjacentHTML('beforeend', critRowHtml()); break;
      case 'crit-remove': { el.closest('.crit-row').remove(); const total = $$('#critRows .crit-weight').reduce((s, i) => s + Number(i.value || 0), 0); const t = $('#critTotal'); if (t) t.textContent = total + '%'; break; }
      case 'expiry-run': { const r = await api('/notifications/generate-expiry', { method: 'POST', body: {} }); toast(`Pengecekan selesai — ${r.created} notifikasi kadaluarsa baru dibuat untuk Staff Procurement`, 'success'); refreshBell(); break; }
      case 'audit-search': routeParams.auditQ = $('[data-auditq]')?.value || ''; renderPengaturan(); break;
    }
  } catch (err) { toast(err.message || String(err), 'error'); }
});

/* ================= AUTH & INIT ================= */
const DEMO_ACCOUNTS = [
  ['Super Admin', 'admin@proc.local', 'Admin@123'],
  ['Unit Kerja', 'requester@proc.local', 'Requester@123'],
  ['Buyer', 'buyer@proc.local', 'Buyer@123'],
  ['Manager', 'manager@proc.local', 'Manager@123'],
  ['Gudang', 'gudang@proc.local', 'Gudang@123'],
  ['Direksi', 'direksi@proc.local', 'Direksi@123'],
];
function showApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  const name = currentUser.name || '-';
  const roleLabel = ROLE_LABELS[currentUser.role] || currentUser.role || '-';
  const avatar = name.trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase() || 'U';
  $('#userName').textContent = name;
  $('#userRole').textContent = roleLabel;
  const ha = $('#headerAvatar'); if (ha) ha.textContent = avatar;
  const sur = $('#sideUserRole'); if (sur) sur.textContent = roleLabel;
  buildNav();
  navigate(routeFromPath());
}
function logout() {
  token = ''; currentUser = null;
  localStorage.removeItem('proc_token');
  window.location.reload();
}
function init() {
  $('#demoAccounts').innerHTML = DEMO_ACCOUNTS.map(([label, email, pw]) =>
    `<button type="button" class="demo-acct" data-email="${email}" data-pw="${pw}">${label}</button>`).join('');
  $$('.demo-acct').forEach(b => b.onclick = () => { $('#loginEmail').value = b.dataset.email; $('#loginPassword').value = b.dataset.pw; $('#loginForm').requestSubmit(); });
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
  if (token) {
    api('/api/auth/me').then(u => { currentUser = u; showApp(); }).catch(() => { token = ''; localStorage.removeItem('proc_token'); });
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

