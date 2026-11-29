// Türkçe karakterleri ve büyük/küçük harf farklarını normalize et
export function normalizeTurkish(text) {
    return String(text || '')
      .replace(/İ/g, 'i')
      .replace(/I/g, 'i')
      .replace(/ı/g, 'i')
      .replace(/Ş/g, 's')
      .replace(/ş/g, 's')
      .replace(/Ğ/g, 'g')
      .replace(/ğ/g, 'g')
      .replace(/Ü/g, 'u')
      .replace(/ü/g, 'u')
      .replace(/Ö/g, 'o')
      .replace(/ö/g, 'o')
      .replace(/Ç/g, 'c')
      .replace(/ç/g, 'c')
      .toLowerCase()
      .trim();
  }
  
  // Standart birebir / kısmi arama eşleşmesi (SKU, Barkod, Ürün Adı, Marka)
  export function matchesProductQuery(rawQuery, product) {
    const q = normalizeTurkish(rawQuery);
    if (!q) return true;
    if (!product) return false;
  
    return (
      normalizeTurkish(product.sku).includes(q) ||
      (product.barcode && normalizeTurkish(product.barcode).includes(q)) ||
      normalizeTurkish(product.name).includes(q) ||
      normalizeTurkish(product.brand).includes(q)
    );
  }
  
  // İki metin arasındaki Levenshtein düzenleme mesafesi
  export function levenshteinDistance(a, b) {
    const s = a || '';
    const t = b || '';
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;
  
    const dp = Array.from({ length: s.length + 1 }, (_, i) => i);
  
    for (let j = 1; j <= t.length; j += 1) {
      let prev = dp[0];
      dp[0] = j;
      for (let i = 1; i <= s.length; i += 1) {
        const temp = dp[i];
        const cost = s[i - 1] === t[j - 1] ? 0 : 1;
        dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + cost);
        prev = temp;
      }
    }
  
    return dp[s.length];
  }
  
  export function levenshteinSimilarity(a, b) {
    if (!a || !b) return 0;
    const maxLen = Math.max(a.length, b.length);
    if (maxLen === 0) return 1;
    return 1 - levenshteinDistance(a, b) / maxLen;
  }
  
  // İkili karakter çifti (Bigram) benzerliği
  export function bigramSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return a[0] === b[0] ? 0.5 : 0;
  
    const bigramsA = new Map();
    for (let i = 0; i < a.length - 1; i += 1) {
      const bg = a.slice(i, i + 2);
      bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
    }
  
    let intersection = 0;
    for (let i = 0; i < b.length - 1; i += 1) {
      const bg = b.slice(i, i + 2);
      const count = bigramsA.get(bg) || 0;
      if (count > 0) {
        intersection += 1;
        bigramsA.set(bg, count - 1);
      }
    }
  
    return (2 * intersection) / (a.length - 1 + (b.length - 1));
  }
  
  // Harf ve sayı tabanlı ürün benzerlik puanı (0.0 - 1.0)
  export function computeProductSimilarity(rawQuery, product) {
    const q = normalizeTurkish(rawQuery);
    if (!q || q.length < 2 || !product) return { score: 0, reason: '' };
  
    const sku = normalizeTurkish(product.sku);
    const barcode = normalizeTurkish(product.barcode);
    const name = normalizeTurkish(product.name);
    const brand = normalizeTurkish(product.brand);
  
    let bestCodeScore = 0;
    let bestNameScore = 0;
  
    // 1. SKU ve Barkod doğrudan karakter benzerliği
    if (sku) {
      bestCodeScore = Math.max(
        bestCodeScore,
        levenshteinSimilarity(q, sku),
        bigramSimilarity(q, sku)
      );
    }
    if (barcode) {
      bestCodeScore = Math.max(bestCodeScore, levenshteinSimilarity(q, barcode));
    }
  
    // 2. Harf ve sayı bloklarını ayrı değerlendir (örn. KHW002 <-> KHV001)
    const qLetters = q.replace(/[^a-z]/g, '');
    const qDigits = q.replace(/[^0-9]/g, '');
    const skuLetters = sku.replace(/[^a-z]/g, '');
    const skuDigits = sku.replace(/[^0-9]/g, '');
  
    if (qLetters && skuLetters) {
      const letterSim = levenshteinSimilarity(qLetters, skuLetters);
      if (qDigits && skuDigits) {
        const rawDigitSim = levenshteinSimilarity(qDigits, skuDigits);
        const trimmedDigitSim = levenshteinSimilarity(
          String(Number(qDigits)),
          String(Number(skuDigits))
        );
        const digitSim = Math.max(rawDigitSim, trimmedDigitSim);
        bestCodeScore = Math.max(bestCodeScore, letterSim * 0.55 + digitSim * 0.45);
      } else if (!qDigits) {
        bestCodeScore = Math.max(bestCodeScore, letterSim * 0.85);
      }
    } else if (qDigits && !qLetters) {
      const nameDigits = name.replace(/[^0-9]/g, '');
      if (skuDigits) {
        bestCodeScore = Math.max(
          bestCodeScore,
          levenshteinSimilarity(qDigits, skuDigits),
          levenshteinSimilarity(String(Number(qDigits)), String(Number(skuDigits)))
        );
      }
      if (nameDigits) {
        bestNameScore = Math.max(bestNameScore, levenshteinSimilarity(qDigits, nameDigits));
      }
    }
  
    // 3. Ürün adı ve marka kelime bazlı benzerlik
    const queryTokens = q.split(/\s+/).filter(Boolean);
    const targetTokens = `${name} ${brand}`.split(/\s+/).filter(Boolean);
  
    bestNameScore = Math.max(
      bestNameScore,
      levenshteinSimilarity(q, name),
      bigramSimilarity(q, name)
    );
  
    for (const qt of queryTokens) {
      if (qt.length < 2) continue;
      for (const tt of targetTokens) {
        const tokenSim = Math.max(
          levenshteinSimilarity(qt, tt),
          bigramSimilarity(qt, tt)
        );
        bestNameScore = Math.max(bestNameScore, tokenSim);
      }
    }
  
    if (bestCodeScore >= bestNameScore) {
      return { score: bestCodeScore, reason: 'Kod Benzerliği' };
    }
    return { score: bestNameScore, reason: 'Ad / Marka Benzerliği' };
  }
  
  // Ürün listesi içinden eşik değer üzerindeki en benzer ürünleri döndür
  export function findSimilarProducts(rawQuery, products = [], { minScore = 0.42, limit = 5 } = {}) {
    const q = String(rawQuery || '').trim();
    if (q.length < 2) return [];
  
    return products
      .map((prod) => {
        const { score, reason } = computeProductSimilarity(q, prod);
        return { product: prod, score, reason };
      })
      .filter((item) => item.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }