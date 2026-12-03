<?php

namespace App\Events;

use Illuminate\Broadcasting\Channel;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * REQ-7.4: "something changed" signal for auction rooms. The channel is public, so the payload
 * deliberately carries no reserve price or bidder identity; clients re-read through the API.
 */
class AuctionUpdatedEvent implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets;

    public function __construct(
        public readonly string $auctionId,
        public readonly string $change,
        public readonly string $status,
        public readonly int $highestBid,
        public readonly int $sequenceNo,
        public readonly ?string $endsAt
    ) {}

    public function broadcastOn(): array
    {
        return [new Channel('auctions')];
    }

    public function broadcastAs(): string
    {
        return 'auction.updated';
    }
}
