<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class ServerTimingMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $t0 = hrtime(true);
        /** @var Response $response */
        $response = $next($request);
        $elapsedMs = round((hrtime(true) - $t0) / 1_000_000, 2);

        $response->headers->set('X-Response-Time-Ms', (string) $elapsedMs);
        $response->headers->set('Server-Timing', "laravel;dur={$elapsedMs}");

        return $response;
    }
}
