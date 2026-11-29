'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import BarcodeScannerModal from '@/components/BarcodeScannerModal';
import SimilarProductsBox from '@/components/SimilarProductsBox';
import {
  findSimilarProducts,
  matchesProductQuery,
  normalizeTurkish,
} from '@/lib/productSimilarity';
import {
  findTargetLocationForProduct,
  getProductOwnShelfCodes,
} from '@/lib/shelfRules';

const WAREHOUSES = [
  { code: 'DEPO-1', name: 'Pamukkale Depo', district: 'Pamukkale / Denizli' },
  { code: 'DEPO-2', name: 'Merkezefendi Depo', district: 'Merkezefendi / Denizli' },
  { code: 'DEPO-3', name: 'Acıpayam Depo', district: 'Acıpayam / Denizli' },
];

const DENIZLI_DISTRICTS = [
  { name: 'Pamukkale', recommendedWarehouse: 'DEPO-1' },
  { name: 'Honaz', recommendedWarehouse: 'DEPO-1' },
  { name: 'Çivril', recommendedWarehouse: 'DEPO-1' },
  { name: 'Çal', recommendedWarehouse: 'DEPO-1' },
  { name: 'Baklan', recommendedWarehouse: 'DEPO-1' },
  { name: 'Bekilli', recommendedWarehouse: 'DEPO-1' },
  { name: 'Merkezefendi', recommendedWarehouse: 'DEPO-2' },
  { name: 'Sarayköy', recommendedWarehouse: 'DEPO-2' },
  { name: 'Buldan', recommendedWarehouse: 'DEPO-2' },
  { name: 'Babadağ', recommendedWarehouse: 'DEPO-2' },
  { name: 'Güney', recommendedWarehouse: 'DEPO-2' },
  { name: 'Acıpayam', recommendedWarehouse: 'DEPO-3' },
  { name: 'Tavas', recommendedWarehouse: 'DEPO-3' },
  { name: 'Serinhisar', recommendedWarehouse: 'DEPO-3' },
  { name: 'Kale', recommendedWarehouse: 'DEPO-3' },
  { name: 'Beyağaç', recommendedWarehouse: 'DEPO-3' },
  { name: 'Çameli', recommendedWarehouse: 'DEPO-3' },
  { name: 'Bozkurt', recommendedWarehouse: 'DEPO-3' },
  { name: 'Çardak', recommendedWarehouse: 'DEPO-3' },
];

export default function OrderWorkflow({
  session,
  profile,
  locations = [],
  products = [],
  stocks = [],
  initialSubView = 'MENU',
  onReloadData,
  onBackToMenu,
}) {
  const isSupervisor = profile?.role === 'sorumlu';
  const isPersonnel = profile?.role === 'personel';
  const assignedWarehouse = isPersonnel ? profile?.assigned_warehouse || '' : '';

  const [subView, setSubView] = useState(initialSubView || 'MENU');

  useEffect(() => {
    if (initialSubView) {
      setSubView(initialSubView);
    }
  }, [initialSubView]);

  const [orders, setOrders] = useState([]);
  const [orderItems, setOrderItems] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  const [district, setDistrict] = useState('Pamukkale');
  const [selectedWarehouse, setSelectedWarehouse] = useState(
    isPersonnel ? assignedWarehouse : 'DEPO-1'
  );
  const [partyName, setPartyName] = useState('');
  const [note, setNote] = useState('');
  const [selectedItems, setSelectedItems] = useState([]);

  const [productSearch, setProductSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [statusSearch, setStatusSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannedProductModal, setScannedProductModal] = useState(null);
  const [modalQuantity, setModalQuantity] = useState('1');
  const [notFoundBarcodeModal, setNotFoundBarcodeModal] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const activeWarehouseCode =
    isPersonnel && assignedWarehouse ? assignedWarehouse : selectedWarehouse;

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))),
    [products]
  );

  // Seçili depodaki (K bloğu hariç) kullanılabilir stok haritası
  const warehouseAvailableStockMap = useMemo(() => {
    const normalLocIds = new Set(
      locations
        .filter(
          (l) =>
            l.warehouse_code === activeWarehouseCode &&
            !(l.shelf_code || '').startsWith('K')
        )
        .map((l) => l.id)
    );
    const map = new Map();
    products.forEach((prod) => {
      const total = stocks
        .filter((s) => s.product_id === prod.id && normalLocIds.has(s.location_id))
        .reduce((sum, s) => sum + Number(s.quantity || 0), 0);
      map.set(prod.id, total);
    });
    return map;
  }, [locations, activeWarehouseCode, products, stocks]);

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true);
    const [ordersRes, itemsRes] = await Promise.all([
      supabase.from('orders').select('*').order('created_at', { ascending: false }),
      supabase.from('order_items').select('*'),
    ]);

    if (ordersRes.data) setOrders(ordersRes.data);
    if (itemsRes.data) setOrderItems(itemsRes.data);
    setOrdersLoading(false);
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const itemsByOrderId = useMemo(() => {
    const map = new Map();
    orderItems.forEach((it) => {
      const arr = map.get(it.order_id) || [];
      arr.push(it);
      map.set(it.order_id, arr);
    });
    return map;
  }, [orderItems]);

  const filteredProducts = useMemo(() => {
    return products
      .filter((prod) => {
        if (selectedCategory !== 'ALL' && prod.category !== selectedCategory) return false;
        return matchesProductQuery(productSearch, prod);
      })
      .sort((a, b) => a.sku.localeCompare(b.sku));
  }, [products, selectedCategory, productSearch]);

  const similarProducts = useMemo(() => {
    if (productSearch.trim().length < 2 || filteredProducts.length > 0) return [];
    const scoped = products.filter(
      (prod) => selectedCategory === 'ALL' || prod.category === selectedCategory
    );
    return findSimilarProducts(productSearch, scoped);
  }, [products, selectedCategory, productSearch, filteredProducts.length]);

  const visibleOrders = useMemo(() => {
    const q = normalizeTurkish(statusSearch);
    return orders.filter((ord) => {
      if (isPersonnel && assignedWarehouse && ord.warehouse_code !== assignedWarehouse) {
        return false;
      }
      if (statusFilter !== 'ALL' && ord.status !== statusFilter) return false;
      if (!q) return true;

      const ordItems = itemsByOrderId.get(ord.id) || [];
      const matchesProductInOrder = ordItems.some((it) => {
        const prod = productMap.get(it.product_id);
        return prod ? matchesProductQuery(q, prod) : false;
      });

      return (
        normalizeTurkish(ord.order_code).includes(q) ||
        normalizeTurkish(ord.party_name).includes(q) ||
        normalizeTurkish(ord.warehouse_name).includes(q) ||
        matchesProductInOrder
      );
    });
  }, [
    orders,
    isPersonnel,
    assignedWarehouse,
    statusFilter,
    statusSearch,
    itemsByOrderId,
    productMap,
  ]);

  const similarStatusProducts = useMemo(() => {
    if (statusSearch.trim().length < 2 || visibleOrders.length > 0) return [];
    return findSimilarProducts(statusSearch, products);
  }, [statusSearch, visibleOrders.length, products]);

  function handleDistrictChange(nextDistrict) {
    setDistrict(nextDistrict);
    const found = DENIZLI_DISTRICTS.find((d) => d.name === nextDistrict);
    if (found && !isPersonnel) {
      setSelectedWarehouse(found.recommendedWarehouse);
    }
  }

  function handleAddProduct(productId, customQty = null) {
    setFeedback(null);
    setSelectedItems((prev) => {
      const existing = prev.find((i) => i.productId === productId);
      const parsedQty = customQty !== null ? Number(customQty) : null;
      if (existing) {
        if (parsedQty === null || Number.isNaN(parsedQty)) return prev;
        return prev.map((i) =>
          i.productId === productId
            ? { ...i, quantity: String((Number(i.quantity) || 0) + parsedQty) }
            : i
        );
      }
      return [
        ...prev,
        {
          productId,
          quantity: parsedQty !== null && !Number.isNaN(parsedQty) ? String(parsedQty) : '1',
        },
      ];
    });
  }

  function handleAddCriticalProducts() {
    setFeedback(null);
    const criticals = products.filter((prod) => {
      const avail = warehouseAvailableStockMap.get(prod.id) ?? 0;
      return avail <= Number(prod.min_stock_level || 0);
    });

    if (criticals.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Seçili depoda kritik stok seviyesinin altında ürün bulunmuyor.',
      });
      return;
    }

    setSelectedItems((prev) => {
      const existingIds = new Set(prev.map((i) => i.productId));
      const additions = criticals
        .filter((prod) => !existingIds.has(prod.id))
        .map((prod) => {
          const avail = warehouseAvailableStockMap.get(prod.id) ?? 0;
          const needed = Math.max(1, Number(prod.min_stock_level || 10) - avail);
          return { productId: prod.id, quantity: String(needed) };
        });
      return [...prev, ...additions];
    });

    setFeedback({
      type: 'success',
      text: `${criticals.length} adet kritik stoklu ürün tedarik listesine eklendi.`,
    });
  }

  function handleScanCode(rawCode) {
    const clean = normalizeTurkish(rawCode);
    if (!clean) return;
    const matched = products.find(
      (p) =>
        (p.barcode && normalizeTurkish(p.barcode) === clean) ||
        (p.sku && normalizeTurkish(p.sku) === clean)
    );
    if (!matched) {
      setNotFoundBarcodeModal(String(rawCode).trim());
      return;
    }
    setModalQuantity('1');
    setScannedProductModal(matched);
  }

  async function handleCreateOrder(e) {
    e.preventDefault();
    if (submitting) return;
    setFeedback(null);

    const isCustomerOrder = subView === 'SIPARIS_AL';
    if (!partyName.trim()) {
      setFeedback({
        type: 'error',
        text: isCustomerOrder
          ? 'Lütfen müşteri adını giriniz.'
          : 'Lütfen tedarikçi firma adını giriniz.',
      });
      return;
    }

    if (selectedItems.length === 0) {
      setFeedback({ type: 'error', text: 'Lütfen siparişe en az bir ürün ekleyiniz.' });
      return;
    }

    for (const item of selectedItems) {
      const prod = productMap.get(item.productId);
      const qty = Number(item.quantity);
      if (Number.isNaN(qty) || qty <= 0) {
        setFeedback({
          type: 'error',
          text: `[${prod?.sku}] ${prod?.name} için geçerli bir miktar giriniz.`,
        });
        return;
      }
      if (isCustomerOrder) {
        const avail = warehouseAvailableStockMap.get(item.productId) ?? 0;
        if (qty > avail) {
          setFeedback({
            type: 'error',
            text: `Yetersiz depo stoğu: [${prod?.sku}] ${prod?.name} için kullanılabilir stok ${avail} ${prod?.unit}.`,
          });
          return;
        }
      }
    }

    setSubmitting(true);

    try {
      const whObj = WAREHOUSES.find((w) => w.code === activeWarehouseCode);
      const prefix = isCustomerOrder ? 'MLS' : 'TDR';
      const orderCode = `${prefix}-${Date.now().toString().slice(-6)}`;
      const initialStatus =
        !isCustomerOrder && isPersonnel
          ? 'Sorumlu Onayı Bekliyor'
          : 'Onaylandı / Hazırlanıyor';

      const composedNote = isCustomerOrder
        ? `Teslimat İlçesi: ${district}${note.trim() ? ` • ${note.trim()}` : ''}`
        : note.trim() || null;

      let { data: insertedOrder, error: orderErr } = await supabase
        .from('orders')
        .insert({
          order_code: orderCode,
          order_type: isCustomerOrder ? 'ALINAN' : 'TEDARIK',
          warehouse_code: activeWarehouseCode,
          warehouse_name: whObj?.name || activeWarehouseCode,
          party_name: partyName.trim(),
          status: initialStatus,
          note: composedNote,
          created_by: session?.user?.id || null,
        })
        .select()
        .single();

      if (orderErr && orderErr.message?.includes('order_type')) {
        const retry = await supabase
          .from('orders')
          .insert({
            order_code: orderCode,
            order_type: isCustomerOrder ? 'ALINAN' : 'TEDARİK',
            warehouse_code: activeWarehouseCode,
            warehouse_name: whObj?.name || activeWarehouseCode,
            party_name: partyName.trim(),
            status: initialStatus,
            note: composedNote,
            created_by: session?.user?.id || null,
          })
          .select()
          .single();
        insertedOrder = retry.data;
        orderErr = retry.error;
      }

      if (orderErr) throw orderErr;

      const itemPayload = selectedItems.map((it) => ({
        order_id: insertedOrder.id,
        product_id: it.productId,
        quantity: Number(it.quantity),
      }));

      const { error: itemsErr } = await supabase.from('order_items').insert(itemPayload);
      if (itemsErr) throw itemsErr;

      setFeedback({
        type: 'success',
        text: `${orderCode} numaralı sipariş başarıyla oluşturuldu (${initialStatus}).`,
      });
      setPartyName('');
      setNote('');
      setSelectedItems([]);
      await loadOrders();
      if (onReloadData) await onReloadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Sipariş oluşturulurken hata oluştu: ${err?.message || 'Bilinmeyen hata'}`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateOrderStatus(order, nextStatus) {
    if (updatingOrderId) return;
    setUpdatingOrderId(order.id);
    setFeedback(null);

    try {
      const ordItems = itemsByOrderId.get(order.id) || [];
      const firstProd = ordItems[0] ? productMap.get(ordItems[0].product_id) : null;
      const firstTargetLoc = firstProd
        ? findTargetLocationForProduct({
            product: firstProd,
            warehouseCode: order.warehouse_code,
            allLocations: locations,
            stocks,
          })
        : null;

      let beforeFirstQty = null;
      if (nextStatus === 'Tamamlandı' && ordItems.length > 0 && firstTargetLoc) {
        const { data: beforeRow } = await supabase
          .from('stocks')
          .select('quantity')
          .eq('product_id', ordItems[0].product_id)
          .eq('location_id', firstTargetLoc.id)
          .maybeSingle();
        beforeFirstQty = Number(beforeRow?.quantity ?? 0);
      }

      const { error: updErr } = await supabase
        .from('orders')
        .update({ status: nextStatus })
        .eq('id', order.id);

      if (updErr) throw updErr;

      // Her ürünü kendi belirlenmiş rafına (A1, B1, C1 vb.) işle
      if (nextStatus === 'Tamamlandı' && ordItems.length > 0) {
        const { data: afterRow } = firstTargetLoc
          ? await supabase
              .from('stocks')
              .select('quantity')
              .eq('product_id', ordItems[0].product_id)
              .eq('location_id', firstTargetLoc.id)
              .maybeSingle()
          : { data: null };
        const afterFirstQty = Number(afterRow?.quantity ?? 0);

        if (afterFirstQty === beforeFirstQty) {
          const isInbound = String(order.order_type || '').toUpperCase().startsWith('TEDAR');
          for (const it of ordItems) {
            const prod = productMap.get(it.product_id);
            const targetLoc = findTargetLocationForProduct({
              product: prod,
              warehouseCode: order.warehouse_code,
              allLocations: locations,
              stocks,
            });
            if (!targetLoc) continue;

            const qty = Number(it.quantity || 0);
            const { data: curRow } = await supabase
              .from('stocks')
              .select('id, quantity')
              .eq('product_id', it.product_id)
              .eq('location_id', targetLoc.id)
              .maybeSingle();

            const prevQty = Number(curRow?.quantity ?? 0);
            const newQty = isInbound ? prevQty + qty : Math.max(0, prevQty - qty);

            if (curRow) {
              await supabase
                .from('stocks')
                .update({ quantity: newQty })
                .eq('id', curRow.id);
            } else if (isInbound) {
              await supabase.from('stocks').insert({
                product_id: it.product_id,
                location_id: targetLoc.id,
                quantity: newQty,
              });
            }
          }
        }
      }

      setFeedback({
        type: 'success',
        text: `${order.order_code} siparişi "${nextStatus}" olarak güncellendi ve ürünler kendi raflarına işlendi.`,
      });
      await loadOrders();
      if (onReloadData) await onReloadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Durum güncellenirken hata oluştu: ${err?.message || 'Bilinmeyen hata'}`,
      });
    } finally {
      setUpdatingOrderId(null);
    }
  }

  return (
    <div className="space-y-5">
      <BarcodeScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanSuccess={handleScanCode}
        title="Sipariş Ürün Seçimi • Barkod Okut"
      />

      {notFoundBarcodeModal !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border-2 border-red-300 overflow-hidden">
            <div className="px-5 py-4 bg-red-600 text-white flex items-center justify-between">
              <h3 className="text-base font-bold">Sistemde Böyle Bir Ürün Yok</h3>
              <button
                type="button"
                onClick={() => setNotFoundBarcodeModal(null)}
                className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-xs font-bold"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-1">
                <div className="text-xs font-semibold text-red-700">Okunan Barkod Numarası:</div>
                <div className="font-mono text-base font-bold text-red-950 break-all">
                  {notFoundBarcodeModal}
                </div>
              </div>
              <p className="text-xs sm:text-sm text-slate-600">
                Bu barkoda ait sistemde tanımlı bir ürün bulunamadı.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNotFoundBarcodeModal(null);
                    setScannerOpen(true);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-800"
                >
                  Tekrar Okut
                </button>
                <button
                  type="button"
                  onClick={() => setNotFoundBarcodeModal(null)}
                  className="px-5 py-2 rounded-xl bg-red-600 text-white text-xs font-bold"
                >
                  Tamam
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {scannedProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border-2 border-emerald-400 overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <span className="inline-block px-2 py-0.5 text-[11px] font-mono font-bold bg-emerald-500 text-slate-950 rounded mb-1">
                  Barkod Eşleşti • {scannedProductModal.sku}
                </span>
                <h3 className="text-base font-bold">Ürün Bilgileri ve Sipariş Miktarı</h3>
              </div>
              <button
                type="button"
                onClick={() => setScannedProductModal(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold text-slate-200"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-base font-bold text-slate-900">
                  {scannedProductModal.name}
                </div>
                <div className="text-xs text-slate-600">
                  {scannedProductModal.brand} • Kendi Rafı:{' '}
                  <strong>
                    {Array.from(
                      getProductOwnShelfCodes(scannedProductModal, stocks, locations)
                    ).join(', ') || '-'}
                  </strong>{' '}
                  • Kullanılabilir Stok:{' '}
                  <strong>
                    {warehouseAvailableStockMap.get(scannedProductModal.id) ?? 0}{' '}
                    {scannedProductModal.unit}
                  </strong>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  Sipariş Miktarı ({scannedProductModal.unit})
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setModalQuantity(String(Math.max(1, (Number(modalQuantity) || 1) - 1)))
                    }
                    className="w-11 h-11 rounded-xl bg-slate-200 font-bold text-lg"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    min="1"
                    value={modalQuantity}
                    onChange={(e) => setModalQuantity(e.target.value)}
                    className="flex-1 h-11 rounded-xl border-2 border-emerald-500 px-3 text-center text-lg font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setModalQuantity(String((Number(modalQuantity) || 0) + 1))}
                    className="w-11 h-11 rounded-xl bg-slate-200 font-bold text-lg"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setScannedProductModal(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
                >
                  İptal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const qty = Number(modalQuantity);
                    if (qty > 0) {
                      handleAddProduct(scannedProductModal.id, qty);
                      setScannedProductModal(null);
                    }
                  }}
                  className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                >
                  Ekle
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {onBackToMenu && (
            <button
              type="button"
              onClick={onBackToMenu}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-sm"
            >
              ← Ana Menüye Dön
            </button>
          )}
          {subView !== 'MENU' && (
            <button
              type="button"
              onClick={() => {
                setSubView('MENU');
                setSelectedItems([]);
                setFeedback(null);
              }}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white shadow-sm"
            >
              Sipariş Menüsü
            </button>
          )}
        </div>
      </div>

      {subView === 'MENU' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {isSupervisor && (
            <button
              type="button"
              onClick={() => {
                setSelectedItems([]);
                setFeedback(null);
                setSubView('SIPARIS_AL');
              }}
              className="text-left bg-white hover:border-blue-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <span className="inline-block px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-lg">
                  Müşteri Siparişi
                </span>
                <h3 className="text-xl font-bold text-slate-900">Sipariş Al</h3>
                <p className="text-xs sm:text-sm text-slate-600">
                  Denizli ilçelerine göre en yakın depoyu seçerek müşteri siparişlerini sisteme kaydedin.
                </p>
              </div>
              <div className="w-full py-2.5 text-center rounded-xl bg-blue-600 text-white font-bold text-xs sm:text-sm">
                Sipariş Al Ekranı →
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSelectedItems([]);
              setFeedback(null);
              setSubView('SIPARIS_VER');
            }}
            className="text-left bg-white hover:border-emerald-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-4"
          >
            <div className="space-y-2">
              <span className="inline-block px-3 py-1 text-xs font-bold bg-emerald-100 text-emerald-800 rounded-lg">
                Tedarik Siparişi
              </span>
              <h3 className="text-xl font-bold text-slate-900">Sipariş Ver</h3>
              <p className="text-xs sm:text-sm text-slate-600">
                Kritik seviyedeki veya ihtiyaç duyulan ürünler için tedarikçilere sipariş talebi oluşturun.
              </p>
            </div>
            <div className="w-full py-2.5 text-center rounded-xl bg-emerald-600 text-white font-bold text-xs sm:text-sm">
              Sipariş Ver Ekranı →
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setSubView('SIPARIS_DURUMU');
            }}
            className="text-left bg-white hover:border-slate-900 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-4"
          >
            <div className="space-y-2">
              <span className="inline-block px-3 py-1 text-xs font-bold bg-amber-100 text-amber-800 rounded-lg">
                Takip & Onay
              </span>
              <h3 className="text-xl font-bold text-slate-900">Sipariş Durumu</h3>
              <p className="text-xs sm:text-sm text-slate-600">
                Bekleyen onayları yönetin, aktif siparişlerin durumunu güncelleyin ve teslimatları tamamlayın.
              </p>
            </div>
            <div className="w-full py-2.5 text-center rounded-xl bg-slate-900 text-white font-bold text-xs sm:text-sm">
              Sipariş Durumunu Aç →
            </div>
          </button>
        </div>
      ) : subView === 'SIPARIS_DURUMU' ? (
        <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Sipariş Durumu ve Onay Takibi ({visibleOrders.length} Sipariş)
              </h3>
              <p className="text-xs text-slate-500">
                Sipariş kodu, müşteri/tedarikçi adı veya ürün kodu ile arama yapabilirsiniz.
              </p>
            </div>
            <button
              type="button"
              onClick={loadOrders}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
            >
              Listeyi Yenile
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              value={statusSearch}
              onChange={(e) => setStatusSearch(e.target.value)}
              placeholder="Sipariş kodu, firma adı veya ürün kodu (KHV001) ara..."
              className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">Tüm Durumlar</option>
              <option value="Sorumlu Onayı Bekliyor">Sorumlu Onayı Bekliyor</option>
              <option value="Onaylandı / Hazırlanıyor">Onaylandı / Hazırlanıyor</option>
              <option value="Tamamlandı">Tamamlandı</option>
              <option value="İptal Edildi">İptal Edildi</option>
            </select>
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

          {ordersLoading ? (
            <div className="py-8 text-center text-xs text-slate-500">Siparişler yükleniyor...</div>
          ) : visibleOrders.length === 0 ? (
            statusSearch.trim().length >= 2 && similarStatusProducts.length > 0 ? (
              <SimilarProductsBox
                query={statusSearch}
                similarItems={similarStatusProducts}
                onSelect={(prod) => setStatusSearch(prod.sku)}
                actionLabel="Bu Ürünün Siparişlerini Ara"
              />
            ) : (
              <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Kriterlere uygun sipariş bulunamadı.
              </div>
            )
          ) : (
            <div className="space-y-3">
              {visibleOrders.map((ord) => {
                const ordItems = itemsByOrderId.get(ord.id) || [];
                const isInbound = String(ord.order_type || '').toUpperCase().startsWith('TEDAR');
                return (
                  <div
                    key={ord.id}
                    className="p-4 rounded-xl border border-slate-200 bg-slate-50/40 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                          {ord.order_code}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 text-xs font-bold rounded-full ${
                            isInbound
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-blue-100 text-blue-800'
                          }`}
                        >
                          {isInbound ? 'Tedarik Siparişi' : 'Müşteri Siparişi'}
                        </span>
                        <span className="font-bold text-sm text-slate-900">{ord.party_name}</span>
                        <span className="text-xs text-slate-500">• {ord.warehouse_name}</span>
                      </div>

                      <span className="px-3 py-1 text-xs font-bold bg-amber-100 text-amber-900 rounded-full">
                        {ord.status}
                      </span>
                    </div>

                    {ordItems.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {ordItems.map((it) => {
                          const prod = productMap.get(it.product_id);
                          const ownShelf = prod
                            ? Array.from(
                                getProductOwnShelfCodes(prod, stocks, locations)
                              ).join(', ')
                            : '';
                          return (
                            <span
                              key={it.id}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs text-slate-700"
                            >
                              <strong>{prod?.sku || `#${it.product_id}`}</strong> {prod?.name}
                              {ownShelf ? ` [Raf: ${ownShelf}]` : ''} —{' '}
                              <strong>
                                {it.quantity} {prod?.unit || ''}
                              </strong>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {ord.note && <div className="text-xs text-slate-500">Not: {ord.note}</div>}

                    {ord.status !== 'Tamamlandı' && ord.status !== 'İptal Edildi' && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        {ord.status === 'Sorumlu Onayı Bekliyor' && isSupervisor && (
                          <button
                            type="button"
                            disabled={updatingOrderId === ord.id}
                            onClick={() =>
                              handleUpdateOrderStatus(ord, 'Onaylandı / Hazırlanıyor')
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold"
                          >
                            Onayla
                          </button>
                        )}
                        {ord.status !== 'Sorumlu Onayı Bekliyor' && (
                          <button
                            type="button"
                            disabled={updatingOrderId === ord.id}
                            onClick={() => handleUpdateOrderStatus(ord, 'Tamamlandı')}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                          >
                            Tamamlandı İşaretle
                          </button>
                        )}
                        {isSupervisor && (
                          <button
                            type="button"
                            disabled={updatingOrderId === ord.id}
                            onClick={() => handleUpdateOrderStatus(ord, 'İptal Edildi')}
                            className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                          >
                            İptal Et
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleCreateOrder} className="space-y-5">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {subView === 'SIPARIS_AL'
                  ? 'Müşteri Siparişi Oluştur (Sipariş Al)'
                  : 'Tedarik Siparişi Oluştur (Sipariş Ver)'}
              </h3>
              {subView === 'SIPARIS_VER' && (
                <button
                  type="button"
                  onClick={handleAddCriticalProducts}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow-sm"
                >
                  + Kritik Stokları Otomatik Ekle
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {subView === 'SIPARIS_AL' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Teslimat İlçesi (Denizli)
                  </label>
                  <select
                    value={district}
                    onChange={(e) => handleDistrictChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-semibold"
                  >
                    {DENIZLI_DISTRICTS.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  İlgili Depo
                </label>
                <select
                  disabled={isPersonnel}
                  value={activeWarehouseCode}
                  onChange={(e) => setSelectedWarehouse(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-semibold disabled:bg-slate-100"
                >
                  {WAREHOUSES.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {subView === 'SIPARIS_AL' ? 'Müşteri Adı / Firma' : 'Tedarikçi Firma Adı'}
                </label>
                <input
                  type="text"
                  required
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                  placeholder={
                    subView === 'SIPARIS_AL'
                      ? 'Örn: Ege Gıda Market'
                      : 'Örn: Anadolu Toptan Gıda A.Ş.'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Sipariş Notu (İsteğe Bağlı)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Teslimat veya tedarik açıklaması..."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900">Sipariş Ürünleri</h3>
              {selectedItems.length > 0 && (
                <span className="px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-full">
                  {selectedItems.length} Ürün Seçildi
                </span>
              )}
            </div>

            {selectedItems.length > 0 && (
              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2.5">
                {selectedItems.map((item) => {
                  const prod = productMap.get(item.productId);
                  if (!prod) return null;
                  const avail = warehouseAvailableStockMap.get(prod.id) ?? 0;
                  const ownShelf = Array.from(
                    getProductOwnShelfCodes(prod, stocks, locations)
                  ).join(', ');

                  return (
                    <div
                      key={prod.id}
                      className="p-3 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {prod.sku}
                          </span>
                          <span className="font-bold text-sm text-slate-900">{prod.name}</span>
                          {ownShelf && (
                            <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                              Raf: {ownShelf}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Depo Kullanılabilir Stoğu:{' '}
                          <strong>
                            {avail} {prod.unit}
                          </strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 ml-auto">
                        <input
                          type="number"
                          min="1"
                          required
                          value={item.quantity}
                          onChange={(e) =>
                            setSelectedItems((prev) =>
                              prev.map((i) =>
                                i.productId === prod.id
                                  ? { ...i, quantity: e.target.value }
                                  : i
                              )
                            )
                          }
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold text-right"
                        />
                        <span className="text-xs text-slate-500 w-12">{prod.unit}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedItems((prev) =>
                              prev.filter((i) => i.productId !== prod.id)
                            )
                          }
                          className="px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          Kaldır ✕
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 flex gap-2">
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Ürün kodu (KHV001), barkod, ürün adı veya marka ara..."
                  className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap shadow-sm"
                >
                  Barkod Okut
                </button>
              </div>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="ALL">Tüm Kategoriler</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
              {filteredProducts.length === 0 ? (
                similarProducts.length > 0 ? (
                  <div className="p-3">
                    <SimilarProductsBox
                      query={productSearch}
                      similarItems={similarProducts}
                      onSelect={(prod) => handleAddProduct(prod.id)}
                      isActionDisabled={(prod) =>
                        selectedItems.some((i) => i.productId === prod.id)
                      }
                      actionLabel={(prod) =>
                        selectedItems.some((i) => i.productId === prod.id)
                          ? '✓ Eklendi'
                          : '+ Listeye Ekle'
                      }
                      renderMeta={(prod) => {
                        const own = Array.from(
                          getProductOwnShelfCodes(prod, stocks, locations)
                        ).join(', ');
                        return (
                          <>
                            {prod.brand} • {prod.category} • Raf: <strong>{own || '-'}</strong> • Depo Stoğu:{' '}
                            <strong>
                              {warehouseAvailableStockMap.get(prod.id) ?? 0} {prod.unit}
                            </strong>
                          </>
                        );
                      }}
                    />
                  </div>
                ) : (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Arama kriterine uygun veya benzer sistem ürünü bulunamadı.
                  </div>
                )
              ) : (
                filteredProducts.map((prod) => {
                  const isAdded = selectedItems.some((i) => i.productId === prod.id);
                  const avail = warehouseAvailableStockMap.get(prod.id) ?? 0;
                  const ownShelf = Array.from(
                    getProductOwnShelfCodes(prod, stocks, locations)
                  ).join(', ');

                  return (
                    <div
                      key={prod.id}
                      className={`p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                        isAdded ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {prod.sku}
                          </span>
                          <span className="font-semibold text-sm text-slate-900">{prod.name}</span>
                          {ownShelf && (
                            <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                              Raf: {ownShelf}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {prod.brand} • {prod.category} • Kullanılabilir Stok:{' '}
                          <strong>
                            {avail} {prod.unit}
                          </strong>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isAdded}
                        onClick={() => handleAddProduct(prod.id)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                          isAdded
                            ? 'bg-emerald-100 text-emerald-800 cursor-default'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }`}
                      >
                        {isAdded ? '✓ Eklendi' : '+ Listeye Ekle'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {feedback && (
            <div
              className={`p-4 rounded-xl border text-sm font-medium ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-bold py-3.5 rounded-xl shadow-sm transition"
          >
            {submitting
              ? 'Sipariş Kaydediliyor...'
              : subView === 'SIPARIS_AL'
              ? 'Müşteri Siparişini Kaydet'
              : 'Tedarik Siparişini Oluştur'}
          </button>
        </form>
      )}
    </div>
  );
}