<?php

return [
    'base_fare' => (float) env('RIDE_BASE_FARE', 5.00),
    'fare_per_km' => (float) env('RIDE_FARE_PER_KM', 3.00),
    'delivery_surcharge' => (float) env('RIDE_DELIVERY_SURCHARGE', 3.00),
    'commission_rate' => (float) env('RIDE_COMMISSION_RATE', 0.15),
    'rider_location_freshness_minutes' => (int) env('RIDE_LOCATION_FRESHNESS_MINUTES', 5),
];
