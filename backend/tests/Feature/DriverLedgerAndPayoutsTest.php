<?php

namespace Tests\Feature;

use App\Models\AdminAuditLog;
use App\Models\DriverWallet;
use App\Models\LedgerTransaction;
use App\Models\PayoutRequest;
use App\Models\Trip;
use App\Models\User;
use App\Services\DriverLedgerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class DriverLedgerAndPayoutsTest extends TestCase
{
    use RefreshDatabase;

    public function test_cash_and_cashless_trip_commission_math_and_debt_offset_are_idempotent(): void
    {
        Config::set('ride.commission_rate', 0.30);
        Config::set('ride.driver_debt_limit', -50.00);

        $passenger = User::factory()->create(['role' => 'passenger']);
        $driver = User::factory()->create(['role' => 'rider']);
        $ledger = app(DriverLedgerService::class);

        $cashTrip = Trip::create([
            'passenger_id' => $passenger->id,
            'rider_id' => $driver->id,
            'status' => 'completed',
            'service_type' => 'ride',
            'pickup_location' => 'UCC Main Gate',
            'destination_location' => 'Kotokuraba Market',
            'pickup_latitude' => 5.1036,
            'pickup_longitude' => -1.2825,
            'destination_latitude' => 5.1066,
            'destination_longitude' => -1.2466,
            'estimated_fare' => 20.00,
            'payment_method' => 'cash',
            'payment_status' => 'collected',
        ]);

        // Cash trip deducts 30% commission (-6.00)
        $entry1 = $ledger->recordCashTripCommission($cashTrip);
        $this->assertNotNull($entry1);
        $this->assertSame(-6.0, (float) $entry1->amount);
        $this->assertSame(-6.0, (float) $entry1->balance_after);

        // Duplicate call is idempotently skipped
        $this->assertNull($ledger->recordCashTripCommission($cashTrip));

        // Cashless trip credits 70% earning (+14.00) and offsets -6.00 debt -> +8.00
        $cashlessTrip = Trip::create([
            'passenger_id' => $passenger->id,
            'rider_id' => $driver->id,
            'status' => 'completed',
            'service_type' => 'ride',
            'pickup_location' => 'Cape Coast Castle',
            'destination_location' => 'Pedu Junction',
            'pickup_latitude' => 5.1036,
            'pickup_longitude' => -1.2414,
            'destination_latitude' => 5.1256,
            'destination_longitude' => -1.2675,
            'estimated_fare' => 20.00,
            'payment_method' => 'wallet',
            'payment_status' => 'collected',
        ]);

        $entry2 = $ledger->recordCashlessTripEarning($cashlessTrip);
        $this->assertNotNull($entry2);
        $this->assertSame(14.0, (float) $entry2->amount);
        $this->assertSame(8.0, (float) $entry2->balance_after);
        $this->assertNull($ledger->recordCashlessTripEarning($cashlessTrip));

        $this->assertSame(2, LedgerTransaction::query()->where('driver_id', $driver->id)->count());
    }

    public function test_debt_limit_blocks_driver_when_balance_reaches_threshold(): void
    {
        Config::set('ride.driver_debt_limit', -50.00);
        $driver = User::factory()->create(['role' => 'rider']);
        $ledger = app(DriverLedgerService::class);

        $ledger->recordEntry($driver->id, 'COMMISSION_DEBIT', -50.00, 'Reached debt limit');

        $this->assertTrue($ledger->isDebtLimitReached($driver->id));

        $ledger->recordDebtTopUp($driver->id, 10.00, 'KEKE_TOPUP_001');
        $this->assertFalse($ledger->isDebtLimitReached($driver->id));
    }

    public function test_driver_withdrawal_honors_idempotency_key(): void
    {
        Config::set('ride.payout_mode', 'ADMIN_APPROVAL');
        $driver = User::factory()->create(['role' => 'rider']);
        $ledger = app(DriverLedgerService::class);

        $wallet = $ledger->getOrCreateWallet($driver->id);
        $wallet->update([
            'balance' => 100.00,
            'momo_number' => '0241234567',
            'momo_network' => 'MTN',
            'momo_verified' => true,
        ]);

        $first = $this->actingAs($driver)
            ->withHeader('Idempotency-Key', 'idem-payout-abc-123')
            ->postJson('/api/driver/wallet/withdraw', ['amount' => 40.00])
            ->assertOk()
            ->json('payout');

        $second = $this->actingAs($driver)
            ->withHeader('Idempotency-Key', 'idem-payout-abc-123')
            ->postJson('/api/driver/wallet/withdraw', ['amount' => 40.00])
            ->assertOk()
            ->json('payout');

        $this->assertSame($first['id'], $second['id']);
        $this->assertSame(1, PayoutRequest::query()->where('driver_id', $driver->id)->count());
        $this->assertSame(60.0, (float) $wallet->fresh()->balance);
        $this->assertTrue((bool) $wallet->fresh()->is_payout_pending);
    }

    public function test_admin_payout_rbac_denies_support_and_allows_operations_and_super_admin_with_audit_logs(): void
    {
        $support = User::factory()->create(['role' => 'admin', 'admin_role' => 'support']);
        $operations = User::factory()->create(['role' => 'admin', 'admin_role' => 'operations']);
        $superAdmin = User::factory()->create(['role' => 'admin', 'admin_role' => 'super_admin']);
        $driver = User::factory()->create(['role' => 'rider']);

        $wallet = DriverWallet::create([
            'driver_id' => $driver->id,
            'balance' => 80.00,
            'debt_limit' => -50.00,
            'momo_number' => '0249876543',
            'momo_network' => 'MTN',
            'momo_verified' => true,
            'is_payout_pending' => true,
        ]);

        $payout = PayoutRequest::create([
            'driver_id' => $driver->id,
            'amount' => 30.00,
            'status' => 'PENDING',
            'momo_number' => '0249876543',
            'momo_network' => 'MTN',
            'paystack_reference' => 'KEKE_PAYOUT_TEST_1',
            'requested_at' => now(),
        ]);

        // Support is forbidden across all payout/ledger admin routes
        $this->actingAs($support);
        $this->getJson('/api/admin/driver-wallets')->assertForbidden();
        $this->getJson('/api/admin/payout-requests')->assertForbidden();
        $this->postJson("/api/admin/payout-requests/{$payout->id}/approve")->assertForbidden();
        $this->postJson("/api/admin/payout-requests/{$payout->id}/reject", ['reason' => 'Not allowed'])->assertForbidden();
        $this->postJson("/api/admin/driver-wallets/{$driver->id}/adjust", [
            'type' => 'BONUS_CREDIT',
            'amount' => 10.00,
            'reason' => 'Not allowed',
        ])->assertForbidden();

        // Operations can view wallets, reject payout, and adjust balance with audit log
        $this->actingAs($operations);
        $this->getJson('/api/admin/driver-wallets')->assertOk();
        $this->getJson('/api/admin/payout-requests')->assertOk();
        $this->postJson("/api/admin/payout-requests/{$payout->id}/reject", [
            'reason' => 'Invalid MoMo name',
        ])->assertOk();

        $this->assertSame('REJECTED', $payout->fresh()->status);
        $this->assertSame(110.0, (float) $wallet->fresh()->balance);
        $this->assertDatabaseHas('admin_audit_logs', [
            'admin_id' => $operations->id,
            'action' => 'payout.rejected',
        ]);

        // Super admin can adjust balance and it is audited
        $this->actingAs($superAdmin);
        $this->postJson("/api/admin/driver-wallets/{$driver->id}/adjust", [
            'type' => 'BONUS_CREDIT',
            'amount' => 15.00,
            'reason' => 'Weekly top driver bonus',
        ])->assertOk();

        $this->assertSame(125.0, (float) $wallet->fresh()->balance);
        $this->assertDatabaseHas('admin_audit_logs', [
            'admin_id' => $superAdmin->id,
            'action' => 'ledger.adjusted',
        ]);
        $this->assertGreaterThanOrEqual(2, AdminAuditLog::query()->count());
    }

    public function test_paystack_webhook_verifies_hmac_signature_and_handles_reversals_idempotently(): void
    {
        Config::set('services.paystack.secret_key', 'sk_test_secret_123456');
        Http::fake();

        $driver = User::factory()->create(['role' => 'rider']);
        $wallet = DriverWallet::create([
            'driver_id' => $driver->id,
            'balance' => -20.00,
            'debt_limit' => -50.00,
            'momo_number' => '0241112222',
            'momo_network' => 'MTN',
            'momo_verified' => true,
            'is_payout_pending' => true,
        ]);

        $payout = PayoutRequest::create([
            'driver_id' => $driver->id,
            'amount' => 10.00,
            'status' => 'PROCESSING',
            'momo_number' => '0241112222',
            'momo_network' => 'MTN',
            'paystack_reference' => 'KEKE_TRANSFER_REF_99',
            'requested_at' => now(),
        ]);

        $topUpBody = json_encode([
            'event' => 'charge.success',
            'data' => [
                'status' => 'success',
                'reference' => 'PS_TOPUP_REF_1',
                'amount' => 2000, // ₵20.00 in pesewas
                'metadata' => [
                    'purpose' => 'driver_debt_topup',
                    'user_id' => $driver->id,
                ],
            ],
        ]);

        // Bad signature -> 401
        $this->call(
            'POST',
            '/api/paystack/webhook',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_X_PAYSTACK_SIGNATURE' => 'invalid-signature',
            ],
            $topUpBody
        )->assertUnauthorized();

        // Valid signature -> credits +20.00 (balance goes -20 -> 0)
        $sig = hash_hmac('sha512', $topUpBody, 'sk_test_secret_123456');
        $this->call(
            'POST',
            '/api/paystack/webhook',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_X_PAYSTACK_SIGNATURE' => $sig,
            ],
            $topUpBody
        )->assertOk();

        // Replay same webhook -> no double credit
        $this->call(
            'POST',
            '/api/paystack/webhook',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_X_PAYSTACK_SIGNATURE' => $sig,
            ],
            $topUpBody
        )->assertOk();

        $this->assertSame(0.0, (float) $wallet->fresh()->balance);

        // Transfer failure webhook -> reverses +10.00 and clears pending flag
        $failBody = json_encode([
            'event' => 'transfer.failed',
            'data' => [
                'reference' => 'KEKE_TRANSFER_REF_99',
                'reason' => 'Recipient wallet limit exceeded',
            ],
        ]);
        $failSig = hash_hmac('sha512', $failBody, 'sk_test_secret_123456');
        $this->call(
            'POST',
            '/api/paystack/webhook',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_X_PAYSTACK_SIGNATURE' => $failSig,
            ],
            $failBody
        )->assertOk();

        $this->assertSame('FAILED', $payout->fresh()->status);
        $this->assertSame(10.0, (float) $wallet->fresh()->balance);
        $this->assertFalse((bool) $wallet->fresh()->is_payout_pending);
    }
}
