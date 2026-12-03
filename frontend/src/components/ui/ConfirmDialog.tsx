'use client';

import React, { useEffect, useRef } from 'react';
import { AlertCircle } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { Button } from '@/components/ui/primitives';

/** NFR-S2: destructive actions require an explicit confirmation */
export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, confirmLabel, busy, onConfirm, onCancel }) => {
  const { lang } = useApp();
  const cancelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.querySelector('button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--scrim)] p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-[var(--r-lg)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-pop)]"
      >
        <div className="p-5">
          <div className="flex items-center gap-2 text-[15px] font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0 text-[var(--warning)]" />
            {title}
          </div>
          <div className="mt-2 text-[13px] leading-relaxed text-[var(--ink-secondary)]">{message}</div>
        </div>
        <div ref={cancelRef} className="flex justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <Button variant="ghost" onClick={onCancel}>
            {lang === 'tr' ? 'Vazgeç' : 'Cancel'}
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
