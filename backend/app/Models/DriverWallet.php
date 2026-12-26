<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DriverWallet extends Model
{
    protected $fillable = [
        'driver_id',
        'balance',
        'debt_limit',
        'momo_number',
        'momo_network',
        'momo_verified',
        'paystack_recipient_code',
        'is_payout_pending',
    ];

    protected function casts(): array
    {
        return [
            'balance' => 'decimal:2',
            'debt_limit' => 'decimal:2',
            'momo_verified' => 'boolean',
            'is_payout_pending' => 'boolean',
        ];
    }

    public function driver()
    {
        return $this->belongsTo(User::class, 'driver_id');
    }

    public function isDebtLimitReached(): bool
    {
        return (float) $this->balance <= (float) $this->debt_limit;
    }
}
