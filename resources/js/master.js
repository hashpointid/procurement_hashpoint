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
    <div class="tabs">
      ${[['vendors', 'Data Vendor'], ['items', 'Barang & Jasa'], ['uom-units', 'Satuan Standar'], ['vendor-types', 'Jenis Vendor'], ['vendor-categories', 'Kategori Vendor'], ['procurement-categories', 'Kategori Pengadaan']].map(([k, l]) =>
        `<button class="tab-btn ${tab === k ? 'active' : ''}" data-master-tab="${k}">${l}</button>`).join('')}
    </div>
    <div class="card mb0" id="masterContent"><div class="empty">Memuat…</div></div>`;
  $$('[data-master-tab]').forEach(b => b.onclick = () => { routeParams.masterTab = b.dataset.masterTab; renderMaster(); });
  const el = $('#masterContent');
  try {
    if (tab === 'vendors') await loadVendors(el);
    else if (tab === 'items') await loadItems(el);
    else await loadSimpleMaster(el, SIMPLE_MASTERS[tab]);
  } catch (e) { el.innerHTML = `<div class="empty">⚠ ${esc(e.message)}</div>`; }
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
