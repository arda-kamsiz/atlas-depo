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
  const [detectedText, setDetectedText] = useState('');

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
    setDetectedText('');
    setStarting(true);

    async function startScanner() {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (!isMounted) return;

        const formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.QR_CODE,
        ];

        const html5QrCode = new Html5Qrcode('atlas-barcode-reader', {
          formatsToSupport,
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
          verbose: false,
        });
        scannerRef.current = html5QrCode;

        const config = {
          fps: 20,
          disableFlip: true,
          qrbox: (viewfinderWidth, viewfinderHeight) => ({
            width: Math.max(240, Math.min(380, Math.floor(viewfinderWidth * 0.88))),
            height: Math.max(120, Math.min(180, Math.floor(viewfinderHeight * 0.45))),
          }),
          videoConstraints: {
            facingMode: 'environment',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        };

        const handleDecoded = async (decodedText) => {
          if (hasScannedRef.current || !isMounted) return;
          hasScannedRef.current = true;
          const clean = decodedText.trim();
          setDetectedText(clean);

          try {
            if (html5QrCode.isScanning) {
              await html5QrCode.stop();
            }
            html5QrCode.clear();
          } catch (_) {
            // Durdurma sırasındaki olası durumları yoksay
          }

          setTimeout(() => {
            if (onScanSuccessRef.current) onScanSuccessRef.current(clean);
            if (onCloseRef.current) onCloseRef.current();
          }, 180);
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
              fps: 20,
              disableFlip: true,
              qrbox: config.qrbox,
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
              Barkodu yatay çizgiler çerçeveye sığacak şekilde 15–20 cm uzaktan tutun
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
              Yüksek çözünürlüklü kamera başlatılıyor...
            </div>
          )}

          {detectedText && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-center text-xs sm:text-sm font-bold text-emerald-800">
              Barkod Okundu: {detectedText}
            </div>
          )}

          {cameraError ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 space-y-2">
              <div className="font-bold">Kamera Erişim Hatası</div>
              <div>{cameraError}</div>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border-2 border-blue-500 bg-black">
              <div id="atlas-barcode-reader" className="w-full" />
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Code-128, EAN-13, EAN-8, UPC, QR</span>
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