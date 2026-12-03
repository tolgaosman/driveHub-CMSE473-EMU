<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class UploadSession extends Model
{
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = [
        'id', 'tenant_id', 'user_id', 'vehicle_id', 'angle', 'filename', 'mime_type',
        'total_bytes', 'chunk_size_bytes', 'total_chunks', 'confirmed_chunks',
        'bytes_received', 'signature', 'status', 'expires_at', 'metadata',
    ];

    protected $casts = [
        'confirmed_chunks' => 'array',
        'metadata' => 'array',
        'expires_at' => 'datetime',
    ];
}
