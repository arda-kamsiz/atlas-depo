import { normalizeTurkish } from '@/lib/productSimilarity';

// Kategori bazlı karantina / bozuk ürün raf eşleşmesi (K1 - K6)
export function getCategoryQuarantineShelfCode(category) {
  const cat = normalizeTurkish(category);
  if (!cat) return null;

  if (cat.includes('kahve')) return 'K1';
  if (cat.includes('cay')) return 'K2';
  if (cat.includes('surup') || cat.includes('sos')) return 'K3';
  if (cat.includes('sut')) return 'K4';
  if (cat.includes('soft') || cat.includes('icecek')) return 'K5';
  if (cat.includes('ambalaj')) return 'K6';

  return null;
}

// Ürünün normal raf kodunu (ör. A1, F2) tespit et (0 stoklu eski satırları hariç tutar)
export function getProductNormalShelfCodes(product, stocks = [], allLocations = []) {
  const codes = new Set();
  if (!product) return codes;

  const explicit =
    product.shelf_code ||
    product.default_shelf ||
    product.assigned_shelf ||
    product.location_code;

  if (explicit) {
    const clean = String(explicit).trim().toUpperCase();
    if (clean && !clean.startsWith('K')) {
      codes.add(clean);
    }
  }

  if (codes.size === 0 && stocks.length > 0 && allLocations.length > 0) {
    const locMap = new Map(allLocations.map((l) => [l.id, l]));
    const productStocks = stocks.filter((s) => s.product_id === product.id);
    const positiveStocks = productStocks.filter((s) => Number(s.quantity || 0) > 0);
    const sourceRows = positiveStocks.length > 0 ? positiveStocks : productStocks;

    sourceRows.forEach((s) => {
      const loc = locMap.get(s.location_id);
      const shelfCode = String(loc?.shelf_code || '').trim().toUpperCase();
      if (shelfCode && !shelfCode.startsWith('K')) {
        codes.add(shelfCode);
      }
    });
  }

  return codes;
}

// Ürün için geçerli olan 2 raf kodu: Normal rafı + ilgili K bloğu rafı
export function getAllowedShelfCodeSetForProduct(
  product,
  { stocks = [], allLocations = [] } = {}
) {
  const normalCodes = getProductNormalShelfCodes(product, stocks, allLocations);
  const kCode = getCategoryQuarantineShelfCode(product?.category);
  const allowed = new Set(normalCodes);

  if (kCode) {
    allowed.add(kCode);
  }

  return allowed;
}

// Belirli bir depoda tek bir ürün için seçilebilecek 2 raf nesnesini döndürür (Normal raf + K bloğu rafı)
export function getAllowedLocationsForProduct({
  product,
  warehouseLocations = [],
  stocks = [],
  allLocations = [],
}) {
  if (!product) return warehouseLocations;

  const normalCodes = getProductNormalShelfCodes(product, stocks, allLocations);
  if (normalCodes.size === 0) return warehouseLocations;

  const allowedSet = getAllowedShelfCodeSetForProduct(product, {
    stocks,
    allLocations,
  });

  return warehouseLocations.filter((loc) =>
    allowedSet.has(String(loc.shelf_code || '').trim().toUpperCase())
  );
}

// Kaynak raf seçenekleri: Her ürün için yalnızca normal rafı ve ilgili K bloğu rafı
export function filterAllowedSourceLocations({
  selectedProducts = [],
  warehouseLocations = [],
  stocks = [],
  allLocations = [],
}) {
  if (!selectedProducts || selectedProducts.length === 0) {
    return warehouseLocations;
  }

  return warehouseLocations.filter((loc) => {
    const shelfCode = String(loc.shelf_code || '').trim().toUpperCase();
    return selectedProducts.every((prod) => {
      const normalCodes = getProductNormalShelfCodes(prod, stocks, allLocations);
      if (normalCodes.size === 0) return true;
      const allowedSet = getAllowedShelfCodeSetForProduct(prod, {
        stocks,
        allLocations,
      });
      return allowedSet.has(shelfCode);
    });
  });
}

// Hedef raf seçenekleri: Sabitleme yapmadan ürünün normal rafını ve ilgili K bloğu rafını birlikte sunar
export function filterAllowedTargetLocations({
  selectedProducts = [],
  targetWarehouseLocations = [],
  stocks = [],
  allLocations = [],
}) {
  if (!selectedProducts || selectedProducts.length === 0) {
    return targetWarehouseLocations;
  }

  return targetWarehouseLocations.filter((loc) => {
    const tgtCode = String(loc.shelf_code || '').trim().toUpperCase();
    return selectedProducts.every((prod) => {
      const normalCodes = getProductNormalShelfCodes(prod, stocks, allLocations);
      if (normalCodes.size === 0) return true;
      const allowedSet = getAllowedShelfCodeSetForProduct(prod, {
        stocks,
        allLocations,
      });
      return allowedSet.has(tgtCode);
    });
  });
}

// Sipariş tamamlandığında seçilen rafı veya ürünün normal rafını bul
export function findTargetLocationForProduct({
  product,
  warehouseCode,
  allLocations = [],
  stocks = [],
  preferredShelfCode = null,
}) {
  const whLocations = allLocations
    .filter((l) => l.warehouse_code === warehouseCode)
    .sort((a, b) => (a.shelf_code || '').localeCompare(b.shelf_code || ''));

  if (preferredShelfCode) {
    const cleanPref = String(preferredShelfCode).trim().toUpperCase();
    const preferredLoc = whLocations.find(
      (l) => String(l.shelf_code || '').trim().toUpperCase() === cleanPref
    );
    if (preferredLoc) return preferredLoc;
  }

  const normalCodes = getProductNormalShelfCodes(product, stocks, allLocations);

  if (normalCodes.size > 0) {
    const exactShelf = whLocations.find((l) =>
      normalCodes.has(String(l.shelf_code || '').trim().toUpperCase())
    );
    if (exactShelf) return exactShelf;
  }

  return (
    whLocations.find((l) => !(l.shelf_code || '').startsWith('K')) ||
    whLocations[0] ||
    null
  );
}

// İşlem kaydı öncesi son raf doğrulaması
export function validateProductShelfAssignment({
  operation,
  product,
  sourceLocation,
  targetLocation,
  stocks = [],
  allLocations = [],
}) {
  if (!product || !sourceLocation) {
    return { valid: false, message: 'Ürün veya raf bilgisi eksik.' };
  }

  const srcCode = String(sourceLocation.shelf_code || '').trim().toUpperCase();
  const normalCodes = getProductNormalShelfCodes(product, stocks, allLocations);
  const allowedSet = getAllowedShelfCodeSetForProduct(product, {
    stocks,
    allLocations,
  });

  if (normalCodes.size > 0 && !allowedSet.has(srcCode)) {
    return {
      valid: false,
      message: `[${product.sku}] ${product.name} için yalnızca ${Array.from(
        allowedSet
      ).join(' veya ')} rafı seçilebilir.`,
    };
  }

  if (operation === 'TRANSFER') {
    if (!targetLocation) {
      return { valid: false, message: 'Hedef raf seçilmedi.' };
    }
    const tgtCode = String(targetLocation.shelf_code || '').trim().toUpperCase();
    if (normalCodes.size > 0 && !allowedSet.has(tgtCode)) {
      return {
        valid: false,
        message: `[${product.sku}] ${product.name} için hedef raf olarak yalnızca ${Array.from(
          allowedSet
        ).join(' veya ')} seçilebilir.`,
      };
    }
  }

  return { valid: true };
}