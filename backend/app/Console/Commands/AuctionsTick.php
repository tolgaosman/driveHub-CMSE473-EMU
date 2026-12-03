<?php

namespace App\Console\Commands;

use App\Services\AuctionLifecycleService;
use Illuminate\Console\Command;

class AuctionsTick extends Command
{
    protected $signature = 'auctions:tick';

    protected $description = 'Open scheduled auctions that are due and close expired ones (REQ-6.3)';

    public function handle(AuctionLifecycleService $lifecycle): int
    {
        $result = $lifecycle->tick();
        $this->info("Opened {$result['opened']}, closed {$result['closed']}.");

        return self::SUCCESS;
    }
}
