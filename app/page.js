'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { checkAndTriggerStockCountReminder } from '@/lib/notifications';
import StockWorkflow from '@/components/StockWorkflow';
import ReportsDashboard from '@/components/ReportsDashboard';
import OrderWorkflow from '@/components/OrderWorkflow';
import PersonnelWorkflow from '@/components/PersonnelWorkflow';
import BarcodeGeneratorWorkflow from '@/components/BarcodeGeneratorWorkflow';
import NotificationBell from '@/components/NotificationBell';
import InsufficientStockAlertModal from '@/components/InsufficientStockAlertModal';
import TransferApprovalModal from '@/components/TransferApprovalModal';

const WAREHOUSE_NAMES = {
  'DEPO-1': 'Pamukkale Depo',
  'DEPO-2': 'Merkezefendi Depo',
  'DEPO-3': 'Acıpayam Depo',
};

const VIEW_LABELS = {
  MENU: 'Ana Kontrol Paneli',
  OPERATIONS: 'Depo İşlemleri',
  REPORTS: 'Raporlar',
  ORDERS: 'Sipariş İşlemleri',
  PERSONNEL: 'Personel Yönetimi',
  BARCODES: 'Barkod Etiketleri',
};

const VIEW_HASHES = {
  MENU: '',
  OPERATIONS: '#depo-islemleri',
  REPORTS: '#raporlar',
  ORDERS: '#siparis-islemleri',
  PERSONNEL: '#personel',
  BARCODES: '#barkod-etiketleri',
};

function buildViewUrl(view) {
  const hash = VIEW_HASHES[view] || '';
  return `${window.location.pathname}${window.location.search}${hash}`;
}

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
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');

  const [activeView, setActiveView] = useState('MENU');
  const [viewRenderKey, setViewRenderKey] = useState(0);
  const [stockStartOperation, setStockStartOperation] = useState(null);
  const [orderStartTab, setOrderStartTab] = useState('MENU');
  const [prefillSupplyOrder, setPrefillSupplyOrder] = useState(null);
  const [selectedInsufficientAlert, setSelectedInsufficientAlert] = useState(null);
  const [selectedTransferRequest, setSelectedTransferRequest] = useState(null);
  const [transitionNotice, setTransitionNotice] = useState(null);
  const [stockCountBanner, setStockCountBanner] = useState(null);

  const currentViewRef = useRef('MENU');
  const viewHistoryDepthRef = useRef(0);
  const sessionRef = useRef(null);
  const roleRef = useRef(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    roleRef.current = profile?.role || null;
  }, [profile?.role]);

  const scrollToTopSmooth = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const navigateToView = useCallback(
    (nextView, noticeMessage = null) => {
      if (typeof window !== 'undefined') {
        if (nextView === 'MENU' && viewHistoryDepthRef.current > 0) {
          const stepsBack = viewHistoryDepthRef.current;
          viewHistoryDepthRef.current = 0;
          currentViewRef.current = 'MENU';
          window.history.go(-stepsBack);
        } else if (nextView !== currentViewRef.current) {
          const prevState =
            window.history.state && typeof window.history.state === 'object'
              ? window.history.state
              : {};
          const nextDepth =
            nextView === 'MENU' ? 0 : viewHistoryDepthRef.current + 1;
          window.history.pushState(
            { ...prevState, atlasView: nextView, atlasDepth: nextDepth },
            '',
            buildViewUrl(nextView)
          );
          viewHistoryDepthRef.current = nextDepth;
          currentViewRef.current = nextView;
        }
      } else {
        currentViewRef.current = nextView;
      }

      setActiveView(nextView);
      setViewRenderKey((prev) => prev + 1);
      if (noticeMessage) {
        setTransitionNotice({
          id: Date.now(),
          title: VIEW_LABELS[nextView] || nextView,
          message: noticeMessage,
        });
      } else {
        setTransitionNotice(null);
      }
      scrollToTopSmooth();
    },
    [scrollToTopSmooth]
  );

  useEffect(() => {
    const handlePopState = (event) => {
      if (!sessionRef.current?.user) return;
      const state =
        event.state && typeof event.state === 'object' ? event.state : {};
      let targetView =
        state.atlasView && VIEW_LABELS[state.atlasView]
          ? state.atlasView
          : 'MENU';

      const role = roleRef.current;
      if (
        (targetView === 'REPORTS' &&
          role !== 'sorumlu' &&
          role !== 'yonetici') ||
        ((targetView === 'PERSONNEL' || targetView === 'BARCODES') &&
          role !== 'yonetici')
      ) {
        targetView = 'MENU';
      }

      const nextDepth =
        typeof state.atlasDepth === 'number' ? state.atlasDepth : 0;
      viewHistoryDepthRef.current = nextDepth;

      if (currentViewRef.current === targetView) return;

      currentViewRef.current = targetView;
      setActiveView(targetView);
      setViewRenderKey((prev) => prev + 1);
      setTransitionNotice(null);
      if (targetView !== 'ORDERS') {
        setPrefillSupplyOrder(null);
      }
      if (targetView === 'MENU') {
        setStockStartOperation(null);
        setOrderStartTab('MENU');
      }
      scrollToTopSmooth();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [scrollToTopSmooth]);

  useEffect(() => {
    if (!transitionNotice) return;
    const timer = setTimeout(() => {
      setTransitionNotice(null);
    }, 4500);
    return () => clearTimeout(timer);
  }, [transitionNotice]);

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

  // Yalnızca kullanıcı değişince çalışır. Supabase sekmeye dönüldüğünde yeni bir session
  // nesnesi yayınlar; buna bağlansaydı yarım kalan işlem silinip ana menüye dönülürdü.
  const sessionUserId = session?.user?.id || null;

  useEffect(() => {
    if (sessionUserId) {
      currentViewRef.current = 'MENU';
      viewHistoryDepthRef.current = 0;
      if (typeof window !== 'undefined') {
        const prevState =
          window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};
        window.history.replaceState(
          { ...prevState, atlasView: 'MENU', atlasDepth: 0 },
          '',
          buildViewUrl('MENU')
        );
      }
      setActiveView('MENU');
      setStockStartOperation(null);
      setOrderStartTab('MENU');
      setPrefillSupplyOrder(null);
      setSelectedInsufficientAlert(null);
      setSelectedTransferRequest(null);
      setTransitionNotice(null);
      setStockCountBanner(null);
      scrollToTopSmooth();
      loadAllData(sessionUserId);
    } else {
      currentViewRef.current = 'MENU';
      viewHistoryDepthRef.current = 0;
      if (
        typeof window !== 'undefined' &&
        window.location.hash !== '' &&
        Object.values(VIEW_HASHES).includes(window.location.hash)
      ) {
        const prevState =
          window.history.state && typeof window.history.state === 'object'
            ? window.history.state
            : {};
        window.history.replaceState(
          { ...prevState, atlasView: 'MENU', atlasDepth: 0 },
          '',
          buildViewUrl('MENU')
        );
      }
      setProfile(null);
      setProfiles([]);
      setLocations([]);
      setProducts([]);
      setStocks([]);
      setTransactions([]);
      setActiveView('MENU');
      setStockStartOperation(null);
      setOrderStartTab('MENU');
      setPrefillSupplyOrder(null);
      setSelectedInsufficientAlert(null);
      setSelectedTransferRequest(null);
      setTransitionNotice(null);
      setStockCountBanner(null);
    }
  }, [sessionUserId, scrollToTopSmooth]);

  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;

    async function runCountReminderCheck() {
      const whCode =
        profile.role === 'personel' ? profile.assigned_warehouse : null;
      const result = await checkAndTriggerStockCountReminder({
        userId: profile.id,
        role: profile.role,
        assignedWarehouse: whCode,
        warehouseName: whCode ? WAREHOUSE_NAMES[whCode] || whCode : null,
      });

      if (!cancelled && result?.triggered) {
        setStockCountBanner(result);
      }
    }

    runCountReminderCheck();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, profile?.role, profile?.assigned_warehouse]);

  async function loadAllData(userId) {
    const targetUserId = userId || session?.user?.id;
    if (!targetUserId) return;

    setDataLoading(true);
    setDataError('');

    const [profRes, allProfRes, locRes, prodRes, stockRes, txRes] = await Promise.all([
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
    // Ortak cihazda önceki kullanıcının bilgileri giriş formunda kalmasın
    setEmail('');
    setPassword('');
    setLoginError('');
    await supabase.auth.signOut();
  }

  function handleNavigateToSupplyOrder(payload) {
    const itemCount = Array.isArray(payload?.items) ? payload.items.length : 0;
    const whLabel = WAREHOUSE_NAMES[payload?.warehouseCode] || payload?.warehouseCode || 'Seçili Depo';

    setPrefillSupplyOrder({
      ...payload,
      _ts: Date.now(),
    });
    setOrderStartTab('SIPARIS_VER');
    navigateToView(
      'ORDERS',
      `Yetersiz stok nedeniyle ${whLabel} için ${itemCount} kalem ürün Sipariş Ver formuna aktarıldı.`
    );
  }

  // Atomik decide_transfer_request RPC üzerinden transfer onayı
  async function handleApproveTransferRequest(notif) {
    const meta = notif?.metadata || {};
    const requestId = meta.request_id || notif?.reference_code || '';
    if (!requestId) {
      throw new Error('Transfer talep kodu bulunamadı.');
    }

    const { data: rpcRes, error: rpcErr } = await supabase.rpc(
      'decide_transfer_request',
      {
        p_request_id: requestId,
        p_decision: 'APPROVED',
      }
    );

    if (rpcErr) throw rpcErr;

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('atlas-notifications-updated'));
    }

    await loadAllData(session?.user?.id);

    if (rpcRes?.status === 'already_decided') {
      const label =
        rpcRes.decision === 'APPROVED' ? 'onaylandı' : 'iptal edildi';
      setTransitionNotice({
        id: Date.now(),
        badge: 'Bilgi',
        title: 'Talep Zaten Sonuçlandırılmış',
        message: `Bu transfer isteği daha önce ${
          rpcRes.decided_by_name || 'başka bir personel'
        } tarafından ${label}.`,
      });
      return;
    }

    setTransitionNotice({
      id: Date.now(),
      badge: 'Transfer Onaylandı',
      title: 'Transfer Onaylandı',
      message: `${meta.source_warehouse_name || ''} → ${
        meta.target_warehouse_name || ''
      } transfer isteği onaylandı ve talep eden personele bildirim gönderildi.`,
    });
  }

  // Atomik decide_transfer_request RPC üzerinden transfer iptali
  async function handleRejectTransferRequest(notif) {
    const meta = notif?.metadata || {};
    const requestId = meta.request_id || notif?.reference_code || '';
    if (!requestId) {
      throw new Error('Transfer talep kodu bulunamadı.');
    }

    const { data: rpcRes, error: rpcErr } = await supabase.rpc(
      'decide_transfer_request',
      {
        p_request_id: requestId,
        p_decision: 'CANCELLED',
      }
    );

    if (rpcErr) throw rpcErr;

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('atlas-notifications-updated'));
    }

    if (rpcRes?.status === 'already_decided') {
      const label =
        rpcRes.decision === 'APPROVED' ? 'onaylandı' : 'iptal edildi';
      setTransitionNotice({
        id: Date.now(),
        badge: 'Bilgi',
        title: 'Talep Zaten Sonuçlandırılmış',
        message: `Bu transfer isteği daha önce ${
          rpcRes.decided_by_name || 'başka bir personel'
        } tarafından ${label}.`,
      });
      return;
    }

    setTransitionNotice({
      id: Date.now(),
      badge: 'Transfer İptal Edildi',
      title: 'Transfer İptal Edildi',
      message: `Transfer isteği iptal edildi ve talep eden personele bilgi verildi.`,
    });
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
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 sm:p-8 page-enter">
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
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 print:bg-white">
      <InsufficientStockAlertModal
        notification={selectedInsufficientAlert}
        onClose={() => setSelectedInsufficientAlert(null)}
      />

      <TransferApprovalModal
        notification={selectedTransferRequest}
        currentUserId={session?.user?.id}
        currentUserName={profile?.full_name || session?.user?.email || 'Personel'}
        currentUserRole={profile?.role}
        currentUserWarehouse={profile?.assigned_warehouse}
        onClose={() => setSelectedTransferRequest(null)}
        onApproveTransfer={handleApproveTransferRequest}
        onRejectTransfer={handleRejectTransferRequest}
      />

      <header className="bg-slate-900 text-white sticky top-0 z-20 shadow print:hidden">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setPrefillSupplyOrder(null);
                setStockStartOperation(null);
                navigateToView('MENU');
              }}
              className="text-left group"
              title="Ana Menüye Dön"
            >
              <h1 className="text-lg font-bold tracking-tight group-hover:text-sky-300 transition">
                Atlas Depo Takip
              </h1>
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
            </button>

            {activeView !== 'MENU' && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold bg-slate-800 border border-slate-700 text-emerald-300 rounded-full">
                <span>Ana Menü</span>
                <span className="text-slate-500">/</span>
                <span className="text-white">{VIEW_LABELS[activeView] || activeView}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <NotificationBell
              session={session}
              profile={profile}
              onSelectNotification={(notif) => {
                const notifType = String(notif?.type || '').toUpperCase();
                const refType = String(notif?.reference_type || '').toUpperCase();
                const metaEvent = String(notif?.metadata?.event || '').toUpperCase();
                const titleLower = String(notif?.title || '').toLowerCase();

                if (
                  notifType === 'TRANSFER_APPROVAL_REQUEST' ||
                  refType === 'TRANSFER_REQUEST' ||
                  metaEvent === 'TRANSFER_APPROVAL_REQUEST' ||
                  notifType === 'TRANSFER_CANCELLED' ||
                  metaEvent === 'TRANSFER_CANCELLED'
                ) {
                  setSelectedTransferRequest(notif);
                  return;
                }

                if (
                  notifType === 'TRANSFER_APPROVED' ||
                  metaEvent === 'TRANSFER_APPROVED'
                ) {
                  setStockStartOperation({ op: 'SON_HAREKETLER', _ts: Date.now() });
                  navigateToView(
                    'OPERATIONS',
                    'Transfer sonucu üzerinden Son Hareketler ekranına yönlendirildiniz.'
                  );
                  return;
                }

                if (
                  notifType === 'INSUFFICIENT_STOCK' ||
                  refType === 'INSUFFICIENT_STOCK' ||
                  metaEvent === 'INSUFFICIENT_STOCK' ||
                  titleLower.includes('yetersiz stok')
                ) {
                  setSelectedInsufficientAlert(notif);
                  return;
                }

                if (
                  notifType === 'ORDER_APPROVAL_REQUEST' ||
                  notifType === 'ORDER_APPROVED' ||
                  notifType === 'ORDER_STATUS' ||
                  refType === 'ORDER' ||
                  refType === 'SUPPLY_ORDER' ||
                  refType === 'CUSTOMER_ORDER'
                ) {
                  setPrefillSupplyOrder(null);
                  setOrderStartTab('SIPARIS_DURUMU');
                  navigateToView(
                    'ORDERS',
                    'Bildirim üzerinden Sipariş Durumu sayfasına yönlendirildiniz.'
                  );
                  return;
                }

                if (
                  notifType === 'STOCK_COUNT_REMINDER' ||
                  refType === 'STOCK_COUNT' ||
                  metaEvent === 'STOCK_COUNT_REMINDER'
                ) {
                  setStockStartOperation({ op: 'SAYIM', _ts: Date.now() });
                  navigateToView(
                    'OPERATIONS',
                    'Periyodik stok sayım hatırlatması üzerinden Sayım - Düzeltme ekranına yönlendirildiniz.'
                  );
                  return;
                }

                if (refType === 'STOCK' || refType === 'TRANSFER') {
                  setStockStartOperation({ op: 'GIRIS', _ts: Date.now() });
                  navigateToView(
                    'OPERATIONS',
                    'Bildirim üzerinden Depo İşlemleri sayfasına yönlendirildiniz.'
                  );
                } else if (refType === 'REPORT' && hasFullAccess) {
                  navigateToView(
                    'REPORTS',
                    'Bildirim üzerinden Raporlar sayfasına yönlendirildiniz.'
                  );
                }
              }}
            />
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
        {stockCountBanner && (
          <div className="mb-4 p-4 rounded-xl bg-amber-50 border-2 border-amber-400 text-amber-950 shadow-sm flex flex-wrap items-center justify-between gap-3 transition-banner-enter print:hidden">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 text-[11px] font-extrabold uppercase bg-amber-500 text-slate-950 rounded">
                  Periyodik Sayım Günü
                </span>
                <span className="font-bold text-sm">{stockCountBanner.title}</span>
              </div>
              <p className="text-xs text-amber-900">{stockCountBanner.message}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStockStartOperation({ op: 'SAYIM', _ts: Date.now() });
                  navigateToView(
                    'OPERATIONS',
                    'Periyodik stok sayımı için Sayım - Düzeltme ekranı açıldı.'
                  );
                }}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                Sayım Ekranına Git →
              </button>
              <button
                type="button"
                onClick={() => setStockCountBanner(null)}
                className="px-2.5 py-1.5 rounded-lg bg-amber-200/70 hover:bg-amber-200 text-xs font-bold text-amber-950"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {transitionNotice && (
          <div
            key={transitionNotice.id}
            className="mb-4 p-3.5 rounded-xl bg-emerald-900 text-white shadow-md border border-emerald-700 flex items-center justify-between gap-3 transition-banner-enter print:hidden"
          >
            <div className="flex items-center gap-2.5 text-xs sm:text-sm">
              <span className="px-2 py-0.5 text-[11px] font-extrabold uppercase bg-emerald-400 text-slate-950 rounded">
                {transitionNotice.badge || 'Yeni Sayfa Açıldı'}
              </span>
              <span className="font-semibold">{transitionNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setTransitionNotice(null)}
              className="px-2 py-1 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-xs font-bold text-emerald-100"
            >
              ✕
            </button>
          </div>
        )}

        {dataError && (
          <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-300 text-sm text-red-800 font-medium print:hidden">
            {dataError}
          </div>
        )}

        <div key={`${activeView}-${viewRenderKey}`} className="page-enter">
          {hasFullAccess && activeView === 'MENU' ? (
            <div className="max-w-6xl mx-auto space-y-6 pt-4">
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
                  onClick={() => {
                    setStockStartOperation({ op: 'GIRIS', _ts: Date.now() });
                    navigateToView('OPERATIONS');
                  }}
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
                  onClick={() => navigateToView('REPORTS')}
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
                    navigateToView('ORDERS');
                  }}
                  className="text-left bg-white hover:border-emerald-600 hover:shadow-lg rounded-2xl p-6 shadow-sm border-2 border-slate-200 transition flex flex-col justify-between space-y-5"
                >
                  <div className="space-y-2">
                    <span className="inline-block px-3 py-1 text-xs font-bold bg-emerald-100 text-emerald-800 rounded-lg">
                      3. Seçenek
                    </span>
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
                      onClick={() => navigateToView('PERSONNEL')}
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
                      onClick={() => navigateToView('BARCODES')}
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
                  onClick={() => {
                    setStockStartOperation({ op: 'GIRIS', _ts: Date.now() });
                    navigateToView('OPERATIONS');
                  }}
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
                    navigateToView('ORDERS');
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
              onBack={() => navigateToView('MENU')}
              onRefresh={() => loadAllData(session.user.id)}
            />
          ) : isManager && activeView === 'PERSONNEL' ? (
            <PersonnelWorkflow
              profiles={profiles}
              transactions={transactions}
              onReloadData={() => loadAllData(session.user.id)}
              onBackToMenu={() => navigateToView('MENU')}
            />
          ) : isManager && activeView === 'BARCODES' ? (
            <BarcodeGeneratorWorkflow
              products={products}
              onBackToMenu={() => navigateToView('MENU')}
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
                navigateToView('MENU');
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
              profiles={profiles}
              dataLoading={dataLoading}
              initialOperation={stockStartOperation}
              onReloadData={() => loadAllData(session.user.id)}
              onBackToMenu={() => {
                setStockStartOperation(null);
                navigateToView('MENU');
              }}
              onNavigateToSupplyOrder={handleNavigateToSupplyOrder}
            />
          )}
        </div>
      </main>
    </div>
  );
}