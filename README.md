# Atlas Depo Takip — Mobil Depo ve Stok Takip Sistemi

Pamukkale Üniversitesi Endüstri Mühendisliği Bölümü **CENG 409 – Sistem Analizi ve Tasarımı (2026–2027)** dönem projesi kapsamında geliştirilen, mobil ve masaüstü uyumlu depo ve stok yönetim uygulaması.

## Bağlantılar

- **Canlı uygulama (Vercel):** https://atlas-depo.vercel.app
- **GitHub deposu:** https://github.com/arda-kamsiz/atlas-depo

## Test Hesapları

| Rol | E-posta | Yetki |
| --- | --- | --- |
| Sistem Yöneticisi | `yonetici@atlasdepo.com` | Tüm depolar, raporlar, personel ve barkod modülü |
| Depo Sorumlusu | `sorumlu@atlasdepo.com` | Tüm depolar, raporlar, sipariş onayı |
| Pamukkale Personeli | `personel1@atlasdepo.com` | Yalnızca DEPO-1 |
| Merkezefendi Personeli | `personel2@atlasdepo.com` | Yalnızca DEPO-2 |
| Acıpayam Personeli | `personel3@atlasdepo.com` | Yalnızca DEPO-3 |

Şifreler güvenlik nedeniyle bu depoda tutulmaz; öğretim elemanına ayrıca iletilir. Hesaplar ve veriler sentetiktir.

## Kullanılan Teknolojiler

- **Ön yüz:** Next.js (App Router), React, Tailwind CSS
- **Veritabanı ve kimlik doğrulama:** Supabase (PostgreSQL, Auth, Realtime, Row Level Security)
- **Barkod:** barcode-detector, html5-qrcode, JsBarcode (Code-128)
- **Sürüm yönetimi ve yayın:** GitHub, Vercel

## Temel Özellikler

- Tekli/çoklu ürünle stok girişi, çıkışı, raf ve depo transferi, sayım-düzeltme
- `execute_stock_movement` RPC fonksiyonu ve `idempotency_key` ile mükerrer kayıt önleme
- Personelin başlattığı depolar arası transferde hedef depo personeli onayı
- Yetersiz stokta işlem engeli, sorumluya bildirim ve tedarik siparişine aktarma
- Hareket iptali, kritik stok, sayım farkı ve kullanıcı bazlı işlem raporları
- Her ayın 15'i ve son günü sayım hatırlatması

## Yerel Kurulum ve Çalıştırma

Gereksinim: Node.js 20.9 veya üzeri ve bir Supabase projesi.

1. Depoyu klonlayın ve bağımlılıkları kurun:

   ```bash
   git clone https://github.com/arda-kamsiz/atlas-depo.git
   cd atlas-depo
   npm install
   ```

2. Proje kökünde `.env.local` dosyası oluşturun:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://PROJE-ADI.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=YAYINLANABILIR-ANAHTAR
   ```

3. Uygulamayı başlatın ve http://localhost:3000 adresini açın:

   ```bash
   npm run dev
   ```

## Güvenlik

- İstemcide yalnızca yayınlanabilir Supabase anahtarı kullanılır; `service_role` anahtarı kodda ve depoda bulunmaz.
- `.env*` dosyaları `.gitignore` kapsamındadır.
