<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // NFR-SEC4: throttle credential guessing and bid flooding
        RateLimiter::for('login', fn (Request $request) => Limit::perMinute((int) config('drivehub.login_rate_per_minute', 5))
            ->by(strtolower((string) $request->input('email')).'|'.$request->ip())
            ->response(fn () => response()->json([
                'error' => 'Too many attempts. Account temporarily locked; wait before trying again (REQ-1.4).',
            ], 429)));

        RateLimiter::for('bids', fn (Request $request) => Limit::perMinute((int) config('drivehub.bid_rate_per_minute', 60))
            ->by($request->attributes->get('auth_user')?->id ?? $request->ip()));

        if (config('database.default') === 'sqlite') {
            try {
                \Illuminate\Support\Facades\DB::statement('PRAGMA journal_mode = WAL;');
                \Illuminate\Support\Facades\DB::statement('PRAGMA synchronous = NORMAL;');
                \Illuminate\Support\Facades\DB::statement('PRAGMA busy_timeout = 5000;');
            } catch (\Throwable) {
                // Ignore if SQLite pragma cannot be applied in-memory
            }
        }
    }
}
