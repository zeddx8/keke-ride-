import { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { AppGoogleMap } from '../../components/AppGoogleMap';
import { useAuth } from '../../context/AuthContext'
import { useLocation } from '../../hooks/useLocation';
import apiClient from '../../api/client';
import echo from '../../api/echo';
import ReportTripIssue from '../../components/ReportTripIssue';
import AccountAvatar from '../../components/AccountAvatar';
import SettingsMenu from '../../components/SettingsMenu';
import TripHistory from '../../components/TripHistory';
import { LocationDisclosureModal } from '../../components/LocationDisclosureModal';
import { DispatchOfferModal } from '../../components/DispatchOfferModal';
import { useToast } from '../../context/ToastContext';

interface IncomingTrip {
  trip_id: number;
  pickup_lat: number;
  pickup_lng: number;
  destination_lat: number;
  destination_lng: number;
  pickup_location?: string | null;
  destination_location?: string | null;
  landmark_note: string | null;
  service_type?: 'ride' | 'delivery';
  package_category?: string | null;
  package_description?: string | null;
  recipient_name?: string | null;
  recipient_phone?: string | null;
  delivery_instructions?: string | null;
  estimated_fare: number | string;
  estimated_distance_km: number | string;
  timeout_seconds: number;
}

type RouteCoordinate = [number, number];

interface RiderSummary {
  trips_today: number;
  trips_this_week: number;
  estimated_fares_today: number;
  estimated_fares_this_week: number;
  distance_today_km: number;
  distance_this_week_km: number;
}

interface RiderNavigation {
  target: 'pickup' | 'destination';
  distance_km: number;
  duration_minutes: number;
  geometry: RouteCoordinate[];
}

interface ActiveTrip {
  id: number;
  status: 'accepted' | 'arrived' | 'started' | 'completed';
  rider_id: number;
  service_type?: 'ride' | 'delivery';
  package_category?: string | null;
  package_description?: string | null;
  recipient_name?: string | null;
  recipient_phone?: string | null;
  delivery_instructions?: string | null;
  delivery_pin?: string | null;
  payment_method?: string;
  payment_status?: 'pending' | 'collected';
  estimated_fare?: number | string;
  estimated_distance_km?: number | string;
  pickup_latitude: number;
  pickup_longitude: number;
  destination_latitude: number;
  destination_longitude: number;
  destination_location: string | null;
  landmark_note: string | null;
}

type RestoredTrip = Omit<
  ActiveTrip,
  'pickup_latitude' | 'pickup_longitude' | 'destination_latitude' | 'destination_longitude'
> & {
  pickup_latitude: number | string;
  pickup_longitude: number | string;
  destination_latitude: number | string;
  destination_longitude: number | string;
};

const DriverHome = () => {
  const { user, updateAvatar } = useAuth();
  const toast = useToast();
  const [isOnline, setIsOnline] = useState(false);
  const [incomingTrip, setIncomingTrip] = useState<IncomingTrip | null>(null);
  const [activeTrip, setActiveTrip] = useState<ActiveTrip | null>(null);
  const [isUpdatingTrip, setIsUpdatingTrip] = useState(false);
  const [isAcceptingTrip, setIsAcceptingTrip] = useState(false);
  const declinedTripIdsRef = useRef<Set<number>>(new Set());
  const [passengerPinInput, setPassengerPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [ratingSummary, setRatingSummary] = useState<{ average_rating: number | null; ratings_count: number } | null>(null);
  const [ratingSummaryError, setRatingSummaryError] = useState<string | null>(null);
  const [riderSummary, setRiderSummary] = useState<RiderSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [navigation, setNavigation] = useState<RiderNavigation | null>(null);
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [alertsEnabled, setAlertsEnabled] = useState(() => localStorage.getItem('rider_alerts_enabled') === 'true');
  const [alertSetupError, setAlertSetupError] = useState<string | null>(null);
  const [navigationApp, setNavigationApp] = useState<'google_maps' | 'waze' | 'in_app'>('in_app');
  const { location, error: locationError, getCurrentLocation } = useLocation(!!activeTrip || isOnline);
  const lastLocationUpdate = useRef<{ trackingKey: string; timestamp: number } | null>(null);
  const locationRef = useRef(location);
  const audioContextRef = useRef<AudioContext | null>(null);
  const lastNotifiedTripId = useRef<number | null>(null);

  const defaultLat = location?.coords.latitude ?? 5.1053;
  const defaultLng = location?.coords.longitude ?? -1.2466;
  const activeTripId = activeTrip?.id;
  const activeTripStatus = activeTrip?.status;
  const hasLocation = Boolean(location);

  useEffect(() => {
    apiClient.get<{ settings: { navigation_app: 'google_maps' | 'waze' | 'in_app' } }>('/settings')
      .then(({ data }) => setNavigationApp(data.settings.navigation_app || 'in_app'))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  useEffect(() => {
    const controller = new AbortController();
    apiClient.get<RiderSummary>('/rider/summary', { signal: controller.signal })
      .then(({ data }) => {
        setRiderSummary(data);
        setSummaryError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error('Could not load rider trip summary:', error);
        setSummaryError('Trip summary unavailable');
      });
    return () => controller.abort();
  }, []);

  const playRideRequestAlert = useCallback(() => {
    if (!alertsEnabled) return;

    if (audioContextRef.current?.state === 'running') {
      const context = audioContextRef.current;
      [0, 0.22, 0.44].forEach((offset) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, context.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + offset + 0.16);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(context.currentTime + offset);
        oscillator.stop(context.currentTime + offset + 0.17);
      });
    }

    if ('vibrate' in navigator) navigator.vibrate([250, 120, 250]);
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      new Notification('New Keke Ride request', {
        body: 'Open the rider dashboard to review and accept the request.',
        tag: 'keke-ride-request',
      });
    }
  }, [alertsEnabled]);

  const enableRideAlerts = async () => {
    setAlertSetupError(null);
    try {
      if (!audioContextRef.current && 'AudioContext' in window) {
        audioContextRef.current = new AudioContext();
      }
      if (audioContextRef.current?.state === 'suspended') {
        await audioContextRef.current.resume();
      }
      if (
        !audioContextRef.current
        && !('vibrate' in navigator)
        && !('Notification' in window)
      ) {
        throw new Error('This browser does not support rider request alerts.');
      }
      localStorage.setItem('rider_alerts_enabled', 'true');
      setAlertsEnabled(true);
    } catch (error: unknown) {
      console.error('Could not enable rider request alerts:', error);
      setAlertSetupError(error instanceof Error ? error.message : 'Could not enable ride alerts. Please try again.');
      return;
    }

    if ('Notification' in window && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch (error: unknown) {
        console.error('Could not request browser notification permission:', error);
        setAlertSetupError('Sound and vibration alerts are enabled, but browser notifications could not be enabled.');
      }
    }
  };

  useEffect(() => () => {
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      void audioContextRef.current.close();
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    apiClient.get<{ average_rating: number | null; ratings_count: number }>('/rider/ratings', {
      signal: controller.signal,
    })
      .then(({ data }) => {
        setRatingSummary(data);
        setRatingSummaryError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error('Could not load rider rating summary:', error);
        setRatingSummaryError('Rating summary unavailable');
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!user) return;

    const controller = new AbortController();
    let requestInFlight = false;

    const restoreCurrentTrip = async () => {
      if (requestInFlight || controller.signal.aborted) return;
      requestInFlight = true;

      try {
        const { data } = await apiClient.get<{ is_online: boolean; trip: RestoredTrip | null }>('/trips/current', {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setIsOnline(data.is_online);

        if (!data.trip) {
          setActiveTrip((current) => (
            current?.status === 'completed'
            && current.payment_method === 'cash'
            && current.payment_status !== 'collected'
              ? current
              : null
          ));
          setRestoreError(null);
          return;
        }

        const trip = {
          ...data.trip,
          pickup_latitude: Number(data.trip.pickup_latitude),
          pickup_longitude: Number(data.trip.pickup_longitude),
          destination_latitude: Number(data.trip.destination_latitude),
          destination_longitude: Number(data.trip.destination_longitude),
        };

        if (
          !Number.isFinite(trip.pickup_latitude)
          || !Number.isFinite(trip.pickup_longitude)
          || !Number.isFinite(trip.destination_latitude)
          || !Number.isFinite(trip.destination_longitude)
        ) {
          throw new Error('The current trip response contains invalid coordinates.');
        }

        setActiveTrip((current) => (
          current?.id === trip.id && current.status === trip.status
            ? current
            : trip
        ));
        setIncomingTrip(null);
        setRestoreError(null);
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        console.error('Could not restore the current rider trip:', error);
        setRestoreError('Could not refresh your current trip or online status. Check your connection and try again.');
      } finally {
        requestInFlight = false;
        if (!controller.signal.aborted) setIsRestoring(false);
      }
    };

    const handleResume = () => {
      if (document.visibilityState === 'visible') void restoreCurrentTrip();
    };

    void restoreCurrentTrip();
    const interval = window.setInterval(() => void restoreCurrentTrip(), 15_000);
    window.addEventListener('online', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener('online', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [user]);

  useEffect(() => {
    if (!activeTripId || !activeTripStatus || !hasLocation) return;

    const controller = new AbortController();
    let requestInFlight = false;

    const refreshNavigation = async () => {
      const currentLocation = locationRef.current;
      if (requestInFlight || controller.signal.aborted || !currentLocation) return;

      requestInFlight = true;
      try {
        const { data } = await apiClient.get<RiderNavigation>(`/trips/${activeTripId}/navigation`, {
          params: {
            latitude: currentLocation.coords.latitude,
            longitude: currentLocation.coords.longitude,
          },
          signal: controller.signal,
        });
        if (
          !Array.isArray(data.geometry)
          || data.geometry.length < 2
          || data.geometry.some((coordinate) => (
            !Array.isArray(coordinate)
            || coordinate.length < 2
            || !Number.isFinite(Number(coordinate[0]))
            || !Number.isFinite(Number(coordinate[1]))
          ))
        ) {
          throw new Error('The navigation response contains an invalid route.');
        }

        setNavigation(data);
        setNavigationError(null);
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        console.error('Could not refresh rider navigation:', error);
        const message = axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message
          : undefined;
        setNavigationError(message || 'Route guidance is temporarily unavailable.');
      } finally {
        requestInFlight = false;
      }
    };

    void refreshNavigation();
    const interval = window.setInterval(() => void refreshNavigation(), 30_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [activeTripId, activeTripStatus, hasLocation]);

  useEffect(() => {
    if ((!activeTripId && !isOnline) || !location) return;

    const now = Date.now();
    const trackingKey = activeTripId ? `trip:${activeTripId}` : 'online';
    if (
      lastLocationUpdate.current?.trackingKey === trackingKey
      && now - lastLocationUpdate.current.timestamp < 10_000
    ) {
      return;
    }
    lastLocationUpdate.current = { trackingKey, timestamp: now };

    apiClient.post('/rider/location', {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
    }).catch((error: unknown) => {
      console.error('Could not share rider location:', error);
    });
  }, [activeTripId, isOnline, location]);

  useEffect(() => {
    if (!user || !isOnline || activeTrip) {
      if (user) echo.leave(`rider.${user.id}`);
      return;
    }

    const channel = echo.private(`rider.${user.id}`)
      .error((error: unknown) => {
        console.error('Could not subscribe to rider ride requests:', error);
      })
      .listen('.TripRequested', (event: IncomingTrip) => {
        console.log('New trip request received!', event);
        const trip = {
          ...event,
          pickup_lat: Number(event.pickup_lat),
          pickup_lng: Number(event.pickup_lng),
          destination_lat: Number(event.destination_lat),
          destination_lng: Number(event.destination_lng),
          estimated_fare: Number(event.estimated_fare),
          estimated_distance_km: Number(event.estimated_distance_km),
        };

        if (
          !Number.isFinite(trip.pickup_lat)
          || !Number.isFinite(trip.pickup_lng)
          || !Number.isFinite(trip.destination_lat)
          || !Number.isFinite(trip.destination_lng)
          || !Number.isFinite(trip.estimated_fare)
          || !Number.isFinite(trip.estimated_distance_km)
        ) {
          console.error('Received an invalid trip request payload:', event);
          return;
        }

        if (lastNotifiedTripId.current !== trip.trip_id) {
          lastNotifiedTripId.current = trip.trip_id;
          playRideRequestAlert();
        }
        setIncomingTrip(trip);
      })
      .listen('.TripStatusUpdated', (event: { trip: { id: number; status: string; message?: string } }) => {
        if (event.trip?.status === 'cancelled') {
          setIncomingTrip((cur) => {
            if (cur && cur.trip_id === event.trip.id) {
              lastNotifiedTripId.current = null;
              return null;
            }
            return cur;
          });
        }
      });

    return () => {
      channel.stopListening('.TripRequested');
      channel.stopListening('.TripStatusUpdated');
      echo.leave(`rider.${user.id}`);
    };
  }, [user, isOnline, activeTrip, alertsEnabled, playRideRequestAlert]);

  useEffect(() => {
    if (!user || !isOnline || activeTrip) return;

    let requestInFlight = false;
    const refreshIncomingTrip = async () => {
      if (requestInFlight || document.visibilityState !== 'visible') return;
      requestInFlight = true;
      try {
        const { data } = await apiClient.get<{ trip: IncomingTrip | null }>('/rider/incoming');
        if (!data.trip || declinedTripIdsRef.current.has(data.trip.trip_id)) {
          setIncomingTrip(null);
          return;
        }

        const trip = {
          ...data.trip,
          pickup_lat: Number(data.trip.pickup_lat),
          pickup_lng: Number(data.trip.pickup_lng),
          destination_lat: Number(data.trip.destination_lat),
          destination_lng: Number(data.trip.destination_lng),
          estimated_fare: Number(data.trip.estimated_fare),
          estimated_distance_km: Number(data.trip.estimated_distance_km),
        };
        setIncomingTrip((current) => current?.trip_id === trip.trip_id ? current : trip);
        if (lastNotifiedTripId.current !== trip.trip_id) {
          lastNotifiedTripId.current = trip.trip_id;
          playRideRequestAlert();
        }
      } catch (error: unknown) {
        if (!axios.isAxiosError(error) || error.response?.status !== 401) {
          console.error('Could not poll for incoming ride requests:', error);
        }
      } finally {
        requestInFlight = false;
      }
    };

    void refreshIncomingTrip();
    const interval = window.setInterval(() => void refreshIncomingTrip(), 1_500);
    return () => window.clearInterval(interval);
  }, [user, isOnline, activeTrip, playRideRequestAlert]);

  useEffect(() => {
    if (!user || !isOnline || activeTrip) return;

    const refreshFromNotification = () => {
      void apiClient.get<{ trip: IncomingTrip | null }>('/rider/incoming')
        .then(({ data }) => {
          if (!data.trip || declinedTripIdsRef.current.has(data.trip.trip_id)) {
            setIncomingTrip(null);
            return;
          }

          const trip = {
            ...data.trip,
            pickup_lat: Number(data.trip.pickup_lat),
            pickup_lng: Number(data.trip.pickup_lng),
            destination_lat: Number(data.trip.destination_lat),
            destination_lng: Number(data.trip.destination_lng),
            estimated_fare: Number(data.trip.estimated_fare),
            estimated_distance_km: Number(data.trip.estimated_distance_km),
          };
          setIncomingTrip(trip);
        })
        .catch((error: unknown) => {
          console.error('Could not refresh incoming trip from notification:', error);
        });
    };

    window.addEventListener('keke:trip-notification', refreshFromNotification);
    return () => window.removeEventListener('keke:trip-notification', refreshFromNotification);
  }, [user, isOnline, activeTrip]);

  const toggleRideAlerts = async () => {
    if (alertsEnabled) {
      localStorage.removeItem('rider_alerts_enabled');
      setAlertsEnabled(false);
      return;
    }
    await enableRideAlerts();
  };

  const toggleOnlineStatus = async () => {
    if (isRestoring) return;
    const newStatus = !isOnline;

    try {
      await apiClient.post('/rider/status', { status: newStatus ? 'active' : 'offline' });
      setIsOnline(newStatus);
    } catch (error) {
      console.error('Failed to update backend status', error);
      const message = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      toast.error(message || 'Could not update your online status. Please try again.');
    }
  };

  const handleAcceptTrip = useCallback(async () => {
    if (!incomingTrip || isAcceptingTrip) return;

    setIsAcceptingTrip(true);
    try {
      const response = await apiClient.post<ActiveTrip>(`/trips/${incomingTrip.trip_id}/accept`);
      setNavigation(null);
      setNavigationError(null);
      setPassengerPinInput('');
      setPinError(null);
      setActiveTrip(response.data);
      setIncomingTrip(null);
    } catch (error: unknown) {
      const message = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      toast.error(message || 'Failed to accept. Another driver may have taken it.');
      setIncomingTrip(null);
    } finally {
      setIsAcceptingTrip(false);
    }
  }, [incomingTrip, isAcceptingTrip, toast]);

  const handleDeclineTrip = useCallback(async () => {
    if (!incomingTrip) return;
    const tripId = incomingTrip.trip_id;
    declinedTripIdsRef.current.add(tripId);
    setIncomingTrip(null);
    try {
      await apiClient.post(`/trips/${tripId}/decline`);
    } catch {
      // Best-effort server decline; local declinedTripIdsRef prevents re-opening
    }
  }, [incomingTrip]);

  const cancelAcceptedTrip = async () => {
    if (!activeTrip || isUpdatingTrip) return;
    setIsUpdatingTrip(true);
    try {
      await apiClient.post(`/trips/${activeTrip.id}/cancel`);
      setActiveTrip(null);
      setNavigation(null);
      setNavigationError(null);
      setPassengerPinInput('');
      setPinError(null);
      toast.info('Trip cancelled.');
    } catch (error: unknown) {
      const message = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      toast.error(message || 'Could not cancel this trip.');
    } finally {
      setIsUpdatingTrip(false);
    }
  };

  const advanceTrip = async () => {
    if (!activeTrip || isUpdatingTrip) return;

    // Verify Passenger Ride PIN (client-side for standard ride) or Delivery Handover PIN (verified by backend)
    if (activeTrip.status === 'arrived' && activeTrip.service_type !== 'delivery') {
      const expectedPin = String(((activeTrip.id * 137 + 1000) % 9000) + 1000);
      if (passengerPinInput.trim() !== expectedPin) {
        setPinError('Invalid 4-digit ride PIN. Ask passenger for their screen code.');
        return;
      }
      setPinError(null);
    } else if (activeTrip.status === 'started' && activeTrip.service_type === 'delivery') {
      if (passengerPinInput.trim().length !== 4) {
        setPinError('Enter the 4-digit delivery PIN from the recipient.');
        return;
      }
      setPinError(null);
    }

    const nextStatus = ({
      accepted: 'arrived',
      arrived: 'started',
      started: 'completed',
      completed: null,
    } satisfies Record<ActiveTrip['status'], 'arrived' | 'started' | 'completed' | null>)[activeTrip.status];

    if (!nextStatus) return;

    setIsUpdatingTrip(true);
    try {
      const response = await apiClient.post<{
        id: number;
        status: ActiveTrip['status'];
        rider_id: number;
        payment_method?: string;
        payment_status?: 'pending' | 'collected';
        estimated_fare?: number | string;
      }>(
        `/trips/${activeTrip.id}/status`,
        {
          status: nextStatus,
          ...(nextStatus === 'completed' && activeTrip.service_type === 'delivery'
            ? { delivery_pin: passengerPinInput.trim() }
            : {}),
        },
      );

      if (response.data.status === 'completed') {
        setNavigation(null);
        setNavigationError(null);
        setPassengerPinInput('');
        setPinError(null);
        setActiveTrip({
          ...activeTrip,
          status: 'completed',
          payment_method: response.data.payment_method ?? activeTrip.payment_method,
          payment_status: response.data.payment_status ?? activeTrip.payment_status,
          estimated_fare: response.data.estimated_fare ?? activeTrip.estimated_fare,
        });
        apiClient.get<RiderSummary>('/rider/summary')
          .then(({ data }) => {
            setRiderSummary(data);
            setSummaryError(null);
          })
          .catch((error: unknown) => {
            console.error('Could not refresh rider trip summary:', error);
            setSummaryError('Trip summary unavailable');
          });
        toast.success('Trip completed! Collect the fare or check wallet settlement.');
      } else {
        setNavigation(null);
        setNavigationError(null);
        setPassengerPinInput('');
        setPinError(null);
        setActiveTrip({ ...activeTrip, status: response.data.status });
      }
    } catch (error: unknown) {
      const pinErr = axios.isAxiosError<{ errors?: { delivery_pin?: string[] } }>(error)
        ? error.response?.data?.errors?.delivery_pin?.[0]
        : undefined;
      if (pinErr) {
        setPinError(pinErr);
        return;
      }
      const message = axios.isAxiosError<{ message?: string; errors?: { status?: string[] } }>(error)
        ? error.response?.data?.errors?.status?.[0] || error.response?.data?.message
        : undefined;
      toast.error(message || 'Could not update the trip. Please try again.');
    } finally {
      setIsUpdatingTrip(false);
    }
  };

  const markCashCollected = async () => {
    if (!activeTrip || isUpdatingTrip) return;
    setIsUpdatingTrip(true);
    try {
      const { data } = await apiClient.post<{
        payment_status: 'collected';
        payment_collected_at: string;
      }>(`/trips/${activeTrip.id}/payment/collect`);
      setActiveTrip({
        ...activeTrip,
        payment_status: data.payment_status,
      });
      toast.success('Cash payment recorded.');
      window.setTimeout(() => setActiveTrip(null), 300);
    } catch (error: unknown) {
      const message = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      toast.error(message || 'Could not record the cash payment. Please try again.');
    } finally {
      setIsUpdatingTrip(false);
    }
  };

  const openExternalNavigation = () => {
    if (!activeTrip || navigationApp === 'in_app') return;
    const target = activeTrip.status === 'started'
      ? { lat: activeTrip.destination_latitude, lng: activeTrip.destination_longitude }
      : { lat: activeTrip.pickup_latitude, lng: activeTrip.pickup_longitude };
    const url = navigationApp === 'waze'
      ? `https://waze.com/ul?ll=${target.lat},${target.lng}&navigate=yes`
      : `https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const tripAction = activeTrip?.status === 'accepted'
    ? { title: 'Arrived at Pickup', action: 'arrived' }
    : activeTrip?.status === 'arrived'
      ? { title: 'Start Trip', action: 'started' }
      : activeTrip?.status === 'started'
        ? { title: 'Complete Trip', action: 'completed' }
        : null;

  return (
    <div className="dashboard-shell rider-dashboard relative h-screen w-full flex flex-col">
      {/* Top Status Bar */}
      <div className="absolute top-0 w-full z-[1000] p-4 pt-[calc(env(safe-area-inset-top)+1rem)] bg-gradient-to-b from-white/95 to-transparent pointer-events-none">
        <div className="dashboard-topbar flex justify-between items-center bg-white/95 backdrop-blur-xl p-3 rounded-2xl shadow-lg shadow-slate-900/10 border border-white/80 pointer-events-auto">
          <div className="flex items-center space-x-3">
            <AccountAvatar
              name={user?.name}
              phone={user?.phone}
              avatarUrl={user?.avatar_url}
              onChanged={updateAvatar}
              online={isOnline}
            />
            <div>
              <p className="text-sm font-bold tracking-tight text-slate-900">Rider dashboard</p>
              <p className={`text-xs ${isOnline ? 'text-green-600' : 'text-gray-500'}`}>
                {isRestoring
                  ? 'Restoring status...'
                  : activeTrip
                    ? 'On a Trip'
                    : isOnline
                      ? 'Online • Looking for trips'
                      : 'Offline'}
              </p>
              <p className="text-xs text-amber-700" aria-label="Rider rating">
                {ratingSummaryError
                  || (ratingSummary?.average_rating === null
                    ? ratingSummary ? 'No ratings yet' : 'Loading rating...'
                    : ratingSummary
                      ? `★ ${ratingSummary.average_rating.toFixed(2)} (${ratingSummary.ratings_count})`
                      : 'Loading rating...')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleRideAlerts()}
              className={`rounded-lg px-2 py-2 text-xs font-semibold ${alertsEnabled ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}
              aria-pressed={alertsEnabled}
              title="Enable sound, vibration, and browser notifications for ride requests"
            >
              {alertsEnabled ? 'Alerts on' : 'Enable alerts'}
            </button>
            <TripHistory />
            <SettingsMenu role="rider" />
          </div>
        </div>
      </div>
      <LocationDisclosureModal onConsent={() => void getCurrentLocation()} />

      {/* Map Interface */}
      <div className="flex-grow z-0">
        <AppGoogleMap
          center={{ lat: defaultLat, lng: defaultLng }}
          zoom={16}
          markers={[
            { id: "driver-keke", position: { lat: defaultLat, lng: defaultLng }, title: "Your Keke" },
            ...(incomingTrip && !activeTrip ? [
              { id: "inc-pickup", position: { lat: incomingTrip.pickup_lat, lng: incomingTrip.pickup_lng }, title: incomingTrip.pickup_location || "Passenger pickup" },
              { id: "inc-dest", position: { lat: incomingTrip.destination_lat, lng: incomingTrip.destination_lng }, title: incomingTrip.destination_location || "Passenger destination" }
            ] : []),
            ...(activeTrip ? [
              { id: "trip-pickup", position: { lat: Number(activeTrip.pickup_latitude), lng: Number(activeTrip.pickup_longitude) }, title: "Passenger pickup" },
              { id: "trip-dest", position: { lat: Number(activeTrip.destination_latitude), lng: Number(activeTrip.destination_longitude) }, title: activeTrip.destination_location || "Passenger destination" }
            ] : [])
          ]}
          routeCoordinates={navigation?.geometry && activeTrip && navigation.target === (activeTrip.status === "started" ? "destination" : "pickup")
            ? navigation.geometry.map(([lng, lat]) => [lat, lng] as [number, number])
            : []}
          routeColor="#38BDF8"
        />
      </div>

      {/* Incoming Trip Overlay with 60s Radial Countdown & Haptics */}
      {incomingTrip && !activeTrip && (
        <DispatchOfferModal
          key={incomingTrip.trip_id}
          trip={{
            id: incomingTrip.trip_id,
            pickup_location: incomingTrip.pickup_location || null,
            destination_location: incomingTrip.destination_location || null,
            estimated_fare: incomingTrip.estimated_fare,
            landmark_note: incomingTrip.landmark_note,
            service_type: incomingTrip.service_type,
            package_category: incomingTrip.package_category,
            package_description: incomingTrip.package_description,
            recipient_name: incomingTrip.recipient_name,
            recipient_phone: incomingTrip.recipient_phone,
            delivery_instructions: incomingTrip.delivery_instructions,
          }}
          durationSeconds={incomingTrip.timeout_seconds || 60}
          isAccepting={isAcceptingTrip}
          onAccept={() => void handleAcceptTrip()}
          onDecline={() => void handleDeclineTrip()}
        />
      )}

      {/* Bottom Action Sheet */}
      <div className="absolute bottom-0 w-full z-[1000] p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pointer-events-none">
        <div className="dashboard-sheet bg-white/95 backdrop-blur-xl p-6 rounded-3xl shadow-2xl shadow-slate-900/15 border border-white/90 pointer-events-auto">
          {restoreError && <p className="mb-3 text-sm text-red-600" role="alert">{restoreError}</p>}
          {alertSetupError && <p className="mb-3 text-sm text-red-600" role="alert">{alertSetupError}</p>}
          {activeTrip ? (
            <div>
              {locationError && <p className="text-xs text-red-500 mb-2">{locationError}</p>}
              {navigation
                && navigation.target === (activeTrip.status === 'started' ? 'destination' : 'pickup') && (
                <div className="mb-3 rounded-xl bg-blue-50 p-3 text-sm text-blue-950" aria-live="polite">
                  <p className="font-bold">Route to {navigation.target}</p>
                  <p className="mt-1">
                    {navigation.distance_km.toFixed(1)} km · about {Math.round(navigation.duration_minutes)} min
                  </p>
                  <p className="mt-1 text-xs text-blue-800">Route updates periodically using your current location.</p>
                </div>
              )}
              {navigationError && <p className="mb-2 text-xs text-red-600" role="alert">{navigationError}</p>}
              {navigationApp !== 'in_app' && (
                <button
                  type="button"
                  onClick={openExternalNavigation}
                  className="mb-3 w-full rounded-xl border border-blue-200 bg-blue-50 px-3 py-3 text-sm font-bold text-blue-800"
                >
                  Open in {navigationApp === 'waze' ? 'Waze' : 'Google Maps'}
                </button>
              )}
              <h3 className="text-lg font-bold text-gray-900 mb-1">
                {activeTrip.status === 'completed'
                  ? (activeTrip.service_type === 'delivery' ? 'Delivery Completed' : 'Trip Completed')
                  : activeTrip.status === 'accepted'
                  ? (activeTrip.service_type === 'delivery' ? 'Pick up Package' : 'Pick up Passenger')
                  : activeTrip.status === 'arrived'
                  ? (activeTrip.service_type === 'delivery' ? 'At Package Pickup Location' : 'Waiting for Passenger')
                  : (activeTrip.service_type === 'delivery' ? 'Delivering Package' : 'Trip in Progress')}
              </h3>
              <p className="text-sm text-gray-500 mb-2">{activeTrip.landmark_note || 'Head to location'}</p>
              {activeTrip.estimated_fare !== undefined && (
                <p className="text-xs font-semibold text-slate-700 mb-3">
                  Fare: ₵{Number(activeTrip.estimated_fare).toFixed(2)} · Payment: {(activeTrip.payment_method || 'cash').replace('_', ' ')}
                </p>
              )}

              {/* Delivery Details Card for Driver */}
              {activeTrip.service_type === 'delivery' && (
                <div className="mb-4 rounded-2xl bg-amber-50 border border-amber-200 p-3.5 space-y-1 text-xs">
                  <p className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">📦 Package Cargo</p>
                  <p className="text-slate-800 font-semibold">{activeTrip.package_description || 'Parcel Delivery'}</p>
                  {activeTrip.recipient_name && (
                    <div className="pt-2 flex items-center justify-between border-t border-amber-200/60 mt-1">
                      <div>
                        <p className="text-[10px] text-slate-500 font-bold uppercase">Recipient</p>
                        <p className="font-bold text-slate-900">{activeTrip.recipient_name}</p>
                      </div>
                      {activeTrip.recipient_phone && (
                        <a
                          href={`tel:${activeTrip.recipient_phone}`}
                          className="rounded-xl bg-slate-950 px-3 py-1.5 font-bold text-amber-400 text-xs"
                        >
                          Call Recipient
                        </a>
                      )}
                    </div>
                  )}
                  {activeTrip.delivery_instructions && (
                    <p className="text-[11px] text-slate-600 italic mt-1">
                      Instructions: "{activeTrip.delivery_instructions}"
                    </p>
                  )}
                </div>
              )}

              {/* Ride PIN input when waiting to start trip (passenger ride) */}
              {activeTrip.status === 'arrived' && activeTrip.service_type !== 'delivery' && (
                <div className="mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2">
                  <label className="block text-xs font-bold text-amber-900 uppercase tracking-wider">
                    Enter Passenger 4-Digit PIN to Start
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    pattern="\d*"
                    placeholder="e.g. 4821"
                    value={passengerPinInput}
                    onChange={(e) => {
                      setPassengerPinInput(e.target.value.replace(/\D/g, ''));
                      setPinError(null);
                    }}
                    className="w-full text-center text-xl font-black tracking-widest rounded-xl border border-amber-300 bg-white py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {pinError && <p className="text-xs font-semibold text-red-600">{pinError}</p>}
                </div>
              )}

              {/* Delivery PIN input when completing parcel delivery */}
              {activeTrip.status === 'started' && activeTrip.service_type === 'delivery' && (
                <div className="mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2">
                  <label className="block text-xs font-bold text-amber-900 uppercase tracking-wider">
                    Enter Recipient 4-Digit Delivery PIN to Complete
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    pattern="\d*"
                    placeholder="e.g. 1234"
                    value={passengerPinInput}
                    onChange={(e) => {
                      setPassengerPinInput(e.target.value.replace(/\D/g, ''));
                      setPinError(null);
                    }}
                    className="w-full text-center text-xl font-black tracking-widest rounded-xl border border-amber-300 bg-white py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {pinError && <p className="text-xs font-semibold text-red-600">{pinError}</p>}
                </div>
              )}
              {activeTrip.status === 'completed' && activeTrip.payment_method === 'cash' ? (
                <button
                  onClick={() => void markCashCollected()}
                  disabled={isUpdatingTrip || activeTrip.payment_status === 'collected'}
                  className="w-full bg-brand text-slate-950 font-bold py-4 rounded-xl shadow-md shadow-amber-500/20 disabled:opacity-70"
                >
                  {activeTrip.payment_status === 'collected'
                    ? 'Cash Collected'
                    : isUpdatingTrip ? 'Recording...' : 'Confirm Cash Collected'}
                </button>
              ) : activeTrip.status === 'completed' ? (
                <button
                  type="button"
                  onClick={() => setActiveTrip(null)}
                  className="w-full bg-slate-900 text-white font-bold py-4 rounded-xl shadow-md"
                >
                  Done
                </button>
              ) : tripAction && (
                <button
                  onClick={advanceTrip}
                  disabled={isUpdatingTrip}
                  className="w-full bg-brand text-slate-950 font-bold py-4 rounded-xl shadow-md shadow-amber-500/20 hover:bg-amber-400 active:scale-[0.99] transition-all disabled:opacity-70"
                >
                  {isUpdatingTrip ? 'Updating...' : tripAction.title}
                </button>
              )}
              {(activeTrip.status === 'accepted' || activeTrip.status === 'arrived') && (
                <button
                  type="button"
                  onClick={() => void cancelAcceptedTrip()}
                  disabled={isUpdatingTrip}
                  className="mt-2 w-full rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancel trip
                </button>
              )}
              <ReportTripIssue tripId={activeTrip.id} />
            </div>
          ) : (
            <>
              <div className="mb-4">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-bold text-gray-900">Your performance</h3>
                  <span className="text-xs text-gray-500">This week</span>
                </div>
                {summaryError ? (
                  <p className="rounded-lg bg-red-50 p-3 text-xs text-red-700" role="alert">{summaryError}</p>
                ) : riderSummary ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-gray-50 p-3">
                      <p className="text-xs text-gray-500">Completed today</p>
                      <p className="mt-1 font-bold text-gray-900">{riderSummary.trips_today} rides</p>
                      <p className="text-xs text-gray-600">{riderSummary.distance_today_km.toFixed(1)} km</p>
                    </div>
                    <div className="rounded-xl bg-gray-50 p-3">
                      <p className="text-xs text-gray-500">Estimated fares today</p>
                      <p className="mt-1 font-bold text-gray-900">₵{riderSummary.estimated_fares_today.toFixed(2)}</p>
                      <p className="text-xs text-gray-600">Not a payment record</p>
                    </div>
                    <div className="rounded-xl bg-gray-50 p-3">
                      <p className="text-xs text-gray-500">Completed this week</p>
                      <p className="mt-1 font-bold text-gray-900">{riderSummary.trips_this_week} rides</p>
                      <p className="text-xs text-gray-600">{riderSummary.distance_this_week_km.toFixed(1)} km</p>
                    </div>
                    <div className="rounded-xl bg-gray-50 p-3">
                      <p className="text-xs text-gray-500">Estimated fares this week</p>
                      <p className="mt-1 font-bold text-gray-900">₵{riderSummary.estimated_fares_this_week.toFixed(2)}</p>
                      <p className="text-xs text-gray-600">Not a payment record</p>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">Loading trip summary…</p>
                )}
              </div>
              <button
                onClick={toggleOnlineStatus}
                disabled={isRestoring}
                className={`w-full text-white font-bold py-4 rounded-xl shadow-md active:scale-[0.99] transition-all disabled:opacity-60 ${isOnline ? 'bg-orange-600 hover:bg-orange-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}
              >
                {isRestoring ? 'Restoring...' : isOnline ? 'Go Offline' : 'Go Online'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default DriverHome;