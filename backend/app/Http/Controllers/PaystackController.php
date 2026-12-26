<?php

namespace App\Http\Controllers;

use App\Models\Trip;
use App\Models\User;
use App\Services\DriverLedgerService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class PaystackController extends Controller
{
    public function initializeWalletTopUp(Request $request)
    {
        $user = $request->user();
        abort_unless($user->role === 'passenger', 403);

        $validated = $request->validate([
            'amount' => ['required', 'numeric', 'min:1', 'max:5000'],
        ]);

        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return response()->json([
                'message' => 'Paystack is not configured on the server yet. Add PAYSTACK_SECRET_KEY in backend/.env.',
            ], 503);
        }

        $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
        $currency = strtoupper((string) config('services.paystack.currency', 'GHS'));
        $amountSubunits = (int) round((float) $validated['amount'] * 100);
        $reference = 'KEKE_WLT_'.$user->id.'_'.Str::upper(Str::random(10));
        $email = $user->email ?: ($user->phone.'@keke-ride.online');

        $response = Http::withToken($secretKey)
            ->acceptJson()
            ->timeout(15)
            ->post($baseUrl.'/transaction/initialize', [
                'email' => $email,
                'amount' => $amountSubunits,
                'currency' => $currency,
                'reference' => $reference,
                'callback_url' => url('/api/paystack/callback'),
                'metadata' => [
                    'user_id' => $user->id,
                    'purpose' => 'wallet_topup',
                    'phone' => $user->phone,
                ],
            ]);

        if (! $response->successful() || ! ($response->json('status') === true)) {
            return response()->json([
                'message' => $response->json('message') ?: 'Could not initialize Paystack checkout.',
            ], 502);
        }

        $data = $response->json('data', []);

        return response()->json([
            'authorization_url' => $data['authorization_url'] ?? null,
            'access_code' => $data['access_code'] ?? null,
            'reference' => $data['reference'] ?? $reference,
            'public_key' => config('services.paystack.public_key'),
            'test_mode' => str_starts_with($secretKey, 'sk_test_'),
        ]);
    }

    public function verifyWalletTopUp(Request $request)
    {
        $user = $request->user();
        abort_unless($user->role === 'passenger', 403);

        $validated = $request->validate([
            'reference' => ['required', 'string', 'max:120'],
        ]);

        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return response()->json([
                'message' => 'Paystack is not configured on the server yet.',
            ], 503);
        }

        $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
        $reference = trim($validated['reference']);

        $response = Http::withToken($secretKey)
            ->acceptJson()
            ->timeout(15)
            ->get($baseUrl.'/transaction/verify/'.urlencode($reference));

        if (! $response->successful() || ! ($response->json('status') === true)) {
            return response()->json([
                'message' => $response->json('message') ?: 'Could not verify Paystack transaction.',
            ], 502);
        }

        $txData = $response->json('data', []);
        if (($txData['status'] ?? null) !== 'success') {
            return response()->json([
                'message' => 'Payment has not been completed yet (status: '.($txData['status'] ?? 'unknown').').',
            ], 422);
        }

        $expectedCurrency = strtoupper((string) config('services.paystack.currency', 'GHS'));
        if (strtoupper((string) ($txData['currency'] ?? '')) !== $expectedCurrency) {
            return response()->json([
                'message' => 'Unexpected payment currency.',
            ], 422);
        }

        $metaUserId = (int) ($txData['metadata']['user_id'] ?? 0);
        if ($metaUserId !== (int) $user->id) {
            abort(403, 'This payment reference does not belong to your account.');
        }

        $amountGhs = round(((float) ($txData['amount'] ?? 0)) / 100, 2);
        if ($amountGhs <= 0) {
            return response()->json([
                'message' => 'Invalid payment amount.',
            ], 422);
        }

        $channel = (string) ($txData['channel'] ?? 'paystack');
        $alreadyCredited = $this->creditWalletIdempotently(
            $user->id,
            $amountGhs,
            $reference,
            'Wallet top-up via Paystack ('.$channel.')'
        );

        $freshUser = User::query()->findOrFail($user->id);

        return response()->json([
            'message' => $alreadyCredited
                ? 'Wallet already credited for this payment.'
                : 'Wallet credited successfully.',
            'already_credited' => $alreadyCredited,
            'balance' => (float) $freshUser->wallet_balance,
            'transactions' => DB::table('wallet_transactions')
                ->where('user_id', $user->id)
                ->orderByDesc('created_at')
                ->limit(30)
                ->get(['id', 'type', 'amount', 'description', 'created_at']),
        ]);
    }

    public function initializeTripPayment(Request $request, Trip $trip)
    {
        $user = $request->user();
        abort_unless((int) $trip->passenger_id === (int) $user->id, 403);

        if ($trip->payment_status === 'collected') {
            return response()->json([
                'already_paid' => true,
                'message' => 'This trip has already been paid for.',
            ]);
        }

        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return response()->json([
                'message' => 'Paystack is not configured on the server yet. Add PAYSTACK_SECRET_KEY in backend/.env.',
            ], 503);
        }

        $amountGhs = (float) ($trip->final_fare ?? $trip->estimated_fare ?? 0);
        if ($amountGhs <= 0) {
            return response()->json([
                'message' => 'Trip fare is invalid for Paystack checkout.',
            ], 422);
        }

        $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
        $currency = strtoupper((string) config('services.paystack.currency', 'GHS'));
        $amountSubunits = (int) round($amountGhs * 100);
        $reference = 'KEKE_TRP_'.$trip->id.'_'.Str::upper(Str::random(10));
        $email = $user->email ?: ($user->phone.'@keke-ride.online');

        $response = Http::withToken($secretKey)
            ->acceptJson()
            ->timeout(15)
            ->post($baseUrl.'/transaction/initialize', [
                'email' => $email,
                'amount' => $amountSubunits,
                'currency' => $currency,
                'reference' => $reference,
                'channels' => ['mobile_money', 'card'],
                'callback_url' => url('/api/paystack/callback'),
                'metadata' => [
                    'user_id' => $user->id,
                    'trip_id' => $trip->id,
                    'purpose' => 'trip_payment',
                    'phone' => $user->phone,
                ],
            ]);

        if (! $response->successful() || ! ($response->json('status') === true)) {
            return response()->json([
                'message' => $response->json('message') ?: 'Could not initialize Paystack Mobile Money checkout.',
            ], 502);
        }

        $data = $response->json('data', []);

        return response()->json([
            'authorization_url' => $data['authorization_url'] ?? null,
            'access_code' => $data['access_code'] ?? null,
            'reference' => $data['reference'] ?? $reference,
            'public_key' => config('services.paystack.public_key'),
            'test_mode' => str_starts_with($secretKey, 'sk_test_'),
        ]);
    }

    public function verifyTripPayment(Request $request, Trip $trip)
    {
        $user = $request->user();
        abort_unless((int) $trip->passenger_id === (int) $user->id, 403);

        $validated = $request->validate([
            'reference' => ['required', 'string', 'max:120'],
        ]);

        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return response()->json([
                'message' => 'Paystack is not configured on the server yet.',
            ], 503);
        }

        $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
        $reference = trim($validated['reference']);

        $response = Http::withToken($secretKey)
            ->acceptJson()
            ->timeout(15)
            ->get($baseUrl.'/transaction/verify/'.urlencode($reference));

        if (! $response->successful() || ! ($response->json('status') === true)) {
            return response()->json([
                'message' => $response->json('message') ?: 'Could not verify Paystack transaction.',
            ], 502);
        }

        $txData = $response->json('data', []);
        if (($txData['status'] ?? null) !== 'success') {
            return response()->json([
                'message' => 'Payment has not been completed yet (status: '.($txData['status'] ?? 'unknown').').',
            ], 422);
        }

        $expectedCurrency = strtoupper((string) config('services.paystack.currency', 'GHS'));
        if (strtoupper((string) ($txData['currency'] ?? '')) !== $expectedCurrency) {
            return response()->json([
                'message' => 'Unexpected payment currency.',
            ], 422);
        }

        $metaUserId = (int) ($txData['metadata']['user_id'] ?? 0);
        $metaTripId = (int) ($txData['metadata']['trip_id'] ?? 0);
        if ($metaUserId !== (int) $user->id || $metaTripId !== (int) $trip->id) {
            abort(403, 'This payment reference does not match your trip.');
        }

        $alreadyPaid = $this->markTripPaidIdempotently($trip->id, $reference);

        return response()->json([
            'message' => $alreadyPaid
                ? 'Trip payment already confirmed.'
                : 'Mobile Money payment confirmed via Paystack!',
            'payment_status' => 'collected',
            'payment_reference' => $reference,
        ]);
    }

    public function webhook(Request $request)
    {
        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return response()->json(['message' => 'Paystack not configured.'], 503);
        }

        $signature = (string) $request->header('x-paystack-signature');
        $expected = hash_hmac('sha512', $request->getContent(), $secretKey);
        if ($signature === '' || ! hash_equals($expected, $signature)) {
            abort(401, 'Invalid Paystack signature.');
        }

        $payload = $request->json()->all();
        $event = (string) ($payload['event'] ?? '');
        $txData = $payload['data'] ?? [];
        $ledger = app(DriverLedgerService::class);

        if (in_array($event, ['transfer.success', 'transfer.failed', 'transfer.reversed'], true)) {
            $ledger->handleTransferWebhook($event, $txData);

            return response()->json(['status' => 'ok']);
        }

        if ($event !== 'charge.success' || ($txData['status'] ?? null) !== 'success') {
            return response()->json(['status' => 'ignored']);
        }

        $purpose = $txData['metadata']['purpose'] ?? null;
        $userId = (int) ($txData['metadata']['user_id'] ?? 0);
        $reference = trim((string) ($txData['reference'] ?? ''));
        $amountGhs = round(((float) ($txData['amount'] ?? 0)) / 100, 2);

        if ($purpose === 'wallet_topup' && $userId > 0 && $reference !== '' && $amountGhs > 0) {
            $channel = (string) ($txData['channel'] ?? 'paystack');
            $this->creditWalletIdempotently(
                $userId,
                $amountGhs,
                $reference,
                'Wallet top-up via Paystack ('.$channel.')'
            );
        } elseif ($purpose === 'driver_debt_topup' && $userId > 0 && $reference !== '' && $amountGhs > 0) {
            $ledger->recordDebtTopUp($userId, $amountGhs, $reference);
        } elseif ($purpose === 'trip_payment') {
            $tripId = (int) ($txData['metadata']['trip_id'] ?? 0);
            if ($tripId > 0 && $reference !== '') {
                $this->markTripPaidIdempotently($tripId, $reference);
            }
        }

        return response()->json(['status' => 'ok']);
    }

    public function callback(Request $request)
    {
        $reference = e((string) $request->query('reference', $request->query('trxref', '')));

        return response(
            '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            .'<title>Keke Ride Payment</title>'
            .'<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;margin:0}'
            .'.card{max-width:380px;width:100%;background:#fff;border-radius:20px;padding:28px;box-shadow:0 10px 30px rgba(15,23,42,.08);text-align:center}'
            .'.badge{display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:999px;background:#047857;color:#fff;font-size:24px;font-weight:800;margin-bottom:14px}'
            .'h1{font-size:20px;margin:0 0 8px}p{font-size:14px;color:#475569;line-height:1.5;margin:0}'
            .'.ref{margin-top:14px;font-family:monospace;font-size:12px;color:#047857;background:#ecfdf5;padding:8px 12px;border-radius:10px}</style></head>'
            .'<body><div class="card"><div class="badge">✓</div><h1>Payment Submitted</h1>'
            .'<p>Return to the <strong>Keke Ride</strong> app and tap <strong>Verify Payment</strong> to update your wallet balance.</p>'
            .($reference !== '' ? '<div class="ref">Ref: '.$reference.'</div>' : '')
            .'</div></body></html>',
            200,
            ['Content-Type' => 'text/html; charset=utf-8']
        );
    }

    private function creditWalletIdempotently(int $userId, float $amountGhs, string $reference, string $description): bool
    {
        return DB::transaction(function () use ($userId, $amountGhs, $reference, $description) {
            $alreadyExists = DB::table('wallet_transactions')
                ->where('reference', $reference)
                ->exists();

            if ($alreadyExists) {
                return true;
            }

            $user = User::query()->whereKey($userId)->lockForUpdate()->first();
            if (! $user) {
                return false;
            }

            $user->wallet_balance = (float) $user->wallet_balance + $amountGhs;
            $user->save();

            DB::table('wallet_transactions')->insert([
                'user_id' => $user->id,
                'type' => 'topup',
                'amount' => $amountGhs,
                'description' => $description,
                'reference' => $reference,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return false;
        });
    }

    private function markTripPaidIdempotently(int $tripId, string $reference): bool
    {
        return DB::transaction(function () use ($tripId, $reference) {
            $trip = Trip::query()->whereKey($tripId)->lockForUpdate()->first();
            if (! $trip) {
                return false;
            }

            if ($trip->payment_status === 'collected' && $trip->payment_reference === $reference) {
                return true;
            }

            $trip->forceFill([
                'payment_status' => 'collected',
                'payment_collected_at' => $trip->payment_collected_at ?? now(),
                'payment_reference' => $reference,
            ])->save();

            if ($trip->status === 'completed' && $trip->rider_id) {
                app(DriverLedgerService::class)->recordCashlessTripEarning($trip);
            }

            return false;
        });
    }
}
