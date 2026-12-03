<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('vehicles', function (Blueprint $table) {
            $table->string('decode_status', 20)->default('DECODED');
        });
        Schema::table('media_assets', function (Blueprint $table) {
            $table->string('kind', 16)->default('ORIGINAL');
            $table->json('metadata')->nullable();
        });
        Schema::table('upload_sessions', function (Blueprint $table) {
            $table->json('metadata')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('vehicles', fn (Blueprint $table) => $table->dropColumn('decode_status'));
        Schema::table('media_assets', fn (Blueprint $table) => $table->dropColumn(['kind', 'metadata']));
        Schema::table('upload_sessions', fn (Blueprint $table) => $table->dropColumn('metadata'));
    }
};
