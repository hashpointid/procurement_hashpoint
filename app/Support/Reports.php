<?php
namespace App\Support;
use Illuminate\Support\Facades\DB;

class Reports {
    public static function expiryBucket($doc, $yellowDays=60) {
        if (!empty($doc->lifetime)) return ['label'=>'Seumur Hidup','color'=>'green','days'=>null];
        if (empty($doc->expiry_date)) return ['label'=>'Tidak Ada Tanggal','color'=>'grey','days'=>null];
        $days = (int)floor((strtotime($doc->expiry_date.' 00:00:00') - strtotime(date('Y-m-d 00:00:00'))) / 86400);
        if ($days < 0) return ['label'=>'Kadaluarsa','color'=>'red','days'=>$days];
        if ($days <= $yellowDays) return ['label'=>'Mendekati Kadaluarsa','color'=>'yellow','days'=>$days];
        return ['label'=>'Aman','color'=>'green','days'=>$days];
    }
    public static function daysUntil($date) {
        if (!$date) return null;
        return (int)floor((strtotime($date.' 00:00:00') - strtotime(date('Y-m-d 00:00:00'))) / 86400);
    }
    private static function offerGrand($offerItems, $o) {
        $subtotal = 0; foreach ($offerItems as $i) $subtotal += (float)($i->line_total ?? 0);
        $after = $subtotal - (float)($o->discount_amount ?? 0);
        return $after + $after * (float)($o->tax_percent ?? 0) / 100 + (float)($o->shipping_cost ?? 0);
    }
    private static function rfqDetail($id) {
        $r = DB::table('rfqs as r')->leftJoin('procurement_categories as pc','pc.id','=','r.category_id')->where('r.id',$id)->select('r.*','pc.name as category_name')->first();
        if (!$r) return null;
        $r->pr_ids = json_decode($r->pr_ids ?: '[]', true) ?: [];
        $r->items = DB::table('rfq_items')->where('rfq_id',$id)->orderBy('id')->get();
        $r->vendors = DB::table('rfq_vendors as rv')->join('vendors as v','v.id','=','rv.vendor_id')->where('rv.rfq_id',$id)->select('v.id','v.name','v.code','v.status','v.pic_email','rv.responded')->get();
        $r->offers = DB::table('rfq_offers')->where('rfq_id',$id)->orderBy('id')->get()->map(function($o){ $o->items = DB::table('rfq_offer_items')->where('offer_id',$o->id)->get(); $o->vendor_name = DB::table('vendors')->where('id',$o->vendor_id)->value('name'); return $o; });
        $r->awards = DB::table('awards')->where('rfq_id',$id)->get();
        return $r;
    }
    private static function loadRfqs() {
        return DB::table('rfqs')->orderBy('id')->pluck('id')->map(fn($id)=>self::rfqDetail($id))->filter()->values();
    }

    public static function defs(): array
    {
        return [
            'pr-period' => ['title' => 'Permintaan Per Periode', 'group' => 'PR (Purchase Request)', 'group_key' => 'pr'],
            'pr-per-unit' => ['title' => 'Permintaan Per Unit Kerja', 'group' => 'PR (Purchase Request)', 'group_key' => 'pr'],
            'rfq-activity' => ['title' => 'RFQ dan Undangan Vendor', 'group' => 'RFQ', 'group_key' => 'rfq'],
            'bid-comparison' => ['title' => 'Perbandingan Penawaran', 'group' => 'RFQ', 'group_key' => 'rfq'],
            'po-period' => ['title' => 'PO Per Periode', 'group' => 'PO (Purchase Order)', 'group_key' => 'po'],
            'spend-vendor' => ['title' => 'Nilai Pengadaan per Vendor (Spend Analysis)', 'group' => 'PO (Purchase Order)', 'group_key' => 'po'],
            'spend-category' => ['title' => 'Nilai Pengadaan Per Kategori', 'group' => 'PO (Purchase Order)', 'group_key' => 'po'],
            'goods-receipt' => ['title' => 'Penerimaan Barang dan Jasa', 'group' => 'Penerimaan (GRN)', 'group_key' => 'grn'],
            'vendor-status' => ['title' => 'Vendor Per Status', 'group' => 'Vendor & Dokumen', 'group_key' => 'vendor'],
            'doc-completeness' => ['title' => 'Kelengkapan Dokumen Vendor', 'group' => 'Vendor & Dokumen', 'group_key' => 'vendor'],
            'expiring-docs' => ['title' => 'Dokumen Mendekati Kadaluarsa', 'group' => 'Vendor & Dokumen', 'group_key' => 'vendor'],
            'evaluation-results' => ['title' => 'Hasil Evaluasi Vendor', 'group' => 'Evaluasi Vendor', 'group_key' => 'evaluasi'],
            'executive-summary' => ['title' => 'Ringkasan Manajemen', 'group' => 'Ringkasan', 'group_key' => 'summary'],
        ];
    }

    public static function run(string $key, array $f): array {
        $from = $f['from'] ?? null; $to = $f['to'] ?? null; $vendorId = $f['vendor_id'] ?? null; $deptId = $f['dept_id'] ?? null; $status = $f['status'] ?? null;
        switch ($key) {
            case 'pr-period':
                $q = DB::table('purchase_requests as pr')->leftJoin('departments as d', 'd.id', '=', 'pr.dept_id');
                if ($from) {
                    $q->where('pr.request_date', '>=', $from);
                }
                if ($to) {
                    $q->where('pr.request_date', '<=', $to);
                }
                if ($deptId) {
                    $q->where('pr.dept_id', $deptId);
                }
                $rows = $q->select('pr.*', 'd.name as dept_name')->orderBy('pr.request_date')->get();
                $prIds = $rows->pluck('id')->map(fn ($id) => (int) $id)->all();
                $totals = empty($prIds) ? collect() : DB::table('pr_items')
                    ->select('pr_id', DB::raw('SUM(line_total) as total'))
                    ->whereIn('pr_id', $prIds)
                    ->groupBy('pr_id')
                    ->pluck('total', 'pr_id');
                $pos = DB::table('purchase_orders')->select('number', 'pr_ids', 'created_at')->get();

                return $rows->map(function ($pr) use ($pos, $totals) {
                    $items = (float) ($totals[$pr->id] ?? 0);
                    $po = $pos->first(function ($p) use ($pr) {
                        $ids = json_decode($p->pr_ids ?: '[]', true) ?: [];

                        return in_array($pr->id, $ids);
                    });
                    $lead = $po ? (int) floor((strtotime($po->created_at) - strtotime($pr->created_at)) / 86400) : null;

                    return ['No. PR' => $pr->number, 'Tanggal' => $pr->request_date, 'Unit Kerja' => $pr->dept_name ?: '-', 'Pemohon' => $pr->requester_name, 'Prioritas' => $pr->priority, 'Status' => $pr->status, 'Total Estimasi' => $items, 'No. PO Terkait' => $po->number ?? '-', 'Lead Time PR→PO (hari)' => $lead ?? '-'];
                })->values()->all();
            case 'rfq-activity':
                $q = DB::table('rfqs as r');
                if ($from) {
                    $q->whereDate('r.created_at', '>=', $from);
                }
                if ($to) {
                    $q->whereDate('r.created_at', '<=', $to);
                }
                $rows = $q->select('r.*')->orderBy('r.created_at')->get();
                $rfqIds = $rows->pluck('id')->map(fn ($id) => (int) $id)->all();
                $invitedMap = empty($rfqIds) ? collect() : DB::table('rfq_vendors')->select('rfq_id', DB::raw('COUNT(*) as c'))->whereIn('rfq_id', $rfqIds)->groupBy('rfq_id')->pluck('c', 'rfq_id');
                $respondedMap = empty($rfqIds) ? collect() : DB::table('rfq_offers')->select('rfq_id', DB::raw('COUNT(*) as c'))->whereIn('rfq_id', $rfqIds)->groupBy('rfq_id')->pluck('c', 'rfq_id');
                $vendorNames = empty($rfqIds) ? collect() : DB::table('rfq_vendors as rv')
                    ->join('vendors as v', 'v.id', '=', 'rv.vendor_id')
                    ->whereIn('rv.rfq_id', $rfqIds)
                    ->select('rv.rfq_id', 'v.name')
                    ->orderBy('v.name')
                    ->get()
                    ->groupBy('rfq_id')
                    ->map(fn ($rs) => $rs->pluck('name')->implode('; '));

                return $rows->map(function ($r) use ($invitedMap, $respondedMap, $vendorNames) {
                    $invited = (int) ($invitedMap[$r->id] ?? 0);
                    $responded = (int) ($respondedMap[$r->id] ?? 0);

                    return ['No. RFQ' => $r->number, 'Tanggal Dibuat' => substr((string) ($r->created_at ?? ''), 0, 10), 'Batas Akhir' => str_replace('T', ' ', ($r->closing_at ?: '-')), 'Status' => $r->status, 'Vendor Diundang' => $invited, 'Vendor Merespons' => $responded, 'Response Rate (%)' => $invited ? round($responded / $invited * 1000) / 10 : 0, 'Daftar Vendor' => $vendorNames[$r->id] ?? ''];
                })->values()->all();
            case 'po-period':
                $q = DB::table('purchase_orders as po')->join('vendors as v','v.id','=','po.vendor_id')->leftJoin('rfqs as r','r.id','=','po.rfq_id');
                if($from) $q->where('po.order_date','>=',$from); if($to) $q->where('po.order_date','<=',$to); if($vendorId) $q->where('po.vendor_id',$vendorId); if($status) $q->where('po.status',$status);
                return $q->select('po.*','v.name as vendor_name','r.number as rfq_number')->orderBy('po.order_date')->get()->map(fn($po)=>['No. PO'=>$po->number,'Tanggal'=>$po->order_date,'Vendor'=>$po->vendor_name,'No. RFQ'=>$po->rfq_number ?: '-','Grand Total'=>$po->grand_total,'Status Persetujuan/Pengiriman'=>$po->status,'Estimasi Tiba'=>$po->expected_delivery ?: '-','Syarat Pembayaran'=>$po->payment_terms ?: '-'])->values()->all();
            case 'expiring-docs':
                $within = (int)($f['within_days'] ?? 60); $cfg=Api::setting('expiry',['yellow_days'=>60]);
                $q = DB::table('vendor_documents as vd')->join('vendors as v','v.id','=','vd.vendor_id')->join('doc_types as dt','dt.id','=','vd.doc_type_id')->where('vd.lifetime',0)->whereNotNull('vd.expiry_date');
                if($vendorId) $q->where('vd.vendor_id',$vendorId);
                return $q->select('vd.*','v.name as vendor_name','dt.name as doc_type_name')->orderBy('vd.expiry_date')->get()->map(function($r) use($cfg,$within){
                    $b=self::expiryBucket($r,$cfg['yellow_days'] ?? 60); $r->bucket=$b; return $r;
                })->filter(fn($r)=>$r->bucket['days']!==null && $r->bucket['days'] <= $within)->map(fn($r)=>['Vendor'=>$r->vendor_name,'Jenis Dokumen'=>$r->doc_type_name,'No. Dokumen'=>$r->doc_number ?: '-','Tanggal Kadaluarsa'=>$r->expiry_date,'Sisa Hari'=>$r->bucket['days'],'Status'=>$r->bucket['label'],'Status Verifikasi'=>$r->verification_status])->values()->all();
            case 'vendor-status':
                $required = (int) DB::table('doc_types')->where('is_required', 1)->where('status', 'Aktif')->count();
                $q = DB::table('vendors');
                if ($status) {
                    $q->where('status', $status);
                }
                $vendors = $q->orderBy('status')->orderBy('name')->get();
                $vendorIds = $vendors->pluck('id')->map(fn ($id) => (int) $id)->all();
                $doneMap = empty($vendorIds) || $required === 0
                    ? collect()
                    : DB::table('vendor_documents as vd')
                        ->join('doc_types as dt', 'dt.id', '=', 'vd.doc_type_id')
                        ->whereIn('vd.vendor_id', $vendorIds)
                        ->where('dt.is_required', 1)
                        ->select('vd.vendor_id', DB::raw('COUNT(DISTINCT vd.doc_type_id) as done'))
                        ->groupBy('vd.vendor_id')
                        ->pluck('done', 'vendor_id');

                return $vendors->map(function ($v) use ($required, $doneMap) {
                    $done = (int) ($doneMap[$v->id] ?? 0);

                    return ['Kode Vendor' => $v->code, 'Nama Vendor' => $v->name, 'Status' => $v->status, 'PIC' => $v->pic_name, 'Email' => $v->pic_email, 'Terakhir Ubah Status' => $v->status_changed_at ?: '-', 'Kelengkapan Dokumen Wajib (%)' => $required ? round($done / $required * 100) : 0];
                })->values()->all();
            case 'pr-per-unit':
                $q = DB::table('purchase_requests as pr')->leftJoin('departments as d','d.id','=','pr.dept_id');
                if($from) $q->where('pr.request_date','>=',$from); if($to) $q->where('pr.request_date','<=',$to);
                return $q->select('d.name as dept_name', DB::raw('COUNT(pr.id) as jumlah_pr'), DB::raw("COALESCE(SUM((SELECT COALESCE(SUM(line_total),0) FROM pr_items pi WHERE pi.pr_id=pr.id)),0) as total_estimasi"))
                    ->groupBy('pr.dept_id','d.name')->orderByDesc('total_estimasi')->get()->map(fn($r)=>['Unit Kerja'=>$r->dept_name ?: '(Tanpa Unit)','Jumlah PR'=>$r->jumlah_pr,'Total Estimasi Nilai'=>$r->total_estimasi])->values()->all();
            case 'bid-comparison':
                return self::loadRfqs()->filter(fn($r)=>count($r->offers)>0)->map(function($r){
                    $estimate = collect($r->items)->sum(fn($i)=>(float)$i->qty*(float)$i->est_price);
                    $grands = collect($r->offers)->map(fn($o)=>self::offerGrand($o->items,$o));
                    $winnerAward = $r->awards[0] ?? null; $winnerOffer = $winnerAward ? collect($r->offers)->firstWhere('vendor_id',$winnerAward->vendor_id) : null;
                    $winnerTotal = $winnerOffer ? self::offerGrand($winnerOffer->items,$winnerOffer) : null;
                    $winnerName = $winnerAward ? (collect($r->vendors)->firstWhere('id',$winnerAward->vendor_id)->name ?? '-') : '-';
                    return ['No. RFQ'=>$r->number,'Status'=>$r->status,'Estimasi PR'=>$estimate,'Penawaran Tertinggi'=>$grands->max(),'Penawaran Terendah'=>$grands->min(),'Harga Pemenang'=>$winnerTotal ?? '-','Pemenang'=>$winnerName,'Cost Saving (Rp)'=>$winnerTotal!==null?$estimate-$winnerTotal:'-','Cost Saving (%)'=>($winnerTotal!==null && $estimate)?round(($estimate-$winnerTotal)/$estimate*1000)/10:'-'];
                })->values()->all();
            case 'spend-vendor':
                $q = DB::table('vendors as v')->leftJoin('purchase_orders as po', function($j) use($from,$to){ $j->on('po.vendor_id','=','v.id')->whereNotIn('po.status',['Draft','Ditolak','Dibatalkan','Revisi']); if($from) $j->where('po.order_date','>=',$from); if($to) $j->where('po.order_date','<=',$to); });
                return $q->select('v.name as vendor_name','v.code as vendor_code', DB::raw('COUNT(po.id) as jumlah_po'), DB::raw('COALESCE(SUM(po.grand_total),0) as total_spend'))->groupBy('v.id','v.name','v.code')->orderByDesc('total_spend')->get()->map(fn($r)=>['Vendor'=>$r->vendor_name,'Kode'=>$r->vendor_code,'Jumlah PO'=>$r->jumlah_po,'Total Nilai PO'=>$r->total_spend])->values()->all();
            case 'doc-completeness':
                $required = DB::table('doc_types')->where('is_required', 1)->where('status', 'Aktif')->get();
                $vendors = DB::table('vendors')->orderBy('name')->get();
                $vendorIds = $vendors->pluck('id')->map(fn ($id) => (int) $id)->all();
                $haveMap = empty($vendorIds)
                    ? collect()
                    : DB::table('vendor_documents')
                        ->whereIn('vendor_id', $vendorIds)
                        ->select('vendor_id', 'doc_type_id')
                        ->distinct()
                        ->get()
                        ->groupBy('vendor_id')
                        ->map(fn ($rows) => $rows->pluck('doc_type_id')->map(fn ($id) => (int) $id)->all());

                return $vendors->map(function ($v) use ($required, $haveMap) {
                    $have = $haveMap[$v->id] ?? [];
                    $missing = $required->filter(fn ($t) => ! in_array((int) $t->id, $have, true))->pluck('name')->implode('; ');
                    $done = $required->filter(fn ($t) => in_array((int) $t->id, $have, true))->count();

                    return ['Vendor' => $v->name, 'Status' => $v->status, 'Dokumen Wajib Lengkap' => $done.' dari '.$required->count(), 'Persentase (%)' => $required->count() ? round($done / $required->count() * 100) : 100, 'Dokumen Belum Ada' => $missing ?: '-'];
                })->values()->all();
            case 'spend-category':
                $q = DB::table('po_items as poi')->join('purchase_orders as po','po.id','=','poi.po_id')->leftJoin('items as i','i.id','=','poi.item_id')->leftJoin('procurement_categories as pc','pc.id','=','i.category_id')->whereNotIn('po.status',['Draft','Ditolak','Dibatalkan','Revisi']);
                if($from) $q->where('po.order_date','>=',$from); if($to) $q->where('po.order_date','<=',$to);
                return $q->select(DB::raw("COALESCE(pc.name,'Tanpa Kategori') as category_name"), DB::raw('pc.type as category_type'), DB::raw('COUNT(DISTINCT po.id) as jumlah_po'), DB::raw('COALESCE(SUM(poi.line_total),0) as total_nilai'))->groupBy('pc.id','pc.name','pc.type')->orderByDesc('total_nilai')->get()->map(fn($r)=>['Kategori Pengadaan'=>$r->category_name,'Tipe'=>$r->category_type ?: '-','Jumlah PO'=>$r->jumlah_po,'Total Nilai'=>$r->total_nilai])->values()->all();
            case 'evaluation-results':
                $rows = DB::table('evaluations as e')->join('vendors as v','v.id','=','e.vendor_id')->select('e.*','v.name as vendor_name')->orderBy('e.vendor_id')->orderBy('e.id')->get();
                $by=[]; foreach($rows as $e){ $by[$e->vendor_id] = $by[$e->vendor_id] ?? []; $by[$e->vendor_id][]=$e; }
                $out=[]; foreach($by as $vid=>$list){ $last=end($list); $prev=count($list)>1?$list[count($list)-2]:null; $avg=array_sum(array_map(fn($x)=>(float)$x->total_score,$list))/count($list); $grades=['A'=>'Sangat Baik','B'=>'Baik','C'=>'Cukup','D'=>'Kurang/Evaluasi Ulang']; $out[]=['Vendor'=>$last->vendor_name,'Jumlah Evaluasi'=>count($list),'Skor Rata-rata'=>round($avg*100)/100,'Skor Terakhir'=>(float)$last->total_score,'Grade Terakhir'=>$last->grade.' ('.($grades[$last->grade] ?? '').')','Tren vs Sebelumnya'=>$prev?round(((float)$last->total_score-(float)$prev->total_score)*100)/100:'-','Rekomendasi Terakhir'=>$last->recommendation ?: '-','PO Terkait'=>$last->po_id ?: '-']; }
                usort($out, fn($a,$b)=>($b['Skor Rata-rata'] <=> $a['Skor Rata-rata'])); return $out;
            case 'goods-receipt':
                $q = DB::table('goods_receipts as g')->join('purchase_orders as po','po.id','=','g.po_id')->join('vendors as v','v.id','=','po.vendor_id');
                if($from) $q->where('g.receipt_date','>=',$from); if($to) $q->where('g.receipt_date','<=',$to);
                return $q->select('g.*','po.number as po_number','po.expected_delivery','v.name as vendor_name')->orderBy('g.receipt_date')->get()->map(function($g){
                    $diff = $g->expected_delivery ? (int)floor((strtotime($g->receipt_date)-strtotime($g->expected_delivery))/86400) : null;
                    $att = (int)DB::table('attachments')->where('entity_type','goods_receipt')->where('entity_id',$g->id)->count();
                    return ['No. GRN'=>$g->number,'No. PO'=>$g->po_number,'Vendor'=>$g->vendor_name,'Tgl. Estimasi Tiba'=>$g->expected_delivery ?: '-','Tgl. Aktual Terima'=>$g->receipt_date,'Selisih (hari)'=>$diff ?? '-','On-Time'=>$diff===null?'-':($diff<=0?'Ya':'Tidak'),'No. Surat Jalan'=>$g->delivery_note_no ?: '-','Kondisi'=>$g->condition,'Bukti Penerimaan'=>$att?"$att file":'Belum ada','Penerima'=>$g->receiver_name];
                })->values()->all();
            case 'executive-summary':
                $o = self::overview(); $k=$o['kpis'];
                return [
                    ['Indikator'=>'Total Nilai Pengadaan YTD','Nilai'=>$k['total_ytd']],
                    ['Indikator'=>'Total Nilai Pengadaan MTD','Nilai'=>$k['total_mtd']],
                    ['Indikator'=>'Jumlah PR Aktif','Nilai'=>$k['pr_active']],
                    ['Indikator'=>'Jumlah PO Diterbitkan YTD','Nilai'=>$k['po_issued_ytd']],
                    ['Indikator'=>'Total Cost Saving','Nilai'=>$k['total_saving']],
                    ['Indikator'=>'Jumlah Vendor Aktif','Nilai'=>$k['vendor_active']],
                    ['Indikator'=>'Peringatan Dokumen Kadaluarsa (≤60 hari/expired)','Nilai'=>$k['expiry_warnings']],
                ];
            default: return [];
        }
    }

    public static function overview(): array {
        $year = date('Y'); $ym = date('Y-m');
        $valid = ['Draft','Ditolak','Dibatalkan','Revisi'];
        $totalYtd = (float)DB::table('purchase_orders')->whereNotIn('status',$valid)->whereYear('order_date',$year)->sum('grand_total');
        $totalMtd = (float)DB::table('purchase_orders')->whereNotIn('status',$valid)->whereYear('order_date',$year)->whereMonth('order_date',(int)date('m'))->sum('grand_total');
        $poIssued = (int)DB::table('purchase_orders')->whereNotIn('status',$valid)->whereYear('order_date',$year)->count();
        $prActive = (int)DB::table('purchase_requests')->whereNotIn('status',['Selesai','Ditolak'])->count();
        $vendorActive = (int)DB::table('vendors')->where('status','Aktif')->count();
        $cfg = Api::setting('expiry',['yellow_days'=>60]);
        $expiryWarnings = DB::table('vendor_documents')->where('lifetime',0)->whereNotNull('expiry_date')->get()->filter(function($d) use($cfg){ $days=self::daysUntil($d->expiry_date); return $days!==null && $days <= ($cfg['yellow_days']??60); })->count();
        $totalSaving = 0;
        foreach (self::loadRfqs() as $r) {
            if (!count($r->awards)) continue;
            $estimate = collect($r->items)->sum(fn($i)=>(float)$i->qty*(float)$i->est_price);
            $poSum = (float)DB::table('purchase_orders')->where('rfq_id',$r->id)->sum('grand_total');
            if ($poSum > 0) $totalSaving += $estimate - $poSum;
        }
        $trend = DB::table('purchase_orders')->select(DB::raw("SUBSTR(order_date,1,7) as bulan"), DB::raw('COALESCE(SUM(grand_total),0) as total'))->whereNotIn('status',$valid)->whereYear('order_date',$year)->groupBy('bulan')->orderBy('bulan')->get();
        $trend12=[]; for($m=1;$m<=12;$m++){ $key=$year.'-'.str_pad((string)$m,2,'0',STR_PAD_LEFT); $found=$trend->firstWhere('bulan',$key); $trend12[]=['bulan'=>$key,'total'=>$found?(float)$found->total:0]; }

        $trendType = DB::table('po_items as poi')
            ->join('purchase_orders as po','po.id','=','poi.po_id')
            ->leftJoin('items as i','i.id','=','poi.item_id')
            ->whereNotIn('po.status',$valid)
            ->whereYear('po.order_date',$year)
            ->select(DB::raw("SUBSTR(po.order_date,1,7) as bulan"), DB::raw("COALESCE(i.type,'Barang') as type"), DB::raw('COALESCE(SUM(poi.line_total),0) as total'))
            ->groupBy('bulan','type')->orderBy('bulan')->get();
        $trendType12=[];
        for($m=1;$m<=12;$m++){
            $key=$year.'-'.str_pad((string)$m,2,'0',STR_PAD_LEFT);
            $barang=(float)($trendType->first(fn($r)=>$r->bulan===$key && strtolower((string)$r->type)==='barang')->total ?? 0);
            $jasa=(float)($trendType->first(fn($r)=>$r->bulan===$key && strtolower((string)$r->type)==='jasa')->total ?? 0);
            $trendType12[]=['bulan'=>$key,'barang'=>$barang,'jasa'=>$jasa,'total'=>$barang+$jasa];
        }
        $comp = DB::table('po_items as poi')->join('purchase_orders as po','po.id','=','poi.po_id')->leftJoin('items as i','i.id','=','poi.item_id')->whereNotIn('po.status',$valid)->select(DB::raw("COALESCE(i.type,'Barang') as type"), DB::raw('COALESCE(SUM(poi.line_total),0) as total'))->groupBy('type')->get();
        $topVendors = array_slice(self::run('spend-vendor',[]),0,5);
        $topCategories = array_slice(self::run('spend-category',[]),0,5);
        $poAwaiting = (int)DB::table('purchase_orders')->whereIn('status',['Menunggu Persetujuan Manager','Menunggu Persetujuan Direksi'])->count();
        $prAwaiting = (int)DB::table('purchase_requests')->where('status','Menunggu Persetujuan')->count();
        return [
            'kpis'=>['total_ytd'=>$totalYtd,'total_mtd'=>$totalMtd,'pr_active'=>$prActive,'po_issued_ytd'=>$poIssued,'total_saving'=>$totalSaving,'vendor_active'=>$vendorActive,'expiry_warnings'=>$expiryWarnings,'po_awaiting_approval'=>$poAwaiting,'pr_awaiting_approval'=>$prAwaiting],
            'trend_po_per_month'=>$trend12,
            'trend_po_per_month_by_type'=>$trendType12,
            'composition_barang_jasa'=>$comp,
            'top_vendors'=>$topVendors,
            'top_categories'=>$topCategories,
        ];
    }
}
