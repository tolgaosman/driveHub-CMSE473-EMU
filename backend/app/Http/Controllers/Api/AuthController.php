<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Services\JwtService;
use App\Services\RefreshTokenService;
use App\Services\TotpService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class AuthController extends Controller
{
    private const TWO_FACTOR_ROLES = ['GALLERY_MANAGER', 'PLATFORM_ADMIN'];

    public function __construct(
        private JwtService $jwt,
        private RefreshTokenService $refreshTokens,
        private TotpService $totp
    ) {}

    private function sessionPayload(User $user, ?string $refreshToken = null): array
    {
        return [
            'token' => $this->jwt->sign($user),
            'refreshToken' => $refreshToken ?? $this->refreshTokens->issue($user),
            'expiresIn' => (int) config('drivehub.access_ttl', 900),
            'user' => $user->toApiArray(),
        ];
    }

    public function demoAccounts(): JsonResponse
    {
        $users = User::with('tenant')->where('is_active', true)->get();

        return response()->json([
            'accounts' => $users->map(fn (User $u) => $u->toApiArray())->values(),
        ]);
    }

    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $emailKey = 'login_fail:'.strtolower($validated['email']);
        $lockKey = 'login_lock:'.strtolower($validated['email']);

        if (Cache::has($lockKey)) {
            return response()->json([
                'error' => 'Account temporarily locked for 15 minutes after 5 failed attempts (REQ-1.4).',
            ], 429);
        }

        $user = User::with('tenant')
            ->whereRaw('LOWER(email) = ?', [strtolower($validated['email'])])
            ->where('is_active', true)
            ->first();

        if (! $user || ! Hash::check($validated['password'], $user->password)) {
            $attempts = (int) Cache::get($emailKey, 0) + 1;
            Cache::put($emailKey, $attempts, now()->addMinutes(10));
            if ($attempts >= 5) {
                Cache::put($lockKey, true, now()->addMinutes(15));
            }

            return response()->json(['error' => 'Invalid credentials'], 401);
        }

        Cache::forget($emailKey);
        Cache::forget($lockKey);

        if (! $user->tenant?->is_active) {
            return response()->json(['error' => 'This gallery account is suspended.'], 403);
        }

        // REQ-1.6 / B004: enforce second factor at login for managers and platform admins outside demo mode
        if (! config('drivehub.demo_mode') && in_array($user->role, self::TWO_FACTOR_ROLES, true)) {
            $setupRequired = $user->two_factor_confirmed_at === null;
            if (! $user->two_factor_secret) {
                $user->two_factor_secret = $this->totp->generateSecret();
                $user->save();
            }

            $payload = [
                'requiresTwoFactor' => true,
                'setupRequired' => $setupRequired,
                'challengeToken' => $this->jwt->signTwoFactorChallenge($user),
            ];
            if ($setupRequired) {
                $payload['secret'] = $user->two_factor_secret;
                $payload['otpauthUrl'] = $this->totp->otpauthUri($user->email, $user->two_factor_secret);
            }

            return response()->json($payload);
        }

        AuditLog::create([
            'id' => 'aud-'.Str::lower(Str::random(8)),
            'tenant_id' => $user->tenant_id,
            'actor_name' => $user->full_name,
            'actor_role' => $user->role,
            'action' => 'USER_LOGIN',
            'resource' => "JWT({$user->role})",
            'severity' => 'INFO',
            'details' => "Authenticated into {$user->tenant?->name} via Laravel JWT.",
        ]);

        return response()->json($this->sessionPayload($user));
    }

    public function refresh(Request $request): JsonResponse
    {
        $data = $request->validate(['refreshToken' => ['required', 'string']]);
        $rotated = $this->refreshTokens->rotate($data['refreshToken']);
        if (! $rotated) {
            return response()->json(['error' => 'Session expired. Please sign in again.'], 401);
        }

        return response()->json($this->sessionPayload($rotated[0], $rotated[1]));
    }

    /** REQ-1.7: revoke the refresh token so the session cannot be renewed */
    public function logout(Request $request): JsonResponse
    {
        $data = $request->validate(['refreshToken' => ['required', 'string']]);
        if ($user = $this->refreshTokens->revoke($data['refreshToken'])) {
            AuditLog::record($user, 'USER_LOGOUT', $user->email, 'Signed out; refresh token revoked.');
        }

        return response()->json(['ok' => true]);
    }

    public function demoSwitch(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'userId' => ['required', 'string'],
        ]);

        $user = User::with('tenant')
            ->where('id', $validated['userId'])
            ->where('is_active', true)
            ->first();

        if (! $user) {
            return response()->json(['error' => 'Demo user not found'], 404);
        }

        if (! $user->tenant?->is_active) {
            return response()->json(['error' => 'This gallery account is suspended.'], 403);
        }

        return response()->json($this->sessionPayload($user));
    }

    /** REQ-1.6 / B004: complete second-factor login and issue access + refresh tokens */
    public function completeTwoFactorLogin(Request $request): JsonResponse
    {
        $data = $request->validate([
            'challengeToken' => ['required', 'string'],
            'code' => ['required', 'string', 'size:6'],
        ]);

        $claims = $this->jwt->verify($data['challengeToken']);
        if (! $claims || ($claims['purpose'] ?? null) !== '2fa_challenge' || empty($claims['sub'])) {
            return response()->json(['error' => 'Two-factor challenge expired. Sign in again.'], 401);
        }

        $user = User::with('tenant')->where('id', $claims['sub'])->where('is_active', true)->first();
        if (! $user || ! $user->tenant?->is_active) {
            return response()->json(['error' => 'Account unavailable.'], 403);
        }

        if (! $this->totp->verifyForUser($user, $data['code'])) {
            return response()->json([
                'verified' => false,
                'error' => 'Invalid 2FA verification code.',
            ], 422);
        }

        if ($user->two_factor_confirmed_at === null) {
            $user->two_factor_enabled = true;
            $user->two_factor_confirmed_at = now();
            $user->save();
            AuditLog::record($user, 'TWO_FACTOR_ENABLED', $user->email, 'Enrolled RFC 6238 TOTP authenticator.');
        }

        AuditLog::create([
            'id' => 'aud-'.Str::lower(Str::random(8)),
            'tenant_id' => $user->tenant_id,
            'actor_name' => $user->full_name,
            'actor_role' => $user->role,
            'action' => 'USER_LOGIN',
            'resource' => "JWT({$user->role})",
            'severity' => 'INFO',
            'details' => "Authenticated into {$user->tenant?->name} with RFC 6238 2FA.",
        ]);

        return response()->json($this->sessionPayload($user));
    }

    /** REQ-1.6: issue or rotate a per-user Base32 TOTP secret and otpauth URI for setup */
    public function setup2fa(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $reset = filter_var($request->input('reset', false), FILTER_VALIDATE_BOOLEAN);

        if ($reset || ! $user->two_factor_secret) {
            $user->two_factor_secret = $this->totp->generateSecret();
            $user->two_factor_confirmed_at = null;
            $user->save();
        }

        return response()->json([
            'secret' => $user->two_factor_secret,
            'otpauthUrl' => $this->totp->otpauthUri($user->email, $user->two_factor_secret),
            'confirmed' => $user->two_factor_confirmed_at !== null,
        ]);
    }

    /** REQ-1.6: confirm authenticator enrollment using a live 6-digit TOTP code */
    public function confirm2fa(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $data = $request->validate([
            'code' => ['required', 'string', 'size:6'],
        ]);

        if (! $this->totp->verifyForUser($user, $data['code'])) {
            return response()->json([
                'verified' => false,
                'error' => 'Invalid 2FA verification code.',
            ], 422);
        }

        $user->two_factor_enabled = true;
        $user->two_factor_confirmed_at = now();
        $user->save();

        AuditLog::record($user, 'TWO_FACTOR_ENABLED', $user->email, 'Confirmed RFC 6238 TOTP authenticator.');

        return response()->json([
            'verified' => true,
            'twoFactorEnabled' => true,
            'confirmedAt' => $user->two_factor_confirmed_at->toISOString(),
        ]);
    }

    /** REQ-1.6: 6-digit TOTP 2FA verification for Managers and Platform Admins */
    public function verify2fa(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $data = $request->validate([
            'code' => ['required', 'string', 'size:6'],
        ]);

        if (! $this->totp->verifyForUser($user, $data['code'])) {
            return response()->json([
                'verified' => false,
                'error' => 'Invalid 2FA verification code.',
            ], 422);
        }

        return response()->json([
            'verified' => true,
            'role' => $user->role,
            'verifiedAt' => now()->toISOString(),
        ]);
    }
}

