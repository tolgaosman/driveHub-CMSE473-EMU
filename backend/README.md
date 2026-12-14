# DriveHub Backend

Laravel 13 (PHP 8.4) REST API of DriveHub, with SQLite for storage and Laravel Reverb for the live auction room.

## Run

```sh
composer install
cp .env.example .env
php artisan key:generate
php artisan migrate --seed
php artisan serve
```

`scripts/start-all.ps1` in the repository root starts the API together with Reverb, the scheduler, the web client and the AI service. See the root `README.md`.

## Test

```sh
php artisan test
```
