<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $now = now();
        $d = fn(int $offset) => date('Y-m-d', strtotime(($offset >= 0 ? '+' : '') . $offset . ' day'));

        $defaultPermissions = [
            'SUPER_ADMIN' => ['*' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1,'export'=>1,'approve'=>1]],
            'REQUESTER' => [
                'dashboard' => ['read'=>1],
                'purchase_requests' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1],
                'master' => ['read'=>1],
                'notifications' => ['read'=>1,'update'=>1],
            ],
            'BUYER' => [
                'dashboard' => ['read'=>1],
                'master' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1,'export'=>1],
                'vendor_documents' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1,'export'=>1],
                // Purchasing memonitor PR (read), approval PR oleh Manager Departemen
                'purchase_requests' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1],
                'rfqs' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1,'export'=>1],
                'purchase_orders' => ['create'=>1,'read'=>1,'update'=>1,'export'=>1],
                'goods_receipts' => ['read'=>1], 'reports' => ['read'=>1,'export'=>1],
                'evaluations' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1],
                'notifications' => ['read'=>1,'update'=>1],
            ],
            'MANAGER' => [
                'dashboard' => ['read'=>1], 'master' => ['read'=>1,'export'=>1], 'vendor_documents' => ['read'=>1,'update'=>1],
                'purchase_requests' => ['read'=>1,'approve'=>1], 'rfqs' => ['read'=>1,'export'=>1],
                'purchase_orders' => ['read'=>1,'approve'=>1,'export'=>1], 'goods_receipts' => ['read'=>1],
                'reports' => ['read'=>1,'export'=>1], 'evaluations' => ['read'=>1,'export'=>1],
                'notifications' => ['read'=>1,'update'=>1],
            ],
            'WAREHOUSE' => [
                'dashboard' => ['read'=>1], 'purchase_orders' => ['read'=>1],
                'goods_receipts' => ['create'=>1,'read'=>1,'update'=>1,'delete'=>1,'export'=>1],
                'notifications' => ['read'=>1,'update'=>1],
            ],
            'DIRECTION' => [
                'dashboard' => ['read'=>1], 'reports' => ['read'=>1,'export'=>1],
                'purchase_orders' => ['read'=>1,'approve'=>1,'export'=>1],
                'purchase_requests' => ['read'=>1], 'rfqs' => ['read'=>1],
                'evaluations' => ['read'=>1,'export'=>1],
                'notifications' => ['read'=>1,'update'=>1],
            ],
        ];

        $settings = [
            'company' => ['name'=>'PT Contoh Industri Nusantara','address'=>'Jl. Merdeka No. 88, Jakarta Selatan','logo_text'=>'CIN','npwp'=>'01.234.567.8-091.000','email'=>'procurement@contohindustri.co.id','phone'=>'(021) 555-0100'],
            'tax_currency' => ['ppn_percent'=>11,'currency'=>'IDR','currency_symbol'=>'Rp'],
            'numbering' => ['pr'=>'PR/{YYYY}/{MM}/{0001}','rfq'=>'RFQ/{YYYY}/{MM}/{0001}','po'=>'PO/{YYYY}/{MM}/{0001}','grn'=>'GRN/{YYYY}/{MM}/{0001}','vendor'=>'VND/{YYYY}/{0001}'],
            'expiry' => ['yellow_days'=>60,'notify_at'=>[60,30,7],'cc_vendor_pic'=>false],
            'approval' => ['manager_limit'=>50000000,'director_limit'=>500000000,'sla_hours'=>24,'grn_tolerance_percent'=>0],
            'smtp' => ['host'=>'','port'=>587,'user'=>'','pass'=>'','from_name'=>'Procurement System','from_email'=>'','use_tls'=>true],
            'evaluation_criteria' => [
                ['name'=>'Kualitas Barang/Jasa','weight'=>35],
                ['name'=>'Ketepatan Waktu Pengiriman','weight'=>30],
                ['name'=>'Harga & Daya Saing','weight'=>20],
                ['name'=>'Layanan Purna Jual & Responsivitas','weight'=>15],
            ],
            'permissions' => $defaultPermissions,
        ];
        foreach ($settings as $k=>$v) DB::table('settings')->updateOrInsert(['k'=>$k],['v'=>json_encode($v)]);

        $depts = [['IT','Teknologi Informasi'],['GA','General Affairs'],['OPS','Operasional'],['KEU','Keuangan'],['PRD','Produksi']];
        foreach ($depts as [$code,$name]) DB::table('departments')->updateOrInsert(['code'=>$code],['name'=>$name,'status'=>'Aktif']);
        $deptId = fn($code) => DB::table('departments')->where('code',$code)->value('id');

        $users = [
            // SUPER_ADMIN: kelola sistem penuh (master, user, setting, audit)
            ['Super Admin','admin@proc.local','Admin@123','SUPER_ADMIN','IT','IT Admin / Super Admin'],

            // REQUESTER: user departemen pemohon PR
            ['Rina - GA','requester@proc.local','Requester@123','REQUESTER','GA','Staff General Affairs (Pemohon PR)'],
            ['Agus - IT','requester.it@proc.local','Requester@123','REQUESTER','IT','Staff IT (Pemohon PR)'],
            ['Dewi - Produksi','requester.prd@proc.local','Requester@123','REQUESTER','PRD','Staff Produksi (Pemohon PR)'],

            // BUYER/Purchasing: monitor PR + proses RFQ/PO/evaluasi vendor
            ['Budi - Purchasing','buyer@proc.local','Buyer@123','BUYER','OPS','Staff Purchasing (Monitor PR & Proses Pengadaan)'],

            // MANAGER: manager departemen reviewer/approver PR (dan approval PO sesuai aturan)
            ['Sari - Manager GA','manager@proc.local','Manager@123','MANAGER','GA','Manager Departemen GA (Approver PR)'],
            ['Hendra - Manager Operasional','manager.ops@proc.local','Manager@123','MANAGER','OPS','Manager Operasional (Approver PR/PO)'],

            // WAREHOUSE: penerimaan barang / GRN
            ['Joko - Gudang','gudang@proc.local','Gudang@123','WAREHOUSE','OPS','Staff Gudang / Penerima Barang'],

            // DIRECTION: direksi, approval nilai besar & monitoring laporan
            ['Direksi','direksi@proc.local','Direksi@123','DIRECTION','KEU','Direktur / Manajemen'],
        ];
        foreach ($users as [$name,$email,$pw,$role,$dept,$pos]) {
            DB::table('users')->updateOrInsert(['email'=>$email],[
                'name'=>$name,'password'=>Hash::make($pw),'role'=>$role,'dept_id'=>$deptId($dept),'position'=>$pos,'is_active'=>1,'created_at'=>$now,'updated_at'=>$now
            ]);
        }
        $userId = fn($email) => DB::table('users')->where('email',$email)->value('id');

        foreach ([['PT','Perseroan Terbatas','Badan usaha berbadan hukum'],['CV','Commanditaire Vennootschap','Persekutuan komanditer'],['PERORANGAN','Perorangan','Usaha perorangan'],['KOPERASI','Koperasi','Badan usaha koperasi'],['PRINSIPAL','Prinsipal','Pemilik merek/produk'],['DISTRIBUTOR','Distributor Resmi','Distributor resmi pabrikan']] as [$code,$name,$desc])
            DB::table('vendor_types')->updateOrInsert(['code'=>$code],['name'=>$name,'description'=>$desc,'status'=>'Aktif']);
        foreach ([['KON-SIPIL','Kontraktor Sipil','Konstruksi & sipil'],['IT-SOL','Penyedia IT','Perangkat keras & lunak'],['ATK','Alat Tulis Kantor','ATK & kebutuhan kantor'],['KONSULTAN','Jasa Konsultasi','Konsultasi manajemen/teknis'],['MAINT','Jasa Pemeliharaan','Maintenance & servis']] as [$code,$name,$desc])
            DB::table('vendor_categories')->updateOrInsert(['code'=>$code],['name'=>$name,'description'=>$desc,'status'=>'Aktif']);
        foreach ([['CAPEX','Barang Modal (CAPEX)','Barang','5-1100','CAP'],['OPEX-BHP','Barang Habis Pakai (OPEX)','Barang','5-2100','OPX'],['JASA-MAINT','Jasa Pemeliharaan','Jasa','5-3100','JMT'],['JASA-PRO','Jasa Profesional','Jasa','5-3200','JSP']] as [$code,$name,$type,$acct,$sku])
            DB::table('procurement_categories')->updateOrInsert(['code'=>$code],['name'=>$name,'type'=>$type,'default_budget_account'=>$acct,'sku_prefix'=>$sku,'status'=>'Aktif']);

        $catId = fn($code) => DB::table('procurement_categories')->where('code',$code)->value('id');
        $vtId = fn($code) => DB::table('vendor_types')->where('code',$code)->value('id');
        $vcId = fn($code) => DB::table('vendor_categories')->where('code',$code)->value('id');

        $items = [
            ['LAP-001','Laptop Bisnis 14 inch','Barang','CAPEX','Unit',12500000,'Intel Core i5, RAM 16GB, SSD 512GB, garansi 3 tahun'],
            ['PRN-001','Printer Laser Multifungsi','Barang','CAPEX','Unit',8500000,'Print/scan/copy, duplex, Wi-Fi'],
            ['ATK-001','Paket ATK Kantor (Box)','Barang','OPEX-BHP','Box',750000,'Pulpen, kertas A4 80gsm, map, stapler, lakban'],
            ['AC-001','Jasa Maintenance AC Split','Jasa','JASA-MAINT','Paket',350000,'Cuci + servis 10 unit AC, garansi 90 hari'],
            ['NET-001','Jasa Instalasi & Konfigurasi Jaringan','Jasa','JASA-PRO','Paket',15000000,'Instalasi LAN/Wi-Fi 50 titik, dokumentasi'],
            ['SRV-001','Server Rack Mount 2U','Barang','CAPEX','Unit',48000000,'2x Xeon, RAM 64GB, SSD RAID'],
        ];
        foreach ($items as $r) DB::table('items')->updateOrInsert(['code'=>$r[0]],['name'=>$r[1],'type'=>$r[2],'category_id'=>$catId($r[3]),'uom'=>$r[4],'ref_price'=>$r[5],'spec'=>$r[6],'status'=>'Aktif','created_at'=>$now,'updated_at'=>$now]);
        $itemId = fn($code) => DB::table('items')->where('code',$code)->value('id');

        $vendors = [
            ['VND/2026/0001','PT Teknologi Nusantara','PT',['IT-SOL'],'31.123.456.7-012.000','9120001234567','Jl. Sudirman Kav. 52, Jakarta','Jakarta Selatan','Andi Pratama','Sales Manager','0812-3456-7890','sales@teknologi-nusantara.co.id','BCA','1234567890','PT Teknologi Nusantara','Aktif'],
            ['VND/2026/0002','CV Berkah Office Supply','CV',['ATK'],'32.234.567.8-013.000','9120001234568','Jl. Pasar Minggu No. 12, Jakarta','Jakarta Selatan','Dewi Lestari','Owner','0813-9876-5432','info@berkahoffice.co.id','Mandiri','1370012345678','CV Berkah Office Supply','Aktif'],
            ['VND/2026/0003','PT Artha Konstruksi','PT',['KON-SIPIL'],'33.345.678.9-014.000','9120001234569','Jl. MT Haryono No. 9, Bekasi','Bekasi','Rudi Hartono','Project Manager','0815-1112-2223','pm@arthakonstruksi.co.id','BRI','056701234567890','PT Artha Konstruksi','Aktif'],
            ['VND/2026/0004','PT Sinar Jaya Distributor','DISTRIBUTOR',['IT-SOL','ATK'],'34.456.789.0-015.000','9120001234570','Jl. Gajah Mada No. 21, Jakarta','Jakarta Barat','Maya Chen','Key Account','0816-3334-4445','order@sinarjaya.co.id','BCA','2987654321','PT Sinar Jaya Distributor','Aktif'],
            ['VND/2026/0005','PT Bermasalah Sejahtera','PT',['KON-SIPIL'],'35.567.890.1-016.000','9120001234571','Jl. Kenanga No. 3, Bogor','Bogor','Slamet R.','Direktur','0817-5556-6667','x@bermasalah.co.id','BNI','0098765432','PT Bermasalah Sejahtera','Blacklist'],
            ['VND/2026/0006','Konsultan Maju Bersama','PERORANGAN',['KONSULTAN'],'36.678.901.2-017.000','9120001234572','Jl. Cendana No. 7, Bandung','Bandung','Fitri Rahmania','Konsultan','0818-7778-8889','fitri@majubersama.id','BCA','8765432109','Fitri Rahmania','Pending'],
        ];
        foreach ($vendors as $v) {
            DB::table('vendors')->updateOrInsert(['code'=>$v[0]],[
                'name'=>$v[1],'type_id'=>$vtId($v[2]),'npwp'=>$v[4],'nib'=>$v[5],'address'=>$v[6],'city_province'=>$v[7],'pic_name'=>$v[8],'pic_position'=>$v[9],'pic_phone'=>$v[10],'pic_email'=>$v[11],'bank_name'=>$v[12],'bank_account'=>$v[13],'bank_holder'=>$v[14],'status'=>$v[15],'notes'=>($v[15]==='Blacklist'?'Blacklist demo: kualitas buruk / sengketa.':'') ,'status_changed_at'=>$now,'created_at'=>$now,'updated_at'=>$now,
            ]);
            $vid = DB::table('vendors')->where('code',$v[0])->value('id');
            foreach ($v[3] as $c) DB::table('vendor_category_map')->insertOrIgnore(['vendor_id'=>$vid,'category_id'=>$vcId($c)]);
        }
        $vendorId = fn($name) => DB::table('vendors')->where('name',$name)->value('id');

        foreach ([['Pcs','Pcs'],['Unit','Unit'],['Box','Box'],['Paket','Paket'],['Set','Set'],['Kg','Kg'],['Meter','Meter'],['Lembar','Lembar'],['Buah','Buah'],['Batang','Batang']] as [$code,$name])
            DB::table('uom_units')->updateOrInsert(['code'=>$code],['name'=>$name,'status'=>'Aktif']);
        foreach ([['Akta Pendirian Perusahaan',1],['NIB / SIUP',1],['NPWP Perusahaan',1],['Sertifikat ISO 9001',0],['Sertifikat Keahlian (SBU)',0],['Surat Keterangan Domisili',1]] as [$name,$req])
            DB::table('doc_types')->updateOrInsert(['name'=>$name],['is_required'=>$req,'status'=>'Aktif']);
        $docTypeId = fn($name) => DB::table('doc_types')->where('name',$name)->value('id');

        $addDoc = function($vendor,$type,$num,$issueOff,$expiryOff,$status='Valid') use($vendorId,$docTypeId,$d,$now){
            DB::table('vendor_documents')->insert([
                'vendor_id'=>$vendorId($vendor),'doc_type_id'=>$docTypeId($type),'doc_number'=>$num,'issue_date'=>$d($issueOff),'expiry_date'=>$expiryOff===null?null:$d($expiryOff),'lifetime'=>$expiryOff===null?1:0,'verification_status'=>$status,'created_at'=>$now,'updated_at'=>$now,
            ]);
        };
        // seed docs only if none
        if (DB::table('vendor_documents')->count() == 0) {
            $addDoc('PT Teknologi Nusantara','NIB / SIUP','9120001234567',-400,10,'Valid');
            $addDoc('PT Teknologi Nusantara','NPWP Perusahaan','31.123.456.7-012.000',-700,null,'Valid');
            $addDoc('PT Teknologi Nusantara','Akta Pendirian Perusahaan','AHU-0012345',-900,null,'Valid');
            $addDoc('CV Berkah Office Supply','NIB / SIUP','9120001234568',-300,-5,'Kadaluarsa');
            $addDoc('CV Berkah Office Supply','NPWP Perusahaan','32.234.567.8-013.000',-600,400,'Valid');
            $addDoc('PT Artha Konstruksi','Sertifikat Keahlian (SBU)','SBU-2024-881',-200,25,'Valid');
            $addDoc('PT Sinar Jaya Distributor','Sertifikat ISO 9001','ISO-2023-442',-350,500,'Valid');
            $addDoc('Konsultan Maju Bersama','Akta Pendirian Perusahaan','AHU-0098765',-10,null,'Menunggu Review');
        }

        // Demo transaction chain
        if (DB::table('purchase_requests')->count() == 0) {
            $buyer=$userId('buyer@proc.local'); $req=$userId('requester@proc.local');
            $prId = DB::table('purchase_requests')->insertGetId(['number'=>'PR/2026/12/0001','request_date'=>$d(-6),'dept_id'=>$deptId('IT'),'requester_id'=>$req,'requester_name'=>'Rina - Unit Kerja','need_date'=>$d(7),'priority'=>'Normal','description'=>'Kebutuhan laptop untuk karyawan baru Divisi IT','status'=>'Disetujui','created_by'=>$req,'created_at'=>$now,'updated_at'=>$now]);
            $priId = DB::table('pr_items')->insertGetId(['pr_id'=>$prId,'item_id'=>$itemId('LAP-001'),'description'=>'Laptop Bisnis 14 inch','qty'=>10,'uom'=>'Unit','est_price'=>12500000,'line_total'=>125000000]);
            $rfqId = DB::table('rfqs')->insertGetId(['number'=>'RFQ/2026/12/0001','pr_ids'=>json_encode([(int)$prId]),'category_id'=>$catId('CAPEX'),'closing_at'=>$d(3).'T17:00','delivery_terms'=>'FOB alamat perusahaan','payment_terms'=>'TOP 30 hari','notes'=>'Penawaran harga laptop bisnis, garansi minimal 2 tahun','status'=>'Buka','sent_at'=>$d(-2).' 09:00:00','created_by'=>$buyer,'created_at'=>$now,'updated_at'=>$now]);
            $rfiId = DB::table('rfq_items')->insertGetId(['rfq_id'=>$rfqId,'pr_item_id'=>$priId,'item_id'=>$itemId('LAP-001'),'description'=>'Laptop Bisnis 14 inch','qty'=>10,'uom'=>'Unit','est_price'=>12500000]);
            foreach (['PT Teknologi Nusantara','PT Sinar Jaya Distributor'] as $vn) {
                $vid=$vendorId($vn); DB::table('rfq_vendors')->insertOrIgnore(['rfq_id'=>$rfqId,'vendor_id'=>$vid,'invited_at'=>$now,'responded'=>1]);
            }
            $mkOffer = function($vn,$price,$disc,$ship,$lead) use($vendorId,$rfqId,$rfiId,$d,$now){
                $vid=$vendorId($vn); $oid=DB::table('rfq_offers')->insertGetId(['rfq_id'=>$rfqId,'vendor_id'=>$vid,'discount_amount'=>$disc,'tax_percent'=>11,'lead_time_days'=>$lead,'validity_until'=>$d(30),'payment_terms'=>'TOP 30 hari','shipping_cost'=>$ship,'notes'=>'Harga termasuk garansi resmi','created_at'=>$now,'updated_at'=>$now]);
                DB::table('rfq_offer_items')->insert(['offer_id'=>$oid,'rfq_item_id'=>$rfiId,'unit_price'=>$price,'line_total'=>$price*10]);
                return $oid;
            };
            $mkOffer('PT Teknologi Nusantara',11800000,2000000,0,14);
            $mkOffer('PT Sinar Jaya Distributor',12150000,0,500000,21);

            DB::table('purchase_requests')->insert(['number'=>'PR/2026/12/0002','request_date'=>$d(-1),'dept_id'=>$deptId('GA'),'requester_id'=>$req,'requester_name'=>'Rina - Unit Kerja','need_date'=>$d(5),'priority'=>'Urgent','description'=>'Restock ATK kantor bulanan','status'=>'Draft','created_by'=>$req,'created_at'=>$now,'updated_at'=>$now]);

            $poDoneId = DB::table('purchase_orders')->insertGetId(['number'=>'PO/2026/11/0007','order_date'=>$d(-20),'rfq_id'=>null,'pr_ids'=>json_encode([(int)$prId]),'vendor_id'=>$vendorId('CV Berkah Office Supply'),'delivery_address'=>'Gudang Pusat - Jl. Merdeka No. 88','payment_terms'=>'TOP 30 hari','expected_delivery'=>$d(-12),'terms'=>'Pembayaran setelah BAST diterima.','discount_amount'=>0,'tax_percent'=>11,'shipping_cost'=>0,'subtotal'=>7500000,'grand_total'=>8325000,'status'=>'Selesai','created_by'=>$buyer,'approved_by'=>$userId('manager@proc.local'),'approved_at'=>$d(-19).' 00:00:00','created_at'=>$now,'updated_at'=>$now]);
            $poDoneItemId = DB::table('po_items')->insertGetId(['po_id'=>$poDoneId,'item_id'=>$itemId('ATK-001'),'description'=>'Paket ATK Kantor (Box)','qty'=>10,'uom'=>'Box','unit_price'=>750000,'line_total'=>7500000]);
            $grnId = DB::table('goods_receipts')->insertGetId(['number'=>'GRN/2026/11/0003','po_id'=>$poDoneId,'receipt_date'=>$d(-12),'receiver_name'=>'Joko - Gudang','delivery_note_no'=>'SJ-2026-1107','condition'=>'Baik','notes'=>'Diterima lengkap sesuai PO','created_by'=>$userId('gudang@proc.local'),'created_at'=>$now,'updated_at'=>$now]);
            DB::table('grn_items')->insert(['grn_id'=>$grnId,'po_item_id'=>$poDoneItemId,'qty_received'=>10,'condition'=>'Baik']);
            DB::table('evaluations')->insert(['vendor_id'=>$vendorId('CV Berkah Office Supply'),'po_id'=>$poDoneId,'evaluator_id'=>$buyer,'scores'=>json_encode(['Kualitas Barang/Jasa'=>5,'Ketepatan Waktu Pengiriman'=>4,'Harga & Daya Saing'=>4,'Layanan Purna Jual & Responsivitas'=>4]),'criteria'=>json_encode($settings['evaluation_criteria']),'total_score'=>86,'grade'=>'A','recommendation'=>'Lanjut kerjasama','notes'=>'Pengiriman tepat waktu, kualitas baik','created_at'=>$now,'updated_at'=>$now]);

            $year = date('Y');
            foreach ([['pr',$year,2],['rfq',$year,1],['po',$year,1],['grn',$year,1],['vendor',$year,6]] as [$k,$y,$v]) {
                DB::table('numbering_counters')->updateOrInsert(['k'=>$k.':'.$y],['v'=>$v]);
            }

            DB::table('notifications')->insert(['user_id'=>$userId('manager@proc.local'),'title'=>'Dokumen vendor mendekati kadaluarsa','body'=>'NIB PT Teknologi Nusantara berlaku 10 hari lagi (H-10).','link'=>'','is_read'=>0,'created_at'=>$now,'updated_at'=>$now]);
        }
    }
}
