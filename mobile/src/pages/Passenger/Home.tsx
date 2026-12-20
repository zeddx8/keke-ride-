import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { AppGoogleMap } from '../../components/AppGoogleMap';
import { useAuth } from '../../context/AuthContext';
import { useLocation } from '../../hooks/useLocation';
import apiClient from '../../api/client';
import echo from '../../api/echo';
import ReportTripIssue from '../../components/ReportTripIssue';
import SettingsMenu, { type PassengerPanel } from '../../components/SettingsMenu';
import TripSafety from '../../components/TripSafety';
import { LocationDisclosureModal } from '../../components/LocationDisclosureModal';
import { useToast } from '../../context/ToastContext';

interface AcceptedTrip {
  id: number;
  status: 'accepted' | 'arrived' | 'started' | 'completed';
  rider_id: number;
  rider_name?: string | null;
  rider_phone?: string | null;
  payment_method?: string;
  payment_status?: 'pending' | 'collected';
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
  payment_status?: 'pending' | 'collected';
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
  const { user } = useAuth();
  const toast = useToast();
  const [navScreen, setNavScreen] = useState<'map' | 'select_routes' | 'pick_on_map'>('map');
  const [pickTarget, setPickTarget] = useState<'pickup' | 'destination'>('destination');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerPanel, setDrawerPanel] = useState<PassengerPanel | null>(null);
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
  const destinationInputRef = useRef<HTMLInputElement>(null);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [activeTrip, setActiveTrip] = useState<AcceptedTrip | null>(null);
  const { location, error: locationError, getCurrentLocation } = useLocation(!!activeTrip);
  const [savedPlaces, setSavedPlaces] = useState<Array<{ id: number; name: string; label: string; latitude: number; longitude: number }>>([]);
  const [tripRoute, setTripRoute] = useState<TripRoute | null>(null);
  const [riderLocation, setRiderLocation] = useState<RiderLocation | null>(null);
  const [customPickup, setCustomPickup] = useState<Coordinates | null>(null);
  const [pickupLabel, setPickupLabel] = useState('Current GPS Location');
  const [isResolvingPickup, setIsResolvingPickup] = useState(false);
  const [mapPickerCenter, setMapPickerCenter] = useState<Coordinates | null>(null);
  const [mapPickerLabel, setMapPickerLabel] = useState('Move map to select location');
  const [isResolvingMapPicker, setIsResolvingMapPicker] = useState(false);
  const [mapFlyTo, setMapFlyTo] = useState<Coordinates | null>(null);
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
  const [tripPaystackRef, setTripPaystackRef] = useState<string | null>(null);
  const [tripPaystackUrl, setTripPaystackUrl] = useState<string | null>(null);
  const [tripPaystackLoading, setTripPaystackLoading] = useState(false);
  const activeTripId = activeTrip?.id;
  
  const defaultLat = location?.coords.latitude ?? 5.1053;
  const defaultLng = location?.coords.longitude ?? -1.2466;
  const pickup = customPickup ?? { lat: defaultLat, lng: defaultLng };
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
    const handlePopState = () => {
      setNavScreen((current) => {
        if (current === 'pick_on_map') return 'select_routes';
        if (current === 'select_routes') return 'map';
        return current;
      });
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (navScreen === 'select_routes') {
      const timer = window.setTimeout(() => {
        destinationInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [navScreen]);

  const resolveAddressLabel = (coords: Coordinates, fallback: string, onResolved: (label: string) => void) => {
    if (typeof window !== 'undefined' && window.google?.maps?.Geocoder) {
      const geocoder = new window.google.maps.Geocoder();
      geocoder.geocode({ location: coords }, (results, status) => {
        if (status === 'OK' && results && results[0]?.formatted_address) {
          onResolved(results[0].formatted_address);
        } else {
          onResolved(fallback);
        }
      });
      return;
    }
    onResolved(fallback);
  };

  useEffect(() => {
    if (!location || customPickup) return;
    resolveAddressLabel(
      { lat: location.coords.latitude, lng: location.coords.longitude },
      'Current GPS Location',
      (label) => setPickupLabel(label),
    );
  }, [location, customPickup]);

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
                payment_status: trip.payment_status,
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

  const openSelectRoutes = () => {
    window.history.pushState({ kekeNav: 'select_routes' }, '', window.location.pathname);
    setNavScreen('select_routes');
  };

  const openMapPicker = (target: 'pickup' | 'destination') => {
    setPickTarget(target);
    const initialCenter = target === 'pickup' ? pickup : (destination ?? pickup);
    setMapPickerCenter(initialCenter);
    setMapPickerLabel(target === 'pickup' ? pickupLabel : (destinationName || 'Move map to select location'));
    window.history.pushState({ kekeNav: 'pick_on_map' }, '', window.location.pathname);
    setNavScreen('pick_on_map');
  };

  const handleRecenterMap = () => {
    setCustomPickup(null);
    void getCurrentLocation();
    setMapFlyTo({ lat: defaultLat, lng: defaultLng });
  };

  const handleDestinationSelect = (coordinates: Coordinates) => {
    setDestination(coordinates);
    setDestinationName('');
    setDestinationSearch('');
    setPlaceResults([]);
    setPlaceSearchError(null);
    setIsSearchingPlaces(false);
    setRequestError(null);
    setMapFlyTo(coordinates);
  };

  const handlePlaceSelect = (place: PlaceResult) => {
    lastPlaceQueryRef.current = place.label;
    const coords = { lat: place.latitude, lng: place.longitude };
    setDestination(coords);
    setDestinationName(place.label);
    setDestinationSearch(place.label);
    setPlaceResults([]);
    setPlaceSearchError(null);
    setIsSearchingPlaces(false);
    setRequestError(null);
    setMapFlyTo(coords);
    setNavScreen('map');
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
      const tripPickupLabel = pickupLabel || (location ? 'Current GPS Location' : 'Cape Coast (Web Fallback)');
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

  const startTripPaystackPayment = async () => {
    if (!activeTrip) return;
    setTripPaystackLoading(true);
    setRequestError(null);
    try {
      const { data } = await apiClient.post<{
        already_paid?: boolean;
        authorization_url?: string | null;
        reference?: string;
        message?: string;
      }>(`/trips/${activeTrip.id}/paystack/initialize`);

      if (data.already_paid) {
        setActiveTrip((curr) => (curr ? { ...curr, payment_status: 'collected' } : curr));
        toast.success(data.message || 'This trip is already paid.');
        return;
      }

      if (data.reference) setTripPaystackRef(data.reference);
      if (data.authorization_url) {
        setTripPaystackUrl(data.authorization_url);
        window.open(data.authorization_url, '_blank', 'noopener,noreferrer');
      }
      toast.success('Paystack Mobile Money checkout opened. Tap Verify once complete.');
    } catch (error: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      setRequestError(msg || 'Could not start Paystack Mobile Money payment.');
    } finally {
      setTripPaystackLoading(false);
    }
  };

  const verifyTripPaystackPayment = async () => {
    if (!activeTrip || !tripPaystackRef) return;
    setTripPaystackLoading(true);
    setRequestError(null);
    try {
      const { data } = await apiClient.post<{
        message?: string;
        payment_status?: 'collected';
      }>(`/trips/${activeTrip.id}/paystack/verify`, { reference: tripPaystackRef });

      setActiveTrip((curr) => (curr ? { ...curr, payment_status: data.payment_status || 'collected' } : curr));
      setTripPaystackRef(null);
      setTripPaystackUrl(null);
      toast.success(data.message || 'Mobile Money payment confirmed!');
    } catch (error: unknown) {
      const msg = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message
        : undefined;
      setRequestError(msg || 'Payment not verified yet. Complete MoMo prompt and retry.');
    } finally {
      setTripPaystackLoading(false);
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

  const homePlace = savedPlaces.find((p) => p.name.toLowerCase() === 'home');
  const workPlace = savedPlaces.find((p) => p.name.toLowerCase() === 'work');

  return (
    <div className="dashboard-shell passenger-dashboard relative h-screen w-full flex flex-col overflow-hidden">
      <LocationDisclosureModal onConsent={() => void getCurrentLocation()} />

      {/* Top Floating Chrome (Slim, Video-Aligned) */}
      <div className="absolute top-0 inset-x-0 z-[1000] flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pointer-events-none">
        <div className="pointer-events-auto">
          <SettingsMenu
            role="passenger"
            externalOpen={drawerOpen}
            externalPanel={drawerPanel}
            onExternalHandled={() => {
              setDrawerOpen(false);
              setDrawerPanel(null);
            }}
            onSelectPlace={(place) => {
              handlePlaceSelect({
                label: place.label,
                latitude: Number(place.latitude),
                longitude: Number(place.longitude),
              });
            }}
            triggerClassName="settings-trigger flex h-11 w-11 items-center justify-center rounded-full bg-emerald-700 text-white shadow-lg shadow-emerald-950/25 transition hover:bg-emerald-600 active:scale-95"
          />
        </div>

        {!activeTrip && !isSearching ? (
          <div className="pointer-events-auto flex items-center rounded-full bg-white p-1 shadow-lg shadow-slate-900/10 border border-slate-100">
            <button
              type="button"
              onClick={() => setServiceMode('ride')}
              className={`rounded-full px-5 py-1.5 text-sm font-bold transition ${
                serviceMode === 'ride' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              Ride
            </button>
            <button
              type="button"
              onClick={() => setServiceMode('delivery')}
              className={`rounded-full px-5 py-1.5 text-sm font-bold transition ${
                serviceMode === 'delivery' ? 'bg-emerald-700 text-white shadow-sm' : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              Delivery
            </button>
          </div>
        ) : (
          <div className="pointer-events-auto rounded-full bg-white/95 px-4 py-1.5 text-xs font-bold text-slate-900 shadow-md border border-slate-100">
            {activeTrip ? 'Trip in progress' : 'Finding your Keke...'}
          </div>
        )}

        <div className="w-11" aria-hidden="true" />
      </div>

      {/* Full-Screen Map Layer */}
      <div className="relative flex-grow z-0">
        <AppGoogleMap
          center={pickup}
          zoom={16}
          flyTo={mapFlyTo}
          onMapClick={!activeTrip && !isSearching && !isRequesting ? handleDestinationSelect : undefined}
          onDragStart={() => {
            if (!activeTrip && !isSearching && !destination) {
              setIsResolvingPickup(true);
            }
          }}
          onIdle={(center) => {
            if (!activeTrip && !isSearching && !destination) {
              setCustomPickup(center);
              resolveAddressLabel(center, `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`, (label) => {
                setPickupLabel(label);
                setIsResolvingPickup(false);
              });
            }
          }}
          markers={[
            { id: 'user-pickup', position: pickup, title: pickupLabel || 'Your Location' },
            ...(mapDestination
              ? [
                  {
                    id: 'destination',
                    position: mapDestination,
                    title: (activeTrip && tripRoute?.id === activeTrip.id ? tripRoute.destinationLabel : destinationName.trim()) || 'Destination',
                  },
                ]
              : []),
            ...(activeTrip && riderLocation?.trip_id === activeTrip.id
              ? [{ id: 'rider', position: { lat: riderLocation.lat, lng: riderLocation.lng }, title: 'Your Keke' }]
              : []),
          ]}
          routeCoordinates={routeCoordinates ? routeCoordinates.map(([lng, lat]) => [lat, lng] as [number, number]) : []}
          routeColor="#F59E0B"
        />

        {/* Floating PICK UP AT Callout on Center Pin (Idle State) */}
        {!activeTrip && !isSearching && !destination && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="-mt-16 flex flex-col items-center">
              <button
                type="button"
                onClick={() => openMapPicker('pickup')}
                className="pointer-events-auto flex items-center gap-2.5 rounded-xl bg-white px-3 py-2 shadow-xl shadow-slate-900/15 border border-slate-100 active:scale-[0.98] transition"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-700 text-white">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-6-5.33-6-10a6 6 0 1112 0c0 4.67-6 10-6 10z" />
                    <circle cx="12" cy="11" r="2.2" fill="currentColor" />
                  </svg>
                </span>
                <div className="max-w-[165px] text-left">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Pick Up At</p>
                  <p className="truncate text-xs font-bold text-slate-900">
                    {isResolvingPickup ? 'Fetching your location...' : pickupLabel}
                  </p>
                </div>
                <span className="text-slate-400 text-sm font-bold">›</span>
              </button>
              <div className="h-5 w-1 rounded-full bg-emerald-700 shadow" />
              <div className="h-2.5 w-2.5 rounded-full bg-emerald-600 ring-4 ring-emerald-500/30" />
            </div>
          </div>
        )}

        {/* Floating Recenter GPS Button */}
        {!activeTrip && !isSearching && (
          <button
            type="button"
            onClick={handleRecenterMap}
            aria-label="Recenter on my location"
            title="Recenter on my location"
            className="absolute right-4 bottom-[calc(env(safe-area-inset-bottom)+11.5rem)] z-[900] flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-800 shadow-lg shadow-slate-900/15 border border-slate-100 transition hover:bg-slate-50 active:scale-95"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="3" />
              <path strokeLinecap="round" d="M12 2v3m0 14v3m10-10h-3M5 12H2" />
            </svg>
          </button>
        )}
      </div>

      {/* Bottom Sheet */}
      <div className="absolute bottom-0 w-full z-[1000] pointer-events-none">
        {!activeTrip && !isSearching && !destination ? (
          /* Compact Home Sheet (Video-Aligned: Where to? + Saved Places) */
          <div className="pointer-events-auto rounded-t-3xl bg-white px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-[0_-10px_30px_rgba(15,23,42,0.12)] border-t border-slate-100">
            {locationError && (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-600">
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

            <button
              type="button"
              onClick={openSelectRoutes}
              className="flex w-full items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3.5 text-left transition hover:bg-slate-100 active:scale-[0.99]"
            >
              <svg className="h-5 w-5 text-slate-700 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                <circle cx="11" cy="11" r="7" />
                <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
              </svg>
              <span className="text-base font-bold text-slate-800">Where to?</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDrawerPanel('favorites');
                setDrawerOpen(true);
              }}
              className="mt-3 flex w-full items-center gap-3.5 rounded-2xl px-1 py-2 text-left transition hover:bg-slate-50"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-500">
                <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                </svg>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-900">Saved Places</p>
                <p className="truncate text-xs text-slate-500">
                  {savedPlaces.length > 0
                    ? `${savedPlaces.length} saved place${savedPlaces.length === 1 ? '' : 's'} · Tap to view`
                    : 'Tap here to see saved places'}
                </p>
              </div>
              <span className="text-slate-400">›</span>
            </button>

            {restoreError && (
              <p className="mt-2 text-xs text-red-600" role="alert">{restoreError}</p>
            )}
            {searchNotice && <p className="mt-2 text-xs text-slate-600">{searchNotice}</p>}
          </div>
        ) : (
          /* Expanded Sheet when Destination Selected OR Active/Searching Trip */
          <div className="p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
            <div
              className={`dashboard-sheet bg-white/95 backdrop-blur-xl rounded-3xl shadow-2xl shadow-slate-900/20 border border-white/90 pointer-events-auto transition-all duration-300 flex flex-col ${
                sheetSnap === 'collapsed'
                  ? 'max-h-[140px] p-4'
                  : sheetSnap === 'expanded'
                  ? 'max-h-[85vh] p-6'
                  : 'max-h-[62vh] p-5'
              } overflow-y-auto`}
            >
              {/* Draggable Drawer Handle & Snap Toggle */}
              <div
                onClick={() => {
                  setSheetSnap((current) => (current === 'collapsed' ? 'medium' : current === 'medium' ? 'expanded' : 'collapsed'));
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

              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <h3 className="text-lg font-bold text-gray-900">
                    {activeTrip
                      ? activeTrip.status === 'arrived'
                        ? 'Your driver has arrived'
                        : activeTrip.status === 'started'
                          ? 'Trip in progress'
                          : 'Driver Assigned'
                      : isSearching
                        ? 'Finding your Keke...'
                        : serviceMode === 'delivery'
                          ? 'Confirm Delivery Route'
                          : 'Confirm Your Ride'}
                  </h3>
                  <p className="text-xs text-gray-500">
                    {activeTrip
                      ? activeTrip.status === 'arrived'
                        ? 'Your Keke is waiting at the pickup point.'
                        : activeTrip.status === 'started'
                          ? 'Your ride has started. Pay the fare at your destination.'
                          : 'Your Keke is en route.'
                      : isSearching
                        ? 'Broadcasting to nearby drivers.'
                        : `${pickupLabel} → ${destinationName || 'Map pin destination'}`}
                  </p>
                </div>
                {!activeTrip && !isSearching && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={openSelectRoutes}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDestination(null);
                        setDestinationName('');
                        setDestinationSearch('');
                      }}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-500 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {/* Mobile Money Payment Card (Paystack MoMo + Driver Fallback) */}
              {activeTrip && (activeTrip.payment_method === 'mobile_money' || tripRoute?.paymentMethod === 'mobile_money') && (
                <div className="mb-4 rounded-2xl bg-amber-500 border border-amber-600 p-4 text-slate-950 shadow-lg shadow-amber-500/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-slate-950 text-amber-400 text-xs font-black">₵</span>
                      <div>
                        <p className="text-xs font-black uppercase tracking-wider text-slate-950">Mobile Money Payment</p>
                        <p className="text-[11px] font-semibold text-slate-900/80">
                          {activeTrip.payment_status === 'collected' ? 'Paid via Paystack' : 'Pay via Paystack MoMo'}
                        </p>
                      </div>
                    </div>
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                      activeTrip.payment_status === 'collected'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-950 text-amber-400'
                    }`}>
                      {activeTrip.payment_status === 'collected' ? 'Paid ✓' : 'Paystack MoMo'}
                    </span>
                  </div>

                  {activeTrip.payment_status !== 'collected' && (
                    <div className="space-y-2">
                      {!tripPaystackRef ? (
                        <button
                          type="button"
                          onClick={() => void startTripPaystackPayment()}
                          disabled={tripPaystackLoading}
                          className="w-full rounded-xl bg-emerald-700 py-2.5 text-xs font-extrabold text-white shadow transition hover:bg-emerald-600 active:scale-[0.99] disabled:opacity-60"
                        >
                          {tripPaystackLoading ? 'Opening Paystack...' : 'Pay Fare with Paystack (MoMo / Card)'}
                        </button>
                      ) : (
                        <div className="rounded-xl bg-white/90 p-2.5 space-y-2">
                          <p className="font-mono text-[10px] text-slate-700 break-all">Ref: {tripPaystackRef}</p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => void verifyTripPaystackPayment()}
                              disabled={tripPaystackLoading}
                              className="flex-1 rounded-lg bg-emerald-700 py-2 text-xs font-bold text-white hover:bg-emerald-600 disabled:opacity-60"
                            >
                              {tripPaystackLoading ? 'Verifying...' : 'Verify MoMo Payment'}
                            </button>
                            {tripPaystackUrl && (
                              <button
                                type="button"
                                onClick={() => window.open(tripPaystackUrl, '_blank', 'noopener,noreferrer')}
                                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"
                              >
                                Re-open
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="rounded-xl bg-slate-950/10 p-3 border border-slate-950/10 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-800">Driver Contact / Direct MoMo</p>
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
                    pickupLabel={tripRoute?.id === activeTrip.id ? tripRoute.pickupLabel : pickupLabel}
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
                  <label className="block text-sm font-medium text-gray-700" htmlFor="pickup-note">
                    Pickup instructions <span className="font-normal text-gray-500">(optional)</span>
                    <input
                      id="pickup-note"
                      type="text"
                      maxLength={255}
                      value={pickupNote}
                      onChange={(event) => setPickupNote(event.target.value)}
                      placeholder="e.g. Wait by the pharmacy entrance"
                      className="mt-1.5 w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm focus:border-brand focus:outline-none"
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
        )}
      </div>

      {/* Dedicated Select Routes Screen */}
      {navScreen === 'select_routes' && (
        <div className="fixed inset-0 z-[2000] flex flex-col bg-white">
          <div className="flex items-center gap-3 bg-emerald-700 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3.5 text-white shadow-sm">
            <button
              type="button"
              onClick={() => setNavScreen('map')}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
              aria-label="Back to map"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h2 className="text-lg font-extrabold">Select Routes</h2>
          </div>

          <div className="p-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-md shadow-slate-900/5">
              <div className="flex items-center gap-3 pb-2.5 border-b border-slate-100">
                <span className="h-3.5 w-3.5 shrink-0 rounded-full border-4 border-rose-500 bg-white" />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">From</p>
                  <p className="truncate text-sm font-semibold text-slate-900">{pickupLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => openMapPicker('pickup')}
                  className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200"
                >
                  Map
                </button>
              </div>

              <div className="flex items-center gap-3 pt-2.5">
                <span className="h-3.5 w-3.5 shrink-0 rounded-full border-4 border-emerald-500 bg-white" />
                <div className="min-w-0 flex-1">
                  <label htmlFor="select-route-destination" className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    To
                  </label>
                  <input
                    id="select-route-destination"
                    ref={destinationInputRef}
                    type="text"
                    maxLength={120}
                    value={destinationSearch}
                    onChange={(event) => {
                      setDestinationSearch(event.target.value);
                      setPlaceResults([]);
                      setPlaceSearchError(null);
                      setIsSearchingPlaces(false);
                    }}
                    placeholder="Enter Destination"
                    autoComplete="off"
                    className="w-full bg-transparent text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
                {destinationSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setDestinationSearch('');
                      setPlaceResults([]);
                    }}
                    className="text-xs font-bold text-slate-400 hover:text-slate-700"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 pb-6">
            {destinationSearch.trim().length > 0 ? (
              <div className="space-y-1">
                {isSearchingPlaces && <p className="px-2 py-3 text-sm text-slate-500">Searching places...</p>}
                {placeSearchError && <p className="px-2 py-3 text-sm text-red-600" role="alert">{placeSearchError}</p>}
                {placeResults.map((place) => (
                  <button
                    key={`${place.latitude}-${place.longitude}-${place.label}`}
                    type="button"
                    onClick={() => handlePlaceSelect(place)}
                    className="flex w-full items-center gap-3.5 border-b border-slate-100 py-3.5 text-left transition hover:bg-slate-50"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                      <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                      </svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-slate-900">{place.label}</p>
                      <p className="truncate text-xs text-slate-500">Tap to set destination</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    if (homePlace) {
                      handlePlaceSelect({
                        label: homePlace.label,
                        latitude: Number(homePlace.latitude),
                        longitude: Number(homePlace.longitude),
                      });
                    } else {
                      setDrawerPanel('favorites');
                      setDrawerOpen(true);
                    }
                  }}
                  className="flex w-full items-center gap-3.5 py-3.5 text-left transition hover:bg-slate-50"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5.5v-6h-5v6H4a1 1 0 01-1-1v-9.5z" />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900">Home</p>
                    <p className="truncate text-xs text-slate-500">{homePlace ? homePlace.label : 'Add Home'}</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (workPlace) {
                      handlePlaceSelect({
                        label: workPlace.label,
                        latitude: Number(workPlace.latitude),
                        longitude: Number(workPlace.longitude),
                      });
                    } else {
                      setDrawerPanel('favorites');
                      setDrawerOpen(true);
                    }
                  }}
                  className="flex w-full items-center gap-3.5 py-3.5 text-left transition hover:bg-slate-50"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="3" y="7" width="18" height="13" rx="2" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 7V5a2 2 0 012-2h2a2 2 0 012 2v2" />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900">Work</p>
                    <p className="truncate text-xs text-slate-500">{workPlace ? workPlace.label : 'Add Work'}</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerPanel('favorites');
                    setDrawerOpen(true);
                  }}
                  className="flex w-full items-center gap-3.5 py-3.5 text-left transition hover:bg-slate-50"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-50 text-purple-600">
                    <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900">Favorite Places</p>
                    <p className="text-xs text-slate-500">Tap Here to Select</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => openMapPicker('destination')}
                  className="flex w-full items-center gap-3.5 py-3.5 text-left transition hover:bg-slate-50"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                    <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900">Set Location On Map</p>
                    <p className="text-xs text-slate-500">Tap Here to Select</p>
                  </div>
                </button>

                {savedPlaces.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    onClick={() =>
                      handlePlaceSelect({
                        label: place.label,
                        latitude: Number(place.latitude),
                        longitude: Number(place.longitude),
                      })
                    }
                    className="flex w-full items-center gap-3.5 py-3.5 text-left transition hover:bg-slate-50"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                      <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                      </svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-900">{place.name}</p>
                      <p className="truncate text-xs text-slate-500">{place.label}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dedicated Set Location On Map Screen */}
      {navScreen === 'pick_on_map' && (
        <div className="fixed inset-0 z-[2500] flex flex-col bg-white">
          <div className="flex items-center gap-3 bg-emerald-700 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3.5 text-white shadow-sm">
            <button
              type="button"
              onClick={() => setNavScreen('select_routes')}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
              aria-label="Back"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h2 className="text-lg font-extrabold">
              {pickTarget === 'pickup' ? 'Set Pickup On Map' : 'Set Location On Map'}
            </h2>
          </div>

          <div className="relative flex-1">
            <AppGoogleMap
              center={mapPickerCenter ?? pickup}
              zoom={16}
              onDragStart={() => setIsResolvingMapPicker(true)}
              onIdle={(center) => {
                setMapPickerCenter(center);
                resolveAddressLabel(center, `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`, (label) => {
                  setMapPickerLabel(label);
                  setIsResolvingMapPicker(false);
                });
              }}
            />

            {/* Fixed Center Pin */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="-mt-6 flex flex-col items-center">
                <div className="h-4 w-4 rounded-full bg-sky-600 ring-4 ring-white shadow-md" />
                <div className="h-4 w-0.5 bg-slate-900" />
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 bg-white px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-[0_-10px_30px_rgba(15,23,42,0.1)]">
            <div className="mb-4 flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                </svg>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  {pickTarget === 'pickup' ? 'Selected Pickup' : 'Selected Destination'}
                </p>
                <p className="text-sm font-bold text-slate-900">
                  {isResolvingMapPicker ? 'Resolving address...' : mapPickerLabel}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const chosen = mapPickerCenter ?? pickup;
                if (pickTarget === 'pickup') {
                  setCustomPickup(chosen);
                  setPickupLabel(mapPickerLabel || 'Selected Pickup');
                } else {
                  setDestination(chosen);
                  setDestinationName(mapPickerLabel || 'Map pin destination');
                  setDestinationSearch(mapPickerLabel || 'Map pin destination');
                  setMapFlyTo(chosen);
                }
                setNavScreen('map');
              }}
              className="w-full rounded-xl bg-emerald-700 py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-600 active:scale-[0.99]"
            >
              Done
            </button>
          </div>
        </div>
      )}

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
              <p><span className="font-semibold">Pickup:</span> {pickupLabel}</p>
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