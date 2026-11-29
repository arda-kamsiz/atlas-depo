'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
];

const NATIVE_DETECTOR_FORMATS = [
  'code_128',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
];

function playBeepFeedback() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(70);
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch (_) {
    // Ses izni yoksa sessiz devam et
  }
}

export default function BarcodeScannerModal({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Barkod / QR Okut',
}) {
  const rawId = useId();
  const readerElementId = `atlas-barcode-reader-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;

  const scannerRef = useRef(null);
  const nativeTimerRef = useRef(null);
  const scanLockRef = useRef(false);
  const fileInputRef = useRef(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState(null);
  const [zoomValue, setZoomValue] = useState(1);
  const [manualCode, setManualCode] = useState('');
  const [fileScanning, setFileScanning] = useState(false);
  const [engineLabel, setEngineLabel] = useState('');

  const stopScannerSafely = useCallback(async () => {
    if (nativeTimerRef.current) {
      clearInterval(nativeTimerRef.current);
      nativeTimerRef.current = null;
    }

    const instance = scannerRef.current;
    scannerRef.current = null;

    if (instance) {
      try {
        const state = instance.getState?.();
        // 2: SCANNING, 3: PAUSED
        if (state === 2 || state === 3) {
          await instance.stop();
        }
      } catch (_) {
        // Durdurma sırasındaki olası WebKit hatalarını yoksay
      }
      try {
        await instance.clear();
      } catch (_) {
        // DOM temizleme hatasını yoksay
      }
    }
  }, []);

  const handleDecodedValue = useCallback(
    async (rawText) => {
      const cleaned = String(rawText || '').trim();
      if (!cleaned || scanLockRef.current) return;
      scanLockRef.current = true;

      playBeepFeedback();
      await stopScannerSafely();
      setCameraReady(false);

      if (onScanSuccess) {
        onScanSuccess(cleaned);
      }
      if (onClose) {
        onClose();
      }
    },
    [onClose, onScanSuccess, stopScannerSafely]
  );

  const applyCameraEnhancements = useCallback(async (html5QrCode) => {
    try {
      const container = document.getElementById(readerElementId);
      const videoEl = container?.querySelector('video');
      if (videoEl) {
        videoEl.setAttribute('playsinline', 'true');
        videoEl.setAttribute('webkit-playsinline', 'true');
        videoEl.muted = true;
        if (videoEl.paused) {
          await videoEl.play().catch(() => {});
        }
      }

      const caps = html5QrCode.getRunningTrackCapabilities?.();
      if (!caps) return;

      if (caps.torch) {
        setTorchSupported(true);
      }

      const advancedConstraints = [];

      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        advancedConstraints.push({ focusMode: 'continuous' });
      }

      if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
        const minZ = caps.zoom.min;
        const maxZ = Math.min(caps.zoom.max, 4);
        const stepZ = caps.zoom.step || 0.1;
        // iOS/Android yakın odak netliği için varsayılan 1.5x (destekleniyorsa)
        const initialZ = Math.min(maxZ, Math.max(minZ, 1.5));
        setZoomRange({ min: minZ, max: maxZ, step: stepZ });
        setZoomValue(initialZ);
        if (initialZ > minZ) {
          advancedConstraints.push({ zoom: initialZ });
        }
      }

      if (advancedConstraints.length > 0 && html5QrCode.applyVideoConstraints) {
        await html5QrCode.applyVideoConstraints({
          advanced: advancedConstraints,
        });
      }
    } catch (_) {
      // Cihaz bazı gelişmiş kamera kısıtlarını desteklemiyorsa standart akışla devam et
    }
  }, [readerElementId]);

  const startNativeDetectorLoop = useCallback(async () => {
    if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
      setEngineLabel('Yüksek Çözünürlüklü Evrensel Tarayıcı');
      return;
    }

    try {
      let formatsToUse = NATIVE_DETECTOR_FORMATS;
      if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const filtered = NATIVE_DETECTOR_FORMATS.filter((f) => supported.includes(f));
        if (filtered.length > 0) formatsToUse = filtered;
      }

      const detector = new window.BarcodeDetector({ formats: formatsToUse });
      setEngineLabel('Donanım Hızlandırmalı Hibrit Tarayıcı');

      nativeTimerRef.current = setInterval(async () => {
        if (scanLockRef.current) return;
        const container = document.getElementById(readerElementId);
        const videoEl = container?.querySelector('video');
        if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) return;

        try {
          const barcodes = await detector.detect(videoEl);
          if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
            handleDecodedValue(barcodes[0].rawValue);
          }
        } catch (_) {
          // Kare okuma hatasını yoksay
        }
      }, 75);
    } catch (_) {
      setEngineLabel('Yüksek Çözünürlüklü Evrensel Tarayıcı');
    }
  }, [handleDecodedValue, readerElementId]);

  useEffect(() => {
    if (!isOpen) {
      stopScannerSafely();
      return;
    }

    let cancelled = false;
    scanLockRef.current = false;
    setCameraReady(false);
    setCameraError('');
    setTorchSupported(false);
    setTorchOn(false);
    setZoomRange(null);
    setZoomValue(1);
    setManualCode('');

    const initTimer = setTimeout(async () => {
      if (cancelled) return;
      const mountNode = document.getElementById(readerElementId);
      if (!mountNode) return;

      try {
        const html5QrCode = new Html5Qrcode(readerElementId, {
          formatsToSupport: SUPPORTED_FORMATS,
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        });
        scannerRef.current = html5QrCode;

        const config = {
          fps: 20,
          disableFlip: false,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const width = Math.max(220, Math.min(420, Math.floor(viewfinderWidth * 0.88)));
            const height = Math.max(130, Math.min(230, Math.floor(viewfinderHeight * 0.48)));
            return { width, height };
          },
          videoConstraints: {
            facingMode: 'environment',
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        };

        await html5QrCode.start(
          { facingMode: 'environment' },
          config,
          (decodedText) => {
            handleDecodedValue(decodedText);
          },
          () => {
            // Okuma bulunamayan ara kareleri sessiz geç
          }
        );

        if (cancelled) {
          await stopScannerSafely();
          return;
        }

        await applyCameraEnhancements(html5QrCode);
        await startNativeDetectorLoop();
        setCameraReady(true);
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err?.message?.includes('Permission') || err?.name === 'NotAllowedError'
              ? 'Kamera izni reddedildi. Tarayıcı ayarlarından kamera izni verin veya aşağıdan fotoğraf/manuel kod kullanın.'
              : 'Kamera başlatılamadı. Aşağıdan fotoğraf yükleyerek veya barkod numarasını yazarak devam edebilirsiniz.'
          );
        }
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      stopScannerSafely();
    };
  }, [
    isOpen,
    readerElementId,
    applyCameraEnhancements,
    handleDecodedValue,
    startNativeDetectorLoop,
    stopScannerSafely,
  ]);

  async function handleToggleTorch() {
    const instance = scannerRef.current;
    if (!instance || !torchSupported) return;
    const nextState = !torchOn;
    try {
      await instance.applyVideoConstraints({
        advanced: [{ torch: nextState }],
      });
      setTorchOn(nextState);
    } catch (_) {
      // Desteklenmiyorsa yoksay
    }
  }

  async function handleZoomChange(nextZoom) {
    const val = Number(nextZoom);
    setZoomValue(val);
    const instance = scannerRef.current;
    if (!instance || !zoomRange) return;
    try {
      await instance.applyVideoConstraints({
        advanced: [{ zoom: val }],
      });
    } catch (_) {
      // Desteklenmiyorsa yoksay
    }
  }

  async function handleScanImageFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileScanning(true);
    setCameraError('');

    try {
      await stopScannerSafely();
      const fileScanner = new Html5Qrcode(readerElementId, {
        formatsToSupport: SUPPORTED_FORMATS,
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      const decodedText = await fileScanner.scanFile(file, false);
      await fileScanner.clear();
      await handleDecodedValue(decodedText);
    } catch (_) {
      setCameraError(
        'Seçilen görselde barkod okunamadı. Barkodun net ve iyi aydınlatılmış olduğundan emin olun.'
      );
    } finally {
      setFileScanning(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  async function handleManualSubmit(e) {
    e.preventDefault();
    if (!manualCode.trim()) return;
    await handleDecodedValue(manualCode.trim());
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 px-3 py-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
        {/* ÜST BAŞLIK */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold">{title}</h3>
            <p className="text-[11px] text-slate-300">
              {engineLabel || 'Kamera hazırlanıyor...'} • Code-128, EAN-13, UPC ve QR
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await stopScannerSafely();
              onClose?.();
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            Kapat ✕
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* KAMERA GÖRÜNTÜ ALANI */}
          <div className="relative rounded-xl overflow-hidden bg-slate-950 border-2 border-slate-800 min-h-[240px] flex items-center justify-center">
            <div id={readerElementId} className="w-full" />

            {!cameraReady && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-white text-xs gap-2 p-4 text-center">
                <div className="w-7 h-7 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Arka kamera ve otomatik odak başlatılıyor...</span>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 font-medium">
              {cameraError}
            </div>
          )}

          {/* ZOOM VE FLAŞ KONTROLLERİ (iOS & Android Yakın Odak Yardımı) */}
          {cameraReady && (zoomRange || torchSupported) && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              {zoomRange && (
                <div className="flex-1 min-w-[180px] flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">
                    Yakınlaştır ({zoomValue.toFixed(1)}x)
                  </span>
                  <input
                    type="range"
                    min={zoomRange.min}
                    max={zoomRange.max}
                    step={zoomRange.step}
                    value={zoomValue}
                    onChange={(e) => handleZoomChange(e.target.value)}
                    className="flex-1 accent-blue-600"
                  />
                </div>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                    torchOn
                      ? 'bg-amber-400 border-amber-500 text-slate-950'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {torchOn ? 'Flaş: Açık' : 'Flaş Aç'}
                </button>
              )}
            </div>
          )}

          {/* İPUCU & FOTOĞRAFTAN TARA */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              İpucu: iPhone&apos;da netleme için telefonu barkoddan <strong>15-25 cm</strong> uzakta tutun.
            </span>

            <label className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer transition">
              {fileScanning ? 'Görsel Taranıyor...' : 'Fotoğraftan Tara'}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleScanImageFile}
                disabled={fileScanning}
                className="hidden"
              />
            </label>
          </div>

          {/* MANUEL BARKOD / SKU GİRİŞİ */}
          <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-200 flex gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Okunamıyorsa barkod / SKU kodunu yazın..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap"
            >
              Kodu Gönder
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}