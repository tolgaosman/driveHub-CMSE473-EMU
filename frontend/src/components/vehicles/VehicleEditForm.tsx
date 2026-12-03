'use client';

import React, { useState } from 'react';
import { Vehicle } from '@shared/contracts';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { Field, buttonClass, inputClass } from '@/components/ui/primitives';

const TEXT_FIELDS = [
  { id: 'make', en: 'Make', tr: 'Marka' },
  { id: 'model', en: 'Model', tr: 'Model' },
  { id: 'year', en: 'Year', tr: 'Yıl' },
  { id: 'mileageKm', en: 'Mileage (km)', tr: 'Kilometre' },
  { id: 'bodyType', en: 'Body type', tr: 'Kasa tipi' },
  { id: 'engine', en: 'Engine', tr: 'Motor' },
  { id: 'color', en: 'Colour', tr: 'Renk' },
] as const;

const SELECT_FIELDS = [
  { id: 'fuel', en: 'Fuel', tr: 'Yakıt', options: ['Petrol', 'Diesel', 'Hybrid', 'Electric', 'LPG'] },
  { id: 'transmission', en: 'Transmission', tr: 'Vites', options: ['Automatic', 'Manual'] },
] as const;

/** REQ-2.6: every saved change is written to the audit trail with its old and new value */
export const VehicleEditForm: React.FC<{
  vehicle: Vehicle;
  onSaved: () => void;
  onCancel: () => void;
}> = ({ vehicle, onSaved, onCancel }) => {
  const { token, lang, pushToast } = useApp();
  const tr = lang === 'tr';
  const [values, setValues] = useState<Record<string, string>>(() => ({
    make: vehicle.make,
    model: vehicle.model,
    year: String(vehicle.year),
    mileageKm: String(vehicle.mileageKm),
    bodyType: vehicle.bodyType,
    engine: vehicle.engine,
    color: vehicle.color,
    fuel: vehicle.fuel,
    transmission: vehicle.transmission,
    notes: vehicle.notes,
  }));
  const [saving, setSaving] = useState(false);
  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSaving(true);
    try {
      await apiFetch(`/api/vehicles/${vehicle.id}`, {
        method: 'PUT',
        token,
        body: { ...values, year: Number(values.year), mileageKm: Number(values.mileageKm) },
      });
      pushToast(tr ? 'Araç güncellendi' : 'Vehicle updated', vehicle.vin, 'success');
      onSaved();
    } catch (err) {
      pushToast(tr ? 'Güncellenemedi' : 'Update rejected', (err as Error).message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-[var(--r-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {TEXT_FIELDS.map((f) => (
          <Field key={f.id} label={f[lang]} htmlFor={`veh-${f.id}`}>
            <input
              id={`veh-${f.id}`}
              type={f.id === 'year' || f.id === 'mileageKm' ? 'number' : 'text'}
              required
              value={values[f.id]}
              onChange={(e) => set(f.id, e.target.value)}
              className={inputClass}
            />
          </Field>
        ))}
        {SELECT_FIELDS.map((f) => (
          <Field key={f.id} label={f[lang]} htmlFor={`veh-${f.id}`}>
            <select
              id={`veh-${f.id}`}
              value={values[f.id]}
              onChange={(e) => set(f.id, e.target.value)}
              className={inputClass}
            >
              {f.options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </Field>
        ))}
      </div>
      <Field label={tr ? 'Notlar' : 'Notes'} htmlFor="veh-notes">
        <input id="veh-notes" value={values.notes} onChange={(e) => set('notes', e.target.value)} className={inputClass} />
      </Field>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={buttonClass('ghost', 'sm')}>
          {tr ? 'Vazgeç' : 'Cancel'}
        </button>
        <button type="submit" disabled={saving} className={buttonClass('primary', 'sm')}>
          {saving ? (tr ? 'Kaydediliyor…' : 'Saving…') : tr ? 'Kaydet' : 'Save changes'}
        </button>
      </div>
    </form>
  );
};
