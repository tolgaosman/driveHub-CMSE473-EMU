<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Auction;
use App\Models\AuditLog;
use App\Models\Bid;
use App\Models\ExchangeRate;
use App\Models\Inspection;
use App\Models\OutboundEmail;
use App\Models\Tenant;
use App\Models\User;
use App\Models\Vehicle;
use App\Services\AtomicAuctionService;
use App\Services\BackupService;
use App\Services\InvitationService;
use App\Services\ReportService;
use App\Services\JwtService;
use App\Services\RefreshTokenService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Str;

class PlatformController extends Controller
{
    public function __construct(private AtomicAuctionService $auctionService, private ReportService $reports) {}

    public function health(): JsonResponse
    {
        $latencies = Bid::orderByDesc('created_at')->limit(500)->pluck('processing_ms')
            ->map(fn ($v) => (float) $v)->sort()->values()->all();

        return response()->json([
            'status' => 'ok',
            'service' => 'drivehub-laravel-gateway',
            'framework' => 'Laravel '.app()->version(),
            'timestamp' => Carbon::now()->toISOString(),
            'metrics' => [
                'activeTenants' => Tenant::where('is_active', true)->count(),
                'liveAuctions' => Auction::whereIn('status', ['LIVE', 'EXTENDED'])->count(),
                'avgAiInferenceSec' => round((float) Inspection::avg('inference_time_sec'), 2),
                'p99BidLatencyMs' => $this->reports->percentile($latencies, 99),
            ],
        ]);
    }

    /** REQ-8.2 / REQ-8.3: managers see their gallery, the platform admin sees everything */
    public function reportsSummary(Request $request): JsonResponse
    {
        $data = $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
        ]);
        /** @var User $user */
        $user = $request->attributes->get('auth_user');

        $to = isset($data['to']) ? Carbon::parse($data['to'])->endOfDay() : Carbon::now()->endOfDay();
        $from = isset($data['from'])
            ? Carbon::parse($data['from'])->startOfDay()
            : $to->copy()->subMonthsNoOverflow(5)->startOfMonth();

        return response()->json($this->reports->summary(
            $user->role === 'PLATFORM_ADMIN' ? null : $user->tenant_id,
            $from,
            $to
        ));
    }

    public function exchangeRate(): JsonResponse
    {
        return response()->json(ExchangeRate::current());
    }

    /** REQ-5.5 */
    public function setExchangeRate(Request $request): JsonResponse
    {
        $data = $request->validate(['gbpToTry' => ['required', 'numeric', 'min:1', 'max:1000']]);
        /** @var User $user */
        $user = $request->attributes->get('auth_user');

        $row = ExchangeRate::whereDate('rate_date', Carbon::today())->first() ?? new ExchangeRate(['rate_date' => Carbon::today()]);
        $row->fill(['gbp_to_try' => $data['gbpToTry'], 'entered_by' => $user->full_name])->save();
        AuditLog::record($user, 'EXCHANGE_RATE_SET', Carbon::today()->toDateString(), "1 GBP = {$data['gbpToTry']} TRY.");

        return response()->json(ExchangeRate::current());
    }

    /** REQ-9.1: create a gallery and invite its first manager */
    public function createTenant(Request $request, InvitationService $invitations): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'min:3', 'max:120'],
            'city' => ['required', 'string', 'max:80'],
            'taxNo' => ['required', 'string', 'max:40', 'unique:tenants,tax_no'],
            'plan' => ['required', 'in:STARTER,PRO,ENTERPRISE'],
            'managerEmail' => ['required', 'email', 'unique:users,email'],
        ]);
        /** @var User $user */
        $user = $request->attributes->get('auth_user');

        $tenant = Tenant::create([
            'id' => 'tenant-'.Str::lower(Str::random(10)),
            'name' => $data['name'],
            'city' => $data['city'],
            'tax_no' => $data['taxNo'],
            'plan' => $data['plan'],
            'is_active' => true,
            'verified_dealer' => false,
        ]);
        $invitations->invite($tenant, $data['managerEmail'], 'GALLERY_MANAGER', $user);
        AuditLog::record($user, 'TENANT_CREATED', $tenant->name, "Created; manager invitation sent to {$data['managerEmail']}.", 'INFO', $tenant->id);

        return response()->json(['tenant' => $tenant->toApiArray()], 201);
    }

    /** REQ-10.2: inspect what the platform has sent (demo mode only) */
    public function outboundEmails(): JsonResponse
    {
        return response()->json([
            'emails' => OutboundEmail::orderByDesc('created_at')->limit(50)->get()
                ->map(fn (OutboundEmail $m) => $m->toApiArray())->values(),
        ]);
    }

    /** NFR-S3 */
    public function backups(BackupService $backups): JsonResponse
    {
        return response()->json(['backups' => $backups->list()]);
    }

    public function createBackup(Request $request, BackupService $backups): JsonResponse
    {
        $backup = $backups->create();
        AuditLog::record($request->attributes->get('auth_user'), 'DATABASE_BACKUP', $backup['name'], 'Manual backup written.');

        return response()->json(['backup' => $backup], 201);
    }

    public function adminOverview(): JsonResponse
    {
        return response()->json([
            'tenants' => Tenant::all()->map(fn (Tenant $t) => $t->toApiArray())->values(),
            'users' => User::with('tenant')->get()->map(fn (User $u) => $u->toApiArray())->values(),
            'auditLogs' => AuditLog::orderByDesc('created_at')->limit(50)->get()->map(fn (AuditLog $l) => $l->toApiArray())->values(),
            'exchangeRate' => ExchangeRate::current(),
        ]);
    }

    public function toggleTenant(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->attributes->get('auth_user');
        $tenant = Tenant::find($id);
        if (! $tenant) {
            return response()->json(['error' => 'Tenant not found'], 404);
        }

        if ($tenant->id === $user->tenant_id) {
            return response()->json(['error' => 'The platform tenant cannot be changed.'], 422);
        }

        $field = $request->input('field') === 'verifiedDealer' ? 'verified_dealer' : 'is_active';
        $tenant->{$field} = ! $tenant->{$field};
        $tenant->save();

        if (! $tenant->is_active) {
            $tenant->users->each(fn (User $member) => app(RefreshTokenService::class)->revokeAllFor($member->id));
        }

        AuditLog::create([
            'id' => 'aud-'.Str::lower(Str::random(8)),
            'tenant_id' => $tenant->id,
            'actor_name' => $user->full_name,
            'actor_role' => $user->role,
            'action' => $field === 'verified_dealer' ? 'DEALER_KYC_UPDATED' : 'TENANT_STATUS_UPDATED',
            'resource' => $tenant->name,
            'severity' => 'WARNING',
            'details' => "{$field} set to ".($tenant->{$field} ? 'true' : 'false').'.',
        ]);

        return response()->json(['tenant' => $tenant->toApiArray()]);
    }

    public function openApi(): JsonResponse
    {
        return response()->json([
            'openapi' => '3.1.0',
            'info' => [
                'title' => 'DriveHub Laravel Platform API',
                'version' => '1.0.0',
                'description' => 'Laravel + Next.js Multi-Tenant Vehicle Lifecycle, AI Vision Inspection & Live Auction API (CMSE473 Group 17)',
            ],
            'paths' => [
                '/api/auth/login' => ['post' => ['summary' => 'Authenticate & issue HS256 JWT (RFC 7519)']],
                '/api/vin/{vin}' => ['get' => ['summary' => 'Validate ISO 3779 & decode VIN']],
                '/api/vehicles' => ['get' => ['summary' => 'List tenant-isolated fleet'], 'post' => ['summary' => 'Register vehicle']],
                '/api/inspections/complete' => ['post' => ['summary' => 'Finalize 8-angle YOLOv8 report & dynamic valuation']],
                '/api/vehicles/{id}/price-override' => ['put' => ['summary' => 'Manager price override with mandatory audit reason']],
                '/api/auctions' => ['get' => ['summary' => 'List auctions (BR-5 hidden reserve)'], 'post' => ['summary' => 'Publish auction']],
                '/api/auctions/{id}/bids' => ['post' => ['summary' => 'Atomic transactional bid placement (REQ-7.2..7.6)']],
                '/api/reports/summary' => ['get' => ['summary' => 'Analytics KPIs, monthly trends & latency telemetry']],
                '/api/auth/refresh' => ['post' => ['summary' => 'Rotate refresh token (REQ-1.1)']],
                '/api/auth/forgot-password' => ['post' => ['summary' => 'E-mail a single-use reset link (REQ-1.5)']],
                '/api/tenant/users/invite' => ['post' => ['summary' => 'Invite a gallery member (REQ-9.2)']],
                '/api/admin/tenants' => ['post' => ['summary' => 'Create a gallery (REQ-9.1)']],
                '/api/notifications' => ['get' => ['summary' => 'In-app notifications (REQ-10.1)']],
            ],
        ]);
    }

    // --- Presentation Demo Director Helpers ---

    public function demoRivalBid(Request $request): JsonResponse
    {
        $auction = Auction::find((string) $request->input('auctionId', 'auc-bmw-320d'));
        if (! $auction) {
            return response()->json(['error' => 'Auction not found'], 404);
        }

        $rivals = User::with('tenant')->whereIn('id', ['user-selim', 'user-guzelyurt'])->get();
        $chosen = $rivals->first(fn (User $u) => $u->tenant_id !== $auction->highest_bidder_tenant_id) ?? $rivals->first();
        $amount = $auction->sequence_no === 0 ? (int) $auction->start_price : (int) $auction->highest_bid + (int) $auction->min_increment;

        $outcome = $this->auctionService->placeBid($auction->id, $chosen, $amount, 'rival-'.Str::random(10));

        return response()->json(['outcome' => $outcome]);
    }

    public function demoRaceCondition(Request $request): JsonResponse
    {
        $auction = Auction::find((string) $request->input('auctionId', 'auc-bmw-320d'));
        if (! $auction) {
            return response()->json(['error' => 'Auction not found'], 404);
        }

        $targetAmount = $auction->sequence_no === 0 ? (int) $auction->start_price : (int) $auction->highest_bid + (int) $auction->min_increment;
        $racers = User::with('tenant')->whereIn('id', ['user-selim', 'user-guzelyurt', 'user-mehmet'])->get();
        $now = Carbon::now();

        $results = [];
        foreach ($racers as $idx => $bidder) {
            $results[] = $this->auctionService->placeBid(
                $auction->id,
                $bidder,
                $targetAmount,
                'race-'.Str::random(8)."-{$idx}",
                $now->copy()->addMilliseconds($idx)
            );
        }

        $acceptedCount = count(array_filter($results, fn ($r) => $r['accepted']));
        $rejectedCount = count($results) - $acceptedCount;

        AuditLog::create([
            'id' => 'aud-'.Str::lower(Str::random(8)),
            'tenant_id' => $auction->tenant_id,
            'actor_name' => 'Laravel Atomic Sequencer',
            'actor_role' => 'PLATFORM_ADMIN',
            'action' => 'RACE_CONDITION_RESOLVED',
            'resource' => $auction->id,
            'severity' => 'WARNING',
            'details' => "3 simultaneous £{$targetAmount} bids: {$acceptedCount} ACCEPTED, {$rejectedCount} REJECTED_DUPLICATE.",
        ]);

        return response()->json([
            'targetAmount' => $targetAmount,
            'acceptedCount' => $acceptedCount,
            'rejectedCount' => $rejectedCount,
            'results' => $results,
        ]);
    }

    public function demoFastForward(Request $request): JsonResponse
    {
        $auction = Auction::find((string) $request->input('auctionId', 'auc-bmw-320d'));
        if (! $auction) {
            return response()->json(['error' => 'Auction not found'], 404);
        }
        $seconds = (int) $request->input('secondsLeft', 22);
        $auction->status = 'LIVE';
        $auction->ends_at = Carbon::now()->addSeconds($seconds);
        $auction->save();

        return response()->json(['endsAt' => $auction->ends_at->toISOString()]);
    }

    public function demoCloseNow(Request $request): JsonResponse
    {
        $auction = Auction::find((string) $request->input('auctionId', 'auc-bmw-320d'));
        if (! $auction) {
            return response()->json(['error' => 'Auction not found'], 404);
        }
        $status = $this->auctionService->closeAuction($auction);

        return response()->json(['status' => $status]);
    }

    public function demoReset(Request $request, JwtService $jwt, RefreshTokenService $refreshTokens): JsonResponse
    {
        /** @var User $actor */
        $actor = $request->attributes->get('auth_user');

        Artisan::call('migrate:fresh', ['--force' => true]);
        Artisan::call('db:seed', ['--force' => true]);

        // The reset wiped every session, so hand the administrator a fresh one
        $admin = User::with('tenant')->find($actor->id) ?? User::with('tenant')->findOrFail('user-admin');
        AuditLog::record($admin, 'DEMO_DATA_RESET', 'database', 'Database rebuilt from seed data.', 'WARNING');

        return response()->json([
            'ok' => true,
            'token' => $jwt->sign($admin),
            'refreshToken' => $refreshTokens->issue($admin),
        ]);
    }
}

