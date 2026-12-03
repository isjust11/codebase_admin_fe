'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCaptureMessage,
  buildLivePreviewMessage,
  dataUrlToFile,
  getLivePreviewHostUrl,
  isLivePreviewCaptureResult,
  isLivePreviewReady,
  type LivePreviewPayload,
} from '@/lib/live-preview';
import { Camera, RefreshCw, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

type Props = {
  templateId: string;
  title?: string;
  slug?: string;
  data: Record<string, unknown>;
  className?: string;
  /** When set, shows Capture and returns a PNG File of the host preview. */
  onCapture?: (file: File) => void;
  captureLabel?: string;
};

/**
 * Phone-framed iframe → Host `/preview`.
 * Pushes draft payload via postMessage whenever props change (debounced).
 */
export default function LivePreviewPanel({
  templateId,
  title,
  slug,
  data,
  className = '',
  onCapture,
  captureLabel = 'Capture',
}: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const previewUrl = useMemo(() => getLivePreviewHostUrl(), []);
  const captureWaiterRef = useRef<{
    resolve: (dataUrl: string) => void;
    reject: (err: Error) => void;
    timer: number;
  } | null>(null);

  const payload: LivePreviewPayload = useMemo(
    () => ({
      templateId: templateId || 'wedding-basic',
      title: title || 'Live preview',
      slug: slug || 'preview',
      data: data || {},
    }),
    [templateId, title, slug, data],
  );

  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  const postPayload = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(buildLivePreviewMessage(payloadRef.current), '*');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'postMessage failed');
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (isLivePreviewReady(event.data)) {
        setReady(true);
        postPayload();
        return;
      }
      if (!isLivePreviewCaptureResult(event.data)) return;
      const waiter = captureWaiterRef.current;
      if (!waiter) return;
      window.clearTimeout(waiter.timer);
      captureWaiterRef.current = null;
      const raw = event.data.dataUrl;
      const dataUrl = typeof raw === 'string' ? raw.trim() : '';
      if (event.data.error || !dataUrl) {
        waiter.reject(
          new Error(
            (typeof event.data.error === 'string' && event.data.error) ||
              'Capture failed — Host không trả dataUrl (deploy lại wedding-invite /preview)',
          ),
        );
        return;
      }
      waiter.resolve(dataUrl);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (captureWaiterRef.current) {
        window.clearTimeout(captureWaiterRef.current.timer);
        captureWaiterRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => postPayload(), 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, ready]);

  const handleCapture = async () => {
    if (!onCapture) return;
    const win = iframeRef.current?.contentWindow;
    if (!win || !ready) {
      toast.error('Preview chưa sẵn sàng để capture');
      return;
    }
    if (captureWaiterRef.current) return;

    setCapturing(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          captureWaiterRef.current = null;
          reject(new Error('Capture timeout — kiểm tra Host /preview đã deploy chưa'));
        }, 15000);
        captureWaiterRef.current = { resolve, reject, timer };
        try {
          win.postMessage(buildCaptureMessage(), '*');
        } catch (err) {
          window.clearTimeout(timer);
          captureWaiterRef.current = null;
          reject(err instanceof Error ? err : new Error('postMessage failed'));
        }
      });

      const slugSafe = (slug || templateId || 'template')
        .trim()
        .replace(/[^a-zA-Z0-9-_]+/g, '-')
        .replace(/^-|-$/g, '') || 'template';
      if (!dataUrl.startsWith('data:image/')) {
        throw new Error(
          `Host trả về dataUrl không hợp lệ (${dataUrl.slice(0, 48) || typeof dataUrl}). Cần Host /preview đã có handler Capture.`,
        );
      }
      const ext = dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png';
      const file = dataUrlToFile(dataUrl, `${slugSafe}-thumbnail.${ext}`);
      if (!file.size) {
        throw new Error('File capture rỗng');
      }
      onCapture(file);
      toast.success('Đã capture làm ảnh thumbnail');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Capture thất bại');
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div className={`flex flex-col items-center ${className}`}>
      <div className="mb-3 flex w-full max-w-[340px] items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-stone-600">
          <Smartphone className="h-3.5 w-3.5" />
          Live preview
        </div>
        <div className="flex items-center gap-1.5">
          {onCapture ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={!ready || capturing}
              onClick={() => void handleCapture()}
            >
              <Camera className="mr-1 h-3 w-3" />
              {capturing ? '…' : captureLabel}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => {
              setReady(false);
              setReloadKey((k) => k + 1);
            }}
          >
            <RefreshCw className="mr-1 h-3 w-3" />
            Reload
          </Button>
        </div>
      </div>

      <div
        className="relative bg-neutral-900 shadow-2xl"
        style={{ width: 320, height: 690, borderRadius: 40, padding: 10 }}
      >
        <div className="absolute left-1/2 top-3 z-10 h-5 w-24 -translate-x-1/2 rounded-full bg-neutral-950" />
        <iframe
          key={reloadKey}
          ref={iframeRef}
          title="EventLab live preview"
          className="h-full w-full border-0 bg-white"
          style={{ borderRadius: 30 }}
          src={previewUrl}
          sandbox="allow-scripts allow-same-origin allow-popups"
          onLoad={() => {
            // Host may post READY; also nudge after load
            window.setTimeout(() => postPayload(), 300);
          }}
        />
      </div>

      <p className="mt-3 max-w-[320px] text-center text-[11px] text-stone-500">
        {ready ? (
          <>
            Đồng bộ với Host <code className="rounded bg-stone-100 px-1">{previewUrl}</code>
          </>
        ) : (
          <>Đang kết nối Host preview…</>
        )}
      </p>
      {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : null}
      {!templateId ? (
        <p className="mt-1 text-xs text-amber-700">Nhập slug package (vd. wedding-basic) để preview.</p>
      ) : null}
    </div>
  );
}
