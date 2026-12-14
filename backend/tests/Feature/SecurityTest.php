<?php

namespace Tests\Feature;

use App\Models\Tenant;
use App\Models\User;
use App\Services\JwtService;
use App\Services\TotpService;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class SecurityTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    private function as(string $userId): static
    {
        $token = app(JwtService::class)->sign(User::with('tenant')->findOrFail($userId));

        return $this->withHeader('Authorization', "Bearer {$token}");
    }

    private function login(): array
    {
        return $this->postJson('/api/auth/login', [
            'email' => 'mehmet.d@girnemotors.com',
            'password' => 'password123',
        ])->assertOk()->json();
    }

    public function test_only_dealers_may_bid(): void
    {
        // The platform admin belongs to another gallery but is not a dealer
        $this->as('user-admin')
            ->postJson('/api/auctions/auc-bmw-320d/bids', ['amount' => 13500, 'clientRequestId' => 'adm-1'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'ONLY_DEALERS_CAN_BID');
    }

    public function test_unverified_dealer_cannot_bid_or_view_rooms(): void
    {
        Tenant::where('id', 'tenant-girne')->update(['verified_dealer' => false]);

        $this->as('user-mehmet')
            ->postJson('/api/auctions/auc-bmw-320d/bids', ['amount' => 13500, 'clientRequestId' => 'unv-1'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'DEALER_NOT_VERIFIED');
        $this->as('user-mehmet')->getJson('/api/auctions')->assertStatus(403);
    }

    public function test_inspector_cannot_enter_auction_rooms(): void
    {
        $this->as('user-kemal')->getJson('/api/auctions')->assertStatus(403);
    }

    public function test_refresh_token_rotates_and_replay_revokes_all_sessions(): void
    {
        $session = $this->login();

        $next = $this->postJson('/api/auth/refresh', ['refreshToken' => $session['refreshToken']])
            ->assertOk()->json();
        $this->assertNotSame($session['refreshToken'], $next['refreshToken']);

        // Replaying the old token fails and kills the new one too
        $this->postJson('/api/auth/refresh', ['refreshToken' => $session['refreshToken']])->assertStatus(401);
        $this->postJson('/api/auth/refresh', ['refreshToken' => $next['refreshToken']])->assertStatus(401);
    }

    public function test_logout_revokes_refresh_token(): void
    {
        $session = $this->login();

        $this->postJson('/api/auth/logout', ['refreshToken' => $session['refreshToken']])->assertOk();
        $this->postJson('/api/auth/refresh', ['refreshToken' => $session['refreshToken']])->assertStatus(401);
    }

    public function test_suspended_gallery_loses_access(): void
    {
        Tenant::where('id', 'tenant-girne')->update(['is_active' => false]);

        $this->as('user-mehmet')->getJson('/api/vehicles')->assertStatus(403);
    }

    public function test_demo_shortcuts_disappear_when_demo_mode_is_off(): void
    {
        config(['drivehub.demo_mode' => false]);

        $this->postJson('/api/auth/demo-switch', ['userId' => 'user-admin'])->assertStatus(404);
        $this->getJson('/api/demo/accounts')->assertStatus(404);
        $this->as('user-admin')->postJson('/api/demo/reset')->assertStatus(404);
    }

    public function test_platform_overview_is_admin_only(): void
    {
        $this->as('user-ayse')->getJson('/api/admin/overview')->assertStatus(403);
        $this->as('user-admin')->getJson('/api/admin/overview')->assertOk();
    }

    public function test_demo_reset_requires_platform_admin(): void
    {
        $this->postJson('/api/demo/reset')->assertStatus(401);
        $this->as('user-ayse')->postJson('/api/demo/reset')->assertStatus(403);
    }

    public function test_login_is_rate_limited_and_security_headers_are_sent(): void
    {
        $bad = ['email' => 'selim@magusacars.com', 'password' => 'wrong'];
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/auth/login', $bad)->assertStatus(401);
        }
        $this->postJson('/api/auth/login', $bad)
            ->assertStatus(429)
            ->assertHeader('X-Content-Type-Options', 'nosniff');
    }

    public function test_managers_and_admins_must_complete_rfc6238_2fa_when_demo_mode_is_off(): void
    {
        config(['drivehub.demo_mode' => false]);

        // Unenrolled manager gets first-time Base32 secret + otpauth URI and NO access/refresh token
        User::where('id', 'user-ayse')->update([
            'two_factor_enabled' => false,
            'two_factor_secret' => null,
            'two_factor_confirmed_at' => null,
        ]);

        $step1 = $this->postJson('/api/auth/login', [
            'email' => 'ayse.kaya@gallery-lefkosa.com',
            'password' => 'password123',
        ])->assertOk()->json();

        $this->assertTrue($step1['requiresTwoFactor']);
        $this->assertTrue($step1['setupRequired']);
        $this->assertArrayNotHasKey('token', $step1);
        $this->assertArrayNotHasKey('refreshToken', $step1);
        $this->assertStringStartsWith('otpauth://totp/', $step1['otpauthUrl']);

        // Challenge token must NOT grant access to protected endpoints
        $this->withHeader('Authorization', "Bearer {$step1['challengeToken']}")
            ->getJson('/api/vehicles')
            ->assertStatus(401);

        // Hardcoded demo code "473017" must be rejected when DEMO_MODE=false
        $this->postJson('/api/auth/login/2fa', [
            'challengeToken' => $step1['challengeToken'],
            'code' => '473017',
        ])->assertStatus(422);

        // Valid RFC 6238 TOTP computed from user's random Base32 secret completes login
        $code = app(TotpService::class)->codeFor($step1['secret']);
        $session = $this->postJson('/api/auth/login/2fa', [
            'challengeToken' => $step1['challengeToken'],
            'code' => $code,
        ])->assertOk()->json();

        $this->assertNotEmpty($session['token']);
        $this->assertNotEmpty($session['refreshToken']);
        $this->assertNotNull(User::findOrFail('user-ayse')->two_factor_confirmed_at);

        // Subsequent login requires 2FA without re-exposing the secret
        $step1Again = $this->postJson('/api/auth/login', [
            'email' => 'ayse.kaya@gallery-lefkosa.com',
            'password' => 'password123',
        ])->assertOk()->json();
        $this->assertTrue($step1Again['requiresTwoFactor']);
        $this->assertFalse($step1Again['setupRequired']);
        $this->assertArrayNotHasKey('secret', $step1Again);

        // Dealer login still succeeds in a single step when DEMO_MODE=false
        $dealer = $this->postJson('/api/auth/login', [
            'email' => 'mehmet.d@girnemotors.com',
            'password' => 'password123',
        ])->assertOk()->json();
        $this->assertNotEmpty($dealer['token']);
    }

    public function test_general_api_rate_limit_blocks_flooding_without_breaking_polling_or_uploads(): void
    {
        // 1. General API endpoints enforce throttle:api when limit is exceeded
        config(['drivehub.api_rate_per_minute' => 4]);
        for ($i = 0; $i < 4; $i++) {
            $this->as('user-ayse')->getJson('/api/vehicles')->assertOk();
        }
        $this->as('user-ayse')->getJson('/api/vehicles')->assertStatus(429);

        // 2. Default limits allow live-room fallback polling (80 polls) and 8-photo multi-chunk uploads without 429
        config(['drivehub.api_rate_per_minute' => 240, 'drivehub.upload_rate_per_minute' => 600]);
        for ($i = 0; $i < 80; $i++) {
            $this->as('user-mehmet')->getJson('/api/auctions')->assertOk();
        }

        $chunk = base64_encode(str_repeat('X', 256));
        foreach (['front', 'front-right', 'right', 'rear-right', 'rear', 'rear-left', 'left', 'front-left'] as $angle) {
            $init = $this->as('user-kemal')->postJson('/api/uploads/init', [
                'vehicleId' => 'veh-golf',
                'angle' => $angle,
                'fileName' => "{$angle}.jpg",
                'totalBytes' => 512,
                'totalChunks' => 2,
            ])->assertCreated()->json();

            $this->as('user-kemal')->patchJson("/api/uploads/{$init['uploadId']}/chunk", ['chunkIndex' => 0, 'dataBase64' => $chunk])->assertOk();
            $this->as('user-kemal')->patchJson("/api/uploads/{$init['uploadId']}/chunk", ['chunkIndex' => 1, 'dataBase64' => $chunk])->assertOk();
            $this->as('user-kemal')->postJson("/api/uploads/{$init['uploadId']}/complete")->assertCreated();
        }
    }
}
