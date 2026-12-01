import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { AppGoogleMap } from '../../components/AppGoogleMap';
import { useAuth } from '../../context/AuthContext';
import { useLocation } from '../../hooks/useLocation';
import apiClient from '../../api/client';
import echo from '../../api/echo';
import ReportTripIssue from '../../components/ReportTripIssue';
import AccountAvatar from '../../components/AccountAvatar';
import SettingsMenu from '../../components/SettingsMenu';
import TripSafety from '../../components/TripSafety';
import TripHistory from '../../components/TripHistory';
import { LocationDisclosureModal } from '../../components/LocationDisclosureModal';
import { useToast } from '../../context/ToastContext';

interface AcceptedTrip {
  id: number;
  status: 'accepted' | 'arrived' | 'started' | 'completed';
  rider_id: number;
  rider_name?: string | null;
  rider_phone?: string | null;
  payment_method?: string;
  service_type?: 'ride' | 'delivery';
  recipient_name?: string | null;
  recipient_phone?: string | null;
  delivery_pin?: string | null;
}

interface TripEvent {
  trip: {
    id: number;
    status: 'searching' | 'accepted' | 'arrived' | 'started' | 'completed' | 'cancelled';
    rider_id: number | null;
    rider_name?: string | null;
    rider_phone?: string | null;
    payment_method?: string;
    service_type?: 'ride' | 'delivery';
    recipient_name?: string | null;
    recipient_phone?: string | null;
    delivery_pin?: string | null;
    message?: string | null;
  };
}

interface RestoredTrip {
  id: number;
  status: 'searching' | 'accepted' | 'arrived' | 'started';
  rider_id: number | null;
  rider?: { id: number; name: string; phone: string } | null;
  service_type?: 'ride' | 'delivery';
  package_category?: string | null;
  package_description?: string | null;
  recipient_name?: string | null;
  recipient_phone?: string | null;
  delivery_instructions?: string | null;
  delivery_pin?: string | null;
  pickup_latitude: number | string;
  pickup_longitude: number | string;
  pickup_location: string | null;
  destination_latitude: number | string;
  destination_longitude: number | string;
  destination_location: string | null;
  landmark_note: string | null;
  estimated_fare: number | string;
  payment_method: string;
  route_geometry: RouteCoordinate[] | null;
}

interface RiderLocationEvent {
  trip_id: number;
  lat: number;
  lng: number;
}

interface RiderLocation {
  trip_id: number;
  lat: number;
  lng: number;
}

interface Coordinates {
  lat: number;
  lng: number;
}

interface TripRoute {
  id: number;
  pickup: Coordinates;
  pickupLabel: string;
  pickupNote: string | null;
  destination: Coordinates;
  destinationLabel: string;
  estimatedFare: number;
  paymentMethod: string;
  routeGeometry: RouteCoordinate[] | null;
}

type RouteCoordinate = [number, number];

interface PlaceResult {
  label: string;
  latitude: number;
  longitude: number;
}

interface TripEstimate {
  estimated_distance_km: number;
  estimated_fare: number;
  duration_minutes: number;
  route_geometry: RouteCoordinate[];
  currency: string;
  estimate_note: string;
}

interface EstimateState {
  key: string;
  data: TripEstimate;
}

interface EstimateError {
  key: string;
  message: string;
}

const getEstimateKey = (pickup: Coordinates, destination: Coordinates, serviceMode: 'ride' | 'delivery') => (
  `${serviceMode}:${pickup.lat},${pickup.lng}:${destination.lat},${destination.lng}`
);

const PAYMENT_LABELS: Record<'cash' | 'wallet' | 'mobile_money', string> = {
  cash: 'Cash',
  wallet: 'Keke Wallet',
  mobile_money: 'Mobile Money',
};

const PassengerHome = () => {
  const { user, updateAvatar } = useAuth();
  const toast = useToast();
  const [sheetSnap, setSheetSnap] = useState<'collapsed' | 'medium' | 'expanded'>('medium');
  const [serviceMode, setServiceMode] = useState<'ride' | 'delivery'>('ride');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'wallet' | 'mobile_money'>('cash');
  const [isRequesting, setIsRequesting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [showBookingReview, setShowBookingReview] = useState(false);
  const [searchingTripId, setSearchingTripId] = useState<number | null>(null);
  const searchingTripIdRef = useRef<number | null>(null);
  const lastPlaceQueryRef = useRef<string>('');
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [activeTrip, setActiveTrip] = useState<AcceptedTrip | null>(null);
  const { location, error: locationError, getCurrentLocation } = useLocation(!!activeTrip);
  const [savedPlaces, setSavedPlaces] = useState<Array<{ id: number; name: string; label: string; latitude: number; longitude: number }>>([]);
  const [tripRoute, setTripRoute] = useState<TripRoute | null>(null);
  const [riderLocation, setRiderLocation] = useState<RiderLocation | null>(null);
  const [destination, setDestination] = useState<Coordinates | null>(null);
  const [destinationName, setDestinationName] = useState('');
  const [destinationSearch, setDestinationSearch] = useState('');
  const [pickupNote, setPickupNote] = useState('');
  const [packageCategory, setPackageCategory] = useState<'food' | 'groceries' | 'documents' | 'electronics' | 'other'>('food');
  const [packageDescription, setPackageDescription] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [placeResults, setPlaceResults] = useState<PlaceResult[]>([]);
  const [placeSearchError, setPlaceSearchError] = useState<string | null>(null);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [estimateState, setEstimateState] = useState<EstimateState | null>(null);
  const [estimateError, setEstimateError] = useState<EstimateError | null>(null);
  const [estimateAttempt, setEstimateAttempt] = useState(0);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const activeTripId = activeTrip?.id;
  
  const defaultLat = location?.coords.latitude ?? 5.1053;
  const defaultLng = location?.coords.longitude ?? -1.2466;
  const pickup = { lat: defaultLat, lng: defaultLng };
  const estimateKey = destination ? getEstimateKey(pickup, destination, serviceMode) : null;
  const estimate = estimateKey && estimateState?.key === estimateKey ? estimateState.data : null;
  const currentEstimateError = estimateKey && estimateError?.key === estimateKey
    ? estimateError.message
    : null;
  const isEstimating = !!destination && !estimate && !currentEstimateError;

  useEffect(() => {
    searchingTripIdRef.current = searchingTripId;
  }, [searchingTripId]);

  useEffect(() => {
    apiClient.get<{
      settings: {
        default_service_type: 'ride' | 'delivery';
        payment_method: 'cash' | 'wallet' | 'mobile_money';
      };
    }>('/settings')
      .then(({ data }) => {
        setServiceMode(data.settings.default_service_type || 'ride');
        setPaymentMethod(data.settings.payment_method || 'cash');
      })
      .catch(() => undefined);

    apiClient.get<{ saved_places: Array<{ id: number; name: string; label: string; latitude: number; longitude: number }> }>('/passenger/saved-places')
      .then(({ data }) => {
        setSavedPlaces(data.saved_places || []);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!user) return;

    // Listen to the private passenger channel for trip updates from drivers
    const channel = echo.private(`passenger.${user.id}`)
      .error((error: unknown) => {
        console.error('Could not subscribe to passenger trip updates:', error);
      })
      .listen('.TripAccepted', (event: TripEvent) => {
        console.log('A driver accepted the trip!', event);
        if (event.trip.status !== 'accepted' || event.trip.rider_id === null) return;
        setActiveTrip({
          id: event.trip.id,
          status: 'accepted',
          rider_id: event.trip.rider_id,
          rider_name: event.trip.rider_name,
          rider_phone: event.trip.rider_phone,
          payment_method: event.trip.payment_method,
          service_type: event.trip.service_type,
          recipient_name: event.trip.recipient_name,
          recipient_phone: event.trip.recipient_phone,
          delivery_pin: event.trip.delivery_pin,
        });
        setIsSearching(false);
        setSearchingTripId(null);
        setSearchNotice(null);
        toast.success('A driver has accepted your request and is on the way!');
      })
      .listen('.TripStatusUpdated', (event: TripEvent) => {
        if (event.trip.status === 'cancelled') {
          if (event.trip.id === searchingTripIdRef.current) {
            setIsSearching(false);
            setSearchingTripId(null);
            setTripRoute(null);
            setRequestError(event.trip.message || 'No riders accepted. Please try again.');
          } else {
            setActiveTrip((currentTrip) => {
              if (!currentTrip || currentTrip.id !== event.trip.id) return currentTrip;
              toast.warning(event.trip.message || 'This trip was cancelled.');
              setTripRoute(null);
              return null;
            });
          }
          return;
        }

        setActiveTrip((currentTrip) => {
          if (!currentTrip || currentTrip.id !== event.trip.id) return currentTrip;
          if (event.trip.status === 'completed') return null;
          if (
            event.trip.status === 'accepted'
            || event.trip.status === 'arrived'
            || event.trip.status === 'started'
          ) {
            if (event.trip.rider_id === null) return currentTrip;
            return {
              id: event.trip.id,
              status: event.trip.status,
              rider_id: event.trip.rider_id,
              rider_name: event.trip.rider_name || currentTrip.rider_name,
              rider_phone: event.trip.rider_phone || currentTrip.rider_phone,
              payment_method: event.trip.payment_method || currentTrip.payment_method,
              service_type: event.trip.service_type || currentTrip.service_type,
              recipient_name: event.trip.recipient_name ?? currentTrip.recipient_name,
              recipient_phone: event.trip.recipient_phone ?? currentTrip.recipient_phone,
              delivery_pin: event.trip.delivery_pin ?? currentTrip.delivery_pin,
            };
          }
          return currentTrip;
        });

        if (event.trip.status === 'completed') {
          setSearchingTripId(null);
          setTripRoute(null);
          setDestination(null);
          setDestinationName('');
          setDestinationSearch('');
          setPickupNote('');
          setPackageDescription('');
          setRecipientName('');
          setRecipientPhone('');
          setDeliveryInstructions('');
          toast.success('Trip completed! You can rate your ride and view receipt in Trip History.');
        }
      });

    return () => {
      channel.stopListening('.TripAccepted');
      channel.stopListening('.TripStatusUpdated');
      echo.leave(`passenger.${user.id}`);
    };
  }, [toast, user]);

  useEffect(() => {
    if (!user) return;

    const controller = new AbortController();
    let requestInFlight = false;

    const restoreCurrentTrip = async () => {
      if (requestInFlight || controller.signal.aborted) return;
      requestInFlight = true;

      try {
        const { data } = await apiClient.get<{ trip: RestoredTrip | null }>('/trips/current', {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        if (!data.trip) {
          setActiveTrip(null);
          setIsSearching(false);
          setSearchingTripId(null);
          setTripRoute(null);
          setRestoreError(null);
          return;
        }

        const trip = data.trip;
        const pickupLat = Number(trip.pickup_latitude);
        const pickupLng = Number(trip.pickup_longitude);
        const destinationLat = Number(trip.destination_latitude);
        const destinationLng = Number(trip.destination_longitude);

        if (
          !Number.isFinite(pickupLat)
          || !Number.isFinite(pickupLng)
          || !Number.isFinite(destinationLat)
          || !Number.isFinite(destinationLng)
        ) {
          throw new Error('The current trip response contains invalid coordinates.');
        }

        setTripRoute({
          id: trip.id,
          pickup: { lat: pickupLat, lng: pickupLng },
          pickupLabel: trip.pickup_location || 'Pickup location',
          pickupNote: trip.landmark_note,
          destination: { lat: destinationLat, lng: destinationLng },
          destinationLabel: trip.destination_location || 'Destination',
          estimatedFare: Number(trip.estimated_fare),
          paymentMethod: trip.payment_method,
          routeGeometry: trip.route_geometry,
        });

        if (trip.status === 'searching') {
          setActiveTrip(null);
          setSearchingTripId(trip.id);
          setIsSearching(true);
        } else {
          const riderId = trip.rider_id;
          if (riderId === null) {
            throw new Error('The active trip response is missing its assigned rider.');
          }
          setSearchingTripId(null);
          setIsSearching(false);
          setActiveTrip((current) => {
            if (
              current?.id === trip.id
              && current.status === trip.status
              && current.rider_phone === trip.rider?.phone
              && current.delivery_pin === trip.delivery_pin
              && current.service_type === trip.service_type
            ) return current;
            if (
              trip.status === 'accepted'
              || trip.status === 'arrived'
              || trip.status === 'started'
            ) {
              return {
                id: trip.id,
                status: trip.status,
                rider_id: riderId,
                rider_name: trip.rider?.name,
                rider_phone: trip.rider?.phone,
                payment_method: trip.payment_method,
                service_type: trip.service_type,
                recipient_name: trip.recipient_name,
                recipient_phone: trip.recipient_phone,
                delivery_pin: trip.delivery_pin,
              };
            }
            return current;
          });
        }

        setRestoreError(null);
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        console.error('Could not restore the current passenger trip:', error);
        setRestoreError('Could not refresh your current trip. Check your connection and try again.');
      } finally {
        requestInFlight = false;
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
  }, [activeTripId, searchingTripId, user]);


  useEffect(() => {
    if (!activeTripId) return;

    const channel = echo.private(`trip.${activeTripId}`)
      .error((error: unknown) => {
        console.error('Could not subscribe to rider location updates:', error);
      })
      .listen('.RiderLocationUpdated', (event: RiderLocationEvent) => {
        if (event.trip_id === activeTripId) {
          setRiderLocation({ trip_id: event.trip_id, lat: event.lat, lng: event.lng });
        }
      });

    return () => {
      channel.stopListening('.RiderLocationUpdated');
      echo.leave(`trip.${activeTripId}`);
    };
  }, [activeTripId]);

  useEffect(() => {
    const query = destinationSearch.trim();
    if (query.length < 3 || query === lastPlaceQueryRef.current) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      lastPlaceQueryRef.current = query;
      setIsSearchingPlaces(true);
      setPlaceSearchError(null);
      apiClient.get<{ results: PlaceResult[] }>('/trips/places', {
        params: { q: query },
        signal: controller.signal,
      })
        .then(({ data }) => {
          setPlaceResults(data.results);
          if (data.results && data.results.length > 0) {
            const topMatch = data.results[0];
            setDestination({ lat: topMatch.latitude, lng: topMatch.longitude });
            setDestinationName(topMatch.label);
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          const message = axios.isAxiosError<{ message?: string }>(error)
            ? error.response?.data?.message
            : undefined;
          setPlaceResults([]);
          setPlaceSearchError(message || 'Could not search places. Please try again.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsSearchingPlaces(false);
        });
    }, 600);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [destinationSearch]);

  useEffect(() => {
    if (activeTrip || !destination || !estimateKey) return;

    const controller = new AbortController();

    apiClient.post<TripEstimate>('/trips/estimate', {
      pickup_lat: pickup.lat,
      pickup_lng: pickup.lng,
      destination_lat: destination.lat,
      destination_lng: destination.lng,
      service_type: serviceMode,
    }, { signal: controller.signal })
      .then((response) => {
        setEstimateState({ key: estimateKey, data: response.data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message
          : undefined;
        setEstimateError({
          key: estimateKey,
          message: message || 'Could not calculate the fare estimate. Please try choosing the destination again.',
        });
      });

    return () => controller.abort();
  }, [activeTrip, defaultLat, defaultLng, destination, estimateAttempt, estimateKey, pickup.lat, pickup.lng, serviceMode]);

  const handleDestinationSelect = (coordinates: Coordinates) => {
    setDestination(coordinates);
    setDestinationName('');
    setDestinationSearch('');
    setPlaceResults([]);
    setPlaceSearchError(null);
    setIsSearchingPlaces(false);
    setRequestError(null);
  };

  const handlePlaceSelect = (place: PlaceResult) => {
    lastPlaceQueryRef.current = place.label;
    setDestination({ lat: place.latitude, lng: place.longitude });
    setDestinationName(place.label);
    setDestinationSearch(place.label);
    setPlaceResults([]);
    setPlaceSearchError(null);
    setIsSearchingPlaces(false);
    setRequestError(null);
  };

  const handleRequestRide = async () => {
    if (!destination) {
      setRequestError('Tap the map to choose your destination first.');
      return;
    }
    if (currentEstimateError) {
      setEstimateAttempt((attempt) => attempt + 1);
      return;
    }
    if (!estimate) {
      setRequestError('Wait for the fare estimate before requesting your ride.');
      return;
    }
    if (serviceMode === 'delivery') {
      if (!packageDescription.trim()) {
        setRequestError('Enter a short description of the package.');
        return;
      }
      if (!recipientName.trim() || !recipientPhone.trim()) {
        setRequestError('Enter the recipient’s name and phone number.');
        return;
      }
    }
    setRequestError(null);
    setShowBookingReview(true);
  };

  const confirmRequestRide = async () => {
    if (!destination || !estimate) {
      setShowBookingReview(false);
      setRequestError('Choose a destination and wait for its fare estimate before requesting a ride.');
      return;
    }

    setIsRequesting(true);
    setRequestError(null);
    setSearchNotice(null);
    try {
      const tripDestination = { ...destination };
      const tripEstimate = estimate;
      const tripDestinationLabel = destinationName.trim() || 'Map pin destination';
      const tripPickup = { ...pickup };
      const tripPickupLabel = location ? 'Current GPS Location' : 'Cape Coast (Web Fallback)';
      const response = await apiClient.post<{
        id: number;
        status: string;
        estimated_fare?: number | string;
        route_geometry: RouteCoordinate[];
        payment_method: 'cash' | 'wallet' | 'mobile_money';
      }>('/trips', {
        pickup_lat: tripPickup.lat,
        pickup_lng: tripPickup.lng,
        pickup_location: tripPickupLabel,
        landmark_note: pickupNote.trim() || null,
        destination_lat: tripDestination.lat,
        destination_lng: tripDestination.lng,
        destination_location: tripDestinationLabel,
        payment_method: paymentMethod,
        service_type: serviceMode,
        package_category: serviceMode === 'delivery' ? packageCategory : null,
        package_description: serviceMode === 'delivery' ? packageDescription.trim() || null : null,
        recipient_name: serviceMode === 'delivery' ? recipientName.trim() || null : null,
        recipient_phone: serviceMode === 'delivery' ? recipientPhone.trim() || null : null,
        delivery_instructions: serviceMode === 'delivery' ? deliveryInstructions.trim() || null : null,
      });
      
      setSearchingTripId(response.data.id);
      setTripRoute({
        id: response.data.id,
        pickup: tripPickup,
        pickupLabel: tripPickupLabel,
        pickupNote: pickupNote.trim() || null,
        destination: tripDestination,
        destinationLabel: tripDestinationLabel,
        estimatedFare: Number(response.data.estimated_fare ?? tripEstimate.estimated_fare),
        paymentMethod: response.data.payment_method || paymentMethod,
        routeGeometry: response.data.route_geometry,
      });
      setIsSearching(true);
      setShowBookingReview(false);
    } catch (error: unknown) {
      const responseData = axios.isAxiosError<{
        message?: string;
        errors?: Record<string, string[]>;
      }>(error) ? error.response?.data : undefined;
      const validationMessage = responseData?.errors
        ? Object.values(responseData.errors).flat()[0]
        : undefined;
      setRequestError(
        validationMessage
        || responseData?.message
        || 'Could not request a Keke. Check your connection and try again.',
      );
      setIsSearching(false);
    } finally {
      setIsRequesting(false);
    }
  };

  const handleCancelRide = async () => {
    if (!searchingTripId || isCancelling) return;

    setIsCancelling(true);
    setRequestError(null);
    try {
      await apiClient.post(`/trips/${searchingTripId}/cancel`);
      setIsSearching(false);
      setSearchingTripId(null);
      setTripRoute(null);
      setSearchNotice('Ride request cancelled.');
    } catch (error: unknown) {
      const responseData = axios.isAxiosError<{
        message?: string;
        errors?: Record<string, string[]>;
      }>(error) ? error.response?.data : undefined;
      const validationMessage = responseData?.errors
        ? Object.values(responseData.errors).flat()[0]
        : undefined;
      setRequestError(
        validationMessage || responseData?.message || 'Could not cancel this ride request.',
      );
    } finally {
      setIsCancelling(false);
    }
  };

  const mapDestination = activeTrip && tripRoute?.id === activeTrip.id
    ? tripRoute.destination
    : destination;
  const routeCoordinates = activeTrip && tripRoute?.id === activeTrip.id
    ? tripRoute.routeGeometry
    : estimate?.route_geometry;

  return (
    <div className="dashboard-shell passenger-dashboard relative h-screen w-full flex flex-col">
      <LocationDisclosureModal onConsent={() => void getCurrentLocation()} />
      <div className="absolute top-0 w-full z-[1000] p-4 pt-[calc(env(safe-area-inset-top)+1rem)] bg-gradient-to-b from-white/95 to-transparent pointer-events-none">
        <div className="dashboard-topbar flex justify-between items-center bg-white/95 backdrop-blur-xl p-3 rounded-2xl shadow-lg shadow-slate-900/10 border border-white/80 pointer-events-auto">
          <div className="flex items-center space-x-3">
            <AccountAvatar
              name={user?.name}
              phone={user?.phone}
              avatarUrl={user?.avatar_url}
              onChanged={updateAvatar}
              passenger
            />
            <div>
              <p className="text-sm font-bold tracking-tight text-slate-900">Passenger</p>
              <p className="text-xs text-gray-500">
                {activeTrip ? 'Trip in progress' : isSearching ? 'Searching...' : 'Ready to ride'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <TripHistory />
            <SettingsMenu role="passenger" />
          </div>
        </div>
      </div>

      <div className="flex-grow z-0">
        <AppGoogleMap
          center={{ lat: defaultLat, lng: defaultLng }}
          zoom={16}
          flyTo={destination}
          onMapClick={!activeTrip && !isSearching && !isRequesting ? handleDestinationSelect : undefined}
          markers={[
            { id: "user-pickup", position: { lat: defaultLat, lng: defaultLng }, title: "Your Location" },
            ...(mapDestination ? [{ id: "destination", position: mapDestination, title: (activeTrip && tripRoute?.id === activeTrip.id ? tripRoute.destinationLabel : destinationName.trim()) || "Destination" }] : []),
            ...(activeTrip && riderLocation?.trip_id === activeTrip.id ? [{ id: "rider", position: { lat: riderLocation.lat, lng: riderLocation.lng }, title: "Your Keke" }] : [])
          ]}
          routeCoordinates={routeCoordinates ? routeCoordinates.map(([lng, lat]) => [lat, lng] as [number, number]) : []}
          routeColor="#F59E0B"
        />
      </div>

      <div className="absolute bottom-0 w-full z-[1000] p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pointer-events-none transition-all duration-300 ease-out">
        <div className={`dashboard-sheet bg-white/95 backdrop-blur-xl rounded-3xl shadow-2xl shadow-slate-900/20 border border-white/90 pointer-events-auto transition-all duration-300 flex flex-col ${
          sheetSnap === 'collapsed'
            ? 'max-h-[140px] p-4'
            : sheetSnap === 'expanded'
            ? 'max-h-[85vh] p-6'
            : 'max-h-[58vh] p-6'
        } overflow-y-auto`}>
          {/* Draggable Drawer Handle & Snap Toggle */}
          <div 
            onClick={() => {
              setSheetSnap(current => current === 'collapsed' ? 'medium' : current === 'medium' ? 'expanded' : 'collapsed');
            }}
            className="w-full flex justify-center py-1 mb-2 cursor-pointer touch-none"
          >
            <div className="w-12 h-1.5 rounded-full bg-slate-300 hover:bg-amber-400 transition-colors" />
          </div>

          {locationError && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-600">
              <span>{locationError}</span>
              <button
                type="button"
                onClick={() => void getCurrentLocation()}
                className="shrink-0 font-bold underline text-red-700"
              >
                Retry GPS
              </button>
            </div>
          )}

          {!activeTrip && !isSearching && (
            <div className="mb-4 grid grid-cols-2 rounded-xl bg-slate-100 p-1">
              <button type="button" onClick={() => setServiceMode('ride')} className={`rounded-lg py-2.5 text-sm font-bold transition ${serviceMode === 'ride' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500'}`}>Ride</button>
              <button type="button" onClick={() => setServiceMode('delivery')} className={`rounded-lg py-2.5 text-sm font-bold transition ${serviceMode === 'delivery' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-500'}`}>Delivery</button>
            </div>
          )}
          
          <h3 className="text-lg font-bold text-gray-900 mb-1">
            {activeTrip
              ? activeTrip.status === 'arrived'
                ? 'Your driver has arrived'
                : activeTrip.status === 'started'
                  ? 'Trip in progress'
                  : 'Driver Assigned'
              : isSearching ? 'Finding your Keke...' : 'Where to?'}
          </h3>
          <p className="text-sm text-gray-500 mb-4">
            {activeTrip
              ? activeTrip.status === 'arrived'
                ? 'Your Keke is waiting at the pickup point.'
                : activeTrip.status === 'started'
                  ? 'Your ride has started. Pay the fare in cash at your destination.'
                  : 'Your Keke is en route.'
              : isSearching ? 'Broadcasting to nearby drivers.' : 'Request a Keke to your current location'}
          </p>

          {/* Mobile Money Recipient Card */}
          {activeTrip && (activeTrip.payment_method === 'mobile_money' || tripRoute?.paymentMethod === 'mobile_money') && (
            <div className="mb-4 rounded-2xl bg-amber-500 border border-amber-600 p-4 text-slate-950 shadow-lg shadow-amber-500/20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-slate-950 text-amber-400 text-xs font-black">₵</span>
                  <div>
                    <p className="text-xs font-black uppercase tracking-wider text-slate-950">Mobile Money Payment</p>
                    <p className="text-[11px] font-semibold text-slate-900/80">Send fare to driver partner</p>
                  </div>
                </div>
                <span className="rounded-full bg-slate-950 px-2.5 py-0.5 text-[10px] font-black text-amber-400">MoMo Recipient</span>
              </div>
              <div className="mt-3 rounded-xl bg-slate-950/10 p-3 border border-slate-950/10 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-800">Driver Recipient Number</p>
                  <p className="text-base font-black tracking-wider text-slate-950 font-mono">
                    {activeTrip.rider_phone || 'Driver contact assigned upon arrival'}
                  </p>
                  {activeTrip.rider_name && (
                    <p className="text-[11px] font-medium text-slate-800">Account Name: {activeTrip.rider_name}</p>
                  )}
                </div>
                {activeTrip.rider_phone && (
                  <a
                    href={`tel:${activeTrip.rider_phone}`}
                    className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-black text-amber-400 shadow active:scale-95 transition-all"
                  >
                    Call / Dial
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Delivery Recipient Contact Card for Deliveries */}
          {activeTrip && activeTrip.service_type === 'delivery' && activeTrip.recipient_phone && (
            <div className="mb-4 rounded-2xl bg-slate-900 border border-slate-800 p-4 text-white shadow-lg">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-400 text-slate-950 text-xs font-black">📦</span>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-400">Delivery Recipient</p>
                    <p className="text-sm font-black text-white">{activeTrip.recipient_name || 'Designated Receiver'}</p>
                  </div>
                </div>
                <a
                  href={`tel:${activeTrip.recipient_phone}`}
                  className="rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-black text-slate-950 hover:bg-amber-300"
                >
                  Call Recipient
                </a>
              </div>
              <p className="mt-2 text-xs text-slate-300 font-mono">Phone: {activeTrip.recipient_phone}</p>
            </div>
          )}

          {/* Verification OTP Display for Passenger or Delivery PIN */}
          {activeTrip && (
            <div className="mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">
                  {activeTrip.service_type === 'delivery' ? 'Delivery Handover PIN' : 'Ride PIN Code'}
                </p>
                <p className="text-xs text-amber-900/80 font-medium">
                  {activeTrip.service_type === 'delivery'
                    ? 'Give this code to recipient to confirm delivery completion:'
                    : 'Give this 4-digit code to your driver upon pickup:'}
                </p>
              </div>
              <div className="px-3.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-black text-lg tracking-widest shadow-sm">
                {activeTrip.delivery_pin || String(((activeTrip.id * 137 + 1000) % 9000) + 1000)}
              </div>
            </div>
          )}

          {activeTrip && user && (
            <>
              <TripSafety
                userId={user.id}
                tripId={activeTrip.id}
                status={activeTrip.status}
                pickup={tripRoute?.id === activeTrip.id ? tripRoute.pickup : pickup}
                pickupLabel={tripRoute?.id === activeTrip.id ? tripRoute.pickupLabel : (location ? 'Current GPS Location' : 'Cape Coast')}
                pickupNote={tripRoute?.id === activeTrip.id ? tripRoute.pickupNote : (pickupNote.trim() || null)}
                destination={tripRoute?.id === activeTrip.id ? tripRoute.destination : (destination || pickup)}
                destinationLabel={tripRoute?.id === activeTrip.id ? tripRoute.destinationLabel : (destinationName.trim() || 'Destination')}
                estimatedFare={tripRoute?.id === activeTrip.id ? tripRoute.estimatedFare : (estimate?.estimated_fare ?? 0)}
                paymentMethod={activeTrip.payment_method || paymentMethod}
                passengerLocation={location ? { lat: location.coords.latitude, lng: location.coords.longitude } : null}
                riderLocation={riderLocation?.trip_id === activeTrip.id ? { lat: riderLocation.lat, lng: riderLocation.lng } : null}
              />
              <ReportTripIssue tripId={activeTrip.id} />
            </>
          )}

          {!activeTrip && !isSearching && (
            <div className="mb-4 space-y-3">
              {savedPlaces.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {savedPlaces.map((place) => (
                    <button
                      key={place.id}
                      type="button"
                      onClick={() => handlePlaceSelect({
                        label: place.label,
                        latitude: Number(place.latitude),
                        longitude: Number(place.longitude),
                      })}
                      className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      ★ {place.name}
                    </button>
                  ))}
                </div>
              )}
              <label className="block text-sm font-medium text-gray-700" htmlFor="destination-search">
                Search for a destination
              </label>
              <input
                id="destination-search"
                type="text"
                maxLength={120}
                value={destinationSearch}
                onChange={(event) => {
                  setDestinationSearch(event.target.value);
                  setDestination(null);
                  setDestinationName('');
                  setPlaceResults([]);
                  setPlaceSearchError(null);
                  setIsSearchingPlaces(false);
                  setRequestError(null);
                }}
                placeholder="Search an address or place"
                autoComplete="off"
                className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand focus:outline-none"
              />
              {isSearchingPlaces && <p className="text-xs text-gray-500">Searching places...</p>}
              {placeSearchError && <p className="text-xs text-red-600" role="alert">{placeSearchError}</p>}
              {placeResults.length > 0 && (
                <ul className="max-h-40 overflow-y-auto rounded-xl border border-gray-200 divide-y divide-gray-100">
                  {placeResults.map((place) => (
                    <li key={`${place.latitude}-${place.longitude}-${place.label}`}>
                      <button
                        type="button"
                        onClick={() => handlePlaceSelect(place)}
                        className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-amber-50"
                      >
                        {place.label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-gray-500">
                {destination
                  ? `${destinationName || 'Map pin destination'} selected and pinned on map.`
                  : 'Type a destination above to automatically locate and pin it on the map.'}
              </p>
              <label className="block text-sm font-medium text-gray-700" htmlFor="pickup-note">
                Pickup instructions <span className="font-normal text-gray-500">(optional)</span>
                <input
                  id="pickup-note"
                  type="text"
                  maxLength={255}
                  value={pickupNote}
                  onChange={(event) => setPickupNote(event.target.value)}
                  placeholder="e.g. Wait by the pharmacy entrance"
                  className="mt-1.5 w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand focus:outline-none"
                />
              </label>

              {/* Delivery Specific Package & Recipient Fields */}
              {serviceMode === 'delivery' && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      Package Category
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['food', 'groceries', 'documents', 'electronics', 'other'] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setPackageCategory(cat)}
                          className={`py-2 px-2.5 rounded-xl text-xs font-bold capitalize transition-all border ${
                            packageCategory === cat
                              ? 'bg-amber-400 border-amber-500 text-slate-950 shadow-sm'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Package Item Description
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={packageDescription}
                      onChange={(e) => setPackageDescription(e.target.value)}
                      placeholder="e.g. 2 boxes of medicines, parcel in black bag"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Recipient Name
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={recipientName}
                        onChange={(e) => setRecipientName(e.target.value)}
                        placeholder="Receiver's name"
                        className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Recipient Phone
                      </label>
                      <input
                        type="tel"
                        maxLength={20}
                        value={recipientPhone}
                        onChange={(e) => setRecipientPhone(e.target.value)}
                        placeholder="e.g. 0551234567"
                        className="w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm focus:border-brand focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Delivery Instructions for Driver
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      value={deliveryInstructions}
                      onChange={(e) => setDeliveryInstructions(e.target.value)}
                      placeholder="e.g. Call recipient upon arrival, leave with security"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
                    />
                  </div>
                </div>
              )}
              {isEstimating && <p className="text-sm text-gray-500">Calculating estimate...</p>}
              {currentEstimateError && (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm text-red-600">{currentEstimateError}</p>
                  <button
                    type="button"
                    onClick={() => setEstimateAttempt((attempt) => attempt + 1)}
                    className="shrink-0 text-sm font-semibold text-amber-700 underline"
                  >
                    Retry
                  </button>
                </div>
              )}
              {estimate && (
                <div className="rounded-xl bg-amber-50 p-3 text-sm text-gray-700">
                  <p className="font-semibold">
                    Approx. {estimate.estimated_distance_km.toFixed(2)} km · estimated fare ₵{estimate.estimated_fare.toFixed(2)}
                  </p>
                  <p className="mt-1 text-xs text-gray-600">About {estimate.duration_minutes.toFixed(0)} minutes by road</p>
                  <p className="mt-1 text-xs text-gray-500">{estimate.estimate_note}</p>
                  <p className="mt-1 text-xs text-gray-600">
                    Payment method: <strong>{PAYMENT_LABELS[paymentMethod]}</strong>
                  </p>
                </div>
              )}
            </div>
          )}

          {requestError && (
            <p className="mb-3 text-sm text-red-600" role="alert">
              {requestError}
            </p>
          )}
          {restoreError && (
            <p className="mb-3 text-sm text-red-600" role="alert">{restoreError}</p>
          )}
          {searchNotice && <p className="mb-3 text-sm text-gray-600">{searchNotice}</p>}
          
          <button
            onClick={handleRequestRide}
            disabled={isRequesting || isSearching || !!activeTrip || !destination || isEstimating || (!estimate && !currentEstimateError)}
            className="w-full bg-brand text-slate-950 font-bold py-4 rounded-xl shadow-md shadow-amber-500/20 hover:bg-amber-400 active:scale-[0.99] transition-all disabled:opacity-70 flex justify-center items-center"
          >
            {isRequesting ? (
              <div className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full"></div>
            ) : activeTrip ? (
              serviceMode === 'delivery' ? 'Delivery In Progress' : 'Trip Active'
            ) : isSearching ? (
              serviceMode === 'delivery' ? 'Finding Delivery Driver...' : 'Searching...'
            ) : !destination ? (
              'Choose drop-off location on map'
            ) : isEstimating ? (
              'Calculating fare...'
            ) : currentEstimateError ? (
              'Retry fare estimate'
            ) : (
              serviceMode === 'delivery' ? 'Review delivery details' : 'Review ride details'
            )}
          </button>
          {!activeTrip && !isSearching && (
            <p className="mt-2 text-center text-xs text-gray-500">
              You can cancel while searching, before a rider accepts. After acceptance, cancellation is not available in the app.
            </p>
          )}
          {isSearching && (
            <>
              <p className="mt-2 text-xs text-gray-500">
                Cancellation is available while we search, until a rider accepts your request.
              </p>
              <button
                type="button"
                onClick={handleCancelRide}
                disabled={isCancelling}
                className="mt-3 w-full rounded-xl border border-gray-200 py-3 text-sm font-semibold text-gray-700 disabled:opacity-60"
              >
                {isCancelling ? 'Cancelling...' : 'Cancel ride request'}
              </button>
            </>
          )}
        </div>
      </div>
      {showBookingReview && estimate && destination && (
        <div className="fixed inset-0 z-[4000] flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-review-title"
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
          >
            <h2 id="booking-review-title" className="text-xl font-bold text-gray-900">
              {serviceMode === 'delivery' ? 'Review your delivery' : 'Review your ride'}
            </h2>
            <div className="mt-4 space-y-3 rounded-2xl bg-gray-50 p-4 text-sm">
              <p><span className="font-semibold">Pickup:</span> {location ? 'Your current location' : 'Cape Coast fallback location'}</p>
              {pickupNote.trim() && <p><span className="font-semibold">Pickup instructions:</span> {pickupNote.trim()}</p>}
              <p><span className="font-semibold">Destination:</span> {destinationName.trim() || 'Map pin destination'}</p>
              {serviceMode === 'delivery' && (
                <>
                  <p><span className="font-semibold">Package:</span> {packageCategory} — {packageDescription.trim()}</p>
                  <p><span className="font-semibold">Recipient:</span> {recipientName.trim()} ({recipientPhone.trim()})</p>
                </>
              )}
              <p><span className="font-semibold">Distance:</span> approx. {estimate.estimated_distance_km.toFixed(2)} km</p>
              <p><span className="font-semibold">Estimated fare:</span> ₵{estimate.estimated_fare.toFixed(2)}</p>
              <div>
                <label htmlFor="review-payment-method" className="font-semibold block mb-1">Payment method:</label>
                <select
                  id="review-payment-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'wallet' | 'mobile_money')}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-900"
                >
                  <option value="cash">Cash</option>
                  <option value="wallet">Keke Wallet</option>
                  <option value="mobile_money">Mobile Money</option>
                </select>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-gray-600">
              Fare and travel time are estimates. You may cancel while the app is searching for a rider. Once a rider accepts, cancellation is not available in the app.
            </p>
            {requestError && <p className="mt-3 text-sm text-red-600" role="alert">{requestError}</p>}
            <button
              type="button"
              onClick={() => void confirmRequestRide()}
              disabled={isRequesting}
              className="mt-5 w-full rounded-xl bg-brand px-4 py-3.5 font-bold text-slate-950 shadow-sm transition hover:bg-amber-400 disabled:opacity-60"
            >
              {isRequesting ? 'Requesting…' : 'Confirm and find a rider'}
            </button>
            <button
              type="button"
              onClick={() => setShowBookingReview(false)}
              disabled={isRequesting}
              className="mt-2 w-full rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-700 disabled:opacity-60"
            >
              Go back
            </button>
          </section>
        </div>
      )}
    </div>
  );
};

export default PassengerHome;