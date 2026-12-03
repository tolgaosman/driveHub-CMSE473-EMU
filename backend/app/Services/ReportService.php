<?php

namespace App\Services;

use App\Models\Auction;
use App\Models\Bid;
use App\Models\DamageDetection;
use App\Models\Inspection;
use App\Models\Sale;
use App\Models\Valuation;
use App\Models\Vehicle;
use Illuminate\Support\Carbon;

/** REQ-8.2 / REQ-8.3: every figure is computed from stored records */
class ReportService
{
    private const BUCKETS = [['0–3 ms', 3], ['3–6 ms', 6], ['6–10 ms', 10], ['10–15 ms', 15], ['15+ ms', PHP_INT_MAX]];

    /** @param ?string $tenantId  null reports on the whole platform */
    public function summary(?string $tenantId, Carbon $from, Carbon $to): array
    {
        $scope = fn ($query) => $tenantId ? $query->where('tenant_id', $tenantId) : $query;

        $inspections = $scope(Inspection::query())->whereBetween('finalized_at', [$from, $to])->get();

        $sales = Sale::whereBetween('sold_at', [$from, $to])
            ->whereIn('auction_id', $scope(Auction::query())->select('id'))
            ->get();

        $closed = $scope(Auction::query())->whereIn('status', ['SOLD', 'NOT_SOLD'])->whereBetween('ends_at', [$from, $to]);
        $closedCount = (clone $closed)->count();
        $soldCount = (clone $closed)->where('status', 'SOLD')->count();

        // Final price against the AI suggestion for the same vehicle
        $vehicleByAuction = Auction::whereIn('id', $sales->pluck('auction_id'))->pluck('vehicle_id', 'id');
        $suggested = Valuation::whereIn('vehicle_id', $vehicleByAuction->values())
            ->orderBy('created_at')->get()->keyBy('vehicle_id');
        $ratios = $sales->map(function (Sale $sale) use ($vehicleByAuction, $suggested) {
            $valuation = $suggested->get($vehicleByAuction->get($sale->auction_id));

            return $valuation && $valuation->suggested_price > 0 ? $sale->final_price / $valuation->suggested_price * 100 : null;
        })->filter();

        $latencies = Bid::whereBetween('created_at', [$from, $to])
            ->whereIn('auction_id', $scope(Auction::query())->select('id'))
            ->pluck('processing_ms')->map(fn ($v) => (float) $v)->sort()->values();

        $damages = DamageDetection::whereIn('inspection_id', $inspections->pluck('id'))
            ->where(fn ($q) => $q->whereNull('confirmed_by_inspector')->orWhere('confirmed_by_inspector', true))
            ->pluck('type');
        $damageTotal = max(1, $damages->count());

        return [
            'period' => ['from' => $from->toDateString(), 'to' => $to->toDateString()],
            'kpis' => [
                'vehiclesInStock' => $scope(Vehicle::query())->whereIn('status', ['IN_STOCK', 'INSPECTED'])->count(),
                'awaitingReview' => $scope(Vehicle::query())->where('status', 'AWAITING_REVIEW')->count(),
                'liveAuctions' => $scope(Auction::query())->whereIn('status', ['LIVE', 'EXTENDED'])->count(),
                'scheduledAuctions' => $scope(Auction::query())->where('status', 'SCHEDULED')->count(),
                'nextAuctionAt' => optional($scope(Auction::query())->where('status', 'SCHEDULED')->orderBy('starts_at')->first())->starts_at?->toISOString(),
                'inspections' => $inspections->count(),
                'avgAiInferenceSec' => round((float) $inspections->avg('inference_time_sec'), 2),
                'vehiclesSold' => $sales->count(),
                'salesVolumeGbp' => (int) $sales->sum('final_price'),
                'sellThroughRate' => $closedCount ? (int) round($soldCount / $closedCount * 100) : 0,
                'avgFinalVsAiPct' => $ratios->count() ? round($ratios->avg(), 1) : 0,
                'p99BidLatencyMs' => $this->percentile($latencies->all(), 99),
            ],
            'monthly' => $this->monthly($from, $to, $inspections, $sales),
            'damageBreakdown' => $damages->countBy()->sortDesc()->map(fn (int $count, string $type) => [
                'type' => $type,
                'count' => $count,
                'percentage' => (int) round($count / $damageTotal * 100),
            ])->values()->all(),
            'latencyBuckets' => $this->buckets($latencies->all()),
        ];
    }

    private function monthly(Carbon $from, Carbon $to, $inspections, $sales): array
    {
        $rows = [];
        for ($month = $from->copy()->startOfMonth(); $month <= $to && count($rows) < 24; $month->addMonth()) {
            $key = $month->format('Y-m');
            $rows[] = [
                'month' => $key,
                'inspected' => $inspections->filter(fn ($i) => $i->finalized_at?->format('Y-m') === $key)->count(),
                'sold' => $sales->filter(fn ($s) => $s->sold_at?->format('Y-m') === $key)->count(),
            ];
        }

        return $rows;
    }

    /** @param float[] $sorted */
    public function percentile(array $sorted, int $p): float
    {
        if (! $sorted) {
            return 0.0;
        }
        $index = (int) ceil($p / 100 * count($sorted)) - 1;

        return round($sorted[max(0, $index)], 2);
    }

    private function buckets(array $latencies): array
    {
        $total = max(1, count($latencies));
        $lower = 0;

        return array_map(function (array $bucket) use ($latencies, $total, &$lower) {
            [$label, $upper] = $bucket;
            $count = count(array_filter($latencies, fn ($v) => $v >= $lower && $v < $upper));
            $lower = $upper;

            return ['range' => $label, 'count' => $count, 'pct' => (int) round($count / $total * 100)];
        }, self::BUCKETS);
    }
}
