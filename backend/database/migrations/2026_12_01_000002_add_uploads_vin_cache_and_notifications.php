<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('vin_caches', function (Blueprint $table) {
            $table->string('vin', 17)->primary();
            $table->string('make', 64);
            $table->string('model', 100);
            $table->unsignedSmallInteger('year');
            $table->string('body_type', 48)->default('Saloon');
            $table->string('engine', 64)->default('1.6L');
            $table->string('fuel', 24)->default('Petrol');
            $table->string('transmission', 24)->default('Automatic');
            $table->string('source', 32)->default('NHTSA_VPIC');
            $table->timestamps();
        });

        Schema::create('upload_sessions', function (Blueprint $table) {
            $table->string('id', 64)->primary();
            $table->string('tenant_id', 64)->index();
            $table->string('user_id', 64);
            $table->string('vehicle_id', 64)->nullable()->index();
            $table->string('angle', 24);
            $table->string('filename', 180);
            $table->string('mime_type', 64)->default('image/jpeg');
            $table->unsignedBigInteger('total_bytes');
            $table->unsignedInteger('chunk_size_bytes')->default(5242880); // 5 MB default (REQ-3.2)
            $table->unsignedInteger('total_chunks');
            $table->json('confirmed_chunks');
            $table->unsignedBigInteger('bytes_received')->default(0);
            $table->string('signature', 128);
            $table->string('status', 24)->default('IN_PROGRESS');
            $table->timestamp('expires_at'); // 15-min expiry (NFR-SEC6)
            $table->timestamps();
        });

        Schema::create('media_assets', function (Blueprint $table) {
            $table->string('id', 64)->primary();
            $table->string('tenant_id', 64)->index();
            $table->string('inspection_id', 64)->nullable()->index();
            $table->string('vehicle_id', 64)->nullable()->index();
            $table->string('storage_key', 255);
            $table->string('angle', 24);
            $table->unsignedBigInteger('size_bytes');
            $table->boolean('upload_complete')->default(true);
            $table->string('sha256', 64)->nullable();
            $table->timestamps();
        });

        Schema::create('notifications', function (Blueprint $table) {
            $table->string('id', 64)->primary();
            $table->string('tenant_id', 64)->index();
            $table->string('user_id', 64)->nullable()->index();
            $table->string('title', 160);
            $table->text('body');
            $table->string('type', 32)->default('SYSTEM');
            $table->boolean('is_read')->default(false);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('notifications');
        Schema::dropIfExists('media_assets');
        Schema::dropIfExists('upload_sessions');
        Schema::dropIfExists('vin_caches');
    }
};
