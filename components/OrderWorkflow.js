'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';

const WAREHOUSES = [
  { code: 'DEPO-1', name: 'Pamukkale Depo', district: 'Pamukkale / Denizli' },
  { code: 'DEPO-2', name: 'Merkezefendi Depo', district: 'Merkezefendi / Denizli' },
  { code: 'DEPO-3', name: 'Acıpayam Depo', district: 'Acıpayam / Denizli' },
];

const DENIZLI_DISTRICTS = [
  { name: 'Acıpayam', nearestWarehouse: 'DEPO-3', distanceInfo: 'Merkez (0 km)' },
  { name: 'Babadağ', nearestWarehouse: 'DEPO-2', distanceInfo: 'Merkezefendi hattı (~36 km)' },
  { name: 'Baklan', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale kuzey hattı (~62 km)' },
  { name: 'Bekilli', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale kuzey hattı (~82 km)' },
  { name: 'Beyağaç', nearestWarehouse: 'DEPO-3', distanceInfo: 'Acıpayam güney hattı (~85 km)' },
  { name: 'Bozkurt', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale doğu hattı (~52 km)' },
  { name: 'Buldan', nearestWarehouse: 'DEPO-2', distanceInfo: 'Merkezefendi kuzeybatı hattı (~45 km)' },
  { name: 'Çal', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale kuzey hattı (~65 km)' },
  { name: 'Çameli', nearestWarehouse: 'DEPO-3', distanceInfo: 'Acıpayam güney komşusu (~50 km)' },
  { name: 'Çardak', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale doğu hattı (~60 km)' },
  { name: 'Çivril', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale kuzeydoğu hattı (~95 km)' },
  { name: 'Güney', nearestWarehouse: 'DEPO-2', distanceInfo: 'Merkezefendi kuzeybatı hattı (~72 km)' },
  { name: 'Honaz', nearestWarehouse: 'DEPO-1', distanceInfo: 'Pamukkale doğu komşusu (~20 km)' },
  { name: 'Kale', nearestWarehouse: 'DEPO-3', distanceInfo: 'Acıpayam batı hattı (~68 km)' },
  { name: 'Merkezefendi', nearestWarehouse: 'DEPO-2', distanceInfo: 'Merkez (0 km)' },
  { name: 'Pamukkale', nearestWarehouse: 'DEPO-1', distanceInfo: 'Merkez (0 km)' },
  { name: 'Sarayköy', nearestWarehouse: 'DEPO-2', distanceInfo: 'Merkezefendi batı komşusu (~22 km)' },
  { name: 'Serinhisar', nearestWarehouse: 'DEPO-3', distanceInfo: 'Acıpayam kuzey komşusu (~18 km)' },
  { name: 'Tavas', nearestWarehouse: 'DEPO-3', distanceInfo: 'Acıpayam batı hattı (~40 km)' },
];

const RECEIVED_STATUS_OPTIONS = [
  'Alındı / Hazırlanıyor',
  'Sevk Edildi / Yolda',
  'Teslim Edildi',
  'İptal Edildi',
];

const SUPPLY_STATUS_OPTIONS = [
  'Tedarikçiye İletildi',
  'Sevkiyatta / Yolda',
  'Depoya Teslim Alındı',
  'İptal Edildi',
];

function getStatusBadgeStyle(status) {
  if (status === 'Sorumlu Onayı Bekliyor') {
    return 'bg-purple-100 text-purple-900 border-purple-300';
  }
  if (status === 'Teslim Edildi' || status === 'Depoya Teslim Alındı') {
    return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  }
  if (status === 'Sevk Edildi / Yolda' || status === 'Sevkiyatta / Yolda') {
    return 'bg-blue-100 text-blue-800 border-blue-200';
  }
  if (status === 'İptal Edildi' || status === 'Reddedildi') {
    return 'bg-red-100 text-red-800 border-red-200';
  }
  return 'bg-amber-100 text-amber-800 border-amber-200';
}

function isCompletedStatus(status) {
  return status === 'Teslim Edildi' || status === 'Depoya Teslim Alındı';
}

function isCancelledStatus(status) {
  return status === 'İptal Edildi' || status === 'Reddedildi';
}

export default function OrderWorkflow({
  session,
  profile,
  locations = [],
  products = [],
  stocks = [],
  onReloadData,
  onBackToMenu,
  initialSubView = 'MENU',
}) {
  const isSupervisor = profile?.role === 'sorumlu';
  const isPersonnel = profile?.role === 'personel';
  const assignedWarehouse = isPersonnel ? profile?.assigned_warehouse || '' : '';

  const availableWarehouses = useMemo(() => {
    if (isPersonnel) {
      return assignedWarehouse ? WAREHOUSES.filter((w) => w.code === assignedWarehouse) : [];
    }
    return WAREHOUSES;
  }, [isPersonnel, assignedWarehouse]);

  const [activeSubView, setActiveSubView] = useState(initialSubView);

  useEffect(() => {
    if (isPersonnel && initialSubView === 'SIPARIS_AL') {
      setActiveSubView('MENU');
    } else {
      setActiveSubView(initialSubView);
    }
  }, [initialSubView, isPersonnel]);

  // ============================================================
  // SUPABASE VERİTABANI SİPARİŞ KAYITLARI
  // ============================================================
  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');

  // ============================================================
  // 1. SİPARİŞ AL (YALNIZCA DEPO SORUMLUSU)
  // ============================================================
  const [companyName, setCompanyName] = useState('');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [openAddress, setOpenAddress] = useState('');
  const [selectedWarehouse, setSelectedWarehouse] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedItems, setSelectedItems] = useState([]);
  const [orderSubmitting, setOrderSubmitting] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState(null);

  // ============================================================
  // 2. SİPARİŞ VER (SORUMLU VE DEPO PERSONELİ)
  // ============================================================
  const [supplyWarehouse, setSupplyWarehouse] = useState(assignedWarehouse);
  const [supplierName, setSupplierName] = useState('');
  const [supplyNote, setSupplyNote] = useState('');
  const [supplyProductSearch, setSupplyProductSearch] = useState('');
  const [supplyCategory, setSupplyCategory] = useState('ALL');
  const [supplyOnlyCritical, setSupplyOnlyCritical] = useState(false);
  const [supplyItems, setSupplyItems] = useState([]);
  const [supplySubmitting, setSupplySubmitting] = useState(false);
  const [supplyFeedback, setSupplyFeedback] = useState(null);

  useEffect(() => {
    if (isPersonnel && assignedWarehouse) {
      setSupplyWarehouse(assignedWarehouse);
    }
  }, [isPersonnel, assignedWarehouse]);

  // ============================================================
  // 3. SİPARİŞ DURUMU STATE'LERİ
  // ============================================================
  const [statusTypeFilter, setStatusTypeFilter] = useState('ALL');
  const [statusWarehouseFilter, setStatusWarehouseFilter] = useState(
    isPersonnel && assignedWarehouse ? assignedWarehouse : 'ALL'
  );
  const [statusStateFilter, setStatusStateFilter] = useState('ALL');
  const [statusSearch, setStatusSearch] = useState('');
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [statusFeedback, setStatusFeedback] = useState(null);

  const loadOrdersFromDb = useCallback(async () => {
    setOrdersLoading(true);
    setOrdersError('');

    let query = supabase
      .from('orders')
      .select('*, order_items(*)')
      .order('created_at', { ascending: false });

    if (isPersonnel && assignedWarehouse) {
      query = query.eq('warehouse_code', assignedWarehouse);
    }

    const { data, error } = await query;

    if (error) {
      setOrdersError(`Sipariş verileri okunamadı: ${error.message}`);
    } else if (data) {
      setOrders(data);
    }
    setOrdersLoading(false);
  }, [isPersonnel, assignedWarehouse]);

  useEffect(() => {
    loadOrdersFromDb();
  }, [loadOrdersFromDb]);

  // Personel sadece kendi deposuna ait siparişleri görür
  const visibleOrders = useMemo(() => {
    if (isPersonnel) {
      return assignedWarehouse ? orders.filter((o) => o.warehouse_code === assignedWarehouse) : [];
    }
    return orders;
  }, [orders, isPersonnel, assignedWarehouse]);

  const pendingApprovalOrders = useMemo(
    () => (isSupervisor ? orders.filter((o) => o.status === 'Sorumlu Onayı Bekliyor') : []),
    [orders, isSupervisor]
  );

  // ============================================================
  // ORTAK ÜRÜN VE DEPO STOK HESAPLAMALARI
  // ============================================================
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category))),
    [products]
  );

  const warehouseStockMap = useMemo(() => {
    const result = {};
    availableWarehouses.forEach((w) => {
      const normalLocIds = new Set(
        locations
          .filter((l) => l.warehouse_code === w.code && !l.shelf_code?.startsWith('K'))
          .map((l) => l.id)
      );
      const map = new Map();
      products.forEach((prod) => {
        const qty = stocks
          .filter((s) => s.product_id === prod.id && normalLocIds.has(s.location_id))
          .reduce((acc, s) => acc + s.quantity, 0);
        map.set(prod.id, qty);
      });
      result[w.code] = map;
    });
    return result;
  }, [availableWarehouses, locations, products, stocks]);

  const totalUsableStockMap = useMemo(() => {
    const map = new Map();
    products.forEach((prod) => {
      let sum = 0;
      availableWarehouses.forEach((w) => {
        sum += warehouseStockMap[w.code]?.get(prod.id) ?? 0;
      });
      map.set(prod.id, sum);
    });
    return map;
  }, [products, availableWarehouses, warehouseStockMap]);

  const warehouseCriticalCounts = useMemo(() => {
    const counts = {};
    availableWarehouses.forEach((w) => {
      const map = warehouseStockMap[w.code];
      counts[w.code] = products.filter(
        (prod) => (map?.get(prod.id) ?? 0) <= prod.min_stock_level
      ).length;
    });
    return counts;
  }, [availableWarehouses, warehouseStockMap, products]);

  // ============================================================
  // SİPARİŞ AL HESAPLAMALARI VE KAYDI (YALNIZCA SORUMLU)
  // ============================================================
  const recommendedWarehouseCode = useMemo(() => {
    if (!selectedDistrict) return '';
    const found = DENIZLI_DISTRICTS.find((d) => d.name === selectedDistrict);
    return found ? found.nearestWarehouse : '';
  }, [selectedDistrict]);

  const recommendedDistrictObj = useMemo(() => {
    if (!selectedDistrict) return null;
    return DENIZLI_DISTRICTS.find((d) => d.name === selectedDistrict) || null;
  }, [selectedDistrict]);

  const filteredIntakeProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products
      .filter((prod) => {
        if (selectedCategory !== 'ALL' && prod.category !== selectedCategory) return false;
        if (q) {
          return (
            prod.sku.toLowerCase().includes(q) ||
            prod.name.toLowerCase().includes(q) ||
            prod.brand.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.sku.localeCompare(b.sku));
  }, [products, selectedCategory, productSearch]);

  function handleDistrictChange(districtName) {
    setSelectedDistrict(districtName);
    const found = DENIZLI_DISTRICTS.find((d) => d.name === districtName);
    if (found) {
      setSelectedWarehouse(found.nearestWarehouse);
    } else {
      setSelectedWarehouse('');
    }
  }

  function handleAddIntakeProduct(productId) {
    setOrderFeedback(null);
    setSelectedItems((prev) => {
      if (prev.some((item) => item.productId === productId)) return prev;
      return [...prev, { productId, quantity: '1' }];
    });
  }

  function handleRemoveIntakeProduct(productId) {
    setSelectedItems((prev) => prev.filter((item) => item.productId !== productId));
  }

  function handleIntakeQuantityChange(productId, value) {
    setSelectedItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, quantity: value } : item))
    );
  }

  async function handleSubmitReceivedOrder(e) {
    e.preventDefault();
    if (!isSupervisor || orderSubmitting) return;
    setOrderFeedback(null);

    if (!companyName.trim()) {
      setOrderFeedback({ type: 'error', text: 'Lütfen sipariş veren firmanın adını giriniz.' });
      return;
    }
    if (!selectedDistrict) {
      setOrderFeedback({ type: 'error', text: 'Lütfen Denizli ilçelerinden birini seçiniz.' });
      return;
    }
    if (!openAddress.trim()) {
      setOrderFeedback({ type: 'error', text: 'Lütfen açık adres bilgisini giriniz.' });
      return;
    }
    if (!selectedWarehouse) {
      setOrderFeedback({ type: 'error', text: 'Lütfen sevkiyat deposunu seçiniz.' });
      return;
    }
    if (selectedItems.length === 0) {
      setOrderFeedback({ type: 'error', text: 'Lütfen siparişe en az bir ürün ekleyiniz.' });
      return;
    }

    for (const item of selectedItems) {
      const prod = productMap.get(item.productId);
      const qty = Number(item.quantity);
      if (Number.isNaN(qty) || qty <= 0) {
        setOrderFeedback({
          type: 'error',
          text: `[${prod?.sku}] ${prod?.name} için geçerli bir sipariş miktarı giriniz.`,
        });
        return;
      }
    }

    setOrderSubmitting(true);
    const warehouseObj = WAREHOUSES.find((w) => w.code === selectedWarehouse);
    const orderCode = `SIP-${Date.now().toString().slice(-6)}`;

    const { data: insertedOrder, error: orderInsertError } = await supabase
      .from('orders')
      .insert({
        order_code: orderCode,
        order_type: 'ALINAN',
        party_name: companyName.trim(),
        district: selectedDistrict,
        open_address: openAddress.trim(),
        warehouse_code: selectedWarehouse,
        warehouse_name: warehouseObj?.name || selectedWarehouse,
        is_recommended_warehouse: selectedWarehouse === recommendedWarehouseCode,
        status: 'Alındı / Hazırlanıyor',
        created_by: session?.user?.id || null,
        requested_by_name: profile?.full_name || session?.user?.email || null,
      })
      .select()
      .single();

    if (orderInsertError || !insertedOrder) {
      setOrderFeedback({
        type: 'error',
        text: `Sipariş veritabanına kaydedilemedi: ${orderInsertError?.message || 'Bilinmeyen hata'}`,
      });
      setOrderSubmitting(false);
      return;
    }

    const itemsPayload = selectedItems.map((it) => {
      const p = productMap.get(it.productId);
      return {
        order_id: insertedOrder.id,
        product_id: it.productId,
        sku: p?.sku || '',
        product_name: p?.name || '',
        unit: p?.unit || 'Adet',
        quantity: Number(it.quantity),
      };
    });

    const { error: itemsInsertError } = await supabase
      .from('order_items')
      .insert(itemsPayload);

    if (itemsInsertError) {
      await supabase.from('orders').delete().eq('id', insertedOrder.id);
      setOrderFeedback({
        type: 'error',
        text: `Sipariş ürünleri kaydedilemedi: ${itemsInsertError.message}`,
      });
      setOrderSubmitting(false);
      return;
    }

    setOrderFeedback({
      type: 'success',
      text: `${orderCode} numaralı müşteri siparişi "${companyName.trim()}" firması adına (${selectedDistrict} → ${warehouseObj?.name}) veritabanına kaydedildi.`,
    });

    setCompanyName('');
    setSelectedDistrict('');
    setOpenAddress('');
    setSelectedWarehouse('');
    setSelectedItems([]);
    setProductSearch('');
    await loadOrdersFromDb();
    if (onReloadData) await onReloadData();
    setOrderSubmitting(false);
  }

  // ============================================================
  // SİPARİŞ VER HESAPLAMALARI VE KAYDI (SORUMLU + PERSONEL)
  // ============================================================
  const effectiveSupplyWarehouse =
    isPersonnel && assignedWarehouse ? assignedWarehouse : supplyWarehouse;

  const filteredSupplyProducts = useMemo(() => {
    const q = supplyProductSearch.trim().toLowerCase();
    const stockLookup = effectiveSupplyWarehouse
      ? warehouseStockMap[effectiveSupplyWarehouse]
      : totalUsableStockMap;

    return products
      .filter((prod) => {
        if (supplyCategory !== 'ALL' && prod.category !== supplyCategory) return false;
        const currentQty = stockLookup?.get(prod.id) ?? 0;
        if (supplyOnlyCritical && currentQty > prod.min_stock_level) return false;
        if (q) {
          return (
            prod.sku.toLowerCase().includes(q) ||
            prod.name.toLowerCase().includes(q) ||
            prod.brand.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.sku.localeCompare(b.sku));
  }, [
    products,
    effectiveSupplyWarehouse,
    warehouseStockMap,
    totalUsableStockMap,
    supplyCategory,
    supplyOnlyCritical,
    supplyProductSearch,
  ]);

  function handleAddSupplyProduct(productId, suggestedQty = '10') {
    setSupplyFeedback(null);
    setSupplyItems((prev) => {
      if (prev.some((item) => item.productId === productId)) return prev;
      return [...prev, { productId, quantity: String(suggestedQty) }];
    });
  }

  function handleRemoveSupplyProduct(productId) {
    setSupplyItems((prev) => prev.filter((item) => item.productId !== productId));
  }

  function handleSupplyQuantityChange(productId, value) {
    setSupplyItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, quantity: value } : item))
    );
  }

  function handleAddAllCriticalToSupply() {
    setSupplyFeedback(null);

    if (!effectiveSupplyWarehouse) {
      setSupplyFeedback({
        type: 'error',
        text: 'Kritik ürünleri otomatik eklemek için önce mal kabul yapılacak depoyu seçiniz.',
      });
      return;
    }

    const stockLookup = warehouseStockMap[effectiveSupplyWarehouse];
    const criticalProducts = products.filter(
      (prod) => (stockLookup?.get(prod.id) ?? 0) <= prod.min_stock_level
    );

    if (criticalProducts.length === 0) {
      setSupplyFeedback({
        type: 'success',
        text: 'Kritik stok seviyesinin altında ürün bulunmuyor.',
      });
      return;
    }

    setSupplyItems((prev) => {
      const existingIds = new Set(prev.map((i) => i.productId));
      const additions = criticalProducts
        .filter((prod) => !existingIds.has(prod.id))
        .map((prod) => {
          const currentQty = stockLookup?.get(prod.id) ?? 0;
          const recommendedOrderQty = Math.max(10, prod.min_stock_level * 2 - currentQty);
          return {
            productId: prod.id,
            quantity: String(recommendedOrderQty),
          };
        });
      return [...prev, ...additions];
    });
  }

  async function handleSubmitSupplyOrder(e) {
    e.preventDefault();
    if (supplySubmitting) return;
    setSupplyFeedback(null);

    if (!effectiveSupplyWarehouse) {
      setSupplyFeedback({
        type: 'error',
        text: 'Lütfen ürünlerin teslim alınacağı hedef depoyu seçiniz.',
      });
      return;
    }
    if (!supplierName.trim()) {
      setSupplyFeedback({
        type: 'error',
        text: 'Lütfen tedarikçi firma adını giriniz.',
      });
      return;
    }
    if (supplyItems.length === 0) {
      setSupplyFeedback({
        type: 'error',
        text: 'Lütfen tedarik siparişine en az bir ürün ekleyiniz.',
      });
      return;
    }

    for (const item of supplyItems) {
      const prod = productMap.get(item.productId);
      const qty = Number(item.quantity);
      if (Number.isNaN(qty) || qty <= 0) {
        setSupplyFeedback({
          type: 'error',
          text: `[${prod?.sku}] ${prod?.name} için geçerli bir sipariş miktarı giriniz.`,
        });
        return;
      }
    }

    setSupplySubmitting(true);
    const warehouseObj = WAREHOUSES.find((w) => w.code === effectiveSupplyWarehouse);
    const orderCode = `TED-${Date.now().toString().slice(-6)}`;
    const initialOrderStatus = isPersonnel ? 'Sorumlu Onayı Bekliyor' : 'Tedarikçiye İletildi';

    const { data: insertedOrder, error: orderInsertError } = await supabase
      .from('orders')
      .insert({
        order_code: orderCode,
        order_type: 'TEDARIK',
        party_name: supplierName.trim(),
        warehouse_code: effectiveSupplyWarehouse,
        warehouse_name: warehouseObj?.name || effectiveSupplyWarehouse,
        note: supplyNote.trim() || null,
        status: initialOrderStatus,
        created_by: session?.user?.id || null,
        requested_by_name: profile?.full_name || session?.user?.email || null,
        approved_by: isSupervisor ? session?.user?.id || null : null,
        approved_at: isSupervisor ? new Date().toISOString() : null,
      })
      .select()
      .single();

    if (orderInsertError || !insertedOrder) {
      setSupplyFeedback({
        type: 'error',
        text: `Tedarik siparişi kaydedilemedi: ${orderInsertError?.message || 'Bilinmeyen hata'}`,
      });
      setSupplySubmitting(false);
      return;
    }

    const itemsPayload = supplyItems.map((it) => {
      const p = productMap.get(it.productId);
      return {
        order_id: insertedOrder.id,
        product_id: it.productId,
        sku: p?.sku || '',
        product_name: p?.name || '',
        unit: p?.unit || 'Adet',
        quantity: Number(it.quantity),
      };
    });

    const { error: itemsInsertError } = await supabase
      .from('order_items')
      .insert(itemsPayload);

    if (itemsInsertError) {
      await supabase.from('orders').delete().eq('id', insertedOrder.id);
      setSupplyFeedback({
        type: 'error',
        text: `Tedarik ürünleri kaydedilemedi: ${itemsInsertError.message}`,
      });
      setSupplySubmitting(false);
      return;
    }

    if (isPersonnel) {
      setSupplyFeedback({
        type: 'success',
        text: `${orderCode} numaralı tedarik talebiniz oluşturuldu ve Depo Sorumlusunun onayına bildirim olarak gönderildi. Onay verildikten sonra sipariş gerçekleşecektir.`,
      });
    } else {
      setSupplyFeedback({
        type: 'success',
        text: `${orderCode} numaralı tedarik siparişi "${supplierName.trim()}" tedarikçisine (${warehouseObj?.name} teslimatlı) veritabanına kaydedildi.`,
      });
    }

    setSupplierName('');
    setSupplyNote('');
    setSupplyItems([]);
    setSupplyProductSearch('');
    setSupplyOnlyCritical(false);
    await loadOrdersFromDb();
    if (onReloadData) await onReloadData();
    setSupplySubmitting(false);
  }

  // ============================================================
  // 3. SİPARİŞ DURUMU HESAPLAMALARI VE ONAY / STOK GÜNCELLEME
  // ============================================================
  const receivedOrdersCount = useMemo(
    () => visibleOrders.filter((o) => o.order_type === 'ALINAN').length,
    [visibleOrders]
  );

  const supplyOrdersCount = useMemo(
    () => visibleOrders.filter((o) => o.order_type === 'TEDARIK').length,
    [visibleOrders]
  );

  const orderStats = useMemo(() => {
    const pendingApproval = visibleOrders.filter(
      (o) => o.status === 'Sorumlu Onayı Bekliyor'
    ).length;
    const activeReceived = visibleOrders.filter(
      (o) =>
        o.order_type === 'ALINAN' &&
        !isCompletedStatus(o.status) &&
        !isCancelledStatus(o.status)
    ).length;
    const activeSupply = visibleOrders.filter(
      (o) =>
        o.order_type === 'TEDARIK' &&
        o.status !== 'Sorumlu Onayı Bekliyor' &&
        !isCompletedStatus(o.status) &&
        !isCancelledStatus(o.status)
    ).length;
    const completed = visibleOrders.filter((o) => isCompletedStatus(o.status)).length;
    return {
      total: visibleOrders.length,
      pendingApproval,
      activeReceived,
      activeSupply,
      completed,
    };
  }, [visibleOrders]);

  const filteredStatusOrders = useMemo(() => {
    const q = statusSearch.trim().toLowerCase();
    return visibleOrders.filter((order) => {
      if (statusTypeFilter !== 'ALL' && order.order_type !== statusTypeFilter) return false;
      if (
        isSupervisor &&
        statusWarehouseFilter !== 'ALL' &&
        order.warehouse_code !== statusWarehouseFilter
      ) {
        return false;
      }

      if (statusStateFilter === 'PENDING_APPROVAL') {
        if (order.status !== 'Sorumlu Onayı Bekliyor') return false;
      } else if (statusStateFilter === 'ACTIVE') {
        if (
          order.status === 'Sorumlu Onayı Bekliyor' ||
          isCompletedStatus(order.status) ||
          isCancelledStatus(order.status)
        ) {
          return false;
        }
      } else if (statusStateFilter === 'COMPLETED') {
        if (!isCompletedStatus(order.status)) return false;
      } else if (statusStateFilter === 'CANCELLED') {
        if (!isCancelledStatus(order.status)) return false;
      }

      if (q) {
        const matchCode = (order.order_code || '').toLowerCase().includes(q);
        const matchParty = (order.party_name || '').toLowerCase().includes(q);
        const matchDistrict = (order.district || '').toLowerCase().includes(q);
        const matchRequester = (order.requested_by_name || '').toLowerCase().includes(q);
        const matchItem = (order.order_items || []).some(
          (it) =>
            (it.sku || '').toLowerCase().includes(q) ||
            (it.product_name || '').toLowerCase().includes(q)
        );
        return matchCode || matchParty || matchDistrict || matchRequester || matchItem;
      }

      return true;
    });
  }, [
    visibleOrders,
    isSupervisor,
    statusTypeFilter,
    statusWarehouseFilter,
    statusStateFilter,
    statusSearch,
  ]);

  async function handleUpdateOrderStatus(order, newStatus) {
    setUpdatingOrderId(order.id);
    setStatusFeedback(null);

    const { data, error } = await supabase.rpc('process_order_stock_delivery', {
      p_order_id: order.id,
      p_new_status: newStatus,
      p_user_id: session?.user?.id || null,
    });

    if (error) {
      setStatusFeedback({
        type: 'error',
        text: `İşlem engellendi (${order.order_code}): ${error.message}`,
      });
      setUpdatingOrderId(null);
      return;
    }

    await loadOrdersFromDb();
    if (onReloadData) {
      await onReloadData();
    }

    if (data?.approved) {
      setStatusFeedback({
        type: 'success',
        text: `${order.order_code} numaralı tedarik siparişi onaylandı ve "${newStatus}" durumuna geçirilerek işleme alındı.`,
      });
    } else if (newStatus === 'Reddedildi') {
      setStatusFeedback({
        type: 'error',
        text: `${order.order_code} numaralı tedarik talebi reddedildi.`,
      });
    } else if (data?.stock_updated) {
      const actionMsg =
        order.order_type === 'ALINAN'
          ? 'stoklardan sipariş kalemleri otomatik düşüldü.'
          : 'stoklara sipariş kalemleri otomatik eklendi.';

      setStatusFeedback({
        type: 'success',
        text: `${order.order_code} numaralı sipariş "${newStatus}" olarak güncellendi ve ${actionMsg}`,
      });
    } else {
      setStatusFeedback({
        type: 'success',
        text: `${order.order_code} numaralı siparişin durumu "${newStatus}" olarak güncellendi.`,
      });
    }

    setUpdatingOrderId(null);
  }

  async function handleDeleteOrder(order) {
    if (!isSupervisor) return;

    if (order.stock_applied) {
      setStatusFeedback({
        type: 'error',
        text: `${order.order_code} numaralı siparişin stok hareketi işlendiği için silinemez.`,
      });
      return;
    }

    setUpdatingOrderId(order.id);
    setStatusFeedback(null);

    const { error } = await supabase.from('orders').delete().eq('id', order.id);

    if (error) {
      setStatusFeedback({
        type: 'error',
        text: `Sipariş silinemedi: ${error.message}`,
      });
    } else {
      setOrders((prev) => prev.filter((o) => o.id !== order.id));
      if (onReloadData) await onReloadData();
      setStatusFeedback({
        type: 'success',
        text: `${order.order_code} numaralı sipariş veritabanından silindi.`,
      });
    }
    setUpdatingOrderId(null);
  }

  const assignedWarehouseObj = WAREHOUSES.find((w) => w.code === assignedWarehouse);

  return (
    <div className="space-y-5">
      {/* Üst Navigasyon */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {activeSubView !== 'MENU' ? (
          <button
            type="button"
            onClick={() => {
              setActiveSubView('MENU');
              setOrderFeedback(null);
              setSupplyFeedback(null);
              setStatusFeedback(null);
            }}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-sm"
          >
            ← Sipariş İşlemleri Menüsüne Dön
          </button>
        ) : (
          <div />
        )}

        {onBackToMenu && (
          <button
            type="button"
            onClick={onBackToMenu}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-sm"
          >
            ← Ana Menüye Dön
          </button>
        )}
      </div>

      {ordersError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-300 text-xs sm:text-sm text-red-800 font-medium">
          {ordersError}
        </div>
      )}

      {/* DEPO SORUMLUSU İÇİN ONAY BİLDİRİMİ ÇUBUĞU */}
      {isSupervisor && pendingApprovalOrders.length > 0 && (
        <div className="p-4 rounded-2xl bg-purple-50 border-2 border-purple-300 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-bold bg-purple-700 text-white rounded-full">
                Onay Bildirimi • {pendingApprovalOrders.length} Bekleyen
              </span>
              <span className="text-sm font-bold text-purple-950">
                Personel Tedarik Siparişi Onayınızı Bekliyor
              </span>
            </div>
            <p className="text-xs text-purple-800">
              Depo personelleri tarafından oluşturulan tedarik siparişleri onayınızdan sonra
              gerçekleşecektir.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setStatusStateFilter('PENDING_APPROVAL');
              setActiveSubView('SIPARIS_DURUMU');
            }}
            className="px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold shadow-sm transition"
          >
            Bekleyen Siparişleri İncele →
          </button>
        </div>
      )}

      {/* ============================================================
          SİPARİŞ İŞLEMLERİ ALT MENÜSÜ
         ============================================================ */}
      {activeSubView === 'MENU' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Sipariş İşlemleri</h2>
              <p className="text-sm text-slate-500 mt-1">
                {isPersonnel
                  ? 'Tedarik siparişi oluşturabilir ve sipariş durumlarını takip edebilirsiniz.'
                  : 'Yapmak istediğiniz sipariş işlemini aşağıdan seçin.'}
              </p>
            </div>
            {isPersonnel && assignedWarehouseObj && (
              <span className="px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-full">
                {assignedWarehouseObj.name}
              </span>
            )}
          </div>

          <div
            className={`grid grid-cols-1 ${
              isSupervisor ? 'md:grid-cols-3' : 'md:grid-cols-2'
            } gap-4`}
          >
            {/* 1. SİPARİŞ AL (YALNIZCA DEPO SORUMLUSU) */}
            {isSupervisor && (
              <button
                type="button"
                onClick={() => {
                  setOrderFeedback(null);
                  setActiveSubView('SIPARIS_AL');
                }}
                className="text-left bg-white hover:border-blue-600 hover:shadow-md rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-4"
              >
                <div>
                  <span className="px-2.5 py-1 text-xs font-bold bg-emerald-100 text-emerald-800 rounded-lg">
                    Müşteri / Firma Siparişi
                  </span>
                  <h3 className="text-xl font-bold text-slate-900 mt-3">Sipariş Al</h3>
                  <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                    Sipariş veren firma bilgilerini, Denizli ilçesini, açık adresini, en yakın
                    önerilen depoyu ve sipariş ürünlerini girin.
                  </p>
                </div>
                <div className="w-full py-2.5 text-center rounded-xl bg-blue-600 text-white font-semibold text-sm">
                  Sipariş Al Ekranını Aç →
                </div>
              </button>
            )}

            {/* 2. SİPARİŞ VER (SORUMLU VE DEPO PERSONELİ) */}
            <button
              type="button"
              onClick={() => {
                setSupplyFeedback(null);
                setActiveSubView('SIPARIS_VER');
              }}
              className="text-left bg-white hover:border-amber-600 hover:shadow-md rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-4"
            >
              <div>
                <span className="px-2.5 py-1 text-xs font-bold bg-amber-100 text-amber-800 rounded-lg">
                  {isPersonnel ? 'Sorumlu Onaylı Tedarik Talebi' : 'Tedarik Siparişi'}
                </span>
                <h3 className="text-xl font-bold text-slate-900 mt-3">Sipariş Ver</h3>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  {isPersonnel
                    ? 'Tedarik siparişi oluşturun; Depo Sorumlusu onayladıktan sonra sipariş gerçekleşir.'
                    : 'Depo stoklarını tamamlamak üzere tedarikçi firmalara kritik stok veya manuel ürün siparişi oluşturun.'}
                </p>
              </div>
              <div className="w-full py-2.5 text-center rounded-xl bg-amber-600 text-white font-semibold text-sm">
                Sipariş Ver Ekranını Aç →
              </div>
            </button>

            {/* 3. SİPARİŞ DURUMU (SORUMLU VE DEPO PERSONELİ) */}
            <button
              type="button"
              onClick={() => {
                loadOrdersFromDb();
                setStatusFeedback(null);
                setStatusStateFilter('ALL');
                setActiveSubView('SIPARIS_DURUMU');
              }}
              className="text-left bg-white hover:border-slate-900 hover:shadow-md rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-lg">
                    Takip & Durum Güncelleme
                  </span>
                  <div className="flex items-center gap-1.5">
                    {isSupervisor && pendingApprovalOrders.length > 0 && (
                      <span className="px-2.5 py-0.5 text-xs font-bold bg-purple-700 text-white rounded-full">
                        {pendingApprovalOrders.length} Onay Bekliyor
                      </span>
                    )}
                    {orderStats.total > 0 && (
                      <span className="px-2.5 py-0.5 text-xs font-bold bg-slate-900 text-white rounded-full">
                        {orderStats.total} Kayıt
                      </span>
                    )}
                  </div>
                </div>
                <h3 className="text-xl font-bold text-slate-900 mt-3">Sipariş Durumu</h3>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  {isPersonnel
                    ? 'Siparişleri görüntüleyin ve sipariş durumunu güncelleyin.'
                    : 'Alınan ve verilen siparişlerin durumlarını güncelleyin, personel tedarik taleplerini onaylayın.'}
                </p>
              </div>
              <div className="w-full py-2.5 text-center rounded-xl bg-slate-900 text-white font-semibold text-sm">
                Sipariş Durumunu Gör →
              </div>
            </button>
          </div>
        </div>
      )}

      {/* ============================================================
          1. SİPARİŞ AL SAYFASI (YALNIZCA DEPO SORUMLUSU)
         ============================================================ */}
      {isSupervisor && activeSubView === 'SIPARIS_AL' && (
        <form onSubmit={handleSubmitReceivedOrder} className="space-y-5">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200">
            <h2 className="text-lg font-bold text-slate-900">Sipariş Al</h2>
            <p className="text-xs text-slate-500 mt-1">
              Firma, teslimat ilçesi, açık adres, yakınlık bazlı depo ve ürün bilgilerini doldurun.
            </p>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                1. Sipariş Veren Firmanın Adı
              </label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Örn: Pamukkale Gıda ve Kafe İşletmeleri A.Ş."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                2. İlçe Seçimi (Denizli)
              </label>
              <select
                required
                value={selectedDistrict}
                onChange={(e) => handleDistrictChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm bg-white focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- Denizli İlçesi Seçiniz (19 İlçe) --</option>
                {DENIZLI_DISTRICTS.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                3. Açık Adres
              </label>
              <textarea
                rows={3}
                required
                value={openAddress}
                onChange={(e) => setOpenAddress(e.target.value)}
                placeholder="Mahalle, cadde/sokak, bina adı/no ve teslimat tarifi..."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-sm font-semibold text-slate-800">
                  4. Depo Seçimi
                </label>
                {recommendedDistrictObj && (
                  <span className="text-xs text-emerald-700 font-medium">
                    {recommendedDistrictObj.name} için mesafe: {recommendedDistrictObj.distanceInfo}
                  </span>
                )}
              </div>

              <select
                required
                value={selectedWarehouse}
                onChange={(e) => setSelectedWarehouse(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm bg-white font-semibold focus:border-blue-600 focus:outline-none"
              >
                <option value="">-- Sevkiyat Deposu Seçiniz --</option>
                {WAREHOUSES.map((w) => {
                  const isRecommended = w.code === recommendedWarehouseCode;
                  return (
                    <option key={w.code} value={w.code}>
                      {w.name} ({w.code}) {isRecommended ? '— (Önerilen)' : ''}
                    </option>
                  );
                })}
              </select>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                {WAREHOUSES.map((w) => {
                  const isRecommended = w.code === recommendedWarehouseCode;
                  const isSelected = w.code === selectedWarehouse;
                  return (
                    <button
                      key={w.code}
                      type="button"
                      onClick={() => setSelectedWarehouse(w.code)}
                      className={`p-3 rounded-xl border-2 text-left transition ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70'
                          : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-mono font-bold text-slate-600">
                          {w.code}
                        </span>
                        {isRecommended && (
                          <span className="px-2 py-0.5 text-[11px] font-bold bg-emerald-600 text-white rounded-full">
                            Önerilen
                          </span>
                        )}
                      </div>
                      <div className="font-bold text-sm text-slate-900 mt-1">
                        {w.name} {isRecommended ? '(Önerilen)' : ''}
                      </div>
                      <div className="text-[11px] text-slate-500">{w.district}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">5. Ürün Seçimi</h3>
                <p className="text-xs text-slate-500">
                  {selectedWarehouse
                    ? `${WAREHOUSES.find((w) => w.code === selectedWarehouse)?.name} stok durumuna göre sipariş edilecek ürünleri ekleyin.`
                    : 'Ürünlerin ilgili depodaki stoğunu görmek için önce yukarıdan depo seçebilirsiniz.'}
                </p>
              </div>
              {selectedItems.length > 0 && (
                <span className="px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-full">
                  {selectedItems.length} Ürün Eklendi
                </span>
              )}
            </div>

            {selectedItems.length > 0 && (
              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2.5">
                <div className="text-xs font-bold uppercase text-blue-900">
                  Sipariş Listesine Eklenen Ürünler
                </div>
                {selectedItems.map((item) => {
                  const prod = productMap.get(item.productId);
                  if (!prod) return null;
                  const stockLookup = selectedWarehouse
                    ? warehouseStockMap[selectedWarehouse]
                    : totalUsableStockMap;
                  const availableQty = stockLookup?.get(prod.id) ?? 0;

                  return (
                    <div
                      key={prod.id}
                      className="p-3 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {prod.sku}
                          </span>
                          <span className="font-bold text-sm text-slate-900">{prod.name}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {prod.brand} • {prod.category} •{' '}
                          {selectedWarehouse ? 'Seçili Depo Stoğu: ' : 'Toplam Stok: '}
                          <strong className="text-slate-800">
                            {availableQty} {prod.unit}
                          </strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 ml-auto">
                        <label className="text-xs font-semibold text-slate-600">Miktar:</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={item.quantity}
                          onChange={(e) => handleIntakeQuantityChange(prod.id, e.target.value)}
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold text-right"
                        />
                        <span className="text-xs text-slate-500 w-12">{prod.unit}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveIntakeProduct(prod.id)}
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
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Ürün kodu (KHV001), ürün adı veya marka ara..."
                className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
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
              {filteredIntakeProducts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Arama kriterine uygun ürün bulunamadı.
                </div>
              ) : (
                filteredIntakeProducts.map((prod) => {
                  const isAdded = selectedItems.some((i) => i.productId === prod.id);
                  const stockLookup = selectedWarehouse
                    ? warehouseStockMap[selectedWarehouse]
                    : totalUsableStockMap;
                  const availableQty = stockLookup?.get(prod.id) ?? 0;

                  return (
                    <div
                      key={prod.id}
                      className={`p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                        isAdded ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {prod.sku}
                          </span>
                          <span className="font-semibold text-sm text-slate-900">{prod.name}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {prod.brand} • {prod.category} •{' '}
                          {selectedWarehouse ? 'Depo Stoğu: ' : 'Toplam Stok: '}
                          <strong>
                            {availableQty} {prod.unit}
                          </strong>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isAdded}
                        onClick={() => handleAddIntakeProduct(prod.id)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                          isAdded
                            ? 'bg-emerald-100 text-emerald-800 cursor-default'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }`}
                      >
                        {isAdded ? '✓ Eklendi' : '+ Siparişe Ekle'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {orderFeedback && (
            <div
              className={`p-4 rounded-xl border text-sm font-medium ${
                orderFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              {orderFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={orderSubmitting}
            className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold py-3.5 rounded-xl shadow-sm transition"
          >
            {orderSubmitting ? 'Sipariş Kaydediliyor...' : 'Müşteri Siparişini Kaydet'}
          </button>
        </form>
      )}

      {/* ============================================================
          2. SİPARİŞ VER SAYFASI (SORUMLU + DEPO PERSONELİ)
         ============================================================ */}
      {activeSubView === 'SIPARIS_VER' && (
        <form onSubmit={handleSubmitSupplyOrder} className="space-y-5">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200">
            <span className="inline-block px-2.5 py-0.5 text-xs font-bold bg-amber-100 text-amber-800 rounded mb-1.5">
              {isPersonnel
                ? 'Tedarik Talebi (Depo Sorumlusu Onayına Gönderilir)'
                : 'Tedarikçi Satın Alma / Stok İkmali'}
            </span>
            <h2 className="text-lg font-bold text-slate-900">Sipariş Ver</h2>
            <p className="text-xs text-slate-500 mt-1">
              {isPersonnel
                ? 'Tedarikçi bilgilerini ve sipariş edilecek ürünleri girin. Depo Sorumlusu onayladıktan sonra sipariş gerçekleşecektir.'
                : 'Ürünlerin teslim alınacağı depoyu, tedarikçi firmayı ve sipariş miktarlarını belirleyin.'}
            </p>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            {/* DEPO SEÇİMİ: YALNIZCA DEPO SORUMLUSUNA GÖRÜNÜR, PERSONELDE TAMAMEN GİZLİ */}
            {isSupervisor && (
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-800">
                  1. Mal Kabul Yapılacak Hedef Depo
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {WAREHOUSES.map((w) => {
                    const isSelected = supplyWarehouse === w.code;
                    const critCount = warehouseCriticalCounts[w.code] ?? 0;

                    return (
                      <button
                        key={w.code}
                        type="button"
                        onClick={() => {
                          setSupplyWarehouse(w.code);
                          setSupplyFeedback(null);
                        }}
                        className={`p-3.5 rounded-xl border-2 text-left transition ${
                          isSelected
                            ? 'border-amber-600 bg-amber-50/70'
                            : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-mono font-bold text-slate-600">
                            {w.code}
                          </span>
                          {critCount > 0 ? (
                            <span className="px-2 py-0.5 text-[11px] font-bold bg-red-100 text-red-700 rounded-full">
                              {critCount} Kritik Ürün
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-700 rounded-full">
                              Stok Normal
                            </span>
                          )}
                        </div>
                        <div className="font-bold text-sm text-slate-900 mt-1">{w.name}</div>
                        <div className="text-[11px] text-slate-500">{w.district}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                {isSupervisor ? '2. Tedarikçi Firma Adı' : '1. Tedarikçi Firma Adı'}
              </label>
              <input
                type="text"
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Örn: Ege Gıda Tedarik Ltd. Şti. / Kahve Dünyası Toptan"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                {isSupervisor
                  ? '3. Tedarik Notu / Açıklama (İsteğe Bağlı)'
                  : '2. Tedarik Notu / Açıklama (İsteğe Bağlı)'}
              </label>
              <input
                type="text"
                value={supplyNote}
                onChange={(e) => setSupplyNote(e.target.value)}
                placeholder="Örn: Haftalık kritik stok tamamlama, acil sevkiyat"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-amber-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {isSupervisor ? '4. Tedarik Edilecek Ürünler' : '3. Tedarik Edilecek Ürünler'}
                </h3>
                <p className="text-xs text-slate-500">
                  Mevcut stok ve kritik eşiklere göre tedarik edilecek ürünleri seçin.
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddAllCriticalToSupply}
                className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition shadow-sm"
              >
                + Kritik Stoktaki Ürünleri Otomatik Ekle
              </button>
            </div>

            {supplyItems.length > 0 && (
              <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-amber-900">
                    Tedarik Sipariş Listesi ({supplyItems.length} Kalem)
                  </span>
                  <button
                    type="button"
                    onClick={() => setSupplyItems([])}
                    className="text-xs font-semibold text-red-700 hover:underline"
                  >
                    Listeyi Temizle
                  </button>
                </div>

                {supplyItems.map((item) => {
                  const prod = productMap.get(item.productId);
                  if (!prod) return null;
                  const stockLookup = effectiveSupplyWarehouse
                    ? warehouseStockMap[effectiveSupplyWarehouse]
                    : totalUsableStockMap;
                  const currentQty = stockLookup?.get(prod.id) ?? 0;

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
                          {currentQty <= prod.min_stock_level && (
                            <span className="px-2 py-0.5 text-[11px] font-semibold bg-red-100 text-red-700 rounded-full">
                              Kritik (≤ {prod.min_stock_level})
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {prod.brand} • {prod.category} • Mevcut Stok:{' '}
                          <strong className="text-slate-800">
                            {currentQty} {prod.unit}
                          </strong>{' '}
                          (Kritik Eşik: {prod.min_stock_level} {prod.unit})
                        </div>
                      </div>

                      <div className="flex items-center gap-2 ml-auto">
                        <label className="text-xs font-semibold text-slate-600">
                          Sipariş Miktarı:
                        </label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={item.quantity}
                          onChange={(e) => handleSupplyQuantityChange(prod.id, e.target.value)}
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-bold text-right"
                        />
                        <span className="text-xs text-slate-500 w-12">{prod.unit}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveSupplyProduct(prod.id)}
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

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={supplyProductSearch}
                onChange={(e) => setSupplyProductSearch(e.target.value)}
                placeholder="Ürün kodu (KHV001), ürün adı veya marka ara..."
                className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-amber-600 focus:outline-none"
              />

              <select
                value={supplyCategory}
                onChange={(e) => setSupplyCategory(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-amber-600 focus:outline-none"
              >
                <option value="ALL">Tüm Kategoriler</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setSupplyOnlyCritical((prev) => !prev)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold border transition ${
                  supplyOnlyCritical
                    ? 'bg-red-600 text-white border-red-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {supplyOnlyCritical ? 'Kritik Filtre: Açık' : 'Sadece Kritik Stoklar'}
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
              {filteredSupplyProducts.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Arama kriterine uygun ürün bulunamadı.
                </div>
              ) : (
                filteredSupplyProducts.map((prod) => {
                  const isAdded = supplyItems.some((i) => i.productId === prod.id);
                  const stockLookup = effectiveSupplyWarehouse
                    ? warehouseStockMap[effectiveSupplyWarehouse]
                    : totalUsableStockMap;
                  const currentQty = stockLookup?.get(prod.id) ?? 0;
                  const isCritical = currentQty <= prod.min_stock_level;
                  const suggestedQty = Math.max(10, prod.min_stock_level * 2 - currentQty);

                  return (
                    <div
                      key={prod.id}
                      className={`p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                        isAdded
                          ? 'bg-amber-50/60'
                          : isCritical
                          ? 'bg-red-50/50 hover:bg-red-50'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {prod.sku}
                          </span>
                          <span className="font-semibold text-sm text-slate-900">{prod.name}</span>
                          {isCritical && (
                            <span className="px-2 py-0.5 text-[11px] font-semibold bg-red-100 text-red-700 rounded-full">
                              Kritik Stok (≤ {prod.min_stock_level})
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {prod.brand} • {prod.category} • Mevcut Stok:{' '}
                          <strong>
                            {currentQty} {prod.unit}
                          </strong>{' '}
                          • Kritik Eşik: {prod.min_stock_level} {prod.unit}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isAdded}
                        onClick={() => handleAddSupplyProduct(prod.id, suggestedQty)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                          isAdded
                            ? 'bg-emerald-100 text-emerald-800 cursor-default'
                            : 'bg-amber-600 hover:bg-amber-700 text-white'
                        }`}
                      >
                        {isAdded ? '✓ Eklendi' : '+ Tedarik Listesine Ekle'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {supplyFeedback && (
            <div
              className={`p-4 rounded-xl border text-sm font-medium ${
                supplyFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              {supplyFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={supplySubmitting}
            className="w-full bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white font-bold py-3.5 rounded-xl shadow-sm transition"
          >
            {supplySubmitting
              ? 'Kaydediliyor...'
              : isPersonnel
              ? 'Tedarik Talebini Sorumlu Onayına Gönder'
              : 'Tedarik Siparişini Oluştur ve Kaydet'}
          </button>
        </form>
      )}

      {/* ============================================================
          3. SİPARİŞ DURUMU SAYFASI
         ============================================================ */}
      {activeSubView === 'SIPARIS_DURUMU' && (
        <div className="space-y-5">
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Sipariş Durumu</h2>
              <p className="text-xs text-slate-500 mt-1">
                {isPersonnel
                  ? 'Siparişlerin durumunu buradan güncelleyebilirsiniz. Teslimat onaylandığında stoklar otomatik güncellenir.'
                  : 'Alınan ve verilen siparişlerin durumlarını yönetin; teslimat onaylandığında stoklar otomatik güncellenir.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={loadOrdersFromDb}
                className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold transition"
              >
                Yenile
              </button>
              {isSupervisor && (
                <button
                  type="button"
                  onClick={() => {
                    setOrderFeedback(null);
                    setActiveSubView('SIPARIS_AL');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition"
                >
                  + Yeni Sipariş Al
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSupplyFeedback(null);
                  setActiveSubView('SIPARIS_VER');
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition"
              >
                + Yeni Sipariş Ver
              </button>
            </div>
          </div>

          {/* Özet Kartları */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Toplam Sipariş</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{orderStats.total}</div>
            </div>
            <div className="bg-white rounded-xl p-4 shadow-sm border border-purple-200">
              <div className="text-xs font-medium text-purple-700">Onay Bekleyen</div>
              <div className="text-2xl font-bold text-purple-700 mt-1">
                {orderStats.pendingApproval}
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200">
              <div className="text-xs font-medium text-blue-700">Aktif Alınan (Müşteri)</div>
              <div className="text-2xl font-bold text-blue-700 mt-1">
                {orderStats.activeReceived}
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200">
              <div className="text-xs font-medium text-amber-700">Aktif Verilen (Tedarik)</div>
              <div className="text-2xl font-bold text-amber-700 mt-1">
                {orderStats.activeSupply}
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200">
              <div className="text-xs font-medium text-emerald-700">Tamamlanan</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1">
                {orderStats.completed}
              </div>
            </div>
          </div>

          {/* Filtreler */}
          <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'ALL', label: `Tümü (${visibleOrders.length})` },
                { id: 'ALINAN', label: `Alınan Siparişler (${receivedOrdersCount})` },
                { id: 'TEDARIK', label: `Verilen Siparişler (${supplyOrdersCount})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusTypeFilter(tab.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold transition ${
                    statusTypeFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div
              className={`grid grid-cols-1 ${
                isSupervisor ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
              } gap-3`}
            >
              <input
                type="text"
                value={statusSearch}
                onChange={(e) => setStatusSearch(e.target.value)}
                placeholder="Sipariş no (SIP-/TED-), firma, personel veya ürün ara..."
                className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />

              {isSupervisor && (
                <select
                  value={statusWarehouseFilter}
                  onChange={(e) => setStatusWarehouseFilter(e.target.value)}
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

              <select
                value={statusStateFilter}
                onChange={(e) => setStatusStateFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">Tüm Durumlar</option>
                <option value="PENDING_APPROVAL">Sorumlu Onayı Bekleyenler</option>
                <option value="ACTIVE">Aktif / Devam Edenler</option>
                <option value="COMPLETED">Tamamlananlar</option>
                <option value="CANCELLED">İptal / Reddedilenler</option>
              </select>
            </div>
          </div>

          {statusFeedback && (
            <div
              className={`p-3.5 rounded-xl border text-xs sm:text-sm font-medium ${
                statusFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-red-50 border-red-300 text-red-800'
              }`}
            >
              {statusFeedback.text}
            </div>
          )}

          {/* Sipariş Kartları Listesi */}
          {ordersLoading ? (
            <div className="bg-white rounded-xl p-10 text-center text-sm text-slate-500 border border-slate-200">
              Sipariş kayıtları veritabanından yükleniyor...
            </div>
          ) : filteredStatusOrders.length === 0 ? (
            <div className="bg-white rounded-xl p-10 text-center shadow-sm border border-slate-200 space-y-2">
              <p className="text-sm font-semibold text-slate-700">
                Görüntülenecek sipariş kaydı bulunamadı.
              </p>
              <p className="text-xs text-slate-500">
                Filtreleri temizleyebilir veya yeni tedarik siparişi oluşturabilirsiniz.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredStatusOrders.map((order) => {
                const isReceived = order.order_type === 'ALINAN';
                const statusOptions = isReceived
                  ? RECEIVED_STATUS_OPTIONS
                  : SUPPLY_STATUS_OPTIONS;
                const items = order.order_items || [];
                const totalItemUnits = items.reduce(
                  (acc, it) => acc + Number(it.quantity || 0),
                  0
                );
                const isBusy = updatingOrderId === order.id;
                const isAwaitingApproval = order.status === 'Sorumlu Onayı Bekliyor';
                const isRejected = order.status === 'Reddedildi';

                return (
                  <div
                    key={order.id}
                    className={`bg-white rounded-xl p-5 shadow-sm border space-y-4 ${
                      isAwaitingApproval ? 'border-purple-300 bg-purple-50/15' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {order.order_code}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 text-xs font-bold rounded-full ${
                              isReceived
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isReceived ? 'Alınan Sipariş (Müşteri)' : 'Verilen Sipariş (Tedarik)'}
                          </span>
                          {isSupervisor && (
                            <span className="px-2.5 py-0.5 text-xs font-semibold bg-slate-100 text-slate-700 rounded">
                              {order.warehouse_name}
                              {isReceived && order.is_recommended_warehouse ? ' • Önerilen' : ''}
                            </span>
                          )}
                          {order.stock_applied && (
                            <span className="px-2.5 py-0.5 text-xs font-bold bg-emerald-600 text-white rounded-full">
                              ✓ Stoklara İşlendi
                            </span>
                          )}
                        </div>

                        <h3 className="text-base font-bold text-slate-900 pt-1">
                          {order.party_name}
                        </h3>

                        {order.requested_by_name && (
                          <p className="text-xs text-slate-600">
                            <strong>Oluşturan:</strong> {order.requested_by_name}
                          </p>
                        )}

                        {isReceived ? (
                          <p className="text-xs text-slate-600">
                            <strong>İlçe:</strong> {order.district} • <strong>Adres:</strong>{' '}
                            {order.open_address}
                          </p>
                        ) : (
                          order.note && (
                            <p className="text-xs text-slate-600">
                              <strong>Tedarik Notu:</strong> {order.note}
                            </p>
                          )
                        )}

                        <p className="text-[11px] text-slate-400">
                          Oluşturulma: {new Date(order.created_at).toLocaleString('tr-TR')}
                          {order.approved_at
                            ? ` • Onay Tarihi: ${new Date(order.approved_at).toLocaleString(
                                'tr-TR'
                              )}`
                            : ''}
                        </p>
                      </div>

                      <div className="flex flex-col sm:items-end gap-2 ml-auto">
                        <span
                          className={`px-3 py-1 text-xs font-bold rounded-full border ${getStatusBadgeStyle(
                            order.status
                          )}`}
                        >
                          {order.status}
                        </span>

                        {isAwaitingApproval ? (
                          isSupervisor ? (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleUpdateOrderStatus(order, 'Tedarikçiye İletildi')
                                }
                                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
                              >
                                ✓ Onayla (Siparişi Gerçekleştir)
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateOrderStatus(order, 'Reddedildi')}
                                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                              >
                                ✕ Reddet
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs font-semibold text-purple-800">
                              Depo Sorumlusu onayı bekleniyor...
                            </span>
                          )
                        ) : isRejected ? (
                          <span className="text-xs font-medium text-red-700">
                            Talep reddedildi
                          </span>
                        ) : order.stock_applied ? (
                          <span className="text-[11px] font-medium text-emerald-700">
                            Stok hareketi tamamlandı (kilitli)
                          </span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-semibold text-slate-600">
                              Durumu Belirle:
                            </label>
                            <select
                              disabled={isBusy}
                              value={order.status}
                              onChange={(e) => handleUpdateOrderStatus(order, e.target.value)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold bg-white focus:border-blue-600 focus:outline-none disabled:opacity-50"
                            >
                              {statusOptions.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>

                            {isSupervisor && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteOrder(order)}
                                className="px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200 disabled:opacity-50"
                                title="Kaydı Sil"
                              >
                                Sil
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Ürün Kalemleri Tablosu */}
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                            <th className="py-2 px-3">Ürün Kodu</th>
                            <th className="py-2 px-3">Ürün Adı</th>
                            <th className="py-2 px-3 text-right">Miktar</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {items.map((item, idx) => (
                            <tr key={item.id || `${order.id}-${idx}`}>
                              <td className="py-2 px-3 font-mono font-bold text-slate-800">
                                {item.sku}
                              </td>
                              <td className="py-2 px-3 font-medium text-slate-800">
                                {item.product_name}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-slate-900">
                                {item.quantity} {item.unit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-700">
                            <td colSpan={2} className="py-2 px-3">
                              Toplam {items.length} Kalem Ürün
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-slate-900">
                              {totalItemUnits} Birim
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}