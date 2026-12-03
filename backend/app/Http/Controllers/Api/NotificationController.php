<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Notification;
use App\Models\User;
use App\Services\NotificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class NotificationController extends Controller
{
    public function __construct(private NotificationService $notifications) {}

    private function user(Request $request): User
    {
        return $request->attributes->get('auth_user');
    }

    public function index(Request $request): JsonResponse
    {
        $mine = Notification::where('user_id', $this->user($request)->id);

        return response()->json([
            'unreadCount' => (clone $mine)->where('is_read', false)->count(),
            'notifications' => $mine->orderByDesc('created_at')->orderByDesc('id')->limit(30)->get()
                ->map(fn (Notification $n) => $n->toApiArray())->values(),
        ]);
    }

    public function read(Request $request, string $id): JsonResponse
    {
        $updated = Notification::where('user_id', $this->user($request)->id)
            ->where('id', $id)
            ->update(['is_read' => true]);

        return $updated ? response()->json(['ok' => true]) : response()->json(['error' => 'Not found'], 404);
    }

    public function readAll(Request $request): JsonResponse
    {
        Notification::where('user_id', $this->user($request)->id)->update(['is_read' => true]);

        return response()->json(['ok' => true]);
    }

    public function preferences(Request $request): JsonResponse
    {
        return response()->json(['preferences' => $this->notifications->preferencesFor($this->user($request))]);
    }

    /** REQ-10.3: only non-essential types can be turned off */
    public function updatePreferences(Request $request): JsonResponse
    {
        $data = $request->validate(['preferences' => ['required', 'array']]);
        $user = $this->user($request);

        $prefs = $user->notification_prefs ?? [];
        foreach (NotificationService::OPTIONAL_TYPES as $type) {
            if (array_key_exists($type, $data['preferences'])) {
                $prefs[$type] = (bool) $data['preferences'][$type];
            }
        }
        $user->notification_prefs = $prefs;
        $user->save();

        return response()->json(['preferences' => $this->notifications->preferencesFor($user)]);
    }
}
