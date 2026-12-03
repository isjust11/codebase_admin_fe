/**
 * postMessage contract mirrored from Host `wedding-invite/lib/live-preview.ts`.
 */
export const LIVE_PREVIEW_SOURCE_ADMIN = 'eventlab-admin' as const;
export const LIVE_PREVIEW_SOURCE_HOST = 'eventlab-host' as const;

export const LIVE_PREVIEW_MSG = {
  UPDATE: 'eventlab:live-preview',
  READY: 'eventlab:preview-ready',
  REQUEST: 'eventlab:preview-request',
  CAPTURE: 'eventlab:preview-capture',
  CAPTURE_RESULT: 'eventlab:preview-capture-result',
} as const;

export type LivePreviewPayload = {
  templateId: string;
  title?: string;
  slug?: string;
  data: Record<string, unknown>;
};

export function isLivePreviewReady(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const msg = data as Record<string, unknown>;
  return msg.source === LIVE_PREVIEW_SOURCE_HOST && msg.type === LIVE_PREVIEW_MSG.READY;
}

export function isLivePreviewCaptureResult(
  data: unknown,
): data is { source: string; type: string; dataUrl: string | null; error?: string | null } {
  if (!data || typeof data !== 'object') return false;
  const msg = data as Record<string, unknown>;
  return (
    msg.source === LIVE_PREVIEW_SOURCE_HOST &&
    msg.type === LIVE_PREVIEW_MSG.CAPTURE_RESULT
  );
}

export function buildLivePreviewMessage(payload: LivePreviewPayload) {
  return {
    source: LIVE_PREVIEW_SOURCE_ADMIN,
    type: LIVE_PREVIEW_MSG.UPDATE,
    payload,
  };
}

export function buildCaptureMessage() {
  return {
    source: LIVE_PREVIEW_SOURCE_ADMIN,
    type: LIVE_PREVIEW_MSG.CAPTURE,
  };
}

export function getLivePreviewHostUrl(): string {
  const base = (
    process.env.NEXT_PUBLIC_REACT_TEMPLATE_HOST_URL ||
    process.env.NEXT_PUBLIC_INVITE_HOST_URL ||
    'http://localhost:3000'
  ).replace(/\/$/, '');
  return `${base}/preview`;
}

export function dataUrlToFile(dataUrl: string, filename: string): File {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) {
    throw new Error('Invalid capture data URL');
  }
  const header = dataUrl.slice(0, comma);
  const base64 = dataUrl.slice(comma + 1);
  const mime = /data:([^;]+)/.exec(header)?.[1] || 'image/png';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mime });
}
