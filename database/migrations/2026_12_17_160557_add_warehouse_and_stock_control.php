<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('warehouses', function (Blueprint $table) {
            $table->id();
            $table->string('code')->nullable();
            $table->string('name');
            $table->string('location')->nullable();
            $table->string('pic')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });

        Schema::table('purchase_requests', function (Blueprint $table) {
            $table->unsignedBigInteger('warehouse_id')->nullable()->after('dept_id');
        });

        Schema::table('goods_receipts', function (Blueprint $table) {
            $table->unsignedBigInteger('warehouse_id')->nullable()->after('po_id');
        });

        Schema::create('warehouse_stocks', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('warehouse_id');
            $table->unsignedBigInteger('item_id');
            $table->decimal('qty_on_hand', 18, 2)->default(0);
            $table->timestamps();
            $table->unique(['warehouse_id', 'item_id']);
        });

        Schema::create('stock_movements', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('warehouse_id');
            $table->unsignedBigInteger('item_id');
            $table->string('movement_type'); // IN, OUT, ADJUST
            $table->decimal('qty', 18, 2);
            $table->string('ref_type')->nullable();
            $table->unsignedBigInteger('ref_id')->nullable();
            $table->string('ref_number')->nullable();
            $table->text('note')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('stock_movements');
        Schema::dropIfExists('warehouse_stocks');
        Schema::table('goods_receipts', function (Blueprint $table) {
            $table->dropColumn('warehouse_id');
        });
        Schema::table('purchase_requests', function (Blueprint $table) {
            $table->dropColumn('warehouse_id');
        });
        Schema::dropIfExists('warehouses');
    }
};
