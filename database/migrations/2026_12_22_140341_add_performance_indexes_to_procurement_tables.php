<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $add = function (string $table, string $index, array $cols): void {
            if (! Schema::hasTable($table)) {
                return;
            }
            $existing = collect(Schema::getIndexes($table))->pluck('name')->all();
            if (in_array($index, $existing, true)) {
                return;
            }
            Schema::table($table, function (Blueprint $blueprint) use ($cols, $index) {
                $blueprint->index($cols, $index);
            });
        };

        $add('purchase_requests', 'pr_status_date_idx', ['status', 'request_date']);
        $add('purchase_requests', 'pr_dept_id_idx', ['dept_id']);
        $add('purchase_requests', 'pr_requester_id_idx', ['requester_id']);
        $add('purchase_orders', 'po_status_date_idx', ['status', 'order_date']);
        $add('purchase_orders', 'po_vendor_id_idx', ['vendor_id']);
        $add('purchase_orders', 'po_rfq_id_idx', ['rfq_id']);
        $add('purchase_orders', 'po_created_by_idx', ['created_by']);
        $add('po_items', 'po_items_po_id_idx', ['po_id']);
        $add('po_items', 'po_items_item_id_idx', ['item_id']);
        $add('goods_receipts', 'grn_po_id_idx', ['po_id']);
        $add('goods_receipts', 'grn_status_date_idx', ['status', 'receipt_date']);
        $add('goods_receipts', 'grn_warehouse_id_idx', ['warehouse_id']);
        $add('grn_items', 'grn_items_grn_id_idx', ['grn_id']);
        $add('grn_items', 'grn_items_po_item_id_idx', ['po_item_id']);
        $add('stock_movements', 'stock_movements_wh_item_idx', ['warehouse_id', 'item_id']);
        $add('stock_movements', 'stock_movements_ref_idx', ['ref_type', 'ref_id']);
        $add('material_requests', 'mr_status_date_idx', ['status', 'request_date']);
        $add('material_requests', 'mr_warehouse_id_idx', ['warehouse_id']);
        $add('rfqs', 'rfqs_status_idx', ['status']);
        $add('rfqs', 'rfqs_created_at_idx', ['created_at']);
    }

    public function down(): void
    {
        $drop = function (string $table, string $index): void {
            if (! Schema::hasTable($table)) {
                return;
            }
            $existing = collect(Schema::getIndexes($table))->pluck('name')->all();
            if (! in_array($index, $existing, true)) {
                return;
            }
            Schema::table($table, function (Blueprint $blueprint) use ($index) {
                $blueprint->dropIndex($index);
            });
        };

        foreach ([
            ['purchase_requests', 'pr_status_date_idx'],
            ['purchase_requests', 'pr_dept_id_idx'],
            ['purchase_requests', 'pr_requester_id_idx'],
            ['purchase_orders', 'po_status_date_idx'],
            ['purchase_orders', 'po_vendor_id_idx'],
            ['purchase_orders', 'po_rfq_id_idx'],
            ['purchase_orders', 'po_created_by_idx'],
            ['po_items', 'po_items_po_id_idx'],
            ['po_items', 'po_items_item_id_idx'],
            ['goods_receipts', 'grn_po_id_idx'],
            ['goods_receipts', 'grn_status_date_idx'],
            ['goods_receipts', 'grn_warehouse_id_idx'],
            ['grn_items', 'grn_items_grn_id_idx'],
            ['grn_items', 'grn_items_po_item_id_idx'],
            ['stock_movements', 'stock_movements_wh_item_idx'],
            ['stock_movements', 'stock_movements_ref_idx'],
            ['material_requests', 'mr_status_date_idx'],
            ['material_requests', 'mr_warehouse_id_idx'],
            ['rfqs', 'rfqs_status_idx'],
            ['rfqs', 'rfqs_created_at_idx'],
        ] as [$table, $index]) {
            $drop($table, $index);
        }
    }
};
