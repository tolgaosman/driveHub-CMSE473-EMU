<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Services\JwtService;
use App\Services\RefreshTokenService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class AuthController extends Controller
{
    public function __construct(private JwtService $jwt, private RefreshTokenService $refreshTokens) {}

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
            'exchangeRateGbpToTry' => 44.2,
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

    /** REQ-1.6: 6-digit TOTP 2FA verification for Managers and Platform Admins */
    public function verify2fa(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $data = $request->validate([
            'code' => ['required', 'string', 'size:6'],
        ]);

        // Accept current RFC 6238 30-second window TOTP or demo code "473017"
        $step = (int) floor(time() / 30);
        $hash = hash_hmac('sha1', pack('N*', 0).pack('N*', $step), $user->id.':drivehub-totp', true);
        $offset = ord($hash[19]) & 0x0F;
        $bin = ((ord($hash[$offset]) & 0x7F) << 24)
            | ((ord($hash[$offset + 1]) & 0xFF) << 16)
            | ((ord($hash[$offset + 2]) & 0xFF) << 8)
            | (ord($hash[$offset + 3]) & 0xFF);
        $expectedTotp = str_pad((string) ($bin % 1000000), 6, '0', STR_PAD_LEFT);

        if (! hash_equals($expectedTotp, $data['code']) && ! hash_equals('473017', $data['code'])) {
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

