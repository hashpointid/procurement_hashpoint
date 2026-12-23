<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\Jwt;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class ProcurementFlowTest extends TestCase
{
    use RefreshDatabase;

    private function tokenFor(User $user): string
    {
        return Jwt::sign(['sub' => $user->id, 'role' => $user->role, 'email' => $user->email]);
    }

    private function actingAsRole(string $role, array $attrs = []): User
    {
        $user = User::create(array_merge([
            'name' => ucfirst(strtolower($role)),
            'email' => strtolower($role).'@test.local',
            'password' => Hash::make('password'),
            'role' => $role,
            'is_active' => true,
        ], $attrs));

        return $user;
    }

    private function seedMasters(): array
    {
        $deptId = DB::table('departments')->insertGetId(['code' => 'OPS', 'name' => 'Operasional', 'status' => 'Aktif']);
        $whId = DB::table('warehouses')->insertGetId(['code' => 'WH1', 'name' => 'Gudang Utama', 'location' => 'Jakarta', 'is_active' => 1, 'created_at' => now(), 'updated_at' => now()]);
        $vendorId = DB::table('vendors')->insertGetId(['code' => 'V001', 'name' => 'Vendor A', 'status' => 'Aktif', 'pic_name' => 'PIC', 'pic_email' => 'pic@vendor.test', 'created_at' => now(), 'updated_at' => now()]);
        $itemId = DB::table('items')->insertGetId(['code' => 'BRG-001', 'name' => 'Kertas A4', 'type' => 'Barang', 'uom' => 'Rim', 'ref_price' => 50000, 'status' => 'Aktif', 'created_at' => now(), 'updated_at' => now()]);
        $catId = DB::table('procurement_categories')->insertGetId(['code' => 'ATK', 'name' => 'ATK', 'type' => 'Barang', 'status' => 'Aktif']);
        // settings needed for numbering/approval
        DB::table('settings')->insert([
            ['k' => 'approval', 'v' => json_encode(['manager_limit' => 999999999, 'pr_require_manager' => true])],
            ['k' => 'numbering', 'v' => json_encode(['pr' => 'PR', 'rfq' => 'RFQ', 'po' => 'PO', 'grn' => 'GRN', 'mr' => 'MR'])],
            ['k' => 'company', 'v' => json_encode(['name' => 'Test Co', 'address' => 'Jakarta'])],
        ]);

        return compact('deptId', 'whId', 'vendorId', 'itemId', 'catId');
    }

    public function test_end_to_end_pr_rfq_po_grn_stock_and_mr(): void
    {
        $m = $this->seedMasters();
        $requester = $this->actingAsRole('REQUESTER');
        $manager = $this->actingAsRole('MANAGER');
        $buyer = $this->actingAsRole('BUYER');
        $warehouse = $this->actingAsRole('WAREHOUSE');

        // 1) Create PR (draft)
        $prRes = $this->withToken($this->tokenFor($requester))->postJson('/api/purchase-requests', [
            'request_date' => now()->toDateString(),
            'need_date' => now()->addDays(7)->toDateString(),
            'dept_id' => $m['deptId'],
            'warehouse_id' => $m['whId'],
            'priority' => 'Normal',
            'description' => 'Kebutuhan ATK',
            'items' => [
                ['item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 10, 'uom' => 'Rim', 'est_price' => 50000],
            ],
        ]);
        $prRes->assertStatus(201);
        $prId = $prRes->json('id');

        // submit PR
        $this->withToken($this->tokenFor($requester))->postJson("/api/purchase-requests/{$prId}/submit")
            ->assertOk()->assertJson(['status' => 'Menunggu Persetujuan']);

        // manager approves
        $this->withToken($this->tokenFor($manager))->postJson("/api/purchase-requests/{$prId}/approve")
            ->assertOk()->assertJson(['status' => 'Disetujui']);

        // 2) RFQ
        $rfqRes = $this->withToken($this->tokenFor($buyer))->postJson('/api/rfqs', [
            'pr_ids' => [$prId],
            'category_id' => $m['catId'],
            'payment_terms' => 'TOP 30 Hari',
            'delivery_terms' => 'Franco',
            'notes' => 'RFQ test',
            'items' => [
                ['pr_item_id' => DB::table('pr_items')->where('pr_id', $prId)->value('id'), 'item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 10, 'uom' => 'Rim', 'est_price' => 50000],
            ],
        ]);
        $rfqRes->assertStatus(201);
        $rfqId = $rfqRes->json('id');

        // attach vendor + send invitation
        DB::table('rfq_vendors')->insertOrIgnore(['rfq_id' => $rfqId, 'vendor_id' => $m['vendorId'], 'invited_at' => now(), 'responded' => 0]);
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/send-invitations")->assertOk();

        // submit offer
        $offerRes = $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/offers", [
            'vendor_id' => $m['vendorId'],
            'payment_terms' => 'TOP 30 Hari',
            'lead_time_days' => 3,
            'notes' => 'Offer test',
            'items' => [
                ['rfq_item_id' => DB::table('rfq_items')->where('rfq_id', $rfqId)->value('id'), 'unit_price' => 48000],
            ],
        ]);
        $offerRes->assertStatus(201);

        // award
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/award", [
            'awards' => [
                ['vendor_id' => $m['vendorId'], 'reason' => 'Harga terbaik'],
            ],
        ])->assertOk();

        // 3) PO from RFQ
        $poRes = $this->withToken($this->tokenFor($buyer))->postJson('/api/purchase-orders/from-rfq', [
            'rfq_id' => $rfqId,
        ]);
        $poRes->assertStatus(201);
        $po = $poRes->json('0');
        $this->assertNotEmpty($po['id']);
        $poId = $po['id'];
        $this->assertSame($rfqId, $po['rfq_id']);

        // submit PO
        $this->withToken($this->tokenFor($buyer))->postJson("/api/purchase-orders/{$poId}/submit")
            ->assertOk();
        // approve PO (manager, limit high)
        $this->withToken($this->tokenFor($manager))->postJson("/api/purchase-orders/{$poId}/approve", ['note' => 'OK'])
            ->assertOk()->assertJson(['status' => 'Disetujui']);

        // 4) GRN
        $poDetail = $this->withToken($this->tokenFor($buyer))->getJson("/api/purchase-orders/{$poId}")->assertOk()->json();
        $poItem = $poDetail['items'][0];
        $grnRes = $this->withToken($this->tokenFor($warehouse))->postJson('/api/goods-receipts', [
            'po_id' => $poId,
            'receipt_date' => now()->toDateString(),
            'warehouse_id' => $m['whId'],
            'notes' => 'Terima barang',
            'items' => [
                ['po_item_id' => $poItem['id'], 'item_id' => $poItem['item_id'], 'qty_ordered' => $poItem['qty'], 'qty_received' => $poItem['qty'], 'uom' => $poItem['uom'], 'condition' => 'Baik'],
            ],
        ]);
        $grnRes->assertStatus(201)->assertJson(['status' => 'Pending']);
        $grnId = $grnRes->json('id');

        // approve GRN -> stock in
        $this->withToken($this->tokenFor($warehouse))->postJson("/api/goods-receipts/{$grnId}/approve")
            ->assertOk()->assertJson(['status' => 'Closed']);

        $stock = DB::table('warehouse_stocks')->where('warehouse_id', $m['whId'])->where('item_id', $m['itemId'])->value('qty_on_hand');
        $this->assertEquals(10.0, (float) $stock);

        // PO should be closed and PR should be completed
        $this->assertSame('Selesai', DB::table('purchase_orders')->where('id', $poId)->value('status'));
        $this->assertSame('Selesai', DB::table('purchase_requests')->where('id', $prId)->value('status'));

        // 5) MR (stock out)
        $mrRes = $this->withToken($this->tokenFor($requester))->postJson('/api/material-requests', [
            'request_date' => now()->toDateString(),
            'dept_id' => $m['deptId'],
            'warehouse_id' => $m['whId'],
            'description' => 'Minta kertas',
            'items' => [
                ['item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 2, 'uom' => 'Rim'],
            ],
        ]);
        $mrRes->assertStatus(201);
        $mrId = $mrRes->json('id');
        $this->withToken($this->tokenFor($requester))->postJson("/api/material-requests/{$mrId}/submit")->assertOk();
        $this->withToken($this->tokenFor($manager))->postJson("/api/material-requests/{$mrId}/approve")->assertOk();
        $this->withToken($this->tokenFor($warehouse))->postJson("/api/material-requests/{$mrId}/issue", [
            'items' => [
                ['id' => DB::table('material_request_items')->where('mr_id', $mrId)->value('id'), 'qty_issued' => 2],
            ],
        ])->assertOk()->assertJson(['status' => 'Dikeluarkan']);

        $stockAfter = DB::table('warehouse_stocks')->where('warehouse_id', $m['whId'])->where('item_id', $m['itemId'])->value('qty_on_hand');
        $this->assertEquals(8.0, (float) $stockAfter);
    }

    public function test_po_blocks_over_pr_remaining_qty(): void
    {
        $m = $this->seedMasters();
        $requester = $this->actingAsRole('REQUESTER');
        $manager = $this->actingAsRole('MANAGER');
        $buyer = $this->actingAsRole('BUYER');

        $prRes = $this->withToken($this->tokenFor($requester))->postJson('/api/purchase-requests', [
            'request_date' => now()->toDateString(),
            'need_date' => now()->addDays(7)->toDateString(),
            'dept_id' => $m['deptId'],
            'warehouse_id' => $m['whId'],
            'priority' => 'Normal',
            'description' => 'PR split',
            'items' => [
                ['item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 5, 'uom' => 'Rim', 'est_price' => 50000],
            ],
        ])->assertStatus(201);
        $prId = $prRes->json('id');
        $this->withToken($this->tokenFor($requester))->postJson("/api/purchase-requests/{$prId}/submit")->assertOk();
        $this->withToken($this->tokenFor($manager))->postJson("/api/purchase-requests/{$prId}/approve")->assertOk();

        $rfqRes = $this->withToken($this->tokenFor($buyer))->postJson('/api/rfqs', [
            'pr_ids' => [$prId],
            'category_id' => $m['catId'],
            'items' => [
                ['pr_item_id' => DB::table('pr_items')->where('pr_id', $prId)->value('id'), 'item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 5, 'uom' => 'Rim', 'est_price' => 50000],
            ],
        ])->assertStatus(201);
        $rfqId = $rfqRes->json('id');
        DB::table('rfq_vendors')->insertOrIgnore(['rfq_id' => $rfqId, 'vendor_id' => $m['vendorId'], 'invited_at' => now(), 'responded' => 0]);
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/send-invitations")->assertOk();
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/offers", [
            'vendor_id' => $m['vendorId'], 'payment_terms' => 'TOP 30 Hari', 'lead_time_days' => 1,
            'items' => [['rfq_item_id' => DB::table('rfq_items')->where('rfq_id', $rfqId)->value('id'), 'unit_price' => 50000]],
        ])->assertStatus(201);
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/award", ['awards' => [['vendor_id' => $m['vendorId'], 'reason' => 'ok']]])->assertOk();

        // PO pertama ambil 3
        $prItemId = DB::table('pr_items')->where('pr_id', $prId)->value('id');
        $po1 = $this->withToken($this->tokenFor($buyer))->postJson('/api/purchase-orders', [
            'vendor_id' => $m['vendorId'], 'rfq_id' => $rfqId, 'pr_ids' => [$prId], 'order_date' => now()->toDateString(),
            'payment_terms' => 'TOP 30 Hari',
            'items' => [['pr_item_id' => $prItemId, 'item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 3, 'uom' => 'Rim', 'unit_price' => 50000]],
        ]);
        $po1->assertStatus(201);

        // PO kedua coba ambil 3 (sisa hanya 2) -> harus ditolak
        $po2 = $this->withToken($this->tokenFor($buyer))->postJson('/api/purchase-orders', [
            'vendor_id' => $m['vendorId'], 'rfq_id' => $rfqId, 'pr_ids' => [$prId], 'order_date' => now()->toDateString(),
            'payment_terms' => 'TOP 30 Hari',
            'items' => [['pr_item_id' => $prItemId, 'item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 3, 'uom' => 'Rim', 'unit_price' => 50000]],
        ]);
        $po2->assertStatus(422);
        $this->assertStringContainsString('melebihi sisa PR', (string) $po2->json('error'));
    }

    public function test_po_submit_blocks_when_remaining_qty_already_consumed(): void
    {
        $m = $this->seedMasters();
        $requester = $this->actingAsRole('REQUESTER');
        $manager = $this->actingAsRole('MANAGER');
        $buyer = $this->actingAsRole('BUYER');

        $prRes = $this->withToken($this->tokenFor($requester))->postJson('/api/purchase-requests', [
            'request_date' => now()->toDateString(),
            'need_date' => now()->addDays(7)->toDateString(),
            'dept_id' => $m['deptId'],
            'warehouse_id' => $m['whId'],
            'priority' => 'Normal',
            'description' => 'PR split submit guard',
            'items' => [
                ['item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 5, 'uom' => 'Rim', 'est_price' => 50000],
            ],
        ])->assertStatus(201);
        $prId = $prRes->json('id');
        $this->withToken($this->tokenFor($requester))->postJson("/api/purchase-requests/{$prId}/submit")->assertOk();
        $this->withToken($this->tokenFor($manager))->postJson("/api/purchase-requests/{$prId}/approve")->assertOk();

        $prItemId = DB::table('pr_items')->where('pr_id', $prId)->value('id');
        $rfqRes = $this->withToken($this->tokenFor($buyer))->postJson('/api/rfqs', [
            'pr_ids' => [$prId], 'category_id' => $m['catId'],
            'items' => [['pr_item_id' => $prItemId, 'item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 5, 'uom' => 'Rim', 'est_price' => 50000]],
        ])->assertStatus(201);
        $rfqId = $rfqRes->json('id');
        DB::table('rfq_vendors')->insertOrIgnore(['rfq_id' => $rfqId, 'vendor_id' => $m['vendorId'], 'invited_at' => now(), 'responded' => 0]);
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/offers", [
            'vendor_id' => $m['vendorId'], 'payment_terms' => 'TOP 30 Hari', 'lead_time_days' => 1,
            'items' => [['rfq_item_id' => DB::table('rfq_items')->where('rfq_id', $rfqId)->value('id'), 'unit_price' => 50000]],
        ])->assertStatus(201);
        $this->withToken($this->tokenFor($buyer))->postJson("/api/rfqs/{$rfqId}/award", ['awards' => [['vendor_id' => $m['vendorId'], 'reason' => 'ok']]])->assertOk();

        // PO valid (qty = sisa PR) bisa dibuat dan submit.
        $po1 = $this->withToken($this->tokenFor($buyer))->postJson('/api/purchase-orders', [
            'vendor_id' => $m['vendorId'], 'rfq_id' => $rfqId, 'pr_ids' => [$prId], 'order_date' => now()->toDateString(), 'payment_terms' => 'TOP 30 Hari',
            'items' => [['pr_item_id' => $prItemId, 'item_id' => $m['itemId'], 'description' => 'Kertas A4', 'qty' => 5, 'uom' => 'Rim', 'unit_price' => 50000]],
        ])->assertStatus(201);
        $po1Id = $po1->json('id');
        $this->withToken($this->tokenFor($buyer))->postJson("/api/purchase-orders/{$po1Id}/submit")->assertOk();

        // Simulasi draft lama yang konflik (melebihi sisa PR) -> submit harus ditolak.
        $po2Id = DB::table('purchase_orders')->insertGetId([
            'number' => 'PO-TEST-2', 'order_date' => now()->toDateString(), 'rfq_id' => $rfqId, 'pr_ids' => json_encode([$prId]),
            'vendor_id' => $m['vendorId'], 'payment_terms' => 'TOP 30 Hari', 'status' => 'Draft', 'subtotal' => 50000, 'grand_total' => 50000,
            'created_by' => $buyer->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('po_items')->insert([
            'po_id' => $po2Id, 'item_id' => $m['itemId'], 'pr_item_id' => $prItemId, 'description' => 'Kertas A4', 'qty' => 1, 'uom' => 'Rim', 'unit_price' => 50000, 'line_total' => 50000,
        ]);

        $submit = $this->withToken($this->tokenFor($buyer))->postJson("/api/purchase-orders/{$po2Id}/submit");
        $submit->assertStatus(422);
        $this->assertStringContainsString('melebihi sisa PR', (string) $submit->json('error'));
    }
}
