'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import BarcodeScannerModal from '@/components/BarcodeScannerModal';
import SimilarProductsBox from '@/components/SimilarProductsBox';
import {
  findSimilarProducts,
  matchesProductQuery,
  normalizeTurkish,
} from '@/lib/productSimilarity';
import {
  getAllowedLocationsForProduct,
  getCategoryQuarantineShelfCode,
  getProductNormalShelfCodes,
  validateProductShelfAssignment,
} from '@/lib/shelfRules';
import {
  notifyInsufficientStock,
  notifyTransferApprovalRequested,
  notifyWatchersOnStockReplenished,
} from '@/lib/notifications';

const WAREHOUSES = [
  { code: 'DEPO-1', name: 'Pamukkale Depo', district: 'Pamukkale / Denizli' },
  { code: 'DEPO-2', name: 'Merkezefendi Depo', district: 'Merkezefendi / Denizli' },
  { code: 'DEPO-3', name: 'Acıpayam Depo', district: 'Acıpayam / Denizli' },
];

const OPERATIONS = [
  { id: 'GIRIS', label: 'Stok Girişi', badge: 'bg-emerald-100 text-emerald-800' },
  { id: 'CIKIS', label: 'Stok Çıkışı', badge: 'bg-red-100 text-red-800' },
  { id: 'TRANSFER', label: 'Depo / Raf Transferi', badge: 'bg-blue-100 text-blue-800' },
  { id: 'SAYIM', label: 'Sayım - Düzeltme', badge: 'bg-amber-100 text-amber-800' },
  { id: 'SORGULA', label: 'Stok Sorgulama', badge: 'bg-slate-200 text-slate-800' },
  { id: 'SON_HAREKETLER', label: 'Son Hareketler', badge: 'bg-purple-100 text-purple-800' },
];

const TX_TYPE_LABELS = {
  GIRIS: { label: 'Stok Girişi', badge: 'bg-emerald-100 text-emerald-800' },
  CIKIS: { label: 'Stok Çıkışı', badge: 'bg-red-100 text-red-800' },
  TRANSFER: { label: 'Transfer', badge: 'bg-blue-100 text-blue-800' },
  SAYIM: { label: 'Sayım - Düzeltme', badge: 'bg-amber-100 text-amber-800' },
  IPTAL: { label: 'İptal Kaydı', badge: 'bg-slate-200 text-slate-700' },
};

function generateBatchKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export default function StockWorkflow({
  session,
  profile,
  locations = [],
  products = [],
  stocks = [],
  transactions = [],
  dataLoading = false,
  initialOperation = null,
  onReloadData,
  onBackToMenu,
  onNavigateToSupplyOrder,
}) {
  const isSupervisor = profile?.role === 'sorumlu';
  const isPersonnel = profile?.role === 'personel';
  const assignedWarehouse = isPersonnel ? profile?.assigned_warehouse || '' : '';
  const currentUserId = session?.user?.id || null;
  const currentUserEmail = session?.user?.email || null;
  const currentUserName = profile?.full_name || currentUserEmail || 'Kullanıcı';

  const [selectedWarehouse, setSelectedWarehouse] = useState(
    isPersonnel ? assignedWarehouse : 'DEPO-1'
  );
  const [activeOperation, setActiveOperation] = useState('GIRIS');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!initialOperation) return;
    const targetOp =
      typeof initialOperation === 'string'
        ? initialOperation
        : initialOperation.op;
    if (targetOp) {
      setActiveOperation(targetOp);
      setSelectedItems([]);
      setScanAlert(null);
      setFeedback(null);
    }
  }, [initialOperation]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeOperation]);

  useEffect(() => {
    if (isPersonnel && assignedWarehouse) {
      setSelectedWarehouse(assignedWarehouse);
    }
  }, [isPersonnel, assignedWarehouse]);

  const [selectedItems, setSelectedItems] = useState([]);
  const [productSearch, setProductSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');

  const [querySearch, setQuerySearch] = useState('');
  const [queryShelfFilter, setQueryShelfFilter] = useState('ALL');
  const [queryOnlyCritical, setQueryOnlyCritical] = useState(false);

  const [txSearch, setTxSearch] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState('ALL');
  const [txAllWarehouses, setTxAllWarehouses] = useState(false);

  const [scannerTarget, setScannerTarget] = useState(null);
  const [lastScannerMode, setLastScannerMode] = useState('OPERATION');
  const [scannedProductModal, setScannedProductModal] = useState(null);
  const [modalQuantity, setModalQuantity] = useState('1');
  const [modalSourceLocationId, setModalSourceLocationId] = useState('');
  const [modalTargetWarehouse, setModalTargetWarehouse] = useState('DEPO-1');
  const [modalTargetLocationId, setModalTargetLocationId] = useState('');
  const [modalError, setModalError] = useState('');
  const [notFoundBarcodeModal, setNotFoundBarcodeModal] = useState(null);
  const [scanAlert, setScanAlert] = useState(null);

  const [insufficientStockModal, setInsufficientStockModal] = useState(null);
  const [confirmSummaryModal, setConfirmSummaryModal] = useState(null);
  const [operationResultModal, setOperationResultModal] = useState(null);

  const [cancelTxModal, setCancelTxModal] = useState(null);
  const [cancellingTxId, setCancellingTxId] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const commitLockRef = useRef(false);
  const revertLockRef = useRef(false);

  const activeWarehouseCode =
    isPersonnel && assignedWarehouse ? assignedWarehouse : selectedWarehouse;

  const activeWarehouseObj = WAREHOUSES.find((w) => w.code === activeWarehouseCode);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const locationMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const activeWarehouseLocations = useMemo(() => {
    return locations
      .filter((l) => l.warehouse_code === activeWarehouseCode)
      .sort((a, b) => (a.shelf_code || '').localeCompare(b.shelf_code || ''));
  }, [locations, activeWarehouseCode]);

  const getTwoShelfOptionsInWarehouse = useCallback(
    (prod, warehouseCode) => {
      const whLocs = locations
        .filter((l) => l.warehouse_code === warehouseCode)
        .sort((a, b) => (a.shelf_code || '').localeCompare(b.shelf_code || ''));

      return getAllowedLocationsForProduct({
        product: prod,
        warehouseLocations: whLocs,
        stocks,
        allLocations: locations,
      });
    },
    [locations, stocks]
  );

  const getShelfStock = useCallback(
    (productId, locationId) => {
      if (!locationId) return 0;
      const row = stocks.find(
        (s) =>
          s.product_id === productId &&
          String(s.location_id) === String(locationId)
      );
      return Number(row?.quantity || 0);
    },
    [stocks]
  );

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category))),
    [products]
  );

  const warehouseTotalStockMap = useMemo(() => {
    const normalLocIds = new Set(
      activeWarehouseLocations
        .filter((l) => !(l.shelf_code || '').startsWith('K'))
        .map((l) => l.id)
    );
    const map = new Map();
    products.forEach((prod) => {
      const total = stocks
        .filter((s) => s.product_id === prod.id && normalLocIds.has(s.location_id))
        .reduce((acc, s) => acc + Number(s.quantity || 0), 0);
      map.set(prod.id, total);
    });
    return map;
  }, [activeWarehouseLocations, products, stocks]);

  const findProductByCode = useCallback(
    (rawCode) => {
      const clean = normalizeTurkish(rawCode);
      if (!clean) return null;
      return (
        products.find(
          (p) =>
            (p.barcode && normalizeTurkish(p.barcode) === clean) ||
            (p.sku && normalizeTurkish(p.sku) === clean)
        ) || null
      );
    },
    [products]
  );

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

  const queryStockRows = useMemo(() => {
    const q = normalizeTurkish(querySearch);
    const activeLocIds = new Set(activeWarehouseLocations.map((l) => l.id));

    return stocks
      .filter((s) => activeLocIds.has(s.location_id))
      .map((s) => {
        const prod = productMap.get(s.product_id);
        const loc = locationMap.get(s.location_id);
        return {
          ...s,
          product: prod,
          location: loc,
        };
      })
      .filter((row) => {
        if (!row.product || !row.location) return false;
        if (queryShelfFilter !== 'ALL' && String(row.location_id) !== String(queryShelfFilter)) {
          return false;
        }
        const totalInWh = warehouseTotalStockMap.get(row.product_id) ?? 0;
        if (queryOnlyCritical && totalInWh > row.product.min_stock_level) return false;

        if (q) {
          return (
            matchesProductQuery(q, row.product) ||
            normalizeTurkish(row.location.shelf_code).includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const shelfCmp = (a.location?.shelf_code || '').localeCompare(b.location?.shelf_code || '');
        if (shelfCmp !== 0) return shelfCmp;
        return (a.product?.sku || '').localeCompare(b.product?.sku || '');
      });
  }, [
    stocks,
    activeWarehouseLocations,
    productMap,
    locationMap,
    querySearch,
    queryShelfFilter,
    queryOnlyCritical,
    warehouseTotalStockMap,
  ]);

  const similarQueryProducts = useMemo(() => {
    if (querySearch.trim().length < 2 || queryStockRows.length > 0) return [];
    return findSimilarProducts(querySearch, products);
  }, [products, querySearch, queryStockRows.length]);

  const cancelledTxIdSet = useMemo(() => {
    const set = new Set();
    transactions.forEach((tx) => {
      const noteStr = String(tx.note || '');
      if (noteStr.includes('[İPTAL EDİLDİ]')) {
        set.add(String(tx.id));
      }
      const refMatch = noteStr.match(/\[İPTAL REF #([^\]]+)\]/);
      if (refMatch && refMatch[1]) {
        set.add(String(refMatch[1]).trim());
      }
    });
    return set;
  }, [transactions]);

  const visibleRecentTransactions = useMemo(() => {
    const q = normalizeTurkish(txSearch);
    return transactions
      .map((tx) => {
        const txType = String(tx.tx_type || tx.transaction_type || tx.type || '').toUpperCase();
        const srcId = tx.source_location_id ?? tx.from_location_id ?? null;
        const tgtId = tx.target_location_id ?? tx.to_location_id ?? null;
        const srcLoc = srcId ? locationMap.get(Number(srcId)) : null;
        const tgtLoc = tgtId ? locationMap.get(Number(tgtId)) : null;
        const prod = productMap.get(tx.product_id);
        const isCancelled = cancelledTxIdSet.has(String(tx.id));
        const isReversalRecord =
          txType === 'IPTAL' || String(tx.note || '').includes('[İPTAL REF #');

        return {
          ...tx,
          txType,
          srcLoc,
          tgtLoc,
          product: prod,
          isCancelled,
          isReversalRecord,
        };
      })
      .filter((row) => {
        if (!row.product) return false;

        if (!isPersonnel && !txAllWarehouses) {
          const matchesActiveWh =
            row.srcLoc?.warehouse_code === activeWarehouseCode ||
            row.tgtLoc?.warehouse_code === activeWarehouseCode;
          if (!matchesActiveWh) return false;
        }

        if (txTypeFilter !== 'ALL' && row.txType !== txTypeFilter) {
          return false;
        }

        if (q) {
          const shelfSrc = normalizeTurkish(row.srcLoc?.shelf_code || '');
          const shelfTgt = normalizeTurkish(row.tgtLoc?.shelf_code || '');
          const noteNorm = normalizeTurkish(row.note || '');
          return (
            matchesProductQuery(q, row.product) ||
            shelfSrc.includes(q) ||
            shelfTgt.includes(q) ||
            noteNorm.includes(q)
          );
        }

        return true;
      });
  }, [
    transactions,
    locationMap,
    productMap,
    cancelledTxIdSet,
    txSearch,
    txTypeFilter,
    txAllWarehouses,
    isPersonnel,
    activeWarehouseCode,
  ]);

  function handleAddProduct(
    productId,
    customQty = null,
    customSourceLocId = null,
    customTargetWarehouse = null,
    customTargetLocId = null
  ) {
    setFeedback(null);
    const prod = productMap.get(productId);
    if (!prod) return;

    const twoSourceShelves = getTwoShelfOptionsInWarehouse(prod, activeWarehouseCode);
    const defaultSourceLocId = customSourceLocId
      ? String(customSourceLocId)
      : twoSourceShelves[0]
      ? String(twoSourceShelves[0].id)
      : '';

    const defaultTargetWarehouse = customTargetWarehouse || activeWarehouseCode;
    const twoTargetShelves = getTwoShelfOptionsInWarehouse(prod, defaultTargetWarehouse);
    const defaultTargetLocId = customTargetLocId
      ? String(customTargetLocId)
      : twoTargetShelves[0]
      ? String(twoTargetShelves[0].id)
      : '';

    const prodShelfQty = getShelfStock(productId, defaultSourceLocId);

    setSelectedItems((prev) => {
      const existing = prev.find((i) => i.productId === productId);
      const parsedCustom = customQty !== null ? Number(customQty) : null;

      if (existing) {
        if (parsedCustom === null || Number.isNaN(parsedCustom)) return prev;
        const nextQty =
          activeOperation === 'SAYIM'
            ? parsedCustom
            : (Number(existing.quantity) || 0) + parsedCustom;
        return prev.map((i) =>
          i.productId === productId
            ? {
                ...i,
                quantity: String(nextQty),
                sourceLocationId: customSourceLocId
                  ? String(customSourceLocId)
                  : i.sourceLocationId,
                targetWarehouse: customTargetWarehouse || i.targetWarehouse,
                targetLocationId: customTargetLocId
                  ? String(customTargetLocId)
                  : i.targetLocationId,
              }
            : i
        );
      }

      const defaultQty =
        parsedCustom !== null && !Number.isNaN(parsedCustom)
          ? String(parsedCustom)
          : activeOperation === 'SAYIM'
          ? String(prodShelfQty)
          : '1';

      return [
        ...prev,
        {
          productId,
          quantity: defaultQty,
          sourceLocationId: defaultSourceLocId,
          targetWarehouse: defaultTargetWarehouse,
          targetLocationId: defaultTargetLocId,
        },
      ];
    });
  }

  function handleRemoveProduct(productId) {
    setSelectedItems((prev) => prev.filter((i) => i.productId !== productId));
  }

  function handleQuantityChange(productId, value) {
    setSelectedItems((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, quantity: value } : i))
    );
  }

  function handleItemSourceShelfChange(productId, nextSourceLocId) {
    setSelectedItems((prev) =>
      prev.map((i) => {
        if (i.productId !== productId) return i;
        const nextQty =
          activeOperation === 'SAYIM'
            ? String(getShelfStock(productId, nextSourceLocId))
            : i.quantity;
        return {
          ...i,
          sourceLocationId: String(nextSourceLocId),
          quantity: nextQty,
        };
      })
    );
  }

  function handleItemTargetWarehouseChange(productId, nextTargetWarehouse) {
    const prod = productMap.get(productId);
    const twoTargetShelves = prod
      ? getTwoShelfOptionsInWarehouse(prod, nextTargetWarehouse)
      : [];

    setSelectedItems((prev) =>
      prev.map((i) => {
        if (i.productId !== productId) return i;
        const prevLoc = locationMap.get(Number(i.targetLocationId));
        const sameCodeLoc = prevLoc
          ? twoTargetShelves.find((l) => l.shelf_code === prevLoc.shelf_code)
          : null;
        const nextTargetLocId =
          sameCodeLoc?.id || twoTargetShelves[0]?.id || '';

        return {
          ...i,
          targetWarehouse: nextTargetWarehouse,
          targetLocationId: nextTargetLocId ? String(nextTargetLocId) : '',
        };
      })
    );
  }

  function handleItemTargetShelfChange(productId, nextTargetLocId) {
    setSelectedItems((prev) =>
      prev.map((i) =>
        i.productId === productId
          ? { ...i, targetLocationId: String(nextTargetLocId) }
          : i
      )
    );
  }

  function applyScannedCode(code, mode) {
    const cleanCode = (code || '').trim();
    if (!cleanCode) return;

    setLastScannerMode(mode || 'OPERATION');
    setModalError('');
    const matched = findProductByCode(cleanCode);

    if (!matched) {
      setNotFoundBarcodeModal(cleanCode);
      return;
    }

    if (mode === 'QUERY') {
      setQuerySearch(matched.sku);
      setScannedProductModal({ product: matched, scannedCode: cleanCode, isQueryMode: true });
      return;
    }

    const twoShelves = getTwoShelfOptionsInWarehouse(matched, activeWarehouseCode);
    const defaultLocId = twoShelves[0] ? String(twoShelves[0].id) : '';
    const defaultTargetWh = activeWarehouseCode;
    const twoTargetShelves = getTwoShelfOptionsInWarehouse(matched, defaultTargetWh);
    const defaultTargetLocId = twoTargetShelves[0] ? String(twoTargetShelves[0].id) : '';
    const shelfQty = getShelfStock(matched.id, defaultLocId);

    const initialQty = activeOperation === 'SAYIM' ? String(shelfQty) : '1';
    setModalSourceLocationId(defaultLocId);
    setModalTargetWarehouse(defaultTargetWh);
    setModalTargetLocationId(defaultTargetLocId);
    setModalQuantity(initialQty);
    setScannedProductModal({ product: matched, scannedCode: cleanCode, isQueryMode: false });
  }

  function handleConfirmModalAdd(scanNextAfterAdd = false) {
    if (!scannedProductModal?.product) return;
    const prod = scannedProductModal.product;
    const qtyNum = Number(modalQuantity);

    if (Number.isNaN(qtyNum) || (activeOperation === 'SAYIM' ? qtyNum < 0 : qtyNum <= 0)) {
      setModalError('Lütfen geçerli bir miktar giriniz.');
      return;
    }

    if (
      activeOperation === 'TRANSFER' &&
      String(modalSourceLocationId) === String(modalTargetLocationId)
    ) {
      setModalError('Kaynak raf ile hedef raf aynı olamaz.');
      return;
    }

    handleAddProduct(
      prod.id,
      qtyNum,
      modalSourceLocationId,
      modalTargetWarehouse,
      modalTargetLocationId
    );
    setSelectedCategory('ALL');
    setProductSearch('');
    setModalError('');
    setScanAlert({
      type: 'success',
      text: `[${prod.sku}] ${prod.name} (${qtyNum} ${prod.unit}) işlem listesine eklendi.`,
    });
    setScannedProductModal(null);

    if (scanNextAfterAdd) {
      setScannerTarget('OPERATION');
    }
  }

  // Onay modalından "Onay" tıklandığında veritabanına işleyen veya personel depolar arası transferinde onay isteği gönderen fonksiyon
  async function commitItemsToDatabase(summaryPayload) {
    const itemsToProcess = summaryPayload?.items;
    const batchKey = summaryPayload?.batchIdempotencyKey || generateBatchKey();
    const opType = summaryPayload?.operation || activeOperation;
    const opNote = summaryPayload?.note ?? note.trim();

    if (!itemsToProcess || itemsToProcess.length === 0) return;
    if (commitLockRef.current || submitting) return;

    commitLockRef.current = true;
    setSubmitting(true);

    try {
      // Personel başka bir depoya transfer yapıyorsa stoğu hemen düşme; hedef depo personeline onay bildirimi gönder
      if (isPersonnel && opType === 'TRANSFER') {
        const crossWarehouseItems = itemsToProcess.filter((it) => {
          const tgtLoc = locationMap.get(Number(it.targetLocationId));
          return tgtLoc && tgtLoc.warehouse_code !== activeWarehouseCode;
        });

        const sameWarehouseItems = itemsToProcess.filter((it) => {
          const tgtLoc = locationMap.get(Number(it.targetLocationId));
          return !tgtLoc || tgtLoc.warehouse_code === activeWarehouseCode;
        });

        if (crossWarehouseItems.length > 0) {
          const groupedByTargetWh = new Map();
          crossWarehouseItems.forEach((it) => {
            const tgtLoc = locationMap.get(Number(it.targetLocationId));
            const tgtWh = tgtLoc?.warehouse_code || '';
            const arr = groupedByTargetWh.get(tgtWh) || [];
            arr.push(it);
            groupedByTargetWh.set(tgtWh, arr);
          });

          const targetNames = [];

          for (const [tgtWhCode, groupItems] of groupedByTargetWh.entries()) {
            const tgtWhName =
              WAREHOUSES.find((w) => w.code === tgtWhCode)?.name || tgtWhCode;
            targetNames.push(tgtWhName);

            const requestId = `TRF-${Date.now().toString().slice(-6)}-${tgtWhCode}`;
            const formattedItems = groupItems.map((it) => {
              const prod = productMap.get(it.productId);
              const srcLoc = locationMap.get(Number(it.sourceLocationId));
              const tgtLoc = locationMap.get(Number(it.targetLocationId));
              return {
                productId: it.productId,
                productSku: prod?.sku || '',
                productName: prod?.name || '',
                unit: prod?.unit || 'Adet',
                quantity: Number(it.quantity),
                sourceLocationId: Number(it.sourceLocationId),
                sourceShelfCode: srcLoc?.shelf_code || '-',
                targetLocationId: Number(it.targetLocationId),
                targetShelfCode: tgtLoc?.shelf_code || '-',
              };
            });

            await notifyTransferApprovalRequested({
              requestId,
              batchIdempotencyKey: batchKey,
              requesterId: currentUserId,
              requesterName: currentUserName,
              requesterEmail: currentUserEmail,
              requesterRole: profile?.role || 'personel',
              sourceWarehouseCode: activeWarehouseCode,
              sourceWarehouseName: activeWarehouseObj?.name || activeWarehouseCode,
              targetWarehouseCode: tgtWhCode,
              targetWarehouseName: tgtWhName,
              note: opNote,
              items: formattedItems,
            });
          }

          // Aynı listede kendi deposu içi raf transferi de varsa onları hemen uygula
          for (const item of sameWarehouseItems) {
            const prod = productMap.get(item.productId);
            const qty = Number(item.quantity);
            const srcLocIdNum = Number(item.sourceLocationId);
            const tgtLocIdNum = Number(item.targetLocationId);
            const itemIdempotencyKey = `${batchKey}:${item.productId}:${srcLocIdNum}:${tgtLocIdNum}`;

            const { data: rpcResult, error: rpcErr } = await supabase.rpc(
              'execute_stock_movement',
              {
                p_idempotency_key: itemIdempotencyKey,
                p_tx_type: 'TRANSFER',
                p_product_id: item.productId,
                p_source_location_id: srcLocIdNum,
                p_target_location_id: tgtLocIdNum,
                p_quantity: qty,
                p_note: opNote || null,
                p_performed_by: currentUserId,
                p_performer_email: currentUserEmail,
                p_performer_role: profile?.role || null,
              }
            );
            if (rpcErr) throw rpcErr;

            if (rpcResult?.status !== 'duplicate' && qty > 0 && prod) {
              const newTgtQty = Number(
                rpcResult?.new_tgt_qty ?? getShelfStock(item.productId, tgtLocIdNum) + qty
              );
              await notifyWatchersOnStockReplenished({
                productId: prod.id,
                productSku: prod.sku,
                productName: prod.name,
                unit: prod.unit,
                warehouseCode: activeWarehouseCode,
                warehouseName: activeWarehouseObj?.name || activeWarehouseCode,
                newStockQty: newTgtQty,
                updatedById: currentUserId,
                updatedByName: currentUserName,
              });
            }
          }

          setConfirmSummaryModal(null);
          setSelectedItems([]);
          setScanAlert(null);
          setNote('');

          if (onReloadData) {
            await onReloadData(session?.user?.id);
          }

          setOperationResultModal({
            status: 'PENDING_APPROVAL',
            title: 'İşlem Talebiniz Alınmıştır',
            message: `İşlem talebiniz alınmıştır, ${targetNames.join(
              ', '
            )} personeli tarafından onaylanınca size bildirim ile haber verilecektir.`,
          });
          return;
        }
      }

      for (const item of itemsToProcess) {
        const prod = productMap.get(item.productId);
        const qty = Number(item.quantity);
        const srcLocIdNum = Number(item.sourceLocationId);
        const tgtLocIdNum = Number(item.targetLocationId);

        const itemIdempotencyKey = `${batchKey}:${item.productId}:${srcLocIdNum || 0}:${
          opType === 'TRANSFER' ? tgtLocIdNum || 0 : 0
        }`;

        const finalNote =
          opType === 'SAYIM'
            ? opNote || 'Sayım - düzeltme işlemi'
            : opNote || null;

        const { data: rpcResult, error: rpcErr } = await supabase.rpc(
          'execute_stock_movement',
          {
            p_idempotency_key: itemIdempotencyKey,
            p_tx_type: opType,
            p_product_id: item.productId,
            p_source_location_id: opType === 'GIRIS' ? null : srcLocIdNum,
            p_target_location_id:
              opType === 'GIRIS'
                ? srcLocIdNum
                : opType === 'TRANSFER'
                ? tgtLocIdNum
                : opType === 'SAYIM'
                ? srcLocIdNum
                : null,
            p_quantity: qty,
            p_note: finalNote,
            p_performed_by: currentUserId,
            p_performer_email: currentUserEmail,
            p_performer_role: profile?.role || null,
          }
        );

        if (rpcErr) throw rpcErr;

        if (rpcResult?.status === 'duplicate') {
          continue;
        }

        const prevQtyFromDb = Number(rpcResult?.previous_qty ?? 0);
        const newQtyFromDb = Number(rpcResult?.new_qty ?? 0);

        if (opType === 'GIRIS' && qty > 0 && prod) {
          await notifyWatchersOnStockReplenished({
            productId: prod.id,
            productSku: prod.sku,
            productName: prod.name,
            unit: prod.unit,
            warehouseCode: activeWarehouseCode,
            warehouseName: activeWarehouseObj?.name || activeWarehouseCode,
            newStockQty: newQtyFromDb,
            updatedById: currentUserId,
            updatedByName: currentUserName,
          });
        } else if (opType === 'TRANSFER' && qty > 0 && prod) {
          const tgtLocObj = locationMap.get(tgtLocIdNum);
          const tgtWhCode = tgtLocObj?.warehouse_code || activeWarehouseCode;
          const tgtWhName =
            WAREHOUSES.find((w) => w.code === tgtWhCode)?.name || tgtWhCode;
          const newTgtQty = Number(
            rpcResult?.new_tgt_qty ?? getShelfStock(item.productId, tgtLocIdNum) + qty
          );

          await notifyWatchersOnStockReplenished({
            productId: prod.id,
            productSku: prod.sku,
            productName: prod.name,
            unit: prod.unit,
            warehouseCode: tgtWhCode,
            warehouseName: tgtWhName,
            newStockQty: newTgtQty,
            updatedById: currentUserId,
            updatedByName: currentUserName,
          });
        } else if (opType === 'SAYIM' && newQtyFromDb > prevQtyFromDb && prod) {
          await notifyWatchersOnStockReplenished({
            productId: prod.id,
            productSku: prod.sku,
            productName: prod.name,
            unit: prod.unit,
            warehouseCode: activeWarehouseCode,
            warehouseName: activeWarehouseObj?.name || activeWarehouseCode,
            newStockQty: newQtyFromDb,
            updatedById: currentUserId,
            updatedByName: currentUserName,
          });
        }
      }

      const opLabel =
        OPERATIONS.find((o) => o.id === opType)?.label || 'Stok İşlemi';

      setConfirmSummaryModal(null);
      setSelectedItems([]);
      setScanAlert(null);
      setNote('');

      if (onReloadData) {
        await onReloadData(session?.user?.id);
      }

      setOperationResultModal({
        status: 'APPROVED',
        title: 'İşleminiz Onaylandı',
        message: `${activeWarehouseObj?.name || activeWarehouseCode} için ${itemsToProcess.length} kalem ürünün "${opLabel}" işlemi başarıyla kaydedildi ve stoklar güncellendi.`,
      });
    } catch (err) {
      setConfirmSummaryModal(null);
      setFeedback({
        type: 'error',
        text: `Stok işlemi sırasında hata oluştu: ${err?.message || 'Bilinmeyen hata'}`,
      });
    } finally {
      commitLockRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleConfirmRevertTransaction() {
    if (!cancelTxModal || revertLockRef.current || cancellingTxId) return;
    const { tx, product, srcLoc, tgtLoc, txType, qty } = cancelTxModal;

    revertLockRef.current = true;
    setCancellingTxId(tx.id);
    setFeedback(null);

    try {
      const revertIdempotencyKey = `REVERT:${tx.id}`;

      const { data: existingRevert } = await supabase
        .from('stock_transactions')
        .select('id')
        .eq('idempotency_key', revertIdempotencyKey)
        .maybeSingle();

      if (existingRevert) {
        setCancelTxModal(null);
        if (onReloadData) await onReloadData(session?.user?.id);
        return;
      }

      const fetchCurrentQty = async (locId) => {
        const { data } = await supabase
          .from('stocks')
          .select('id, quantity')
          .eq('product_id', tx.product_id)
          .eq('location_id', locId)
          .maybeSingle();
        return {
          rowId: data?.id || null,
          qty: Number(data?.quantity ?? 0),
        };
      };

      const upsertShelfQty = async (locId, nextQty, existingRowId) => {
        if (existingRowId) {
          const { error } = await supabase
            .from('stocks')
            .update({ quantity: nextQty })
            .eq('id', existingRowId);
          if (error) throw error;
        } else {
          const { error } = await supabase.from('stocks').insert({
            product_id: tx.product_id,
            location_id: locId,
            quantity: nextQty,
          });
          if (error) throw error;
        }
      };

      let logSrcId = null;
      let logTgtId = null;
      let logPrevQty = 0;
      let logNewQty = 0;

      if (txType === 'GIRIS') {
        if (!tgtLoc) throw new Error('Giriş yapılan raf bilgisi bulunamadı.');
        const cur = await fetchCurrentQty(tgtLoc.id);
        if (cur.qty < qty) {
          throw new Error(
            `Raftaki mevcut stok (${cur.qty} ${product?.unit || ''}) iptal edilecek miktardan (${qty}) az olduğu için bu giriş hareketi geri alınamaz.`
          );
        }
        logPrevQty = cur.qty;
        logNewQty = cur.qty - qty;
        logSrcId = tgtLoc.id;
        await upsertShelfQty(tgtLoc.id, logNewQty, cur.rowId);
      } else if (txType === 'CIKIS') {
        if (!srcLoc) throw new Error('Çıkış yapılan raf bilgisi bulunamadı.');
        const cur = await fetchCurrentQty(srcLoc.id);
        logPrevQty = cur.qty;
        logNewQty = cur.qty + qty;
        logTgtId = srcLoc.id;
        await upsertShelfQty(srcLoc.id, logNewQty, cur.rowId);

        if (product && logNewQty > logPrevQty) {
          const whName =
            WAREHOUSES.find((w) => w.code === srcLoc.warehouse_code)?.name ||
            srcLoc.warehouse_code;
          await notifyWatchersOnStockReplenished({
            productId: product.id,
            productSku: product.sku,
            productName: product.name,
            unit: product.unit,
            warehouseCode: srcLoc.warehouse_code,
            warehouseName: whName,
            newStockQty: logNewQty,
            updatedById: currentUserId,
            updatedByName: currentUserName,
          });
        }
      } else if (txType === 'TRANSFER') {
        if (!srcLoc || !tgtLoc) {
          throw new Error('Transfer kaynak veya hedef raf bilgisi eksik.');
        }
        const curTgt = await fetchCurrentQty(tgtLoc.id);
        if (curTgt.qty < qty) {
          throw new Error(
            `Hedef raftaki mevcut stok (${curTgt.qty} ${product?.unit || ''}) transfer miktarından (${qty}) az olduğu için transfer iptal edilemez.`
          );
        }
        const curSrc = await fetchCurrentQty(srcLoc.id);
        logPrevQty = curTgt.qty;
        logNewQty = curTgt.qty - qty;
        logSrcId = tgtLoc.id;
        logTgtId = srcLoc.id;

        await upsertShelfQty(tgtLoc.id, curTgt.qty - qty, curTgt.rowId);
        await upsertShelfQty(srcLoc.id, curSrc.qty + qty, curSrc.rowId);

        if (product && qty > 0) {
          const whName =
            WAREHOUSES.find((w) => w.code === srcLoc.warehouse_code)?.name ||
            srcLoc.warehouse_code;
          await notifyWatchersOnStockReplenished({
            productId: product.id,
            productSku: product.sku,
            productName: product.name,
            unit: product.unit,
            warehouseCode: srcLoc.warehouse_code,
            warehouseName: whName,
            newStockQty: curSrc.qty + qty,
            updatedById: currentUserId,
            updatedByName: currentUserName,
          });
        }
      } else if (txType === 'SAYIM') {
        const targetShelf = srcLoc || tgtLoc;
        if (!targetShelf) throw new Error('Sayım yapılan raf bilgisi bulunamadı.');
        const cur = await fetchCurrentQty(targetShelf.id);

        const hasPrevAndNew =
          tx.previous_qty !== null &&
          tx.previous_qty !== undefined &&
          tx.new_qty !== null &&
          tx.new_qty !== undefined;

        if (!hasPrevAndNew) {
          throw new Error('Bu sayım kaydında önceki miktar bilgisi olmadığı için otomatik geri alınamıyor.');
        }

        const netDelta = Number(tx.new_qty) - Number(tx.previous_qty);
        const restoredQty = cur.qty - netDelta;
        if (restoredQty < 0) {
          throw new Error(
            `Mevcut raf stoğu (${cur.qty}) sonraki işlemler nedeniyle yetersiz olduğundan sayım farkı geri alınamaz.`
          );
        }

        logPrevQty = cur.qty;
        logNewQty = restoredQty;
        logSrcId = targetShelf.id;
        logTgtId = targetShelf.id;
        await upsertShelfQty(targetShelf.id, restoredQty, cur.rowId);
      } else {
        throw new Error('Bu hareket türü iptal edilemez.');
      }

      const oldNote = String(tx.note || '').trim();
      const updatedOldNote = oldNote
        ? `${oldNote} • [İPTAL EDİLDİ]`
        : '[İPTAL EDİLDİ]';
      await supabase
        .from('stock_transactions')
        .update({ note: updatedOldNote })
        .eq('id', tx.id);

      const cancelNote = `[İPTAL REF #${tx.id}] ${
        TX_TYPE_LABELS[txType]?.label || txType
      } hareketi iptal edildi.`;

      await supabase.from('stock_transactions').insert({
        idempotency_key: revertIdempotencyKey,
        tx_type: 'IPTAL',
        product_id: tx.product_id,
        quantity: qty,
        source_location_id: logSrcId,
        target_location_id: logTgtId,
        previous_qty: logPrevQty,
        new_qty: logNewQty,
        note: cancelNote,
        performed_by: currentUserId,
        performer_email: currentUserEmail,
        performer_role: profile?.role || null,
      });

      setCancelTxModal(null);

      if (onReloadData) {
        await onReloadData(session?.user?.id);
      }

      setOperationResultModal({
        status: 'APPROVED',
        title: 'İşleminiz Onaylandı',
        message: `[${product?.sku}] ${product?.name} ürününe ait ${
          TX_TYPE_LABELS[txType]?.label || txType
        } hareketi iptal edildi ve raf stoğu geri yüklendi.`,
      });
    } catch (err) {
      setCancelTxModal(null);
      setFeedback({
        type: 'error',
        text: err?.message || 'Hareket iptal edilirken hata oluştu.',
      });
    } finally {
      revertLockRef.current = false;
      setCancellingTxId(null);
    }
  }

  function openSummaryConfirmationForItems(itemsList) {
    setConfirmSummaryModal({
      batchIdempotencyKey: generateBatchKey(),
      operation: activeOperation,
      warehouseCode: activeWarehouseCode,
      warehouseName: activeWarehouseObj?.name || activeWarehouseCode,
      note: note.trim(),
      items: itemsList,
    });
  }

  async function handleExecuteOperation(e) {
    e.preventDefault();
    if (
      commitLockRef.current ||
      submitting ||
      activeOperation === 'SORGULA' ||
      activeOperation === 'SON_HAREKETLER'
    ) {
      return;
    }
    setFeedback(null);

    if (selectedItems.length === 0) {
      setFeedback({ type: 'error', text: 'Lütfen işlem listesine en az bir ürün ekleyiniz.' });
      return;
    }

    const insufficientItems = [];
    const validItems = [];

    for (const item of selectedItems) {
      const prod = productMap.get(item.productId);
      const qty = Number(item.quantity);
      const srcLocIdNum = Number(item.sourceLocationId);
      const tgtLocIdNum = Number(item.targetLocationId);
      const srcLocObj = locationMap.get(srcLocIdNum);
      const tgtLocObj = locationMap.get(tgtLocIdNum);
      const currentShelfQty = getShelfStock(item.productId, srcLocIdNum);

      if (!srcLocObj) {
        setFeedback({
          type: 'error',
          text: `[${prod?.sku}] ${prod?.name} için işlem rafı seçiniz.`,
        });
        return;
      }

      if (activeOperation === 'TRANSFER') {
        if (!tgtLocObj) {
          setFeedback({
            type: 'error',
            text: `[${prod?.sku}] ${prod?.name} için hedef raf seçiniz.`,
          });
          return;
        }
        if (String(srcLocIdNum) === String(tgtLocIdNum)) {
          setFeedback({
            type: 'error',
            text: `[${prod?.sku}] ${prod?.name} için kaynak raf ile hedef raf aynı olamaz.`,
          });
          return;
        }
      }

      const shelfCheck = validateProductShelfAssignment({
        operation: activeOperation,
        product: prod,
        sourceLocation: srcLocObj,
        targetLocation: tgtLocObj,
        stocks,
        allLocations: locations,
      });

      if (!shelfCheck.valid) {
        setFeedback({ type: 'error', text: shelfCheck.message });
        return;
      }

      if (Number.isNaN(qty) || (activeOperation === 'SAYIM' ? qty < 0 : qty <= 0)) {
        setFeedback({
          type: 'error',
          text: `[${prod?.sku}] ${prod?.name} için geçerli bir miktar giriniz.`,
        });
        return;
      }

      if ((activeOperation === 'CIKIS' || activeOperation === 'TRANSFER') && qty > currentShelfQty) {
        insufficientItems.push({
          item,
          product: prod,
          shelfCode: srcLocObj.shelf_code,
          locationId: srcLocIdNum,
          requestedQty: qty,
          availableQty: currentShelfQty,
          missingQty: qty - currentShelfQty,
        });
      } else {
        validItems.push(item);
      }
    }

    if (insufficientItems.length > 0) {
      if (currentUserId) {
        try {
          const attemptedAt = new Date().toISOString();
          await Promise.all(
            insufficientItems.map((entry) =>
              notifyInsufficientStock({
                actorUserId: currentUserId,
                actorName: currentUserName,
                actorRole: isSupervisor ? 'Depo Sorumlusu' : 'Depo Personeli',
                warehouseCode: activeWarehouseCode,
                warehouseName: activeWarehouseObj?.name || activeWarehouseCode,
                shelfCode: entry.shelfCode,
                productId: entry.product.id,
                productSku: entry.product.sku,
                productName: entry.product.name,
                unit: entry.product.unit,
                requestedQty: entry.requestedQty,
                availableQty: entry.availableQty,
                occurredAt: attemptedAt,
              })
            )
          );
        } catch (_notifyErr) {
          // Bildirim gönderiminde hata olsa bile uyarı modalını açmaya devam et
        }
      }

      setInsufficientStockModal({
        insufficientItems,
        validItems,
      });
      return;
    }

    openSummaryConfirmationForItems(validItems);
  }

  function handleContinueWithValidItems() {
    if (!insufficientStockModal) return;
    const { validItems } = insufficientStockModal;
    setInsufficientStockModal(null);

    if (validItems.length === 0) return;

    setSelectedItems(validItems);
    openSummaryConfirmationForItems(validItems);
  }

  function handleRedirectToSupplyOrder() {
    if (!insufficientStockModal) return;
    const payload = {
      warehouseCode: activeWarehouseCode,
      items: insufficientStockModal.insufficientItems.map((entry) => ({
        productId: entry.product.id,
        quantity: String(Math.max(1, entry.missingQty)),
        locationId: String(entry.locationId),
      })),
    };

    setInsufficientStockModal(null);

    if (typeof onNavigateToSupplyOrder === 'function') {
      onNavigateToSupplyOrder(payload);
    } else {
      setFeedback({
        type: 'error',
        text: 'Sipariş Ver ekranına yönlendirme bağlantısı tanımlanmamış.',
      });
    }
  }

  function handleCancelSummaryOperation() {
    setConfirmSummaryModal(null);
    setSelectedItems([]);
    setScanAlert(null);
    setNote('');
    setOperationResultModal({
      status: 'CANCELLED',
      title: 'İşleminiz İptal Edildi',
      message: 'Stok işlemi iptal edildi. Veritabanında herhangi bir stok değişikliği yapılmadı.',
    });
  }

  const hasCrossWarehouseItemInModal = useMemo(() => {
    if (!confirmSummaryModal || confirmSummaryModal.operation !== 'TRANSFER') return false;
    return confirmSummaryModal.items.some((it) => {
      const tgtLoc = locationMap.get(Number(it.targetLocationId));
      return tgtLoc && tgtLoc.warehouse_code !== confirmSummaryModal.warehouseCode;
    });
  }, [confirmSummaryModal, locationMap]);

  return (
    <div className="space-y-5">
      <BarcodeScannerModal
        isOpen={scannerTarget !== null}
        onClose={() => setScannerTarget(null)}
        onScanSuccess={(decoded) => applyScannedCode(decoded, scannerTarget)}
        title={
          scannerTarget === 'QUERY'
            ? 'Stok Sorgulama • Barkod Okut'
            : 'Ürün Seçimi • Barkod Okut'
        }
      />

      {/* İŞLEM ÖZETİ VE 3 BUTONLU ONAY PENCERESİ (VAZGEÇ / DÜZENLE / ONAY) */}
      {confirmSummaryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border-2 border-slate-800 overflow-hidden max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div>
                <span className="inline-block px-2 py-0.5 text-[11px] font-bold bg-amber-400 text-slate-950 rounded mb-1">
                  Son Kontrol • İşlem Özeti
                </span>
                <h3 className="text-base font-bold">
                  {OPERATIONS.find((o) => o.id === confirmSummaryModal.operation)?.label} Özeti
                </h3>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSummaryModal(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              {isPersonnel && hasCrossWarehouseItemInModal && (
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-300 text-xs font-semibold text-indigo-950">
                  Bilgi: Farklı bir depoya yapılan transfer işlemleri hedef deponun personeli onayladıktan sonra stoklara yansıtılır.
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <span className="text-slate-500 block">İşlem Türü</span>
                  <span className="font-bold text-slate-900">
                    {OPERATIONS.find((o) => o.id === confirmSummaryModal.operation)?.label}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">İşlem Yapılan Depo</span>
                  <span className="font-bold text-slate-900">
                    {confirmSummaryModal.warehouseName} ({confirmSummaryModal.warehouseCode})
                  </span>
                </div>
                {confirmSummaryModal.note && (
                  <div className="sm:col-span-2 pt-1 border-t border-slate-200">
                    <span className="text-slate-500 block">İşlem Notu</span>
                    <span className="font-semibold text-slate-800">{confirmSummaryModal.note}</span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold uppercase text-slate-600">
                  İşlem Görecek Ürünler ({confirmSummaryModal.items.length} Kalem)
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {confirmSummaryModal.items.map((item) => {
                    const prod = productMap.get(item.productId);
                    const srcLoc = locationMap.get(Number(item.sourceLocationId));
                    const tgtLoc = locationMap.get(Number(item.targetLocationId));
                    const qty = Number(item.quantity);
                    const currentQty = getShelfStock(item.productId, item.sourceLocationId);

                    let projectedQty = currentQty;
                    if (confirmSummaryModal.operation === 'GIRIS') projectedQty = currentQty + qty;
                    else if (confirmSummaryModal.operation === 'CIKIS') projectedQty = currentQty - qty;
                    else if (confirmSummaryModal.operation === 'TRANSFER') projectedQty = currentQty - qty;
                    else if (confirmSummaryModal.operation === 'SAYIM') projectedQty = qty;

                    const tgtWarehouseObj = tgtLoc
                      ? WAREHOUSES.find((w) => w.code === tgtLoc.warehouse_code)
                      : null;

                    return (
                      <div
                        key={`${item.productId}-${item.sourceLocationId}`}
                        className="p-3 rounded-xl bg-blue-50/50 border border-blue-200 space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-slate-900 text-white rounded">
                              {prod?.sku}
                            </span>
                            <span className="text-xs sm:text-sm font-bold text-slate-900">
                              {prod?.name}
                            </span>
                          </div>
                          <span className="px-2 py-0.5 text-xs font-bold bg-blue-600 text-white rounded">
                            {qty} {prod?.unit}
                          </span>
                        </div>

                        <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>
                            {confirmSummaryModal.operation === 'TRANSFER' ? 'Kaynak Raf: ' : 'Raf: '}
                            <strong className="font-mono text-slate-900">
                              {srcLoc?.shelf_code || '-'}
                            </strong>
                          </span>

                          {confirmSummaryModal.operation === 'TRANSFER' && tgtLoc && (
                            <span>
                              Hedef:{' '}
                              <strong className="font-mono text-indigo-800">
                                {tgtWarehouseObj?.name || tgtLoc.warehouse_code} • Raf{' '}
                                {tgtLoc.shelf_code}
                              </strong>
                            </span>
                          )}

                          <span>
                            Raf Stoğu:{' '}
                            <strong>
                              {currentQty} → {projectedQty} {prod?.unit}
                            </strong>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCancelSummaryOperation}
                  className="py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold shadow-sm transition"
                >
                  Vazgeç
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setConfirmSummaryModal(null)}
                  className="py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs sm:text-sm font-bold shadow-sm transition"
                >
                  Düzenle
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => commitItemsToDatabase(confirmSummaryModal)}
                  className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white text-xs sm:text-sm font-bold shadow-sm transition"
                >
                  {submitting ? 'Kaydediliyor...' : 'Onay'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* İŞLEM SONUCU BİLGİ PENCERESİ */}
      {operationResultModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div
            className={`w-full max-w-md bg-white rounded-2xl shadow-2xl border-2 overflow-hidden ${
              operationResultModal.status === 'APPROVED'
                ? 'border-emerald-400'
                : operationResultModal.status === 'PENDING_APPROVAL'
                ? 'border-indigo-400'
                : 'border-red-300'
            }`}
          >
            <div
              className={`px-5 py-4 text-white flex items-center justify-between ${
                operationResultModal.status === 'APPROVED'
                  ? 'bg-emerald-600'
                  : operationResultModal.status === 'PENDING_APPROVAL'
                  ? 'bg-indigo-600'
                  : 'bg-red-600'
              }`}
            >
              <h3 className="text-base font-bold">{operationResultModal.title}</h3>
              <button
                type="button"
                onClick={() => setOperationResultModal(null)}
                className="px-2.5 py-1 rounded-lg bg-black/20 hover:bg-black/30 text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              {operationResultModal.status === 'PENDING_APPROVAL' && (
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-900">
                  Hedef Depo Personeli Onayı Bekliyor • Onaylandığında veya iptal edildiğinde size haber verilecektir.
                </div>
              )}

              <p className="text-xs sm:text-sm font-medium text-slate-700 leading-relaxed">
                {operationResultModal.message}
              </p>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setOperationResultModal(null)}
                  className={`px-6 py-2.5 rounded-xl text-white text-xs sm:text-sm font-bold shadow-sm ${
                    operationResultModal.status === 'APPROVED'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : operationResultModal.status === 'PENDING_APPROVAL'
                      ? 'bg-indigo-600 hover:bg-indigo-700'
                      : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  Tamam
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SON HAREKET İPTAL ONAY PENCERESİ */}
      {cancelTxModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border-2 border-red-400 overflow-hidden">
            <div className="px-5 py-4 bg-red-600 text-white flex items-center justify-between">
              <h3 className="text-base font-bold">Son Hareketi İptal Et</h3>
              <button
                type="button"
                disabled={cancellingTxId !== null}
                onClick={() => setCancelTxModal(null)}
                className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs sm:text-sm text-slate-700">
                Aşağıdaki stok hareketi geri alınacak ve ilgili rafların stok miktarları işlem öncesindeki değerine döndürülecektir:
              </p>

              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-red-900">
                    {TX_TYPE_LABELS[cancelTxModal.txType]?.label || cancelTxModal.txType}
                  </span>
                  <span className="font-mono font-bold text-slate-900">
                    {cancelTxModal.qty} {cancelTxModal.product?.unit}
                  </span>
                </div>
                <div className="font-bold text-slate-900">
                  [{cancelTxModal.product?.sku}] {cancelTxModal.product?.name}
                </div>
                <div className="text-slate-600">
                  {cancelTxModal.srcLoc && (
                    <span>
                      Kaynak/İşlem: {cancelTxModal.srcLoc.warehouse_code} • Raf{' '}
                      {cancelTxModal.srcLoc.shelf_code}
                    </span>
                  )}
                  {cancelTxModal.srcLoc && cancelTxModal.tgtLoc && ' → '}
                  {cancelTxModal.tgtLoc && (
                    <span>
                      Hedef: {cancelTxModal.tgtLoc.warehouse_code} • Raf{' '}
                      {cancelTxModal.tgtLoc.shelf_code}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={cancellingTxId !== null}
                  onClick={() => setCancelTxModal(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  disabled={cancellingTxId !== null}
                  onClick={handleConfirmRevertTransaction}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white text-xs font-bold shadow-sm"
                >
                  {cancellingTxId !== null ? 'İptal Ediliyor...' : 'Hareketi İptal Et'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* YETERSİZ STOK UYARI PENCERESİ */}
      {insufficientStockModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border-2 border-red-400 overflow-hidden max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 bg-red-600 text-white flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold">Yetersiz Stok Uyarısı</h3>
                <p className="text-[11px] text-red-100">
                  {activeWarehouseObj?.name || activeWarehouseCode} •{' '}
                  {activeOperation === 'TRANSFER' ? 'Depo / Raf Transferi' : 'Stok Çıkışı'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInsufficientStockModal(null)}
                className="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs sm:text-sm font-semibold text-slate-800">
                {insufficientStockModal.insufficientItems.length === 1
                  ? 'Bu üründen şu an yeteri kadar stok yok:'
                  : 'Seçilen ürünler arasında şu an yeteri kadar stoğu bulunmayan ürünler var:'}
              </p>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {insufficientStockModal.insufficientItems.map((entry) => (
                  <div
                    key={`${entry.product.id}-${entry.locationId}`}
                    className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-slate-900 text-white rounded">
                          {entry.product.sku}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          {entry.product.name}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-white border border-red-200 text-red-800 rounded">
                        Raf: {entry.shelfCode}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 pt-0.5">
                      <span>
                        Mevcut Stok:{' '}
                        <strong className="text-slate-900">
                          {entry.availableQty} {entry.product.unit}
                        </strong>
                      </span>
                      <span>
                        İstenen:{' '}
                        <strong className="text-red-700">
                          {entry.requestedQty} {entry.product.unit}
                        </strong>
                      </span>
                      <span>
                        Eksik:{' '}
                        <strong className="text-red-800">
                          {entry.missingQty} {entry.product.unit}
                        </strong>
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {insufficientStockModal.validItems.length > 0 && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                  Listede stok sorunu bulunmayan{' '}
                  <strong>{insufficientStockModal.validItems.length} adet ürün</strong> daha var.
                  İsterseniz yalnızca sorunsuz ürünlerle işlemi tamamlayabilirsiniz.
                </div>
              )}

              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setInsufficientStockModal(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold"
                >
                  İşlemden Vazgeç
                </button>

                {insufficientStockModal.validItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleContinueWithValidItems}
                    className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm"
                  >
                    Diğer Ürünlerle İşleme Devam Et ({insufficientStockModal.validItems.length})
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleRedirectToSupplyOrder}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
                >
                  Sipariş Oluştur
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
                Bu barkoda ait sistemde tanımlı bir ürün bulunamadı. Yalnızca sistemde kayıtlı ürün barkodları veya SKU kodları ile işlem yapılabilir.
              </p>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setNotFoundBarcodeModal(null);
                    setScannerTarget(lastScannerMode);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-bold"
                >
                  Tekrar Okut
                </button>
                <button
                  type="button"
                  onClick={() => setNotFoundBarcodeModal(null)}
                  className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold shadow-sm"
                >
                  Tamam
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {scannedProductModal?.product && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border-2 border-blue-400 overflow-hidden max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <span className="inline-block px-2 py-0.5 text-[11px] font-mono font-bold bg-emerald-500 text-slate-950 rounded mb-1">
                  Barkod Eşleşti • {scannedProductModal.product.sku}
                </span>
                <h3 className="text-base font-bold">
                  {scannedProductModal.isQueryMode
                    ? 'Ürün Stok Bilgileri'
                    : 'Ürün Bilgileri, Raf ve Miktar Seçimi'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setScannedProductModal(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div>
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Ürün Adı</div>
                  <div className="text-base font-bold text-slate-900">
                    {scannedProductModal.product.name}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs pt-1 border-t border-slate-200">
                  <div>
                    <span className="text-slate-500 block">SKU / Barkod</span>
                    <span className="font-mono font-bold text-slate-900">
                      {scannedProductModal.product.sku}
                      {scannedProductModal.product.barcode
                        ? ` / ${scannedProductModal.product.barcode}`
                        : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Raf / K Bloğu</span>
                    <span className="font-mono font-bold text-indigo-700">
                      {Array.from(
                        getProductNormalShelfCodes(
                          scannedProductModal.product,
                          stocks,
                          locations
                        )
                      ).join(', ') || 'Tanımsız'}
                      {getCategoryQuarantineShelfCode(scannedProductModal.product.category)
                        ? ` / ${getCategoryQuarantineShelfCode(
                            scannedProductModal.product.category
                          )}`
                        : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Marka / Kategori</span>
                    <span className="font-bold text-slate-900">
                      {scannedProductModal.product.brand} • {scannedProductModal.product.category}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">
                      {scannedProductModal.isQueryMode ? 'Depo Toplam Stoğu' : 'Seçili Raf Stoğu'}
                    </span>
                    <span className="font-bold text-slate-900">
                      {scannedProductModal.isQueryMode
                        ? warehouseTotalStockMap.get(scannedProductModal.product.id) ?? 0
                        : getShelfStock(
                            scannedProductModal.product.id,
                            modalSourceLocationId
                          )}{' '}
                      {scannedProductModal.product.unit}
                    </span>
                  </div>
                </div>

                {scannedProductModal.isQueryMode && (
                  <div className="pt-2 border-t border-slate-200 space-y-1">
                    <div className="text-[11px] font-semibold uppercase text-slate-500">
                      Depo Raf Dağılımı ({activeWarehouseObj?.name || activeWarehouseCode})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {getTwoShelfOptionsInWarehouse(
                        scannedProductModal.product,
                        activeWarehouseCode
                      ).map((loc) => (
                        <span
                          key={loc.id}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold text-slate-800"
                        >
                          Raf {loc.shelf_code}:{' '}
                          {getShelfStock(scannedProductModal.product.id, loc.id)}{' '}
                          {scannedProductModal.product.unit}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {!scannedProductModal.isQueryMode ? (
                <>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-700">
                      {activeOperation === 'TRANSFER'
                        ? `Kaynak Raf (${activeWarehouseObj?.name || activeWarehouseCode})`
                        : 'İşlem Yapılacak Raf'}
                    </label>
                    <select
                      value={modalSourceLocationId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setModalSourceLocationId(nextId);
                        setModalError('');
                        if (activeOperation === 'SAYIM') {
                          setModalQuantity(
                            String(getShelfStock(scannedProductModal.product.id, nextId))
                          );
                        }
                      }}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold bg-white"
                    >
                      {getTwoShelfOptionsInWarehouse(
                        scannedProductModal.product,
                        activeWarehouseCode
                      ).map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          Raf {loc.shelf_code} ({getShelfStock(scannedProductModal.product.id, loc.id)}{' '}
                          {scannedProductModal.product.unit})
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeOperation === 'TRANSFER' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-slate-700">
                          Hedef Depo
                        </label>
                        <select
                          value={modalTargetWarehouse}
                          onChange={(e) => {
                            const nextWh = e.target.value;
                            setModalTargetWarehouse(nextWh);
                            setModalError('');
                            const nextTwo = getTwoShelfOptionsInWarehouse(
                              scannedProductModal.product,
                              nextWh
                            );
                            const prevLoc = locationMap.get(Number(modalTargetLocationId));
                            const matching = prevLoc
                              ? nextTwo.find((l) => l.shelf_code === prevLoc.shelf_code)
                              : null;
                            setModalTargetLocationId(
                              String((matching || nextTwo[0])?.id || '')
                            );
                          }}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs sm:text-sm font-bold bg-white"
                        >
                          {WAREHOUSES.map((w) => (
                            <option key={w.code} value={w.code}>
                              {w.name} ({w.code})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-slate-700">
                          Hedef Raf
                        </label>
                        <select
                          value={modalTargetLocationId}
                          onChange={(e) => {
                            setModalTargetLocationId(e.target.value);
                            setModalError('');
                          }}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs sm:text-sm font-bold bg-white"
                        >
                          {getTwoShelfOptionsInWarehouse(
                            scannedProductModal.product,
                            modalTargetWarehouse
                          ).map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              Raf {loc.shelf_code}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-700">
                      {activeOperation === 'SAYIM'
                        ? `Sayılan Miktar (${scannedProductModal.product.unit})`
                        : `İşlem Miktarı (${scannedProductModal.product.unit})`}
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const minVal = activeOperation === 'SAYIM' ? 0 : 1;
                          const next = Math.max(minVal, (Number(modalQuantity) || 0) - 1);
                          setModalQuantity(String(next));
                          setModalError('');
                        }}
                        className="w-11 h-11 rounded-xl bg-slate-200 hover:bg-slate-300 font-bold text-lg text-slate-900"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={activeOperation === 'SAYIM' ? '0' : '1'}
                        value={modalQuantity}
                        onChange={(e) => {
                          setModalQuantity(e.target.value);
                          setModalError('');
                        }}
                        autoFocus
                        className="flex-1 h-11 rounded-xl border-2 border-blue-500 px-3 text-center text-lg font-bold text-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = (Number(modalQuantity) || 0) + 1;
                          setModalQuantity(String(next));
                          setModalError('');
                        }}
                        className="w-11 h-11 rounded-xl bg-slate-200 hover:bg-slate-300 font-bold text-lg text-slate-900"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {modalError && (
                    <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                      {modalError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setScannedProductModal(null)}
                      className="px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold"
                    >
                      İptal
                    </button>
                    <button
                      type="button"
                      onClick={() => handleConfirmModalAdd(true)}
                      className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm"
                    >
                      Ekle ve Yeni Okut
                    </button>
                    <button
                      type="button"
                      onClick={() => handleConfirmModalAdd(false)}
                      className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm"
                    >
                      Ekle
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setScannedProductModal(null);
                      setScannerTarget('QUERY');
                    }}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold"
                  >
                    Yeni Barkod Okut
                  </button>
                  <button
                    type="button"
                    onClick={() => setScannedProductModal(null)}
                    className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                  >
                    Tabloda Gör
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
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

        {isPersonnel && activeWarehouseObj && (
          <span className="px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-full">
            {activeWarehouseObj.name}
          </span>
        )}
      </div>

      {/* 1. DEPO SEÇİMİ (YALNIZCA SORUMLU) */}
      {isSupervisor && (
        <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">1. İşlem Yapılacak Depoyu Seçin</h2>
            <p className="text-xs text-slate-500">
              Seçtiğiniz deponun rafları ve stok bakiyeleri aşağıda listelenir.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {WAREHOUSES.map((w) => {
              const isSelected = activeWarehouseCode === w.code;
              return (
                <button
                  key={w.code}
                  type="button"
                  onClick={() => {
                    setSelectedWarehouse(w.code);
                    setSelectedItems([]);
                    setScanAlert(null);
                    setFeedback(null);
                  }}
                  className={`p-3.5 rounded-xl border-2 text-left transition ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/70'
                      : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-mono font-bold text-slate-500">{w.code}</div>
                  <div className="font-bold text-sm text-slate-900 mt-0.5">{w.name}</div>
                  <div className="text-[11px] text-slate-500">{w.district}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. İŞLEM TÜRÜ SEÇİMİ */}
      <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200">
        <div className="flex flex-wrap gap-2">
          {OPERATIONS.map((op) => {
            const isActive = activeOperation === op.id;
            return (
              <button
                key={op.id}
                type="button"
                onClick={() => {
                  setActiveOperation(op.id);
                  setSelectedItems([]);
                  setScanAlert(null);
                  setFeedback(null);
                }}
                className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {op.label}
              </button>
            );
          })}
        </div>
      </div>

      {scanAlert && (
        <div className="p-3.5 rounded-xl border border-emerald-400 bg-emerald-50 text-emerald-900 flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold">
          <span>{scanAlert.text}</span>
          <button
            type="button"
            onClick={() => setScanAlert(null)}
            className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-xs font-bold text-emerald-800"
          >
            ✕
          </button>
        </div>
      )}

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

      <div key={activeOperation} className="page-enter">
        {activeOperation === 'SON_HAREKETLER' ? (
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Son Stok Hareketleri ve İptal İşlemleri
                </h3>
                <p className="text-xs text-slate-500">
                  Yanlış depo, raf veya ürün seçimiyle yapılan hareketleri geri alarak raf stoklarını düzeltebilirsiniz.
                </p>
              </div>
              <span className="px-3 py-1 text-xs font-bold bg-purple-100 text-purple-800 rounded-full">
                {visibleRecentTransactions.length} Hareket
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Ürün kodu, adı, raf veya not ara..."
                className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />

              <select
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">Tüm Hareket Türleri</option>
                <option value="GIRIS">Stok Girişi</option>
                <option value="CIKIS">Stok Çıkışı</option>
                <option value="TRANSFER">Transfer</option>
                <option value="SAYIM">Sayım - Düzeltme</option>
                <option value="IPTAL">İptal Kayıtları</option>
              </select>

              {isSupervisor && (
                <button
                  type="button"
                  onClick={() => setTxAllWarehouses((prev) => !prev)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold border transition ${
                    txAllWarehouses
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {txAllWarehouses ? 'Tüm Depolar: Açık' : `Sadece ${activeWarehouseCode}`}
                </button>
              )}
            </div>

            {dataLoading ? (
              <div className="py-8 text-center text-xs text-slate-500">Hareketler yükleniyor...</div>
            ) : visibleRecentTransactions.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Filtreye uygun stok hareketi bulunamadı.
              </div>
            ) : (
              <div className="space-y-2.5">
                {visibleRecentTransactions.map((row) => {
                  const typeMeta = TX_TYPE_LABELS[row.txType] || {
                    label: row.txType || 'İşlem',
                    badge: 'bg-slate-100 text-slate-700',
                  };
                  const cleanNote = String(row.note || '')
                    .replace(/\s*•?\s*\[İPTAL EDİLDİ\]/g, '')
                    .trim();

                  return (
                    <div
                      key={row.id}
                      className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                        row.isCancelled
                          ? 'bg-slate-50 border-slate-200 opacity-75'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2.5 py-0.5 text-[11px] font-bold rounded-full ${typeMeta.badge}`}
                          >
                            {typeMeta.label}
                          </span>
                          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                            {row.product?.sku}
                          </span>
                          <span className="font-bold text-sm text-slate-900">
                            {row.product?.name}
                          </span>
                          <span className="px-2 py-0.5 text-xs font-bold bg-slate-100 text-slate-800 rounded">
                            {row.quantity} {row.product?.unit}
                          </span>
                          {row.isCancelled && (
                            <span className="px-2 py-0.5 text-[11px] font-bold bg-red-100 text-red-800 rounded-full">
                              İptal Edildi
                            </span>
                          )}
                        </div>

                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          {row.srcLoc && (
                            <span>
                              {row.txType === 'TRANSFER' ? 'Kaynak: ' : 'Depo / Raf: '}
                              <strong>
                                {row.srcLoc.warehouse_code} • Raf {row.srcLoc.shelf_code}
                              </strong>
                            </span>
                          )}
                          {row.tgtLoc && row.txType !== 'SAYIM' && (
                            <span>
                              {row.txType === 'TRANSFER' ? 'Hedef: ' : 'Depo / Raf: '}
                              <strong>
                                {row.tgtLoc.warehouse_code} • Raf {row.tgtLoc.shelf_code}
                              </strong>
                            </span>
                          )}
                          {row.created_at && (
                            <span className="text-slate-400">
                              {new Date(row.created_at).toLocaleString('tr-TR')}
                            </span>
                          )}
                        </div>

                        {cleanNote && (
                          <div className="text-[11px] text-slate-500">Not: {cleanNote}</div>
                        )}
                      </div>

                      {!row.isReversalRecord && (
                        <div>
                          {row.isCancelled ? (
                            <span className="px-3 py-1.5 rounded-lg bg-slate-200 text-slate-600 text-xs font-bold">
                              Geri Alındı
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setCancelTxModal({
                                  tx: row,
                                  product: row.product,
                                  srcLoc: row.srcLoc,
                                  tgtLoc: row.tgtLoc,
                                  txType: row.txType,
                                  qty: Number(row.quantity || 0),
                                })
                              }
                              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm transition"
                            >
                              Hareketi İptal Et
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
        ) : activeOperation === 'SORGULA' ? (
          <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Stok Sorgulama {activeWarehouseObj ? `• ${activeWarehouseObj.name}` : ''}
                </h3>
                <p className="text-xs text-slate-500">
                  Raf bazlı mevcut ürün miktarlarını inceleyin veya barkod okutarak hızlı arama yapın.
                </p>
              </div>
              <span className="px-3 py-1 text-xs font-bold bg-slate-100 text-slate-700 rounded-full">
                {queryStockRows.length} Kayıt
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2 flex gap-2">
                <input
                  type="text"
                  value={querySearch}
                  onChange={(e) => setQuerySearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const exact = findProductByCode(querySearch);
                      if (exact) {
                        setQuerySearch(exact.sku);
                      }
                    }
                  }}
                  placeholder="Ürün kodu, barkod, adı, marka veya raf ara..."
                  className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setScannerTarget('QUERY')}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap shadow-sm transition"
                >
                  Barkod Okut
                </button>
              </div>

              <select
                value={queryShelfFilter}
                onChange={(e) => setQueryShelfFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">Tüm Raflar</option>
                {activeWarehouseLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    Raf: {loc.shelf_code}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setQueryOnlyCritical((prev) => !prev)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold border transition ${
                  queryOnlyCritical
                    ? 'bg-red-600 text-white border-red-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {queryOnlyCritical ? 'Kritik Stok: Açık' : 'Sadece Kritik Stoklar'}
              </button>
            </div>

            {dataLoading ? (
              <div className="py-8 text-center text-xs text-slate-500">Stok verileri yükleniyor...</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2.5 px-3">Raf</th>
                      <th className="py-2.5 px-3">Ürün Kodu</th>
                      <th className="py-2.5 px-3">Ürün Adı</th>
                      <th className="py-2.5 px-3">Kategori</th>
                      <th className="py-2.5 px-3 text-right">Raf Stoğu</th>
                      <th className="py-2.5 px-3 text-right">Kritik Eşik</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {queryStockRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-4">
                          {similarQueryProducts.length > 0 ? (
                            <SimilarProductsBox
                              query={querySearch}
                              similarItems={similarQueryProducts}
                              onSelect={(prod) => setQuerySearch(prod.sku)}
                              actionLabel="Bu Ürünü Göster"
                              renderMeta={(prod) => (
                                <>
                                  {prod.brand} • Depo Toplam Stoğu:{' '}
                                  <strong>
                                    {warehouseTotalStockMap.get(prod.id) ?? 0} {prod.unit}
                                  </strong>
                                </>
                              )}
                            />
                          ) : (
                            <div className="py-4 text-center text-xs text-slate-500">
                              Filtreye uygun stok kaydı bulunamadı.
                            </div>
                          )}
                        </td>
                      </tr>
                    ) : (
                      queryStockRows.map((row) => {
                        const totalInWh = warehouseTotalStockMap.get(row.product_id) ?? 0;
                        const isCrit = totalInWh <= row.product.min_stock_level;
                        return (
                          <tr
                            key={`${row.location_id}-${row.product_id}`}
                            className={isCrit ? 'bg-red-50/50' : 'hover:bg-slate-50'}
                          >
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-800">
                              {row.location?.shelf_code}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                              {row.product?.sku}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900">
                              {row.product?.name}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">{row.product?.category}</td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                              {row.quantity} {row.product?.unit}
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-500">
                              {row.product?.min_stock_level} {row.product?.unit}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleExecuteOperation} className="space-y-5">
            {/* 3. ÜRÜN SEÇİMİ VE HER ÜRÜN İÇİN AYRI RAF BİLGİLERİ */}
            <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {OPERATIONS.find((o) => o.id === activeOperation)?.label} • Ürün Seçimi
                  </h3>
                  <p className="text-xs text-slate-500">
                    İşlem yapılacak ürünleri seçin veya barkod okutun; ardından her ürün için kendi normal rafı ve ilgili K bloğu rafı arasından seçim yapın.
                  </p>
                </div>
                {selectedItems.length > 0 && (
                  <span className="px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-full">
                    {selectedItems.length} Ürün Seçildi
                  </span>
                )}
              </div>

              {selectedItems.length > 0 && (
                <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 space-y-3">
                  <div className="text-xs font-bold uppercase text-blue-900">
                    Seçilen Ürünler ve Raf Bilgileri ({selectedItems.length} Kalem)
                  </div>

                  {selectedItems.map((item) => {
                    const prod = productMap.get(item.productId);
                    if (!prod) return null;

                    const twoSourceShelves = getTwoShelfOptionsInWarehouse(
                      prod,
                      activeWarehouseCode
                    );
                    const twoTargetShelves =
                      activeOperation === 'TRANSFER'
                        ? getTwoShelfOptionsInWarehouse(
                            prod,
                            item.targetWarehouse || activeWarehouseCode
                          )
                        : [];

                    const normalShelf = Array.from(
                      getProductNormalShelfCodes(prod, stocks, locations)
                    ).join(', ');
                    const selectedSrcShelfQty = getShelfStock(
                      prod.id,
                      item.sourceLocationId
                    );

                    return (
                      <div
                        key={prod.id}
                        className="p-4 rounded-xl bg-white border border-slate-200 space-y-3 shadow-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-900 text-white rounded">
                                {prod.sku}
                              </span>
                              <span className="font-bold text-sm text-slate-900">{prod.name}</span>
                              {normalShelf && (
                                <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                  Raf: {normalShelf}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 mt-1">
                              {activeOperation === 'TRANSFER'
                                ? 'Kaynak Raf Stoğu: '
                                : 'Seçili Raf Stoğu: '}
                              <strong className="text-slate-800">
                                {selectedSrcShelfQty} {prod.unit}
                              </strong>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveProduct(prod.id)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg"
                          >
                            Kaldır ✕
                          </button>
                        </div>

                        <div
                          className={`grid grid-cols-1 gap-3 pt-2 border-t border-slate-100 ${
                            activeOperation === 'TRANSFER'
                              ? 'sm:grid-cols-4'
                              : 'sm:grid-cols-2'
                          }`}
                        >
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              {activeOperation === 'TRANSFER'
                                ? `Kaynak Raf (${activeWarehouseObj?.name || activeWarehouseCode})`
                                : 'İşlem Yapılacak Raf'}
                            </label>
                            <select
                              required
                              value={item.sourceLocationId}
                              onChange={(e) =>
                                handleItemSourceShelfChange(prod.id, e.target.value)
                              }
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm font-bold bg-white text-slate-900 focus:border-blue-600 focus:outline-none"
                            >
                              {twoSourceShelves.map((loc) => (
                                <option key={loc.id} value={loc.id}>
                                  Raf {loc.shelf_code}
                                </option>
                              ))}
                            </select>
                          </div>

                          {activeOperation === 'TRANSFER' && (
                            <>
                              <div>
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                  Hedef Depo
                                </label>
                                <select
                                  value={item.targetWarehouse || activeWarehouseCode}
                                  onChange={(e) =>
                                    handleItemTargetWarehouseChange(
                                      prod.id,
                                      e.target.value
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm font-bold bg-white text-slate-900 focus:border-blue-600 focus:outline-none"
                                >
                                  {WAREHOUSES.map((w) => (
                                    <option key={w.code} value={w.code}>
                                      {w.name} ({w.code})
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className="block text-xs font-semibold text-slate-700 mb-1">
                                  Hedef Raf
                                </label>
                                <select
                                  required
                                  value={item.targetLocationId}
                                  onChange={(e) =>
                                    handleItemTargetShelfChange(prod.id, e.target.value)
                                  }
                                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm font-bold bg-white text-slate-900 focus:border-blue-600 focus:outline-none"
                                >
                                  {twoTargetShelves.map((loc) => (
                                    <option key={loc.id} value={loc.id}>
                                      Raf {loc.shelf_code}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </>
                          )}

                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              {activeOperation === 'SAYIM'
                                ? `Sayılan Miktar (${prod.unit})`
                                : `Miktar (${prod.unit})`}
                            </label>
                            <input
                              type="number"
                              min={activeOperation === 'SAYIM' ? '0' : '1'}
                              required
                              value={item.quantity}
                              onChange={(e) =>
                                handleQuantityChange(prod.id, e.target.value)
                              }
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-right text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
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
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const exact = findProductByCode(productSearch);
                        if (exact) {
                          applyScannedCode(exact.sku, 'OPERATION');
                        }
                      }
                    }}
                    placeholder="Ürün kodu (KHV001), barkod, ürün adı veya marka ara..."
                    className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerTarget('OPERATION')}
                    className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold whitespace-nowrap shadow-sm transition"
                  >
                    Barkod Okut
                  </button>
                </div>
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
                          const normalShelf = Array.from(
                            getProductNormalShelfCodes(prod, stocks, locations)
                          ).join(', ');
                          const kCode = getCategoryQuarantineShelfCode(prod.category);
                          return (
                            <>
                              {prod.brand} • {prod.category} • Raf:{' '}
                              <strong>{normalShelf || '-'}</strong>
                              {kCode ? ` • K Bloğu: ${kCode}` : ''} • Depo Toplam:{' '}
                              <strong>
                                {warehouseTotalStockMap.get(prod.id) ?? 0} {prod.unit}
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
                    const normalShelf = Array.from(
                      getProductNormalShelfCodes(prod, stocks, locations)
                    ).join(', ');
                    const kCode = getCategoryQuarantineShelfCode(prod.category);
                    const totalWhQty = warehouseTotalStockMap.get(prod.id) ?? 0;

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
                            {normalShelf && (
                              <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                Raf: {normalShelf}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {prod.brand} • {prod.category}
                            {kCode ? ` • K Bloğu: ${kCode}` : ''} • Depo Toplam:{' '}
                            <strong>
                              {totalWhQty} {prod.unit}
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

            {/* 4. İŞLEM NOTU */}
            <div className="bg-white rounded-xl p-5 shadow-sm border border-slate-200 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                İşlem Notu / Açıklama (İsteğe Bağlı)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Örn: İrsaliye no, depo transferi veya sayım açıklaması"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold py-3.5 rounded-xl shadow-sm transition"
            >
              {submitting
                ? 'İşlem Uygulanıyor...'
                : `${OPERATIONS.find((o) => o.id === activeOperation)?.label} İşlemini Kaydet`}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}