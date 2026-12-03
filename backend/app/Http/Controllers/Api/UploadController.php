<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MediaAsset;
use App\Models\UploadSession;
use App\Models\User;
use App\Services\AiVisionClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class UploadController extends Controller
{
    public function __construct(private AiVisionClient $aiClient) {}

    /** REQ-3.2 & NFR-SEC6: Issue a 15-minute pre-signed resumable chunk upload session */
    public function init(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');

        $data = $request->validate([
            'vehicleId' => ['nullable', 'string'],
            'angle' => ['required', 'string'],
            'filename' => ['nullable', 'string', 'max:180'],
            'fileName' => ['nullable', 'string', 'max:180'],
            'mimeType' => ['nullable', 'string'],
            'totalBytes' => ['required', 'integer', 'min:1', 'max:52428800'],
            'chunkSizeBytes' => ['nullable', 'integer', 'min:256', 'max:10485760'],
            'totalChunks' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $resolvedName = $data['filename'] ?? $data['fileName'] ?? 'inspection-photo.jpg';
        if (! empty($data['totalChunks'])) {
            $totalChunks = (int) $data['totalChunks'];
            $chunkSize = max(256, (int) ceil($data['totalBytes'] / $totalChunks));
        } else {
            $chunkSize = (int) ($data['chunkSizeBytes'] ?? 5242880);
            $totalChunks = max(1, (int) ceil($data['totalBytes'] / $chunkSize));
        }
        $id = 'upl-'.Str::lower(Str::random(10));
        $expiresAt = Carbon::now()->addMinutes(15);
        $sig = hash_hmac('sha256', "{$id}:{$user->tenant_id}:{$expiresAt->timestamp}", (string) config('app.key'));

        $session = UploadSession::create([
            'id' => $id,
            'tenant_id' => $user->tenant_id,
            'user_id' => $user->id,
            'vehicle_id' => $data['vehicleId'] ?? null,
            'angle' => $data['angle'],
            'filename' => $resolvedName,
            'mime_type' => $data['mimeType'] ?? 'image/jpeg',
            'total_bytes' => $data['totalBytes'],
            'chunk_size_bytes' => $chunkSize,
            'total_chunks' => $totalChunks,
            'confirmed_chunks' => [],
            'bytes_received' => 0,
            'signature' => $sig,
            'status' => 'UPLOADING',
            'expires_at' => $expiresAt,
        ]);

        return response()->json([
            'uploadId' => $session->id,
            'chunkSizeBytes' => $session->chunk_size_bytes,
            'totalChunks' => $session->total_chunks,
            'signature' => $session->signature,
            'expiresAt' => $session->expires_at->toISOString(),
            'session' => [
                'id' => $session->id,
                'angle' => $session->angle,
                'totalChunks' => (int) $session->total_chunks,
                'receivedChunks' => [],
                'status' => $session->status,
                'expiresAt' => $session->expires_at->toISOString(),
            ],
        ], 201);
    }

    /** REQ-3.2 & REQ-3.3: Upload an individual chunk (idempotent by chunkIndex) */
    public function uploadChunk(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $session = UploadSession::where('id', $id)->where('tenant_id', $user->tenant_id)->first();
        if (! $session) {
            return response()->json(['error' => 'Upload session not found'], 404);
        }
        if (Carbon::now()->greaterThan($session->expires_at)) {
            return response()->json(['error' => 'Pre-signed upload session expired (NFR-SEC6).'], 410);
        }

        $data = $request->validate([
            'chunkIndex' => ['required', 'integer', 'min:0'],
            'dataBase64' => ['required', 'string'],
        ]);

        $idx = (int) $data['chunkIndex'];
        if ($idx >= $session->total_chunks) {
            return response()->json(['error' => 'Invalid chunkIndex'], 400);
        }

        $raw = base64_decode($data['dataBase64'], true);
        if ($raw === false) {
            return response()->json(['error' => 'Invalid base64 chunk payload'], 400);
        }

        Storage::disk('local')->put("uploads/{$session->id}/chunk_{$idx}.part", $raw);

        $confirmed = $session->confirmed_chunks ?? [];
        if (! in_array($idx, $confirmed, true)) {
            $confirmed[] = $idx;
            sort($confirmed);
            $session->confirmed_chunks = $confirmed;
            $session->bytes_received += strlen($raw);
            $session->save();
        }

        return response()->json([
            'uploadId' => $session->id,
            'confirmedChunks' => $session->confirmed_chunks,
            'receivedCount' => count($session->confirmed_chunks ?? []),
            'totalChunks' => $session->total_chunks,
            'bytesReceived' => (int) $session->bytes_received,
        ]);
    }

    /** REQ-3.3: Query confirmed chunks to resume after offline drop */
    public function status(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $session = UploadSession::where('id', $id)->where('tenant_id', $user->tenant_id)->first();
        if (! $session) {
            return response()->json(['error' => 'Upload session not found'], 404);
        }

        $received = $session->confirmed_chunks ?? [];

        return response()->json([
            'uploadId' => $session->id,
            'status' => $session->status,
            'confirmedChunks' => $received,
            'totalChunks' => (int) $session->total_chunks,
            'bytesReceived' => (int) $session->bytes_received,
            'expiresAt' => $session->expires_at->toISOString(),
            'session' => [
                'id' => $session->id,
                'angle' => $session->angle,
                'totalChunks' => (int) $session->total_chunks,
                'receivedChunks' => $received,
                'status' => $session->status,
                'expiresAt' => $session->expires_at->toISOString(),
            ],
        ]);
    }

    /** Assemble chunks into final MediaAsset (local or S3/Cloudflare R2 disk) */
    public function complete(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $session = UploadSession::where('id', $id)->where('tenant_id', $user->tenant_id)->first();
        if (! $session) {
            return response()->json(['error' => 'Upload session not found'], 404);
        }

        $confirmed = $session->confirmed_chunks ?? [];
        if (count($confirmed) < $session->total_chunks) {
            return response()->json([
                'error' => 'Cannot finalize upload: missing chunks.',
                'confirmedChunks' => $confirmed,
                'totalChunks' => (int) $session->total_chunks,
            ], 409);
        }

        $assembled = '';
        for ($i = 0; $i < $session->total_chunks; $i++) {
            $assembled .= Storage::disk('local')->get("uploads/{$session->id}/chunk_{$i}.part") ?? '';
        }

        $safeExt = pathinfo($session->filename, PATHINFO_EXTENSION) ?: 'jpg';
        $storageKey = "tenants/{$user->tenant_id}/media/{$session->id}.{$safeExt}";
        Storage::disk('local')->put($storageKey, $assembled);
        Storage::disk('local')->deleteDirectory("uploads/{$session->id}");

        $session->status = 'COMPLETED';
        $session->save();

        $asset = MediaAsset::create([
            'id' => 'med-'.Str::lower(Str::random(8)),
            'tenant_id' => $user->tenant_id,
            'vehicle_id' => $session->vehicle_id,
            'storage_key' => $storageKey,
            'angle' => $session->angle,
            'size_bytes' => strlen($assembled),
            'upload_complete' => true,
            'sha256' => hash('sha256', $assembled),
        ]);

        $assetPayload = [
            'id' => $asset->id,
            'storageKey' => $asset->storage_key,
            'url' => "/storage/{$asset->storage_key}",
            'angle' => $asset->angle,
            'sizeBytes' => (int) $asset->size_bytes,
            'sha256' => $asset->sha256,
        ];

        return response()->json([
            'mediaAsset' => $assetPayload,
            'asset' => $assetPayload,
        ], 201);
    }

    /** Bridge real uploaded car photo to Python FastAPI YOLOv8 + OpenCV service */
    public function analyzePhoto(Request $request): JsonResponse
    {
        $request->validate([
            'file' => ['nullable', 'file', 'mimes:jpg,jpeg,png,webp', 'max:15360'],
            'photo' => ['nullable', 'file', 'mimes:jpg,jpeg,png,webp', 'max:15360'],
            'angle' => ['nullable', 'string'],
            'plateBlur' => ['nullable'],
        ]);

        $file = $request->file('file') ?? $request->file('photo');
        if (! $file) {
            return response()->json(['error' => 'Photo upload is required.'], 422);
        }
        $angle = (string) $request->input('angle', 'right');
        $plateBlur = filter_var($request->input('plateBlur', true), FILTER_VALIDATE_BOOLEAN);

        $result = $this->aiClient->inspectPhoto($file, $angle, $plateBlur);

        return response()->json($result);
    }
}
