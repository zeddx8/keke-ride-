<?php

namespace App\Http\Controllers;

use App\Models\LedgerTransaction;
use App\Models\PayoutRequest;
use App\Services\DriverLedgerService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class DriverWalletController extends Controller
{
    public function show(Request $request, DriverLedgerService $ledger)
    {
        $user = $request->user();
        abort_unless($user->role === 'rider', 403, 'Only drivers can access the driver wallet.');

        $wallet = $ledger->getOrCreateWallet((int) $user->id);
        $transactions = LedgerTransaction::query()
            ->where('driver_id', $user->id)
            ->orderByDesc('id')
            ->limit(50)
            ->get(['id', 'trip_id', 'type', 'amount', 'balance_after', 'payment_reference', 'description', 'created_at']);

        $payouts = PayoutRequest::query()
            ->where('driver_id', $user->id)
            ->orderByDesc('id')
            ->limit(20)
            ->get(['id', 'amount', 'status', 'momo_number', 'momo_network', 'failure_reason', 'requested_at', 'processed_at']);

        return response()->json([
            'wallet' => [
                'balance' => (float) $wallet->balance,
                'debt_limit' => (float) $wallet->debt_limit,
                'is_debt_limit_reached' => $wallet->isDebtLimitReached(),
                'momo_number' => $wallet->momo_number,
                'momo_network' => $wallet->momo_network,
                'momo_verified' => (bool) $wallet->momo_verified,
                'is_payout_pending' => (bool) $wallet->is_payout_pending,
            ],
            'commission_rate' => (float) config('ride.commission_rate', 0.30),
            'payout_mode' => strtoupper((string) config('ride.payout_mode', 'ADMIN_APPROVAL')),
            'transactions' => $transactions,
            'payout_requests' => $payouts,
        ]);
    }

    public function updateMomo(Request $request, DriverLedgerService $ledger)
    {
        $user = $request->user();
        abort_unless($user->role === 'rider', 403);

        $validated = $request->validate([
            'momo_number' => ['required', 'string', 'regex:/^0[235][0-9]{8}$/'],
            'momo_network' => ['required', Rule::in(['MTN', 'TELECEL', 'AT'])],
        ]);

        $wallet = $ledger->getOrCreateWallet((int) $user->id);
        $changed = $wallet->momo_number !== $validated['momo_number']
            || strtoupper((string) $wallet->momo_network) !== strtoupper($validated['momo_network']);

        $wallet->momo_number = $validated['momo_number'];
        $wallet->momo_network = strtoupper($validated['momo_network']);
        $wallet->momo_verified = true;
        if ($changed) {
            $wallet->paystack_recipient_code = null;
        }
        $wallet->save();

        return response()->json([
            'message' => 'Mobile Money payout account saved and verified.',
            'wallet' => [
                'balance' => (float) $wallet->balance,
                'debt_limit' => (float) $wallet->debt_limit,
                'is_debt_limit_reached' => $wallet->isDebtLimitReached(),
                'momo_number' => $wallet->momo_number,
                'momo_network' => $wallet->momo_network,
                'momo_verified' => (bool) $wallet->momo_verified,
                'is_payout_pending' => (bool) $wallet->is_payout_pending,
            ],
        ]);
    }

    public function initializeTopUp(Request $request, DriverLedgerService $ledger)
    {
        $user = $request->user();
        abort_unless($user->role === 'rider', 403);

        $validated = $request->validate([
            'amount' => ['required', 'numeric', 'min:1', 'max:5000'],
        ]);

        $secretKey = (string) config('services.paystack.secret_key');
        if ($secretKey === '') {
            return response()->json([
                'message' => 'Paystack is not configured on the server yet.',
            ], 503);
        }

        $ledger->getOrCreateWallet((int) $user->id);

        $baseUrl = rtrim((string) config('services.paystack.payment_url', 'https://api.paystack.co'), '/');
        $currency = strtoupper((string) config('services.paystack.currency', 'GHS'));
        $reference = 'KEKE_COMM_'.$user->id.'_'.Str::upper(Str::random(10));
        $email = $user->email ?: ($user->phone.'@keke-ride.online');

        $response = Http::withToken($secretKey)
            ->acceptJson()
            ->timeout(15)
            ->post($baseUrl.'/transaction/initialize', [
                'email' => $email,
                'amount' => (int) round((float) $validated['amount'] * 100),
                'currency' => $currency,
                'reference' => $reference,
                'channels' => ['mobile_money', 'card'],
                'callback_url' => url('/api/paystack/callback'),
                'metadata' => [
                    'user_id' => $user->id,
                    'purpose' => 'driver_debt_topup',
                    'phone' => $user->phone,
                ],
            ]);

        if (! $response->successful() || ! ($response->json('status') === true)) {
            return response()->json([
                'message' => $response->json('message') ?: 'Could not initialize commission top-up.',
            ], 502);
        }

        $data = $response->json('data', []);

        return response()->json([
            'authorization_url' => $data['authorization_url'] ?? null,
            'access_code' => $data['access_code'] ?? null,
            'reference' => $data['reference'] ?? $reference,
            'test_mode' => str_starts_with($secretKey, 'sk_test_'),
        ]);
    }

    public function verifyTopUp(Request $request, DriverLedgerService $ledger)
    {
        $user = $request->user();
        abort_unless($user->role === 'rider', 403);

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
                'message' => $response->json('message') ?: 'Could not verify Paystack payment.',
            ], 502);
        }

        $txData = $response->json('data', []);
        if (($txData['status'] ?? null) !== 'success') {
            return response()->json([
                'message' => 'Payment not completed yet (status: '.($txData['status'] ?? 'unknown').').',
            ], 422);
        }

        $metaUserId = (int) ($txData['metadata']['user_id'] ?? 0);
        if ($metaUserId !== (int) $user->id || ($txData['metadata']['purpose'] ?? null) !== 'driver_debt_topup') {
            abort(403, 'This payment reference does not belong to your commission top-up.');
        }

        $amountGhs = round(((float) ($txData['amount'] ?? 0)) / 100, 2);
        $entry = $ledger->recordDebtTopUp((int) $user->id, $amountGhs, $reference);

        return response()->json([
            'message' => $entry === null
                ? 'Commission top-up already applied.'
                : 'Commission topped up! Your account balance has been updated.',
            ...$this->show($request, $ledger)->getData(true),
        ]);
    }

    public function withdraw(Request $request, DriverLedgerService $ledger)
    {
        $user = $request->user();
        abort_unless($user->role === 'rider', 403);

        $validated = $request->validate([
            'amount' => ['required', 'numeric', 'min:1', 'max:50000'],
        ]);

        $idempotencyKey = $request->header('Idempotency-Key');
        $payout = $ledger->requestPayout(
            (int) $user->id,
            (float) $validated['amount'],
            null,
            is_string($idempotencyKey) ? substr(trim($idempotencyKey), 0, 120) : null,
        );

        return response()->json([
            'message' => $payout->status === 'PROCESSING'
                ? 'Withdrawal initiated to your Mobile Money account via Paystack.'
                : ($payout->status === 'FAILED'
                    ? 'Transfer failed and funds were reversed to your wallet.'
                    : 'Withdrawal request submitted for admin approval.'),
            'payout' => $payout,
            ...$this->show($request, $ledger)->getData(true),
        ]);
    }
}
