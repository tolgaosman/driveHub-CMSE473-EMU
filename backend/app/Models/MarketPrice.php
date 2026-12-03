<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MarketPrice extends Model
{
    protected $fillable = ['make', 'model', 'year', 'mileage_km', 'final_price', 'ai_price', 'auction_id', 'sold_at'];

    protected $casts = ['sold_at' => 'datetime'];
}
