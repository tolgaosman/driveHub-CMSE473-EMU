<?php

namespace App\Services;

use App\Models\Notification;
use App\Models\User;
use Illuminate\Support\Str;

/** REQ-10.1 / REQ-10.3: in-app notifications with per-user opt-out for non-essential types */
class NotificationService
{
    /** Types a user may switch off. Everything else (results, security) is always delivered. */
    public const OPTIONAL_TYPES = ['AI_REPORT_READY', 'AUCTION_STARTED', 'OUTBID'];

    /** @param iterable<User> $users */
    public function notify(iterable $users, string $type, string $title, string $body): void
    {
        foreach ($users as $user) {
            if (! $this->wants($user, $type)) {
                continue;
            }
            Notification::create([
                'id' => 'ntf-'.Str::lower(Str::random(12)),
                'tenant_id' => $user->tenant_id,
                'user_id' => $user->id,
                'type' => $type,
                'title' => Str::limit($title, 150),
                'body' => $body,
            ]);
        }
    }

    public function wants(User $user, string $type): bool
    {
        if (! in_array($type, self::OPTIONAL_TYPES, true)) {
            return true;
        }

        return ($user->notification_prefs[$type] ?? true) !== false;
    }

    public function preferencesFor(User $user): array
    {
        return collect(self::OPTIONAL_TYPES)
            ->mapWithKeys(fn (string $type) => [$type => $this->wants($user, $type)])
            ->all();
    }

    public function managersOf(string $tenantId)
    {
        return User::where('tenant_id', $tenantId)
            ->where('role', 'GALLERY_MANAGER')
            ->where('is_active', true)
            ->get();
    }
}
