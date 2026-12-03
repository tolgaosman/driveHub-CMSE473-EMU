<?php

namespace App\Services;

use App\Models\Auction;
use App\Models\AuditLog;
use App\Models\User;
use App\Models\Vehicle;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class AuctionLifecycleService
{
    public function __construct(private AtomicAuctionService $sequencer, private AuctionEvents $events) {}

    /** REQ-6.3: open auctions that are due and settle the ones that have run out */
    public function tick(): array
    {
        $opened = 0;
        $due = Auction::where('status', 'SCHEDULED')->where('starts_at', '<=', Carbon::now())->get();
        foreach ($due as $auction) {
            // Conditional update: only one concurrent caller gets to open it
            $won = Auction::where('id', $auction->id)->where('status', 'SCHEDULED')->update(['status' => 'LIVE']);
            if ($won) {
                $opened++;
                $this->events->started($auction->refresh());
            }
        }

        $closed = 0;
        $expired = Auction::whereIn('status', ['LIVE', 'EXTENDED'])->where('ends_at', '<=', Carbon::now())->get();
        foreach ($expired as $auction) {
            $this->sequencer->closeAuction($auction);
            $closed++;
        }

        return ['opened' => $opened, 'closed' => $closed];
    }

    /** REQ-6.6: a scheduled auction may be withdrawn before it opens */
    public function cancel(Auction $auction, User $actor): bool
    {
        $cancelled = DB::transaction(function () use ($auction) {
            $updated = Auction::where('id', $auction->id)
                ->where('status', 'SCHEDULED')
                ->where('starts_at', '>', Carbon::now())
                ->update(['status' => 'CANCELLED']);
            if ($updated) {
                Vehicle::where('id', $auction->vehicle_id)->update(['status' => 'IN_STOCK']);
            }

            return (bool) $updated;
        });

        if ($cancelled) {
            $auction->refresh();
            AuditLog::record($actor, 'AUCTION_CANCELLED', $auction->id, 'Cancelled before start: '.$this->events->label($auction).'.', 'WARNING');
            $this->events->broadcast($auction, 'CANCELLED');
        }

        return $cancelled;
    }

    /** NFR-S4: resume and give bidders back the time lost while paused */
    public function resume(Auction $auction, User $actor): bool
    {
        if ($auction->status !== 'PAUSED') {
            return false;
        }
        $lost = $auction->paused_at ? (int) abs($auction->paused_at->diffInSeconds(Carbon::now())) : 0;
        $auction->ends_at = $auction->ends_at->copy()->addSeconds($lost);
        $auction->status = 'LIVE';
        $auction->paused_at = null;
        $auction->save();

        AuditLog::record($actor, 'AUCTION_RESUMED', $auction->id, "Resumed; {$lost} s added back to the clock.", 'WARNING', $auction->tenant_id);
        $this->events->broadcast($auction, 'RESUMED');

        return true;
    }
}
