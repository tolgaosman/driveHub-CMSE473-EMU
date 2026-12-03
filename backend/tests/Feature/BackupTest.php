<?php

namespace Tests\Feature;

use App\Services\BackupService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class BackupTest extends TestCase
{
    /** VACUUM cannot run inside the transaction RefreshDatabase opens, so this uses a throwaway file */
    public function test_backup_command_writes_a_readable_copy_and_keeps_seven(): void
    {
        $dir = storage_path('framework/testing/backup-'.uniqid());
        File::ensureDirectoryExists($dir);
        File::put("{$dir}/source.sqlite", '');
        config(['database.connections.sqlite.database' => "{$dir}/source.sqlite"]);
        DB::purge('sqlite');
        DB::statement('CREATE TABLE probe (value TEXT)');
        DB::table('probe')->insert(['value' => 'kept']);

        $service = new class($dir) extends BackupService
        {
            public function __construct(private string $dir) {}

            public function directory(): string
            {
                return $this->dir.'/out';
            }
        };
        $this->app->instance(BackupService::class, $service);

        for ($i = 0; $i < 9; $i++) {
            $this->travel(1)->seconds();
            $this->artisan('drivehub:backup')->assertSuccessful();
        }

        $backups = $service->list();
        $this->assertCount(7, $backups);
        $copy = new \PDO('sqlite:'.$service->directory().'/'.$backups[0]['name']);
        $this->assertSame('kept', $copy->query('SELECT value FROM probe')->fetchColumn());

        $copy = null;
        DB::purge('sqlite');
        File::deleteDirectory($dir);
    }
}
