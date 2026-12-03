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

export interface DamageDetection {
  id: string;
  angle: PhotoAngle;
  panel: string;
  type: 'DENT' | 'SCRATCH';
  confidence: number;
  bbox: { x: number; y: number; width: number; height: number };
  source: 'AI' | 'MANUAL';
  confirmedByInspector: boolean;
  estimatedDeductionGbp: number;
}

export interface DecodedVin {
  vin: string;
  make: string;
  model: string;
  year: number;
  bodyType: string;
  engine: string;
  fuel: string;
  transmission: string;
  source?: string;
}

export interface QueuedChunkJob {
  id: string;
  angle: PhotoAngle;
  fileName: string;
  dataBase64: string;
  createdAt: string;
}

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
  return { valid: true };
}
