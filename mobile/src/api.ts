import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Checklist, DamageDetection, DecodedVin, PhotoJob, UploadTicket, VehicleSpec } from './types';

const SESSION_KEY = 'drivehub.session';

export interface Session {
  baseUrl: string;
  token: string;
  refreshToken: string;
  label: string;
}

export interface TwoFactorChallenge {
  requiresTwoFactor: true;
  setupRequired: boolean;
  challengeToken: string;
  secret?: string;
  otpauthUrl?: string;
}

export interface Analysis {
  modelVersion?: string;
  inferenceTimeSec?: number;
  quality?: { passed: boolean; warnings?: string[] };
  damages?: DamageDetection[];
}

declare const atob: (data: string) => string;

/** The server said no; retrying the same request will not help */
export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function read<T>(res: Response, fallback: string): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error ?? data?.message ?? `${fallback} (${res.status})`, res.status);
  }
  return data as T;
}

export class DriveHubMobileClient {
  private refreshing: Promise<boolean> | null = null;

  constructor(public session: Session | null = null, private onSessionLost: () => void = () => {}) {}

  static async restore(): Promise<Session | null> {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  }

  private async store(session: Session | null) {
    this.session = session;
    if (session) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
    else await SecureStore.deleteItemAsync(SESSION_KEY);
  }

  async login(baseUrl: string, email: string, password: string): Promise<Session | TwoFactorChallenge> {
    const url = baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await read<
      | { token: string; refreshToken: string; user: { fullName: string; tenantName: string } }
      | TwoFactorChallenge
    >(res, 'Sign-in failed');
    if ('requiresTwoFactor' in data) {
      return data;
    }
    const session = {
      baseUrl: url,
      token: data.token,
      refreshToken: data.refreshToken,
      label: `${data.user.fullName} · ${data.user.tenantName}`,
    };
    await this.store(session);
    return session;
  }

  async completeTwoFactorLogin(baseUrl: string, challengeToken: string, code: string): Promise<Session> {
    const url = baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${url}/api/auth/login/2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ challengeToken, code }),
    });
    const data = await read<{ token: string; refreshToken: string; user: { fullName: string; tenantName: string } }>(
      res,
      '2FA verification failed'
    );
    const session = {
      baseUrl: url,
      token: data.token,
      refreshToken: data.refreshToken,
      label: `${data.user.fullName} · ${data.user.tenantName}`,
    };
    await this.store(session);
    return session;
  }

  async logout(): Promise<void> {
    const current = this.session;
    await this.store(null);
    if (!current) return;
    await fetch(`${current.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    }).catch(() => undefined);
  }

  /** Refresh tokens rotate, so parallel callers share one renewal */
  private renew(): Promise<boolean> {
    this.refreshing ??= (async () => {
      const current = this.session;
      if (!current) return false;
      const res = await fetch(`${current.baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (res.status === 401 || res.status === 403) {
        await this.store(null);
        this.onSessionLost();
        return false;
      }
      const data = await read<{ token: string; refreshToken: string }>(res, 'Session renewal failed');
      await this.store({ ...current, token: data.token, refreshToken: data.refreshToken });
      return true;
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async request<T>(path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
    const send = () => {
      if (!this.session) throw new ApiError('Please sign in again.', 401);
      const headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: `Bearer ${this.session.token}`,
      };
      if (init.json !== undefined) headers['Content-Type'] = 'application/json';
      return fetch(`${this.session.baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
      });
    };
    let res = await send();
    if (res.status === 401 && (await this.renew())) res = await send();
    return read<T>(res, 'Request failed');
  }

  async decodeVin(vin: string): Promise<DecodedVin> {
    return (await this.request<{ decoded: DecodedVin }>(`/api/vin/${encodeURIComponent(vin)}`)).decoded;
  }

  async registerVehicle(vin: string, spec: VehicleSpec, mileageKm: number, notes: string) {
    return (
      await this.request<{ vehicle: { id: string; status: string } }>('/api/vehicles', {
        method: 'POST',
        json: { ...spec, year: Number(spec.year), engine: spec.engine || undefined, vin, mileageKm, notes },
      })
    ).vehicle;
  }

  /**
   * REQ-3.2 / REQ-3.3: sends the stored file as signed binary chunks. With the ticket of an
   * interrupted attempt only the missing chunks are sent.
   */
  async uploadPhoto(
    job: PhotoJob,
    vehicleId: string,
    onTicket: (ticket: UploadTicket) => void,
    onProgress: (fraction: number) => void
  ): Promise<void> {
    let ticket = job.ticket;
    let received = new Set<number>();

    if (ticket) {
      try {
        const status = await this.request<{ confirmedChunks: number[]; expiresAt: string }>(
          `/api/uploads/${ticket.uploadId}/status`
        );
        if (new Date(status.expiresAt).getTime() <= Date.now()) ticket = undefined;
        else received = new Set(status.confirmedChunks);
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        ticket = undefined;
      }
    }

    if (!ticket) {
      ticket = await this.request<UploadTicket>('/api/uploads/init', {
        method: 'POST',
        json: {
          vehicleId,
          angle: job.angle,
          fileName: `${job.angle}.jpg`,
          mimeType: 'image/jpeg',
          totalBytes: job.sizeBytes,
          chunkSizeBytes: 524288,
          capturedAt: job.capturedAt,
          latitude: job.latitude,
          longitude: job.longitude,
          accuracy: job.accuracy,
        },
      });
      onTicket(ticket);
    }

    for (let idx = 0; idx < ticket.chunkUrls.length; idx += 1) {
      if (!received.has(idx)) {
        const position = idx * ticket.chunkSizeBytes;
        const encoded = await FileSystem.readAsStringAsync(job.uri, {
          encoding: FileSystem.EncodingType.Base64,
          position,
          length: Math.min(ticket.chunkSizeBytes, job.sizeBytes - position),
        });
        const binary = atob(encoded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

        const res = await fetch(`${this.session?.baseUrl}${ticket.chunkUrls[idx]}`, {
          method: 'PUT',
          headers: { Accept: 'application/json', 'Content-Type': 'application/octet-stream' },
          body: bytes as unknown as string,
        });
        await read(res, `Chunk ${idx + 1} failed`);
      }
      onProgress((idx + 1) / ticket.chunkUrls.length);
    }

    await this.request(`/api/uploads/${ticket.uploadId}/complete`, { method: 'POST' });
  }

  analyzePhoto(job: PhotoJob, vehicleId: string, plateBlur: boolean): Promise<Analysis> {
    const form = new FormData();
    // React Native's FormData takes a file reference rather than a Blob
    form.append('file', { uri: job.uri, name: `${job.angle}.jpg`, type: 'image/jpeg' } as unknown as string);
    form.append('angle', job.angle);
    form.append('vehicleId', vehicleId);
    form.append('plateBlur', plateBlur ? 'true' : 'false');
    return this.request<Analysis>('/api/inspections/analyze-photo', { method: 'POST', form });
  }

  async previewValuation(spec: VehicleSpec, mileageKm: number, damages: DamageDetection[]): Promise<number> {
    const res = await this.request<{ valuation: { suggestedPrice: number } }>('/api/valuations/preview', {
      method: 'POST',
      json: { make: spec.make, year: Number(spec.year), mileageKm, damages },
    });
    return res.valuation.suggestedPrice;
  }

  async completeInspection(payload: {
    vehicleId: string;
    mileageKm: number;
    notes: string;
    plateBlurEnabled: boolean;
    inferenceTimeSec: number;
    modelVersion?: string;
    checklist: Checklist;
    damages: DamageDetection[];
  }): Promise<number> {
    const res = await this.request<{ vehicle: { valuation?: { suggestedPrice: number } } }>(
      '/api/inspections/complete',
      { method: 'POST', json: payload }
    );
    return res.vehicle.valuation?.suggestedPrice ?? 0;
  }
}
