export type PhotoAngle =
  | 'front'
  | 'rear'
  | 'left'
  | 'right'
  | 'front-left'
  | 'front-right'
  | 'rear-left'
  | 'rear-right';

export interface MandatoryAngleSpec {
  id: PhotoAngle;
  label: string;
}

export const MANDATORY_ANGLES: MandatoryAngleSpec[] = [
  { id: 'front', label: 'Front' },
  { id: 'rear', label: 'Rear' },
  { id: 'left', label: 'Left Profile' },
  { id: 'right', label: 'Right Profile' },
  { id: 'front-left', label: '3/4 Front-Left' },
  { id: 'front-right', label: '3/4 Front-Right' },
  { id: 'rear-left', label: '3/4 Rear-Left' },
  { id: 'rear-right', label: '3/4 Rear-Right' },
];

export type DamageType =
  | 'DENT'
  | 'SCRATCH'
  | 'BUMPER_CRACK'
  | 'BROKEN_LIGHT'
  | 'CRACK'
  | 'GLASS_SHATTER'
  | 'TIRE_FLAT';

export const DAMAGE_TYPES: { id: DamageType; deductionGbp: number }[] = [
  { id: 'SCRATCH', deductionGbp: 180 },
  { id: 'DENT', deductionGbp: 300 },
  { id: 'CRACK', deductionGbp: 260 },
  { id: 'BUMPER_CRACK', deductionGbp: 320 },
  { id: 'BROKEN_LIGHT', deductionGbp: 220 },
  { id: 'GLASS_SHATTER', deductionGbp: 380 },
  { id: 'TIRE_FLAT', deductionGbp: 150 },
];

export interface DamageDetection {
  id: string;
  angle: PhotoAngle;
  panel: string;
  type: DamageType;
  confidence: number;
  bbox: { x: number; y: number; width: number; height: number };
  source: 'AI' | 'MANUAL';
  confirmedByInspector: boolean | null;
  estimatedDeductionGbp: number;
}

export type ChecklistStatus = 'OK' | 'ATTENTION' | 'FAIL';

export const CHECKLIST_ITEMS = [
  { id: 'tyres', label: 'Tyres' },
  { id: 'lights', label: 'Lights' },
  { id: 'interior', label: 'Interior' },
  { id: 'engineBay', label: 'Engine bay' },
  { id: 'glass', label: 'Glass' },
  { id: 'documents', label: 'Documents' },
] as const;

export type ChecklistItemId = (typeof CHECKLIST_ITEMS)[number]['id'];

export type Checklist = Record<ChecklistItemId, { status: ChecklistStatus; note: string }>;

export interface VehicleSpec {
  make: string;
  model: string;
  year: string;
  bodyType: string;
  engine: string;
  fuel: string;
  transmission: string;
}

export interface DecodedVin extends Omit<VehicleSpec, 'year'> {
  vin: string;
  year: number | null;
  source: string;
}

export interface UploadTicket {
  uploadId: string;
  chunkSizeBytes: number;
  chunkUrls: string[];
}

export interface PhotoJob {
  angle: PhotoAngle;
  /** Copy inside the app's document folder, so it survives restarts */
  uri: string;
  sizeBytes: number;
  capturedAt: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  status: 'queued' | 'done' | 'error';
  progress: number;
  ticket?: UploadTicket;
  uploaded?: boolean;
  error?: string;
  warning?: string;
  inferenceTimeSec?: number;
  modelVersion?: string;
}

/** Everything about the inspection in progress; persisted on every change (REQ-3.3) */
export interface Draft {
  step: 1 | 2 | 3;
  vin: string;
  mileageKm: string;
  notes: string;
  spec: VehicleSpec | null;
  needsManualEntry: boolean;
  vehicleId: string | null;
  plateBlur: boolean;
  photos: Partial<Record<PhotoAngle, PhotoJob>>;
  damages: DamageDetection[];
  checklist: Checklist;
}

export const emptyChecklist = (): Checklist =>
  Object.fromEntries(CHECKLIST_ITEMS.map((i) => [i.id, { status: 'OK', note: '' }])) as Checklist;

export const emptyDraft = (): Draft => ({
  step: 1,
  vin: '',
  mileageKm: '',
  notes: '',
  spec: null,
  needsManualEntry: false,
  vehicleId: null,
  plateBlur: true,
  photos: {},
  damages: [],
  checklist: emptyChecklist(),
});

export const emptySpec = (): VehicleSpec => ({
  make: '',
  model: '',
  year: '',
  bodyType: 'Hatchback',
  engine: '',
  fuel: 'Petrol',
  transmission: 'Automatic',
});

export const specComplete = (spec: VehicleSpec | null): boolean =>
  Boolean(spec && spec.make.trim() && spec.model.trim() && Number(spec.year) >= 1990);

export function validateIso3779Vin(raw: string): { valid: boolean; reason?: string } {
  const vin = raw.trim().toUpperCase();
  if (vin.length !== 17) {
    return { valid: false, reason: `VIN must be 17 characters (${vin.length}/17)` };
  }
  if (/[IOQ]/.test(vin)) {
    return { valid: false, reason: 'ISO 3779 forbids letters I, O, and Q' };
  }
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
    return { valid: false, reason: 'Invalid alphanumeric character in VIN' };
  }
  // The check digit is mandatory only for North American VINs
  if (/^[1-5]/.test(vin) && vin[8] !== vinCheckDigit(vin)) {
    return { valid: false, reason: 'Check digit (position 9) does not match' };
  }
  return { valid: true };
}

function vinCheckDigit(vin: string): string {
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 7, 9, 2, 3, 4, 5, 6, 7, 8, 9];
  const weights = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
  const sum = vin.split('').reduce((total, char, i) => {
    const value = /\d/.test(char) ? Number(char) : (values[letters.indexOf(char)] ?? 0);
    return total + value * weights[i];
  }, 0);
  return sum % 11 === 10 ? 'X' : String(sum % 11);
}
