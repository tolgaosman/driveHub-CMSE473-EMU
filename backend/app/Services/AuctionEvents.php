<?php

namespace App\Services;

use App\Events\AuctionUpdatedEvent;
use App\Mail\AuctionResultMail;
use App\Models\Auction;
use App\Models\Bid;
use App\Models\User;
use Illuminate\Support\Facades\Log;

/** Side effects of auction state changes. Always called after the transaction has committed. */
class AuctionEvents
{
    public function __construct(private NotificationService $notifications, private MailService $mail) {}

    public function broadcast(Auction $auction, string $change): void
    {
        try {
            event(new AuctionUpdatedEvent(
                $auction->id,
                $change,
                $auction->status,
                (int) $auction->highest_bid,
                (int) $auction->sequence_no,
                $auction->ends_at?->toISOString()
            ));
        } catch (\Throwable $e) {
            // Clients fall back to polling when the WebSocket server is offline
            Log::warning('Auction broadcast failed', ['auction' => $auction->id, 'error' => $e->getMessage()]);
        }
    }

    public function started(Auction $auction): void
    {
        $dealers = User::where('role', 'DEALER')
            ->where('is_active', true)
            ->where('tenant_id', '!=', $auction->tenant_id)
            ->whereHas('tenant', fn ($q) => $q->where('is_active', true)->where('verified_dealer', true))
            ->get();

        $this->notifications->notify(
            $dealers->concat($this->notifications->managersOf($auction->tenant_id)),
            'AUCTION_STARTED',
            'Auction started: '.$this->label($auction),
            'Bidding is open from £'.number_format($auction->start_price).'.'
        );
        $this->broadcast($auction, 'STARTED');
    }

    public function outbid(Auction $auction, string $previousBidderId): void
    {
        if (! $user = User::find($previousBidderId)) {
            return;
        }
        $this->notifications->notify(
            [$user],
            'OUTBID',
            'You have been outbid: '.$this->label($auction),
            'The highest bid is now £'.number_format($auction->highest_bid).'.'
        );
    }

    /** REQ-10.1 / REQ-10.2: tell the winner, the other bidders and the seller */
    public function closed(Auction $auction): void
    {
        $label = $this->label($auction);
        $price = '£'.number_format($auction->highest_bid);
        $sold = $auction->status === 'SOLD';

        $placed = Bid::where('auction_id', $auction->id)->whereNotNull('sequence_no');
        $winnerId = $sold ? (clone $placed)->orderByDesc('sequence_no')->value('bidder_id') : null;
        $winner = $winnerId ? User::find($winnerId) : null;

        $winningSide = $winner
            ? collect([$winner])->concat($this->notifications->managersOf($winner->tenant_id))->unique('id')
            : collect();
        $this->notifications->notify($winningSide, 'AUCTION_WON', "You won: {$label}", "Final price {$price}.");

        $losers = User::whereIn('id', (clone $placed)->pluck('bidder_id')->unique())
            ->whereNotIn('id', $winningSide->pluck('id'))
            ->get();
        $this->notifications->notify(
            $losers,
            'AUCTION_LOST',
            "Auction closed: {$label}",
            $sold ? "Sold to another gallery for {$price}." : 'Closed without meeting the reserve price.'
        );

        $sellers = $this->notifications->managersOf($auction->tenant_id);
        $result = $sold ? "Sold for {$price}." : 'Not sold: the reserve price was not met.';
        $this->notifications->notify($sellers, 'SELLER_RESULT', "Your auction ended: {$label}", $result);

        $link = config('drivehub.web_url').'/live-room';
        foreach ($sellers as $seller) {
            $this->mail->send($seller->email, new AuctionResultMail("Your auction ended: {$label}", [$result], $link));
        }
        if ($winner) {
            $this->mail->send($winner->email, new AuctionResultMail("You won: {$label}", ["Final price {$price}."], $link));
        }

        $this->broadcast($auction, 'CLOSED');
    }

    public function label(Auction $auction): string
    {
        $vehicle = $auction->vehicle;

        return $vehicle ? "{$vehicle->year} {$vehicle->make} {$vehicle->model}" : $auction->id;
    }
}
