<?php

namespace App\Console\Commands;

use App\Models\AuditLog;
use App\Models\Vehicle;
use App\Services\DemoResetService;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class ArchiveSoldVehicles extends Command
{
    protected $signature = 'vehicles:archive-sold';

    protected $description = 'Archive sold vehicles 90 days after sale completion (BR-6)';

    public function handle(): int
    {
        if (DemoResetService::isResetting()) {
            $this->info('Skipped vehicles:archive-sold while demo reset is in progress.');

            return self::SUCCESS;
        }

        $cutoff = Carbon::now()->subDays(90);

        $due = DB::table('vehicles')
            ->join('auctions', 'auctions.vehicle_id', '=', 'vehicles.id')
            ->join('sales', 'sales.auction_id', '=', 'auctions.id')
            ->where('vehicles.status', 'SOLD')
            ->where('sales.sold_at', '<=', $cutoff)
            ->select('vehicles.id as vehicle_id', 'sales.sold_at as sold_at')
            ->get();

        $archived = 0;
        foreach ($due as $row) {
            $vehicle = Vehicle::where('id', $row->vehicle_id)->where('status', 'SOLD')->first();
            if (! $vehicle) {
                continue;
            }

            $vehicle->status = 'ARCHIVED';
            $vehicle->save();

            $soldDate = Carbon::parse($row->sold_at)->toDateString();
            AuditLog::record(
                null,
                'VEHICLE_ARCHIVED',
                "{$vehicle->vin} ({$vehicle->make} {$vehicle->model})",
                "Archived 90+ days after sale on {$soldDate} (BR-6).",
                'INFO',
                $vehicle->tenant_id
            );
            $archived++;
        }

        $this->info("Archived {$archived} sold vehicle(s).");

        return self::SUCCESS;
    }
}

