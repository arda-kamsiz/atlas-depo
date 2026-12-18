# Atlas Depo Takip — Mobil Depo ve Stok Takip Sistemi

Pamukkale Üniversitesi Endüstri Mühendisliği Bölümü **CENG 409 – Sistem Analizi ve Tasarımı (2026–2027)** dönem projesi kapsamında geliştirilen, mobil ve masaüstü uyumlu depo ve stok yönetim uygulaması.

## Canlı Uygulama ve Depo

- **Canlı Uygulama (Vercel):** https://atlas-depo.vercel.app/
- **GitHub Deposu:** https://github.com/arda-kamsiz/atlas-depo

## Kullanılan Teknolojiler

- **Ön Yüz:** Next.js (App Router), React, Tailwind CSS
- **Veritabanı, Kimlik Doğrulama ve Canlı Bildirim:** Supabase (PostgreSQL, Auth, Realtime, Row Level Security)
- **Sürüm Yönetimi ve Yayın:** GitHub, Vercel

## Depo Yapısı ve Kullanıcı Rolleri

Sistem **Pamukkale (`DEPO-1`)**, **Merkezefendi (`DEPO-2`)** ve **Acıpayam (`DEPO-3`)** olmak üzere üç depo ve üç rol üzerinden çalışır:

- **Depo Personeli (`personel`):** Yalnızca atandığı depoda stok girişi, çıkışı, raf/depo transferi, sayım-düzeltme, stok sorgulama, son hareket görüntüleme/iptal ve tedarik siparişi talebi oluşturur.
- **Depo Sorumlusu (`sorumlu`):** Tüm depoları yönetir; yetersiz stok bildirimlerini, tedarik siparişi onaylarını ve raporları (stok hareketleri, kritik stoklar, sayım farkları, kullanıcı geçmişi) inceler.
- **Sistem Yöneticisi (`yonetici`):** Depo sorumlusu yetkilerine ek olarak personel ekleme/çıkarma ve Code-128 barkod etiketi üretme işlemlerini yürütür.

## Temel Özellikler

- **Atomik ve Idempotent Stok Hareketleri:** `execute_stock_movement` PostgreSQL RPC fonksiyonu ve `idempotency_key` ile mükerrer stok kaydı önleme
- **Depolar Arası Transfer Onayı:** Personelin farklı depoya başlattığı transferlerde hedef depo personeline bildirim ve Onayla/İptal Et akışı (sorumlu/yöneticiye gönderilmez)
- **Yetersiz Stok ve Tedarik Bildirimi:** Mevcut stoktan fazla çıkış denemesinde işlem engeli, sorumluya uyarı ve tedarik siparişine aktarma; "Stok Güncellendi" bildiriminin yalnızca tedarik siparişi tamamlandığında iletilmesi
- **Barkod Desteği:** Ürün arama, benzer ürün önerisi, kamera ile barkod okutma ve Code-128 etiket üretimi
- **Periyodik Sayım Hatırlatması:** Her ayın 15'i ve son günü kullanıcı girişinde otomatik tek seferlik hatırlatma ve doğrudan Sayım - Düzeltme ekranına yönlendirme

## Yerel Kurulum ve Çalıştırma

1. Depoyu klonlayın ve proje klasörüne girin:
   ```bash
   git clone [https://github.com/arda-kamsiz/atlas-depo.git](https://github.com/arda-kamsiz/atlas-depo.git)
   cd atlas-depo