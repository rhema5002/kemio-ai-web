import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, RefreshCw, Upload, X } from 'lucide-react';
import type { ChatAttachment } from '../types/kemio';
import { createId } from '../lib/storage';

interface CameraCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (attachment: ChatAttachment) => void;
  onFallbackFilePick: () => void;
}

export function CameraCaptureModal({
  open,
  onClose,
  onCapture,
  onFallbackFilePick,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [ready, setReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setReady(false);
  }, []);

  const startCamera = useCallback(
    async (requestedFacing: 'environment' | 'user') => {
      stopStream();
      setErrorMsg(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg('Camera access is not available in this browser.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: requestedFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
          setReady(true);
        }
      } catch {
        setErrorMsg('Could not access the camera. Allow permission or choose an image file instead.');
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    void startCamera(facingMode);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      stopStream();
    };
    // Intentionally start/stop on open state or facing mode switch
  }, [open, facingMode, startCamera, stopStream, onClose]);

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const maxWidth = 1280;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);

    try {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      onCapture({
        id: createId(),
        kind: 'image',
        name: `camera-${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        dataUrl,
      });
      stopStream();
      onClose();
    } catch {
      setErrorMsg('Could not capture photo. Try uploading an image file instead.');
    }
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="animate-kemio-fade fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
    >
      <button
        type="button"
        onClick={onClose}
        className="fixed inset-0 bg-[var(--scrim)] backdrop-blur-xs"
        aria-label="Close camera"
      />

      <div className="relative z-10 flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--menu-border)]/70 bg-[var(--sidebar)] text-[var(--text)] shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 id="camera-modal-title" className="font-display text-sm font-semibold">
            Camera
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            aria-label="Close camera"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-[var(--bg)]">
          {errorMsg ? (
            <div className="px-6 text-center">
              <p className="text-sm text-[var(--muted)]">{errorMsg}</p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onFallbackFilePick();
                }}
                className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[var(--menu-border)] bg-[var(--surface-2)] px-4 text-xs font-medium text-[var(--text)] transition-colors hover:bg-white/20"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Choose image file</span>
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onFallbackFilePick();
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload</span>
          </button>

          <div className="flex items-center gap-2">
            {!errorMsg && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
                }
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                aria-label="Flip camera"
                title="Flip camera"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              disabled={!ready || Boolean(errorMsg)}
              onClick={handleCapture}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-[var(--btn-primary-bg)] px-4 text-xs font-medium text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
            >
              <Camera className="h-4 w-4" />
              <span>Capture</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
