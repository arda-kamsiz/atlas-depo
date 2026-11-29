'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

// En yaygın depo ve perakende barkod formatları (gereksiz formatlar çıkarılarak iOS hızı artırıldı)
const FAST_FORMATS = [
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.QR_CODE,
];

const NATIVE_FORMATS = [
  'code_128',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_39',
  'qr_code',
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
    // Ses engellendiyse sessiz devam et
  }
}

export default function BarcodeScannerModal({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Barkod / QR Okut',
}) {
  const rawId = useId();
  const hiddenHostId = `atlas-zxing-host-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const loopTimerRef = useRef(null);
  const scanLockRef = useRef(false);
  const frameIndexRef = useRef(0);
  const captureInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState(null);
  const [zoomValue, setZoomValue] = useState(1);
  const [manualCode, setManualCode] = useState('');
  const [fileScanning, setFileScanning] = useState(false);

  const cleanupCamera = useCallback(() => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((track) => track.stop());
      } catch (_) {
        // Track kapatma hatasını yoksay
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch (_) {
        // Video sıfırlama hatasını yoksay
      }
    }
  }, []);

  const finishWithCode = useCallback(
    (rawText) => {
      const cleaned = String(rawText || '').trim();
      if (!cleaned || scanLockRef.current) return;
      scanLockRef.current = true;

      playBeepFeedback();
      cleanupCamera();
      setCameraReady(false);

      if (onScanSuccess) onScanSuccess(cleaned);
      if (onClose) onClose();
    },
    [cleanupCamera, onClose, onScanSuccess]
  );

  // Orta yatay barkod bandını kırpıp kontrast artırarak küçük File nesnesine dönüştür
  const captureCroppedBandBlob = useCallback((videoEl, rotate90 = false) => {
    return new Promise((resolve) => {
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      if (!vw || !vh) {
        resolve(null);
        return;
      }

      // Ortadaki yatay barkod hedef şeridini al (%86 genişlik x %38 yükseklik)
      const cropW = Math.floor(vw * 0.86);
      const cropH = Math.floor(vh * 0.38);
      const cropX = Math.floor((vw - cropW) / 2);
      const cropY = Math.floor((vh - cropH) / 2);

      // iOS JS çözücüsünün milisaniyeler içinde okuması için maksimum 680px genişlik
      const targetW = Math.min(680, cropW);
      const targetH = Math.max(120, Math.round((cropH / cropW) * targetW));

      const canvas = document.createElement('canvas');
      if (rotate90) {
        canvas.width = targetH;
        canvas.height = targetW;
      } else {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.filter = 'contrast(1.35) grayscale(1)';

      if (rotate90) {
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(
          videoEl,
          cropX,
          cropY,
          cropW,
          cropH,
          -targetW / 2,
          -targetH / 2,
          targetW,
          targetH
        );
      } else {
        ctx.drawImage(videoEl, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH);
      }

      canvas.toBlob(
        (blob) => {
          resolve({ blob, canvas });
        },
        'image/jpeg',
        0.82
      );
    });
  }, []);

  useEffect(() => {
    if (!isOpen) {
      cleanupCamera();
      return;
    }

    let cancelled = false;
    scanLockRef.current = false;
    frameIndexRef.current = 0;
    setCameraReady(false);
    setCameraError('');
    setTorchSupported(false);
    setTorchOn(false);
    setZoomRange(null);
    setZoomValue(1);
    setManualCode('');

    async function startFastScanner() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Kamera API desteklenmiyor');
        }

        // 1. Arka kamerayı başlat (720p iOS odak hızı için en ideal çözünürlük)
        let stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });

        // 2. Çok kameralı iPhone'larda ultra-wide yerine ana arka kamerayı seç
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          const primaryBack = videoInputs.find((d) => {
            const lbl = (d.label || '').toLowerCase();
            const isBack = lbl.includes('back') || lbl.includes('arka') || lbl.includes('environment');
            const isUltra = lbl.includes('ultra') || lbl.includes('0.5') || lbl.includes('geniş');
            return isBack && !isUltra;
          });

          const currentTrack = stream.getVideoTracks()[0];
          const currentDeviceId = currentTrack?.getSettings?.()?.deviceId;

          if (primaryBack && primaryBack.deviceId && primaryBack.deviceId !== currentDeviceId) {
            stream.getTracks().forEach((t) => t.stop());
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                deviceId: { exact: primaryBack.deviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
            });
          }
        } catch (_) {
          // Cihaz listeleme kısıtlıysa mevcut akışla devam et
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;

        const videoEl = videoRef.current;
        if (!videoEl) return;
        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        videoEl.setAttribute('webkit-playsinline', 'true');
        videoEl.muted = true;
        await videoEl.play();

        // Kamera yetenekleri (Flaş / Zoom / Sürekli Odak)
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.();
        if (caps) {
          if (caps.torch) setTorchSupported(true);

          const adv = [];
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            adv.push({ focusMode: 'continuous' });
          }
          if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
            const minZ = caps.zoom.min;
            const maxZ = Math.min(caps.zoom.max, 4);
            const initZ = Math.min(maxZ, Math.max(minZ, 1.4));
            setZoomRange({ min: minZ, max: maxZ, step: caps.zoom.step || 0.1 });
            setZoomValue(initZ);
            if (initZ > minZ) adv.push({ zoom: initZ });
          }
          if (adv.length > 0 && track.applyConstraints) {
            await track.applyConstraints({ advanced: adv }).catch(() => {});
          }
        }

        if (!cancelled) {
          setCameraReady(true);
        }

        // Yerleşik BarcodeDetector varsa hazırla (Android Chrome / yeni Safari)
        let nativeDetector = null;
        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          try {
            nativeDetector = new window.BarcodeDetector({ formats: NATIVE_FORMATS });
          } catch (_) {
            nativeDetector = null;
          }
        }

        // iOS için tekil ZXing çözücü örneği
        const zxingScanner = new Html5Qrcode(hiddenHostId, {
          formatsToSupport: FAST_FORMATS,
          useBarCodeDetectorIfSupported: false,
          verbose: false,
        });

        // Bloke olmayan sıralı kare okuma döngüsü
        const scanNextFrame = async () => {
          if (cancelled || scanLockRef.current) return;

          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth === 0) {
            loopTimerRef.current = setTimeout(scanNextFrame, 90);
            return;
          }

          frameIndexRef.current += 1;
          const rotate90 = frameIndexRef.current % 4 === 0;

          try {
            const result = await captureCroppedBandBlob(v, rotate90);
            if (!result || cancelled || scanLockRef.current) return;

            if (nativeDetector && result.canvas) {
              const detected = await nativeDetector.detect(result.canvas);
              if (detected && detected.length > 0 && detected[0].rawValue) {
                finishWithCode(detected[0].rawValue);
                return;
              }
            }

            if (result.blob) {
              const frameFile = new File([result.blob], 'scan.jpg', {
                type: 'image/jpeg',
              });
              const decoded = await zxingScanner.scanFile(frameFile, false);
              if (decoded) {
                finishWithCode(decoded);
                return;
              }
            }
          } catch (_) {
            // Karede barkod bulunamadıysa bir sonraki kareye geç
          }

          if (!cancelled && !scanLockRef.current) {
            loopTimerRef.current = setTimeout(scanNextFrame, 75);
          }
        };

        loopTimerRef.current = setTimeout(scanNextFrame, 120);
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            err?.name === 'NotAllowedError'
              ? 'Kamera izni verilmedi. Aşağıdaki "iPhone Kamerasıyla Çek" butonunu veya manuel kod girişini kullanabilirsiniz.'
              : 'Canlı kamera başlatılamadı. Aşağıdaki "iPhone Kamerasıyla Çek" butonunu kullanabilirsiniz.'
          );
        }
      }
    }

    startFastScanner();

    return () => {
      cancelled = true;
      cleanupCamera();
    };
  }, [isOpen, hiddenHostId, captureCroppedBandBlob, cleanupCamera, finishWithCode]);

  async function handleToggleTorch() {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch (_) {
      // Desteklenmiyorsa yoksay
    }
  }

  async function handleZoomChange(nextZoom) {
    const val = Number(nextZoom);
    setZoomValue(val);
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !zoomRange) return;
    try {
      await track.applyConstraints({ advanced: [{ zoom: val }] });
    } catch (_) {
      // Desteklenmiyorsa yoksay
    }
  }

  // Fotoğraf veya iPhone yerel kamerasından çekilen görüntüyü tara
  async function handleImageFileSelected(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileScanning(true);
    setCameraError('');

    try {
      const fileScanner = new Html5Qrcode(hiddenHostId, {
        formatsToSupport: FAST_FORMATS,
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      const decodedText = await fileScanner.scanFile(file, false);
      await fileScanner.clear();
      finishWithCode(decodedText);
    } catch (_) {
      setCameraError(
        'Fotoğrafta barkod okunamadı. Barkodun yatay, net ve yakın çekildiğinden emin olun.'
      );
    } finally {
      setFileScanning(false);
      if (captureInputRef.current) captureInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  }

  function handleManualSubmit(e) {
    e.preventDefault();
    if (!manualCode.trim()) return;
    finishWithCode(manualCode.trim());
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 px-3 py-4 overflow-y-auto">
      {/* ZXing file decoder için gizli konteyner */}
      <div id={hiddenHostId} className="hidden" />

      <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
        {/* ÜST BAŞLIK */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold">{title}</h3>
            <p className="text-[11px] text-slate-300">
              Barkodu ortadaki kırmızı çizgiye hizalayın (Code-128, EAN-13, QR)
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              cleanupCamera();
              onClose?.();
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            Kapat ✕
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* CANLI KAMERA VİZÖRÜ VE YATAY BARKOD HEDEF ŞERİDİ */}
          <div className="relative rounded-xl overflow-hidden bg-slate-950 border-2 border-slate-800 h-60 sm:h-64 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />

            {/* Yatay Hedef Çerçevesi */}
            {cameraReady && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-[86%] h-[38%] border-2 border-emerald-400 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] flex items-center justify-center relative">
                  <div className="w-[92%] h-[2px] bg-red-500/90 shadow-sm" />
                </div>
              </div>
            )}

            {!cameraReady && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-white text-xs gap-2 p-4 text-center">
                <div className="w-7 h-7 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Kamera başlatılıyor...</span>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 font-medium">
              {cameraError}
            </div>
          )}

          {/* ZOOM VE FLAŞ */}
          {cameraReady && (zoomRange || torchSupported) && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              {zoomRange && (
                <div className="flex-1 min-w-[170px] flex items-center gap-2">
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

          {/* iOS İÇİN ANINDA YEREL KAMERA ÇEKİMİ & GALERİDEN SEÇ */}
          <div className="grid grid-cols-2 gap-2.5">
            <label className="py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold text-center cursor-pointer shadow-sm transition">
              {fileScanning ? 'Okunuyor...' : 'Kamerayla Çek ve Oku (iOS)'}
              <input
                ref={captureInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleImageFileSelected}
                disabled={fileScanning}
                className="hidden"
              />
            </label>

            <label className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold text-center cursor-pointer border border-slate-300 transition">
              {fileScanning ? 'Okunuyor...' : 'Galeriden / Fotoğraftan Seç'}
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageFileSelected}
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
              placeholder="Barkod / SKU kodunu elle yazın..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap"
            >
              Gönder
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}