<?php

namespace Tests\Feature;

use App\Models\Tenant;
use App\Models\User;
use App\Services\JwtService;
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
}
