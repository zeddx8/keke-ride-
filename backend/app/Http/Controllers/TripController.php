<?php

namespace App\Http\Controllers;

use App\Events\TripAccepted;
use App\Events\TripRequested;
use App\Events\TripStatusUpdated;
use App\Jobs\DispatchRideJob;
use App\Models\DriverWallet;
use App\Models\RiderLocation;
use App\Models\Trip;
use App\Models\User;
use App\Services\DriverLedgerService;
use App\Services\FirebasePushService;
use App\Services\PlaceSearchService;
use App\Services\TripRoutingException;
use App\Services\TripRoutingService;
use Illuminate\Broadcasting\BroadcastException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Illuminate\Validation\Validator;

class TripController extends Controller
{
    public function riderIncoming(Request $request)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can view incoming trip requests.');
        }

        $trip = Trip::query()
            ->where('dispatch_rider_id', $request->user()->id)
            ->where('status', 'searching')
            ->whereNotNull('dispatch_expires_at')
            ->where('dispatch_expires_at', '>', now())
            ->first();

        if (! $trip) {
            return response()->json(['trip' => null]);
        }

        $coordinates = DB::selectOne("
            SELECT
                ST_Y(pickup_point) as pickup_lat,
                ST_X(pickup_point) as pickup_lng,
                ST_Y(destination_point) as destination_lat,
                ST_X(destination_point) as destination_lng
            FROM trips
            WHERE id = ?
        ", [$trip->id]);

        return response()->json([
            'trip' => [
                'trip_id' => $trip->id,
                'pickup_lat' => (float) $coordinates->pickup_lat,
                'pickup_lng' => (float) $coordinates->pickup_lng,
                'destination_lat' => (float) $coordinates->destination_lat,
                'destination_lng' => (float) $coordinates->destination_lng,
                'pickup_location' => $trip->pickup_location,
                'destination_location' => $trip->destination_location,
                'landmark_note' => $trip->landmark_note,
                'service_type' => $trip->service_type ?? 'ride',
                'package_category' => $trip->package_category,
                'package_description' => $trip->package_description,
                'recipient_name' => $trip->recipient_name,
                'recipient_phone' => $trip->recipient_phone,
                'delivery_instructions' => $trip->delivery_instructions,
                'estimated_fare' => (float) $trip->estimated_fare,
                'estimated_distance_km' => (float) $trip->estimated_distance_km,
                'timeout_seconds' => max(1, (int) now()->diffInSeconds($trip->dispatch_expires_at)),
            ],
        ]);
    }

    public function places(Request $request, PlaceSearchService $places)
    {
        if ($request->user()->role !== 'passenger') {
            abort(403, 'Only passengers can search for destinations.');
        }

        $request->merge(['q' => trim((string) $request->input('q'))]);
        $validated = $request->validate([
            'q' => 'required|string|min:3|max:120',
        ]);

        try {
            return response()->json([
                'results' => $places->search($validated['q']),
            ]);
        } catch (TripRoutingException $exception) {
            $headers = $exception->httpStatus === 429
                ? ['Retry-After' => (string) max(1, (int) config('services.place_search.provider_interval_seconds', 1))]
                : [];

            return response()->json(['message' => $exception->getMessage()], $exception->httpStatus, $headers);
        }
    }

    public function estimate(Request $request, TripRoutingService $routing)
    {
        if ($request->user()->role !== 'passenger') {
            abort(403, 'Only passengers can estimate trips.');
        }

        $validated = $this->validateCoordinates($request);
        $serviceType = $request->validate([
            'service_type' => 'sometimes|string|in:ride,delivery',
        ])['service_type'] ?? 'ride';

        try {
            return response()->json($this->calculateQuote($validated, $routing, $serviceType));
        } catch (TripRoutingException $exception) {
            return response()->json(['message' => $exception->getMessage()], $exception->httpStatus);
        }
    }

    public function current(Request $request)
    {
        $user = $request->user();

        if (! in_array($user->role, ['passenger', 'rider'], true)) {
            abort(403, 'Only passengers and riders can view current trips.');
        }

        $ownershipColumn = $user->role === 'passenger' ? 'passenger_id' : 'rider_id';
        $trip = Trip::query()
            ->with(['rider:id,name,phone,avatar_path'])
            ->where($ownershipColumn, $user->id)
            ->whereIn('status', ['searching', 'accepted', 'arrived', 'started'])
            ->select([
                'id',
                'passenger_id',
                'rider_id',
                'status',
                'service_type',
                'package_category',
                'package_description',
                'recipient_name',
                'recipient_phone',
                'delivery_instructions',
                'delivery_pin',
                'pickup_location',
                'destination_location',
                'landmark_note',
                'estimated_distance_km',
                'estimated_fare',
                'route_geometry',
                'payment_method',
                'payment_status',
                'payment_collected_at',
                'created_at',
            ])
            ->selectRaw('ST_Y(pickup_point) as pickup_latitude, ST_X(pickup_point) as pickup_longitude')
            ->selectRaw('ST_Y(destination_point) as destination_latitude, ST_X(destination_point) as destination_longitude')
            ->orderByDesc('created_at')
            ->first();

        if ($trip && $user->role !== 'passenger') {
            $trip->delivery_pin = null;
        }

        return response()->json([
            'is_online' => $user->role === 'rider' && $user->status === 'active',
            'trip' => $trip,
        ]);
    }

    public function createShare(Request $request, Trip $trip)
    {
        if ((int) $trip->passenger_id !== (int) $request->user()->id) {
            abort(403, 'You are not authorized to share this trip.');
        }

        if (! in_array($trip->status, ['searching', 'accepted', 'arrived', 'started'], true)) {
            throw ValidationException::withMessages([
                'trip' => ['Only active trips can be shared live.'],
            ]);
        }

        $token = bin2hex(random_bytes(32));
        $trip->update([
            'share_token' => hash('sha256', $token),
            'share_expires_at' => now()->addHours(12),
        ]);

        return response()->json([
            'token' => $token,
            'expires_at' => $trip->share_expires_at->toIso8601String(),
        ], 201);
    }

    public function revokeShare(Request $request, Trip $trip)
    {
        if ((int) $trip->passenger_id !== (int) $request->user()->id) {
            abort(403, 'You are not authorized to stop sharing this trip.');
        }

        $trip->update([
            'share_token' => null,
            'share_expires_at' => null,
        ]);

        return response()->json(['message' => 'Live trip sharing stopped.']);
    }

    public function publicShare(string $token)
    {
        if (! preg_match('/^[a-f0-9]{64}$/i', $token)) {
            abort(404, 'Trip share link was not found.');
        }

        $trip = Trip::query()
            ->where('share_token', hash('sha256', strtolower($token)))
            ->first();

        if (! $trip) {
            abort(404, 'Trip share link was not found.');
        }

        if (! $trip->share_expires_at || $trip->share_expires_at->isPast()) {
            $trip->update([
                'share_token' => null,
                'share_expires_at' => null,
            ]);
            abort(410, 'This live trip share has expired.');
        }

        $coordinates = DB::selectOne('
            SELECT
                ST_Y(pickup_point) as pickup_latitude,
                ST_X(pickup_point) as pickup_longitude,
                ST_Y(destination_point) as destination_latitude,
                ST_X(destination_point) as destination_longitude
            FROM trips
            WHERE id = ?
        ', [$trip->id]);

        $isLiveTrip = in_array($trip->status, ['accepted', 'arrived', 'started'], true);
        $riderLocation = ($trip->rider_id && $isLiveTrip)
            ? RiderLocation::query()->where('rider_id', $trip->rider_id)->first()
            : null;
        $hideExactPickup = (bool) optional($trip->passenger)->hide_exact_location;
        $pickupLatitude = (float) $coordinates->pickup_latitude;
        $pickupLongitude = (float) $coordinates->pickup_longitude;
        $pickupLabel = $trip->pickup_location;
        $pickupNote = $trip->landmark_note;
        if ($hideExactPickup) {
            $pickupLatitude = round($pickupLatitude, 2);
            $pickupLongitude = round($pickupLongitude, 2);
            $pickupLabel = 'Private pickup area';
            $pickupNote = null;
        }

        return response()->json([
            'trip' => [
                'id' => $trip->id,
                'status' => $trip->status,
                'pickup' => [
                    'label' => $pickupLabel,
                    'note' => $pickupNote,
                    'latitude' => $pickupLatitude,
                    'longitude' => $pickupLongitude,
                ],
                'destination' => [
                    'label' => $trip->destination_location,
                    'latitude' => (float) $coordinates->destination_latitude,
                    'longitude' => (float) $coordinates->destination_longitude,
                ],
                'estimated_fare' => (float) $trip->estimated_fare,
                'payment_method' => $trip->payment_method,
                'payment_status' => $trip->payment_status,
                'payment_collected_at' => $trip->payment_collected_at?->toIso8601String(),
                'rider_location' => $riderLocation ? [
                    'latitude' => (float) $riderLocation->latitude,
                    'longitude' => (float) $riderLocation->longitude,
                    'updated_at' => $riderLocation->updated_at?->toIso8601String(),
                ] : null,
                'share_expires_at' => $trip->share_expires_at->toIso8601String(),
            ],
        ]);
    }

    public function history(Request $request)
    {
        $user = $request->user();

        if (! in_array($user->role, ['passenger', 'rider'], true)) {
            abort(403, 'Only passengers and riders can view trip history.');
        }

        $ownershipColumn = $user->role === 'passenger' ? 'passenger_id' : 'rider_id';
        $trips = Trip::query()
            ->where($ownershipColumn, $user->id)
            ->when($user->ride_history_deleted_at, function ($query) use ($user) {
                $query->where('created_at', '>', $user->ride_history_deleted_at);
            })
            ->with([
                'rating:id,trip_id,rating,comment',
                'incidents' => fn ($incidents) => $incidents
                    ->where('created_by', $user->id)
                    ->select([
                        'id',
                        'trip_id',
                        'category',
                        'summary',
                        'reporter_message',
                        'status',
                        'resolved_at',
                        'created_at',
                    ])
                    ->latest(),
            ])
            ->select([
                'id',
                'rider_id',
                'status',
                'service_type',
                'package_category',
                'package_description',
                'recipient_name',
                'recipient_phone',
                'delivery_instructions',
                'delivery_pin',
                'pickup_location',
                'destination_location',
                'landmark_note',
                'estimated_distance_km',
                'estimated_fare',
                'payment_method',
                'payment_status',
                'payment_collected_at',
                'created_at',
            ])
            ->selectRaw('ST_Y(pickup_point) as pickup_lat, ST_X(pickup_point) as pickup_lng')
            ->selectRaw('ST_Y(destination_point) as destination_lat, ST_X(destination_point) as destination_lng')
            ->orderByDesc('created_at')
            ->paginate(20);

        if ($user->role !== 'passenger') {
            $trips->getCollection()->transform(function (Trip $trip) {
                $trip->delivery_pin = null;

                return $trip;
            });
        }

        return response()->json($trips);
    }

    public function riderSummary(Request $request)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can view their trip summary.');
        }

        $today = now()->startOfDay();
        $week = now()->subDays(6)->startOfDay();
        $summary = Trip::query()
            ->where('rider_id', $request->user()->id)
            ->where('status', 'completed')
            ->where('completed_at', '>=', $week)
            ->selectRaw(
                'SUM(CASE WHEN completed_at >= ? THEN 1 ELSE 0 END) as trips_today,
                SUM(CASE WHEN completed_at >= ? THEN 1 ELSE 0 END) as trips_this_week,
                SUM(CASE WHEN completed_at >= ? THEN estimated_fare ELSE 0 END) as estimated_fares_today,
                SUM(estimated_fare) as estimated_fares_this_week,
                SUM(CASE WHEN completed_at >= ? THEN estimated_distance_km ELSE 0 END) as distance_today_km,
                SUM(estimated_distance_km) as distance_this_week_km',
                [$today, $week, $today, $today],
            )
            ->first();

        return response()->json([
            'trips_today' => (int) $summary->trips_today,
            'trips_this_week' => (int) $summary->trips_this_week,
            'estimated_fares_today' => round((float) $summary->estimated_fares_today, 2),
            'estimated_fares_this_week' => round((float) $summary->estimated_fares_this_week, 2),
            'distance_today_km' => round((float) $summary->distance_today_km, 2),
            'distance_this_week_km' => round((float) $summary->distance_this_week_km, 2),
        ]);
    }

    public function navigation(Request $request, Trip $trip, TripRoutingService $routing)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can request rider navigation.');
        }

        if ((int) $trip->rider_id !== (int) $request->user()->id) {
            abort(403, 'You are not assigned to this trip.');
        }

        if (! in_array($trip->status, ['accepted', 'arrived', 'started'], true)) {
            abort(422, 'Navigation is only available for an active trip.');
        }

        $validated = $request->validate([
            'latitude' => 'required|numeric|between:-90,90',
            'longitude' => 'required|numeric|between:-180,180',
        ]);

        $target = $trip->status === 'started' ? 'destination' : 'pickup';
        $destination = $target === 'pickup'
            ? DB::selectOne(
                'SELECT ST_Y(pickup_point) as latitude, ST_X(pickup_point) as longitude FROM trips WHERE id = ?',
                [$trip->id],
            )
            : DB::selectOne(
                'SELECT ST_Y(destination_point) as latitude, ST_X(destination_point) as longitude FROM trips WHERE id = ?',
                [$trip->id],
            );

        try {
            $route = $routing->route(
                (float) $validated['latitude'],
                (float) $validated['longitude'],
                (float) $destination->latitude,
                (float) $destination->longitude,
            );
        } catch (TripRoutingException $exception) {
            return response()->json(['message' => $exception->getMessage()], $exception->httpStatus);
        }

        return response()->json([
            'target' => $target,
            'distance_km' => $route['distance_km'],
            'duration_minutes' => $route['duration_minutes'],
            'geometry' => $route['geometry'],
        ]);
    }

    public function requestRide(Request $request, TripRoutingService $routing)
    {
        if ($request->user()->role !== 'passenger') {
            abort(403, 'Only passengers can request trips.');
        }

        $validated = $this->validateCoordinates($request);
        $request->validate([
            'pickup_location' => 'nullable|string|max:255',
            'landmark_note' => 'nullable|string|max:255',
            'destination_location' => 'required|string|max:255',
            'payment_method' => 'sometimes|string|in:cash,wallet,mobile_money',
            'service_type' => 'sometimes|string|in:ride,delivery',
            'package_category' => 'nullable|string|max:50',
            'package_description' => 'required_if:service_type,delivery|nullable|string|max:255',
            'recipient_name' => 'required_if:service_type,delivery|nullable|string|max:100',
            'recipient_phone' => 'required_if:service_type,delivery|nullable|string|max:30',
            'delivery_instructions' => 'nullable|string|max:255',
        ]);

        $serviceType = $request->input('service_type', 'ride');

        try {
            $quote = $this->calculateQuote($validated, $routing, $serviceType);
        } catch (TripRoutingException $exception) {
            return response()->json(['message' => $exception->getMessage()], $exception->httpStatus);
        }

        $pickupLng = (float) $validated['pickup_lng'];
        $pickupLat = (float) $validated['pickup_lat'];
        $destLng = (float) $validated['destination_lng'];
        $destLat = (float) $validated['destination_lat'];
        $deliveryPin = $serviceType === 'delivery' ? (string) random_int(1000, 9999) : null;

        $rawIdempotencyKey = $request->header('Idempotency-Key');
        $idempotencyKey = is_string($rawIdempotencyKey) ? substr(trim($rawIdempotencyKey), 0, 120) : '';
        if ($idempotencyKey !== '') {
            $existingByKey = Trip::query()
                ->where('passenger_id', $request->user()->id)
                ->where('idempotency_key', $idempotencyKey)
                ->first();
            if ($existingByKey) {
                return response()->json([
                    'id' => $existingByKey->id,
                    'status' => $existingByKey->status,
                    'estimated_fare' => (float) $existingByKey->estimated_fare,
                    'estimated_distance_km' => (float) $existingByKey->estimated_distance_km,
                    'route_geometry' => $existingByKey->route_geometry,
                    'payment_method' => $existingByKey->payment_method,
                    'idempotent_replay' => true,
                ]);
            }
        }

        $trip = DB::transaction(function () use ($request, $quote, $serviceType, $deliveryPin, $pickupLng, $pickupLat, $destLng, $destLat, $idempotencyKey) {
            $passenger = User::query()->whereKey($request->user()->id)->lockForUpdate()->firstOrFail();

            $existingActiveTrip = Trip::query()
                ->where('passenger_id', $passenger->id)
                ->whereIn('status', ['searching', 'accepted', 'arrived', 'started'])
                ->exists();

            if ($existingActiveTrip) {
                throw ValidationException::withMessages([
                    'trip' => ['You already have an active ride request in progress.'],
                ]);
            }

            $paymentMethod = $request->input('payment_method', $passenger->payment_method ?: 'cash');
            if ($paymentMethod === 'wallet' && (float) $passenger->wallet_balance < (float) $quote['estimated_fare']) {
                throw ValidationException::withMessages([
                    'payment_method' => ['Insufficient wallet balance for this trip estimate.'],
                ]);
            }

            $created = Trip::create([
                'passenger_id' => $passenger->id,
                'pickup_location' => $request->input('pickup_location') ?: 'Current Location',
                'landmark_note' => $request->input('landmark_note'),
                'destination_location' => $request->input('destination_location'),
                'pickup_point' => DB::raw(sprintf("ST_GeomFromText('POINT(%F %F)', 4326)", $pickupLng, $pickupLat)),
                'destination_point' => DB::raw(sprintf("ST_GeomFromText('POINT(%F %F)', 4326)", $destLng, $destLat)),
                'status' => 'searching',
                'service_type' => $serviceType,
                'package_category' => $request->input('package_category'),
                'package_description' => $request->input('package_description'),
                'recipient_name' => $request->input('recipient_name'),
                'recipient_phone' => $request->input('recipient_phone'),
                'delivery_instructions' => $request->input('delivery_instructions'),
                'delivery_pin' => $deliveryPin,
                'estimated_fare' => $quote['estimated_fare'],
                'estimated_distance_km' => $quote['estimated_distance_km'],
                'route_geometry' => $quote['route_geometry'],
                'payment_method' => $paymentMethod,
            ]);

            if ($idempotencyKey !== '') {
                $created->forceFill(['idempotency_key' => $idempotencyKey])->save();
            }

            return $created;
        });

        $freshLocationCutoff = now()->subMinutes((int) config('ride.rider_location_freshness_minutes'));
        $busyRiderIds = Trip::query()
            ->whereIn('status', ['accepted', 'arrived', 'started'])
            ->whereNotNull('rider_id')
            ->pluck('rider_id')
            ->all();
        $dispatchedRiderIds = Trip::query()
            ->where('status', 'searching')
            ->whereNotNull('dispatch_rider_id')
            ->where('dispatch_expires_at', '>', now())
            ->pluck('dispatch_rider_id')
            ->all();
        $debtBlockedRiderIds = DriverWallet::query()
            ->whereColumn('balance', '<=', 'debt_limit')
            ->pluck('driver_id')
            ->all();
        $excludedRiderIds = array_values(array_unique(array_merge($busyRiderIds, $dispatchedRiderIds, $debtBlockedRiderIds)));

        $riders = User::query()
            ->with(['riderLocation' => function ($query) {
                $query->where('is_online', true);
            }])
            ->whereHas('riderProfile', function ($query) {
                $query->where('verification_status', 'approved');
            })
            ->where('role', 'rider')
            ->where('status', 'active')
            ->where('is_suspended', false)
            ->when(! empty($excludedRiderIds), fn ($query) => $query->whereNotIn('id', $excludedRiderIds))
            ->get(['id', 'rider_request_radius_km']);
        $eligibleRiders = [];
        $fallbackRiders = [];

        foreach ($riders as $rider) {
            $location = $rider->riderLocation;

            if (! $location || $location->updated_at->lt($freshLocationCutoff)) {
                $fallbackRiders[] = ['id' => $rider->id, 'distance' => PHP_FLOAT_MAX];
                continue;
            }

            $distance = $this->distanceInKilometers(
                (float) $validated['pickup_lat'],
                (float) $validated['pickup_lng'],
                (float) $location->latitude,
                (float) $location->longitude,
            );
            $radius = max(1, (int) ($rider->rider_request_radius_km ?: 10));

            if ($distance <= $radius) {
                $eligibleRiders[] = ['id' => $rider->id, 'distance' => $distance];
            }
        }

        usort($eligibleRiders, fn (array $left, array $right) => $left['distance'] <=> $right['distance']);
        usort($fallbackRiders, fn (array $left, array $right) => $left['distance'] <=> $right['distance']);

        $onlineRiderIds = array_values(array_unique(array_merge(
            array_column($eligibleRiders, 'id'),
            array_column($fallbackRiders, 'id'),
        )));

        if (empty($onlineRiderIds)) {
            $trip->update(['status' => 'cancelled']);

            return response()->json(['message' => 'No Kekes are currently online.'], 404);
        }

        // Immediately assign and alert the nearest online driver (0ms latency, no waiting for queue worker)
        $firstRiderId = array_shift($onlineRiderIds);
        $timeoutSeconds = 60;

        $trip->update([
            'dispatch_rider_id' => $firstRiderId,
            'dispatch_expires_at' => now()->addSeconds($timeoutSeconds),
        ]);

        try {
            event(new TripRequested($trip, $firstRiderId, $timeoutSeconds));
        } catch (BroadcastException $exception) {
            report($exception);
        }

        $firstRider = User::find($firstRiderId);
        if ($firstRider) {
            app(FirebasePushService::class)->sendTripRequest(
                $firstRider,
                $trip,
                $timeoutSeconds,
            );
        }

        // Trigger subsequent fallback dispatch cascade for remaining drivers after timeout
        DispatchRideJob::dispatch($trip, $onlineRiderIds)->delay(now()->addSeconds($timeoutSeconds));

        return response()->json([
            'id' => $trip->id,
            'status' => $trip->status,
            'service_type' => $trip->service_type,
            'recipient_name' => $trip->recipient_name,
            'recipient_phone' => $trip->recipient_phone,
            'delivery_pin' => $trip->delivery_pin,
            'estimated_fare' => $trip->estimated_fare,
            'estimated_distance_km' => $trip->estimated_distance_km,
            'route_geometry' => $trip->route_geometry,
            'payment_method' => $trip->payment_method,
        ], 201);
    }

    public function accept(Request $request, Trip $trip)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can accept trips.');
        }

        if (! $request->user()->riderProfile()
            ->where('verification_status', 'approved')
            ->exists()) {
            abort(403, 'Your account must be approved before accepting trips.');
        }

        $trip = DB::transaction(function () use ($request, $trip) {
            $rider = User::query()->whereKey($request->user()->id)->lockForUpdate()->firstOrFail();

            if ($rider->status !== 'active' || $rider->is_suspended) {
                throw ValidationException::withMessages([
                    'trip' => ['Go online with an active account before accepting trips.'],
                ]);
            }

            if (app(DriverLedgerService::class)->isDebtLimitReached((int) $rider->id)) {
                throw ValidationException::withMessages([
                    'trip' => ['Commission limit reached. Top up to go back online.'],
                ]);
            }

            $trip = Trip::query()->whereKey($trip->id)->lockForUpdate()->firstOrFail();

            if ($trip->status !== 'searching') {
                throw ValidationException::withMessages([
                    'trip' => ['This trip is no longer available.'],
                ]);
            }

            $riderActiveTrip = Trip::query()
                ->where('rider_id', $rider->id)
                ->whereIn('status', ['accepted', 'arrived', 'started'])
                ->exists();

            if ($riderActiveTrip) {
                throw ValidationException::withMessages([
                    'trip' => ['You cannot accept a new ride while another trip is in progress.'],
                ]);
            }

            if ($trip->dispatch_rider_id !== null && (int) $trip->dispatch_rider_id !== (int) $rider->id) {
                throw ValidationException::withMessages([
                    'trip' => ['This ride is assigned to another rider.'],
                ]);
            }

            if ($trip->dispatch_expires_at !== null && $trip->dispatch_expires_at->isPast()) {
                throw ValidationException::withMessages([
                    'trip' => ['This ride request has expired.'],
                ]);
            }

            $trip->update([
                'status' => 'accepted',
                'rider_id' => $rider->id,
                'dispatch_rider_id' => null,
                'dispatch_expires_at' => null,
            ]);

            return $trip;
        });

        $coords = DB::selectOne('
            SELECT 
                ST_Y(pickup_point) as pickup_lat, 
                ST_X(pickup_point) as pickup_lng,
                ST_Y(destination_point) as destination_lat,
                ST_X(destination_point) as destination_lng
            FROM trips WHERE id = ?
        ', [$trip->id]);

        $trip->load('rider:id,name,phone,avatar_path');

        // Ping the passenger's mobile app over WebSockets to let them know the driver is on the way
        try {
            event(new TripAccepted($trip));
        } catch (BroadcastException $exception) {
            report($exception);
        }

        return response()->json([
            'id' => $trip->id,
            'status' => $trip->status,
            'rider_id' => $trip->rider_id,
            'service_type' => $trip->service_type,
            'package_category' => $trip->package_category,
            'package_description' => $trip->package_description,
            'recipient_name' => $trip->recipient_name,
            'recipient_phone' => $trip->recipient_phone,
            'delivery_instructions' => $trip->delivery_instructions,
            'payment_method' => $trip->payment_method,
            'payment_status' => $trip->payment_status,
            'estimated_fare' => (float) $trip->estimated_fare,
            'estimated_distance_km' => (float) $trip->estimated_distance_km,
            'pickup_latitude' => $coords->pickup_lat,
            'pickup_longitude' => $coords->pickup_lng,
            'destination_latitude' => $coords->destination_lat,
            'destination_longitude' => $coords->destination_lng,
            'destination_location' => $trip->destination_location,
            'landmark_note' => $trip->landmark_note,
        ]);
    }

    public function decline(Request $request, Trip $trip)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can decline trip requests.');
        }

        DB::transaction(function () use ($request, $trip) {
            $lockedTrip = Trip::query()->whereKey($trip->id)->lockForUpdate()->firstOrFail();

            if (
                $lockedTrip->status === 'searching'
                && (int) $lockedTrip->dispatch_rider_id === (int) $request->user()->id
            ) {
                $lockedTrip->update([
                    'dispatch_rider_id' => null,
                    'dispatch_expires_at' => null,
                ]);
            }
        });

        return response()->json(['declined' => true]);
    }

    public function collectCashPayment(Request $request, Trip $trip)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can record cash payments.');
        }

        $trip = DB::transaction(function () use ($request, $trip) {
            $trip = Trip::query()->whereKey($trip->id)->lockForUpdate()->firstOrFail();

            if ((int) $trip->rider_id !== (int) $request->user()->id) {
                abort(403, 'You are not assigned to this trip.');
            }

            if ($trip->status !== 'completed') {
                throw ValidationException::withMessages([
                    'trip' => ['Cash payment can only be recorded after the trip is completed.'],
                ]);
            }

            if ($trip->payment_method !== 'cash') {
                throw ValidationException::withMessages([
                    'payment_method' => ['This trip does not use cash payment.'],
                ]);
            }

            if ($trip->payment_status !== 'collected') {
                $trip->update([
                    'payment_status' => 'collected',
                    'payment_collected_at' => now(),
                ]);
            }

            return $trip->fresh();
        });

        return response()->json([
            'id' => $trip->id,
            'payment_method' => $trip->payment_method,
            'payment_status' => $trip->payment_status,
            'payment_collected_at' => $trip->payment_collected_at?->toIso8601String(),
        ]);
    }

    public function updateStatus(Request $request, Trip $trip)
    {
        if ($request->user()->role !== 'rider') {
            abort(403, 'Only riders can update trip status.');
        }

        $validated = $request->validate([
            'status' => 'required|in:arrived,started,completed',
            'delivery_pin' => 'nullable|string|size:4',
        ]);

        $trip = DB::transaction(function () use ($request, $trip, $validated) {
            $trip = Trip::query()->whereKey($trip->id)->lockForUpdate()->firstOrFail();

            if ((int) $trip->rider_id !== (int) $request->user()->id) {
                abort(403, 'You are not assigned to this trip.');
            }

            $nextStatus = [
                'accepted' => 'arrived',
                'arrived' => 'started',
                'started' => 'completed',
            ][$trip->status] ?? null;

            if ($validated['status'] !== $nextStatus) {
                throw ValidationException::withMessages([
                    'status' => ['The trip cannot move to that status from its current status.'],
                ]);
            }

            if ($trip->service_type === 'delivery' && $validated['status'] === 'completed' && $trip->delivery_pin) {
                $submittedPin = (string) ($validated['delivery_pin'] ?? '');
                if ($submittedPin === '' || ! hash_equals((string) $trip->delivery_pin, $submittedPin)) {
                    throw ValidationException::withMessages([
                        'delivery_pin' => ['Invalid delivery PIN. Ask the recipient or sender for the 4-digit PIN.'],
                    ]);
                }
            }

            $trip->update([
                'status' => $validated['status'],
                ...($validated['status'] === 'completed' ? [
                    'completed_at' => now(),
                    'share_token' => null,
                    'share_expires_at' => null,
                ] : []),
            ]);

            if ($validated['status'] === 'completed') {
                $ledger = app(DriverLedgerService::class);

                if ($trip->payment_method === 'cash') {
                    $ledger->recordCashTripCommission($trip);
                } elseif ($trip->payment_method === 'mobile_money' && $trip->payment_status === 'collected') {
                    $ledger->recordCashlessTripEarning($trip);
                } elseif ($trip->payment_method === 'wallet') {
                    $passenger = User::query()->whereKey($trip->passenger_id)->lockForUpdate()->first();
                    if ($passenger) {
                        $fare = (float) $trip->estimated_fare;
                        if ((float) $passenger->wallet_balance < $fare) {
                            $trip->update(['payment_status' => 'failed']);
                        } else {
                            $passenger->wallet_balance = round((float) $passenger->wallet_balance - $fare, 2);
                            $passenger->save();

                            DB::table('wallet_transactions')->insert([
                                'user_id' => $passenger->id,
                                'type' => 'trip_payment',
                                'amount' => $fare,
                                'description' => 'Payment for Trip #'.$trip->id,
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);

                            $trip->update([
                                'payment_status' => 'collected',
                                'payment_collected_at' => now(),
                            ]);

                            $ledger->recordCashlessTripEarning($trip);
                        }
                    }
                }
            }

            return $trip->fresh();
        });

        $trip->load('rider:id,name,phone,avatar_path');

        try {
            event(new TripStatusUpdated($trip));
        } catch (BroadcastException $exception) {
            report($exception);
        }

        return response()->json([
            'id' => $trip->id,
            'status' => $trip->status,
            'rider_id' => $trip->rider_id,
            'payment_method' => $trip->payment_method,
            'payment_status' => $trip->payment_status,
            'estimated_fare' => (float) $trip->estimated_fare,
        ]);
    }

    public function cancel(Request $request, Trip $trip)
    {
        $user = $request->user();
        if (! in_array($user->role, ['passenger', 'rider'], true)) {
            abort(403, 'Only passengers and riders can cancel trips.');
        }

        $trip = DB::transaction(function () use ($user, $trip) {
            $trip = Trip::query()->whereKey($trip->id)->lockForUpdate()->firstOrFail();

            if ($user->role === 'passenger') {
                if ((int) $trip->passenger_id !== (int) $user->id) {
                    abort(403, 'You are not authorized to cancel this ride request.');
                }

                if ($trip->status !== 'searching') {
                    throw ValidationException::withMessages([
                        'trip' => ['Only ride requests that are still searching can be cancelled.'],
                    ]);
                }
            } else {
                if ((int) $trip->rider_id !== (int) $user->id) {
                    abort(403, 'You are not assigned to this trip.');
                }

                if (! in_array($trip->status, ['accepted', 'arrived'], true)) {
                    throw ValidationException::withMessages([
                        'trip' => ['Only accepted or arrived trips can be cancelled by the driver.'],
                    ]);
                }
            }

            $trip->update([
                'status' => 'cancelled',
                'dispatch_rider_id' => null,
                'dispatch_expires_at' => null,
                'share_token' => null,
                'share_expires_at' => null,
            ]);

            return $trip->fresh();
        });

        try {
            event(new TripStatusUpdated(
                $trip,
                $user->role === 'rider' ? 'Driver cancelled the trip.' : 'Ride request cancelled.',
            ));
        } catch (BroadcastException $exception) {
            report($exception);
        }

        return response()->json([
            'id' => $trip->id,
            'status' => $trip->status,
        ]);
    }

    private function validateCoordinates(Request $request): array
    {
        $validator = validator($request->all(), [
            'pickup_lat' => 'required|numeric|between:-90,90',
            'pickup_lng' => 'required|numeric|between:-180,180',
            'destination_lat' => 'required|numeric|between:-90,90',
            'destination_lng' => 'required|numeric|between:-180,180',
        ]);

        $validator->after(function (Validator $validator) use ($request) {
            if (
                $request->filled('pickup_lat')
                && $request->filled('pickup_lng')
                && $request->filled('destination_lat')
                && $request->filled('destination_lng')
                && (float) $request->input('pickup_lat') === (float) $request->input('destination_lat')
                && (float) $request->input('pickup_lng') === (float) $request->input('destination_lng')
            ) {
                $validator->errors()->add('destination_lat', 'Choose a destination different from your pickup point.');
            }
        });

        return $validator->validate();
    }

    private function calculateQuote(array $coordinates, TripRoutingService $routing, string $serviceType = 'ride'): array
    {
        $route = $routing->route(
            (float) $coordinates['pickup_lat'],
            (float) $coordinates['pickup_lng'],
            (float) $coordinates['destination_lat'],
            (float) $coordinates['destination_lng'],
        );
        $estimatedDistanceKm = $route['distance_km'];
        $surcharge = $serviceType === 'delivery' ? (float) config('ride.delivery_surcharge', 3.00) : 0.0;
        $estimatedFare = round(
            (float) config('ride.base_fare') + $estimatedDistanceKm * (float) config('ride.fare_per_km') + $surcharge,
            2,
        );

        return [
            'estimated_distance_km' => $estimatedDistanceKm,
            'estimated_fare' => $estimatedFare,
            'duration_minutes' => $route['duration_minutes'],
            'route_geometry' => $route['geometry'],
            'currency' => 'GHS',
            'estimate_note' => 'Road route estimate; actual travel time may vary.',
        ];
    }

    private function distanceInKilometers(float $latitudeA, float $longitudeA, float $latitudeB, float $longitudeB): float
    {
        $latitudeDelta = deg2rad($latitudeB - $latitudeA);
        $longitudeDelta = deg2rad($longitudeB - $longitudeA);
        $a = sin($latitudeDelta / 2) ** 2
            + cos(deg2rad($latitudeA)) * cos(deg2rad($latitudeB)) * sin($longitudeDelta / 2) ** 2;

        return 2 * 6371.0088 * asin(min(1, sqrt($a)));
    }
}
