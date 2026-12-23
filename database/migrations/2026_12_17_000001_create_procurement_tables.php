<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('settings', function (Blueprint $table) {
            $table->string('k')->primary();
            $table->longText('v');
        });

        Schema::create('departments', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->string('status')->default('Aktif');
        });

        Schema::create('vendor_types', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->text('description')->nullable();
            $table->string('status')->default('Aktif');
        });

        Schema::create('vendor_categories', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->text('description')->nullable();
            $table->string('status')->default('Aktif');
        });

        Schema::create('procurement_categories', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->string('type')->default('Barang');
            $table->string('default_budget_account')->nullable();
            $table->string('sku_prefix')->nullable();
            $table->string('status')->default('Aktif');
        });

        Schema::create('items', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->string('type')->default('Barang');
            $table->unsignedBigInteger('category_id')->nullable();
            $table->string('uom')->default('Pcs');
            $table->decimal('ref_price', 18, 2)->default(0);
            $table->text('spec')->nullable();
            $table->string('status')->default('Aktif');
            $table->timestamps();
        });

        Schema::create('vendors', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->unsignedBigInteger('type_id')->nullable();
            $table->string('npwp')->nullable();
            $table->string('nib')->nullable();
            $table->text('address')->nullable();
            $table->string('city_province')->nullable();
            $table->string('pic_name')->nullable();
            $table->string('pic_position')->nullable();
            $table->string('pic_phone')->nullable();
            $table->string('pic_email')->nullable();
            $table->string('bank_name')->nullable();
            $table->string('bank_account')->nullable();
            $table->string('bank_holder')->nullable();
            $table->string('status')->default('Pending');
            $table->text('notes')->nullable();
            $table->timestamp('status_changed_at')->nullable();
            $table->timestamps();
        });

        Schema::create('vendor_category_map', function (Blueprint $table) {
            $table->unsignedBigInteger('vendor_id');
            $table->unsignedBigInteger('category_id');
            $table->primary(['vendor_id', 'category_id']);
        });

        Schema::create('doc_types', function (Blueprint $table) {
            $table->id();
            $table->string('name')->unique();
            $table->boolean('is_required')->default(false);
            $table->text('description')->nullable();
            $table->string('status')->default('Aktif');
        });

        Schema::create('vendor_documents', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('vendor_id');
            $table->unsignedBigInteger('doc_type_id');
            $table->string('doc_number')->nullable();
            $table->date('issue_date')->nullable();
            $table->date('expiry_date')->nullable();
            $table->boolean('lifetime')->default(false);
            $table->string('file_path')->nullable();
            $table->string('file_name')->nullable();
            $table->string('file_mime')->nullable();
            $table->string('verification_status')->default('Menunggu Review');
            $table->text('verifier_note')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
        });

        Schema::create('purchase_requests', function (Blueprint $table) {
            $table->id();
            $table->string('number')->unique();
            $table->date('request_date');
            $table->unsignedBigInteger('dept_id')->nullable();
            $table->unsignedBigInteger('requester_id')->nullable();
            $table->string('requester_name')->nullable();
            $table->date('need_date')->nullable();
            $table->string('priority')->default('Normal');
            $table->text('description')->nullable();
            $table->string('attachment_path')->nullable();
            $table->string('attachment_name')->nullable();
            $table->string('status')->default('Draft');
            $table->text('rejection_reason')->nullable();
            $table->text('review_note')->nullable();
            $table->unsignedBigInteger('reviewed_by')->nullable();
            $table->timestamp('reviewed_at')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->unsignedBigInteger('approved_by')->nullable();
            $table->timestamp('approved_at')->nullable();
            $table->timestamps();
        });

        Schema::create('pr_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('pr_id');
            $table->unsignedBigInteger('item_id')->nullable();
            $table->string('description');
            $table->decimal('qty', 18, 4)->default(0);
            $table->string('uom')->default('Pcs');
            $table->decimal('est_price', 18, 2)->default(0);
            $table->decimal('line_total', 18, 2)->default(0);
            $table->text('review_note')->nullable();
        });

        Schema::create('rfqs', function (Blueprint $table) {
            $table->id();
            $table->string('number')->unique();
            $table->longText('pr_ids')->nullable(); // json
            $table->unsignedBigInteger('category_id')->nullable();
            $table->dateTime('closing_at')->nullable();
            $table->text('delivery_terms')->nullable();
            $table->text('payment_terms')->nullable();
            $table->text('notes')->nullable();
            $table->string('status')->default('Buka');
            $table->timestamp('sent_at')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
        });

        Schema::create('rfq_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('rfq_id');
            $table->unsignedBigInteger('pr_item_id')->nullable();
            $table->unsignedBigInteger('item_id')->nullable();
            $table->string('description');
            $table->decimal('qty', 18, 4)->default(0);
            $table->string('uom')->default('Pcs');
            $table->decimal('est_price', 18, 2)->default(0);
        });

        Schema::create('rfq_vendors', function (Blueprint $table) {
            $table->unsignedBigInteger('rfq_id');
            $table->unsignedBigInteger('vendor_id');
            $table->timestamp('invited_at')->nullable();
            $table->boolean('responded')->default(false);
            $table->primary(['rfq_id', 'vendor_id']);
        });

        Schema::create('rfq_offers', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('rfq_id');
            $table->unsignedBigInteger('vendor_id');
            $table->decimal('discount_amount', 18, 2)->default(0);
            $table->decimal('tax_percent', 8, 2)->default(11);
            $table->integer('lead_time_days')->default(0);
            $table->date('validity_until')->nullable();
            $table->text('payment_terms')->nullable();
            $table->decimal('shipping_cost', 18, 2)->default(0);
            $table->string('file_path')->nullable();
            $table->string('file_name')->nullable();
            $table->text('notes')->nullable();
            $table->timestamps();
            $table->unique(['rfq_id', 'vendor_id']);
        });

        Schema::create('rfq_offer_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('offer_id');
            $table->unsignedBigInteger('rfq_item_id');
            $table->decimal('unit_price', 18, 2)->default(0);
            $table->decimal('line_total', 18, 2)->default(0);
        });

        Schema::create('awards', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('rfq_id');
            $table->unsignedBigInteger('rfq_item_id')->nullable();
            $table->unsignedBigInteger('vendor_id');
            $table->unsignedBigInteger('offer_id')->nullable();
            $table->text('reason');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
        });

        Schema::create('purchase_orders', function (Blueprint $table) {
            $table->id();
            $table->string('number')->unique();
            $table->date('order_date');
            $table->unsignedBigInteger('rfq_id')->nullable();
            $table->longText('pr_ids')->nullable();
            $table->unsignedBigInteger('vendor_id');
            $table->text('delivery_address')->nullable();
            $table->text('payment_terms')->nullable();
            $table->date('expected_delivery')->nullable();
            $table->text('terms')->nullable();
            $table->decimal('discount_amount', 18, 2)->default(0);
            $table->decimal('tax_percent', 8, 2)->default(11);
            $table->decimal('shipping_cost', 18, 2)->default(0);
            $table->decimal('subtotal', 18, 2)->default(0);
            $table->decimal('grand_total', 18, 2)->default(0);
            $table->string('status')->default('Draft');
            $table->text('rejection_reason')->nullable();
            $table->text('revision_note')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->unsignedBigInteger('approved_by')->nullable();
            $table->unsignedBigInteger('director_approved_by')->nullable();
            $table->timestamp('approved_at')->nullable();
            $table->timestamps();
        });

        Schema::create('po_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('po_id');
            $table->unsignedBigInteger('item_id')->nullable();
            $table->string('description');
            $table->decimal('qty', 18, 4)->default(0);
            $table->string('uom')->default('Pcs');
            $table->decimal('unit_price', 18, 2)->default(0);
            $table->decimal('line_total', 18, 2)->default(0);
        });

        Schema::create('goods_receipts', function (Blueprint $table) {
            $table->id();
            $table->string('number')->unique();
            $table->unsignedBigInteger('po_id');
            $table->date('receipt_date');
            $table->string('receiver_name')->nullable();
            $table->string('delivery_note_no')->nullable();
            $table->string('condition')->default('Baik');
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
        });

        Schema::create('grn_items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('grn_id');
            $table->unsignedBigInteger('po_item_id');
            $table->decimal('qty_received', 18, 4)->default(0);
            $table->string('condition')->default('Baik');
        });

        Schema::create('attachments', function (Blueprint $table) {
            $table->id();
            $table->string('entity_type');
            $table->unsignedBigInteger('entity_id');
            $table->string('file_path');
            $table->string('file_name')->nullable();
            $table->string('file_mime')->nullable();
            $table->unsignedBigInteger('uploaded_by')->nullable();
            $table->timestamps();
        });

        Schema::create('notifications', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id');
            $table->string('title');
            $table->text('body')->nullable();
            $table->string('link')->nullable();
            $table->boolean('is_read')->default(false);
            $table->timestamps();
        });

        Schema::create('evaluations', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('vendor_id');
            $table->unsignedBigInteger('po_id')->nullable();
            $table->unsignedBigInteger('rfq_id')->nullable();
            $table->unsignedBigInteger('evaluator_id')->nullable();
            $table->longText('scores')->nullable();
            $table->longText('criteria')->nullable();
            $table->decimal('total_score', 8, 2)->default(0);
            $table->string('grade')->nullable();
            $table->text('recommendation')->nullable();
            $table->text('notes')->nullable();
            $table->timestamps();
        });

        Schema::create('audit_logs', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id')->nullable();
            $table->string('user_name')->nullable();
            $table->string('role')->nullable();
            $table->string('action');
            $table->string('entity')->nullable();
            $table->unsignedBigInteger('entity_id')->nullable();
            $table->longText('old_value')->nullable();
            $table->longText('new_value')->nullable();
            $table->string('ip')->nullable();
            $table->timestamps();
        });

        Schema::create('numbering_counters', function (Blueprint $table) {
            $table->string('k')->primary();
            $table->unsignedBigInteger('v')->default(0);
        });

        Schema::create('uom_units', function (Blueprint $table) {
            $table->id();
            $table->string('code')->unique();
            $table->string('name');
            $table->text('description')->nullable();
            $table->string('status')->default('Aktif');
        });
    }

    public function down(): void
    {
        foreach (['uom_units','numbering_counters','audit_logs','evaluations','notifications','attachments','grn_items','goods_receipts','po_items','purchase_orders','awards','rfq_offer_items','rfq_offers','rfq_vendors','rfq_items','rfqs','pr_items','purchase_requests','vendor_documents','doc_types','vendor_category_map','vendors','items','procurement_categories','vendor_categories','vendor_types','departments','settings'] as $t) {
            Schema::dropIfExists($t);
        }
    }
};
