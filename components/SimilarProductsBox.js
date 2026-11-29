'use client';

export default function SimilarProductsBox({
  query,
  similarItems = [],
  onSelect,
  actionLabel = 'Bu Ürünü Seç',
  isActionDisabled,
  renderMeta,
}) {
  if (!similarItems || similarItems.length === 0) return null;

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3 text-left">
      <div>
        <div className="text-xs sm:text-sm font-bold text-amber-950">
          &quot;{query}&quot; ürünü bulunamadı, ancak koduna veya adına benzer şu ürünler var:
        </div>
        <div className="text-[11px] text-amber-800 mt-0.5">
          Harf ve sayı benzerliğine göre eşleşen en yakın sistem ürünleri aşağıda listelenmiştir.
        </div>
      </div>

      <div className="divide-y divide-amber-200/80 bg-white rounded-xl border border-amber-200">
        {similarItems.map(({ product: prod, score, reason }) => {
          const disabled = typeof isActionDisabled === 'function' ? isActionDisabled(prod) : false;
          const label =
            typeof actionLabel === 'function' ? actionLabel(prod) : actionLabel;

          return (
            <div
              key={prod.id}
              className="p-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                    {prod.sku}
                  </span>
                  <span className="font-semibold text-xs sm:text-sm text-slate-900">
                    {prod.name}
                  </span>
                  <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-900 rounded-full">
                    {reason} • %{Math.round(score * 100)}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {renderMeta ? (
                    renderMeta(prod)
                  ) : (
                    <>
                      {prod.brand} • {prod.category}
                    </>
                  )}
                </div>
              </div>

              {onSelect && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelect(prod)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                    disabled
                      ? 'bg-emerald-100 text-emerald-800 cursor-default'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                >
                  {label}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}