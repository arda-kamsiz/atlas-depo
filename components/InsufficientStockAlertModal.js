'use client';

function parseInsufficientStockDetails(notification) {
  const meta = notification?.metadata || {};
  const msg = String(notification?.message || '');

  const actorMatch = msg.match(/^(.+?)\s*\(([^)]+)\),/);
  const productMatch = msg.match(/\[([^\]]+)\]\s*(.+?)\s*ürünü için/);
  const shelfMatch = msg.match(/ürünü için\s*([^\s]+)\s*rafından/);
  const reqMatch = msg.match(/rafından\s*([\d.,]+)\s*([^\s]+)\s*çıkış talebinde/);
  const availMatch = msg.match(/gerçek stok\s*([\d.,]+)\s*([^\s.]+)/);
  const dateMatch = msg.match(/\(([^)]+)\)\s*$/);

  const actorName =
    meta.actor_name || (actorMatch ? actorMatch[1].trim() : 'Bilinmeyen Personel');
  const warehouseLabel = meta.warehouse_name
    ? `${meta.warehouse_name}${meta.warehouse_code ? ` (${meta.warehouse_code})` : ''}`
    : actorMatch
    ? actorMatch[2].trim()
    : '-';

  const productSku = meta.product_sku || (productMatch ? productMatch[1].trim() : '-');
  const productName = meta.product_name || (productMatch ? productMatch[2].trim() : '-');
  const shelfCode = meta.shelf_code || (shelfMatch ? shelfMatch[1].trim() : '-');
  const unit = meta.unit || (reqMatch ? reqMatch[2].trim() : 'Adet');

  const requestedQty =
    meta.requested_qty !== undefined
      ? Number(meta.requested_qty)
      : reqMatch
      ? Number(reqMatch[1].replace(',', '.'))
      : 0;

  const availableQty =
    meta.available_qty !== undefined
      ? Number(meta.available_qty)
      : availMatch
      ? Number(availMatch[1].replace(',', '.'))
      : 0;

  const formattedDate =
    meta.formatted_date ||
    (meta.occurred_at
      ? new Date(meta.occurred_at).toLocaleString('tr-TR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : notification?.created_at
      ? new Date(notification.created_at).toLocaleString('tr-TR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : dateMatch
      ? dateMatch[1].trim()
      : '-');

  return {
    actorName,
    warehouseLabel,
    productSku,
    productName,
    shelfCode,
    unit,
    requestedQty,
    availableQty,
    deficitQty: Math.max(0, requestedQty - availableQty),
    formattedDate,
  };
}

export default function InsufficientStockAlertModal({ notification, onClose }) {
  if (!notification) return null;

  const details = parseInsufficientStockDetails(notification);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border-2 border-red-500 overflow-hidden">
        {/* Üst Başlık ve Sağ Üstteki Tek Kapatma Butonu (✕) */}
        <div className="px-5 py-4 bg-red-600 text-white flex items-center justify-between gap-3">
          <div>
            <span className="inline-block px-2 py-0.5 text-[11px] font-bold bg-white/20 text-white rounded mb-1">
              Yetersiz Stok Uyarı Detayı
            </span>
            <h3 className="text-base font-bold">Stok Yetersizliği İşlem Kaydı</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Uyarıyı Kapat"
            className="w-9 h-9 rounded-xl bg-red-700 hover:bg-red-800 text-white text-base font-bold flex items-center justify-center transition"
          >
            ✕
          </button>
        </div>

        {/* Uyarı İçeriği (Altında herhangi bir buton yok) */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block mb-0.5">İşlemi Yapan Personel</span>
              <span className="font-bold text-sm text-slate-900">{details.actorName}</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block mb-0.5">Tarih ve Saat</span>
              <span className="font-bold text-sm text-slate-900">{details.formattedDate}</span>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 sm:col-span-2">
              <span className="text-slate-500 block mb-1">Talep Edilen Ürün</span>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                  {details.productSku}
                </span>
                <span className="font-bold text-sm text-slate-900">{details.productName}</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 sm:col-span-2">
              <span className="text-slate-500 block mb-0.5">İlgili Depo ve Raf</span>
              <span className="font-bold text-sm text-slate-900">
                {details.warehouseLabel} •{' '}
                <span className="font-mono text-indigo-700">Raf {details.shelfCode}</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200">
              <span className="text-[11px] font-semibold text-red-700 block mb-1">
                Talep Edilen Çıkış Miktarı
              </span>
              <span className="text-lg font-extrabold text-red-900">
                {details.requestedQty} {details.unit}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
              <span className="text-[11px] font-semibold text-emerald-700 block mb-1">
                Mevcut Gerçek Stok
              </span>
              <span className="text-lg font-extrabold text-emerald-900">
                {details.availableQty} {details.unit}
              </span>
            </div>
          </div>

          {details.deficitQty > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
              Eksik Stok Farkı: <strong>{details.deficitQty} {details.unit}</strong> yetersiz bakiye nedeniyle işlem engellendi.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}