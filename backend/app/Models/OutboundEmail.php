<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class OutboundEmail extends Model
{
    public $incrementing = false;
    protected $keyType = 'string';

    protected $fillable = ['id', 'to_address', 'subject', 'body', 'link'];

    public function toApiArray(): array
    {
        return [
            'id' => $this->id,
            'to' => $this->to_address,
            'subject' => $this->subject,
            'body' => $this->body,
            'link' => $this->link,
            'sentAt' => $this->created_at?->toISOString(),
        ];
    }
}
