<?php

namespace App\Providers;

use App\Models\OutboundEmail;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Mail\Events\MessageSent;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;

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
        // REQ-10.2: keep a copy of everything sent, viewable by the platform admin in demo mode
        Event::listen(MessageSent::class, function (MessageSent $event) {
            $message = $event->message;
            $body = (string) ($message->getTextBody() ?: strip_tags((string) $message->getHtmlBody()));
            preg_match('#https?://\S+#', $body, $link);
            OutboundEmail::create([
                'id' => 'mail-'.Str::lower(Str::random(12)),
                'to_address' => ($message->getTo()[0] ?? null)?->getAddress() ?? 'unknown',
                'subject' => (string) $message->getSubject(),
                'body' => $body,
                'link' => $link[0] ?? null,
            ]);
        });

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
