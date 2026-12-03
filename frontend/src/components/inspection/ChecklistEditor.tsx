'use client';

import React from 'react';
import { CHECKLIST_ITEMS, ChecklistItemId, ChecklistStatus, InspectionChecklist } from '@shared/contracts';

export const emptyChecklist = (): InspectionChecklist =>
  Object.fromEntries(CHECKLIST_ITEMS.map((i) => [i.id, { status: 'OK', note: '' }])) as InspectionChecklist;

const OPTIONS: { id: ChecklistStatus; label: string; active: string }[] = [
  { id: 'OK', label: 'OK', active: 'bg-[var(--success-bg)] text-[var(--success)]' },
  { id: 'ATTENTION', label: '!', active: 'bg-[var(--warning-bg)] text-[var(--warning)]' },
  { id: 'FAIL', label: 'Fail', active: 'bg-[var(--danger-bg)] text-[var(--danger)]' },
];

/** REQ-3.6: condition checklist with a status and an optional note per item */
export const ChecklistEditor: React.FC<{
  value: InspectionChecklist;
  lang: 'en' | 'tr';
  onChange: (next: InspectionChecklist) => void;
}> = ({ value, lang, onChange }) => {
  const set = (id: ChecklistItemId, patch: Partial<InspectionChecklist[ChecklistItemId]>) =>
    onChange({ ...value, [id]: { ...value[id], ...patch } });

  return (
    <ul className="divide-y divide-[var(--border-subtle)]">
      {CHECKLIST_ITEMS.map((item) => {
        const name = lang === 'tr' ? item.labelTr : item.labelEn;
        return (
          <li key={item.id} className="py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--ink-primary)]">{name}</span>
              <div role="radiogroup" aria-label={name} className="flex gap-0.5">
                {OPTIONS.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={value[item.id].status === o.id}
                    aria-label={o.id}
                    onClick={() => set(item.id, { status: o.id })}
                    className={`min-w-9 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      value[item.id].status === o.id ? o.active : 'text-[var(--ink-muted)] hover:bg-[var(--bg-surface-subtle)]'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            {value[item.id].status !== 'OK' && (
              <input
                type="text"
                maxLength={300}
                value={value[item.id].note}
                onChange={(e) => set(item.id, { note: e.target.value })}
                placeholder={lang === 'tr' ? 'Not' : 'Note'}
                aria-label={`${name} note`}
                className="mt-1 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--ink-primary)]"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
};
