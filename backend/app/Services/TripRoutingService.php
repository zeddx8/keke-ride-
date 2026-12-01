<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class TripRoutingService
{
    /**
     * @return array{distance_km: float, duration_minutes: float, geometry: array<int, array{0: float, 1: float}>}
     */
    public function route(
        float $pickupLat,
        float $pickupLng,
        float $destinationLat,
        float $destinationLng,
        bool $useCache = true,
    ): array {
        $baseUrl = rtrim((string) config('services.routing.url'), '/');
        $googleKey = (string) config('services.google_maps.key', '');
        $useGoogle = $googleKey !== '' && $this->isDefaultOsrmHost($baseUrl);

        $coordinates = sprintf(
            '%.7F,%.7F;%.7F,%.7F',
            $pickupLng,
            $pickupLat,
            $destinationLng,
            $destinationLat,
        );

        if (! $useGoogle) {
            $this->ensureProductionProviderAllowed($baseUrl);
        }

        $fetchRoute = fn (): array => $useGoogle
            ? $this->fetchGoogleRoute($googleKey, $pickupLat, $pickupLng, $destinationLat, $destinationLng)
            : $this->fetchRoute($baseUrl, $coordinates);

        if (! $useCache) {
            return $fetchRoute();
        }

        $cacheKey = ($useGoogle ? 'trip-route:google:v1:' : 'trip-route:v1:').hash('sha256', $coordinates);

        return Cache::remember(
            $cacheKey,
            now()->addSeconds(max(1, (int) config('services.routing.cache_ttl_seconds', 300))),
            $fetchRoute,
        );
    }

    private function fetchGoogleRoute(
        string $apiKey,
        float $pickupLat,
        float $pickupLng,
        float $destinationLat,
        float $destinationLng,
    ): array {
        try {
            $response = Http::withHeaders([
                'X-Goog-Api-Key' => $apiKey,
                'X-Goog-FieldMask' => 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
            ])
                ->acceptJson()
                ->connectTimeout(max(1, (int) config('services.routing.connect_timeout_seconds', 3)))
                ->timeout(max(1, (int) config('services.routing.timeout_seconds', 8)))
                ->post('https://routes.googleapis.com/directions/v2:computeRoutes', [
                    'origin' => [
                        'location' => [
                            'latLng' => [
                                'latitude' => $pickupLat,
                                'longitude' => $pickupLng,
                            ],
                        ],
                    ],
                    'destination' => [
                        'location' => [
                            'latLng' => [
                                'latitude' => $destinationLat,
                                'longitude' => $destinationLng,
                            ],
                        ],
                    ],
                    'travelMode' => 'DRIVE',
                ]);
        } catch (ConnectionException $exception) {
            Log::warning('Google Routes provider could not be reached.', [
                'exception' => $exception->getMessage(),
            ]);

            throw new TripRoutingException('Road routing is temporarily unavailable. Please try again.', 503);
        }

        if (! $response->successful()) {
            Log::warning('Google Routes provider returned an unsuccessful response.', [
                'status' => $response->status(),
            ]);

            throw new TripRoutingException('Road routing is temporarily unavailable. Please try again.', 503);
        }

        $route = $response->json('routes.0');
        $distanceMeters = $route['distanceMeters'] ?? null;
        $durationString = $route['duration'] ?? null;
        $encodedPolyline = $route['polyline']['encodedPolyline'] ?? null;

        if (
            ! is_array($route)
            || ! is_numeric($distanceMeters)
            || ! is_string($durationString)
            || ! is_string($encodedPolyline)
        ) {
            throw new TripRoutingException('No drivable route was found between those locations.', 422);
        }

        $geometry = $this->decodePolyline($encodedPolyline);
        if (count($geometry) < 2) {
            $geometry = [
                [$pickupLng, $pickupLat],
                [$destinationLng, $destinationLat],
            ];
        }

        $durationSeconds = (float) rtrim($durationString, 's');

        return [
            'distance_km' => round(((float) $distanceMeters) / 1000, 2),
            'duration_minutes' => round($durationSeconds / 60, 1),
            'geometry' => $geometry,
        ];
    }

    /**
     * Decode a Google encoded polyline string into GeoJSON [lng, lat] pairs.
     *
     * @return array<int, array{0: float, 1: float}>
     */
    private function decodePolyline(string $encoded): array
    {
        $points = [];
        $index = 0;
        $len = strlen($encoded);
        $lat = 0;
        $lng = 0;

        while ($index < $len) {
            $shift = 0;
            $result = 0;
            do {
                if ($index >= $len) {
                    break;
                }
                $b = ord($encoded[$index++]) - 63;
                $result |= ($b & 0x1F) << $shift;
                $shift += 5;
            } while ($b >= 0x20 && $index < $len);
            $dlat = (($result & 1) !== 0) ? ~($result >> 1) : ($result >> 1);
            $lat += $dlat;

            $shift = 0;
            $result = 0;
            do {
                if ($index >= $len) {
                    break;
                }
                $b = ord($encoded[$index++]) - 63;
                $result |= ($b & 0x1F) << $shift;
                $shift += 5;
            } while ($b >= 0x20 && $index < $len);
            $dlng = (($result & 1) !== 0) ? ~($result >> 1) : ($result >> 1);
            $lng += $dlng;

            $points[] = [round($lng * 1e-5, 6), round($lat * 1e-5, 6)];
        }

        return $points;
    }

    private function fetchRoute(string $baseUrl, string $coordinates): array
    {
        try {
            $response = Http::withOptions(['force_ip_resolve' => 'v4'])
                ->connectTimeout(max(1, (int) config('services.routing.connect_timeout_seconds', 3)))
                ->timeout(max(1, (int) config('services.routing.timeout_seconds', 8)))
                ->get("{$baseUrl}/route/v1/driving/{$coordinates}", [
                    'overview' => 'full',
                    'geometries' => 'geojson',
                    'steps' => 'false',
                ]);
        } catch (ConnectionException $exception) {
            Log::warning('Trip route provider could not be reached.', [
                'exception' => $exception->getMessage(),
            ]);

            throw new TripRoutingException('Road routing is temporarily unavailable. Please try again.', 503);
        }

        if (! $response->successful()) {
            Log::warning('Trip route provider returned an unsuccessful response.', [
                'status' => $response->status(),
            ]);
            throw new TripRoutingException('Road routing is temporarily unavailable. Please try again.', 503);
        }

        $route = $response->json('routes.0');
        $coordinates = $route['geometry']['coordinates'] ?? null;
        if (
            ! is_array($route)
            || ! is_numeric($route['distance'] ?? null)
            || ! is_numeric($route['duration'] ?? null)
            || ! is_array($coordinates)
            || count($coordinates) < 2
        ) {
            throw new TripRoutingException('No drivable route was found between those locations.', 422);
        }

        $geometry = [];
        foreach ($coordinates as $coordinate) {
            if (
                ! is_array($coordinate)
                || count($coordinate) < 2
                || ! is_numeric($coordinate[0])
                || ! is_numeric($coordinate[1])
            ) {
                throw new TripRoutingException('Road routing is temporarily unavailable. Please try again.', 503);
            }
            $geometry[] = [(float) $coordinate[0], (float) $coordinate[1]];
        }

        return [
            'distance_km' => round(((float) $route['distance']) / 1000, 2),
            'duration_minutes' => round(((float) $route['duration']) / 60, 1),
            'geometry' => $geometry,
        ];
    }

    private function isDefaultOsrmHost(string $baseUrl): bool
    {
        $host = strtolower(rtrim((string) parse_url($baseUrl, PHP_URL_HOST), '.'));

        return $host === 'router.project-osrm.org';
    }

    private function ensureProductionProviderAllowed(string $baseUrl): void
    {
        if (config('app.env') === 'production' && $this->isDefaultOsrmHost($baseUrl)) {
            Log::error('The public OSRM demo server cannot be used for production routing.');
            throw new TripRoutingException('Road routing is not configured for production.', 503);
        }
    }
}
