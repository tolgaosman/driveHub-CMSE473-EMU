import { readSession, refreshAccessToken } from '@/lib/session';

/** fetch() that attaches the current access token and renews it once when it has expired */
export async function authFetch(path: string, init: RequestInit, token?: string | null): Promise<Response> {
  const send = (bearer: string | null) => {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
    return fetch(path, { ...init, headers });
  };

  // Callers may hold a token from before the last renewal, so prefer the stored one
  const bearer = token ? (readSession()?.token ?? token) : null;
  const res = await send(bearer);
  if (res.status !== 401 || !bearer) return res;

  const renewed = await refreshAccessToken(bearer);
  return renewed ? send(renewed) : res;
}

async function parseResponse<T>(res: Response, fallback: string): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error ?? data?.message ?? `${fallback} (${res.status})`);
  }
  return data as T;
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const res = await authFetch(
    path,
    {
      method: options.method ?? 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    },
    options.token
  );
  return parseResponse<T>(res, 'Request failed');
}

export async function apiUploadFormData<T>(
  path: string,
  formData: FormData,
  token?: string | null
): Promise<T> {
  const res = await authFetch(path, { method: 'POST', body: formData }, token);
  return parseResponse<T>(res, 'Upload failed');
}

export interface UploadTicket {
  uploadId: string;
  chunkSizeBytes: number;
  chunkUrls: string[];
}

export interface CaptureMetadata {
  capturedAt?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
}

/**
 * REQ-3.2 / REQ-3.3: sends a photo as signed binary chunks. Passing the ticket of an interrupted
 * attempt back in skips the chunks the server already holds.
 */
export async function uploadPhotoResumable(
  file: File,
  token: string,
  options: {
    angle?: string;
    vehicleId?: string;
    chunkBytes?: number;
    metadata?: CaptureMetadata;
    ticket?: UploadTicket;
    onTicket?: (ticket: UploadTicket) => void;
    onProgress?: (sentBytes: number, totalBytes: number) => void;
    /** Runs before every chunk; throwing interrupts the upload */
    beforeChunk?: () => Promise<void>;
  } = {}
): Promise<{ asset: { id: string; url: string; sha256: string } }> {
  let ticket = options.ticket;
  let received = new Set<number>();

  if (ticket) {
    try {
      const status = await apiFetch<{ confirmedChunks: number[]; expiresAt: string }>(
        `/api/uploads/${ticket.uploadId}/status`,
        { token }
      );
      if (new Date(status.expiresAt).getTime() <= Date.now()) ticket = undefined;
      else received = new Set(status.confirmedChunks);
    } catch {
      ticket = undefined;
    }
  }

  if (!ticket) {
    await options.beforeChunk?.();
    ticket = await apiFetch<UploadTicket>('/api/uploads/init', {
      method: 'POST',
      token,
      body: {
        angle: options.angle ?? 'front',
        vehicleId: options.vehicleId ?? null,
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
        totalBytes: file.size,
        chunkSizeBytes: options.chunkBytes,
        ...options.metadata,
      },
    });
    options.onTicket?.(ticket);
  }

  const size = ticket.chunkSizeBytes;
  for (let idx = 0; idx < ticket.chunkUrls.length; idx += 1) {
    if (!received.has(idx)) {
      await options.beforeChunk?.();
      const res = await fetch(ticket.chunkUrls[idx], {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/octet-stream' },
        body: file.slice(idx * size, Math.min(file.size, (idx + 1) * size)),
      });
      await parseResponse(res, 'Chunk upload failed');
    }
    options.onProgress?.(Math.min(file.size, (idx + 1) * size), file.size);
  }

  return apiFetch<{ asset: { id: string; url: string; sha256: string } }>(
    `/api/uploads/${ticket.uploadId}/complete`,
    { method: 'POST', token }
  );
}


