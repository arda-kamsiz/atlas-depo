'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { findSimilarProducts, matchesProductQuery } from '@/lib/productSimilarity';
import SimilarProductsBox from '@/components/SimilarProductsBox';

function Code128Svg({ value, height = 54, width = 2, fontSize = 13 }) {
  const svgRef = useRef(null);
  const cleanValue = String(value || '').trim();

  useEffect(() => {
    if (!svgRef.current || !cleanValue) return;
    try {
      JsBarcode(svgRef.current, cleanValue, {
        format: 'CODE128',
        lineColor: '#000000',
        background: '#ffffff',
        width,
        height,
        displayValue: true,
        font: 'monospace',
        fontOptions: 'bold',
        fontSize,
        textMargin: 4,
        margin: 8,
      });
    } catch (_) {
      // Geçersiz karakter durumunda render kırılmasını önle
    }
  }, [cleanValue, height, width, fontSize]);

  if (!cleanValue) return null;

  return <svg ref={svgRef} className="max-w-full h-auto mx-auto block" />;
}

export default function BarcodeGeneratorWorkflow({ products = [], onBackToMenu }) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [printQueue, setPrintQueue] = useState({});
  const [feedback, setFeedback] = useState(null);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))),
    [products]
  );

  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
        return matchesProductQuery(search, p);
      })
      .sort((a, b) => (a.sku || '').localeCompare(b.sku || ''));
  }, [products, search, selectedCategory]);

  const similarProducts = useMemo(() => {
    if (search.trim().length < 2 || filteredProducts.length > 0) return [];
    const scoped = products.filter(
      (p) => selectedCategory === 'ALL' || p.category === selectedCategory
    );
    return findSimilarProducts(search, scoped);
  }, [products, selectedCategory, search, filteredProducts.length]);

  const printableLabels = useMemo(() => {
    const labels = [];
    Object.entries(printQueue).forEach(([prodIdKey, count]) => {
      const prod = productMap.get(Number(prodIdKey)) || productMap.get(prodIdKey);
      const qty = Number(count) || 0;
      if (!prod || qty <= 0) return;
      for (let i = 0; i < qty; i += 1) {
        labels.push({
          key: `${prod.id}-${i}`,
          product: prod,
        });
      }
    });
    return labels;
  }, [printQueue, productMap]);

  function handleSetCopyCount(productId, nextCount) {
    setFeedback(null);
    const safeCount = Math.max(0, Math.min(200, Number(nextCount) || 0));
    setPrintQueue((prev) => {
      const copy = { ...prev };
      if (safeCount === 0) {
        delete copy[productId];
      } else {
        copy[productId] = safeCount;
      }
      return copy;
    });
  }

  function handleAddAllFiltered() {
    setFeedback(null);
    setPrintQueue((prev) => {
      const next = { ...prev };
      filteredProducts.forEach((p) => {
        next[p.id] = (Number(next[p.id]) || 0) + 1;
      });
      return next;
    });
    setFeedback({
      type: 'success',
      text: `Listelenen ${filteredProducts.length} ürünün tamamı baskı listesine +1 adet eklendi.`,
    });
  }

  function handleClearQueue() {
    setPrintQueue({});
    setFeedback(null);
  }

  function handleDownloadPng(product) {
    try {
      const svgNode = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      JsBarcode(svgNode, String(product.sku || '').trim(), {
        format: 'CODE128',
        lineColor: '#000000',
        background: '#ffffff',
        width: 2.5,
        height: 70,
        displayValue: true,
        font: 'monospace',
        fontOptions: 'bold',
        fontSize: 16,
        textMargin: 6,
        margin: 14,
      });

      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(svgNode);
      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);

        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `${product.sku}-code128.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      };
      img.src = url;
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `PNG oluşturulurken hata oluştu: ${err?.message || 'Bilinmeyen hata'}`,
      });
    }
  }

  function handlePrint() {
    if (printableLabels.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Yazdırmak için önce en az 1 ürün etiketini baskı listesine ekleyiniz.',
      });
      return;
    }
    window.print();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        {onBackToMenu ? (
          <button
            type="button"
            onClick={onBackToMenu}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-sm"
          >
            ← Ana Menüye Dön
          </button>
        ) : (
          <div />
        )}

        <span className="px-3 py-1 text-xs font-bold bg-violet-100 text-violet-800 rounded-full">
          Yönetici Özel • Code-128 Barkod Üretici
        </span>
      </div>

      <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Code-128 Barkod Etiketi Oluştur ve Yazdır
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ürünlerin SKU kodlarından otomatik <strong>Code-128</strong> barkodları üretilir. Etiket adetlerini seçip yazdırabilir veya tekil PNG olarak indirebilirsiniz.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {printableLabels.length > 0 && (
              <button
                type="button"
                onClick={handleClearQueue}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                Listeyi Temizle
              </button>
            )}
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs sm:text-sm font-bold shadow-sm transition"
            >
              Etiketleri Yazdır ({printableLabels.length} Adet)
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-red-50 border-red-300 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {printableLabels.length > 0 && (
        <div className="bg-white rounded-xl p-5 shadow-sm border-2 border-violet-300 space-y-3 print:border-0 print:shadow-none print:p-0">
          <div className="flex items-center justify-between print:hidden">
            <h3 className="text-sm font-bold text-violet-950">
              Baskı Önizleme ({printableLabels.length} Etiket)
            </h3>
            <span className="text-[11px] text-slate-500">
              Yazdırırken tarayıcı penceresinde &quot;Üstbilgi ve altbilgiler&quot; seçeneğini kapatmanız önerilir.
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 print:grid-cols-3 print:gap-2">
            {printableLabels.map(({ key, product }) => (
              <div
                key={key}
                className="border border-slate-300 rounded-lg p-2.5 bg-white text-center flex flex-col items-center justify-between break-inside-avoid"
              >
                <div className="text-[11px] font-bold text-slate-900 line-clamp-1 w-full">
                  {product.name}
                </div>
                <div className="text-[10px] text-slate-500 mb-1">
                  {product.brand} • {product.unit}
                </div>
                <Code128Svg value={product.sku} height={46} width={1.7} fontSize={12} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900">
            Ürün Code-128 Kataloğu ({filteredProducts.length} Ürün)
          </h3>
          {filteredProducts.length > 0 && (
            <button
              type="button"
              onClick={handleAddAllFiltered}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
            >
              + Tüm Listelenenlerden 1&apos;er Etiket Ekle
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="SKU kodu (KHV001), ürün adı veya marka ara..."
            className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-violet-600 focus:outline-none"
          />
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-violet-600 focus:outline-none"
          >
            <option value="ALL">Tüm Kategoriler</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        {filteredProducts.length === 0 ? (
          similarProducts.length > 0 ? (
            <SimilarProductsBox
              query={search}
              similarItems={similarProducts}
              onSelect={(prod) => setSearch(prod.sku)}
              actionLabel="Bu Ürünü Göster"
              renderMeta={(prod) => `${prod.brand} • ${prod.category} • Birim: ${prod.unit}`}
            />
          ) : (
            <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
              Arama kriterine uygun veya benzer ürün bulunamadı.
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredProducts.map((prod) => {
              const copyCount = Number(printQueue[prod.id]) || 0;
              return (
                <div
                  key={prod.id}
                  className={`rounded-xl border-2 p-4 flex flex-col justify-between space-y-3 transition ${
                    copyCount > 0
                      ? 'border-violet-500 bg-violet-50/30'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                        {prod.sku}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500">{prod.category}</span>
                    </div>
                    <div className="font-bold text-sm text-slate-900 mt-1.5">{prod.name}</div>
                    <div className="text-xs text-slate-500">
                      {prod.brand} • Birim: {prod.unit}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg py-2 px-1">
                    <Code128Svg value={prod.sku} height={50} width={1.8} fontSize={12} />
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleDownloadPng(prod)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                    >
                      PNG İndir
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSetCopyCount(prod.id, copyCount - 1)}
                        disabled={copyCount === 0}
                        className="w-7 h-7 rounded-lg bg-slate-200 hover:bg-slate-300 disabled:opacity-40 font-bold text-sm text-slate-800"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min="0"
                        max="200"
                        value={copyCount}
                        onChange={(e) => handleSetCopyCount(prod.id, e.target.value)}
                        className="w-12 text-center rounded-lg border border-slate-300 py-1 text-xs font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => handleSetCopyCount(prod.id, copyCount + 1)}
                        className="w-7 h-7 rounded-lg bg-violet-600 hover:bg-violet-700 font-bold text-sm text-white"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}