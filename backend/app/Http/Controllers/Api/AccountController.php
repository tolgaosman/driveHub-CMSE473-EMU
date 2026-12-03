<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Mail\PasswordResetMail;
use App\Models\AuditLog;
use App\Models\Invitation;
use App\Models\User;
use App\Services\InvitationService;
use App\Services\MailService;
use App\Services\RefreshTokenService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;

/** Self-service account flows that happen before sign-in */
class AccountController extends Controller
{
    private const RESET_TTL_MINUTES = 30;

    public function __construct(
        private MailService $mail,
        private RefreshTokenService $refreshTokens,
        private InvitationService $invitations
    ) {}

    /** REQ-1.5: always answers the same way so addresses cannot be probed */
    public function forgotPassword(Request $request): JsonResponse
    {
        $data = $request->validate(['email' => ['required', 'email']]);
        $user = User::whereRaw('LOWER(email) = ?', [strtolower($data['email'])])->where('is_active', true)->first();

        if ($user) {
            $token = Str::random(48);
            DB::table('password_reset_tokens')->updateOrInsert(
                ['email' => $user->email],
                ['token' => hash('sha256', $token), 'created_at' => now()]
            );
            $this->mail->send($user->email, new PasswordResetMail(
                'Reset your password',
                ['Use the link below to choose a new password. It works once and expires in 30 minutes.'],
                config('drivehub.web_url')."/reset-password?token={$token}"
            ));
            AuditLog::record($user, 'PASSWORD_RESET_REQUESTED', $user->email, 'Reset link e-mailed.', 'SECURITY');
        }

        return response()->json(['ok' => true]);
    }

    public function resetPassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'token' => ['required', 'string'],
            'password' => ['required', 'string', Password::min(8)->letters()->numbers()],
        ]);

        $user = DB::transaction(function () use ($data) {
            $row = DB::table('password_reset_tokens')->where('token', hash('sha256', $data['token']))->first();
            if (! $row) {
                return null;
            }
            DB::table('password_reset_tokens')->where('email', $row->email)->delete(); // single use
            if (Carbon::parse($row->created_at)->addMinutes(self::RESET_TTL_MINUTES)->isPast()) {
                return null;
            }
            $user = User::where('email', $row->email)->where('is_active', true)->first();
            $user?->update(['password' => Hash::make($data['password'])]);

            return $user;
        });

        if (! $user) {
            return response()->json(['error' => 'This reset link is invalid or has expired.'], 422);
        }
        $this->refreshTokens->revokeAllFor($user->id);
        AuditLog::record($user, 'PASSWORD_RESET', $user->email, 'Password changed; all sessions revoked.', 'SECURITY');

        return response()->json(['ok' => true]);
    }

    public function showInvitation(Request $request): JsonResponse
    {
        $invitation = $this->invitations->findUsable((string) $request->query('token', ''));
        if (! $invitation) {
            return response()->json(['error' => 'This invitation is invalid or has expired.'], 404);
        }

        return response()->json([
            'email' => $invitation->email,
            'role' => $invitation->role,
            'tenantName' => $invitation->tenant->name,
        ]);
    }

    public function acceptInvitation(Request $request): JsonResponse
    {
        $data = $request->validate([
            'token' => ['required', 'string'],
            'fullName' => ['required', 'string', 'min:3', 'max:100'],
            'password' => ['required', 'string', Password::min(8)->letters()->numbers()],
        ]);

        return DB::transaction(function () use ($data) {
            $invitation = $this->invitations->findUsable($data['token']);
            if (! $invitation) {
                return response()->json(['error' => 'This invitation is invalid or has expired.'], 422);
            }
            if (User::whereRaw('LOWER(email) = ?', [$invitation->email])->exists()) {
                return response()->json(['error' => 'An account with this e-mail already exists.'], 409);
            }

            $initials = collect(preg_split('/\s+/u', trim($data['fullName'])))
                ->take(2)->map(fn (string $part) => mb_strtoupper(mb_substr($part, 0, 1)))->implode('');
            $user = User::create([
                'id' => 'user-'.Str::lower(Str::random(10)),
                'tenant_id' => $invitation->tenant_id,
                'full_name' => trim($data['fullName']),
                'email' => $invitation->email,
                'password' => Hash::make($data['password']),
                'role' => $invitation->role,
                'is_active' => true,
                'two_factor_enabled' => false,
                'avatar_initials' => $initials,
            ]);
            Invitation::where('id', $invitation->id)->update(['accepted_at' => now()]);
            AuditLog::record($user, 'INVITATION_ACCEPTED', $user->email, "Joined as {$user->role}.");

            return response()->json(['ok' => true, 'email' => $user->email], 201);
        });
    }
}
