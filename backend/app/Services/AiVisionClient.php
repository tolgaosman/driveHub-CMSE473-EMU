<?php

namespace App\Services;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;

class AiVisionClient
{
    private function baseUrl(): string
    {
        return rtrim((string) env('AI_SERVICE_URL', 'http://127.0.0.1:8001'), '/');
    }

    /**
     * Forward an uploaded exterior photo to the standalone Python YOLOv8 + OpenCV service.
     * Falls back cleanly if the Python compute node is offline.
     */
    public function inspectPhoto(
        UploadedFile $file,
        string $angle = 'right',
        bool $plateBlur = true,
        float $confidenceThreshold = 0.50
    ): array {
        try {
            $response = Http::timeout(8)
                ->attach('file', file_get_contents($file->getRealPath()), $file->getClientOriginalName() ?: 'photo.jpg')
                ->post($this->baseUrl().'/v1/inspect', [
                    'angle' => $angle,
                    'plate_blur' => $plateBlur ? 'true' : 'false',
                    'confidence_threshold' => (string) $confidenceThreshold,
                ]);

            if ($response->successful()) {
                return array_merge($response->json(), ['engine' => 'python-yolov8-live']);
            }
        } catch (\Throwable) {
            // Fall through so an offline AI node never blocks the inspection
        }

        // No findings are invented when the AI node is unreachable; the inspector records damage by hand
        return [
            'engine' => 'laravel-fallback',
            'modelVersion' => 'manual-only',
            'device' => 'unavailable',
            'vehicleDetected' => false,
            'inferenceTimeSec' => 0,
            'plateBlurApplied' => false,
            'blurredRegions' => 0,
            'quality' => [
                'width' => 0,
                'height' => 0,
                'brightness' => 0,
                'sharpnessScore' => 0,
                'passed' => false,
                'warnings' => ['AI service is offline. Check this photo yourself and add any damage manually.'],
            ],
            'damages' => [],
            'annotatedImageBase64' => null,
        ];
    }

    /**
     * REQ-4.7: Apply face & license-plate Gaussian blur to an uploaded original photo before storage.
     * Returns null when the AI node is offline or cannot decode the payload so uploads are never lost.
     *
     * @return ?array{bytes: string, blurredRegions: int}
     */
    public function blurPhoto(string $rawBytes, string $filename = 'photo.jpg'): ?array
    {
        try {
            $response = Http::timeout(4)
                ->attach('file', $rawBytes, $filename ?: 'photo.jpg')
                ->post($this->baseUrl().'/v1/blur');

            if ($response->successful()) {
                $encoded = (string) ($response->json('blurredImageBase64') ?? '');
                $decoded = $encoded !== '' ? base64_decode($encoded, true) : false;
                if ($decoded !== false && $decoded !== '') {
                    return [
                        'bytes' => $decoded,
                        'blurredRegions' => (int) ($response->json('blurredRegions') ?? 0),
                    ];
                }
            }
        } catch (\Throwable) {
            // Fall through so an offline AI node never causes upload data loss
        }

        return null;
    }
}
