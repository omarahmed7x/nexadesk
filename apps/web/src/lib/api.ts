export interface HealthCheck {
  name: string;
  state: 'up' | 'down';
  latencyMs: number;
  detail?: string;
}

export interface HealthReport {
  status: 'ok' | 'degraded' | 'error';
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
  checks: HealthCheck[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASE_URL = import.meta.env.VITE_API_URL ?? '/api/v1';

interface ErrorBody {
  error?: { code?: string; message?: string };
  code?: string;
  message?: string;
}

function readError(body: unknown): { code?: string; message?: string } {
  const parsed = (body ?? {}) as ErrorBody;
  return {
    code: parsed.error?.code ?? parsed.code,
    message: parsed.error?.message ?? parsed.message
  };
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Access tokens are short lived and live in an httpOnly cookie, so the browser cannot
 * read them and cannot renew them by itself. When a call comes back 401 the app asks for
 * one rotation and repeats the call once. Concurrent 401s share a single rotation.
 */
function refreshSession(): Promise<boolean> {
  refreshInFlight ??= fetch(`${BASE_URL}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const send = (): Promise<Response> =>
    fetch(`${BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'include',
      signal: options.signal,
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
    });

  let response = await send();
  if (response.status === 401 && !path.startsWith('/auth/') && (await refreshSession())) {
    response = await send();
  }

  if (response.status === 204) return undefined as T;

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const { code, message } = readError(body);
    throw new ApiError(message ?? `Request failed with ${response.status}`, response.status, code);
  }
  return body as T;
}

export function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return apiRequest<T>(path, { signal });
}

/** Uploads one file as multipart. The browser sets the boundary, so no content type here. */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  const send = (): Promise<Response> =>
    fetch(`${BASE_URL}${path}`, { method: 'POST', credentials: 'include', body: form, headers: { Accept: 'application/json' } });
  let response = await send();
  if (response.status === 401 && (await refreshSession())) response = await send();
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const { code, message } = readError(body);
    throw new ApiError(message ?? `Upload failed with ${response.status}`, response.status, code);
  }
  return body as T;
}

/**
 * Downloads a file the API serves as an attachment (the report CSVs). It goes through the same
 * credentials and the same refresh-once-on-401 path as every other call, then hands the bytes to
 * the browser instead of parsing them as JSON.
 */
export async function downloadFile(path: string): Promise<void> {
  const send = (): Promise<Response> => fetch(`${BASE_URL}${path}`, { credentials: 'include', headers: { Accept: 'text/csv' } });
  let response = await send();
  if (response.status === 401 && !path.startsWith('/auth/') && (await refreshSession())) response = await send();

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const { code, message } = readError(body);
    throw new ApiError(message ?? `Download failed with ${response.status}`, response.status, code);
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'export.csv';
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Health is special: a 503 still carries the full report, and that report is the
 * answer (which dependency is down). Treating it as a transport failure would hide it.
 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthReport> {
  const response = await fetch(`${BASE_URL}/health`, {
    signal,
    credentials: 'include',
    headers: { Accept: 'application/json' }
  });
  const body = (await response.json().catch(() => null)) as HealthReport | null;
  if (!body || typeof body.status !== 'string') {
    throw new ApiError(`Health check failed with ${response.status}`, response.status);
  }
  return body;
}
