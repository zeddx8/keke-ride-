import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import apiClient from '../../api/client';

interface DriverWalletRow {
  driver_id: number;
  name: string;
  phone: string;
  plate_number: string | null;
  balance: number;
  debt_limit: number;
  is_debt_limit_reached: boolean;
  momo_number: string | null;
  momo_network: string | null;
  momo_verified: boolean;
  is_payout_pending: boolean;
}

interface PayoutQueueItem {
  id: number;
  driver_id: number;
  amount: number | string;
  status: string;
  momo_number: string;
  momo_network: string;
  failure_reason: string | null;
  requested_at: string;
  driver: { id: number; name: string | null; phone: string } | null;
}

export default function DriverPayouts() {
  const [filter, setFilter] = useState<'all' | 'in_debt' | 'payable'>('all');
  const [wallets, setWallets] = useState<DriverWalletRow[]>([]);
  const [payouts, setPayouts] = useState<PayoutQueueItem[]>([]);
  const [commissionRate, setCommissionRate] = useState(0.30);
  const [payoutMode, setPayoutMode] = useState('ADMIN_APPROVAL');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Manual Adjustment Modal
  const [adjustDriver, setAdjustDriver] = useState<DriverWalletRow | null>(null);
  const [adjustType, setAdjustType] = useState<'BONUS_CREDIT' | 'PENALTY_OR_REFUND'>('BONUS_CREDIT');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // Reject Payout Modal
  const [rejectTarget, setRejectTarget] = useState<PayoutQueueItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [wRes, pRes] = await Promise.all([
        apiClient.get<{ data: DriverWalletRow[]; commission_rate: number; payout_mode: string }>(
          '/admin/driver-wallets',
          { params: { filter } },
        ),
        apiClient.get<{ data: PayoutQueueItem[] }>('/admin/payout-requests'),
      ]);
      setWallets(wRes.data.data || []);
      setCommissionRate(wRes.data.commission_rate ?? 0.30);
      setPayoutMode(wRes.data.payout_mode || 'ADMIN_APPROVAL');
      setPayouts(pRes.data.data || []);
    } catch {
      setError('Could not load driver wallets and payouts.');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const approvePayout = async (id: number) => {
    setBusyId(id);
    setError('');
    setMessage('');
    try {
      const { data } = await apiClient.post<{ message: string }>(`/admin/payout-requests/${id}/approve`);
      setMessage(data.message);
      await loadData();
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not approve payout.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmRejectPayout = async () => {
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 3) {
      setError('Enter a rejection reason (at least 3 characters).');
      return;
    }
    setBusyId(rejectTarget.id);
    setError('');
    setMessage('');
    try {
      const { data } = await apiClient.post<{ message: string }>(`/admin/payout-requests/${rejectTarget.id}/reject`, {
        reason: rejectReason.trim(),
      });
      setMessage(data.message);
      setRejectTarget(null);
      setRejectReason('');
      await loadData();
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not reject payout.');
    } finally {
      setBusyId(null);
    }
  };

  const submitAdjustment = async () => {
    if (!adjustDriver) return;
    const amount = Number(adjustAmount);
    if (!Number.isFinite(amount) || amount <= 0 || adjustReason.trim().length < 3) {
      setError('Enter a valid amount and a reason note (at least 3 characters).');
      return;
    }
    setBusyId(adjustDriver.driver_id);
    setError('');
    setMessage('');
    try {
      const { data } = await apiClient.post<{ message: string }>(
        `/admin/driver-wallets/${adjustDriver.driver_id}/adjust`,
        {
          type: adjustType,
          amount,
          reason: adjustReason.trim(),
        },
      );
      setMessage(data.message);
      setAdjustDriver(null);
      setAdjustAmount('');
      setAdjustReason('');
      await loadData();
    } catch (err: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined;
      setError(msg || 'Could not apply adjustment.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Driver Ledger &amp; Payouts</h2>
          <p className="text-xs text-slate-500">
            Commission rate: {Math.round(commissionRate * 100)}% · Payout mode: {payoutMode}
          </p>
        </div>
        <div className="flex gap-2">
          {(['all', 'in_debt', 'payable'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold border transition ${
                filter === tab
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab === 'all' ? 'All Drivers' : tab === 'in_debt' ? 'In Debt / Blocked' : 'Payable'}
            </button>
          ))}
        </div>
      </div>

      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">{message}</div>}
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</div>}

      {/* Payout Requests Queue */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900 mb-3">Payout Requests Queue</h3>
        {payouts.length === 0 ? (
          <p className="text-xs text-slate-500">No payout requests yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Driver</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">MoMo Account</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {p.driver?.name || `Driver #${p.driver_id}`}
                      <div className="text-[11px] font-normal text-slate-500">{p.driver?.phone}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-bold text-slate-900">₵{Number(p.amount).toFixed(2)}</td>
                    <td className="py-2.5 pr-3">{p.momo_network} · {p.momo_number}</td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-700">{p.status}</span>
                      {p.failure_reason && <div className="text-[10px] text-red-600 mt-0.5">{p.failure_reason}</div>}
                    </td>
                    <td className="py-2.5">
                      {p.status === 'PENDING' && (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void approvePayout(p.id)}
                            className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
                          >
                            Approve &amp; Send
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => {
                              setRejectReason('');
                              setRejectTarget(p);
                            }}
                            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Driver Balances Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900 mb-3">Driver Balances</h3>
        {loading ? (
          <p className="text-xs text-slate-500">Loading...</p>
        ) : wallets.length === 0 ? (
          <p className="text-xs text-slate-500">No drivers match this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Driver</th>
                  <th className="py-2 pr-3">Plate</th>
                  <th className="py-2 pr-3">Balance</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">MoMo</th>
                  <th className="py-2">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {wallets.map((w) => (
                  <tr key={w.driver_id}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {w.name}
                      <div className="text-[11px] font-normal text-slate-500">{w.phone}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{w.plate_number || '—'}</td>
                    <td className={`py-2.5 pr-3 font-extrabold ${w.balance < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                      {w.balance < 0 ? '-' : ''}₵{Math.abs(w.balance).toFixed(2)}
                    </td>
                    <td className="py-2.5 pr-3">
                      {w.is_debt_limit_reached ? (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">Blocked (Debt)</span>
                      ) : w.is_payout_pending ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">Payout Pending</span>
                      ) : (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Active</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      {w.momo_number ? `${w.momo_network} ${w.momo_number}` : 'Not set'}
                    </td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => setAdjustDriver(w)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Adjust
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Reject Payout Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-[5000] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-payout-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <h3 id="reject-payout-title" className="text-base font-bold text-slate-900">
              Reject Payout #{rejectTarget.id} (₵{Number(rejectTarget.amount).toFixed(2)})
            </h3>
            <p className="text-xs text-slate-600">
              Funds will be reversed immediately back to {rejectTarget.driver?.name || `Driver #${rejectTarget.driver_id}`}&apos;s wallet.
            </p>
            <label className="block text-xs font-bold text-slate-700">
              Rejection Reason (Required)
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Incorrect MoMo number, suspected duplicate request..."
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                autoFocus
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void confirmRejectPayout()}
                disabled={busyId === rejectTarget.id}
                className="flex-1 rounded-xl bg-red-700 py-2.5 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {busyId === rejectTarget.id ? 'Rejecting...' : 'Reject & Reverse'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRejectTarget(null);
                  setRejectReason('');
                }}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Adjustment Modal */}
      {adjustDriver && (
        <div className="fixed inset-0 z-[5000] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">Adjust Balance — {adjustDriver.name}</h3>
            <div className="space-y-3">
              <label className="block text-xs font-bold text-slate-700">
                Type
                <select
                  value={adjustType}
                  onChange={(e) => setAdjustType(e.target.value as 'BONUS_CREDIT' | 'PENALTY_OR_REFUND')}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  <option value="BONUS_CREDIT">Add Bonus Credit (+)</option>
                  <option value="PENALTY_OR_REFUND">Apply Penalty / Refund (-)</option>
                </select>
              </label>
              <label className="block text-xs font-bold text-slate-700">
                Amount (GHS)
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                Reason Note (Required)
                <textarea
                  rows={3}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="e.g. Weekly incentive bonus, disputed fare refund..."
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void submitAdjustment()}
                disabled={busyId === adjustDriver.driver_id}
                className="flex-1 rounded-xl bg-emerald-700 py-2.5 text-sm font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                Apply Adjustment
              </button>
              <button
                type="button"
                onClick={() => setAdjustDriver(null)}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
