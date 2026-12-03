<?php

namespace App\Services;

use Illuminate\Mail\Mailable;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;

class MailService
{
    /** A mail transport failure must never undo the business action that triggered it */
    public function send(string $to, Mailable $mail): void
    {
        try {
            Mail::to($to)->send($mail);
        } catch (\Throwable $e) {
            Log::error('E-mail delivery failed', ['to' => $to, 'error' => $e->getMessage()]);
        }
    }
}
