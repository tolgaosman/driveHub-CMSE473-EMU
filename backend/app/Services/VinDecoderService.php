<?php

namespace App\Services;

use App\Models\VinCache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;

class VinDecoderService
{
    private const KNOWN_VINS = [
        'WVWZZZ1KZ8W123456' => ['make' => 'Volkswagen', 'model' => 'Golf 1.6 TDI', 'year' => 2008, 'bodyType' => 'Hatchback', 'engine' => '1.6L TDI', 'fuel' => 'Diesel', 'transmission' => 'Manual'],
        'JTDKB20U403012345' => ['make' => 'Toyota', 'model' => 'Prius', 'year' => 2015, 'bodyType' => 'Liftback', 'engine' => '1.8L Hybrid', 'fuel' => 'Hybrid', 'transmission' => 'Automatic'],
        'SJNFAAJ10U1234567' => ['make' => 'Nissan', 'model' => 'Qashqai', 'year' => 2017, 'bodyType' => 'SUV', 'engine' => '1.5L dCi', 'fuel' => 'Diesel', 'transmission' => 'Automatic'],
        'KMHCT41BAEU123456' => ['make' => 'Hyundai', 'model' => 'i20', 'year' => 2014, 'bodyType' => 'Hatchback', 'engine' => '1.4L MPI', 'fuel' => 'Petrol', 'transmission' => 'Automatic'],
        'WBA8E9C50GK123456' => ['make' => 'BMW', 'model' => '320d', 'year' => 2016, 'bodyType' => 'Saloon', 'engine' => '2.0L TwinPower Diesel', 'fuel' => 'Diesel', 'transmission' => 'Automatic'],
        'VF1RFB00X56123456' => ['make' => 'Renault', 'model' => 'Clio', 'year' => 2019, 'bodyType' => 'Hatchback', 'engine' => '1.0L TCe', 'fuel' => 'Petrol', 'transmission' => 'Manual'],
        'JMZKF4W7600123456' => ['make' => 'Mazda', 'model' => 'CX-5', 'year' => 2018, 'bodyType' => 'SUV', 'engine' => '2.2L Skyactiv-D', 'fuel' => 'Diesel', 'transmission' => 'Automatic'],
        'WDD2050041R456789' => ['make' => 'Mercedes-Benz', 'model' => 'C200d AMG Line', 'year' => 2019, 'bodyType' => 'Saloon', 'engine' => '1.6L Diesel', 'fuel' => 'Diesel', 'transmission' => 'Automatic'],
        'WAUZZZ8V4KA098765' => ['make' => 'Audi', 'model' => 'A3 Sportback 35 TFSI', 'year' => 2020, 'bodyType' => 'Hatchback', 'engine' => '1.5L TFSI', 'fuel' => 'Petrol', 'transmission' => 'Automatic'],
    ];

    /** ISO 3779 check digit (position 9), computed from the other sixteen characters */
    public function checkDigit(string $vin): string
    {
        $values = [
            'A' => 1, 'B' => 2, 'C' => 3, 'D' => 4, 'E' => 5, 'F' => 6, 'G' => 7, 'H' => 8,
            'J' => 1, 'K' => 2, 'L' => 3, 'M' => 4, 'N' => 5, 'P' => 7, 'R' => 9,
            'S' => 2, 'T' => 3, 'U' => 4, 'V' => 5, 'W' => 6, 'X' => 7, 'Y' => 8, 'Z' => 9,
        ];
        $weights = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

        $sum = 0;
        foreach (str_split(strtoupper($vin)) as $i => $char) {
            $sum += (is_numeric($char) ? (int) $char : ($values[$char] ?? 0)) * $weights[$i];
        }
        $remainder = $sum % 11;

        return $remainder === 10 ? 'X' : (string) $remainder;
    }

    /** REQ-2.1: ISO 3779 validation (17 alphanumeric chars, no I, O, or Q, check digit) */
    public function validate(string $rawVin): array
    {
        $normalized = strtoupper(trim($rawVin));
        if (strlen($normalized) !== 17) {
            return ['valid' => false, 'normalized' => $normalized, 'error' => 'VIN must be exactly 17 characters (ISO 3779).'];
        }
        if (preg_match('/[IOQ]/', $normalized)) {
            return ['valid' => false, 'normalized' => $normalized, 'error' => 'VIN cannot contain letters I, O, or Q (ISO 3779).'];
        }
        if (! preg_match('/^[A-HJ-NPR-Z0-9]{17}$/', $normalized)) {
            return ['valid' => false, 'normalized' => $normalized, 'error' => 'VIN must contain only alphanumeric characters.'];
        }

        // The check digit is mandatory only for North American VINs (first character 1-5)
        $checkDigitValid = $normalized[8] === $this->checkDigit($normalized);
        if (! $checkDigitValid && preg_match('/^[1-5]/', $normalized)) {
            return ['valid' => false, 'normalized' => $normalized, 'error' => 'VIN check digit (position 9) does not match (ISO 3779).'];
        }

        return ['valid' => true, 'normalized' => $normalized, 'checkDigitValid' => $checkDigitValid];
    }

    /** REQ-2.2 & INT-3: Check vin_caches table -> live NHTSA vPIC -> deterministic WMI fallback */
    public function decode(string $rawVin): ?array
    {
        $check = $this->validate($rawVin);
        if (! $check['valid']) {
            return null;
        }
        $vin = $check['normalized'];

        // 1. Check persistent vin_caches table
        $hasCacheTable = Schema::hasTable('vin_caches');
        $cached = $hasCacheTable ? VinCache::find($vin) : null;
        if ($cached && $cached->source !== 'WMI_FALLBACK') {
            return [
                'source' => $cached->source,
                'checkDigitValid' => $check['checkDigitValid'],
                'vin' => $cached->vin,
                'make' => $cached->make,
                'model' => $cached->model,
                'year' => (int) $cached->year,
                'bodyType' => $cached->body_type,
                'engine' => $cached->engine,
                'fuel' => $cached->fuel,
                'transmission' => $cached->transmission,
                'fromCache' => true,
            ];
        }

        // 2. Known KKTC seeded VINs
        if (isset(self::KNOWN_VINS[$vin])) {
            $item = self::KNOWN_VINS[$vin];
            if ($hasCacheTable) {
                VinCache::updateOrCreate(['vin' => $vin], [
                    'make' => $item['make'],
                    'model' => $item['model'],
                    'year' => $item['year'],
                    'body_type' => $item['bodyType'],
                    'engine' => $item['engine'],
                    'fuel' => $item['fuel'],
                    'transmission' => $item['transmission'],
                    'source' => 'LOCAL_REGISTRY',
                ]);
            }

            return array_merge([
                'vin' => $vin, 'fromCache' => true, 'source' => 'LOCAL_REGISTRY', 'checkDigitValid' => $check['checkDigitValid'],
            ], $item);
        }

        // 3. Live NHTSA vPIC API lookup (skipped in unit tests unless enabled)
        if (config('drivehub.vin_live_lookup')) {
            try {
                $resp = Http::timeout(2.5)->get("https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{$vin}?format=json");
                $row = $resp->json('Results.0');
                if ($resp->successful() && is_array($row) && ! empty($row['Make']) && ! empty($row['Model'])) {
                    $decoded = [
                        'vin' => $vin,
                        'make' => ucwords(strtolower((string) $row['Make'])),
                        'model' => (string) $row['Model'],
                        'year' => (int) (($row['ModelYear'] ?? '') ?: 2019),
                        'bodyType' => str_contains(strtolower((string) ($row['BodyClass'] ?? '')), 'suv') ? 'SUV' : 'Saloon',
                        'engine' => trim(((string) (($row['DisplacementL'] ?? '') ?: '2.0')).'L '.((string) (($row['FuelTypePrimary'] ?? '') ?: 'Petrol'))),
                        'fuel' => str_contains(strtolower((string) ($row['FuelTypePrimary'] ?? '')), 'diesel') ? 'Diesel' : 'Petrol',
                        'transmission' => 'Automatic',
                        'fromCache' => false,
                        'source' => 'NHTSA_VPIC',
                        'checkDigitValid' => $check['checkDigitValid'],
                    ];
                    if ($hasCacheTable) {
                        VinCache::updateOrCreate(['vin' => $vin], [
                            'make' => $decoded['make'],
                            'model' => $decoded['model'],
                            'year' => $decoded['year'],
                            'body_type' => $decoded['bodyType'],
                            'engine' => $decoded['engine'],
                            'fuel' => $decoded['fuel'],
                            'transmission' => $decoded['transmission'],
                            'source' => 'NHTSA_VPIC',
                        ]);
                    }

                    return $decoded;
                }
            } catch (\Throwable) {
                // Offline fallback below (REQ-2.5)
            }
        }

        // 4. Nothing authoritative: suggest only the make and leave the rest for manual entry (REQ-2.5).
        // Not cached, so a later lookup can still succeed.
        $makes = [
            'WVW' => 'Volkswagen', 'WBA' => 'BMW', 'JTD' => 'Toyota', 'SJN' => 'Nissan',
            'WDD' => 'Mercedes-Benz', 'WAU' => 'Audi',
        ];

        return [
            'vin' => $vin,
            'make' => $makes[substr($vin, 0, 3)] ?? '',
            'model' => '',
            'year' => null,
            'bodyType' => 'Hatchback',
            'engine' => '',
            'fuel' => 'Petrol',
            'transmission' => 'Automatic',
            'fromCache' => false,
            'source' => 'WMI_FALLBACK',
            'checkDigitValid' => $check['checkDigitValid'],
        ];
    }
}
