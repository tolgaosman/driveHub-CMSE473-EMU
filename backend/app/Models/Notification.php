<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Notification extends Model
{
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = ['id', 'tenant_id', 'user_id', 'title', 'body', 'type', 'is_read'];

    protected $casts = ['is_read' => 'boolean'];

    public function toApiArray(): array
    {
        return [
            'id' => $this->id,
            'type' => $this->type,
            'title' => $this->title,
            'body' => $this->body,
            'isRead' => (bool) $this->is_read,
            'createdAt' => $this->created_at?->toISOString(),
        ];
    }
}
