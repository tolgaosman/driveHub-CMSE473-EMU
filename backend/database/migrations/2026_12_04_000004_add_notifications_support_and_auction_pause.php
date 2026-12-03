<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->json('notification_prefs')->nullable();
        });

        Schema::table('auctions', function (Blueprint $table) {
            $table->timestamp('paused_at')->nullable();
        });

        // Every e-mail the platform sends is also kept here so it can be inspected in demo mode
        Schema::create('outbound_emails', function (Blueprint $table) {
            $table->string('id', 64)->primary();
            $table->string('to_address', 180)->index();
            $table->string('subject', 200);
            $table->text('body');
            $table->string('link', 500)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('outbound_emails');
        Schema::table('auctions', fn (Blueprint $table) => $table->dropColumn('paused_at'));
        Schema::table('users', fn (Blueprint $table) => $table->dropColumn('notification_prefs'));
    }
};
