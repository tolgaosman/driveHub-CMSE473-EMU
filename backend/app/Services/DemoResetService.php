<?php

namespace App\Services;

use Database\Seeders\DatabaseSeeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;

/**
 * B014: Rebuilds seeded demo rows inside a single SQLite write transaction without touching or
 * truncating the database file on disk, keeping WAL/SHM consistent across concurrent processes.
 */
class DemoResetService
{
    public static function lockPath(): string
    {
        return storage_path('framework/demo-reset.lock');
    }

    public static function isResetting(): bool
    {
        $path = self::lockPath();
        if (! File::exists($path)) {
            return false;
        }

        $handle = @fopen($path, 'c+');
        if (! $handle) {
            return false;
        }

        $acquired = flock($handle, LOCK_EX | LOCK_NB);
        if ($acquired) {
            flock($handle, LOCK_UN);
        }
        fclose($handle);

        return ! $acquired;
    }

    public function reset(): void
    {
        File::ensureDirectoryExists(dirname(self::lockPath()));
        $lock = fopen(self::lockPath(), 'c+');
        if ($lock === false) {
            throw new \RuntimeException('Unable to open demo reset lock file.');
        }

        try {
            flock($lock, LOCK_EX);

            $driver = DB::connection()->getDriverName();
            $tables = $this->applicationTables($driver);

            if ($driver === 'sqlite') {
                // PRAGMA foreign_keys must be toggled outside an active transaction in SQLite
                DB::statement('PRAGMA foreign_keys = OFF;');
            }

            try {
                DB::transaction(function () use ($tables) {
                    foreach ($tables as $table) {
                        DB::table($table)->delete();
                    }

                    app(DatabaseSeeder::class)->run();
                }, 3);
            } finally {
                if ($driver === 'sqlite') {
                    DB::statement('PRAGMA foreign_keys = ON;');
                }
            }

            if ($driver === 'sqlite') {
                try {
                    DB::statement('PRAGMA wal_checkpoint(PASSIVE);');
                } catch (\Throwable) {
                    // Best-effort checkpoint
                }
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /** @return string[] */
    private function applicationTables(string $driver): array
    {
        if ($driver === 'sqlite') {
            $rows = DB::select("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");

            return array_values(array_filter(
                array_map(fn ($r) => (string) $r->name, $rows),
                fn (string $name) => $name !== 'migrations'
            ));
        }

        return [];
    }
}

