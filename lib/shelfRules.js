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

// Ürünün kendi normal raf kodlarını (ör. A1, B2) belirle
export function getProductOwnShelfCodes(product, stocks = [], allLocations = []) {
  const codes = new Set();
  if (!product) return codes;

  // 1. Ürün tablosunda doğrudan tanımlı raf alanı varsa ekle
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

  // 2. Tüm depolardaki K-bloğu dışındaki stok kayıtlarından ürünün kendi rafını tespit et
  if (codes.size === 0 && stocks.length > 0 && allLocations.length > 0) {
    const locMap = new Map(allLocations.map((l) => [l.id, l]));
    stocks.forEach((s) => {
      if (s.product_id !== product.id) return;
      const loc = locMap.get(s.location_id);
      const shelfCode = String(loc?.shelf_code || '').trim().toUpperCase();
      if (shelfCode && !shelfCode.startsWith('K')) {
        codes.add(shelfCode);
      }
    });
  }

  return codes;
}

// Bir ürün için ilgili depodaki izin verilen raf kodları kümesi
export function getAllowedShelfCodeSetForProduct(
  product,
  { operation = 'GIRIS', stocks = [], allLocations = [] } = {}
) {
  const ownCodes = getProductOwnShelfCodes(product, stocks, allLocations);
  const kCode = getCategoryQuarantineShelfCode(product?.category);
  const allowed = new Set(ownCodes);

  // Giriş işlemi sadece ürünün kendi normal rafına yapılır; diğer işlemlerde kendi K-bloğu da dahildir
  if (operation !== 'GIRIS' && kCode) {
    allowed.add(kCode);
  }

  return allowed;
}

// Seçili ürün(ler) için KAYNAK raf seçeneklerini filtrele
export function filterAllowedSourceLocations({
  operation = 'GIRIS',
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
      const ownCodes = getProductOwnShelfCodes(prod, stocks, allLocations);
      // Henüz hiçbir depoda rafı tanımlanmamış yeni ürünse ilk girişte normal raflara izin ver
      if (ownCodes.size === 0 && operation === 'GIRIS') {
        return !shelfCode.startsWith('K');
      }
      const allowedSet = getAllowedShelfCodeSetForProduct(prod, {
        operation,
        stocks,
        allLocations,
      });
      return allowedSet.has(shelfCode);
    });
  });
}

// Seçili ürün(ler) için TRANSFER HEDEF raf seçeneklerini filtrele
export function filterAllowedTargetLocations({
  selectedProducts = [],
  sourceWarehouseCode,
  sourceLocation,
  targetWarehouseCode,
  targetWarehouseLocations = [],
  stocks = [],
  allLocations = [],
}) {
  const srcId = sourceLocation ? String(sourceLocation.id) : '';
  const srcCode = String(sourceLocation?.shelf_code || '').trim().toUpperCase();
  const isSameWarehouse = sourceWarehouseCode === targetWarehouseCode;

  if (!selectedProducts || selectedProducts.length === 0) {
    return targetWarehouseLocations.filter((loc) => String(loc.id) !== srcId);
  }

  return targetWarehouseLocations.filter((loc) => {
    if (String(loc.id) === srcId) return false;
    const tgtCode = String(loc.shelf_code || '').trim().toUpperCase();

    return selectedProducts.every((prod) => {
      const ownCodes = getProductOwnShelfCodes(prod, stocks, allLocations);
      const kCode = getCategoryQuarantineShelfCode(prod.category);

      if (isSameWarehouse) {
        // Depo içi transfer: kendi rafından sadece kendi K-bloğuna, K-bloğundan sadece kendi rafına
        if (srcCode.startsWith('K')) {
          return ownCodes.has(tgtCode);
        }
        return Boolean(kCode) && tgtCode === kCode;
      }

      // Depolar arası transfer: hedef depoda sadece kendi raf kodu veya kendi K-bloğu
      return ownCodes.has(tgtCode) || (Boolean(kCode) && tgtCode === kCode);
    });
  });
}

// Sipariş tamamlandığında ürünün depodaki kendi hedef rafını bul
export function findTargetLocationForProduct({
  product,
  warehouseCode,
  allLocations = [],
  stocks = [],
}) {
  const whLocations = allLocations
    .filter((l) => l.warehouse_code === warehouseCode)
    .sort((a, b) => (a.shelf_code || '').localeCompare(b.shelf_code || ''));

  const ownCodes = getProductOwnShelfCodes(product, stocks, allLocations);

  if (ownCodes.size > 0) {
    const exactShelf = whLocations.find((l) =>
      ownCodes.has(String(l.shelf_code || '').trim().toUpperCase())
    );
    if (exactShelf) return exactShelf;
  }

  return (
    whLocations.find((l) => !(l.shelf_code || '').startsWith('K')) ||
    whLocations[0] ||
    null
  );
}

// İşlem kaydı öncesi son doğrulama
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
  const ownCodes = getProductOwnShelfCodes(product, stocks, allLocations);
  const kCode = getCategoryQuarantineShelfCode(product.category);

  if (ownCodes.size > 0) {
    const allowedSrc = getAllowedShelfCodeSetForProduct(product, {
      operation,
      stocks,
      allLocations,
    });
    if (!allowedSrc.has(srcCode)) {
      return {
        valid: false,
        message: `[${product.sku}] ${product.name} yalnızca kendi rafında (${Array.from(
          ownCodes
        ).join(', ')}) işlem görebilir; ${srcCode} rafı bu ürüne ait değil.`,
      };
    }
  }

  if (operation === 'TRANSFER') {
    if (!targetLocation) {
      return { valid: false, message: 'Hedef raf seçilmedi.' };
    }
    const tgtCode = String(targetLocation.shelf_code || '').trim().toUpperCase();
    const isSameWh = sourceLocation.warehouse_code === targetLocation.warehouse_code;

    if (ownCodes.size > 0) {
      const validTarget = isSameWh
        ? srcCode.startsWith('K')
          ? ownCodes.has(tgtCode)
          : Boolean(kCode) && tgtCode === kCode
        : ownCodes.has(tgtCode) || (Boolean(kCode) && tgtCode === kCode);

      if (!validTarget) {
        return {
          valid: false,
          message: `[${product.sku}] ${product.name} hedef olarak ${tgtCode} rafına aktarılamaz. İzin verilen raflar: ${[
            ...ownCodes,
            ...(kCode ? [kCode] : []),
          ].join(', ')}.`,
        };
      }
    }
  }

  return { valid: true };
}