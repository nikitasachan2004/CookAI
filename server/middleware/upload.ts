import type { RequestHandler } from 'express';

export interface UploadPolicy {
  maxBytes: number;
  allowedMimeTypes: readonly string[];
}

export const DEFAULT_IMAGE_UPLOAD_POLICY: UploadPolicy = {
  maxBytes: 2 * 1024 * 1024, // 2 MB
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
};

const MAGIC_SIGNATURES: Record<string, (buf: Buffer) => boolean> = {
  'image/jpeg': (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  'image/png': (buf) =>
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a,
  'image/webp': (buf) =>
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP',
};

export function validateUploadBuffer(
  buffer: Buffer,
  declaredMimeType: string,
  policy: UploadPolicy = DEFAULT_IMAGE_UPLOAD_POLICY
): { valid: true } | { valid: false; error: string } {
  if (!policy.allowedMimeTypes.includes(declaredMimeType)) {
    return { valid: false, error: `Unsupported file type. Allowed: ${policy.allowedMimeTypes.join(', ')}` };
  }
  if (buffer.length === 0) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }
  if (buffer.length > policy.maxBytes) {
    return { valid: false, error: `File exceeds maximum allowed size of ${policy.maxBytes} bytes.` };
  }
  const magicCheck = MAGIC_SIGNATURES[declaredMimeType];
  if (magicCheck && !magicCheck(buffer)) {
    return { valid: false, error: 'File contents do not match declared MIME type.' };
  }
  return { valid: true };
}

/**
 * Middleware enforcing Content-Length and Content-Type limits on upload routes.
 */
export function enforceUploadLimits(policy: UploadPolicy = DEFAULT_IMAGE_UPLOAD_POLICY): RequestHandler {
  return (req, res, next) => {
    const contentLength = Number(req.headers['content-length'] ?? 0);
    if (contentLength > policy.maxBytes) {
      return res.status(413).json({ error: `Payload exceeds maximum size of ${policy.maxBytes} bytes.` });
    }
    const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (contentType && !policy.allowedMimeTypes.includes(contentType) && contentType !== 'multipart/form-data') {
      return res.status(415).json({ error: 'Unsupported upload media type.' });
    }
    next();
  };
}
