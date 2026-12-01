import { useState, useEffect, useCallback, useRef } from 'react';
import { Geolocation, type Position } from '@capacitor/geolocation';

export const useLocation = (watch = false) => {
  const [location, setLocation] = useState<Position | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasLocationRef = useRef(false);

  const ensurePermission = useCallback(async () => {
    const permission = await Geolocation.checkPermissions();
    const granted = permission.location === 'granted' || permission.coarseLocation === 'granted';
    if (!granted) {
      try {
        const requested = await Geolocation.requestPermissions();
        const afterRequest = requested.location === 'granted' || requested.coarseLocation === 'granted';
        if (!afterRequest) {
          throw new Error('Location permission is required.');
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (!msg.toLowerCase().includes('not implemented')) {
          throw err;
        }
      }
    }
  }, []);

  const readCurrentLocation = useCallback(async () => {
    await ensurePermission();
    try {
      return await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 60000,
      });
    } catch {
      return await Geolocation.getCurrentPosition({
        enableHighAccuracy: false,
        timeout: 30000,
        maximumAge: 300000,
      });
    }
  }, [ensurePermission]);

  const getCurrentLocation = useCallback(async () => {
    try {
      const position = await readCurrentLocation();
      hasLocationRef.current = true;
      setLocation(position);
      setError(null);
      return position;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to get location');
      return null;
    }
  }, [readCurrentLocation]);

  useEffect(() => {
    let isCancelled = false;

    void readCurrentLocation()
      .then((position) => {
        if (!isCancelled) {
          hasLocationRef.current = true;
          setLocation(position);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : 'Failed to get location');
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [readCurrentLocation]);

  useEffect(() => {
    if (!watch) return;

    let watchId: string | null = null;
    let isCancelled = false;

    const startWatching = async () => {
      try {
        await ensurePermission();

        const id = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 25000, maximumAge: 15000 },
          (position, watchError) => {
            if (watchError) {
              if (!hasLocationRef.current) {
                setError(watchError.message || 'Failed to track your location');
              }
              return;
            }
            if (position) {
              hasLocationRef.current = true;
              setLocation(position);
              setError(null);
            }
          },
        );

        if (isCancelled) {
          await Geolocation.clearWatch({ id });
        } else {
          watchId = id;
        }
      } catch (err: unknown) {
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : 'Failed to track your location');
        }
      }
    };

    void startWatching();

    return () => {
      isCancelled = true;
      if (watchId) void Geolocation.clearWatch({ id: watchId });
    };
  }, [ensurePermission, watch]);

  return { location, error, getCurrentLocation };
};