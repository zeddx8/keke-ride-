<?php

namespace App\Console\Commands;

use App\Services\DriverLedgerService;
use Illuminate\Console\Command;

class RunWeeklyDriverPayouts extends Command
{
    protected $signature = 'keke:payouts-weekly {--min= : Minimum balance threshold in GHS} {--mode=ADMIN_APPROVAL : Payout mode (ADMIN_APPROVAL or AUTO_PAYSTACK)}';

    protected $description = 'Queue weekly payouts every Monday for eligible drivers with positive ledger balances';

    public function handle(DriverLedgerService $ledger): int
    {
        $min = $this->option('min') !== null ? (float) $this->option('min') : null;
        $mode = strtoupper((string) ($this->option('mode') ?: 'ADMIN_APPROVAL'));
        $results = $ledger->runScheduledPayouts($min, $mode);

        $this->info("Weekly payouts ({$mode}) processed: {$results['processed']}, skipped: {$results['skipped']}.");

        return self::SUCCESS;
    }
}
