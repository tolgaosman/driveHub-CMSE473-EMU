<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\Vehicle;
use App\Services\DemoResetService;
use App\Services\VinDecoderService;
use Illuminate\Console\Command;

class VinRedecode extends Command
{
    protected $signature = 'vin:redecode';

    protected $description = 'Retry decoding vehicles that were entered manually (REQ-2.5)';

    public function handle(VinDecoderService $decoder): int
    {
        if (DemoResetService::isResetting()) {
            $this->info('Skipped vin:redecode while demo reset is in progress.');

            return self::SUCCESS;
        }

        $resolved = 0;
        foreach (Vehicle::where('decode_status', 'MANUAL_PENDING')->orderBy('updated_at')->limit(50)->get() as $vehicle) {
            $decoded = $decoder->decode($vehicle->vin);
            if (! $decoded || $decoded['source'] === 'WMI_FALLBACK') {
                continue;
            }

            // The inspector saw the car, so manual values are kept and differences are only reported
            $differences = [];
            foreach (['make', 'model', 'year'] as $field) {
                if (strcasecmp((string) $vehicle->{$field}, (string) $decoded[$field]) !== 0) {
                    $differences[] = "{$field}: entered \"{$vehicle->{$field}}\", decoder \"{$decoded[$field]}\"";
                }
            }
            $vehicle->decode_status = 'DECODED';
            $vehicle->save();
            AuditLog::record(
                null,
                'VIN_DECODED_LATE',
                $vehicle->vin,
                $differences ? implode('; ', $differences) : 'Manual entry matches the decoder.',
                $differences ? 'WARNING' : 'INFO',
                $vehicle->tenant_id
            );
            $resolved++;
        }

        $this->info("Decoded {$resolved} pending vehicle(s).");

        return self::SUCCESS;
    }
}
