<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Invitation;
use App\Models\User;
use App\Services\InvitationService;
use App\Services\RefreshTokenService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/** REQ-9.2: gallery managers administer the people of their own gallery only */
class TeamController extends Controller
{
    public function __construct(private InvitationService $invitations, private RefreshTokenService $refreshTokens) {}

    private function actor(Request $request): User
    {
        return $request->attributes->get('auth_user');
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->actor($request)->tenant_id;

        return response()->json([
            'users' => User::with('tenant')->where('tenant_id', $tenantId)->orderBy('full_name')->get()
                ->map(fn (User $u) => $u->toApiArray())->values(),
            'invitations' => Invitation::where('tenant_id', $tenantId)->whereNull('accepted_at')
                ->where('expires_at', '>', now())->orderByDesc('created_at')->get()
                ->map(fn (Invitation $i) => $i->toApiArray())->values(),
        ]);
    }

    public function invite(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:180'],
            'role' => ['required', Rule::in(InvitationService::ROLES)],
        ]);
        if (User::whereRaw('LOWER(email) = ?', [strtolower($data['email'])])->exists()) {
            return response()->json(['error' => 'An account with this e-mail already exists.'], 409);
        }

        $actor = $this->actor($request);
        $invitation = $this->invitations->invite($actor->tenant, $data['email'], $data['role'], $actor);
        AuditLog::record($actor, 'USER_INVITED', $invitation->email, "Invited as {$invitation->role}.");

        return response()->json(['invitation' => $invitation->toApiArray()], 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'role' => ['sometimes', Rule::in(InvitationService::ROLES)],
            'isActive' => ['sometimes', 'boolean'],
        ]);

        $actor = $this->actor($request);
        $user = User::with('tenant')->where('tenant_id', $actor->tenant_id)->find($id);
        if (! $user) {
            return response()->json(['error' => 'User not found in your gallery'], 404);
        }
        if ($user->id === $actor->id || $user->role === 'PLATFORM_ADMIN') {
            return response()->json(['error' => 'This account cannot be changed here.'], 422);
        }

        $changes = [];
        if (isset($data['role']) && $data['role'] !== $user->role) {
            $changes[] = "role {$user->role} -> {$data['role']}";
            $user->role = $data['role'];
        }
        if (array_key_exists('isActive', $data) && (bool) $data['isActive'] !== $user->is_active) {
            $user->is_active = (bool) $data['isActive'];
            $changes[] = $user->is_active ? 'reactivated' : 'deactivated';
        }
        if ($changes) {
            $user->save();
            $this->refreshTokens->revokeAllFor($user->id);
            AuditLog::record($actor, 'USER_UPDATED', $user->email, implode(', ', $changes).'.', 'WARNING');
        }

        return response()->json(['user' => $user->toApiArray()]);
    }
}
