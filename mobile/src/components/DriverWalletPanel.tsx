import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import apiClient from '../api/client';

interface DriverWalletData {
  balance: number;
  debt_limit: number;
  is_debt_limit_reached: boolean;
  momo_number: string | null;
  momo_network: 'MTN' | 'TELECEL' | 'AT' | null;
  momo_verified: boolean;
  is_payout_pending: boolean;
}

interface LedgerTx {
  id: number;
  trip_id: number | null;
  type: string;
  amount: number | string;
  balance_after: number | string;
  payment_reference: string | null;
  description: string;
  created_at: string;
}

interface PayoutItem {
  id: number;
  amount: number | string;
  status: string;
  momo_number: string;
  momo_network: string;
  failure_reason: string | null;
  requested_at: string;
}

export default function DriverWalletPanel() {
  const [wallet, setWallet] = useState<DriverWalletData | null>(null);
  const [transactions, setTransactions] = useState<LedgerTx[]>([]);
  const [payouts, setPayouts] = useState<PayoutItem[]>([]);
  const [commissionRate, setCommissionRate] = useState(0.30);
  const [payoutMode, setPayoutMode] = useState('ADMIN_APPROVAL');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [momoNumber, setMomoNumber] = useState('');
  const [momoNetwork, setMomoNetwork] = useState<'MTN' | 'TELECEL' | 'AT'>('MTN');
  const [editingMomo, setEditingMomo] = useState(false);

  const [amountInput, setAmountInput] = useState('');
  const [topUpRef, setTopUpRef] = useState<string | null>(null);
  const [topUpUrl, setTopUpUrl] = useState<string | null>(null);

  const loadWallet = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await apiClient.get<{
        wallet: DriverWalletData;
        commission_rate: number;
        payout_mode: string;
        transactions: LedgerTx[];
        payout_requests: PayoutItem[];
      }>('/driver/wallet');
      setWallet(data.wallet);
      setTransactions(data.transactions || []);
      setPayouts(data.payout_requests || []);
      setCommissionRate(data.commission_rate ?? 0.30);
      setPayoutMode(data.payout_mode || 'ADMIN_APPROVAL');
      setMomoNumber(data.wallet.momo_number || '');
      setMomoNetwork((data.wallet.momo_network as 'MTN' | 'TELECEL' | 'AT') || 'MTN');
    } catch {
      setError('Could not load driver wallet.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  const saveMomo = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const { data } = await apiClient.put<{ message: string; wallet: DriverWalletData }>('/driver/wallet/momo', {
        momo_number: momoNumber.trim(),
        momo_network: momoNetwork,
      });
      setWallet(data.wallet);
      setEditingMomo(false);
      setMessage(data.message);
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not save Mobile Money number.');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async () => {
    setError('');
    setMessage('');
    const amount = Number(amountInput || wallet?.balance || 0);
    if (!Number.isFinite(amount) || amount < 1) {
      setError('Enter a valid withdrawal amount (minimum ₵1.00).');
      return;
    }
    setBusy(true);
    try {
      const idempotencyKey = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `withdraw-${crypto.randomUUID()}`
        : `withdraw-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const { data } = await apiClient.post<{
        message: string;
        wallet: DriverWalletData;
        transactions: LedgerTx[];
        payout_requests: PayoutItem[];
      }>('/driver/wallet/withdraw', { amount }, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      setWallet(data.wallet);
      setTransactions(data.transactions || []);
      setPayouts(data.payout_requests || []);
      setAmountInput('');
      setMessage(data.message);
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not request withdrawal.');
    } finally {
      setBusy(false);
    }
  };

  const startTopUp = async () => {
    setError('');
    setMessage('');
    const owed = wallet && wallet.balance < 0 ? Math.abs(wallet.balance) : 10;
    const amount = Number(amountInput || owed);
    if (!Number.isFinite(amount) || amount < 1) {
      setError('Enter a valid top-up amount (minimum ₵1.00).');
      return;
    }
    setBusy(true);
    try {
      const { data } = await apiClient.post<{
        authorization_url: string | null;
        reference: string;
      }>('/driver/wallet/topup/initialize', { amount });
      setTopUpRef(data.reference);
      setTopUpUrl(data.authorization_url);
      if (data.authorization_url) {
        window.open(data.authorization_url, '_blank', 'noopener,noreferrer');
      }
      setMessage('Paystack checkout opened. Complete payment and tap "Verify Top-Up".');
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not start commission top-up.');
    } finally {
      setBusy(false);
    }
  };

  const verifyTopUp = async () => {
    if (!topUpRef) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const { data } = await apiClient.post<{
        message: string;
        wallet: DriverWalletData;
        transactions: LedgerTx[];
        payout_requests: PayoutItem[];
      }>('/driver/wallet/topup/verify', { reference: topUpRef });
      setWallet(data.wallet);
      setTransactions(data.transactions || []);
      setPayouts(data.payout_requests || []);
      setTopUpRef(null);
      setTopUpUrl(null);
      setAmountInput('');
      setMessage(data.message);
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not verify top-up yet.');
    } finally {
      setBusy(false);
    }
  };

  if (loading || !wallet) {
    return (
      <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading driver wallet">
        <div className="h-36 rounded-2xl bg-slate-200" />
        <div className="h-28 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="h-4 w-28 rounded bg-slate-200" />
          <div className="h-10 w-full rounded-xl bg-slate-200" />
          <div className="h-10 w-full rounded-xl bg-slate-200" />
        </div>
        <div className="h-20 rounded-2xl border border-slate-200 bg-white" />
        <div className="h-40 rounded-2xl border border-slate-200 bg-white" />
      </div>
    );
  }

  const isNegative = wallet.balance < 0;
  const debtLimitAbs = Math.max(1, Math.abs(wallet.debt_limit));
  const debtUsedPct = isNegative ? Math.min(100, (Math.abs(wallet.balance) / debtLimitAbs) * 100) : 0;
  const pctLabel = Math.round(commissionRate * 100);

  return (
    <div className="space-y-4">
      {wallet.is_debt_limit_reached && (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-3.5 text-sm font-bold text-red-800">
          Commission limit reached. Top up to go back online.
        </div>
      )}

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
          {error}
        </div>
      )}

      {/* Balance Card */}
      <div className={`rounded-2xl p-5 text-white shadow-md ${isNegative ? 'bg-red-700' : 'bg-emerald-700'}`}>
        <p className="text-[11px] font-bold uppercase tracking-wider opacity-90">
          {isNegative ? 'Commission Owed to Platform' : 'Available to Withdraw'}
        </p>
        <p className="mt-1 text-3xl font-black tracking-tight">
          {isNegative ? '-' : ''}₵{Math.abs(wallet.balance).toFixed(2)}
        </p>
        <p className="mt-1 text-xs opacity-90">
          Platform commission: {pctLabel}% · Mode: {payoutMode === 'AUTO_PAYSTACK' ? 'Instant Paystack' : 'Admin Approval'}
        </p>

        {/* Debt Limit Progress Bar */}
        <div className="mt-4">
          <div className="flex justify-between text-[11px] font-semibold opacity-90 mb-1">
            <span>Debt limit usage</span>
            <span>₵{Math.abs(Math.min(0, wallet.balance)).toFixed(2)} / ₵{debtLimitAbs.toFixed(2)}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full rounded-full bg-white transition-all"
              style={{ width: `${debtUsedPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Primary Action Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <label className="block text-xs font-bold text-slate-700">
          Amount (GHS)
          <input
            type="number"
            min="1"
            step="0.01"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder={isNegative ? Math.abs(wallet.balance).toFixed(2) : wallet.balance.toFixed(2)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-emerald-600"
          />
        </label>

        {isNegative ? (
          <>
            <button
              type="button"
              onClick={() => void startTopUp()}
              disabled={busy}
              className="w-full rounded-xl bg-red-600 py-3 text-sm font-bold text-white shadow hover:bg-red-500 disabled:opacity-60"
            >
              {busy ? 'Opening Paystack...' : 'Top Up Commission (Paystack)'}
            </button>
            {topUpRef && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                <p className="font-mono text-[11px] text-amber-900 break-all">Ref: {topUpRef}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void verifyTopUp()}
                    disabled={busy}
                    className="flex-1 rounded-lg bg-emerald-700 py-2 text-xs font-bold text-white"
                  >
                    Verify Top-Up
                  </button>
                  {topUpUrl && (
                    <button
                      type="button"
                      onClick={() => window.open(topUpUrl, '_blank', 'noopener,noreferrer')}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"
                    >
                      Re-open
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={() => void handleWithdraw()}
            disabled={busy || wallet.balance <= 0 || !wallet.momo_verified || wallet.is_payout_pending}
            className="w-full rounded-xl bg-emerald-700 py-3 text-sm font-bold text-white shadow hover:bg-emerald-600 disabled:opacity-50"
          >
            {wallet.is_payout_pending ? 'Withdrawal Pending...' : 'Withdraw to MoMo'}
          </button>
        )}
      </div>

      {/* Verified MoMo Payout Account */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">MoMo Payout Account</p>
            {wallet.momo_verified && wallet.momo_number ? (
              <p className="mt-0.5 text-sm font-bold text-slate-900">
                {wallet.momo_network} · {wallet.momo_number}
                <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                  Verified
                </span>
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-slate-500">No MoMo number saved yet.</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setEditingMomo((v) => !v)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            {editingMomo ? 'Cancel' : 'Update'}
          </button>
        </div>

        {(editingMomo || !wallet.momo_verified) && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="grid grid-cols-3 gap-2">
              <select
                value={momoNetwork}
                onChange={(e) => setMomoNetwork(e.target.value as 'MTN' | 'TELECEL' | 'AT')}
                className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-semibold"
              >
                <option value="MTN">MTN</option>
                <option value="TELECEL">Telecel</option>
                <option value="AT">AT</option>
              </select>
              <input
                type="tel"
                value={momoNumber}
                onChange={(e) => setMomoNumber(e.target.value)}
                placeholder="0241234567"
                className="col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void saveMomo()}
              disabled={busy}
              className="w-full rounded-xl bg-slate-900 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              Save &amp; Verify MoMo Account
            </button>
          </div>
        )}
      </div>

      {/* Payout Requests */}
      {payouts.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h4 className="text-sm font-bold text-slate-900 mb-2">Recent Payout Requests</h4>
          <div className="divide-y divide-slate-100">
            {payouts.map((p) => (
              <div key={p.id} className="flex items-center justify-between py-2 text-xs">
                <div>
                  <p className="font-bold text-slate-900">₵{Number(p.amount).toFixed(2)} → {p.momo_network} {p.momo_number}</p>
                  <p className="text-[11px] text-slate-500">{new Date(p.requested_at).toLocaleString()}</p>
                  {p.failure_reason && <p className="text-[11px] text-red-600">{p.failure_reason}</p>}
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-700">
                  {p.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Immutable Ledger Transaction History */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h4 className="text-sm font-bold text-slate-900 mb-2">Ledger History</h4>
        {transactions.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-600">No ledger transactions yet.</p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {transactions.map((tx) => {
              const amt = Number(tx.amount);
              const positive = amt >= 0;
              return (
                <div key={tx.id} className="flex items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-900">{tx.description}</p>
                    <p className="text-[10px] text-slate-600">
                      {tx.type.replace(/_/g, ' ')} · {new Date(tx.created_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`text-xs font-extrabold ${positive ? 'text-emerald-700' : 'text-red-600'}`}>
                      {positive ? '+' : '-'}₵{Math.abs(amt).toFixed(2)}
                    </p>
                    <p className="text-[10px] text-slate-600">
                      Bal: ₵{Number(tx.balance_after).toFixed(2)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
