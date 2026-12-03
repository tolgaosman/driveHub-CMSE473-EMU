<?php

namespace Database\Seeders;

use App\Models\Auction;
use App\Models\DamageDetection;
use App\Models\ExchangeRate;
use App\Models\Inspection;
use App\Models\MarketPrice;
use App\Models\Sale;
use App\Models\Valuation;
use App\Models\Vehicle;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;

/**
 * Deterministic six-month demo history so reports and market comparables work from real rows.
 * Historical vehicles are ARCHIVED and therefore stay out of the working inventory.
 */
class HistorySeeder extends Seeder
{
    private const MODELS = [
        ['BMW', '320d', 2016, 12600], ['Nissan', 'Qashqai', 2017, 11200], ['Volkswagen', 'Golf', 2015, 8200],
        ['Toyota', 'Prius', 2015, 9800], ['Renault', 'Clio', 2019, 8400], ['Mazda', 'CX-5', 2018, 14900],
    ];

    private const DAMAGE_TYPES = ['SCRATCH', 'SCRATCH', 'SCRATCH', 'DENT', 'DENT', 'BUMPER_CRACK', 'BROKEN_LIGHT'];

    public function run(): void
    {
        $now = Carbon::now();
        ExchangeRate::updateOrCreate(
            ['rate_date' => $now->copy()->startOfDay()],
            ['gbp_to_try' => ExchangeRate::FALLBACK, 'entered_by' => 'Seed data']
        );

        mt_srand(473);
        $n = 0;
        for ($monthsAgo = 5; $monthsAgo >= 0; $monthsAgo--) {
            $perMonth = 5 + (5 - $monthsAgo);
            for ($i = 0; $i < $perMonth; $i++) {
                $n++;
                [$make, $model, $year, $base] = self::MODELS[mt_rand(0, count(self::MODELS) - 1)];
                $finished = $monthsAgo === 0
                    ? $now->copy()->subDays(mt_rand(1, 6))
                    : $now->copy()->subMonthsNoOverflow($monthsAgo)->startOfMonth()->addDays(mt_rand(2, 25))->addHours(12);
                $suggested = (int) (round(($base + mt_rand(-900, 900)) / 50) * 50);
                $sold = mt_rand(1, 100) <= 76;
                $final = (int) (round($suggested * mt_rand(96, 108) / 100 / 50) * 50);
                $mileage = mt_rand(40, 160) * 1000;
                $id = sprintf('h%03d', $n);

                Vehicle::updateOrCreate(['id' => "veh-{$id}"], [
                    'tenant_id' => 'tenant-lefkosa', 'vin' => sprintf('HSTDEM0%010d', $n), 'make' => $make, 'model' => $model,
                    'year' => $year, 'mileage_km' => $mileage, 'status' => 'ARCHIVED', 'notes' => 'Historical demo record.',
                ]);
                Inspection::updateOrCreate(['id' => "insp-{$id}"], [
                    'tenant_id' => 'tenant-lefkosa', 'vehicle_id' => "veh-{$id}", 'inspector_id' => 'user-kemal',
                    'inspector_name' => 'Kemal Arslan', 'status' => 'FINALIZED', 'model_version' => 'seed-history',
                    'inference_time_sec' => mt_rand(180, 340) / 100, 'plate_blur_enabled' => true,
                    'checklist' => ['tyres' => 'OK', 'lights' => 'OK', 'interior' => 'OK', 'engineBay' => 'OK'],
                    'submitted_at' => $finished->copy()->subDays(2), 'finalized_at' => $finished->copy()->subDays(2),
                ]);
                for ($d = 0, $count = mt_rand(0, 3); $d < $count; $d++) {
                    DamageDetection::updateOrCreate(['id' => "dmg-{$id}-{$d}"], [
                        'tenant_id' => 'tenant-lefkosa', 'inspection_id' => "insp-{$id}", 'angle' => 'front', 'panel' => 'Exterior panel',
                        'type' => self::DAMAGE_TYPES[mt_rand(0, count(self::DAMAGE_TYPES) - 1)], 'confidence' => mt_rand(70, 95) / 100,
                        'bbox' => ['x' => 30, 'y' => 40, 'width' => 15, 'height' => 12], 'source' => 'AI',
                        'confirmed_by_inspector' => true, 'estimated_deduction_gbp' => 200,
                    ]);
                }
                Valuation::updateOrCreate(['id' => "val-{$id}"], [
                    'tenant_id' => 'tenant-lefkosa', 'vehicle_id' => "veh-{$id}", 'inspection_id' => "insp-{$id}",
                    'suggested_price' => $suggested, 'min_price' => $suggested - 500, 'max_price' => $suggested + 500,
                    'model_version' => 'valuation-v1.3', 'factors' => [],
                ]);
                Auction::updateOrCreate(['id' => "auc-{$id}"], [
                    'tenant_id' => 'tenant-lefkosa', 'vehicle_id' => "veh-{$id}", 'start_price' => (int) ($suggested * 0.85),
                    'reserve_price' => (int) ($suggested * 0.95), 'reserve_met' => $sold, 'highest_bid' => $sold ? $final : (int) ($suggested * 0.9),
                    'highest_bidder_tenant_id' => 'tenant-girne', 'highest_bidder_alias' => 'Girne Motors', 'sequence_no' => mt_rand(4, 20),
                    'starts_at' => $finished->copy()->subMinutes(20), 'ends_at' => $finished, 'status' => $sold ? 'SOLD' : 'NOT_SOLD',
                ]);
                if ($sold) {
                    Sale::updateOrCreate(['auction_id' => "auc-{$id}"], [
                        'id' => "sale-{$id}", 'winning_tenant_name' => 'Girne Motors', 'final_price' => $final,
                        'sold_at' => $finished, 'certificate_hash' => 'SHA256-DH-'.strtoupper(substr(hash('sha256', $id), 0, 16)),
                    ]);
                    MarketPrice::updateOrCreate(['auction_id' => "auc-{$id}"], [
                        'make' => $make, 'model' => $model, 'year' => $year, 'mileage_km' => $mileage,
                        'final_price' => $final, 'ai_price' => $suggested, 'sold_at' => $finished,
                    ]);
                }
            }
        }
        mt_srand();
    }
}
