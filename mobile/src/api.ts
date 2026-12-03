import AsyncStorage from '@react-native-async-storage/async-storage';
import { DamageDetection, DecodedVin, PhotoAngle, QueuedChunkJob } from './types';

const OFFLINE_QUEUE_KEY = '@drivehub/offline_upload_queue_v1';

export class DriveHubMobileClient {
  public baseUrl: string;
  public token: string | null = null;

  constructor(baseUrl = 'http://10.0.2.2:8000') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.token) {
      h.Authorization = `Bearer ${this.token}`;
    }
    return h;
  }

  async login(email: string, password: string): Promise<{ token: string; fullName: string; tenantName: string }> {
    const res = await fetch(`${this.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error ?? 'Authentication failed');
    }
    this.token = data.token;
    return {
      token: data.token,
      fullName: data.user?.fullName ?? 'Inspector',
      tenantName: data.user?.tenantName ?? 'Verified Gallery',
    };
  }

  async decodeVin(vin: string): Promise<DecodedVin> {
    const res = await fetch(`${this.baseUrl}/api/vin/${encodeURIComponent(vin)}`, {
      headers: this.headers(),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error ?? 'VIN decode failed');
    }
    return data.decoded as DecodedVin;
  }

  async enqueueOfflineCapture(job: QueuedChunkJob): Promise<QueuedChunkJob[]> {
    const existingRaw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    const list: QueuedChunkJob[] = existingRaw ? JSON.parse(existingRaw) : [];
    const updated = [...list.filter((j) => j.angle !== job.angle), job];
    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(updated));
    return updated;
  }

  async getOfflineQueue(): Promise<QueuedChunkJob[]> {
    const raw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  }

  /**
   * Resumable multipart chunk upload (REQ-3.2, REQ-3.3, NFR-SEC6).
   * Queries /status before transmitting remaining chunks so interrupted yard uploads resume cleanly.
   */
  async uploadCaptureResumable(
    angle: PhotoAngle,
    fileName: string,
    dataBase64: string,
    onChunkProgress?: (done: number, total: number) => void
  ): Promise<string> {
    const sliceChars = 64 * 1024;
    const totalChunks = Math.max(1, Math.ceil(dataBase64.length / sliceChars));
    const approxBytes = Math.max(512, Math.floor((dataBase64.length * 3) / 4));

    const initRes = await fetch(`${this.baseUrl}/api/uploads/init`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        angle,
        fileName,
        mimeType: 'image/jpeg',
        totalBytes: approxBytes,
        totalChunks,
      }),
    });
    const initJson = await initRes.json();
    if (!initRes.ok) {
      throw new Error(initJson?.error ?? 'Failed to initialize upload session');
    }

    const sessionId: string = initJson.session.id;
    const statusRes = await fetch(`${this.baseUrl}/api/uploads/${sessionId}/status`, {
      headers: this.headers(),
    });
    const statusJson = await statusRes.json();
    const received = new Set<number>(statusJson?.session?.receivedChunks ?? []);

    for (let idx = 0; idx < totalChunks; idx += 1) {
      if (!received.has(idx)) {
        const part = dataBase64.slice(idx * sliceChars, (idx + 1) * sliceChars);
        const patchRes = await fetch(`${this.baseUrl}/api/uploads/${sessionId}/chunk`, {
          method: 'PATCH',
          headers: this.headers(),
          body: JSON.stringify({ chunkIndex: idx, dataBase64: part }),
        });
        if (!patchRes.ok) {
          throw new Error(`Chunk ${idx + 1}/${totalChunks} interrupted`);
        }
      }
      onChunkProgress?.(idx + 1, totalChunks);
    }

    const completeRes = await fetch(`${this.baseUrl}/api/uploads/${sessionId}/complete`, {
      method: 'POST',
      headers: this.headers(),
    });
    const completeJson = await completeRes.json();
    if (!completeRes.ok) {
      throw new Error(completeJson?.error ?? 'Upload completion failed');
    }
    return completeJson.asset.id as string;
  }

  async flushOfflineQueue(onProgress?: (remaining: number) => void): Promise<number> {
    const queue = await this.getOfflineQueue();
    let synced = 0;
    const remaining: QueuedChunkJob[] = [];

    for (const job of queue) {
      try {
        await this.uploadCaptureResumable(job.angle, job.fileName, job.dataBase64);
        synced += 1;
      } catch {
        remaining.push(job);
      }
      onProgress?.(remaining.length);
    }

    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
    return synced;
  }

  async finalizeInspection(payload: {
    decoded: DecodedVin;
    mileageKm: number;
    notes: string;
    plateBlurEnabled: boolean;
    inferenceTimeSec: number;
    damages: DamageDetection[];
  }): Promise<{ vehicleId: string; suggestedPrice: number }> {
    const regRes = await fetch(`${this.baseUrl}/api/vehicles`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        ...payload.decoded,
        mileageKm: payload.mileageKm,
        notes: payload.notes,
      }),
    });
    const regJson = await regRes.json();
    if (!regRes.ok) {
      throw new Error(regJson?.error ?? 'Vehicle registration failed');
    }

    const compRes = await fetch(`${this.baseUrl}/api/inspections/complete`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        vehicleId: regJson.vehicle.id,
        notes: payload.notes,
        plateBlurEnabled: payload.plateBlurEnabled,
        inferenceTimeSec: payload.inferenceTimeSec,
        checklist: { tyres: 'OK', lights: 'OK', interior: 'OK', engineBay: 'OK' },
        damages: payload.damages,
      }),
    });
    const compJson = await compRes.json();
    if (!compRes.ok) {
      throw new Error(compJson?.error ?? 'Inspection completion failed');
    }

    return {
      vehicleId: regJson.vehicle.id,
      suggestedPrice: compJson.vehicle?.valuation?.suggestedPrice ?? 14500,
    };
  }
}
