'use client';

import { useEffect, useRef, useState } from 'react';

export default function BarcodeScannerModal({
  isOpen,
  onClose,
  onScanSuccess,
  title = 'Barkod / QR Kod Okut',
}) {
  const [cameraError, setCameraError] = useState('');
  const [starting, setStarting] = useState(true);

  const scannerRef = useRef(null);
  const hasScannedRef = useRef(false);
  const onScanSuccessRef = useRef(onScanSuccess);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onScanSuccessRef.current = onScanSuccess;
    onCloseRef.current = onClose;
  }, [onScanSuccess, onClose]);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    hasScannedRef.current = false;
    setCameraError('');
    setStarting(true);

    async function startScanner() {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (!isMounted) return;

        const html5QrCode = new Html5Qrcode('atlas-barcode-reader', {
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
          verbose: false,
        });
        scannerRef.current = html5QrCode;

        const config = {
          fps: 25,
          disableFlip: false,
          videoConstraints: {
            facingMode: 'environment',
            width: { min: 640, ideal: 1280, max: 1920 },
            height: { min: 480, ideal: 720, max: 1080 },
          },
        };

        const handleDecoded = async (decodedText) => {
          if (hasScannedRef.current || !isMounted) return;
          hasScannedRef.current = true;
          const clean = String(decodedText || '').trim();

          try {
            if (html5QrCode.isScanning) {
              await html5QrCode.stop();
            }
            html5QrCode.clear();
          } catch (_) {
            // Durdurma sırasındaki olası durumları yoksay
          }

          if (onCloseRef.current) onCloseRef.current();
          if (onScanSuccessRef.current) onScanSuccessRef.current(clean);
        };

        try {
          await html5QrCode.start({ facingMode: 'environment' }, config, handleDecoded, () => {});
        } catch {
          const cameras = await Html5Qrcode.getCameras();
          if (!cameras || cameras.length === 0) {
            throw new Error('Cihazda kullanılabilir kamera bulunamadı.');
          }
          await html5QrCode.start(
            cameras[0].id,
            {
              fps: 25,
              disableFlip: false,
            },
            handleDecoded,
            () => {}
          );
        }

        if (isMounted) {
          setStarting(false);
        }
      } catch (err) {
        if (isMounted) {
          setStarting(false);
          setCameraError(
            err?.message?.includes('Permission') || err?.name === 'NotAllowedError'
              ? 'Kamera izni reddedildi. Tarayıcı ayarlarından kamera erişimine izin verin.'
              : `Kamera başlatılamadı: ${err?.message || 'Bilinmeyen hata'}`
          );
        }
      }
    }

    startScanner();

    return () => {
      isMounted = false;
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        Promise.resolve()
          .then(() => (instance.isScanning ? instance.stop() : null))
          .then(() => instance.clear())
          .catch(() => {});
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-bold">{title}</h3>
            <p className="text-[11px] text-slate-300">
              Barkodu kamera görüntüsünün içine tutun, algılandığında otomatik kapanır
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            ✕ Kapat
          </button>
        </div>

        <div className="p-5 space-y-4">
          {starting && !cameraError && (
            <div className="py-4 text-center text-xs font-medium text-slate-500">
              Kamera başlatılıyor...
            </div>
          )}

          {cameraError ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 space-y-2">
              <div className="font-bold">Kamera Erişim Hatası</div>
              <div>{cameraError}</div>
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-xl border-2 border-blue-500 bg-black">
              <div id="atlas-barcode-reader" className="w-full" />
              {!starting && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-4/5 h-24 border-2 border-emerald-400/80 rounded-lg shadow-[0_0_0_9999px_rgba(0,0,0,0.22)]" />
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Tüm 1D / 2D Barkod ve QR Formatları Aktif</span>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
            >
              İptal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}