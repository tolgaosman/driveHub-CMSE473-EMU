<?php

namespace Tests\Feature;

use App\Models\Auction;
use App\Models\User;
use App\Services\JwtService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class DemoResetIntegrityTest extends TestCase
{
    public function test_demo_reset_and_migrate_fresh_keep_wal_sqlite_database_intact(): void
    {
        $dir = storage_path('framework/testing/b014-'.uniqid());
        File::ensureDirectoryExists($dir);
        $dbPath = "{$dir}/drivehub.sqlite";
        File::put($dbPath, '');

        $previousDb = config('database.connections.sqlite.database');
        config(['database.connections.sqlite.database' => $dbPath]);
        DB::purge('sqlite');

        $reader = null;
        try {
            DB::statement('PRAGMA journal_mode = WAL;');
            DB::statement('PRAGMA synchronous = NORMAL;');
            DB::statement('PRAGMA busy_timeout = 5000;');

            // 1. First migrate + seed
            $this->artisan('migrate:fresh', ['--seed' => true, '--force' => true])->assertSuccessful();

            // Hold a second connection open (simulating schedule:work / concurrent reader)
            $reader = new \PDO("sqlite:{$dbPath}");
            $reader->exec('PRAGMA busy_timeout = 5000;');
            $this->assertGreaterThan(0, (int) $reader->query('SELECT COUNT(*) FROM auctions')->fetchColumn());

            // Mutate state so uncheckpointed frames sit in -wal
            Auction::where('id', 'auc-bmw-320d')->update(['highest_bid' => 19999]);

            $admin = User::with('tenant')->findOrFail('user-admin');
            $token = app(JwtService::class)->sign($admin);

            // 2. Repeated demo resets via HTTP endpoint must restore seeded values with PRAGMA integrity_check = ok
            for ($i = 0; $i < 3; $i++) {
                $resp = $this->withHeader('Authorization', "Bearer {$token}")
                    ->postJson('/api/demo/reset')
                    ->assertOk()
                    ->assertJsonPath('ok', true);
                $token = $resp->json('token');

                $this->assertSame(12900, (int) Auction::findOrFail('auc-bmw-320d')->highest_bid);
                $this->assertSame('ok', $reader->query('PRAGMA integrity_check')->fetchColumn());
            }

            // 3. Manual migrate:fresh while a reader connection & WAL exist must also succeed cleanly
            Auction::where('id', 'auc-bmw-320d')->update(['highest_bid' => 21000]);
            $this->artisan('migrate:fresh', ['--seed' => true, '--force' => true])->assertSuccessful();
            $this->assertSame('ok', $reader->query('PRAGMA integrity_check')->fetchColumn());
            $this->assertSame(12900, (int) Auction::findOrFail('auc-bmw-320d')->highest_bid);
        } finally {
            $reader = null;
            DB::purge('sqlite');
            config(['database.connections.sqlite.database' => $previousDb]);
            DB::purge('sqlite');
            File::deleteDirectory($dir);
        }
    }
}

