<?php

namespace Tests\Feature;

use App\Events\AuctionUpdatedEvent;
use App\Models\Auction;
use App\Models\AuditLog;
use App\Models\Bid;
use App\Models\Notification;
use App\Models\OutboundEmail;
use App\Models\Sale;
use App\Models\User;
use App\Models\Vehicle;
use App\Services\AtomicAuctionService;
use App\Services\AuctionLifecycleService;
use App\Services\JwtService;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

class AuctionLifecycleTest extends TestCase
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

    private function schedule(): string
    {
        return $this->as('user-ayse')->postJson('/api/auctions', [
            'vehicleId' => 'veh-qashqai',
            'startPrice' => 9500,
            'reservePrice' => 9600,
            'durationMinutes' => 10,
            'launchImmediately' => false,
            'startsAt' => Carbon::now()->addMinutes(5)->toISOString(),
        ])->assertCreated()->json('auction.id');
    }

    private function bid(string $userId, string $auctionId, int $amount): array
    {
        return app(AtomicAuctionService::class)->placeBid(
            $auctionId,
            User::with('tenant')->findOrFail($userId),
            $amount,
            uniqid('t-', true)
        );
    }

    public function test_scheduler_opens_and_closes_auctions_and_notifies_everyone(): void
    {
        $id = $this->schedule();

        $this->travel(6)->minutes();
        app(AuctionLifecycleService::class)->tick();
        $this->assertSame('LIVE', Auction::find($id)->status);
        $this->assertTrue(Notification::where('user_id', 'user-mehmet')->where('type', 'AUCTION_STARTED')->exists());

        $this->bid('user-mehmet', $id, 9500);
        $this->bid('user-selim', $id, 9700);
        $this->assertTrue(Notification::where('user_id', 'user-mehmet')->where('type', 'OUTBID')->exists());

        $this->travel(15)->minutes();
        $this->artisan('auctions:tick')->assertSuccessful();

        $this->assertSame('SOLD', Auction::find($id)->status);
        $auction = Auction::find($id);
        $sale = Sale::where('auction_id', $id)->firstOrFail();
        $expected = hash('sha256', implode('|', [
            $id, $auction->vehicle->vin, $auction->highest_bidder_alias,
            $auction->highest_bid, $auction->sequence_no, $sale->sold_at->toIso8601String(),
        ]));
        $this->assertSame('SHA256-DH-'.strtoupper(substr($expected, 0, 16)), $sale->certificate_hash);
        $this->assertTrue(Notification::where('user_id', 'user-selim')->where('type', 'AUCTION_WON')->exists());
        $this->assertTrue(Notification::where('user_id', 'user-mehmet')->where('type', 'AUCTION_LOST')->exists());
        $this->assertTrue(Notification::where('user_id', 'user-ayse')->where('type', 'SELLER_RESULT')->exists());
        $this->assertTrue(OutboundEmail::where('to_address', 'selim@magusacars.com')->exists());
        $this->assertTrue(OutboundEmail::where('to_address', 'ayse.kaya@gallery-lefkosa.com')->exists());
    }

    public function test_scheduled_auction_can_be_cancelled_only_by_its_seller_before_start(): void
    {
        $id = $this->schedule();

        $this->as('user-mehmet')->postJson("/api/auctions/{$id}/cancel")->assertStatus(403);
        $this->as('user-ayse')->postJson("/api/auctions/{$id}/cancel")->assertOk()
            ->assertJsonPath('auction.status', 'CANCELLED');
        $this->assertSame('IN_STOCK', Vehicle::find('veh-qashqai')->status);
        $this->as('user-ayse')->postJson('/api/auctions/auc-bmw-320d/cancel')->assertStatus(409);
    }

    public function test_vehicle_cannot_be_listed_twice(): void
    {
        $this->schedule();

        $this->as('user-ayse')->postJson('/api/auctions', [
            'vehicleId' => 'veh-qashqai', 'startPrice' => 9500, 'reservePrice' => 9600,
        ])->assertStatus(409);
    }

    public function test_sequencer_failure_pauses_auction_and_resume_returns_lost_time(): void
    {
        $endsAt = Auction::find('auc-bmw-320d')->ends_at->timestamp;
        Bid::creating(fn () => throw new \RuntimeException('disk failure'));

        $outcome = $this->bid('user-selim', 'auc-bmw-320d', 13000);
        Bid::flushEventListeners();

        $this->assertSame('AUCTION_PAUSED', $outcome['reason']);
        $this->assertSame('PAUSED', Auction::find('auc-bmw-320d')->status);
        $this->assertSame(12900, (int) Auction::find('auc-bmw-320d')->highest_bid);
        $this->assertSame('AUCTION_PAUSED', $this->bid('user-selim', 'auc-bmw-320d', 13000)['reason']);

        $this->travel(2)->minutes();
        $this->as('user-ayse')->postJson('/api/auctions/auc-bmw-320d/resume')->assertStatus(403);
        $this->as('user-admin')->postJson('/api/auctions/auc-bmw-320d/resume')->assertOk();

        $auction = Auction::find('auc-bmw-320d');
        $this->assertSame('LIVE', $auction->status);
        $this->assertGreaterThanOrEqual($endsAt + 119, $auction->ends_at->timestamp);
    }

    public function test_accepted_bid_is_broadcast_without_hidden_fields(): void
    {
        Event::fake([AuctionUpdatedEvent::class]);

        $this->assertTrue($this->bid('user-selim', 'auc-bmw-320d', 13000)['accepted']);

        Event::assertDispatched(AuctionUpdatedEvent::class, function (AuctionUpdatedEvent $e) {
            return $e->auctionId === 'auc-bmw-320d' && $e->highestBid === 13000
                && ! property_exists($e, 'reservePrice');
        });
    }

    public function test_optional_notifications_can_be_muted_but_results_cannot(): void
    {
        $this->as('user-mehmet')->putJson('/api/me/notification-preferences', [
            'preferences' => ['OUTBID' => false, 'AUCTION_WON' => false],
        ])->assertOk()->assertJsonPath('preferences.OUTBID', false)->assertJsonMissingPath('preferences.AUCTION_WON');

        $this->bid('user-mehmet', 'auc-bmw-320d', 13000);
        $this->bid('user-selim', 'auc-bmw-320d', 13100);
        $this->assertFalse(Notification::where('user_id', 'user-mehmet')->where('type', 'OUTBID')->exists());

        app(AtomicAuctionService::class)->closeAuction(Auction::find('auc-bmw-320d'));
        $this->assertTrue(Notification::where('user_id', 'user-mehmet')->where('type', 'AUCTION_LOST')->exists());

        $list = $this->as('user-mehmet')->getJson('/api/notifications')->assertOk()->json();
        $this->assertGreaterThan(0, $list['unreadCount']);
        $this->as('user-selim')->postJson("/api/notifications/{$list['notifications'][0]['id']}/read")->assertStatus(404);
        $this->as('user-mehmet')->postJson('/api/notifications/read-all')->assertOk();
        $this->as('user-mehmet')->getJson('/api/notifications')->assertJsonPath('unreadCount', 0);
    }

    public function test_sold_vehicles_are_archived_after_90_days_without_breaking_reports(): void
    {
        $makeSold = function (string $suffix, int $daysAgo): string {
            $soldAt = Carbon::now()->subDays($daysAgo);
            $vehId = "veh-arch-{$suffix}";
            $aucId = "auc-arch-{$suffix}";

            Vehicle::create([
                'id' => $vehId, 'tenant_id' => 'tenant-lefkosa', 'vin' => sprintf('WBA8E9C50GK99%04d', $daysAgo),
                'make' => 'BMW', 'model' => '320d', 'year' => 2018, 'mileage_km' => 90000, 'status' => 'SOLD',
            ]);
            Auction::create([
                'id' => $aucId, 'tenant_id' => 'tenant-lefkosa', 'vehicle_id' => $vehId,
                'start_price' => 11000, 'reserve_price' => 11500, 'reserve_met' => true, 'highest_bid' => 12000,
                'highest_bidder_tenant_id' => 'tenant-girne', 'highest_bidder_alias' => 'Girne Motors',
                'starts_at' => $soldAt->copy()->subMinutes(20), 'ends_at' => $soldAt, 'status' => 'SOLD',
            ]);
            Sale::create([
                'id' => "sale-arch-{$suffix}", 'auction_id' => $aucId, 'winning_tenant_name' => 'Girne Motors',
                'final_price' => 12000, 'sold_at' => $soldAt, 'certificate_hash' => 'SHA256-TEST-'.$suffix,
            ]);

            return $vehId;
        };

        $staySoldId = $makeSold('89d', 89);
        $archiveId = $makeSold('91d', 91);

        $beforeReport = $this->as('user-admin')->getJson('/api/reports/summary')->assertOk()->json('kpis');

        $this->artisan('vehicles:archive-sold')->assertSuccessful();
        $this->assertSame('SOLD', Vehicle::findOrFail($staySoldId)->status);
        $this->assertSame('ARCHIVED', Vehicle::findOrFail($archiveId)->status);
        $this->assertSame('SOLD', Vehicle::findOrFail('veh-cx5')->status);
        $this->assertSame(1, AuditLog::where('action', 'VEHICLE_ARCHIVED')->count());

        // Idempotent second run must not create duplicate audit entries or affect anything else
        $this->artisan('vehicles:archive-sold')->assertSuccessful();
        $this->assertSame(1, AuditLog::where('action', 'VEHICLE_ARCHIVED')->count());

        $afterReport = $this->as('user-admin')->getJson('/api/reports/summary')->assertOk()->json('kpis');
        $this->assertSame($beforeReport['vehiclesSold'], $afterReport['vehiclesSold']);
        $this->assertSame($beforeReport['salesVolumeGbp'], $afterReport['salesVolumeGbp']);
    }
}
