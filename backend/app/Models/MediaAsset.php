<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class MediaAsset extends Model
{
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = [
        'id', 'tenant_id', 'inspection_id', 'vehicle_id',
        'storage_key', 'angle', 'size_bytes', 'upload_complete', 'sha256', 'kind', 'metadata',
    ];

    protected $casts = [
        'upload_complete' => 'boolean',
        'metadata' => 'array',
    ];

    public function toApiArray(): array
    {
        return [
            'id' => $this->id,
            'vehicleId' => $this->vehicle_id,
            'inspectionId' => $this->inspection_id,
            'angle' => $this->angle,
            'kind' => $this->kind ?? 'ORIGINAL',
            'url' => "/api/media/{$this->id}",
            'storageKey' => $this->storage_key,
            'sizeBytes' => (int) $this->size_bytes,
            'sha256' => $this->sha256,
            'metadata' => $this->metadata,
            'createdAt' => $this->created_at?->toISOString(),
        ];
    }
}
