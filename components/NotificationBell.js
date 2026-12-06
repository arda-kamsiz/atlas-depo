'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

function formatNotificationTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Az önce';
  if (diffMin < 60) return `${diffMin} dk önce`;

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} sa önce`;

  return date.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getTypeBadge(type) {
  const t = String(type || 'INFO').toUpperCase();

  if (t === 'INSUFFICIENT_STOCK') {
    return {
      label: 'Yetersiz Stok',
      className: 'bg-red-100 text-red-800 border-red-200',
    };
  }
  if (t === 'TRANSFER_APPROVAL_REQUEST') {
    return {
      label: 'Transfer İsteği',
      className: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    };
  }
  if (t === 'TRANSFER_APPROVED') {
    return {
      label: 'Transfer Onaylandı',
      className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    };
  }
  if (t === 'TRANSFER_CANCELLED') {
    return {
      label: 'Transfer İptal',
      className: 'bg-red-100 text-red-800 border-red-200',
    };
  }
  if (t === 'STOCK_COUNT_REMINDER') {
    return {
      label: 'Sayım Hatırlatma',
      className: 'bg-amber-100 text-amber-900 border-amber-200',
    };
  }
  if (t === 'ORDER_APPROVAL_REQUEST' || t === 'APPROVAL') {
    return {
      label: 'Onay Bekliyor',
      className: 'bg-purple-100 text-purple-800 border-purple-200',
    };
  }
  if (t === 'ORDER_APPROVED') {
    return {
      label: 'Sipariş Onaylandı',
      className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    };
  }
  if (t === 'STOCK_REPLENISHED' || t === 'SUCCESS') {
    return {
      label: 'Stok Güncellendi',
      className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    };
  }
  if (t === 'ORDER_STATUS' || t === 'WARNING') {
    return {
      label: 'Sipariş Durumu',
      className: 'bg-amber-100 text-amber-900 border-amber-200',
    };
  }
  return {
    label: 'Bilgilendirme',
    className: 'bg-sky-100 text-sky-800 border-sky-200',
  };
}

export default function NotificationBell({
  session,
  profile,
  onSelectNotification,
}) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('ALL'); // 'ALL' | 'UNREAD' | 'APPROVAL'
  const containerRef = useRef(null);

  const userId = session?.user?.id;
  const userRole = profile?.role;
  const assignedWarehouse = profile?.assigned_warehouse;

  const loadNotifications = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .or(`recipient_user_id.eq.${userId},recipient_user_id.is.null`)
      .order('created_at', { ascending: false })
      .limit(60);

    if (!error && Array.isArray(data)) {
      const scoped = data.filter((n) => {
        if (n.recipient_user_id) {
          return n.recipient_user_id === userId;
        }
        if (n.recipient_role) {
          const roleMatches =
            n.recipient_role === userRole ||
            (n.recipient_role === 'sorumlu' && userRole === 'yonetici');
          if (!roleMatches) return false;
        }
        if (
          userRole === 'personel' &&
          n.recipient_warehouse &&
          n.recipient_warehouse !== assignedWarehouse
        ) {
          return false;
        }
        return true;
      });
      setNotifications(scoped);
    }
    setLoading(false);
  }, [userId, userRole, assignedWarehouse]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    if (!userId) return;

    const handleInstantRefresh = () => {
      loadNotifications();
    };

    window.addEventListener('atlas-notifications-updated', handleInstantRefresh);

    const channel = supabase
      .channel(`notifications-live-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
        },
        () => {
          loadNotifications();
        }
      )
      .subscribe();

    const interval = setInterval(loadNotifications, 15000);

    return () => {
      window.removeEventListener('atlas-notifications-updated', handleInstantRefresh);
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  }, [userId, loadNotifications]);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }

    function handleKeyDown(e) {
      if (e.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const unreadList = useMemo(
    () => notifications.filter((n) => !n.is_read),
    [notifications]
  );

  const approvalList = useMemo(
    () =>
      notifications.filter((n) => {
        const t = String(n.type || '').toUpperCase();
        return (
          t === 'ORDER_APPROVAL_REQUEST' ||
          t === 'TRANSFER_APPROVAL_REQUEST' ||
          t === 'APPROVAL'
        );
      }),
    [notifications]
  );

  const unreadCount = unreadList.length;

  const visibleNotifications = useMemo(() => {
    if (activeTab === 'UNREAD') {
      return unreadList;
    }
    if (activeTab === 'APPROVAL') {
      return approvalList;
    }
    return notifications;
  }, [notifications, activeTab, unreadList, approvalList]);

  async function handleItemClick(notif) {
    if (!notif.is_read) {
      const nowIso = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((item) =>
          item.id === notif.id
            ? { ...item, is_read: true, read_at: nowIso }
            : item
        )
      );
      await supabase
        .from('notifications')
        .update({ is_read: true, read_at: nowIso })
        .eq('id', notif.id);
    }

    if (onSelectNotification) {
      onSelectNotification(notif);
      setOpen(false);
    }
  }

  async function handleMarkAllRead() {
    if (unreadCount === 0) return;
    const ids = unreadList.map((n) => n.id);
    const nowIso = new Date().toISOString();

    setNotifications((prev) =>
      prev.map((item) =>
        ids.includes(item.id) ? { ...item, is_read: true, read_at: nowIso } : item
      )
    );
    await supabase
      .from('notifications')
      .update({ is_read: true, read_at: nowIso })
      .in('id', ids);
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) loadNotifications();
        }}
        aria-label="Bildirimler"
        title="Bildirimler"
        className="relative p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 transition flex items-center justify-center"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="w-5 h-5"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>

        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-extrabold leading-none flex items-center justify-center shadow-md ring-2 ring-slate-900">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed sm:absolute right-3 sm:right-0 left-3 sm:left-auto top-14 sm:top-full sm:mt-2 sm:w-[410px] bg-white text-slate-900 rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-50">
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold">Bildirim Kutusu</h3>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 text-[11px] font-extrabold bg-red-600 text-white rounded-full">
                  {unreadCount} Yeni
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={loadNotifications}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200"
              >
                Yenile
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-[11px] font-bold text-white"
                >
                  Tümünü Okundu Yap
                </button>
              )}
            </div>
          </div>

          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('ALL')}
              className={`px-2.5 py-1 rounded-lg font-bold transition ${
                activeTab === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Tümü ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('UNREAD')}
              className={`px-2.5 py-1 rounded-lg font-bold transition ${
                activeTab === 'UNREAD'
                  ? 'bg-red-600 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Okunmamış ({unreadCount})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('APPROVAL')}
              className={`px-2.5 py-1 rounded-lg font-bold transition ${
                activeTab === 'APPROVAL'
                  ? 'bg-purple-700 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              Onaylar ({approvalList.length})
            </button>
          </div>

          <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100">
            {loading && notifications.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Bildirimler yükleniyor...
              </div>
            ) : visibleNotifications.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-1">
                <div className="text-sm font-bold text-slate-700">
                  {activeTab === 'UNREAD'
                    ? 'Okunmamış bildiriminiz yok'
                    : activeTab === 'APPROVAL'
                    ? 'Bekleyen onay bildirimi yok'
                    : 'Henüz bildirim bulunmuyor'}
                </div>
                <p className="text-xs text-slate-500">
                  Size iletilen onay istekleri, stok uyarıları ve bilgilendirmeler burada listelenir.
                </p>
              </div>
            ) : (
              visibleNotifications.map((notif) => {
                const badge = getTypeBadge(notif.type);
                const meta = notif.metadata || {};
                const refCode =
                  notif.reference_code ||
                  meta.order_code ||
                  meta.product_sku ||
                  null;
                const whCode =
                  notif.recipient_warehouse || meta.warehouse_code || null;
                const senderName =
                  notif.sender_name ||
                  meta.requester_name ||
                  meta.actor_name ||
                  null;

                return (
                  <button
                    key={notif.id}
                    type="button"
                    onClick={() => handleItemClick(notif)}
                    className={`w-full text-left p-3.5 transition flex items-start gap-3 ${
                      notif.is_read
                        ? 'bg-white hover:bg-slate-50'
                        : 'bg-blue-50/60 hover:bg-blue-50'
                    }`}
                  >
                    <span
                      className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${
                        notif.is_read ? 'bg-slate-300' : 'bg-red-600'
                      }`}
                    />

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-bold rounded border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          {refCode && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-900 text-white rounded">
                              {refCode}
                            </span>
                          )}
                          {whCode && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200 rounded">
                              {whCode}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {formatNotificationTime(notif.created_at)}
                        </span>
                      </div>

                      <div
                        className={`text-xs sm:text-sm leading-snug ${
                          notif.is_read
                            ? 'font-semibold text-slate-800'
                            : 'font-extrabold text-slate-950'
                        }`}
                      >
                        {notif.title}
                      </div>

                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                        {notif.message}
                      </p>

                      {senderName && (
                        <div className="text-[11px] text-slate-400 pt-0.5">
                          İşlemi Yapan: <strong className="text-slate-600">{senderName}</strong>
                        </div>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}