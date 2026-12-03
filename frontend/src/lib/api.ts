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

export interface ChunkUploadSession {
  id: string;
  angle: string;
  totalChunks: number;
  receivedChunks: number[];
  status: string;
  expiresAt: string;
}

export async function uploadPhotoResumable(
  file: File,
  token: string,
  options: {
    angle?: string;
    vehicleId?: string;
    chunkBytes?: number;
    onProgress?: (completedChunks: number, totalChunks: number) => void;
  } = {}
): Promise<{ asset: { id: string; url: string; sha256: string } }> {
  const chunkBytes = options.chunkBytes ?? 256 * 1024;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkBytes));

  const initRes = await apiFetch<{ session: ChunkUploadSession }>('/api/uploads/init', {
    method: 'POST',
    token,
    body: {
      angle: options.angle ?? 'front',
      vehicleId: options.vehicleId ?? null,
      fileName: file.name,
      mimeType: file.type || 'image/jpeg',
      totalBytes: file.size,
      totalChunks,
    },
  });

  const sessionId = initRes.session.id;
  const statusRes = await apiFetch<{ session: ChunkUploadSession }>(
    `/api/uploads/${sessionId}/status`,
    { token }
  );
  const alreadyReceived = new Set(statusRes.session.receivedChunks);

  for (let idx = 0; idx < totalChunks; idx += 1) {
    if (!alreadyReceived.has(idx)) {
      const slice = file.slice(idx * chunkBytes, Math.min(file.size, (idx + 1) * chunkBytes));
      const buffer = await slice.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const dataBase64 = window.btoa(binary);

      await apiFetch(`/api/uploads/${sessionId}/chunk`, {
        method: 'PATCH',
        token,
        body: { chunkIndex: idx, dataBase64 },
      });
    }
    options.onProgress?.(idx + 1, totalChunks);
  }

  return apiFetch<{ asset: { id: string; url: string; sha256: string } }>(
    `/api/uploads/${sessionId}/complete`,
    { method: 'POST', token }
  );
}


