<?php

namespace App\Database;

use Illuminate\Database\Schema\SQLiteBuilder;

/**
 * B014: Laravel's default SQLiteBuilder::dropAllTables() truncates the database file via
 * file_put_contents($path, ''), bypassing SQLite's VFS while -wal and -shm files remain on disk.
 * Dropping tables through SQLite's own SQL engine keeps the WAL and SHM index consistent even
 * when background processes (schedule:work, Reverb, web server) share the file.
 */
class SafeSQLiteBuilder extends SQLiteBuilder
{
    public function dropAllTables()
    {
        $this->connection->statement('PRAGMA foreign_keys = OFF;');

        try {
            foreach ($this->getCurrentSchemaListing() as $schema) {
                $tables = $this->connection->select(
                    "SELECT name FROM \"{$schema}\".sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
                );

                foreach ($tables as $table) {
                    $escaped = str_replace('"', '""', (string) $table->name);
                    $this->connection->statement("DROP TABLE IF EXISTS \"{$schema}\".\"{$escaped}\"");
                }
            }
        } finally {
            $this->connection->statement('PRAGMA foreign_keys = ON;');
        }

        $database = $this->connection->getDatabaseName();
        if ($database !== ':memory:' && ! str_contains($database, 'mode=memory')) {
            try {
                $this->connection->statement('PRAGMA wal_checkpoint(TRUNCATE);');
            } catch (\Throwable) {
                // Best-effort checkpoint; SQLite will checkpoint automatically if a reader holds a lock
            }
        }
    }
}

