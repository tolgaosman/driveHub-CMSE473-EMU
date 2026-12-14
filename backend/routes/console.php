<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('auctions:tick')->everyFiveSeconds()->withoutOverlapping(1);
Schedule::command('drivehub:backup')->dailyAt('02:00');
Schedule::command('vehicles:archive-sold')->dailyAt('02:30')->withoutOverlapping();
Schedule::command('vin:redecode')->hourly()->withoutOverlapping();
