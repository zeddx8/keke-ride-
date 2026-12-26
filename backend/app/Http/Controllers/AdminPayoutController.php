<?php

namespace App\Http\Controllers;

use App\Models\DriverWallet;
use App\Models\PayoutRequest;
use App\Models\User;
use App\Services\DriverLedgerService;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class AdminPayoutController extends Controller
{
    public function wallets(Request $request)
    {
        $filter = (string) $request->query('filter', 'all');

        $drivers = User::query()
            ->where('role', 'rider')
            ->with('riderProfile:id,user_id,plate_number,verification_status')
            ->orderBy('name')
            ->get(['id', 'name', 'phone', 'status', 'is_suspended']);

        $walletsByDriver = DriverWallet::query()
            ->get()
            ->keyBy('driver_id');

        $rows = $drivers->map(function (User $driver) use ($walletsByDriver) {
            $wallet = $walletsByDriver->get($driver->id);
            $balance = $wallet ? (float) $wallet->balance : 0.0;
            $debtLimit = $wallet ? (float) $wallet->debt_limit : (float) config('ride.driver_debt_limit', -50.00);

            return [
                'driver_id' => $driver->id,
                'name' => $driver->name ?: 'Driver #'.$driver->id,
                'phone' => $driver->phone,
                'plate_number' => $driver->riderProfile?->plate_number,
                'verification_status' => $driver->riderProfile?->verification_status,
                'balance' => $balance,
                'debt_limit' => $debtLimit,
                'is_debt_limit_reached' => $balance <= $debtLimit,
                'momo_number' => $wallet?->momo_number,
                'momo_network' => $wallet?->momo_network,
                'momo_verified' => (bool) ($wallet?->momo_verified ?? false),
                'is_payout_pending' => (bool) ($wallet?->is_payout_pending ?? false),
            ];
        });

        if ($filter === 'in_debt') {
            $rows = $rows->filter(fn ($row) => $row['balance'] < 0 || $row['is_debt_limit_reached'])->values();
        } elseif ($filter === 'payable') {
            $rows = $rows->filter(fn ($row) => $row['balance'] > 0)->values();
        }

        return response()->json([
            'data' => $rows,
            'commission_rate' => (float) config('ride.commission_rate', 0.30),
            'payout_mode' => strtoupper((string) config('ride.payout_mode', 'ADMIN_APPROVAL')),
        ]);
    }

    public function payouts(Request $request)
    {
        $status = strtoupper((string) $request->query('status', 'ALL'));

        $query = PayoutRequest::query()
            ->with('driver:id,name,phone')
            ->latest('requested_at');

        if ($status !== 'ALL') {
            $query->where('status', $status);
        }

        return response()->json([
            'data' => $query->limit(100)->get(),
        ]);
    }

    public function approve(Request $request, PayoutRequest $payout, DriverLedgerService $ledger)
    {
        if (! in_array($payout->status, ['PENDING', 'APPROVED'], true)) {
            return response()->json([
                'message' => 'Only pending or approved payout requests can be sent.',
            ], 422);
        }

        $updated = $ledger->initiatePaystackTransfer($payout, (int) $request->user()->id);

        return response()->json([
            'message' => $updated->status === 'PROCESSING'
                ? 'Paystack transfer initiated.'
                : 'Transfer failed and balance was reversed: '.$updated->failure_reason,
            'payout' => $updated,
        ]);
    }

    public function reject(Request $request, PayoutRequest $payout, DriverLedgerService $ledger)
    {
        $validated = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:300'],
        ]);

        $updated = $ledger->rejectPayout($payout, (int) $request->user()->id, $validated['reason']);

        return response()->json([
            'message' => 'Payout request rejected and funds reversed to driver wallet.',
            'payout' => $updated,
        ]);
    }

    public function adjust(Request $request, User $driver, DriverLedgerService $ledger)
    {
        abort_unless($driver->role === 'rider', 422, 'Selected user is not a driver.');

        $validated = $request->validate([
            'type' => ['required', Rule::in(['BONUS_CREDIT', 'PENALTY_OR_REFUND'])],
            'amount' => ['required', 'numeric', 'min:0.01', 'max:10000'],
            'reason' => ['required', 'string', 'min:3', 'max:300'],
        ]);

        $signedAmount = $validated['type'] === 'BONUS_CREDIT'
            ? abs((float) $validated['amount'])
            : -abs((float) $validated['amount']);

        $adminLabel = $request->user()->name ?: ('Admin #'.$request->user()->id);
        $entry = $ledger->recordEntry(
            (int) $driver->id,
            $validated['type'],
            $signedAmount,
            "{$validated['reason']} (by {$adminLabel})",
        );

        return response()->json([
            'message' => 'Driver ledger adjusted successfully.',
            'entry' => $entry,
            'balance' => (float) $entry?->balance_after,
        ]);
    }
}
