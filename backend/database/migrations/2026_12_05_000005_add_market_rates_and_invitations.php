<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // REQ-5.5: daily GBP/TRY rate entered by the administrator
        Schema::create('exchange_rates', function (Blueprint $table) {
            $table->id();
            $table->date('rate_date')->unique();
            $table->decimal('gbp_to_try', 10, 4);
            $table->string('entered_by', 120);
            $table->timestamps();
        });

        // REQ-5.4: final auction prices as a time series
        Schema::create('market_prices', function (Blueprint $table) {
            $table->id();
            $table->string('make', 64)->index();
            $table->string('model', 100);
            $table->unsignedSmallInteger('year');
            $table->unsignedInteger('mileage_km');
            $table->unsignedInteger('final_price');
            $table->unsignedInteger('ai_price')->nullable();
            $table->string('auction_id', 64)->nullable()->unique();
            $table->timestamp('sold_at')->index();
            $table->timestamps();
        });

        Schema::create('invitations', function (Blueprint $table) {
            $table->string('id', 64)->primary();
            $table->string('tenant_id', 64)->index();
            $table->string('email', 180)->index();
            $table->string('role', 32);
            $table->string('token_hash', 64)->unique();
            $table->string('invited_by', 120);
            $table->timestamp('expires_at');
            $table->timestamp('accepted_at')->nullable();
            $table->timestamps();

            $table->foreign('tenant_id')->references('id')->on('tenants')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('invitations');
        Schema::dropIfExists('market_prices');
        Schema::dropIfExists('exchange_rates');
    }
};
