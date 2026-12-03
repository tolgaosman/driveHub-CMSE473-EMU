<?php

namespace App\Console\Commands;

use App\Services\BackupService;
use Illuminate\Console\Command;

class BackupDatabase extends Command
{
    protected $signature = 'drivehub:backup';

    protected $description = 'Write a consistent copy of the SQLite database and keep the newest seven (NFR-S3)';

    public function handle(BackupService $backups): int
    {
        $this->info('Backup written: '.$backups->create()['name']);

        return self::SUCCESS;
    }
}
