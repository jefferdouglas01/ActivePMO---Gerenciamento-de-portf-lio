import type { AppEnvironment } from '../types/ppm';

let inMemoryToken: string | null = null;
let activeEnv: AppEnvironment = 'TEST';

const API_BASE_URL = (
  (import.meta.env?.VITE_API_BASE_URL as string | undefined) || ''
)
  .trim()
  .replace(/\/+$/, '');

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (!API_BASE_URL) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

export function getConfiguredApiBaseUrl(): string {
  return API_BASE_URL;
}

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
  const targetUrl = resolveApiUrl(url);

  const mergedHeaders: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    'X-App-Env': env,
    ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryToken ? { Authorization: `Bearer ${inMemoryToken}` } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      ...rest,
      credentials: 'include',
      headers: mergedHeaders,
    });
  } catch (err) {
    console.error('[ActivePMO Network Error]', targetUrl, err);
    throw new ApiError(
      'Falha de conexão com o servidor da aplicação. Verifique sua rede ou a variável VITE_API_BASE_URL.',
      503,
      'NETWORK_UNAVAILABLE',
    );
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const text = await response.text();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^\s*(?:<!doctype\s+html|<html\b)/i.test(text);

  if (looksLikeHtml) {
    console.error('[ActivePMO Service Error] Resposta HTML recebida em endpoint de API:', {
      url: targetUrl,
      status: response.status,
      contentType,
    });
    throw new ApiError(
      'Serviço de API e banco de dados indisponível neste endereço (rota de API retornou HTML estático). Configure VITE_API_BASE_URL com a URL do servidor backend ou execute o servidor Node completo.',
      503,
      'SERVICE_UNAVAILABLE',
    );
  }

  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch (parseErr) {
      console.error('[ActivePMO Parse Error]', targetUrl, parseErr);
      data = { message: text };
    }
  }

  if (!response.ok) {
    const errMsg = String(data.message || `Erro na requisição (${response.status}).`);
    if (response.status >= 500) {
      console.error('[ActivePMO API Server Error]', targetUrl, response.status, data);
    }
    throw new ApiError(
      errMsg,
      response.status,
      data.code ? String(data.code) : undefined,
    );
  }

  return data as T;
}

export async function checkBackendHealth(env?: AppEnvironment): Promise<{
  ok: boolean;
  database: string;
  env: AppEnvironment;
}> {
  return apiFetch('/api/health', { envOverride: env });
}
