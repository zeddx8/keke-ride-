import React, { useEffect, useRef } from 'react';
import { GoogleMap, useJsApiLoader, MarkerF, PolylineF } from '@react-google-maps/api';

const mapContainerStyle = {
  width: '100%',
  height: '100%',
};

const defaultMapOptions: google.maps.MapOptions = {
  disableDefaultUI: true,
  zoomControl: false,
  mapTypeControl: false,
  streetViewControl: false,
  fullscreenControl: false,
  styles: [
    {
      featureType: 'poi',
      elementType: 'labels',
      stylers: [{ visibility: 'off' }],
    },
  ],
};

interface Coordinates {
  lat: number;
  lng: number;
}

interface AppGoogleMapProps {
  center: Coordinates;
  zoom?: number;
  markers?: Array<{
    id: string;
    position: Coordinates;
    title?: string;
    icon?: string;
  }>;
  routeCoordinates?: Array<[number, number]>; // [lat, lng]
  routeColor?: string;
  onMapClick?: (coords: Coordinates) => void;
  onDragStart?: () => void;
  onIdle?: (center: Coordinates) => void;
  flyTo?: Coordinates | null;
}

export const AppGoogleMap: React.FC<AppGoogleMapProps> = ({
  center,
  zoom = 16,
  markers = [],
  routeCoordinates = [],
  routeColor = '#F59E0B',
  onMapClick,
  onDragStart,
  onIdle,
  flyTo,
}) => {
  const { isLoaded, loadError } = useJsApiLoader({
    id: 'keke-google-map-script',
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '',
  });

  const mapRef = useRef<google.maps.Map | null>(null);

  useEffect(() => {
    if (mapRef.current && flyTo) {
      mapRef.current.panTo(flyTo);
      mapRef.current.setZoom(16);
    }
  }, [flyTo]);

  if (loadError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-900 text-white p-6 text-center">
        <div>
          <p className="text-amber-400 font-bold mb-1">Google Maps Loading Error</p>
          <p className="text-xs text-slate-400">Please check internet connection or API key restriction.</p>
        </div>
      </div>
    );
  }

  if (!isLoaded) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-900 text-white">
        <div className="flex flex-col items-center gap-3">
          <div className="animate-spin h-8 w-8 border-4 border-amber-500 border-t-transparent rounded-full" />
          <p className="text-xs font-semibold text-slate-400">Loading Google Maps...</p>
        </div>
      </div>
    );
  }

  const polylinePath = routeCoordinates.map(([lat, lng]) => ({ lat, lng }));

  return (
    <GoogleMap
      mapContainerStyle={mapContainerStyle}
      center={center}
      zoom={zoom}
      options={defaultMapOptions}
      onLoad={(map) => {
        mapRef.current = map;
      }}
      onDragStart={() => {
        if (onDragStart) onDragStart();
      }}
      onIdle={() => {
        if (onIdle && mapRef.current) {
          const mapCenter = mapRef.current.getCenter();
          if (mapCenter) {
            onIdle({ lat: mapCenter.lat(), lng: mapCenter.lng() });
          }
        }
      }}
      onClick={(e) => {
        if (onMapClick && e.latLng) {
          onMapClick({ lat: e.latLng.lat(), lng: e.latLng.lng() });
        }
      }}
    >
      {markers.map((marker) => (
        <MarkerF
          key={marker.id}
          position={marker.position}
          title={marker.title}
          icon={
            marker.icon
              ? {
                  url: marker.icon,
                  scaledSize: new google.maps.Size(36, 36),
                }
              : undefined
          }
        />
      ))}

      {polylinePath.length > 1 && (
        <PolylineF
          path={polylinePath}
          options={{
            strokeColor: routeColor,
            strokeWeight: 5,
            strokeOpacity: 0.9,
          }}
        />
      )}
    </GoogleMap>
  );
};
