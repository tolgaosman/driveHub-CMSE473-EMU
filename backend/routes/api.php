<?php

use App\Http\Controllers\Api\AccountController;
use App\Http\Controllers\Api\AuctionController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\PlatformController;
use App\Http\Controllers\Api\TeamController;
use App\Http\Controllers\Api\UploadController;
use App\Http\Controllers\Api\VehicleController;
use Illuminate\Support\Facades\Route;

// Public health, OpenAPI & Auth routes
Route::get('/health', [PlatformController::class, 'health'])->middleware('throttle:api');
Route::get('/openapi.json', [PlatformController::class, 'openApi'])->middleware('throttle:api');
Route::get('/demo/accounts', [AuthController::class, 'demoAccounts'])->middleware(['demo', 'throttle:api']);

Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:login');
Route::post('/auth/login/2fa', [AuthController::class, 'completeTwoFactorLogin'])->middleware('throttle:login');
Route::post('/auth/demo-switch', [AuthController::class, 'demoSwitch'])->middleware(['demo', 'throttle:api']);
Route::post('/auth/refresh', [AuthController::class, 'refresh'])->middleware('throttle:60,1');
Route::post('/auth/logout', [AuthController::class, 'logout'])->middleware('throttle:api');
Route::post('/auth/forgot-password', [AccountController::class, 'forgotPassword'])->middleware('throttle:login');
Route::post('/auth/reset-password', [AccountController::class, 'resetPassword'])->middleware('throttle:10,1');
Route::get('/auth/invitation', [AccountController::class, 'showInvitation'])->middleware('throttle:30,1');
Route::post('/auth/accept-invitation', [AccountController::class, 'acceptInvitation'])->middleware('throttle:10,1');
Route::get('/exchange-rate', [PlatformController::class, 'exchangeRate'])->middleware('throttle:api');

// Signed chunk upload: the expiring signature stands in for the session token (NFR-SEC6)
Route::put('/uploads/{id}/chunks/{index}', [UploadController::class, 'putChunk'])
    ->whereNumber('index')
    ->middleware(['signed:relative', 'throttle:uploads'])
    ->name('uploads.chunk');

// Protected JWT Multi-Tenant Routes
Route::middleware(['jwt'])->group(function () {
    // Resumable Multipart Chunked Upload + Live Python AI Photo Analysis (dedicated high bucket)
    Route::middleware(['throttle:uploads', 'role:INSPECTOR,GALLERY_MANAGER,PLATFORM_ADMIN'])->group(function () {
        Route::post('/uploads/init', [UploadController::class, 'init']);
        Route::patch('/uploads/{id}/chunk', [UploadController::class, 'uploadChunk']);
        Route::get('/uploads/{id}/status', [UploadController::class, 'status']);
        Route::post('/uploads/{id}/complete', [UploadController::class, 'complete']);
        Route::post('/inspections/analyze-photo', [UploadController::class, 'analyzePhoto']);
    });

    Route::middleware(['throttle:api'])->group(function () {
        Route::post('/auth/verify-2fa', [AuthController::class, 'verify2fa'])
            ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');
        Route::post('/auth/2fa/setup', [AuthController::class, 'setup2fa'])
            ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');
        Route::post('/auth/2fa/confirm', [AuthController::class, 'confirm2fa'])
            ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');

        Route::get('/vin/{vin}', [VehicleController::class, 'decodeVin']);

    Route::get('/vehicles', [VehicleController::class, 'index']);
    Route::get('/vehicles/{id}', [VehicleController::class, 'show']);
    Route::put('/vehicles/{id}', [VehicleController::class, 'update'])
        ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');
    Route::get('/vehicles/{id}/media', [UploadController::class, 'vehicleMedia']);
    Route::get('/media/{id}', [UploadController::class, 'media']);

    Route::post('/vehicles', [VehicleController::class, 'store'])
        ->middleware('role:INSPECTOR,GALLERY_MANAGER,PLATFORM_ADMIN');

    Route::post('/inspections/complete', [VehicleController::class, 'completeInspection'])
        ->middleware('role:INSPECTOR,GALLERY_MANAGER,PLATFORM_ADMIN');

    Route::put('/vehicles/{id}/price-override', [VehicleController::class, 'overridePrice'])
        ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');

    Route::get('/auctions', [AuctionController::class, 'index'])
        ->middleware('role:DEALER,GALLERY_MANAGER,PLATFORM_ADMIN');
    Route::get('/auctions/{id}', [AuctionController::class, 'show'])
        ->middleware('role:DEALER,GALLERY_MANAGER,PLATFORM_ADMIN');
    Route::post('/auctions', [AuctionController::class, 'store'])
        ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');
    Route::post('/auctions/{id}/cancel', [AuctionController::class, 'cancel'])
        ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');
    Route::post('/auctions/{id}/resume', [AuctionController::class, 'resume'])
        ->middleware('role:PLATFORM_ADMIN');
    Route::post('/auctions/{id}/bids', [AuctionController::class, 'placeBid'])
        ->middleware('throttle:bids');

    Route::get('/notifications', [NotificationController::class, 'index']);
    Route::post('/notifications/read-all', [NotificationController::class, 'readAll']);
    Route::post('/notifications/{id}/read', [NotificationController::class, 'read']);
    Route::get('/me/notification-preferences', [NotificationController::class, 'preferences']);
    Route::put('/me/notification-preferences', [NotificationController::class, 'updatePreferences']);

    Route::get('/reports/summary', [PlatformController::class, 'reportsSummary'])
        ->middleware('role:GALLERY_MANAGER,PLATFORM_ADMIN');
    Route::post('/valuations/preview', [VehicleController::class, 'previewValuation'])
        ->middleware('role:INSPECTOR,GALLERY_MANAGER,PLATFORM_ADMIN');

    Route::middleware('role:GALLERY_MANAGER')->group(function () {
        Route::get('/tenant/users', [TeamController::class, 'index']);
        Route::post('/tenant/users/invite', [TeamController::class, 'invite']);
        Route::patch('/tenant/users/{id}', [TeamController::class, 'update']);
    });

    Route::middleware('role:PLATFORM_ADMIN')->group(function () {
        Route::post('/admin/tenants', [PlatformController::class, 'createTenant']);
        Route::post('/admin/exchange-rate', [PlatformController::class, 'setExchangeRate']);
        Route::get('/admin/emails', [PlatformController::class, 'outboundEmails'])->middleware('demo');
        Route::get('/admin/backups', [PlatformController::class, 'backups']);
        Route::post('/admin/backups', [PlatformController::class, 'createBackup']);
    });
    Route::get('/admin/overview', [PlatformController::class, 'adminOverview'])
        ->middleware('role:PLATFORM_ADMIN');
    Route::patch('/admin/tenants/{id}/toggle', [PlatformController::class, 'toggleTenant'])
        ->middleware('role:PLATFORM_ADMIN');

    // Demo Director live controls
    Route::middleware(['demo'])->group(function () {
        Route::post('/demo/rival-bid', [PlatformController::class, 'demoRivalBid']);
        Route::post('/demo/race-condition', [PlatformController::class, 'demoRaceCondition']);
        Route::post('/demo/fast-forward', [PlatformController::class, 'demoFastForward']);
        Route::post('/demo/close-now', [PlatformController::class, 'demoCloseNow']);
        Route::post('/demo/reset', [PlatformController::class, 'demoReset'])
            ->middleware('role:PLATFORM_ADMIN');
    });
    });
});

