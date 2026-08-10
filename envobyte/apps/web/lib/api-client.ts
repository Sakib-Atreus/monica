import type {
  ApiEnvelope,
  ImportCreatedResponse,
  ImportErrorResponse,
  ImportProgressResponse,
} from '@envobyte/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333';
const TOKEN_KEY = 'envobyte.token';

export function getToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }

  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  window.localStorage.removeItem(TOKEN_KEY);
}

async function unwrap<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }

  return (body as ApiEnvelope<T>).data;
}

export async function login(
  email: string,
  password: string,
): Promise<{ access_token: string }> {
  const response = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  return unwrap<{ access_token: string }>(response);
}

export async function uploadImport(
  file: File,
  force = false,
): Promise<ImportCreatedResponse> {
  const form = new FormData();
  form.append('file', file);

  if (force) {
    form.append('force', 'true');
  }

  const response = await fetch(`${API_URL}/api/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
    body: form,
  });

  return unwrap<ImportCreatedResponse>(response);
}

export async function fetchImport(id: number): Promise<ImportProgressResponse> {
  const response = await fetch(`${API_URL}/api/import/${id}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });

  return unwrap<ImportProgressResponse>(response);
}

export async function fetchImportErrors(
  id: number,
): Promise<{ total: number; items: ImportErrorResponse[] }> {
  const response = await fetch(`${API_URL}/api/import/${id}/errors?limit=200`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });

  return unwrap<{ total: number; items: ImportErrorResponse[] }>(response);
}

export function errorsCsvUrl(id: number): string {
  return `${API_URL}/api/import/${id}/errors.csv`;
}

export async function downloadErrorsCsv(id: number): Promise<void> {
  const response = await fetch(errorsCsvUrl(id), {
    headers: { Authorization: `Bearer ${getToken()}` },
  });

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `import-${id}-rejected-rows.csv`;
  anchor.click();

  URL.revokeObjectURL(url);
}
