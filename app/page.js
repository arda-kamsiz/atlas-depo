'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import StockWorkflow from '@/components/StockWorkflow';
import ReportsDashboard from '@/components/ReportsDashboard';
import OrderWorkflow from '@/components/OrderWorkflow';
import PersonnelWorkflow from '@/components/PersonnelWorkflow';
import BarcodeGeneratorWorkflow from '@/components/BarcodeGeneratorWorkflow';

const WAREHOUSE_NAMES = {
  'DEPO-1': 'Pamukkale Depo',
  'DEPO-2': 'Merkezefendi Depo',
  'DEPO-3': 'Acıpayam Depo',
};

function getRoleDisplayName(role) {
  const r = (role || '').toLowerCase();
  if (r === 'yonetici') return 'Yönetici';
  if (r === 'sorumlu') return 'Depo Sorumlusu';
  if (r === 'personel') return 'Depo Personeli';
  return 'Çalışan';
}

export default function AtlasDepoApp() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [authLoading, setAuthLoading] = useState(true);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const [locations, setLocations] = useState([]);
  const [products, setProducts] = useState([]);
  const [stocks, setStocks] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [pendingOrders, setPendingOrders] = useState([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');

  const [activeView, setActiveView] = useState('MENU');
  const [orderStartTab, setOrderStartTab] = useState('MENU');
  const [prefillSupplyOrder, setPrefillSupplyOrder] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session?.user) {
      setActiveView('MENU');
      setOrderStartTab('MENU');
      setPrefillSupplyOrder(null);
      loadAllData(session.user.id);
    } else {
      setProfile(null);
      setProfiles([]);
      setLocations([]);
      setProducts([]);
      setStocks([]);
      setTransactions([]);
      setPendingOrders([]);
      setActiveView('MENU');
      setOrderStartTab('MENU');
      setPrefillSupplyOrder(null);
    }
  }, [session]);

  async function loadAllData(userId) {
    const targetUserId = userId || session?.user?.id;
    if (!targetUserId) return;

    setDataLoading(true);
    setDataError('');

    const [profRes, allProfRes, locRes, prodRes, stockRes, txRes, pendingRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', targetUserId).single(),
      supabase.from('profiles').select('*'),
      supabase.from('locations').select('*').order('warehouse_code').order('shelf_code'),
      supabase.from('products').select('*').order('sku'),
      supabase.from('stocks').select('*'),
      supabase
        .from('stock_transactions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(250),
      supabase
        .from('orders')
        .select('*')
        .eq('status', 'Sorumlu Onayı Bekliyor')
        .order('created_at', { ascending: false }),
    ]);

    const firstError = locRes.error || prodRes.error || stockRes.error || txRes.error;
    if (firstError) {
      setDataError(`Veritabanı okuma hatası: ${firstError.message}`);
    }

    if (profRes.data) setProfile(profRes.data);
    if (allProfRes.data) setProfiles(allProfRes.data);
    if (locRes.data) setLocations(locRes.data);
    if (prodRes.data) setProducts(prodRes.data);
    if (stockRes.data) setStocks(stockRes.data);
    if (txRes.data) setTransactions(txRes.data);
    if (pendingRes.data) setPendingOrders(pendingRes.data);
    setDataLoading(false);
  }

  async function handleLogin(e) {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      setLoginError('Giriş başarısız: E-posta veya şifre hatalı.');
    }
    setLoginLoading(false);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
  }

  function handleNavigateToSupplyOrder(payload) {
    setPrefillSupplyOrder({
      ...payload,
      _ts: Date.now(),
    });
    setOrderStartTab('SIPARIS_VER');
    setActiveView('ORDERS');
  }

  const isManager = profile?.role === 'yonetici';
  const isSupervisor = profile?.role === 'sorumlu';
  const hasFullAccess = isSupervisor || isManager;
  const isPersonnel = profile?.role === 'personel';
  const assignedWarehouse = isPersonnel ? profile?.assigned_warehouse || '' : '';
  const assignedWarehouseName = WAREHOUSE_NAMES[assignedWarehouse] || assignedWarehouse;

  const effectiveProfile = useMemo(() => {
    if (!profile) return null;
    if (hasFullAccess) {
      return { ...profile, role: 'sorumlu' };
    }
    return { ...profile, role: 'personel' };
  }, [profile, hasFullAccess]);

  const scopedLocations = useMemo(() => {
    if (isPersonnel && assignedWarehouse) {
      return locations.filter((l) => l.warehouse_code === assignedWarehouse);
    }
    return locations;
  }, [isPersonnel, assignedWarehouse, locations]);

  const scopedStocks = useMemo(() => {
    if (isPersonnel && assignedWarehouse) {
      const allowedLocIds = new Set(scopedLocations.map((l) => l.id));
      return stocks.filter((s) => allowedLocIds.has(s.location_id));
    }
    return stocks;
  }, [isPersonnel, assignedWarehouse, scopedLocations, stocks]);

  const scopedTransactions = useMemo(() => {
    if (isPersonnel && assignedWarehouse) {
      const allowedLocIds = new Set(scopedLocations.map((l) => l.id));
      return transactions.filter((t) => {
        const srcId = t.source_location_id ?? t.from_location_id;
        const tgtId = t.target_location_id ?? t.to_location_id;
        return allowedLocIds.has(srcId) || allowedLocIds.has(tgtId);
      });
    }
    return transactions;
  }, [isPersonnel, assignedWarehouse, scopedLocations, transactions]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-700 font-medium">
        Sistem yükleniyor...
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900 px-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 sm:p-8">
          <div className="mb-6">
            <span className="inline-block px-3 py-1 text-xs font-semibold bg-blue-100 text-blue-800 rounded-full mb-2">
              CENG 409 • Mobil Depo ve Stok Takip
            </span>
            <h1 className="text-2xl font-bold text-slate-900">Atlas Depo Sistemi</h1>
            <p className="text-sm text-slate-500 mt-1">
              Devam etmek için kullanıcı hesabınızla giriş yapın.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">E-posta Adresi</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@atlasdepo.com"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Şifre</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            {loginError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-2.5 rounded-lg transition"
            >
              {loginLoading ? 'Giriş yapılıyor...' : 'Sisteme Giriş Yap'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 space-y-2">
            <p className="text-xs font-medium text-slate-500">Hızlı Test Hesabı Doldur:</p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setEmail('yonetici@atlasdepo.com');
                  setPassword('Atlas123!');
                }}
                className="text-xs py-2 px-2.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold"
              >
                Sistem Yöneticisi
              </button>

              <button
                type="button"
                onClick={() => {
                  setEmail('sorumlu@atlasdepo.com');
                  setPassword('Atlas123!');
                }}
                className="text-xs py-2 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold"
              >
                Depo Sorumlusu
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setEmail('personel1@atlasdepo.com');
                  setPassword('Atlas123!');
                }}
                className="text-xs py-2 px-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold"
              >
                Pamukkale Pers.
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmail('personel2@atlasdepo.com');
                  setPassword('Atlas123!');
                }}
                className="text-xs py-2 px-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold"
              >
                Merkezefendi Pers.
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmail('personel3@atlasdepo.com');
                  setPassword('Atlas123!');
                }}
                className="text-xs py-2 px-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold"
              >
                Acıpayam Pers.
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 print:bg-white">
      <header className="bg-slate-900 text-white sticky top-0 z-20 shadow print:hidden">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight">Atlas Depo Takip</h1>
            <p className="text-xs text-slate-300">
              {profile?.full_name || session.user.email} •{' '}
              <span className="uppercase font-semibold text-amber-300">
                {getRoleDisplayName(profile?.role)}
              </span>
              {isPersonnel && assignedWarehouse && (
                <span className="ml-2 px-2 py-0.5 text-[11px] font-semibold bg-slate-800 border border-slate-700 rounded text-sky-300">
                  {assignedWarehouseName}
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {hasFullAccess && pendingOrders.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPrefillSupplyOrder(null);
                  setOrderStartTab('SIPARIS_DURUMU');
                  setActiveView('ORDERS');
                }}
                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-purple-600 hover:bg-purple-700 text-white animate-pulse"
              >
                Bildirim: {pendingOrders.length} Onay Bekliyor
              </button>
            )}
            <button
              onClick={() => loadAllData(session.user.id)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700"
            >
              Yenile
            </button>
            <button
              onClick={handleLogout}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700"
            >
              Çıkış Yap
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 print:max-w-none print:p-0">
        {dataError && (
          <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-300 text-sm text-red-800 font-medium print:hidden">
            {dataError}
          </div>
        )}

        {hasFullAccess && activeView === 'MENU' ? (
          <div className="max-w-6xl mx-auto space-y-6 pt-4">
            {pendingOrders.length > 0 && (
              <div className="bg-purple-50 border-2 border-purple-300 rounded-2xl p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 text-xs font-bold bg-purple-700 text-white rounded-full">
                      Yeni Onay Bildirimi
                    </span>
                    <h3 className="text-base font-bold text-purple-950">
                      {pendingOrders.length} Adet Personel Tedarik Siparişi Onayınızı Bekliyor
                    </h3>
                  </div>
                  <p className="text-xs text-purple-800">
                    {pendingOrders
                      .map((o) => `${o.order_code} (${o.warehouse_name} - ${o.party_name})`)
                      .join(' • ')}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPrefillSupplyOrder(null);
                    setOrderStartTab('SIPARIS_DURUMU');
                    setActiveView('ORDERS');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold shadow-sm transition"
                >
                  Onay Ekranını Aç →
                </button>
              </div>
            )}

            <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200">
              <span
                className={`inline-block px-3 py-1 text-xs font-semibold rounded-full mb-2 ${
                  isManager
                    ? 'bg-indigo-100 text-indigo-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isManager ? 'Yönetici Kontrol Paneli' : 'Depo Sorumlusu Kontrol Paneli'}
              </span>
              <h2 className="text-2xl font-bold text-slate-900">Hoş Geldiniz, Ne Yapmak İstersiniz?</h2>
              <p className="text-sm text-slate-500 mt-1">
                Depo operasyonlarını yürütmek için <strong>Depo İşlemleri</strong> bölümünü, stok ve personel analizlerini incelemek için <strong>Raporlar</strong> bölümünü, müşteri ve tedarik siparişleri için <strong>Sipariş İşlemleri</strong> bölümünü
                {isManager ? (
                  <>
                    , çalışan yönetimi için <strong>Personel</strong> ve ürün etiketi üretimi için <strong>Barkod Etiketleri</strong> bölümünü seçin.
                  </>
                ) : (
                  ' seçin.'
                )}
              </p>
            </div>

            <div
              className={`grid grid-cols-1 gap-5 ${
                isManager ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-3'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveView('OPERATIONS')}
                className="text-left bg-white hover:border-blue-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
              >
                <div className="space-y-2">
                  <span className="inline-block px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-lg">
1. Seçenek
                  </span>
                  <h3 className="text-2xl font-bold text-slate-900">Depo İşlemleri</h3>
                  <p className="text-sm text-slate-600">
                    Depo seçimi yapın, tekli veya çoklu ürün seçerek <strong>Stok Girişi, Stok Çıkışı, Depo / Raf Transferi, Sayım-Düzeltme</strong> ve <strong>Stok Sorgulama</strong> işlemlerini uygulayın.
                  </p>
                </div>

                <div className="w-full py-3 text-center rounded-xl bg-blue-600 text-white font-bold text-sm">
                  İşlem Ekranını Aç →
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('REPORTS')}
                className="text-left bg-white hover:border-slate-900 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
              >
                <div className="space-y-2">
                  <span className="inline-block px-3 py-1 text-xs font-bold bg-amber-100 text-amber-800 rounded-lg">
2. Seçenek
                  </span>
                  <h3 className="text-2xl font-bold text-slate-900">Raporlar</h3>
                  <p className="text-sm text-slate-600">
                    <strong>Stok Hareketleri, Kritik Stok Seviyeleri, Sayım Farkları</strong> ve <strong>Kullanıcı Bazlı İşlem Geçmişi</strong> raporlarını filtreleyip inceleyin.
                  </p>
                </div>

                <div className="w-full py-3 text-center rounded-xl bg-slate-900 text-white font-bold text-sm">
                  Raporlar Ekranını Aç →
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPrefillSupplyOrder(null);
                  setOrderStartTab('MENU');
                  setActiveView('ORDERS');
                }}
                className="text-left bg-white hover:border-emerald-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-block px-3 py-1 text-xs font-bold bg-emerald-100 text-emerald-800 rounded-lg">
3. Seçenek
                    </span>
                    {pendingOrders.length > 0 && (
                      <span className="px-2.5 py-0.5 text-xs font-bold bg-purple-700 text-white rounded-full">
                        {pendingOrders.length} Onay Bekliyor
                      </span>
                    )}
                  </div>
                  <h3 className="text-2xl font-bold text-slate-900">Sipariş İşlemleri</h3>
                  <p className="text-sm text-slate-600">
                    Müşterilerden <strong>Sipariş Al</strong>, tedarikçilere <strong>Sipariş Ver</strong> ve aktif siparişlerin <strong>Sipariş Durumu</strong> takibini yönetin.
                  </p>
                </div>

                <div className="w-full py-3 text-center rounded-xl bg-emerald-600 text-white font-bold text-sm">
                  Sipariş Ekranını Aç →
                </div>
              </button>

              {isManager && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveView('PERSONNEL')}
                    className="text-left bg-white hover:border-indigo-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
                  >
                    <div className="space-y-2">
                      <span className="inline-block px-3 py-1 text-xs font-bold bg-indigo-100 text-indigo-800 rounded-lg">
4. Seçenek
                      </span>
                      <h3 className="text-2xl font-bold text-slate-900">Personel</h3>
                      <p className="text-sm text-slate-600">
                        Sisteme <strong>Personel Ekle</strong> (Depo Sorumlusu veya Depo Personeli), görevden ayrılanları <strong>Personel Çıkar</strong> ile kaldır ve <strong>Personel Bilgileri</strong> ekranından çalışan detaylarını sorgula.
                      </p>
                    </div>

                    <div className="w-full py-3 text-center rounded-xl bg-indigo-600 text-white font-bold text-sm">
                      Personel Ekranını Aç →
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveView('BARCODES')}
                    className="text-left bg-white hover:border-violet-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
                  >
                    <div className="space-y-2">
                      <span className="inline-block px-3 py-1 text-xs font-bold bg-violet-100 text-violet-800 rounded-lg">
5. Seçenek
                      </span>
                      <h3 className="text-2xl font-bold text-slate-900">Barkod Etiketleri</h3>
                      <p className="text-sm text-slate-600">
                        Ürünlerin SKU kodları için <strong>Code-128</strong> barkod etiketleri oluşturun, tekil PNG olarak indirin veya yazdırılabilir etiket sayfası hazırlayın.
                      </p>
                    </div>

                    <div className="w-full py-3 text-center rounded-xl bg-violet-600 text-white font-bold text-sm">
                      Barkod Üreticiyi Aç →
                    </div>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : isPersonnel && activeView === 'MENU' ? (
          <div className="max-w-4xl mx-auto space-y-6 pt-4">
            <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="inline-block px-3 py-1 text-xs font-semibold bg-sky-100 text-sky-800 rounded-full">
                  Depo Personeli Operasyon Paneli
                </span>
                {assignedWarehouseName && (
                  <span className="px-3 py-1 text-xs font-bold bg-slate-900 text-white rounded-full">
                    {assignedWarehouseName}
                  </span>
                )}
              </div>
              <h2 className="text-2xl font-bold text-slate-900">Hoş Geldiniz, Ne Yapmak İstersiniz?</h2>
              <p className="text-sm text-slate-500 mt-1">
                <strong>{assignedWarehouseName}</strong> için stok işlemleri yapmak üzere <strong>Depo İşlemleri</strong> bölümünü, tedarik talebi oluşturmak ve sipariş durumunu güncellemek için <strong>Sipariş İşlemleri</strong> bölümünü seçin.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <button
                type="button"
                onClick={() => setActiveView('OPERATIONS')}
                className="text-left bg-white hover:border-blue-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
              >
                <div className="space-y-2">
                  <span className="inline-block px-3 py-1 text-xs font-bold bg-blue-100 text-blue-800 rounded-lg">
1. Seçenek
                  </span>
                  <h3 className="text-2xl font-bold text-slate-900">Depo İşlemleri</h3>
                  <p className="text-sm text-slate-600">
                    <strong>{assignedWarehouseName}</strong> için stok girişi, stok çıkışı, depo / raf transferi, sayım-düzeltme ve stok sorgulama işlemlerini gerçekleştirin.
                  </p>
                </div>

                <div className="w-full py-3 text-center rounded-xl bg-blue-600 text-white font-bold text-sm">
                  İşlem Ekranını Aç →
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPrefillSupplyOrder(null);
                  setOrderStartTab('MENU');
                  setActiveView('ORDERS');
                }}
                className="text-left bg-white hover:border-emerald-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
              >
                <div className="space-y-2">
                  <span className="inline-block px-3 py-1 text-xs font-bold bg-emerald-100 text-emerald-800 rounded-lg">
2. Seçenek
                  </span>
                  <h3 className="text-2xl font-bold text-slate-900">Sipariş İşlemleri</h3>
                  <p className="text-sm text-slate-600">
                    <strong>Sipariş Ver</strong> ile sorumlunun onayına tedarik talebi gönderin ve <strong>Sipariş Durumu</strong> ekranından sipariş durumlarını güncelleyin.
                  </p>
                </div>

                <div className="w-full py-3 text-center rounded-xl bg-emerald-600 text-white font-bold text-sm">
                  Sipariş Ekranını Aç →
                </div>
              </button>
            </div>
          </div>
        ) : hasFullAccess && activeView === 'REPORTS' ? (
          <ReportsDashboard
            locations={locations}
            products={products}
            stocks={stocks}
            transactions={transactions}
            profiles={profiles}
            onBack={() => setActiveView('MENU')}
            onRefresh={() => loadAllData(session.user.id)}
          />
        ) : isManager && activeView === 'PERSONNEL' ? (
          <PersonnelWorkflow
            profiles={profiles}
            transactions={transactions}
            onReloadData={() => loadAllData(session.user.id)}
            onBackToMenu={() => setActiveView('MENU')}
          />
        ) : isManager && activeView === 'BARCODES' ? (
          <BarcodeGeneratorWorkflow
            products={products}
            onBackToMenu={() => setActiveView('MENU')}
          />
        ) : activeView === 'ORDERS' ? (
          <OrderWorkflow
            session={session}
            profile={effectiveProfile}
            locations={scopedLocations}
            products={products}
            stocks={scopedStocks}
            initialSubView={orderStartTab}
            prefillSupplyOrder={prefillSupplyOrder}
            onReloadData={() => loadAllData(session.user.id)}
            onBackToMenu={() => {
              setPrefillSupplyOrder(null);
              setActiveView('MENU');
            }}
          />
        ) : (
          <StockWorkflow
            session={session}
            profile={effectiveProfile}
            locations={locations}
            products={products}
            stocks={scopedStocks}
            transactions={scopedTransactions}
            dataLoading={dataLoading}
            onReloadData={() => loadAllData(session.user.id)}
            onBackToMenu={() => setActiveView('MENU')}
            onNavigateToSupplyOrder={handleNavigateToSupplyOrder}
          />
        )}
      </main>
    </div>
  );
}