'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  CloudOff,
  Loader2,
  Plus,
  RotateCcw,
  ShieldCheck,
  Signal,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  DamageDetection,
  DamageType,
  MANDATORY_ANGLES,
  PhotoAngle,
  Valuation,
  Vehicle,
  validateIso3779Vin,
} from '@shared/contracts';
import { useApp } from '@/context/AppContext';
import { CaptureMetadata, UploadTicket, apiFetch, apiUploadFormData, uploadPhotoResumable } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { formatMoney } from '@/lib/i18n';
import { createSamplePhoto } from '@/lib/samplePhoto';
import { ChecklistEditor, emptyChecklist } from '@/components/inspection/ChecklistEditor';
import { VehicleStage } from '@/components/vehicles/VehicleStage';

type NetMode = '5G' | 'WEAK_3G' | 'OFFLINE';

interface Spec {
  make: string;
  model: string;
  year: string;
  bodyType: string;
  engine: string;
  fuel: string;
  transmission: string;
}

interface DecodedVin {
  make: string;
  model: string;
  year: number | null;
  bodyType: string;
  engine: string;
  fuel: string;
  transmission: string;
  source: 'LOCAL_REGISTRY' | 'NHTSA_VPIC' | 'WMI_FALLBACK';
  checkDigitValid: boolean;
}

interface PhotoJob {
  file: File;
  metadata: CaptureMetadata;
  status: 'queued' | 'uploading' | 'analysing' | 'done' | 'error';
  sentBytes: number;
  ticket?: UploadTicket;
  error?: string;
  warnings: string[];
  annotated?: string;
  inferenceTimeSec?: number;
  engine?: string;
  modelVersion?: string;
}

interface AnalysisResult {
  engine?: string;
  modelVersion?: string;
  inferenceTimeSec?: number;
  quality?: { passed: boolean; warnings?: string[] };
  damages?: DamageDetection[];
  annotatedImageBase64?: string | null;
}

const EMPTY_SPEC: Spec = {
  make: '',
  model: '',
  year: '',
  bodyType: 'Hatchback',
  engine: '',
  fuel: 'Petrol',
  transmission: 'Automatic',
};

const DAMAGE_TYPES: { id: DamageType; deduction: number }[] = [
  { id: 'SCRATCH', deduction: 180 },
  { id: 'DENT', deduction: 300 },
  { id: 'CRACK', deduction: 260 },
  { id: 'BUMPER_CRACK', deduction: 320 },
  { id: 'BROKEN_LIGHT', deduction: 220 },
  { id: 'GLASS_SHATTER', deduction: 380 },
  { id: 'TIRE_FLAT', deduction: 150 },
];

const SAMPLE_VINS = ['WAUZZZ8V4KA098765', 'WVWZZZ1KZ8W123456', 'WDD2050041R456789'];

const fieldClass =
  'w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]';

const megabytes = (bytes: number) => (bytes / 1048576).toFixed(2);

export const InspectorMobileStudioPage: React.FC = () => {
  const { token, lang, currency, exchangeRate, setRoute, bumpDataVersion, pushToast } = useApp();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [netMode, setNetMode] = useState<NetMode>('5G');
  const [browserOnline, setBrowserOnline] = useState(true);
  const [vin, setVin] = useState('');
  const [decoded, setDecoded] = useState<DecodedVin | null>(null);
  const [spec, setSpec] = useState<Spec>(EMPTY_SPEC);
  const [mileage, setMileage] = useState('');
  const [notes, setNotes] = useState('');
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);
  const [jobs, setJobs] = useState<Partial<Record<PhotoAngle, PhotoJob>>>({});
  const [plateBlur, setPlateBlur] = useState(true);
  const [damages, setDamages] = useState<DamageDetection[]>([]);
  const [checklist, setChecklist] = useState(emptyChecklist);
  const [preview, setPreview] = useState<Omit<Valuation, 'id' | 'createdAt'> | null>(null);
  const [previewAngle, setPreviewAngle] = useState<PhotoAngle | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [manual, setManual] = useState<{ angle: PhotoAngle; panel: string; type: DamageType }>({
    angle: 'front',
    panel: '',
    type: 'SCRATCH',
  });
  const positionRef = useRef<CaptureMetadata>({});
  const busyRef = useRef(false);
  // Read through a ref so a routine token renewal does not rerun the lookup and wipe typed details
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const online = browserOnline && netMode !== 'OFFLINE';
  const netRef = useRef({ online, netMode });
  netRef.current = { online, netMode };

  const vinCheck = useMemo(() => validateIso3779Vin(vin), [vin]);
  const needsManualEntry = decoded?.source === 'WMI_FALLBACK';
  const specComplete = Boolean(spec.make.trim() && spec.model.trim() && Number(spec.year) >= 1990);

  const angleList = MANDATORY_ANGLES.map((a) => ({ ...a, job: jobs[a.id] }));
  const uploading = angleList.some((a) => a.job?.status === 'uploading' || a.job?.status === 'analysing');
  const doneCount = angleList.filter((a) => a.job?.status === 'done').length;
  const totalBytes = angleList.reduce((sum, a) => sum + (a.job?.file.size ?? 0), 0);
  const sentBytes = angleList.reduce((sum, a) => sum + (a.job?.sentBytes ?? 0), 0);
  const progressPct = totalBytes ? Math.round((sentBytes / totalBytes) * 100) : 0;
  const pendingDamages = damages.filter((d) => d.confirmedByInspector === null).length;
  const analysed = angleList.filter((a) => a.job?.inferenceTimeSec !== undefined);
  const avgInference = analysed.length
    ? analysed.reduce((sum, a) => sum + (a.job?.inferenceTimeSec ?? 0), 0) / analysed.length
    : 0;
  const shownAngle = previewAngle ?? angleList.find((a) => a.job?.annotated)?.id ?? null;
  const shownImage = shownAngle ? jobs[shownAngle]?.annotated : undefined;

  useEffect(() => {
    const sync = () => setBrowserOnline(navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  // REQ-2.2: the server decodes (cache, then NHTSA); unknown VINs fall through to manual entry
  useEffect(() => {
    setDecoded(null);
    setSpec(EMPTY_SPEC);
    const authToken = tokenRef.current;
    if (!vinCheck.valid || !authToken) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ decoded: DecodedVin }>(`/api/vin/${vinCheck.normalized}`, { token: authToken });
        if (cancelled) return;
        setDecoded(res.decoded);
        setSpec({
          make: res.decoded.make,
          model: res.decoded.model,
          year: res.decoded.year ? String(res.decoded.year) : '',
          bodyType: res.decoded.bodyType,
          engine: res.decoded.engine,
          fuel: res.decoded.fuel,
          transmission: res.decoded.transmission,
        });
      } catch (err) {
        if (!cancelled) pushToast('VIN lookup failed', (err as Error).message, 'danger');
      }
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [vinCheck.valid, vinCheck.normalized, pushToast]);

  // REQ-3.5: location is optional and only attached when the browser grants it
  useEffect(() => {
    if (step !== 2 || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        positionRef.current = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
        };
      },
      () => {
        positionRef.current = {};
      },
      { timeout: 8000, maximumAge: 60000 }
    );
  }, [step]);

  const changeVin = (value: string) => {
    setVin(value.toUpperCase());
    setVehicleId(null);
    setJobs({});
    setDamages([]);
    setChecklist(emptyChecklist());
    setPreviewAngle(null);
  };

  const patchJob = useCallback((angle: PhotoAngle, patch: Partial<PhotoJob>) => {
    setJobs((prev) => {
      const job = prev[angle];
      return job ? { ...prev, [angle]: { ...job, ...patch } } : prev;
    });
  }, []);

  const processPhoto = useCallback(
    async (angle: PhotoAngle, job: PhotoJob, forVehicle: string, authToken: string) => {
      try {
        patchJob(angle, { status: 'uploading', error: undefined });
        await uploadPhotoResumable(job.file, authToken, {
          angle,
          vehicleId: forVehicle,
          chunkBytes: netRef.current.netMode === 'WEAK_3G' ? 262144 : undefined,
          metadata: job.metadata,
          ticket: job.ticket,
          onTicket: (ticket) => patchJob(angle, { ticket }),
          onProgress: (sent) => patchJob(angle, { sentBytes: sent }),
          beforeChunk: async () => {
            if (netRef.current.netMode === 'WEAK_3G') await new Promise((r) => window.setTimeout(r, 600));
            if (!netRef.current.online) throw new Error('offline');
          },
        });

        patchJob(angle, { status: 'analysing', sentBytes: job.file.size });
        const form = new FormData();
        form.append('file', job.file);
        form.append('angle', angle);
        form.append('vehicleId', forVehicle);
        form.append('plateBlur', plateBlur ? 'true' : 'false');
        const result = await apiUploadFormData<AnalysisResult>('/api/inspections/analyze-photo', form, authToken);

        const stamp = Date.now();
        setDamages((prev) => [
          ...prev.filter((d) => !(d.angle === angle && d.source === 'AI')),
          ...(result.damages ?? []).map((d, i) => ({
            ...d,
            id: `${angle}-${stamp}-${i}`,
            angle,
            confirmedByInspector: null,
          })),
        ]);
        patchJob(angle, {
          status: 'done',
          warnings: result.quality?.warnings ?? [],
          annotated: result.annotatedImageBase64 ?? undefined,
          inferenceTimeSec: result.inferenceTimeSec,
          engine: result.engine,
          modelVersion: result.modelVersion,
        });
      } catch (err) {
        // A dropped connection leaves the photo queued; it resumes from the last confirmed chunk
        const dropped = !netRef.current.online || !navigator.onLine;
        patchJob(angle, dropped ? { status: 'queued' } : { status: 'error', error: (err as Error).message });
      }
    },
    [patchJob, plateBlur]
  );

  // One photo at a time, oldest angle first
  useEffect(() => {
    if (!online || !vehicleId || !token || busyRef.current) return;
    const next = MANDATORY_ANGLES.find((a) => jobs[a.id]?.status === 'queued');
    const job = next ? jobs[next.id] : undefined;
    if (!next || !job) return;
    busyRef.current = true;
    void processPhoto(next.id, job, vehicleId, token).finally(() => {
      busyRef.current = false;
      setJobs((prev) => ({ ...prev }));
    });
  }, [jobs, online, vehicleId, token, processPhoto]);

  const queuePhoto = (angle: PhotoAngle, file: File) => {
    setDamages((prev) => prev.filter((d) => !(d.angle === angle && d.source === 'AI')));
    setJobs((prev) => ({
      ...prev,
      [angle]: {
        file,
        metadata: { capturedAt: new Date(file.lastModified || Date.now()).toISOString(), ...positionRef.current },
        status: 'queued',
        sentBytes: 0,
        warnings: [],
      },
    }));
  };

  const fillWithSamples = async () => {
    try {
      for (const angle of angleList.filter((a) => !a.job)) {
        queuePhoto(angle.id, await createSamplePhoto(angle.id, vinCheck.normalized));
      }
    } catch (err) {
      pushToast('Sample photos failed', (err as Error).message, 'danger');
    }
  };

  const registerVehicle = async () => {
    if (!token || !specComplete || !vinCheck.valid) return;
    if (vehicleId) {
      setStep(2);
      return;
    }
    if (!(Number(mileage) >= 0) || mileage === '') {
      pushToast('Mileage required', 'Enter the odometer reading before taking photos.', 'warning');
      return;
    }
    setRegistering(true);
    try {
      const res = await apiFetch<{ vehicle: Vehicle; existing?: boolean }>('/api/vehicles', {
        method: 'POST',
        token,
        body: {
          vin: vinCheck.normalized,
          make: spec.make.trim(),
          model: spec.model.trim(),
          year: Number(spec.year),
          bodyType: spec.bodyType,
          engine: spec.engine || undefined,
          fuel: spec.fuel,
          transmission: spec.transmission,
          mileageKm: Number(mileage),
          notes,
        },
      });
      if (res.vehicle.status === 'IN_AUCTION' || res.vehicle.status === 'SOLD') {
        pushToast('Vehicle cannot be inspected', 'This VIN is already listed or sold.', 'warning');
        return;
      }
      if (res.existing) {
        pushToast('VIN already in stock', 'This inspection will be added to the existing record.', 'info');
      }
      setVehicleId(res.vehicle.id);
      bumpDataVersion();
      setStep(2);
    } catch (err) {
      pushToast('Registration failed', (err as Error).message, 'danger');
    } finally {
      setRegistering(false);
    }
  };

  useEffect(() => {
    if (!token || !specComplete) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ valuation: Omit<Valuation, 'id' | 'createdAt'> }>('/api/valuations/preview', {
          method: 'POST',
          token,
          body: { make: spec.make, year: Number(spec.year), mileageKm: Number(mileage) || 0, damages },
        });
        if (!cancelled) setPreview(res.valuation);
      } catch {
        if (!cancelled) setPreview(null);
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [token, specComplete, spec.make, spec.year, mileage, damages]);

  const setConfirmation = (id: string, confirmed: boolean) => {
    setDamages((prev) => prev.map((d) => (d.id === id ? { ...d, confirmedByInspector: confirmed } : d)));
  };

  const addManualDamage = () => {
    if (!manual.panel.trim()) {
      pushToast('Panel required', 'Name the panel that is damaged.', 'warning');
      return;
    }
    setDamages((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        angle: manual.angle,
        panel: manual.panel.trim(),
        type: manual.type,
        confidence: 1,
        bbox: { x: 45, y: 45, width: 12, height: 11 },
        source: 'MANUAL',
        confirmedByInspector: true,
        estimatedDeductionGbp: DAMAGE_TYPES.find((t) => t.id === manual.type)?.deduction ?? 200,
      },
    ]);
    setManual((m) => ({ ...m, panel: '' }));
  };

  const blocker =
    doneCount < MANDATORY_ANGLES.length
      ? `${MANDATORY_ANGLES.length - doneCount} of 8 angles still missing (REQ-3.1)`
      : pendingDamages > 0
      ? `Accept or reject ${pendingDamages} AI finding(s) first (NFR-S1)`
      : null;

  const handleFinalize = async () => {
    if (!token || !vehicleId || blocker) return;
    setFinalizing(true);
    try {
      const res = await apiFetch<{ vehicle: Vehicle }>('/api/inspections/complete', {
        method: 'POST',
        token,
        body: {
          vehicleId,
          notes,
          mileageKm: Number(mileage),
          plateBlurEnabled: plateBlur,
          inferenceTimeSec: Number(avgInference.toFixed(2)),
          modelVersion: analysed[0]?.job?.modelVersion,
          checklist,
          damages,
        },
      });
      bumpDataVersion();
      pushToast(
        'Inspection finalized',
        `${res.vehicle.year} ${res.vehicle.make} ${res.vehicle.model} · ${formatMoney(
          res.vehicle.valuation?.suggestedPrice ?? 0,
          currency,
          exchangeRate
        )}`,
        'success'
      );
      setRoute('inventory');
    } catch (err) {
      pushToast('Finalization failed', (err as Error).message, 'danger');
    } finally {
      setFinalizing(false);
    }
  };

  const title = decoded && specComplete ? `${spec.make} ${spec.model} ${spec.year}` : 'VIN entry';

  return (
    <div className="flex flex-col gap-3 lg:h-full">
      {/* Header + Network Simulator Toggle */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h1 className="text-lg font-semibold leading-tight text-[var(--ink-primary)]">
            {lang === 'tr' ? 'Saha ekspertizi' : 'Field inspection'}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
            {lang === 'tr'
              ? 'Eksperin telefonundaki 3 adımlı akış: VIN okutma, çevrimdışı devam eden 8 açı yükleme ve hasar onayı.'
              : 'The inspector’s 3-step phone flow: VIN scan, 8-angle upload that resumes offline, and damage review.'}
          </p>
        </div>

        {/* Network Condition Simulator */}
        {DEMO_MODE && (
          <div role="radiogroup" aria-label="Network" className="flex h-8 items-center rounded-[var(--r-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5 text-xs">
            {(
              [
                { id: '5G', label: '5G Online', icon: Wifi },
                { id: 'WEAK_3G', label: 'Weak 3G', icon: Signal },
                { id: 'OFFLINE', label: 'Offline Yard', icon: WifiOff },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = netMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setNetMode(item.id)}
                  className={`inline-flex h-full items-center gap-1.5 rounded-[3px] px-2.5 transition-colors duration-100 ${
                    active
                      ? 'bg-[var(--bg-surface-subtle)] font-medium text-[var(--ink-primary)]'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      !active
                        ? 'text-[var(--ink-muted)]'
                        : item.id === 'OFFLINE'
                        ? 'text-[var(--danger)]'
                        : item.id === 'WEAK_3G'
                        ? 'text-[var(--warning)]'
                        : 'text-[var(--success)]'
                    }`}
                  />
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Split: Interactive Phone Frame + Live Pipeline Telemetry */}
      <div className="grid grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)]">
        {/* Realistic Mobile Device Frame (Upgraded m1 & m2) */}
        <div className="flex justify-center lg:col-span-4 lg:min-h-0">
          <div className="flex w-full max-w-[330px] flex-col overflow-hidden rounded-[28px] border-[6px] lg:h-full lg:max-h-[680px] lg:min-h-[26rem] border-[#000] ring-1 ring-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
            {/* Phone Status Bar */}
            <div className="flex items-center justify-between bg-[var(--bg-surface)] px-5 py-1 text-[11px] font-semibold text-[var(--ink-primary)]">
              <span className="font-mono-num">DriveHub</span>
              <span className="flex items-center gap-1.5 font-mono-num">
                {!online ? (
                  <span className="text-[var(--danger)]">OFFLINE</span>
                ) : netMode === 'WEAK_3G' ? (
                  <span className="text-[var(--warning)]">Weak signal</span>
                ) : (
                  <span className="text-[var(--success)]">Online</span>
                )}
              </span>
            </div>

            {/* Mobile App Bar */}
            <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-2 pt-0.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold">
                    {step === 1
                      ? 'New Inspection'
                      : step === 2
                      ? 'Capture 8 Angles'
                      : 'Damage report'}
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)]">
                    Step {step} of 3 · {title}
                  </div>
                </div>
                <div className="flex gap-1">
                  {[1, 2, 3].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStep(s as 1 | 2 | 3)}
                      disabled={s > 1 && !vehicleId}
                      className={`h-1.5 w-6 rounded-full transition-colors ${
                        step === s ? 'bg-[var(--brand)]' : 'bg-[var(--border-strong)]'
                      }`}
                      aria-label={`Step ${s}`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Mobile Screen Content */}
            <div className="min-h-[24rem] space-y-2 p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {step === 1 && (
                <motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} className="space-y-2">
                  <div>
                    <label htmlFor="insp-vin" className="text-[11px] font-semibold text-[var(--ink-muted)]">
                      VIN (17 characters · ISO 3779)
                    </label>
                    <input
                      id="insp-vin"
                      type="text"
                      maxLength={17}
                      value={vin}
                      disabled={uploading}
                      onChange={(e) => changeVin(e.target.value)}
                      className={`${fieldClass} mt-1 font-mono-num font-semibold uppercase`}
                    />
                    {vin.length > 0 && !vinCheck.valid && (
                      <p className="mt-1 text-[11px] font-medium text-[var(--danger)]">{vinCheck.error}</p>
                    )}
                  </div>

                  {DEMO_MODE && (
                    <div className="flex flex-wrap gap-1">
                      {SAMPLE_VINS.map((sample) => (
                        <button
                          key={sample}
                          type="button"
                          onClick={() => changeVin(sample)}
                          disabled={uploading}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono-num text-[10px] text-[var(--ink-secondary)] hover:border-[var(--brand)]"
                        >
                          {sample.slice(0, 6)}…{sample.slice(-4)}
                        </button>
                      ))}
                    </div>
                  )}

                  {decoded && (
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--ink-primary)]">
                          {needsManualEntry ? 'Enter details manually' : 'Decoded vehicle'}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono-num text-[10px] font-semibold ${
                            needsManualEntry
                              ? 'bg-[var(--warning-bg)] text-[var(--warning)]'
                              : 'bg-[var(--success-bg)] text-[var(--success)]'
                          }`}
                        >
                          {needsManualEntry ? 'Decoder unavailable' : decoded.checkDigitValid ? 'Check digit OK' : 'VIN valid'}
                        </span>
                      </div>
                      {needsManualEntry ? (
                        <div className="grid grid-cols-2 gap-1.5">
                          {(['make', 'model', 'year', 'engine'] as const).map((key) => (
                            <input
                              key={key}
                              type={key === 'year' ? 'number' : 'text'}
                              value={spec[key]}
                              disabled={Boolean(vehicleId)}
                              onChange={(e) => setSpec((p) => ({ ...p, [key]: e.target.value }))}
                              placeholder={key[0].toUpperCase() + key.slice(1)}
                              aria-label={key}
                              className={fieldClass}
                            />
                          ))}
                          {(
                            [
                              ['bodyType', ['Hatchback', 'Saloon', 'SUV', 'Crossover', 'Liftback', 'Pickup']],
                              ['fuel', ['Petrol', 'Diesel', 'Hybrid', 'Electric', 'LPG']],
                              ['transmission', ['Automatic', 'Manual']],
                            ] as const
                          ).map(([key, options]) => (
                            <select
                              key={key}
                              value={spec[key]}
                              disabled={Boolean(vehicleId)}
                              onChange={(e) => setSpec((p) => ({ ...p, [key]: e.target.value }))}
                              aria-label={key}
                              className={fieldClass}
                            >
                              {options.map((o) => (
                                <option key={o}>{o}</option>
                              ))}
                            </select>
                          ))}
                        </div>
                      ) : (
                        <div className="divide-y divide-dashed divide-[var(--border-subtle)] text-xs">
                          {(
                            [
                              ['Make', spec.make],
                              ['Model', spec.model],
                              ['Year', spec.year],
                              ['Engine', spec.engine],
                            ] as const
                          ).map(([label, value]) => (
                            <div key={label} className="flex justify-between py-0.5">
                              <span className="text-[var(--ink-muted)]">{label}</span>
                              <strong>{value}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <label htmlFor="insp-km" className="text-[11px] font-semibold text-[var(--ink-muted)]">
                      Mileage (km)
                    </label>
                    <input
                      id="insp-km"
                      type="number"
                      min={0}
                      value={mileage}
                      onChange={(e) => setMileage(e.target.value)}
                      className={`${fieldClass} mt-1 font-mono-num font-semibold`}
                    />
                  </div>

                  <div>
                    <label htmlFor="insp-notes" className="text-[11px] font-semibold text-[var(--ink-muted)]">
                      Inspector notes
                    </label>
                    <textarea
                      id="insp-notes"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className={`${fieldClass} mt-1`}
                    />
                  </div>

                  <button
                    type="button"
                    disabled={!decoded || !specComplete || mileage === '' || registering || !online}
                    onClick={registerVehicle}
                    className="w-full rounded-md bg-[var(--brand)] py-2 text-xs font-semibold text-white transition-transform active:translate-y-px disabled:opacity-45"
                  >
                    {registering ? 'Registering…' : 'Continue to 8-angle photos →'}
                  </button>
                </motion.div>
              )}

              {step === 2 && (
                <motion.div initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    {angleList.map(({ id, labelEn, labelTr, job }) => {
                      const busy = job?.status === 'uploading' || job?.status === 'analysing';
                      return (
                        <label
                          key={id}
                          className={`flex h-11 cursor-pointer flex-col items-center justify-center rounded-md border-2 text-xs font-semibold transition-colors ${
                            job?.status === 'done'
                              ? 'border-[var(--success)]/30 bg-[var(--success-bg)] text-[var(--success)]'
                              : job?.status === 'error'
                              ? 'border-[var(--danger)]/40 bg-[var(--danger-bg)] text-[var(--danger)]'
                              : 'border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--brand)]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1">
                            {job?.status === 'done' ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : job?.status === 'error' ? (
                              <RotateCcw className="h-3.5 w-3.5" />
                            ) : (
                              <Camera className="h-3.5 w-3.5" />
                            )}
                            {lang === 'tr' ? labelTr : labelEn}
                          </span>
                          {job && job.status !== 'done' && (
                            <span className="text-[10px] font-medium">
                              {job.status === 'uploading'
                                ? `${Math.round((job.sentBytes / job.file.size) * 100)}%`
                                : job.status}
                            </span>
                          )}
                          {job?.warnings[0] && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-[var(--warning)]">
                              <AlertTriangle className="h-3 w-3" /> quality
                            </span>
                          )}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            capture="environment"
                            disabled={busy}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) queuePhoto(id, file);
                              e.target.value = '';
                            }}
                            className="sr-only"
                          />
                        </label>
                      );
                    })}
                  </div>

                  {/* Resumable chunk progress (REQ-3.2, REQ-3.3) */}
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{doneCount} / 8 angles analysed</span>
                      <span className="font-mono-num text-[var(--ink-muted)]">
                        {megabytes(sentBytes)} / {megabytes(totalBytes)} MB
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                      <div
                        style={{ width: `${progressPct}%` }}
                        className={`h-full transition-all duration-300 ${online ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'}`}
                      />
                    </div>
                    {!online && (
                      <div className="mt-2 flex items-start gap-1.5 text-[11px] font-medium text-[var(--warning)]">
                        <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        Offline. Photos stay queued and resume from the last confirmed chunk.
                      </div>
                    )}
                    {angleList
                      .filter((a) => a.job?.error || a.job?.warnings[0])
                      .map((a) => (
                        <p key={a.id} className="mt-1.5 text-[11px] text-[var(--warning)]">
                          <strong>{a.labelEn}:</strong> {a.job?.error ?? a.job?.warnings[0]}
                        </p>
                      ))}
                  </div>

                  <button
                    type="button"
                    aria-pressed={plateBlur}
                    onClick={() => setPlateBlur((p) => !p)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--success)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Plate and face blur: {plateBlur ? 'ON' : 'OFF'}
                  </button>
                  {DEMO_MODE && angleList.some((a) => !a.job) && (
                    <button
                      type="button"
                      onClick={fillWithSamples}
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] py-2 text-xs font-semibold text-[var(--ink-primary)]"
                    >
                      Fill the remaining angles with sample photos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    disabled={doneCount === 0}
                    className="w-full rounded-md bg-[var(--brand)] py-2 text-xs font-semibold text-white transition-transform active:translate-y-px disabled:opacity-45"
                  >
                    Review findings →
                  </button>
                </motion.div>
              )}

              {step === 3 && (
                <motion.div initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} className="space-y-2">
                  {shownImage ? (
                    <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 font-mono-num text-[10px] text-[var(--ink-secondary)]">
                        <span>Annotated frame (REQ-4.4)</span>
                        <select
                          value={shownAngle ?? ''}
                          onChange={(e) => setPreviewAngle(e.target.value as PhotoAngle)}
                          aria-label="Photo angle"
                          className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[10px]"
                        >
                          {angleList
                            .filter((a) => a.job?.annotated)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.labelEn}
                              </option>
                            ))}
                        </select>
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={shownImage} alt={`Annotated ${shownAngle} view`} className="max-h-48 w-full object-contain" />
                    </div>
                  ) : (
                    <VehicleStage
                      make={spec.make}
                      model={spec.model}
                      year={Number(spec.year)}
                      bodyType={spec.bodyType}
                      damages={damages}
                      plateBlur={plateBlur}
                      compact
                    />
                  )}

                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--ink-primary)]">
                        Damage ({damages.filter((d) => d.confirmedByInspector !== false).length})
                      </span>
                      {analysed.length > 0 && (
                        <span className="font-mono-num text-[10px] font-semibold text-[var(--success)]">
                          {avgInference.toFixed(2)} s per photo
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      {damages.length === 0 && (
                        <p className="text-[11px] text-[var(--ink-muted)]">No damage recorded.</p>
                      )}
                      {damages.map((d) => {
                        const rejected = d.confirmedByInspector === false;
                        return (
                          <div
                            key={d.id}
                            className={`flex items-center justify-between gap-1 rounded-md border px-2 py-1.5 text-xs ${
                              rejected
                                ? 'border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] opacity-60'
                                : d.confirmedByInspector === null
                                ? 'border-[var(--warning-line)] bg-[var(--bg-surface)]'
                                : 'border-[var(--success-line)] bg-[var(--bg-surface)]'
                            }`}
                          >
                            <div className={`min-w-0 ${rejected ? 'line-through' : ''}`}>
                              <span className="mr-1.5 rounded bg-[var(--warning-bg)] px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-[var(--warning)]">
                                {d.type}
                              </span>
                              <span className="font-medium text-[var(--ink-primary)]">{d.panel}</span>
                              <span className="ml-1 font-mono-num text-[10px] text-[var(--ink-muted)]">
                                {d.source === 'MANUAL' ? 'manual' : `${Math.round(d.confidence * 100)}%`}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center">
                              <button
                                type="button"
                                onClick={() => setConfirmation(d.id, true)}
                                aria-pressed={d.confirmedByInspector === true}
                                aria-label={`Confirm ${d.type} on ${d.panel}`}
                                className="rounded-md p-1 text-[var(--ink-muted)] hover:text-[var(--success)] aria-pressed:text-[var(--success)]"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmation(d.id, false)}
                                aria-pressed={rejected}
                                aria-label={`Mark ${d.type} on ${d.panel} as false positive`}
                                className="rounded-md p-1 text-[var(--ink-muted)] hover:text-[var(--danger)] aria-pressed:text-[var(--danger)]"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                      <select
                        value={manual.angle}
                        onChange={(e) => setManual((m) => ({ ...m, angle: e.target.value as PhotoAngle }))}
                        aria-label="Manual damage angle"
                        className={fieldClass}
                      >
                        {MANDATORY_ANGLES.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.labelEn}
                          </option>
                        ))}
                      </select>
                      <select
                        value={manual.type}
                        onChange={(e) => setManual((m) => ({ ...m, type: e.target.value as DamageType }))}
                        aria-label="Manual damage type"
                        className={fieldClass}
                      >
                        {DAMAGE_TYPES.map((t) => (
                          <option key={t.id}>{t.id}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={manual.panel}
                        onChange={(e) => setManual((m) => ({ ...m, panel: e.target.value }))}
                        placeholder="Panel, e.g. rear bumper"
                        aria-label="Manual damage panel"
                        className={fieldClass}
                      />
                      <button
                        type="button"
                        onClick={addManualDamage}
                        className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--border-strong)] text-xs font-semibold text-[var(--ink-primary)]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add damage
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                    <div className="text-xs font-semibold text-[var(--ink-primary)]">
                      {lang === 'tr' ? 'Kontrol listesi' : 'Condition checklist'}
                    </div>
                    <ChecklistEditor value={checklist} lang={lang} onChange={setChecklist} />
                  </div>

                  {blocker && <p className="text-[11px] font-medium text-[var(--warning)]">{blocker}</p>}
                  <button
                    type="button"
                    disabled={finalizing || Boolean(blocker) || !online}
                    onClick={handleFinalize}
                    className="w-full rounded-md bg-[var(--brand)] py-2 text-xs font-semibold text-white transition-transform active:translate-y-px disabled:opacity-50"
                  >
                    {finalizing ? 'Finalizing…' : 'Confirm and finalize report ✓'}
                  </button>
                </motion.div>
              )}
            </div>

            {/* Bottom Mobile Tab Bar */}
            <div className="grid grid-cols-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 text-center text-[10px] font-semibold text-[var(--ink-muted)]">
              <span>Home</span>
              <span>Vehicles</span>
              <span className="text-[var(--brand)]">Inspect</span>
              <span>Profile</span>
            </div>
          </div>
        </div>

        {/* Right Side: Real-Time Engineering Pipeline Telemetry */}
        <div className="space-y-3 lg:col-span-8 lg:min-h-0 lg:overflow-y-auto">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="border-b border-[var(--border-subtle)] px-4 py-2">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                {lang === 'tr' ? 'Telefondan sunucuya akış' : 'Phone-to-server pipeline'}
              </h2>
              <p className="mt-0.5 font-mono-num text-[11px] text-[var(--ink-muted)]">
                REQ-2.1 · REQ-3.2/3.3 · REQ-4.3 · NFR-S1
              </p>
            </div>

            <ol className="divide-y divide-[var(--border-subtle)] text-xs">
              {[
                {
                  title: '1. VIN decoder (ISO 3779)',
                  status: !decoded ? 'AWAITING VALID VIN' : needsManualEntry ? 'MANUAL ENTRY' : 'VALIDATED & DECODED',
                  ok: Boolean(decoded) && !needsManualEntry,
                  detail: !decoded
                    ? 'Enter a 17-character VIN without I, O, or Q.'
                    : needsManualEntry
                    ? 'No decoder knows this VIN. The record is queued and retried every hour.'
                    : `${vinCheck.normalized} → ${spec.year} ${spec.make} ${spec.model} (${decoded.source})`,
                },
                {
                  title: '2. Signed chunk upload',
                  status: !online ? 'PAUSED · LOCAL QUEUE' : `${doneCount}/8 ANGLES · ${progressPct}%`,
                  ok: doneCount === 8 && online,
                  detail: 'Each chunk goes to its own signed address that expires after 15 minutes (NFR-SEC6).',
                },
                {
                  title: '3. Damage detection and privacy blur',
                  status: analysed.length ? `${analysed.length} PHOTO(S) · ${avgInference.toFixed(2)} s AVG` : 'IDLE',
                  ok: analysed.length === 8,
                  detail: `${analysed[0]?.job?.modelVersion ?? 'Model reported after the first photo'} · plate/face blur ${
                    plateBlur ? 'on' : 'off'
                  } (REQ-4.7). An inspector confirms every finding (NFR-S1).`,
                },
              ].map((row) => (
                <li key={row.title} className="px-4 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ink-primary)]">{row.title}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-[var(--r-sm)] border px-1.5 py-0.5 font-mono-num text-[10px] ${
                        row.ok
                          ? 'border-[var(--success-line)] bg-[var(--success-bg)] text-[var(--success)]'
                          : 'border-[var(--warning-line)] bg-[var(--warning-bg)] text-[var(--warning)]'
                      }`}
                    >
                      {row.ok && <CheckCircle2 className="h-3 w-3" />}
                      {row.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--ink-secondary)]">{row.detail}</p>
                </li>
              ))}
            </ol>
          </div>

          {/* Live Explainable Valuation Preview */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
                {lang === 'tr' ? 'Anlık değerleme' : 'Live valuation'}{' '}
                <span className="font-mono-num text-[11px] font-normal text-[var(--ink-muted)]">{preview?.modelVersion}</span>
              </h3>
              <span className="font-mono-num text-lg font-medium text-[var(--ink-primary)]">
                {preview ? formatMoney(preview.suggestedPrice, currency, exchangeRate) : '—'}
              </span>
            </div>
            <div className="mt-3 space-y-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
              {!preview && (
                <p className="text-[var(--ink-muted)]">
                  {lang === 'tr' ? 'Araç bilgileri girilince hesaplanır.' : 'Calculated once the vehicle details are in.'}
                </p>
              )}
              {preview?.factors.map((f, i) => (
                <div key={i} className="flex justify-between">
                  <span className="text-[var(--ink-secondary)]">{f.label}</span>
                  <span
                    className={`font-mono-num font-medium ${
                      f.category === 'BASE'
                        ? 'text-[var(--ink-primary)]'
                        : f.deltaGbp >= 0
                        ? 'text-[var(--success)]'
                        : 'text-[var(--danger)]'
                    }`}
                  >
                    {f.category === 'BASE'
                      ? formatMoney(f.deltaGbp, currency, exchangeRate)
                      : `${f.deltaGbp > 0 ? '+' : '−'}${formatMoney(Math.abs(f.deltaGbp), currency, exchangeRate)}`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

