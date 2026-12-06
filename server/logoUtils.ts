import { Buffer } from 'node:buffer';

export const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_DATA_URL_RE = /^data:(image\/png|image\/jpeg|image\/svg\+xml);base64,([A-Za-z0-9+/=]+)$/i;

const DANGEROUS_SVG_TAGS_RE =
  /<\s*(script|foreignObject|iframe|object|embed|applet|meta|link|base)\b[^>]*>[\s\S]*?<\/\s*\1\s*>|<\s*(script|foreignObject|iframe|object|embed|applet|meta|link|base)\b[^>]*\/?>/gi;
const EVENT_HANDLER_ATTR_RE = /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_URI_ATTR_RE =
  /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|vbscript:|data:text\/html|https?:\/\/|\/\/)[^"]*"|'\s*(?:javascript:|vbscript:|data:text\/html|https?:\/\/|\/\/)[^']*')/gi;
const JAVASCRIPT_CSS_RE = /url\s*\(\s*["']?\s*(?:javascript:|data:text\/html|https?:\/\/)/gi;

export interface SanitizedLogoResult {
  ok: true;
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/svg+xml';
  byteLength: number;
}

export interface RejectedLogoResult {
  ok: false;
  message: string;
}

function isValidPng(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  return (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function isValidJpeg(buf: Buffer): boolean {
  if (buf.length < 3) return false;
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function sanitizeSvgBuffer(buf: Buffer): { ok: true; sanitized: Buffer } | { ok: false; message: string } {
  const rawText = buf.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!/<svg[\s>]/i.test(rawText) || !/<\/svg\s*>/i.test(rawText)) {
    return { ok: false, message: 'Arquivo SVG inválido ou malformado.' };
  }

  // Rejeita explicitamente payloads com scripts ativos ou HTML embutido
  if (/<\s*script\b/i.test(rawText) || /javascript\s*:/i.test(rawText) || /<\s*foreignObject\b/i.test(rawText)) {
    return { ok: false, message: 'Arquivo SVG rejeitado por conter instruções ativas não permitidas.' };
  }

  let cleaned = rawText
    .replace(DANGEROUS_SVG_TAGS_RE, '')
    .replace(EVENT_HANDLER_ATTR_RE, '')
    .replace(DANGEROUS_URI_ATTR_RE, '')
    .replace(JAVASCRIPT_CSS_RE, 'none(');

  cleaned = cleaned.replace(/<\?xml[\s\S]*?\?>/gi, '').trim();
  if (!/<svg[\s>]/i.test(cleaned)) {
    return { ok: false, message: 'Arquivo SVG não pôde ser validado com segurança.' };
  }

  return { ok: true, sanitized: Buffer.from(cleaned, 'utf8') };
}

export function validateAndSanitizeLogoDataUrl(input: unknown): SanitizedLogoResult | RejectedLogoResult {
  if (input === null || input === undefined || input === '') {
    return { ok: true, dataUrl: '', mimeType: 'image/png', byteLength: 0 };
  }

  if (typeof input !== 'string') {
    return { ok: false, message: 'Formato de imagem inválido.' };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: true, dataUrl: '', mimeType: 'image/png', byteLength: 0 };
  }

  const match = ALLOWED_DATA_URL_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      message: 'Formato não suportado. Utilize apenas PNG, JPG, JPEG ou SVG.',
    };
  }

  const mime = match[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/svg+xml';
  const base64Body = match[2];

  let decoded: Buffer;
  try {
    decoded = Buffer.from(base64Body, 'base64');
  } catch {
    return { ok: false, message: 'Não foi possível decodificar o arquivo de logomarca.' };
  }

  if (decoded.length === 0) {
    return { ok: false, message: 'O arquivo de logomarca está vazio.' };
  }
  if (decoded.length > MAX_LOGO_BYTES) {
    return { ok: false, message: 'A logomarca excede o limite máximo de 2 MB.' };
  }

  if (mime === 'image/png') {
    if (!isValidPng(decoded)) {
      return { ok: false, message: 'Assinatura binária inválida para arquivo PNG.' };
    }
    return {
      ok: true,
      dataUrl: `data:image/png;base64,${decoded.toString('base64')}`,
      mimeType: 'image/png',
      byteLength: decoded.length,
    };
  }

  if (mime === 'image/jpeg') {
    if (!isValidJpeg(decoded)) {
      return { ok: false, message: 'Assinatura binária inválida para arquivo JPG/JPEG.' };
    }
    return {
      ok: true,
      dataUrl: `data:image/jpeg;base64,${decoded.toString('base64')}`,
      mimeType: 'image/jpeg',
      byteLength: decoded.length,
    };
  }

  const svgCheck = sanitizeSvgBuffer(decoded);
  if (!svgCheck.ok) {
    return svgCheck;
  }
  return {
    ok: true,
    dataUrl: `data:image/svg+xml;base64,${svgCheck.sanitized.toString('base64')}`,
    mimeType: 'image/svg+xml',
    byteLength: svgCheck.sanitized.length,
  };
}
