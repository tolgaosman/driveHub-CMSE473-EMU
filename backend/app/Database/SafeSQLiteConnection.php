<?php

namespace App\Database;

use Illuminate\Database\SQLiteConnection;

class SafeSQLiteConnection extends SQLiteConnection
{
    public function getSchemaBuilder()
    {
        if (is_null($this->schemaGrammar)) {
            $this->useDefaultSchemaGrammar();
        }

        return new SafeSQLiteBuilder($this);
    }
}

