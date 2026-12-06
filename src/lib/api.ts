import type { AppEnvironment } from '../types/ppm';

let inMemoryToken: string | null = null;
let activeEnv: AppEnvironment = 'TEST';

export function setInMemoryAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function setActiveEnvironment(env: AppEnvironment) {
  activeEnv = env;
}

export function getActiveEnvironment(): AppEnvironment {
  return activeEnv;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { envOverride?: AppEnvironment } = {},
): Promise<T> {
  const { envOverride, headers, ...rest } = options;
  const env = envOverride ?? activeEnv;

  const mergedHeaders: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    'X-App-Env': env,
    ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryToken ? { Authorization: `Bearer ${inMemoryToken}` } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  const response = await fetch(url, {
    ...rest,
    credentials: 'include',
    headers: mergedHeaders,
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!response.ok) {
    throw new ApiError(
      String(data.message || `Erro na requisição (${response.status}).`),
      response.status,
      data.code ? String(data.code) : undefined,
    );
  }

  return data as T;
}
