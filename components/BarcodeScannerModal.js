'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const SUPPORTED_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'qr_code',
  'data_matrix',
];

function playBeepFeedback() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.13);
  } catch {
    // Ses engellendiyse sessiz devam et
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(100);
    }
  } catch {
    // Titreşim desteklenmiyorsa yoksay
  }
}

export default function BarcodeScannerModal({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Barkod Okut',
}) {
  const videoRef = useRef(null);
  const manualInputRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const hasScannedRef = useRef(false);

  const [manualCode, setManualCode] = useState('');
  const [cameraStatus, setCameraStatus] = useState('starting'); // starting | active | unsupported | error
  const [cameraMessage, setCameraMessage] = useState('');
  const [cameras, setCameras] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const triggerSuccess = useCallback(
    (rawValue) => {
      const clean = String(rawValue || '').trim();
      if (!clean || hasScannedRef.current) return;
      hasScannedRef.current = true;
      playBeepFeedback();
      stopCamera();
      onClose?.();
      onScanSuccess?.(clean);
    },
    [onClose, onScanSuccess, stopCamera]
  );

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setManualCode('');
      return;
    }

    hasScannedRef.current = false;
    setManualCode('');

    const focusTimer = setTimeout(() => {
      manualInputRef.current?.focus();
    }, 80);

    let cancelled = false;

    async function startScanner() {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraStatus('unsupported');
        setCameraMessage(
          'Bu tarayıcıda kamera akışı kullanılamıyor. El tipi barkod okuyucu veya aşağıdaki giriş alanını kullanabilirsiniz.'
        );
        return;
      }

      setCameraStatus('starting');
      setCameraMessage('');

      try {
        const constraints = selectedDeviceId
          ? { video: { deviceId: { exact: selectedDeviceId } }, audio: false }
          : {
              video: {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];

        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities();
          setTorchSupported(Boolean(caps?.torch));
        }

        if (navigator.mediaDevices.enumerateDevices) {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
          setCameras(videoInputs);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        setCameraStatus('active');

        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          let detector;
          try {
            detector = new window.BarcodeDetector({ formats: SUPPORTED_FORMATS });
          } catch {
            detector = new window.BarcodeDetector();
          }

          const detectLoop = async () => {
            if (cancelled || hasScannedRef.current) return;
            const videoEl = videoRef.current;
            if (videoEl && videoEl.readyState >= 2) {
              try {
                const barcodes = await detector.detect(videoEl);
                if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
                  triggerSuccess(barcodes[0].rawValue);
                  return;
                }
              } catch {
                // Tek kare okuma hatasını yoksay
              }
            }
            rafRef.current = requestAnimationFrame(detectLoop);
          };

          rafRef.current = requestAnimationFrame(detectLoop);
        } else {
          setCameraMessage(
            'Kamera açık. Tarayıcınız yerleşik barkod algılamayı desteklemiyorsa el tipi barkod okuyucu veya aşağıdaki alandan kodu girin.'
          );
        }
      } catch {
        if (!cancelled) {
          setCameraStatus('error');
          setCameraMessage(
            'Kamera açılamadı veya izin verilmedi. El tipi barkod okuyucu ile okutabilir ya da barkod/SKU kodunu yazabilirsiniz.'
          );
        }
      }
    }

    startScanner();

    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
      stopCamera();
    };
  }, [isOpen, selectedDeviceId, stopCamera, triggerSuccess]);

  async function handleToggleTorch() {
    const videoTrack = streamRef.current?.getVideoTracks()?.[0];
    if (!videoTrack) return;
    const nextState = !torchOn;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: nextState }],
      });
      setTorchOn(nextState);
    } catch {
      // Flaş açılamadıysa yoksay
    }
  }

  function handleSwitchCamera() {
    if (cameras.length < 2) return;
    const currentIndex = cameras.findIndex((c) => c.deviceId === selectedDeviceId);
    const nextIndex = (currentIndex + 1) % cameras.length;
    setSelectedDeviceId(cameras[nextIndex].deviceId);
  }

  function handleManualSubmit(e) {
    e.preventDefault();
    if (!manualCode.trim()) return;
    triggerSuccess(manualCode.trim());
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 px-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-700 overflow-hidden">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">{title}</h3>
            <p className="text-[11px] text-slate-300">
              Kameraya barkodu gösterin veya el tipi okuyucuyla okutun
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose?.();
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            ✕ Kapat
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative w-full h-56 rounded-xl bg-slate-950 overflow-hidden border border-slate-300 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${
                cameraStatus === 'active' ? 'block' : 'hidden'
              }`}
            />

            {cameraStatus === 'active' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-64 h-28 border-2 border-emerald-400 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] flex items-center justify-center">
                  <div className="w-full h-0.5 bg-red-500/80 animate-pulse" />
                </div>
              </div>
            )}

            {cameraStatus === 'starting' && (
              <div className="text-xs font-semibold text-slate-300 px-4 text-center">
                Kamera başlatılıyor...
              </div>
            )}

            {(cameraStatus === 'error' || cameraStatus === 'unsupported') && (
              <div className="text-xs text-slate-200 px-5 text-center leading-relaxed">
                {cameraMessage}
              </div>
            )}

            {cameraStatus === 'active' && (cameras.length > 1 || torchSupported) && (
              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-2">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shadow ${
                      torchOn
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-900/85 text-white border border-slate-600'
                    }`}
                  >
                    {torchOn ? 'Flaş Açık' : 'Flaş'}
                  </button>
                )}
                {cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="px-2.5 py-1 rounded-lg bg-slate-900/85 text-white border border-slate-600 text-[11px] font-bold shadow"
                  >
                    Kamera Değiştir
                  </button>
                )}
              </div>
            )}
          </div>

          {cameraStatus === 'active' && cameraMessage && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
              {cameraMessage}
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              Barkod / Ürün Kodu (El Tipi Okuyucu veya Manuel Giriş)
            </label>
            <div className="flex gap-2">
              <input
                ref={manualInputRef}
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Barkod okutun veya KHV001 yazın..."
                className="flex-1 rounded-xl border-2 border-slate-300 focus:border-blue-600 px-3.5 py-2 text-sm font-mono font-bold text-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold shadow-sm"
              >
                Bul
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}