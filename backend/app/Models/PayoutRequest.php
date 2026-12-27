<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class PayoutRequest extends Model
{
    protected $fillable = [
        'driver_id',
        'amount',
        'status',
        'momo_number',
        'momo_network',
        'paystack_transfer_code',
        'paystack_reference',
        'idempotency_key',
        'failure_reason',
        'requested_at',
        'processed_at',
        'processed_by_admin_id',
    ];

    protected function casts(): array
    {
        return [
            'amount' => 'decimal:2',
            'requested_at' => 'datetime',
            'processed_at' => 'datetime',
        ];
    }

    public function driver()
    {
        return $this->belongsTo(User::class, 'driver_id');
    }

    public function processedByAdmin()
    {
        return $this->belongsTo(User::class, 'processed_by_admin_id');
    }
}
