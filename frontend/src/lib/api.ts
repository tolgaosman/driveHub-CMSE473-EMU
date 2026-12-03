export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export async function apiUploadFormData<T>(
  path: string,
  formData: FormData,
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    method: 'POST',
    headers,
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error ?? `Upload failed (${res.status})`);
  }
  return data as T;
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


