<?php

namespace App\Services;

use App\Models\DriverWallet;
use App\Models\LedgerTransaction;
use App\Models\PayoutRequest;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class DriverLedgerService
{
    public const COMMISSION_RATE_FALLBACK = 0.30;

    public const MOMO_BANK_CODES = [
        'MTN' => 'MTN',
        'TELECEL' => 'VOD',
        'AT' => 'ATL',
    ];

    public function getOrCreateWallet(int $driverId, bool $lock = false): DriverWallet
    {
        $query = DriverWallet::query()->where('driver_id', $driverId);
        if ($lock) {
            $query->lockForUpdate();
        }
        $wallet = $query->first();

        if (! $wallet) {
            $wallet = DriverWallet::create([
                'driver_id' => $driverId,
                'balance' => 0.00,
                'debt_limit' => (float) config('ride.driver_debt_limit', -50.00),
            ]);
            if ($lock) {
                $wallet = DriverWallet::query()->whereKey($wallet->id)->lockForUpdate()->firstOrFail();
            }
        }

        return $wallet;
    }

    public function isDebtLimitReached(int $driverId): bool
    {
        $wallet = DriverWallet::query()->where('driver_id', $driverId)->first();
        if (! $wallet) {
            return false;
        }

        return (float) $wallet->balance <= (float) $wallet->debt_limit;
    }

    public function recordEntry(
        int $driverId,
        string $type,
        float $signedAmount,
        string $description,
        ?int $tripId = null,
        ?string $paymentReference = null,
    ): ?LedgerTransaction {
        return DB::transaction(function () use ($driverId, $type, $signedAmount, $description, $tripId, $paymentReference) {
            if ($paymentReference !== null && LedgerTransaction::query()->where('payment_reference', $paymentReference)->exists()) {
                return null; // Idempotent skip
            }

            $wallet = $this->getOrCreateWallet($driverId, true);
            $newBalance = round((float) $wallet->balance + $signedAmount, 2);

            $wallet->balance = $newBalance;
            $wallet->save();

            return LedgerTransaction::create([
                'driver_id' => $driverId,
                'trip_id' => $tripId,
                'type' => $type,
                'amount' => round($signedAmount, 2),
                'balance_after' => $newBalance,
                'payment_reference' => $paymentReference,
                'description' => Str::limit($description, 495),
                'created_at' => now(),
            ]);
        });
    }

    public function recordCashTripCommission(Trip $trip): ?LedgerTransaction
    {
        if (! $trip->rider_id) {
            return null;
        }

        $fare = (float) ($trip->estimated_fare ?? 0);
        if ($fare <= 0) {
            return null;
        }

        $commissionRate = (float) config('ride.commission_rate', self::COMMISSION_RATE_FALLBACK);
        $commission = round($fare * $commissionRate, 2);
        $pct = (int) round($commissionRate * 100);

        return $this->recordEntry(
            (int) $trip->rider_id,
            'COMMISSION_DEBIT',
            -$commission,
            "Platform commission ({$pct}%) for cash Trip #{$trip->id} (fare ₵".number_format($fare, 2).')',
            (int) $trip->id,
            'TRIP_COMM_'.$trip->id,
        );
    }

    public function recordCashlessTripEarning(Trip $trip): ?LedgerTransaction
    {
        if (! $trip->rider_id) {
            return null;
        }

        $fare = (float) ($trip->estimated_fare ?? 0);
        if ($fare <= 0) {
            return null;
        }

        $commissionRate = (float) config('ride.commission_rate', self::COMMISSION_RATE_FALLBACK);
        $commission = round($fare * $commissionRate, 2);
        $earning = round($fare - $commission, 2);
        $pct = (int) round((1 - $commissionRate) * 100);

        return $this->recordEntry(
            (int) $trip->rider_id,
            'TRIP_EARNING_CREDIT',
            $earning,
            "Net earning ({$pct}%) for cashless Trip #{$trip->id} (fare ₵".number_format($fare, 2).')',
            (int) $trip->id,
            'TRIP_EARN_'.$trip->id,
        );
    }

    public function recordDebtTopUp(int $driverId, float $amountGhs, string $reference): ?LedgerTransaction
    {
        return $this->recordEntry(
            $driverId,
            'DEBT_TOPUP',
            abs($amountGhs),
            'Commission / Debt top-up via Paystack',
            null,
            $reference,
        );
    }

    public function requestPayout(
        int $driverId,
        float $amountGhs,
        ?string $modeOverride = null,
        ?string $idempotencyKey = null,
    ): PayoutRequest {
        $amountGhs = round($amountGhs, 2);
        if ($amountGhs < 1.00) {
            throw ValidationException::withMessages([
                'amount' => ['Minimum withdrawal amount is ₵1.00.'],
            ]);
        }

        $cleanKey = $idempotencyKey !== null ? trim($idempotencyKey) : '';
        if ($cleanKey !== '') {
            $existing = PayoutRequest::query()
                ->where('driver_id', $driverId)
                ->where('idempotency_key', $cleanKey)
                ->first();
            if ($existing) {
                return $existing;
            }
        }

        $payout = DB::transaction(function () use ($driverId, $amountGhs, $cleanKey) {
            $wallet = $this->getOrCreateWallet($driverId, true);

            if (! $wallet->momo_verified || ! $wallet->momo_number || ! $wallet->momo_network) {
                throw ValidationException::withMessages([
                    'momo' => ['Verify your Mobile Money number before requesting a withdrawal.'],
                ]);
            }

            if ($wallet->is_payout_pending) {
                throw ValidationException::withMessages([
                    'payout' => ['You already have a payout request in progress.'],
                ]);
            }

            if ((float) $wallet->balance <= 0 || $amountGhs > (float) $wallet->balance) {
                throw ValidationException::withMessages([
                    'amount' => ['Insufficient available balance for this withdrawal.'],
                ]);
            }

            $reference = 'KEKE_PAYOUT_'.$driverId.'_'.Str::upper(Str::random(10));
            $newBalance = round((float) $wallet->balance - $amountGhs, 2);

            $wallet->balance = $newBalance;
            $wallet->is_payout_pending = true;
            $wallet->save();

            $payout = PayoutRequest::create([
                'driver_id' => $driverId,
                'amount' => $amountGhs,
                'status' => 'PENDING',
                'momo_number' => $wallet->momo_number,
                'momo_network' => $wallet->momo_network,
                'paystack_reference' => $reference,
                'idempotency_key' => $cleanKey !== '' ? $cleanKey : null,
                'requested_at' => now(),
            ]);

            LedgerTransaction::create([
                'driver_id' => $driverId,
                'trip_id' => null,
                'type' => 'PAYOUT_DEBIT',
                'amount' => -$amountGhs,
                'balance_after' => $newBalance,
                'payment_reference' => $reference,
                'description' => "Withdrawal request #{$payout->id} to {$wallet->momo_network} {$wallet->momo_number}",
                'created_at' => now(),
            ]);

            return $payout;
        });

        $mode = strtoupper((string) ($modeOverride ?: config('ride.payout_mode', 'ADMIN_APPROVAL')));
        if ($mode === 'AUTO_PAYSTACK') {
            return $this->initiatePaystackTransfer($payout);
        }

        return $payout;
    }

    public function ensurePaystackRecipient(DriverWallet $wallet, string $driverName): string
    {
        if ($wallet->paystack_recipient_code) {
            return $wallet->paystack_recipient_code;
        }

        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            throw new \RuntimeException('Paystack secret key is not configured.');
        }

        $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
        $bankCode = self::MOMO_BANK_CODES[strtoupper((string) $wallet->momo_network)] ?? 'MTN';

        $response = Http::withToken($secretKey)
            ->acceptJson()
            ->timeout(15)
            ->post($baseUrl.'/transferrecipient', [
                'type' => 'mobile_money',
                'name' => $driverName ?: 'Keke Ride Driver',
                'account_number' => $wallet->momo_number,
                'bank_code' => $bankCode,
                'currency' => strtoupper((string) config('services.paystack.currency', 'GHS')),
            ]);

        if (! $response->successful() || ! ($response->json('status') === true)) {
            throw new \RuntimeException($response->json('message') ?: 'Could not create Paystack transfer recipient.');
        }

        $code = (string) $response->json('data.recipient_code');
        $wallet->paystack_recipient_code = $code;
        $wallet->save();

        return $code;
    }

    public function initiatePaystackTransfer(PayoutRequest $payout, ?int $adminId = null): PayoutRequest
    {
        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return $this->markPayoutFailedAndReverse($payout, 'Paystack secret key not configured.', $adminId);
        }

        try {
            $wallet = $this->getOrCreateWallet((int) $payout->driver_id);
            $driver = User::query()->find($payout->driver_id);
            $recipientCode = $this->ensurePaystackRecipient($wallet, (string) ($driver?->name ?: 'Keke Ride Driver'));

            $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
            $reference = $payout->paystack_reference ?: ('KEKE_PAYOUT_'.$payout->driver_id.'_'.Str::upper(Str::random(10)));

            $response = Http::withToken($secretKey)
                ->acceptJson()
                ->timeout(15)
                ->post($baseUrl.'/transfer', [
                    'source' => 'balance',
                    'amount' => (int) round((float) $payout->amount * 100),
                    'recipient' => $recipientCode,
                    'reference' => $reference,
                    'reason' => "Keke Ride driver payout #{$payout->id}",
                ]);

            if (! $response->successful() || ! ($response->json('status') === true)) {
                return $this->markPayoutFailedAndReverse(
                    $payout,
                    $response->json('message') ?: 'Paystack transfer initiation failed.',
                    $adminId
                );
            }

            $transferCode = (string) $response->json('data.transfer_code');
            $payout->update([
                'status' => 'PROCESSING',
                'paystack_transfer_code' => $transferCode ?: null,
                'paystack_reference' => $reference,
                'processed_at' => now(),
                'processed_by_admin_id' => $adminId,
            ]);

            return $payout->fresh();
        } catch (\Throwable $e) {
            return $this->markPayoutFailedAndReverse($payout, $e->getMessage(), $adminId);
        }
    }

    public function rejectPayout(PayoutRequest $payout, int $adminId, string $reason): PayoutRequest
    {
        return DB::transaction(function () use ($payout, $adminId, $reason) {
            $locked = PayoutRequest::query()->whereKey($payout->id)->lockForUpdate()->firstOrFail();
            if (! in_array($locked->status, ['PENDING', 'APPROVED'], true)) {
                throw ValidationException::withMessages([
                    'payout' => ['Only pending or approved payout requests can be rejected.'],
                ]);
            }

            $locked->update([
                'status' => 'REJECTED',
                'failure_reason' => Str::limit($reason, 495),
                'processed_at' => now(),
                'processed_by_admin_id' => $adminId,
            ]);

            $wallet = $this->getOrCreateWallet((int) $locked->driver_id, true);
            $wallet->is_payout_pending = false;
            $wallet->save();

            $this->recordEntry(
                (int) $locked->driver_id,
                'PAYOUT_REVERSAL',
                (float) $locked->amount,
                "Reversal for rejected payout #{$locked->id}: {$reason}",
                null,
                'PAYOUT_REV_'.$locked->id,
            );

            return $locked->fresh();
        });
    }

    public function markPayoutFailedAndReverse(PayoutRequest $payout, string $reason, ?int $adminId = null): PayoutRequest
    {
        return DB::transaction(function () use ($payout, $reason, $adminId) {
            $locked = PayoutRequest::query()->whereKey($payout->id)->lockForUpdate()->firstOrFail();
            if (in_array($locked->status, ['FAILED', 'REJECTED', 'COMPLETED'], true)) {
                return $locked;
            }

            $locked->update([
                'status' => 'FAILED',
                'failure_reason' => Str::limit($reason, 495),
                'processed_at' => now(),
                'processed_by_admin_id' => $adminId ?? $locked->processed_by_admin_id,
            ]);

            $wallet = $this->getOrCreateWallet((int) $locked->driver_id, true);
            $wallet->is_payout_pending = false;
            $wallet->save();

            $this->recordEntry(
                (int) $locked->driver_id,
                'PAYOUT_REVERSAL',
                (float) $locked->amount,
                "Reversal for failed payout #{$locked->id}: {$reason}",
                null,
                'PAYOUT_REV_'.$locked->id,
            );

            return $locked->fresh();
        });
    }

    public function handleTransferWebhook(string $event, array $data): void
    {
        $reference = trim((string) ($data['reference'] ?? ''));
        $transferCode = trim((string) ($data['transfer_code'] ?? ''));

        $payout = PayoutRequest::query()
            ->when($reference !== '', fn ($q) => $q->where('paystack_reference', $reference))
            ->when($reference === '' && $transferCode !== '', fn ($q) => $q->where('paystack_transfer_code', $transferCode))
            ->first();

        if (! $payout) {
            return;
        }

        if ($event === 'transfer.success') {
            DB::transaction(function () use ($payout) {
                $locked = PayoutRequest::query()->whereKey($payout->id)->lockForUpdate()->firstOrFail();
                if ($locked->status === 'COMPLETED') {
                    return;
                }
                $locked->update([
                    'status' => 'COMPLETED',
                    'processed_at' => now(),
                ]);
                $wallet = $this->getOrCreateWallet((int) $locked->driver_id, true);
                $wallet->is_payout_pending = false;
                $wallet->save();
            });
            return;
        }

        if (in_array($event, ['transfer.failed', 'transfer.reversed'], true)) {
            $reason = (string) ($data['reason'] ?? $data['failures'] ?? "Paystack event: {$event}");
            $this->markPayoutFailedAndReverse($payout, $reason);
        }
    }

    public function runScheduledPayouts(?float $minAmount = null, ?string $mode = 'ADMIN_APPROVAL'): array
    {
        $threshold = $minAmount ?? (float) config('ride.payout_min_amount', 10.00);
        $wallets = DriverWallet::query()
            ->where('balance', '>=', $threshold)
            ->where('momo_verified', true)
            ->where('is_payout_pending', false)
            ->whereNotNull('momo_number')
            ->get();

        $results = ['processed' => 0, 'skipped' => 0];
        foreach ($wallets as $wallet) {
            try {
                $this->requestPayout((int) $wallet->driver_id, (float) $wallet->balance, $mode);
                $results['processed']++;
            } catch (\Throwable) {
                $results['skipped']++;
            }
        }

        return $results;
    }
}
