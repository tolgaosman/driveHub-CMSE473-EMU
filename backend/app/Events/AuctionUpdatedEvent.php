<?php

namespace App\Events;

use Illuminate\Broadcasting\Channel;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class AuctionUpdatedEvent implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public readonly array $auction,
        public readonly ?array $latestBid = null,
        public readonly bool $extended = false
    ) {}

    public function broadcastOn(): array
    {
        return [
            new Channel('auctions'),
            new Channel('auction.'.$this->auction['id']),
        ];
    }

    public function broadcastAs(): string
    {
        return 'auction.updated';
    }
}
