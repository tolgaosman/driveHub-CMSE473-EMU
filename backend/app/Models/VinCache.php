<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class VinCache extends Model
{
    public $incrementing = false;
    protected $primaryKey = 'vin';
    protected $keyType = 'string';

    protected $fillable = [
        'vin', 'make', 'model', 'year', 'body_type', 'engine', 'fuel', 'transmission', 'source',
    ];
}
