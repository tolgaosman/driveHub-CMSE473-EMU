<?php

namespace App\Mail;

use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;

/** REQ-10.2: plain-text transactional e-mail */
abstract class DriveHubMail extends Mailable
{
    /** @param string[] $lines */
    public function __construct(
        public readonly string $heading,
        public readonly array $lines,
        public readonly ?string $link = null
    ) {}

    public function envelope(): Envelope
    {
        return new Envelope(subject: 'DriveHub · '.$this->heading);
    }

    public function content(): Content
    {
        return new Content(text: 'emails.message');
    }
}
