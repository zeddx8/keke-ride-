import React, { useState, useEffect } from 'react';

interface LocationDisclosureModalProps {
  onConsent: () => void;
}

export const LocationDisclosureModal: React.FC<LocationDisclosureModalProps> = ({ onConsent }) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const hasConsented = localStorage.getItem('keke_location_disclosure_accepted');
    if (!hasConsented) {
      setVisible(true);
    }
  }, []);

  const handleAccept = () => {
    localStorage.setItem('keke_location_disclosure_accepted', 'true');
    setVisible(false);
    onConsent();
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-3xl bg-slate-900 border border-amber-500/30 p-6 text-white shadow-2xl animate-in fade-in zoom-in-95 duration-200">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </div>

        <h3 className="mt-4 text-center text-lg font-black tracking-tight text-white">
          Location Access for Rides
        </h3>

        <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-300">
          <p>
            <strong>Keke Ride collects location data</strong> to enable trip dispatch, precise driver arrival tracking, and fair route calculations.
          </p>
          <p>
            When you are on an active trip, location coordinates may be collected in the background to ensure your safety and compute accurate travel distance even if the screen is locked.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleAccept}
            className="w-full rounded-2xl bg-gradient-to-r from-amber-500 to-amber-600 py-3 text-xs font-black uppercase tracking-wider text-slate-950 shadow-lg shadow-amber-500/20 active:scale-[0.98] transition-all"
          >
            Agree & Continue
          </button>
        </div>
      </div>
    </div>
  );
};
