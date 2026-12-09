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

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    signal,
    credentials: 'include',
    headers: { Accept: 'application/json' }
  });
  const body = (await response.json().catch(() => null)) as T | { error?: { code?: string; message?: string } } | null;
  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(error?.message ?? `Request failed with ${response.status}`, response.status, error?.code);
  }
  return body as T;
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
