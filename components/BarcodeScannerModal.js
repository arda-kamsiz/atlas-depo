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

async function createUniversalBarcodeDetector() {
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      const supported =
        typeof window.BarcodeDetector.getSupportedFormats === 'function'
          ? await window.BarcodeDetector.getSupportedFormats()
          : [];
      if (supported.includes('ean_13') && supported.includes('code_128')) {
        return new window.BarcodeDetector({ formats: SUPPORTED_FORMATS });
      }
    } catch {
      // Yerleşik API başarısız olursa WASM polyfill'e geç
    }
  }

  const { BarcodeDetector: PolyfillDetector } = await import(
    'barcode-detector/ponyfill'
  );
  return new PolyfillDetector({ formats: SUPPORTED_FORMATS });
}

export default function BarcodeScannerModal({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Barkod Okut',
}) {
  const videoRef = useRef(null);
  const manualInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const streamRef = useRef(null);
  const scanTimerRef = useRef(null);
  const detectorRef = useRef(null);
  const scanTickRef = useRef(0);
  const hasScannedRef = useRef(false);

  const [manualCode, setManualCode] = useState('');
  const [cameraStatus, setCameraStatus] = useState('starting'); // starting | active | unsupported | error
  const [cameraMessage, setCameraMessage] = useState('');
  const [cameras, setCameras] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [torchOn, setTorchOn] = useState(false);
  const [zoom2x, setZoom2x] = useState(false);
  const [zoomSupported, setZoomSupported] = useState(false);
  const [isDecodingImage, setIsDecodingImage] = useState(false);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setZoom2x(false);
    setZoomSupported(false);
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

  const detectFromVideoFrame = useCallback(async (videoEl, detector) => {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    if (!vw || !vh) return null;

    scanTickRef.current += 1;
    const tick = scanTickRef.current;

    // 1. Öncelik: Ortadaki yeşil barkod çerçevesini yüksek netlikle tara
    const cropW = Math.floor(vw * 0.82);
    const cropH = Math.floor(vh * 0.48);
    const cropX = Math.floor((vw - cropW) / 2);
    const cropY = Math.floor((vh - cropH) / 2);

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = cropW;
    cropCanvas.height = cropH;
    const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
    if (cropCtx) {
      cropCtx.drawImage(videoEl, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
      const cropCodes = await detector.detect(cropCanvas);
      if (cropCodes?.length > 0 && cropCodes[0].rawValue) {
        return cropCodes[0].rawValue;
      }
    }

    // 2. Her 2 karede bir tam ekranı tara (çerçeve dışına taşan barkodlar için)
    if (tick % 2 === 0) {
      const fullCodes = await detector.detect(videoEl);
      if (fullCodes?.length > 0 && fullCodes[0].rawValue) {
        return fullCodes[0].rawValue;
      }
    }

    // 3. Her 4 karede bir 90 derece döndürerek tara (dikey tutulan barkodlar için)
    if (tick % 4 === 0) {
      const rotCanvas = document.createElement('canvas');
      rotCanvas.width = vh;
      rotCanvas.height = vw;
      const rotCtx = rotCanvas.getContext('2d', { willReadFrequently: true });
      if (rotCtx) {
        rotCtx.translate(vh / 2, vw / 2);
        rotCtx.rotate(Math.PI / 2);
        rotCtx.drawImage(videoEl, -vw / 2, -vh / 2);
        const rotCodes = await detector.detect(rotCanvas);
        if (rotCodes?.length > 0 && rotCodes[0].rawValue) {
          return rotCodes[0].rawValue;
        }
      }
    }

    return null;
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setManualCode('');
      setCameraMessage('');
      return;
    }

    hasScannedRef.current = false;
    scanTickRef.current = 0;
    setManualCode('');
    setCameraMessage('');

    let cancelled = false;

    async function startScanner() {
      try {
        if (!detectorRef.current) {
          detectorRef.current = await createUniversalBarcodeDetector();
        }
      } catch {
        if (!cancelled) {
          setCameraMessage(
            'Otomatik barkod motoru yüklenemedi. Fotoğraf arşivinden seçebilir veya kodu manuel girebilirsiniz.'
          );
        }
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraStatus('unsupported');
        setCameraMessage(
          'Bu tarayıcıda canlı kamera kullanılamıyor. "Fotoğraf Arşivini Kullan" veya aşağıdaki giriş alanını kullanabilirsiniz.'
        );
        return;
      }

      setCameraStatus('starting');

      try {
        const constraints = selectedDeviceId
          ? {
              video: {
                deviceId: { exact: selectedDeviceId },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
              },
              audio: false,
            }
          : {
              video: {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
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

        if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
          try {
            await videoTrack.applyConstraints({
              advanced: [{ focusMode: 'continuous' }],
            });
          } catch {
            // Sürekli odak desteklenmiyorsa yoksay
          }
        }

        setTimeout(() => {
          if (cancelled || !videoTrack?.getCapabilities) return;
          try {
            const caps = videoTrack.getCapabilities();
            if (caps?.zoom) {
              setZoomSupported(true);
            }
          } catch {
            // Yoksay
          }
        }, 400);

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

        const runDetectionLoop = async () => {
          if (cancelled || hasScannedRef.current) return;
          const videoEl = videoRef.current;
          const detector = detectorRef.current;

          if (videoEl && detector && videoEl.readyState >= 2) {
            try {
              const found = await detectFromVideoFrame(videoEl, detector);
              if (found) {
                triggerSuccess(found);
                return;
              }
            } catch {
              // Tek kare okuma hatasını yoksay
            }
          }

          if (!cancelled && !hasScannedRef.current) {
            scanTimerRef.current = setTimeout(runDetectionLoop, 120);
          }
        };

        scanTimerRef.current = setTimeout(runDetectionLoop, 200);
      } catch {
        if (!cancelled) {
          setCameraStatus('error');
          setCameraMessage(
            'Kamera açılamadı veya izin verilmedi. "Fotoğraf Arşivini Kullan" ile galeriden barkod seçebilir ya da kodu yazabilirsiniz.'
          );
        }
      }
    }

    startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isOpen, selectedDeviceId, detectFromVideoFrame, stopCamera, triggerSuccess]);

  async function handleToggleTorch() {
    const videoTrack = streamRef.current?.getVideoTracks()?.[0];
    if (!videoTrack || typeof videoTrack.applyConstraints !== 'function') {
      setCameraMessage('Bu cihazda kamera flaşı kontrol edilemiyor.');
      return;
    }

    const nextState = !torchOn;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: nextState }],
      });
      setTorchOn(nextState);
      setCameraMessage('');
    } catch {
      setCameraMessage(
        'Bu kamera lensi flaş açmayı desteklemiyor. Arka ana kameraya geçmeyi deneyin.'
      );
    }
  }

  async function handleToggleZoom() {
    const videoTrack = streamRef.current?.getVideoTracks()?.[0];
    if (!videoTrack?.getCapabilities) return;
    const caps = videoTrack.getCapabilities();
    if (!caps?.zoom) return;

    const nextZoom = !zoom2x;
    const targetZoom = nextZoom
      ? Math.min(2, caps.zoom.max || 2)
      : Math.max(1, caps.zoom.min || 1);

    try {
      await videoTrack.applyConstraints({
        advanced: [{ zoom: targetZoom }],
      });
      setZoom2x(nextZoom);
    } catch {
      // Yakınlaştırma desteklenmiyorsa yoksay
    }
  }

  async function handleRefocusTap() {
    const videoTrack = streamRef.current?.getVideoTracks()?.[0];
    if (!videoTrack || typeof videoTrack.applyConstraints !== 'function') return;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ focusMode: 'continuous' }],
      });
    } catch {
      // Yoksay
    }
  }

  function handleSwitchCamera() {
    if (cameras.length < 2) return;
    const currentIndex = cameras.findIndex((c) => c.deviceId === selectedDeviceId);
    const nextIndex = (currentIndex + 1) % cameras.length;
    setSelectedDeviceId(cameras[nextIndex].deviceId);
  }

  async function handleGalleryFileChange(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsDecodingImage(true);
    setCameraMessage('');

    try {
      if (!detectorRef.current) {
        detectorRef.current = await createUniversalBarcodeDetector();
      }
      const detector = detectorRef.current;

      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.src = objectUrl;

      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });

      let codes = await detector.detect(img);

      // Ham görselde okunamazsa ölçeklenmiş ve 90° döndürülmüş kopyaları dene
      if (!codes || codes.length === 0) {
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          codes = await detector.detect(canvas);
        }

        if (!codes || codes.length === 0) {
          const rotCanvas = document.createElement('canvas');
          rotCanvas.width = h;
          rotCanvas.height = w;
          const rotCtx = rotCanvas.getContext('2d');
          if (rotCtx) {
            rotCtx.translate(h / 2, w / 2);
            rotCtx.rotate(Math.PI / 2);
            rotCtx.drawImage(img, -w / 2, -h / 2, w, h);
            codes = await detector.detect(rotCanvas);
          }
        }
      }

      URL.revokeObjectURL(objectUrl);

      if (codes && codes.length > 0 && codes[0].rawValue) {
        triggerSuccess(codes[0].rawValue);
      } else {
        setCameraMessage(
          'Seçilen fotoğrafta barkod algılanamadı. Barkodun net göründüğü bir fotoğraf seçin veya kodu aşağıya yazın.'
        );
      }
    } catch {
      setCameraMessage(
        'Fotoğraf işlenirken hata oluştu. Farklı bir görsel seçin veya barkod numarasını yazın.'
      );
    } finally {
      setIsDecodingImage(false);
    }
  }

  function handleManualSubmit(e) {
    e.preventDefault();
    if (!manualCode.trim()) return;
    triggerSuccess(manualCode.trim());
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 px-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-700 overflow-hidden max-h-[94vh] overflow-y-auto">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">{title}</h3>
            <p className="text-[11px] text-slate-300">
              Kameraya barkodu gösterin, fotoğraf arşivinden seçin veya okutun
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
          <div
            onClick={handleRefocusTap}
            className="relative w-full h-56 rounded-xl bg-slate-950 overflow-hidden border border-slate-300 flex items-center justify-center cursor-pointer"
          >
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
                Kamera ve barkod okuyucu hazırlanıyor...
              </div>
            )}

            {(cameraStatus === 'error' || cameraStatus === 'unsupported') && (
              <div className="text-xs text-slate-200 px-5 text-center leading-relaxed">
                {cameraMessage || 'Kamera kullanılamıyor.'}
              </div>
            )}

            {cameraStatus === 'active' && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-2.5 inset-x-2.5 flex flex-wrap items-center justify-end gap-1.5"
              >
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold shadow ${
                    torchOn
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-slate-900/90 text-white border border-slate-600'
                  }`}
                >
                  {torchOn ? 'Flaş Kapat' : 'Flaş Aç'}
                </button>

                {zoomSupported && (
                  <button
                    type="button"
                    onClick={handleToggleZoom}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold shadow ${
                      zoom2x
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-900/90 text-white border border-slate-600'
                    }`}
                  >
                    {zoom2x ? '2x Yakın' : '1x'}
                  </button>
                )}

                {cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900/90 text-white border border-slate-600 text-[11px] font-bold shadow"
                  >
                    Kamera Değiştir
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Fotoğraf Arşivini Kullan (Android & iOS Ortak Galeri Seçici) */}
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleGalleryFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isDecodingImage}
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-2.5 px-4 rounded-xl border-2 border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-900 text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2"
            >
              {isDecodingImage
                ? 'Fotoğraftaki Barkod Okunuyor...'
                : 'Fotoğraf Arşivini Kullan (Galeriden Seç)'}
            </button>
          </div>

          {cameraStatus === 'active' && cameraMessage && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-900">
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