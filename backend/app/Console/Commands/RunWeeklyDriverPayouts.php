<?php

namespace App\Console\Commands;

use App\Services\DriverLedgerService;
use Illuminate\Console\Command;

class RunWeeklyDriverPayouts extends Command
{
    protected $signature = 'keke:payouts-weekly {--min= : Minimum balance threshold in GHS}';

    protected $description = 'Queue or execute weekly payouts for eligible drivers with positive ledger balances';

    public function handle(DriverLedgerService $ledger): int
    {
        $min = $this->option('min') !== null ? (float) $this->option('min') : null;
        $results = $ledger->runScheduledPayouts($min);

        $this->info("Weekly payouts processed: {$results['processed']}, skipped: {$results['skipped']}.");

        return self::SUCCESS;
    }
}
