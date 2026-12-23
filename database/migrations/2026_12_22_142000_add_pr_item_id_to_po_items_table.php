<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('po_items', function (Blueprint $table) {
            $table->unsignedBigInteger('pr_item_id')->nullable()->after('item_id');
            $table->index('pr_item_id', 'po_items_pr_item_id_idx');
        });
    }

    public function down(): void
    {
        Schema::table('po_items', function (Blueprint $table) {
            $table->dropIndex('po_items_pr_item_id_idx');
            $table->dropColumn('pr_item_id');
        });
    }
};
