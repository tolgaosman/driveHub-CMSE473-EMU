<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

class BackupService
{
    private const KEEP = 7;

    public function directory(): string
    {
        return storage_path('app/backups');
    }

    /** VACUUM INTO produces a consistent snapshot even while the WAL database is being written */
    public function create(): array
    {
        if (DB::connection()->getDriverName() !== 'sqlite') {
            throw new \RuntimeException('Automatic backup supports the SQLite deployment only.');
        }
        File::ensureDirectoryExists($this->directory());
        $name = 'drivehub-'.now()->format('Ymd-His').'-'.Str::lower(Str::random(4)).'.sqlite';
        $path = str_replace('\\', '/', $this->directory().'/'.$name);
        DB::statement('VACUUM INTO '.DB::connection()->getPdo()->quote($path));

        foreach (array_slice($this->list(), self::KEEP) as $old) {
            File::delete($this->directory().'/'.$old['name']);
        }

        return ['name' => $name, 'sizeBytes' => File::size($path)];
    }

    /** Newest first; the timestamp in the name orders them */
    public function list(): array
    {
        $files = glob($this->directory().'/drivehub-*.sqlite') ?: [];
        rsort($files);

        return array_map(fn (string $f) => ['name' => basename($f), 'sizeBytes' => filesize($f)], $files);
    }
}
