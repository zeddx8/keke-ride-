<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class PlaceSearchService
{
    /**
     * @return array<int, array{label: string, latitude: float, longitude: float}>
     */
    public function search(string $query, bool $useCache = true): array
    {
        $url = (string) config('services.place_search.url');
        $googleKey = (string) config('services.google_maps.key', '');
        $useGoogle = $googleKey !== '' && $this->isDefaultNominatimHost($url);

        $cacheKey = ($useGoogle ? 'place-search:google:' : 'place-search:').hash('sha256', mb_strtolower(trim($query)));

        if (! $useGoogle) {
            $this->ensureProductionProviderAllowed($url);
        }

        $fetchPlaces = fn (): array => $useGoogle
            ? $this->fetchGooglePlaces($query, $googleKey)
            : $this->fetchPlaces($query, $url);

        if (! $useCache) {
            return $fetchPlaces();
        }

        return Cache::remember(
            $cacheKey,
            now()->addSeconds(max(1, (int) config('services.place_search.cache_ttl_seconds', 600))),
            $fetchPlaces,
        );
    }

    private function fetchGooglePlaces(string $query, string $apiKey): array
    {
        $interval = max(1, (int) config('services.place_search.provider_interval_seconds', 1));
        if (! Cache::add('place-search:provider-rate-limit', true, now()->addSeconds($interval))) {
            throw new TripRoutingException('Place search is receiving requests too quickly. Please try again shortly.', 429);
        }

        try {
            $regionCode = strtoupper(explode(',', (string) config('services.place_search.country_codes', 'GH'))[0]);
            $response = Http::withHeaders([
                'X-Goog-Api-Key' => $apiKey,
                'X-Goog-FieldMask' => 'places.displayName,places.formattedAddress,places.location',
            ])
                ->acceptJson()
                ->connectTimeout(max(1, (int) config('services.place_search.connect_timeout_seconds', 3)))
                ->timeout(max(1, (int) config('services.place_search.timeout_seconds', 8)))
                ->post('https://places.googleapis.com/v1/places:searchText', [
                    'textQuery' => $query,
                    'regionCode' => $regionCode ?: 'GH',
                    'maxResultCount' => 5,
                ]);
        } catch (ConnectionException $exception) {
            Log::warning('Google Places provider could not be reached.', [
                'exception' => $exception->getMessage(),
            ]);

            throw new TripRoutingException('Place search is temporarily unavailable. Please try again.', 503);
        }

        if (! $response->successful()) {
            Log::warning('Google Places provider returned an unsuccessful response.', [
                'status' => $response->status(),
            ]);

            throw new TripRoutingException('Place search is temporarily unavailable. Please try again.', 503);
        }

        return collect($response->json('places', []))
            ->filter(fn ($place) => is_array($place)
                && is_numeric($place['location']['latitude'] ?? null)
                && is_numeric($place['location']['longitude'] ?? null))
            ->map(function (array $place) {
                $name = trim((string) ($place['displayName']['text'] ?? ''));
                $address = trim((string) ($place['formattedAddress'] ?? ''));
                $label = $name !== '' && $address !== '' && ! str_contains(mb_strtolower($address), mb_strtolower($name))
                    ? "{$name}, {$address}"
                    : ($address !== '' ? $address : $name);

                return [
                    'label' => mb_substr($label, 0, 255),
                    'latitude' => (float) $place['location']['latitude'],
                    'longitude' => (float) $place['location']['longitude'],
                ];
            })
            ->values()
            ->all();
    }

    private function fetchPlaces(string $query, string $url): array
    {
        $interval = max(1, (int) config('services.place_search.provider_interval_seconds', 1));
        if (! Cache::add('place-search:provider-rate-limit', true, now()->addSeconds($interval))) {
            throw new TripRoutingException('Place search is receiving requests too quickly. Please try again shortly.', 429);
        }

        try {
            $response = Http::withOptions(['force_ip_resolve' => 'v4'])
                ->withUserAgent((string) config('services.place_search.user_agent'))
                ->acceptJson()
                ->connectTimeout(max(1, (int) config('services.place_search.connect_timeout_seconds', 3)))
                ->timeout(max(1, (int) config('services.place_search.timeout_seconds', 8)))
                ->get($url, [
                    'q' => $query,
                    'format' => 'jsonv2',
                    'limit' => 5,
                    'addressdetails' => 1,
                    'countrycodes' => config('services.place_search.country_codes'),
                ]);
        } catch (ConnectionException $exception) {
            Log::warning('Place search provider could not be reached.', [
                'exception' => $exception->getMessage(),
            ]);

            throw new TripRoutingException('Place search is temporarily unavailable. Please try again.', 503);
        }

        if (! $response->successful() || ! is_array($response->json())) {
            Log::warning('Place search provider returned an unsuccessful response.', [
                'status' => $response->status(),
            ]);
            throw new TripRoutingException('Place search is temporarily unavailable. Please try again.', 503);
        }

        return collect($response->json())
            ->filter(fn ($place) => is_array($place)
                && is_string($place['display_name'] ?? null)
                && is_numeric($place['lat'] ?? null)
                && is_numeric($place['lon'] ?? null))
            ->map(fn (array $place) => [
                'label' => mb_substr($place['display_name'], 0, 255),
                'latitude' => (float) $place['lat'],
                'longitude' => (float) $place['lon'],
            ])
            ->values()
            ->all();
    }

    private function isDefaultNominatimHost(string $url): bool
    {
        $host = strtolower(rtrim((string) parse_url($url, PHP_URL_HOST), '.'));

        return $host === 'nominatim.openstreetmap.org';
    }

    private function ensureProductionProviderAllowed(string $url): void
    {
        if (config('app.env') === 'production' && $this->isDefaultNominatimHost($url)) {
            Log::error('The public Nominatim service cannot be used for production place search.');
            throw new TripRoutingException('Place search is not configured for production.', 503);
        }
    }
}
