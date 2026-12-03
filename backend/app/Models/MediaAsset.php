<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MediaAsset extends Model
{
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = [
        'id', 'tenant_id', 'inspection_id', 'vehicle_id',
        'storage_key', 'angle', 'size_bytes', 'upload_complete', 'sha256',
    ];

    protected $casts = [
        'upload_complete' => 'boolean',
    ];
}
