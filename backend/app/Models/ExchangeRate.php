<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ExchangeRate extends Model
{
    public const FALLBACK = 44.2;

    protected $fillable = ['rate_date', 'gbp_to_try', 'entered_by'];

    protected $casts = ['rate_date' => 'date:Y-m-d', 'gbp_to_try' => 'float'];

    /** The most recent rate on or before today */
    public static function current(): array
    {
        $row = self::whereDate('rate_date', '<=', now()->toDateString())->orderByDesc('rate_date')->first();

        return [
            'gbpToTry' => $row?->gbp_to_try ?? self::FALLBACK,
            'date' => $row?->rate_date->toDateString(),
            'enteredBy' => $row?->entered_by,
            'isToday' => $row?->rate_date->isToday() ?? false,
        ];
    }
}
