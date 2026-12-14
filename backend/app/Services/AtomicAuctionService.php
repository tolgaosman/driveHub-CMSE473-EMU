<?php

namespace App\Services;

use App\Models\Auction;
use App\Models\AuditLog;
use App\Models\Bid;
use App\Models\MarketPrice;
use App\Models\Sale;
use App\Models\User;
use App\Models\Vehicle;
use Illuminate\Database\DetectsConcurrencyErrors;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class AtomicAuctionService
{
    use DetectsConcurrencyErrors;

    public function __construct(private AuctionEvents $events) {}

    /**
     * Atomic transactional bid sequencer enforcing REQ-7.1..7.6, BR-3, BR-4, REQ-6.4.
     * An unexpected failure pauses the auction instead of letting it run in an unknown state (NFR-S4).
     */
    public function placeBid(
        string $auctionId,
        User $bidder,
        int $amount,
        string $clientRequestId,
        ?Carbon $now = null
    ): array {
        try {
            $outcome = $this->sequence($auctionId, $bidder, $amount, $clientRequestId, $now ?? Carbon::now());
        } catch (UniqueConstraintViolationException) {
            // The same request arrived twice at once; the first copy won (REQ-7.5)
            return ['accepted' => false, 'statusCode' => 409, 'reason' => 'DUPLICATE'];
        } catch (\Throwable $e) {
            // Lock contention is expected under load and safe to retry
            if ($this->causedByConcurrencyError($e)) {
                return ['accepted' => false, 'statusCode' => 409, 'reason' => 'BUSY_RETRY'];
            }
            Log::error('Bid sequencer failure', ['auction' => $auctionId, 'error' => $e->getMessage()]);
            $this->pause($auctionId, $e->getMessage());

            return ['accepted' => false, 'statusCode' => 503, 'reason' => 'AUCTION_PAUSED'];
        }

        $auction = $outcome['auction'] ?? null;
        $previousBidderId = $outcome['previousBidderId'] ?? null;
        unset($outcome['previousBidderId']);

        // Broadcast and notify outside the transaction so they never hold the auction lock
        if ($auction) {
            try {
                if ($previousBidderId) {
                    $this->events->outbid($auction, $previousBidderId);
                }
                $this->events->broadcast($auction, $outcome['extended'] ? 'EXTENDED' : 'BID');
            } catch (\Throwable $e) {
                Log::warning('Post-bid side effects failed', ['auction' => $auctionId, 'error' => $e->getMessage()]);
            }
        }

        return $outcome;
    }

    private function sequence(
        string $auctionId,
        User $bidder,
        int $amount,
        string $clientRequestId,
        Carbon $now
    ): array {
        $startHr = hrtime(true);

        return DB::transaction(function () use ($auctionId, $bidder, $amount, $clientRequestId, $now, $startHr) {
            /** @var Auction|null $auction */
            $auction = Auction::where('id', $auctionId)->lockForUpdate()->first();
            if (! $auction) {
                return ['accepted' => false, 'statusCode' => 404, 'reason' => 'AUCTION_NOT_FOUND'];
            }

            // REQ-7.5: Idempotency check
            $existing = Bid::where('auction_id', $auctionId)
                ->where('client_request_id', $clientRequestId)
                ->first();
            if ($existing) {
                return [
                    'accepted' => $existing->status === 'ACCEPTED' || $existing->status === 'OUTBID',
                    'statusCode' => 200,
                    'bid' => $existing->toApiArray(),
                    'extended' => false,
                    'reason' => $existing->rejection_reason,
                ];
            }

            $bidder->loadMissing('tenant');
            $alias = $bidder->tenant?->name ?? $bidder->full_name;
            $serverTs = $now->format('H:i:s.v');

            $reject = function (string $status, string $reason, int $statusCode = 409) use (
                $auction, $bidder, $alias, $amount, $clientRequestId, $serverTs, $startHr
            ): array {
                $procMs = max(0.4, round((hrtime(true) - $startHr) / 1_000_000, 2));
                $bid = Bid::create([
                    'id' => 'bid-rej-'.Str::lower(Str::random(8)),
                    'auction_id' => $auction->id,
                    'bidder_id' => $bidder->id,
                    'bidder_tenant_id' => $bidder->tenant_id,
                    'bidder_alias' => $alias,
                    'amount' => $amount,
                    'sequence_no' => null,
                    'status' => $status,
                    'rejection_reason' => $reason,
                    'client_request_id' => $clientRequestId,
                    'processing_ms' => $procMs,
                    'server_timestamp' => $serverTs,
                ]);

                return [
                    'accepted' => false,
                    'statusCode' => $statusCode,
                    'bid' => $bid->toApiArray(),
                    'extended' => false,
                    'reason' => $reason,
                ];
            };

            if ($auction->status === 'PAUSED') {
                return $reject('REJECTED_CLOSED', 'AUCTION_PAUSED');
            }
            if (! in_array($auction->status, ['LIVE', 'EXTENDED'], true) || $now->greaterThanOrEqualTo($auction->ends_at)) {
                return $reject('REJECTED_CLOSED', 'CLOSED');
            }

            // BR-3: Selling gallery cannot bid on its own vehicle
            if ($bidder->tenant_id === $auction->tenant_id) {
                return $reject('REJECTED_OWN_TENANT', 'NOT_ALLOWED_OWN_GALLERY');
            }

            // REQ-7.1: only dealers of an active, verified gallery may bid
            if ($bidder->role !== 'DEALER') {
                return $reject('REJECTED_NOT_DEALER', 'ONLY_DEALERS_CAN_BID', 403);
            }
            if (! $bidder->tenant?->is_active || ! $bidder->tenant?->verified_dealer) {
                return $reject('REJECTED_UNVERIFIED', 'DEALER_NOT_VERIFIED', 403);
            }

            // REQ-7.3: Concurrent duplicate amount rejection
            if ($auction->sequence_no > 0 && $amount === (int) $auction->highest_bid) {
                return $reject('REJECTED_DUPLICATE', 'DUPLICATE');
            }

            // BR-4: Minimum increment check
            $minRequired = $auction->sequence_no === 0
                ? (int) $auction->start_price
                : (int) $auction->highest_bid + (int) $auction->min_increment;

            if ($amount < $minRequired) {
                return $reject('REJECTED_TOO_LOW', 'TOO_LOW (min £'.number_format($minRequired).')');
            }

            // Demote previous highest bid to OUTBID
            $previous = Bid::where('auction_id', $auction->id)->where('status', 'ACCEPTED')->first();
            Bid::where('auction_id', $auction->id)
                ->where('status', 'ACCEPTED')
                ->update(['status' => 'OUTBID']);

            $nextSeq = (int) $auction->sequence_no + 1;
            $auction->sequence_no = $nextSeq;
            $auction->highest_bid = $amount;
            $auction->highest_bidder_tenant_id = $bidder->tenant_id;
            $auction->highest_bidder_alias = $alias;
            if ($amount >= (int) $auction->reserve_price) {
                $auction->reserve_met = true;
            }

            // REQ-6.4: Anti-sniping (+30 s if bid arrives in final 30 s, max 10)
            $extended = false;
            $remainingSec = $now->diffInSeconds($auction->ends_at, false);
            if ($remainingSec <= 30 && $auction->extensions_count < $auction->max_extensions) {
                $auction->ends_at = $auction->ends_at->copy()->addSeconds(30);
                $auction->extensions_count += 1;
                $auction->status = 'EXTENDED';
                $extended = true;
            }

            $auction->save();

            $procMs = max(0.4, round((hrtime(true) - $startHr) / 1_000_000, 2));
            $bid = Bid::create([
                'id' => "bid-{$nextSeq}-".Str::lower(Str::random(6)),
                'auction_id' => $auction->id,
                'bidder_id' => $bidder->id,
                'bidder_tenant_id' => $bidder->tenant_id,
                'bidder_alias' => $alias,
                'amount' => $amount,
                'sequence_no' => $nextSeq,
                'status' => 'ACCEPTED',
                'client_request_id' => $clientRequestId,
                'processing_ms' => $procMs,
                'server_timestamp' => $serverTs,
            ]);

            return [
                'accepted' => true,
                'statusCode' => 200,
                'bid' => $bid->toApiArray(),
                'extended' => $extended,
                'auction' => $auction,
                'previousBidderId' => $previous && $previous->bidder_tenant_id !== $bidder->tenant_id
                    ? $previous->bidder_id
                    : null,
            ];
        });
    }

    /** UC17 & UC18: Close auction, compare reserve, record Sale + certificate hash */
    public function closeAuction(Auction $auction): string
    {
        $closedNow = false;
        $auction = DB::transaction(function () use ($auction, &$closedNow) {
            $auction = Auction::where('id', $auction->id)->lockForUpdate()->firstOrFail();
            if (! in_array($auction->status, ['LIVE', 'EXTENDED', 'PAUSED'], true)) {
                return $auction;
            }

            $closedNow = true;
            $met = $auction->sequence_no > 0 && $auction->highest_bid >= $auction->reserve_price;
            $vehicle = Vehicle::find($auction->vehicle_id);

            $auction->status = $met ? 'SOLD' : 'NOT_SOLD';
            if ($met) {
                $auction->reserve_met = true;
            }
            $auction->save();

            if ($met) {
                $soldAt = Carbon::now();
                // REQ-6.7: the digest is derived from the sale record, so an altered certificate can be detected
                $digest = hash('sha256', implode('|', [
                    $auction->id, $vehicle?->vin, $auction->highest_bidder_alias,
                    $auction->highest_bid, $auction->sequence_no, $soldAt->toIso8601String(),
                ]));

                Sale::updateOrCreate(
                    ['auction_id' => $auction->id],
                    [
                        'id' => 'sale-'.Str::lower(Str::random(8)),
                        'winning_tenant_name' => $auction->highest_bidder_alias ?? 'Verified Dealer',
                        'final_price' => $auction->highest_bid,
                        'sold_at' => $soldAt,
                        'certificate_hash' => 'SHA256-DH-'.strtoupper(substr($digest, 0, 16)),
                    ]
                );
            }

            if ($vehicle && $met) {
                // REQ-5.4: every hammer price becomes market data for later valuations
                MarketPrice::updateOrCreate(['auction_id' => $auction->id], [
                    'make' => $vehicle->make,
                    'model' => $vehicle->model,
                    'year' => $vehicle->year,
                    'mileage_km' => $vehicle->mileage_km,
                    'final_price' => $auction->highest_bid,
                    'ai_price' => $vehicle->valuation?->suggested_price,
                    'sold_at' => Carbon::now(),
                ]);
            }

            if ($vehicle) {
                $vehicle->status = $met ? 'SOLD' : 'IN_STOCK';
                $vehicle->save();
            }

            return $auction;
        });

        if ($closedNow) {
            try {
                $this->events->closed($auction);
            } catch (\Throwable $e) {
                Log::warning('Post-close side effects failed', ['auction' => $auction->id, 'error' => $e->getMessage()]);
            }
        }

        return $auction->status;
    }

    /** NFR-S4: stop the clock and record why */
    public function pause(string $auctionId, string $cause): void
    {
        try {
            $paused = Auction::where('id', $auctionId)
                ->whereIn('status', ['LIVE', 'EXTENDED'])
                ->update(['status' => 'PAUSED', 'paused_at' => Carbon::now()]);
            if (! $paused) {
                return;
            }
            $auction = Auction::findOrFail($auctionId);
            AuditLog::record(
                null,
                'AUCTION_PAUSED',
                $auctionId,
                'Paused automatically after a sequencer failure: '.Str::limit($cause, 200),
                'ERROR',
                $auction->tenant_id
            );
            $this->events->broadcast($auction, 'PAUSED');
        } catch (\Throwable $e) {
            Log::critical('Could not pause auction', ['auction' => $auctionId, 'error' => $e->getMessage()]);
        }
    }
}
