<?php

namespace Tests\Feature;

use App\Models\Auction;
use App\Models\ExchangeRate;
use App\Models\Invitation;
use App\Models\MarketPrice;
use App\Models\OutboundEmail;
use App\Models\Sale;
use App\Models\User;
use App\Services\AtomicAuctionService;
use App\Services\JwtService;
use App\Services\ValuationService;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PlatformFeaturesTest extends TestCase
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

    private function tokenFromLastEmail(string $to): string
    {
        $mail = OutboundEmail::where('to_address', $to)->latest()->orderByDesc('id')->firstOrFail();
        parse_str((string) parse_url($mail->link, PHP_URL_QUERY), $query);

        return $query['token'];
    }

    public function test_reports_are_computed_from_records_and_scoped_by_gallery(): void
    {
        $all = $this->as('user-admin')->getJson('/api/reports/summary')->assertOk()->json();
        $from = $all['period']['from'];
        $this->assertSame(
            Sale::whereDate('sold_at', '>=', $from)->where('sold_at', '<=', now()->endOfDay())->count(),
            $all['kpis']['vehiclesSold']
        );
        $this->assertCount(6, $all['monthly']);
        $this->assertGreaterThan(0, $all['kpis']['sellThroughRate']);

        $girne = $this->as('user-ayse')->getJson('/api/reports/summary')->json();
        $this->assertGreaterThan(0, $girne['kpis']['vehiclesSold']);
        $this->as('user-mehmet')->getJson('/api/reports/summary')->assertStatus(403);

        $empty = $this->as('user-admin')->getJson('/api/reports/summary?from=2001-01-01&to=2001-02-01')->json();
        $this->assertSame(0, $empty['kpis']['vehiclesSold']);
        $this->assertSame([], $empty['damageBreakdown']);
    }

    public function test_inventory_hides_archive_and_filters_by_year(): void
    {
        $vehicles = $this->as('user-ayse')->getJson('/api/vehicles?yearFrom=2017&yearTo=2018')->assertOk()->json('vehicles');

        $this->assertNotEmpty($vehicles);
        foreach ($vehicles as $v) {
            $this->assertNotSame('ARCHIVED', $v['status']);
            $this->assertContains($v['year'], [2017, 2018]);
        }
    }

    public function test_administrator_sets_the_daily_exchange_rate(): void
    {
        $this->as('user-ayse')->postJson('/api/admin/exchange-rate', ['gbpToTry' => 50])->assertStatus(403);
        $this->as('user-admin')->postJson('/api/admin/exchange-rate', ['gbpToTry' => 51.25])->assertOk();
        $this->as('user-admin')->postJson('/api/admin/exchange-rate', ['gbpToTry' => 51.5])->assertOk();

        $this->getJson('/api/exchange-rate')->assertJsonPath('gbpToTry', 51.5)->assertJsonPath('isToday', true);
        $this->assertSame(1, ExchangeRate::count());
    }

    public function test_closed_sales_feed_market_comparables_into_valuation(): void
    {
        MarketPrice::query()->delete();
        $service = app(ValuationService::class);
        $without = $service->calculate('BMW', 2016, 100000, []);

        foreach ([1, 2, 3] as $i) {
            MarketPrice::create(['make' => 'BMW', 'model' => '320d', 'year' => 2016, 'mileage_km' => 90000, 'final_price' => 20000, 'sold_at' => now()->subDays($i)]);
        }
        $with = $service->calculate('BMW', 2016, 100000, []);
        $this->assertGreaterThan($without['suggestedPrice'], $with['suggestedPrice']);
        $this->assertContains('MARKET', array_column($with['factors'], 'category'));

        app(AtomicAuctionService::class)->closeAuction(Auction::find('auc-bmw-320d'));
        $this->assertTrue(MarketPrice::where('auction_id', 'auc-bmw-320d')->where('final_price', 12900)->exists());
    }

    public function test_password_reset_link_is_single_use_and_expires(): void
    {
        $email = 'selim@magusacars.com';
        $this->postJson('/api/auth/forgot-password', ['email' => 'nobody@example.com'])->assertOk();
        $this->assertSame(0, OutboundEmail::count());

        $this->postJson('/api/auth/forgot-password', ['email' => $email])->assertOk();
        $token = $this->tokenFromLastEmail($email);
        $this->postJson('/api/auth/reset-password', ['token' => $token, 'password' => 'newpass2026'])->assertOk();
        $this->postJson('/api/auth/reset-password', ['token' => $token, 'password' => 'another2026'])->assertStatus(422);
        $this->postJson('/api/auth/login', ['email' => $email, 'password' => 'newpass2026'])->assertOk();

        $this->travel(1)->minutes();
        $this->postJson('/api/auth/forgot-password', ['email' => $email])->assertOk();
        $late = $this->tokenFromLastEmail($email);
        $this->travel(31)->minutes();
        $this->postJson('/api/auth/reset-password', ['token' => $late, 'password' => 'newpass2027'])->assertStatus(422);
    }

    public function test_manager_invites_and_manages_only_own_gallery(): void
    {
        $this->as('user-ayse')->postJson('/api/tenant/users/invite', ['email' => 'new@gallery-lefkosa.com', 'role' => 'PLATFORM_ADMIN'])
            ->assertStatus(422);
        $this->as('user-ayse')->postJson('/api/tenant/users/invite', ['email' => 'new@gallery-lefkosa.com', 'role' => 'INSPECTOR'])
            ->assertCreated();

        $token = $this->tokenFromLastEmail('new@gallery-lefkosa.com');
        $this->getJson("/api/auth/invitation?token={$token}")->assertOk()->assertJsonPath('tenantName', 'Lefkoşa Auto Gallery');
        $accept = ['token' => $token, 'fullName' => 'Yeni Eksper', 'password' => 'welcome2026'];
        $this->postJson('/api/auth/accept-invitation', $accept)->assertCreated();
        $this->postJson('/api/auth/accept-invitation', $accept)->assertStatus(422);

        $created = User::where('email', 'new@gallery-lefkosa.com')->firstOrFail();
        $this->assertSame('tenant-lefkosa', $created->tenant_id);

        $this->as('user-ayse')->patchJson('/api/tenant/users/user-mehmet', ['isActive' => false])->assertStatus(404);
        $this->as('user-ayse')->patchJson('/api/tenant/users/user-ayse', ['isActive' => false])->assertStatus(422);
        $this->as('user-ayse')->patchJson("/api/tenant/users/{$created->id}", ['isActive' => false])->assertOk();
        $this->postJson('/api/auth/login', ['email' => $created->email, 'password' => 'welcome2026'])->assertStatus(401);
    }

    public function test_administrator_creates_a_gallery_and_invites_its_manager(): void
    {
        $payload = ['name' => 'İskele Oto', 'city' => 'İskele', 'taxNo' => 'CY-ISK-10001', 'plan' => 'PRO', 'managerEmail' => 'boss@iskeleoto.com'];
        $this->as('user-ayse')->postJson('/api/admin/tenants', $payload)->assertStatus(403);
        $this->as('user-admin')->postJson('/api/admin/tenants', $payload)->assertCreated()
            ->assertJsonPath('tenant.verifiedDealer', false);

        $this->assertTrue(Invitation::where('email', 'boss@iskeleoto.com')->where('role', 'GALLERY_MANAGER')->exists());
        $this->as('user-admin')->getJson('/api/admin/emails')->assertOk();
        $this->as('user-admin')->patchJson('/api/admin/tenants/tenant-platform/toggle')->assertStatus(422);
    }
}
