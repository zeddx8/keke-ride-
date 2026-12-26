<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('driver_wallets', function (Blueprint $table) {
            $table->id();
            $table->foreignId('driver_id')->unique()->constrained('users')->cascadeOnDelete();
            $table->decimal('balance', 12, 2)->default(0.00);
            $table->decimal('debt_limit', 12, 2)->default(-50.00);
            $table->string('momo_number', 24)->nullable();
            $table->string('momo_network', 16)->nullable(); // MTN, TELECEL, AT
            $table->boolean('momo_verified')->default(false);
            $table->string('paystack_recipient_code', 120)->nullable();
            $table->boolean('is_payout_pending')->default(false);
            $table->timestamps();
        });

        Schema::create('ledger_transactions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('driver_id')->constrained('users')->cascadeOnDelete();
            $table->foreignId('trip_id')->nullable()->constrained('trips')->nullOnDelete();
            $table->string('type', 32);
            $table->decimal('amount', 12, 2); // signed: + credits driver, - debits driver
            $table->decimal('balance_after', 12, 2);
            $table->string('payment_reference', 120)->nullable()->unique();
            $table->string('description', 500);
            $table->timestamp('created_at')->useCurrent();
            $table->index(['driver_id', 'created_at']);
            $table->index(['type', 'created_at']);
        });

        Schema::create('payout_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('driver_id')->constrained('users')->cascadeOnDelete();
            $table->decimal('amount', 12, 2);
            $table->string('status', 20)->default('PENDING');
            $table->string('momo_number', 24);
            $table->string('momo_network', 16);
            $table->string('paystack_transfer_code', 120)->nullable();
            $table->string('paystack_reference', 120)->nullable()->unique();
            $table->string('failure_reason', 500)->nullable();
            $table->timestamp('requested_at')->useCurrent();
            $table->timestamp('processed_at')->nullable();
            $table->foreignId('processed_by_admin_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->index(['status', 'requested_at']);
            $table->index(['driver_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('payout_requests');
        Schema::dropIfExists('ledger_transactions');
        Schema::dropIfExists('driver_wallets');
    }
};
