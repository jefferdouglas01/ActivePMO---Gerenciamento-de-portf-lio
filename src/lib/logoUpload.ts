const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

const DANGEROUS_SVG_TAGS_RE =
  /<\s*(script|foreignObject|iframe|object|embed|applet|meta|link|base)\b[^>]*>[\s\S]*?<\/\s*\1\s*>|<\s*(script|foreignObject|iframe|object|embed|applet|meta|link|base)\b[^>]*\/?>/gi;
const EVENT_HANDLER_ATTR_RE = /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const DANGEROUS_URI_ATTR_RE =
  /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|vbscript:|data:text\/html|https?:\/\/|\/\/)[^"]*"|'\s*(?:javascript:|vbscript:|data:text\/html|https?:\/\/|\/\/)[^']*')/gi;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

function loadImageMeta(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 300,
        height: img.naturalHeight || img.height || 120,
      });
    };
    img.onerror = () => reject(new Error('Não foi possível renderizar a imagem selecionada.'));
    img.src = dataUrl;
  });
}

export interface PreparedLogoUpload {
  dataUrl: string;
  width: number;
  height: number;
  fileName: string;
  mimeType: string;
}

export async function validateAndPrepareLogoFile(file: File): Promise<PreparedLogoUpload> {
  if (file.size === 0) {
    throw new Error('O arquivo selecionado está vazio.');
  }
  if (file.size > MAX_LOGO_BYTES) {
    throw new Error('A logomarca deve ter no máximo 2 MB.');
  }

  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type.toLowerCase();

  const isPng = mime === 'image/png' || ext === 'png';
  const isJpg = mime === 'image/jpeg' || mime === 'image/jpg' || ext === 'jpg' || ext === 'jpeg';
  const isSvg = mime === 'image/svg+xml' || ext === 'svg';

  if (!isPng && !isJpg && !isSvg) {
    throw new Error('Formato inválido. Utilize apenas arquivos PNG, JPG, JPEG ou SVG.');
  }

  let dataUrl: string;
  let normalizedMime = mime;

  if (isSvg) {
    const rawSvg = (await file.text()).replace(/^\uFEFF/, '').trim();
    if (!/<svg[\s>]/i.test(rawSvg) || !/<\/svg\s*>/i.test(rawSvg)) {
      throw new Error('Arquivo SVG inválido ou malformado.');
    }
    if (/<\s*script\b/i.test(rawSvg) || /javascript\s*:/i.test(rawSvg) || /<\s*foreignObject\b/i.test(rawSvg)) {
      throw new Error('Arquivo SVG rejeitado por conter scripts ou elementos não permitidos.');
    }
    const cleaned = rawSvg
      .replace(/<\?xml[\s\S]*?\?>/gi, '')
      .replace(DANGEROUS_SVG_TAGS_RE, '')
      .replace(EVENT_HANDLER_ATTR_RE, '')
      .replace(DANGEROUS_URI_ATTR_RE, '')
      .trim();

    const encoded = bytesToBase64(new TextEncoder().encode(cleaned));
    dataUrl = `data:image/svg+xml;base64,${encoded}`;
    normalizedMime = 'image/svg+xml';
  } else {
    const rawUrl = await readAsDataUrl(file);
    const targetMime = isPng ? 'image/png' : 'image/jpeg';
    const commaIdx = rawUrl.indexOf(',');
    if (commaIdx < 0) {
      throw new Error('Não foi possível processar a imagem selecionada.');
    }
    dataUrl = `data:${targetMime};base64,${rawUrl.slice(commaIdx + 1)}`;
    normalizedMime = targetMime;
  }

  const meta = await loadImageMeta(dataUrl);
  return {
    dataUrl,
    width: meta.width,
    height: meta.height,
    fileName: file.name,
    mimeType: normalizedMime,
  };
}
