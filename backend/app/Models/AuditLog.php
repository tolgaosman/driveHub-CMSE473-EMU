<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class AuditLog extends Model
{
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = [
        'id', 'tenant_id', 'actor_name', 'actor_role', 'action', 'resource', 'severity', 'details',
    ];

    public static function record(
        ?User $actor,
        string $action,
        string $resource,
        string $details,
        string $severity = 'INFO',
        ?string $tenantId = null
    ): self {
        return self::create([
            'id' => 'aud-'.Str::lower(Str::random(10)),
            'tenant_id' => $tenantId ?? $actor?->tenant_id ?? 'tenant-platform',
            'actor_name' => $actor?->full_name ?? 'DriveHub System',
            'actor_role' => $actor?->role ?? 'SYSTEM',
            'action' => $action,
            'resource' => Str::limit($resource, 150),
            'severity' => $severity,
            'details' => $details,
        ]);
    }

    public function toApiArray(): array
    {
        return [
            'id' => $this->id,
            'timestamp' => $this->created_at?->toISOString(),
            'tenantId' => $this->tenant_id,
            'actorName' => $this->actor_name,
            'actorRole' => $this->actor_role,
            'action' => $this->action,
            'resource' => $this->resource,
            'severity' => $this->severity,
            'details' => $this->details,
        ];
    }
}

