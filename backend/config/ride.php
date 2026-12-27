<?php

return [
    'base_fare' => (float) env('RIDE_BASE_FARE', 5.00),
    'fare_per_km' => (float) env('RIDE_FARE_PER_KM', 3.00),
    'delivery_surcharge' => (float) env('RIDE_DELIVERY_SURCHARGE', 3.00),
    'commission_rate' => (float) env('RIDE_COMMISSION_RATE', 0.30),
    'driver_debt_limit' => (float) env('DRIVER_DEBT_LIMIT', -50.00),
    'payout_mode' => env('PAYOUT_MODE', 'ADMIN_APPROVAL'),
    'payout_min_amount' => (float) env('PAYOUT_MIN_AMOUNT', 10.00),
    'rider_location_freshness_minutes' => (int) env('RIDE_LOCATION_FRESHNESS_MINUTES', 5),
    'min_android_version' => env('MIN_ANDROID_VERSION', '1.3.1'),
    'latest_android_version' => env('LATEST_ANDROID_VERSION', '1.3.1'),
    'play_store_url' => env('PLAY_STORE_URL', 'https://play.google.com/store/apps/details?id=com.kekeride.app'),
    'maintenance_mode' => (bool) env('APP_MAINTENANCE_MODE', false),
];
