<?php

namespace App\Console\Commands;

use App\Services\AuctionLifecycleService;
use App\Services\DemoResetService;
use Illuminate\Console\Command;

class AuctionsTick extends Command
{
    protected $signature = 'auctions:tick';

    protected $description = 'Open scheduled auctions that are due and close expired ones (REQ-6.3)';

    public function handle(AuctionLifecycleService $lifecycle): int
    {
        if (DemoResetService::isResetting()) {
            $this->info('Skipped tick while demo reset is in progress.');

            return self::SUCCESS;
        }

        $result = $lifecycle->tick();
        $this->info("Opened {$result['opened']}, closed {$result['closed']}.");

        return self::SUCCESS;
    }
}
