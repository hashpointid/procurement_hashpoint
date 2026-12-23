<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('system_changelogs', function (Blueprint $table) {
            $table->id();
            $table->string('version')->nullable();
            $table->string('type')->default('minor'); // major, minor, patch
            $table->string('category')->default('update'); // update, bugfix, improvement, security, other
            $table->string('title');
            $table->text('summary')->nullable();
            $table->longText('changes')->nullable(); // JSON array of lines
            $table->string('status')->default('published');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->string('created_by_name')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('system_changelogs');
    }
};
