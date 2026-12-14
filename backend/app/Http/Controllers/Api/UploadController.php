<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MediaAsset;
use App\Models\UploadSession;
use App\Models\Vehicle;
use App\Models\User;
use App\Services\AiVisionClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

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
            'capturedAt' => ['nullable', 'date'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90', 'required_with:longitude'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180', 'required_with:latitude'],
            'accuracy' => ['nullable', 'numeric', 'min:0'],
        ]);

        if (! empty($data['vehicleId'])
            && ! Vehicle::where('id', $data['vehicleId'])->where('tenant_id', $user->tenant_id)->exists()) {
            return response()->json(['error' => 'Vehicle not found in tenant'], 404);
        }

        // REQ-3.5: when and where the photo was taken
        $metadata = array_filter([
            'capturedAt' => isset($data['capturedAt']) ? Carbon::parse($data['capturedAt'])->toISOString() : null,
            'latitude' => isset($data['latitude']) ? (float) $data['latitude'] : null,
            'longitude' => isset($data['longitude']) ? (float) $data['longitude'] : null,
            'accuracyM' => isset($data['accuracy']) ? (float) $data['accuracy'] : null,
        ], fn ($value) => $value !== null);

        $resolvedName = $data['filename'] ?? $data['fileName'] ?? 'inspection-photo.jpg';
        if (! empty($data['totalChunks'])) {
            $totalChunks = (int) $data['totalChunks'];
            $chunkSize = max(256, (int) ceil($data['totalBytes'] / $totalChunks));
        } else {
            $chunkSize = (int) ($data['chunkSizeBytes'] ?? config('drivehub.upload_chunk_bytes'));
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
            'metadata' => $metadata ?: null,
        ]);

        // NFR-SEC6: one signed PUT address per chunk, valid as long as the session
        $chunkUrls = array_map(
            fn (int $index) => URL::temporarySignedRoute(
                'uploads.chunk', $expiresAt, ['id' => $id, 'index' => $index], absolute: false
            ),
            range(0, $totalChunks - 1)
        );

        return response()->json([
            'uploadId' => $session->id,
            'chunkSizeBytes' => $session->chunk_size_bytes,
            'totalChunks' => $session->total_chunks,
            'signature' => $session->signature,
            'chunkUrls' => $chunkUrls,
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

        return $this->storeChunk($session, $idx, $raw);
    }

    /** REQ-3.2: raw binary chunk sent to its signed address; the signature is the credential */
    public function putChunk(Request $request, string $id, int $index): JsonResponse
    {
        $session = UploadSession::find($id);
        if (! $session || $session->status === 'COMPLETED') {
            return response()->json(['error' => 'Upload session not found'], 404);
        }
        if ($index < 0 || $index >= $session->total_chunks) {
            return response()->json(['error' => 'Invalid chunkIndex'], 400);
        }

        $raw = (string) $request->getContent();
        if ($raw === '' || strlen($raw) > $session->chunk_size_bytes) {
            return response()->json(['error' => 'Chunk is empty or larger than the agreed chunk size.'], 413);
        }

        return $this->storeChunk($session, $index, $raw);
    }

    private function storeChunk(UploadSession $session, int $idx, string $raw): JsonResponse
    {
        Storage::disk('local')->put("uploads/{$session->id}/chunk_{$idx}.part", $raw);

        // Chunks may arrive in parallel, so the confirmed list is updated under a row lock
        DB::transaction(function () use ($session, $idx, $raw) {
            $fresh = UploadSession::lockForUpdate()->find($session->id);
            $confirmed = $fresh->confirmed_chunks ?? [];
            if (! in_array($idx, $confirmed, true)) {
                $confirmed[] = $idx;
                sort($confirmed);
                $fresh->confirmed_chunks = $confirmed;
                $fresh->bytes_received += strlen($raw);
                $fresh->save();
            }
        });
        $session->refresh();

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

        // A repeated request must not reassemble: the chunks are gone and the photo would be emptied
        if ($session->status === 'COMPLETED') {
            $existing = MediaAsset::where('tenant_id', $user->tenant_id)
                ->where('storage_key', 'like', "%/media/{$session->id}.%")
                ->firstOrFail()
                ->toApiArray();

            return response()->json(['mediaAsset' => $existing, 'asset' => $existing]);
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

        // REQ-4.7: Blur faces & license plates before persisting the stored original copy
        $metadata = is_array($session->metadata) ? $session->metadata : [];
        $blurred = $this->aiClient->blurPhoto($assembled, $session->filename);
        if ($blurred !== null) {
            $storedBytes = $blurred['bytes'];
            $metadata['privacyBlurred'] = true;
            $metadata['blurredRegions'] = $blurred['blurredRegions'];
        } else {
            $storedBytes = $assembled;
            $metadata['privacyBlurred'] = false;
        }

        $safeExt = pathinfo($session->filename, PATHINFO_EXTENSION) ?: 'jpg';
        $storageKey = "tenants/{$user->tenant_id}/media/{$session->id}.{$safeExt}";
        Storage::disk('local')->put($storageKey, $storedBytes);
        Storage::disk('local')->deleteDirectory("uploads/{$session->id}");

        $session->status = 'COMPLETED';
        $session->save();

        $asset = MediaAsset::create([
            'id' => 'med-'.Str::lower(Str::random(8)),
            'tenant_id' => $user->tenant_id,
            'vehicle_id' => $session->vehicle_id,
            'storage_key' => $storageKey,
            'angle' => $session->angle,
            'size_bytes' => strlen($storedBytes),
            'upload_complete' => true,
            'sha256' => hash('sha256', $storedBytes),
            'metadata' => $metadata ?: null,
        ]);

        $assetPayload = $asset->toApiArray();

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
            'angle' => ['nullable', 'string', 'max:20'],
            'vehicleId' => ['nullable', 'string'],
            'plateBlur' => ['nullable'],
        ]);

        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $vehicleId = $request->input('vehicleId');
        if ($vehicleId && ! Vehicle::where('id', $vehicleId)->where('tenant_id', $user->tenant_id)->exists()) {
            return response()->json(['error' => 'Vehicle not found in tenant'], 404);
        }

        $file = $request->file('file') ?? $request->file('photo');
        if (! $file) {
            return response()->json(['error' => 'Photo upload is required.'], 422);
        }
        $angle = (string) $request->input('angle', 'right');
        $plateBlur = filter_var($request->input('plateBlur', true), FILTER_VALIDATE_BOOLEAN);

        $result = $this->aiClient->inspectPhoto($file, $angle, $plateBlur);

        if ($vehicleId) {
            $result['annotatedAsset'] = $this->archiveAnnotated($user, $vehicleId, $angle, $result);
        }

        return response()->json($result);
    }

    /** REQ-4.4: keep the marked-up copy next to the original; a retake replaces the open one */
    private function archiveAnnotated(User $user, string $vehicleId, string $angle, array $result): ?array
    {
        $encoded = (string) ($result['annotatedImageBase64'] ?? '');
        $binary = base64_decode(Str::after($encoded, 'base64,'), true);
        if ($encoded === '' || ! $binary) {
            return null;
        }

        $id = 'med-'.Str::lower(Str::random(8));
        $key = "annotated/{$user->tenant_id}/{$id}.jpg";
        Storage::disk('local')->put($key, $binary);

        $previous = MediaAsset::where('tenant_id', $user->tenant_id)
            ->where('vehicle_id', $vehicleId)
            ->where('angle', $angle)
            ->where('kind', 'ANNOTATED')
            ->whereNull('inspection_id')
            ->get();
        foreach ($previous as $old) {
            Storage::disk('local')->delete($old->storage_key);
            $old->delete();
        }

        return MediaAsset::create([
            'id' => $id,
            'tenant_id' => $user->tenant_id,
            'vehicle_id' => $vehicleId,
            'storage_key' => $key,
            'angle' => $angle,
            'size_bytes' => strlen($binary),
            'upload_complete' => true,
            'sha256' => hash('sha256', $binary),
            'kind' => 'ANNOTATED',
            'metadata' => ['modelVersion' => $result['modelVersion'] ?? null],
        ])->toApiArray();
    }

    public function vehicleMedia(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $vehicle = Vehicle::find($id);
        if (! $vehicle || ($user->role !== 'PLATFORM_ADMIN' && $vehicle->tenant_id !== $user->tenant_id)) {
            return response()->json(['error' => 'Vehicle not found'], 404);
        }

        return response()->json([
            'media' => MediaAsset::where('vehicle_id', $vehicle->id)->orderBy('angle')->orderBy('created_at')->get()
                ->map(fn (MediaAsset $m) => $m->toApiArray())->values(),
        ]);
    }

    /** Photos live on the private disk and are served only to their own gallery */
    public function media(Request $request, string $id): JsonResponse|StreamedResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $asset = MediaAsset::find($id);
        if (! $asset || ($user->role !== 'PLATFORM_ADMIN' && $asset->tenant_id !== $user->tenant_id)
            || ! Storage::disk('local')->exists($asset->storage_key)) {
            return response()->json(['error' => 'Media not found'], 404);
        }

        return Storage::disk('local')->response($asset->storage_key);
    }
}
