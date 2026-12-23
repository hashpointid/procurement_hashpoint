<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('goods_receipts', function (Blueprint $table) {
            $table->string('status')->default('Approved')->after('notes'); // Approved untuk data existing (stok sudah terposting)
            $table->unsignedBigInteger('approved_by')->nullable()->after('status');
            $table->timestamp('approved_at')->nullable()->after('approved_by');
        });

        // Pastikan data existing dianggap Approved (kompatibel dengan stok yang sudah terposting)
        DB::table('goods_receipts')->whereNull('status')->orWhere('status', '')->update(['status' => 'Approved']);
    }

    public function down(): void
    {
        Schema::table('goods_receipts', function (Blueprint $table) {
            $table->dropColumn(['status', 'approved_by', 'approved_at']);
        });
    }
};
