'use client';

import { useMemo, useState } from 'react';
import SimilarProductsBox from '@/components/SimilarProductsBox';
import {
  findSimilarProducts,
  matchesProductQuery,
  normalizeTurkish,
} from '@/lib/productSimilarity';

const WAREHOUSES = [
  { code: 'DEPO-1', name: 'Pamukkale Depo' },
  { code: 'DEPO-2', name: 'Merkezefendi Depo' },
  { code: 'DEPO-3', name: 'Acıpayam Depo' },
];

const TX_LABELS = {
  GIRIS: { label: 'Stok Girişi', badge: 'bg-emerald-100 text-emerald-800' },
  CIKIS: { label: 'Stok Çıkışı', badge: 'bg-red-100 text-red-800' },
  TRANSFER: { label: 'Transfer', badge: 'bg-blue-100 text-blue-800' },
  SAYIM: { label: 'Sayım - Düzeltme', badge: 'bg-amber-100 text-amber-800' },
  IPTAL: { label: 'İptal Kaydı', badge: 'bg-slate-200 text-slate-800' },
};

function getTxType(tx) {
  return String(tx?.tx_type || tx?.transaction_type || tx?.type || '').toUpperCase();
}

function getTxUserId(tx) {
  return tx?.created_by || tx?.user_id || tx?.performed_by || null;
}

function getSourceLocId(tx) {
  return tx?.source_location_id ?? tx?.from_location_id ?? null;
}

function getTargetLocId(tx) {
  return tx?.target_location_id ?? tx?.to_location_id ?? null;
}

export default function ReportsDashboard({
  locations = [],
  products = [],
  stocks = [],
  transactions = [],
  profiles = [],
  onBack,
  onBackToMenu,
  onRefresh,
}) {
  const handleBack = onBack || onBackToMenu;

  const [activeTab, setActiveTab] = useState('MOVEMENTS');
  const [warehouseFilter, setWarehouseFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [productSearch, setProductSearch] = useState('');

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const locationMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const profileMap = useMemo(() => new Map(profiles.map((pr) => [pr.id, pr])), [profiles]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))),
    [products]
  );

  // Ortak benzer ürün öneri listesi
  const similarProducts = useMemo(() => {
    if (productSearch.trim().length < 2) return [];
    const scoped = products.filter(
      (p) => categoryFilter === 'ALL' || p.category === categoryFilter
    );
    return findSimilarProducts(productSearch, scoped);
  }, [productSearch, products, categoryFilter]);

  // 1. Stok Hareketleri
  const filteredMovements = useMemo(() => {
    const q = normalizeTurkish(productSearch);
    return transactions.filter((tx) => {
      const prod = productMap.get(tx.product_id);
      if (!prod) return false;

      const txType = getTxType(tx);
      if (typeFilter !== 'ALL' && txType !== typeFilter) return false;

      const uid = getTxUserId(tx);
      if (userFilter !== 'ALL' && String(uid) !== String(userFilter)) return false;

      if (warehouseFilter !== 'ALL') {
        const srcLoc = locationMap.get(getSourceLocId(tx));
        const tgtLoc = locationMap.get(getTargetLocId(tx));
        const matchesWh =
          srcLoc?.warehouse_code === warehouseFilter ||
          tgtLoc?.warehouse_code === warehouseFilter;
        if (!matchesWh) return false;
      }

      if (q && !matchesProductQuery(q, prod)) return false;
      return true;
    });
  }, [
    transactions,
    productMap,
    locationMap,
    typeFilter,
    userFilter,
    warehouseFilter,
    productSearch,
  ]);

  // 2. Kritik Stok Seviyeleri
  const criticalStockRows = useMemo(() => {
    const q = normalizeTurkish(productSearch);
    const warehousesToCheck =
      warehouseFilter === 'ALL'
        ? WAREHOUSES
        : WAREHOUSES.filter((w) => w.code === warehouseFilter);

    const rows = [];

    warehousesToCheck.forEach((wh) => {
      const normalLocIds = new Set(
        locations
          .filter(
            (l) =>
              l.warehouse_code === wh.code && !(l.shelf_code || '').startsWith('K')
          )
          .map((l) => l.id)
      );

      products.forEach((prod) => {
        if (categoryFilter !== 'ALL' && prod.category !== categoryFilter) return;
        if (q && !matchesProductQuery(q, prod)) return;

        const currentQty = stocks
          .filter((s) => s.product_id === prod.id && normalLocIds.has(s.location_id))
          .reduce((sum, s) => sum + Number(s.quantity || 0), 0);

        const minLevel = Number(prod.min_stock_level || 0);
        if (currentQty <= minLevel) {
          rows.push({
            key: `${wh.code}-${prod.id}`,
            warehouseCode: wh.code,
            warehouseName: wh.name,
            product: prod,
            currentQty,
            minLevel,
            deficit: Math.max(0, minLevel - currentQty),
          });
        }
      });
    });

    return rows.sort((a, b) => b.deficit - a.deficit);
  }, [warehouseFilter, locations, products, stocks, categoryFilter, productSearch]);

  // 3. Sayım Farkları
  const countDiffRows = useMemo(() => {
    const q = normalizeTurkish(productSearch);
    return transactions
      .filter((tx) => getTxType(tx) === 'SAYIM')
      .filter((tx) => {
        const prod = productMap.get(tx.product_id);
        if (!prod) return false;
        const loc = locationMap.get(getSourceLocId(tx) ?? getTargetLocId(tx));
        if (warehouseFilter !== 'ALL' && loc?.warehouse_code !== warehouseFilter) return false;
        if (q && !matchesProductQuery(q, prod)) return false;
        return true;
      });
  }, [transactions, productMap, locationMap, warehouseFilter, productSearch]);

  // 4. Kullanıcı Bazlı İşlem Özeti
  const userSummaryRows = useMemo(() => {
    return profiles
      .map((prof) => {
        const userTxs = transactions.filter(
          (tx) => String(getTxUserId(tx)) === String(prof.id)
        );
        const countByType = {
          GIRIS: 0,
          CIKIS: 0,
          TRANSFER: 0,
          SAYIM: 0,
          IPTAL: 0,
        };
        userTxs.forEach((tx) => {
          const t = getTxType(tx);
          if (t in countByType) countByType[t] += 1;
        });

        return {
          profile: prof,
          total: userTxs.length,
          ...countByType,
          lastTxAt: userTxs[0]?.created_at || null,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [profiles, transactions]);

  const userHistoryRows = useMemo(() => {
    const q = normalizeTurkish(productSearch);
    return transactions.filter((tx) => {
      const prod = productMap.get(tx.product_id);
      if (!prod) return false;
      const uid = getTxUserId(tx);
      if (userFilter !== 'ALL' && String(uid) !== String(userFilter)) return false;
      if (q && !matchesProductQuery(q, prod)) return false;
      return true;
    });
  }, [transactions, productMap, userFilter, productSearch]);

  function formatLocationLabel(locId) {
    if (!locId) return '-';
    const loc = locationMap.get(locId);
    if (!loc) return `#${locId}`;
    const wh = WAREHOUSES.find((w) => w.code === loc.warehouse_code);
    return `${wh ? wh.name : loc.warehouse_code} • Raf ${loc.shelf_code}`;
  }

  return (
    <div className="space-y-5">
      {/* ÜST NAVİGASYON */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {handleBack ? (
          <button
            type="button"
            onClick={handleBack}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-sm"
          >
            ← Ana Menüye Dön
          </button>
        ) : (
          <div />
        )}

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white shadow-sm"
          >
            Verileri Güncelle
          </button>
        )}
      </div>

      {/* RAPOR SEKMELERİ */}
      <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200 space-y-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Depo ve Stok Analiz Raporları</h2>
          <p className="text-xs text-slate-500">
            Stok hareketlerini, kritik stokları, sayım farklarını ve personel işlem geçmişini inceleyin.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'MOVEMENTS', label: 'Stok Hareketleri' },
            { id: 'CRITICAL', label: `Kritik Stok Seviyeleri (${criticalStockRows.length})` },
            { id: 'COUNT_DIFF', label: 'Sayım Farkları' },
            { id: 'USERS', label: 'Kullanıcı Bazlı İşlem Geçmişi' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                activeTab === tab.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ORTAK FİLTRE ÇUBUĞU */}
      <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <input
          type="text"
          value={productSearch}
          onChange={(e) => setProductSearch(e.target.value)}
          placeholder="Ürün kodu (KHV001), barkod, adı veya marka ara..."
          className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
        />

        {activeTab !== 'USERS' && (
          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">Tüm Depolar</option>
            {WAREHOUSES.map((w) => (
              <option key={w.code} value={w.code}>
                {w.name}
              </option>
            ))}
          </select>
        )}

        {activeTab === 'MOVEMENTS' && (
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">Tüm İşlem Türleri</option>
            <option value="GIRIS">Stok Girişi</option>
            <option value="CIKIS">Stok Çıkışı</option>
            <option value="TRANSFER">Transfer</option>
            <option value="SAYIM">Sayım - Düzeltme</option>
            <option value="IPTAL">İptal Kaydı</option>
          </select>
        )}

        {activeTab === 'CRITICAL' && (
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">Tüm Kategoriler</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        )}

        {activeTab === 'USERS' && (
          <select
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
          >
            <option value="ALL">Tüm Personeller</option>
            {profiles.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.full_name || pr.email} ({pr.role})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* 1. SEKME: STOK HAREKETLERİ */}
      {activeTab === 'MOVEMENTS' && (
        <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              Stok Hareket Geçmişi ({filteredMovements.length} Kayıt)
            </h3>
          </div>

          {filteredMovements.length === 0 ? (
            productSearch.trim().length >= 2 && similarProducts.length > 0 ? (
              <SimilarProductsBox
                query={productSearch}
                similarItems={similarProducts}
                onSelect={(prod) => setProductSearch(prod.sku)}
                actionLabel="Bu Ürünün Hareketlerini Göster"
              />
            ) : (
              <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Seçili filtrelere uygun stok hareketi bulunamadı.
              </div>
            )
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Tarih</th>
                    <th className="py-2.5 px-3">İşlem</th>
                    <th className="py-2.5 px-3">Ürün</th>
                    <th className="py-2.5 px-3">Kaynak / Hedef</th>
                    <th className="py-2.5 px-3 text-right">Miktar</th>
                    <th className="py-2.5 px-3">Personel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMovements.map((tx) => {
                    const prod = productMap.get(tx.product_id);
                    const txType = getTxType(tx);
                    const meta = TX_LABELS[txType] || {
                      label: txType,
                      badge: 'bg-slate-100 text-slate-700',
                    };
                    const usr = profileMap.get(getTxUserId(tx));
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                          {tx.created_at
                            ? new Date(tx.created_at).toLocaleString('tr-TR')
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 text-[11px] font-bold rounded-full ${meta.badge}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-mono font-bold text-slate-900 mr-1.5">
                            {prod?.sku}
                          </span>
                          <span className="text-slate-700">{prod?.name}</span>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">
                          {txType === 'TRANSFER'
                            ? `${formatLocationLabel(getSourceLocId(tx))} → ${formatLocationLabel(
                                getTargetLocId(tx)
                              )}`
                            : formatLocationLabel(getTargetLocId(tx) ?? getSourceLocId(tx))}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                          {tx.quantity} {prod?.unit}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">
                          {usr?.full_name || usr?.email || '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 2. SEKME: KRİTİK STOK SEVİYELERİ */}
      {activeTab === 'CRITICAL' && (
        <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-3">
          <h3 className="text-base font-bold text-slate-900">
            Kritik Eşik Altındaki Ürünler ({criticalStockRows.length} Uyarı)
          </h3>

          {criticalStockRows.length === 0 ? (
            productSearch.trim().length >= 2 && similarProducts.length > 0 ? (
              <SimilarProductsBox
                query={productSearch}
                similarItems={similarProducts}
                onSelect={(prod) => setProductSearch(prod.sku)}
                actionLabel="Bu Ürünü Kontrol Et"
              />
            ) : (
              <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Kritik seviye altında ürün bulunmuyor.
              </div>
            )
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Depo</th>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3">Ürün Adı</th>
                    <th className="py-2.5 px-3 text-right">Mevcut Stok</th>
                    <th className="py-2.5 px-3 text-right">Kritik Eşik</th>
                    <th className="py-2.5 px-3 text-right">Eksik Miktar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {criticalStockRows.map((row) => (
                    <tr key={row.key} className="bg-red-50/40 hover:bg-red-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-800">
                        {row.warehouseName}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                        {row.product.sku}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        {row.product.name}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-red-700">
                        {row.currentQty} {row.product.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600">
                        {row.minLevel} {row.product.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        {row.deficit > 0 ? `${row.deficit} ${row.product.unit}` : 'Sınırda'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3. SEKME: SAYIM FARKLARI */}
      {activeTab === 'COUNT_DIFF' && (
        <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-3">
          <h3 className="text-base font-bold text-slate-900">
            Sayım ve Düzeltme Kayıtları ({countDiffRows.length} Kayıt)
          </h3>

          {countDiffRows.length === 0 ? (
            productSearch.trim().length >= 2 && similarProducts.length > 0 ? (
              <SimilarProductsBox
                query={productSearch}
                similarItems={similarProducts}
                onSelect={(prod) => setProductSearch(prod.sku)}
                actionLabel="Bu Ürünün Sayımlarını Göster"
              />
            ) : (
              <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Sayım - düzeltme kaydı bulunamadı.
              </div>
            )
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Tarih</th>
                    <th className="py-2.5 px-3">Depo / Raf</th>
                    <th className="py-2.5 px-3">Ürün</th>
                    <th className="py-2.5 px-3 text-right">Önceki</th>
                    <th className="py-2.5 px-3 text-right">Sayılan</th>
                    <th className="py-2.5 px-3 text-right">Fark</th>
                    <th className="py-2.5 px-3">Açıklama</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {countDiffRows.map((tx) => {
                    const prod = productMap.get(tx.product_id);
                    const prev = Number(tx.previous_qty ?? 0);
                    const next = Number(tx.new_qty ?? 0);
                    const diff = next - prev;
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                          {tx.created_at
                            ? new Date(tx.created_at).toLocaleString('tr-TR')
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700">
                          {formatLocationLabel(getSourceLocId(tx) ?? getTargetLocId(tx))}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-mono font-bold text-slate-900 mr-1.5">
                            {prod?.sku}
                          </span>
                          <span>{prod?.name}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-600">
                          {prev} {prod?.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                          {next} {prod?.unit}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-bold ${
                            diff > 0
                              ? 'text-emerald-700'
                              : diff < 0
                              ? 'text-red-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {diff > 0 ? `+${diff}` : diff} {prod?.unit}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500">{tx.note || '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 4. SEKME: KULLANICI BAZLI İŞLEM GEÇMİŞİ */}
      {activeTab === 'USERS' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-3">
            <h3 className="text-base font-bold text-slate-900">Kullanıcı Bazlı İşlem Özeti</h3>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2.5 px-3">Personel</th>
                    <th className="py-2.5 px-3">Rol</th>
                    <th className="py-2.5 px-3 text-right">Giriş</th>
                    <th className="py-2.5 px-3 text-right">Çıkış</th>
                    <th className="py-2.5 px-3 text-right">Transfer</th>
                    <th className="py-2.5 px-3 text-right">Sayım</th>
                    <th className="py-2.5 px-3 text-right">İptal</th>
                    <th className="py-2.5 px-3 text-right">Toplam</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {userSummaryRows.map((row) => (
                    <tr key={row.profile.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">
                        {row.profile.full_name || row.profile.email}
                      </td>
                      <td className="py-2.5 px-3 text-xs uppercase text-slate-600">
                        {row.profile.role}
                      </td>
                      <td className="py-2.5 px-3 text-right text-emerald-700 font-semibold">
                        {row.GIRIS}
                      </td>
                      <td className="py-2.5 px-3 text-right text-red-700 font-semibold">
                        {row.CIKIS}
                      </td>
                      <td className="py-2.5 px-3 text-right text-blue-700 font-semibold">
                        {row.TRANSFER}
                      </td>
                      <td className="py-2.5 px-3 text-right text-amber-700 font-semibold">
                        {row.SAYIM}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 font-semibold">
                        {row.IPTAL}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        {row.total}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-3">
            <h3 className="text-base font-bold text-slate-900">
              Detaylı İşlem Geçmişi ({userHistoryRows.length} Kayıt)
            </h3>

            {userHistoryRows.length === 0 ? (
              productSearch.trim().length >= 2 && similarProducts.length > 0 ? (
                <SimilarProductsBox
                  query={productSearch}
                  similarItems={similarProducts}
                  onSelect={(prod) => setProductSearch(prod.sku)}
                  actionLabel="Bu Ürünü Filtrele"
                />
              ) : (
                <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                  Kriterlere uygun işlem kaydı bulunamadı.
                </div>
              )
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2.5 px-3">Tarih</th>
                      <th className="py-2.5 px-3">Personel</th>
                      <th className="py-2.5 px-3">İşlem</th>
                      <th className="py-2.5 px-3">Ürün</th>
                      <th className="py-2.5 px-3 text-right">Miktar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {userHistoryRows.map((tx) => {
                      const prod = productMap.get(tx.product_id);
                      const usr = profileMap.get(getTxUserId(tx));
                      const txType = getTxType(tx);
                      return (
                        <tr key={tx.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                            {tx.created_at
                              ? new Date(tx.created_at).toLocaleString('tr-TR')
                              : '-'}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-800">
                            {usr?.full_name || usr?.email || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-700">
                            {TX_LABELS[txType]?.label || txType}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-mono font-bold mr-1.5">{prod?.sku}</span>
                            <span>{prod?.name}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                            {tx.quantity} {prod?.unit}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}