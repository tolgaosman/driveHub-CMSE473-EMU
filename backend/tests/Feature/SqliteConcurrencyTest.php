<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use PDO;
use PDOException;
use Tests\TestCase;

class SqliteConcurrencyTest extends TestCase
{
    public function test_a_transaction_holds_the_write_lock_from_its_first_read(): void
    {
        $file = tempnam(sys_get_temp_dir(), 'drivehub');
        config(['database.connections.lockcheck' => array_merge(
            config('database.connections.sqlite'),
            ['database' => $file],
        )]);

        $first = DB::connection('lockcheck');
        $first->statement('PRAGMA journal_mode = WAL');
        $first->statement('CREATE TABLE counter (value INTEGER)');
        $second = new PDO('sqlite:'.$file);
        $second->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $second->exec('PRAGMA busy_timeout = 0');

        $blocked = false;
        $first->transaction(function () use ($first, $second, &$blocked) {
            $first->table('counter')->count();
            try {
                $second->exec('INSERT INTO counter VALUES (1)');
            } catch (PDOException) {
                $blocked = true;
            }
            $first->table('counter')->insert(['value' => 2]);
        });

        $this->assertTrue($blocked, 'Another writer slipped in between the read and the write.');
        $this->assertSame(1, $first->table('counter')->count());

        DB::purge('lockcheck');
        unset($second);
        @unlink($file);
    }
}
