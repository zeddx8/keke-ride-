<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('trips', function (Blueprint $table) {
            if (! Schema::hasColumn('trips', 'service_type')) {
                $table->enum('service_type', ['ride', 'delivery'])->default('ride')->after('status');
                $table->string('package_category', 50)->nullable()->after('service_type');
                $table->string('package_description', 255)->nullable()->after('package_category');
                $table->string('recipient_name', 100)->nullable()->after('package_description');
                $table->string('recipient_phone', 30)->nullable()->after('recipient_name');
                $table->string('delivery_instructions', 255)->nullable()->after('recipient_phone');
                $table->string('delivery_pin', 10)->nullable()->after('delivery_instructions');
            }
        });
    }

    public function down(): void
    {
        Schema::table('trips', function (Blueprint $table) {
            $table->dropColumn([
                'service_type',
                'package_category',
                'package_description',
                'recipient_name',
                'recipient_phone',
                'delivery_instructions',
                'delivery_pin',
            ]);
        });
    }
};
