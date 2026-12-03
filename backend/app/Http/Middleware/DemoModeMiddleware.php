<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Presentation shortcuts behave as if they do not exist when DEMO_MODE=false */
class DemoModeMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        if (! config('drivehub.demo_mode')) {
            return response()->json(['error' => 'Not found'], 404);
        }

        return $next($request);
    }
}
