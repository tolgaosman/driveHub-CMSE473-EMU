<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\MediaAsset;
use App\Models\User;
use App\Models\Vehicle;
use App\Services\JwtService;
use App\Services\VinDecoderService;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class VehicleInspectionTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
        Storage::fake('local');
    }

    private function as(string $userId): static
    {
        $token = app(JwtService::class)->sign(User::with('tenant')->findOrFail($userId));

        return $this->withHeader('Authorization', "Bearer {$token}");
    }

    public function test_check_digit_is_enforced_for_north_american_vins_only(): void
    {
        $decoder = app(VinDecoderService::class);
        $this->assertSame('X', $decoder->checkDigit('1M8GDM9AXKP042788'));
        $this->assertTrue($decoder->validate('1M8GDM9AXKP042788')['valid']);
        $this->assertFalse($decoder->validate('1M8GDM9A1KP042788')['valid']);
        $european = $decoder->validate('WBA8E9C50GK123456');
        $this->assertTrue($european['valid']);
        $this->assertArrayHasKey('checkDigitValid', $european);
    }

    public function test_unknown_vin_is_entered_manually_and_decoded_later(): void
    {
        $vin = 'ZZZ12345678901234';
        $this->as('user-kemal')->getJson("/api/vin/{$vin}")->assertOk()
            ->assertJsonPath('decoded.source', 'WMI_FALLBACK')->assertJsonPath('decoded.model', '');

        $id = $this->as('user-kemal')->postJson('/api/vehicles', [
            'vin' => $vin, 'make' => 'Fiat', 'model' => 'Egea', 'year' => 2021, 'mileageKm' => 30000,
        ])->assertCreated()->assertJsonPath('vehicle.decodeStatus', 'MANUAL_PENDING')->json('vehicle.id');

        config(['drivehub.vin_live_lookup' => true]);
        Http::fake(['vpic.nhtsa.dot.gov/*' => Http::response(['Results' => [['Make' => 'FIAT', 'Model' => 'Tipo', 'ModelYear' => '2021']]])]);
        $this->artisan('vin:redecode')->assertSuccessful();

        $vehicle = Vehicle::find($id);
        $this->assertSame('DECODED', $vehicle->decode_status);
        $this->assertSame('Egea', $vehicle->model);
        $this->assertTrue(AuditLog::where('action', 'VIN_DECODED_LATE')->exists());
    }

    public function test_vehicle_edit_is_audited_and_tenant_scoped(): void
    {
        $this->as('user-mehmet')->putJson('/api/vehicles/veh-golf', ['mileageKm' => 1])->assertStatus(403);
        $this->as('user-selim')->putJson('/api/vehicles/veh-golf', ['mileageKm' => 1])->assertStatus(403);
        $before = Vehicle::find('veh-golf')->valuation->suggested_price;
        $this->travel(1)->seconds();
        $this->as('user-ayse')->putJson('/api/vehicles/veh-golf', ['mileageKm' => 400000])->assertOk()
            ->assertJsonPath('vehicle.mileageKm', 400000);
        $this->assertLessThan($before, Vehicle::find('veh-golf')->valuation->suggested_price);

        $this->assertStringContainsString('mileageKm', AuditLog::where('action', 'VEHICLE_UPDATED')->firstOrFail()->details);
        $this->as('user-ayse')->putJson('/api/vehicles/veh-bmw-320d', ['mileageKm' => 1])->assertStatus(409);
    }

    public function test_signed_chunk_upload_keeps_metadata_and_rejects_bad_signatures(): void
    {
        $init = $this->as('user-kemal')->postJson('/api/uploads/init', [
            'vehicleId' => 'veh-golf', 'angle' => 'front', 'fileName' => 'front.jpg',
            'totalBytes' => 1024, 'totalChunks' => 2,
            'capturedAt' => '2026-12-03T09:30:00Z', 'latitude' => 35.19, 'longitude' => 33.36,
        ])->assertCreated()->json();
        $this->flushHeaders();

        $put = fn (string $url) => $this->call('PUT', $url, [], [], [], ['CONTENT_TYPE' => 'application/octet-stream'], str_repeat('A', 512));
        $put(str_replace('signature=', 'signature=0', $init['chunkUrls'][0]))->assertStatus(403);
        $put($init['chunkUrls'][0])->assertOk();
        $put($init['chunkUrls'][1])->assertOk()->assertJsonPath('receivedCount', 2);
        $this->travel(16)->minutes();
        $put($init['chunkUrls'][1])->assertStatus(403);
        $this->travelBack();

        $asset = $this->as('user-kemal')->postJson("/api/uploads/{$init['uploadId']}/complete")->assertCreated()->json('asset');
        $this->assertSame(35.19, $asset['metadata']['latitude']);
        $this->as('user-kemal')->get($asset['url'])->assertOk();
        $this->as('user-selim')->get($asset['url'])->assertStatus(404);
    }

    public function test_annotated_copy_and_checklist_are_attached_to_the_inspection(): void
    {
        Http::fake(['*/v1/inspect' => Http::response([
            'modelVersion' => 'test-model', 'damages' => [],
            'annotatedImageBase64' => 'data:image/jpeg;base64,'.base64_encode('annotated'),
        ])]);

        $analyze = fn () => $this->as('user-kemal')->post('/api/inspections/analyze-photo', [
            'file' => UploadedFile::fake()->create('front.jpg', 20, 'image/jpeg'), 'angle' => 'front', 'vehicleId' => 'veh-golf',
        ], ['Accept' => 'application/json'])->assertOk();
        $analyze();
        $analyze();
        $this->assertSame(1, MediaAsset::where('kind', 'ANNOTATED')->count());

        $this->travel(1)->seconds();
        $payload = ['vehicleId' => 'veh-golf', 'modelVersion' => 'test-model', 'checklist' => ['tyres' => ['status' => 'BROKEN']]];
        $this->as('user-kemal')->postJson('/api/inspections/complete', $payload)->assertStatus(422);
        $payload['checklist'] = ['tyres' => ['status' => 'FAIL', 'note' => 'Front left worn'], 'lights' => 'OK'];
        $inspection = $this->as('user-kemal')->postJson('/api/inspections/complete', $payload)->assertOk()->json('vehicle.inspection');

        $this->assertSame('test-model', $inspection['modelVersion']);
        $this->assertSame('Front left worn', $inspection['checklist']['tyres']['note']);
        $this->assertSame('OK', $inspection['checklist']['documents']['status']);
        $this->assertSame($inspection['id'], MediaAsset::where('kind', 'ANNOTATED')->first()->inspection_id);
    }

    public function test_original_upload_is_privacy_blurred_when_ai_online_and_preserved_when_offline(): void
    {
        $rawBytes = str_repeat('R', 512);
        $blurredBytes = str_repeat('B', 384);

        // 1. AI service online (first call) -> blurred bytes stored; 2. AI service offline (second call) -> raw bytes preserved
        Http::fake([
            '*/v1/blur' => Http::sequence()
                ->push([
                    'blurredRegions' => 2,
                    'blurredImageBase64' => base64_encode($blurredBytes),
                ], 200)
                ->push(['detail' => 'offline'], 503),
        ]);

        $initOnline = $this->as('user-kemal')->postJson('/api/uploads/init', [
            'vehicleId' => 'veh-golf', 'angle' => 'front', 'fileName' => 'front.jpg',
            'totalBytes' => strlen($rawBytes), 'totalChunks' => 1,
        ])->assertCreated()->json();
        $this->as('user-kemal')->patchJson("/api/uploads/{$initOnline['uploadId']}/chunk", [
            'chunkIndex' => 0, 'dataBase64' => base64_encode($rawBytes),
        ])->assertOk();
        $onlineAsset = $this->as('user-kemal')->postJson("/api/uploads/{$initOnline['uploadId']}/complete")
            ->assertCreated()->json('asset');

        $this->assertSame(strlen($blurredBytes), $onlineAsset['sizeBytes']);
        $this->assertSame(hash('sha256', $blurredBytes), $onlineAsset['sha256']);
        $this->assertTrue($onlineAsset['metadata']['privacyBlurred']);
        $this->assertSame($blurredBytes, Storage::disk('local')->get(MediaAsset::findOrFail($onlineAsset['id'])->storage_key));

        // 2. AI service offline: upload is preserved without data loss
        $initOffline = $this->as('user-kemal')->postJson('/api/uploads/init', [
            'vehicleId' => 'veh-golf', 'angle' => 'rear', 'fileName' => 'rear.jpg',
            'totalBytes' => strlen($rawBytes), 'totalChunks' => 1,
        ])->assertCreated()->json();
        $this->as('user-kemal')->patchJson("/api/uploads/{$initOffline['uploadId']}/chunk", [
            'chunkIndex' => 0, 'dataBase64' => base64_encode($rawBytes),
        ])->assertOk();
        $offlineAsset = $this->as('user-kemal')->postJson("/api/uploads/{$initOffline['uploadId']}/complete")
            ->assertCreated()->json('asset');

        $this->assertSame(strlen($rawBytes), $offlineAsset['sizeBytes']);
        $this->assertSame(hash('sha256', $rawBytes), $offlineAsset['sha256']);
        $this->assertFalse($offlineAsset['metadata']['privacyBlurred']);
    }

    public function test_repeating_the_complete_request_keeps_the_stored_photo(): void
    {
        $raw = str_repeat('R', 512);
        Http::fake(['*/v1/blur' => Http::response(['detail' => 'offline'], 503)]);

        $init = $this->as('user-kemal')->postJson('/api/uploads/init', [
            'vehicleId' => 'veh-golf', 'angle' => 'left', 'fileName' => 'left.jpg',
            'totalBytes' => strlen($raw), 'totalChunks' => 1,
        ])->assertCreated()->json();
        $this->as('user-kemal')->patchJson("/api/uploads/{$init['uploadId']}/chunk", [
            'chunkIndex' => 0, 'dataBase64' => base64_encode($raw),
        ])->assertOk();

        $first = $this->as('user-kemal')->postJson("/api/uploads/{$init['uploadId']}/complete")
            ->assertCreated()->json('asset');
        // The client lost the response and sends the same request again
        $again = $this->as('user-kemal')->postJson("/api/uploads/{$init['uploadId']}/complete")
            ->assertOk()->json('asset');

        $this->assertSame($first['id'], $again['id']);
        $this->assertSame($raw, Storage::disk('local')->get(MediaAsset::findOrFail($first['id'])->storage_key));
    }
}
