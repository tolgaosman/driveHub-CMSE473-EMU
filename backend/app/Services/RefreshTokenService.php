<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\RefreshToken;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** REQ-1.1 / REQ-1.7: opaque, rotating, revocable refresh tokens (only the hash is stored) */
class RefreshTokenService
{
    public function issue(User $user): string
    {
        return $this->create($user)[1];
    }

    /** @return array{0: User, 1: string}|null  The user and a replacement token */
    public function rotate(string $raw): ?array
    {
        return DB::transaction(function () use ($raw) {
            $row = RefreshToken::where('token_hash', $this->hash($raw))->lockForUpdate()->first();
            if (! $row) {
                return null;
            }

            $user = User::with('tenant')->find($row->user_id);

            // A token that was already rotated is being replayed: assume theft, end every session
            if ($row->replaced_by !== null) {
                $this->revokeAllFor($row->user_id);
                AuditLog::record($user, 'REFRESH_TOKEN_REUSE', $row->id, 'Replayed refresh token; all sessions revoked.', 'SECURITY');

                return null;
            }

            if ($row->revoked_at !== null || $row->expires_at->isPast()) {
                return null;
            }
            if (! $user || ! $user->is_active || ! $user->tenant?->is_active) {
                return null;
            }

            [$next, $nextRaw] = $this->create($user);
            $row->update(['revoked_at' => now(), 'replaced_by' => $next->id]);

            return [$user, $nextRaw];
        });
    }

    public function revoke(string $raw): ?User
    {
        $row = RefreshToken::where('token_hash', $this->hash($raw))->first();
        if (! $row) {
            return null;
        }
        if ($row->revoked_at === null) {
            $row->update(['revoked_at' => now()]);
        }

        return User::with('tenant')->find($row->user_id);
    }

    public function revokeAllFor(string $userId): void
    {
        RefreshToken::where('user_id', $userId)->whereNull('revoked_at')->update(['revoked_at' => now()]);
    }

    /** @return array{0: RefreshToken, 1: string} */
    private function create(User $user): array
    {
        $raw = Str::random(64);
        $row = RefreshToken::create([
            'id' => 'rt-'.Str::lower(Str::random(16)),
            'user_id' => $user->id,
            'token_hash' => $this->hash($raw),
            'expires_at' => now()->addDays((int) config('drivehub.refresh_ttl_days', 7)),
        ]);

        return [$row, $raw];
    }

    private function hash(string $raw): string
    {
        return hash('sha256', $raw);
    }
}
