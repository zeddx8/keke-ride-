<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Weekly driver payout queue: every Monday at 08:00 GMT in ADMIN_APPROVAL mode
Schedule::command('keke:payouts-weekly --mode=ADMIN_APPROVAL')
    ->weeklyOn(1, '08:00')
    ->timezone('Africa/Accra')
    ->withoutOverlapping();
