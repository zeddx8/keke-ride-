import React, { useEffect, useState } from 'react';
import { haptics } from '../utils/haptics';

interface DispatchOfferModalProps {
  trip: {
    id: number;
    pickup_location: string | null;
    destination_location: string | null;
    estimated_fare: number | string;
    landmark_note?: string | null;
    service_type?: 'ride' | 'delivery';
    package_category?: string | null;
    package_description?: string | null;
    recipient_name?: string | null;
    recipient_phone?: string | null;
    delivery_instructions?: string | null;
  };
  durationSeconds?: number;
  isAccepting?: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

export const DispatchOfferModal: React.FC<DispatchOfferModalProps> = ({
  trip,
  durationSeconds = 60,
  isAccepting = false,
  onAccept,
  onDecline,
}) => {
  const [timeLeft, setTimeLeft] = useState(durationSeconds);

  useEffect(() => {
    haptics.rideIncoming();

    const interval = window.setInterval(() => {
      setTimeLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (timeLeft === 0) {
      onDecline();
    }
  }, [onDecline, timeLeft]);

  const progressPercent = (timeLeft / durationSeconds) * 100;
  const strokeDashoffset = 283 - (283 * progressPercent) / 100;

  const fareNumber = typeof trip.estimated_fare === 'number' 
    ? trip.estimated_fare 
    : parseFloat(trip.estimated_fare) || 0;

  return (
    <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
      <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-amber-500/40 p-6 text-white shadow-2xl relative overflow-hidden">
        {/* Ambient Top Glow */}
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-48 h-48 bg-amber-500/20 blur-3xl rounded-full pointer-events-none" />

        {/* Circular Countdown Gauge */}
        <div className="flex flex-col items-center">
          <div className="relative flex items-center justify-center">
            <svg className="w-24 h-24 transform -rotate-90" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="45"
                className="text-slate-800"
                strokeWidth="8"
                stroke="currentColor"
                fill="transparent"
              />
              <circle
                cx="50"
                cy="50"
                r="45"
                className="text-amber-500 transition-all duration-1000 ease-linear"
                strokeWidth="8"
                strokeDasharray="283"
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                stroke="currentColor"
                fill="transparent"
              />
            </svg>
            <div className="absolute flex flex-col items-center justify-center">
              <span className="text-2xl font-black tabular-nums text-amber-400">{timeLeft}</span>
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Sec</span>
            </div>
          </div>

          <span className={`mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
            trip.service_type === 'delivery'
              ? 'bg-amber-400 text-slate-950 shadow-md'
              : 'bg-amber-500/10 border border-amber-500/20 text-amber-400'
          }`}>
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />
            {trip.service_type === 'delivery' ? '📦 Package Delivery' : 'New Trip Request'}
          </span>
        </div>

        {trip.service_type === 'delivery' && (
          <div className="mt-3 rounded-2xl bg-amber-400/10 border border-amber-400/30 p-3 text-xs text-amber-200">
            <p className="font-bold text-amber-300 uppercase tracking-wider text-[10px]">Package Cargo</p>
            <p className="mt-0.5 font-semibold text-white">
              {trip.package_description || `${trip.package_category || 'General'} parcel`}
            </p>
            {trip.recipient_name && (
              <p className="text-[11px] text-amber-200/80 mt-1">Recipient: {trip.recipient_name}</p>
            )}
          </div>
        )}

        {/* Financial Fare Preview */}
        <div className="mt-5 rounded-2xl bg-slate-800/80 border border-slate-700/80 p-4 text-center">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Estimated Earnings</p>
          <div className="mt-1 flex items-baseline justify-center gap-1.5">
            <span className="text-xs font-bold text-amber-400">GH₵</span>
            <span className="text-3xl font-black text-white tabular-nums tracking-tight">
              {fareNumber.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Route Details */}
        <div className="mt-4 space-y-3 bg-slate-800/40 rounded-2xl p-4 border border-slate-800">
          <div className="flex items-start gap-3">
            <div className="mt-1 flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400 shrink-0">
              <div className="w-2 h-2 rounded-full bg-emerald-400" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Pickup</p>
              <p className="text-xs font-semibold text-slate-100 truncate">
                {trip.pickup_location || 'Current Passenger Location'}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="mt-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500/20 text-amber-400 shrink-0">
              <div className="w-2 h-2 rounded-full bg-amber-400" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Destination</p>
              <p className="text-xs font-semibold text-slate-100 truncate">
                {trip.destination_location || 'Destination Area'}
              </p>
            </div>
          </div>

          {trip.landmark_note && (
            <p className="text-[11px] text-amber-300/80 italic border-t border-slate-700/50 pt-2">
              Note: "{trip.landmark_note}"
            </p>
          )}
        </div>

        {/* Action Buttons */}
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={isAccepting}
            onClick={() => {
              haptics.tap();
              onDecline();
            }}
            className="w-full rounded-2xl border border-slate-700 bg-slate-800/90 py-4 text-xs font-bold uppercase tracking-wider text-slate-300 hover:bg-slate-800 active:scale-[0.98] transition-all disabled:opacity-50"
          >
            Decline
          </button>
          <button
            type="button"
            disabled={isAccepting}
            onClick={() => {
              haptics.success();
              onAccept();
            }}
            className="w-full rounded-2xl bg-gradient-to-r from-amber-500 to-amber-600 py-4 text-xs font-black uppercase tracking-wider text-slate-950 shadow-xl shadow-amber-500/25 hover:from-amber-400 hover:to-amber-500 active:scale-[0.98] transition-all disabled:opacity-60"
          >
            {isAccepting ? 'Accepting...' : 'Accept Ride'}
          </button>
        </div>
      </div>
    </div>
  );
};
