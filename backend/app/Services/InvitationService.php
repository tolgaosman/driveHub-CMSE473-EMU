<?php

namespace App\Services;

use App\Mail\InvitationMail;
use App\Models\Invitation;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Str;

/** REQ-9.1 / REQ-9.2: single-use e-mail invitations, valid for seven days */
class InvitationService
{
    public const ROLES = ['GALLERY_MANAGER', 'INSPECTOR', 'DEALER'];

    public function __construct(private MailService $mail) {}

    public function invite(Tenant $tenant, string $email, string $role, User $actor): Invitation
    {
        $email = strtolower(trim($email));
        // A newer invitation replaces any pending one for the same address
        Invitation::where('tenant_id', $tenant->id)->where('email', $email)->whereNull('accepted_at')->delete();

        $token = Str::random(48);
        $invitation = Invitation::create([
            'id' => 'inv-'.Str::lower(Str::random(12)),
            'tenant_id' => $tenant->id,
            'email' => $email,
            'role' => $role,
            'token_hash' => hash('sha256', $token),
            'invited_by' => $actor->full_name,
            'expires_at' => now()->addDays(7),
        ]);

        $this->mail->send($email, new InvitationMail(
            "You are invited to {$tenant->name}",
            ["{$actor->full_name} invited you to join {$tenant->name} on DriveHub.", 'The link works once and expires in 7 days.'],
            config('drivehub.web_url')."/accept-invite?token={$token}"
        ));

        return $invitation;
    }

    public function findUsable(string $token): ?Invitation
    {
        return Invitation::with('tenant')
            ->where('token_hash', hash('sha256', $token))
            ->whereNull('accepted_at')
            ->where('expires_at', '>', now())
            ->first();
    }
}
