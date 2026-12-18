'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function TransferApprovalModal({
  notification,
  currentUserId,
  currentUserName,
  currentUserRole,
  currentUserWarehouse,
  onClose,
  onApproveTransfer,
  onRejectTransfer,
}) {
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [liveDecision, setLiveDecision] = useState(null); // null | 'APPROVED' | 'CANCELLED'
  const [liveDecidedBy, setLiveDecidedBy] = useState('');
  const [checkingStatus, setCheckingStatus] = useState(false);

  const meta = notification?.metadata || {};
  const requestId = meta.request_id || notification?.reference_code || '';
  const items = Array.isArray(meta.items) ? meta.items : [];
  const notifType = String(notification?.type || '').toUpperCase();

  useEffect(() => {
    setErrorMsg('');
    setProcessing(false);
    setLiveDecision(null);
    setLiveDecidedBy('');

    if (!notification) return;

    if (notifType === 'TRANSFER_CANCELLED' || meta.decision_status === 'CANCELLED') {
      setLiveDecision('CANCELLED');
      setLiveDecidedBy(meta.decided_by_name || meta.responder_name || notification.sender_name || '');
    } else if (notifType === 'TRANSFER_APPROVED' || meta.decision_status === 'APPROVED') {
      setLiveDecision('APPROVED');
      setLiveDecidedBy(meta.decided_by_name || meta.responder_name || notification.sender_name || '');
    }

    if (!requestId) return;
    let cancelled = false;
    setCheckingStatus(true);

    async function checkLiveRequestStatus() {
      const { data: reqRow } = await supabase
        .from('transfer_requests')
        .select('status, decided_by_name')
        .eq('request_id', requestId)
        .maybeSingle();

      if (!cancelled) {
        if (reqRow && reqRow.status && reqRow.status !== 'PENDING') {
          setLiveDecision(reqRow.status);
          setLiveDecidedBy(reqRow.decided_by_name || '');
        }
        setCheckingStatus(false);
      }
    }

    checkLiveRequestStatus();
    return () => {
      cancelled = true;
    };
  }, [notification?.id, requestId, notifType, meta.decision_status, meta.decided_by_name, meta.responder_name, notification?.sender_name]);

  if (!notification) return null;

  const effectiveDecision =
    liveDecision ||
    (meta.decision_status && meta.decision_status !== 'PENDING'
      ? meta.decision_status
      : null);

  const isTargetWarehousePersonnel =
    String(currentUserRole || '').toLowerCase() === 'personel' &&
    Boolean(meta.target_warehouse_code) &&
    currentUserWarehouse === meta.target_warehouse_code;

  const canActOnRequest =
    !effectiveDecision &&
    !checkingStatus &&
    isTargetWarehousePersonnel &&
    notifType === 'TRANSFER_APPROVAL_REQUEST';

  async function handleApproveClick() {
    if (processing || !canActOnRequest) return;
    setProcessing(true);
    setErrorMsg('');
    try {
      await onApproveTransfer(notification);
      onClose?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Transfer onaylanırken hata oluştu.');
    } finally {
      setProcessing(false);
    }
  }

  async function handleRejectClick() {
    if (processing || !canActOnRequest) return;
    setProcessing(true);
    setErrorMsg('');
    try {
      await onRejectTransfer(notification);
      onClose?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Transfer iptal edilirken hata oluştu.');
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4">
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border-2 border-indigo-400 overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div>
            <span className="inline-block px-2 py-0.5 text-[11px] font-bold bg-indigo-400 text-slate-950 rounded mb-1">
              Depolar Arası Transfer Detayı
            </span>
            <h3 className="text-base font-bold">
              {notification.title || 'Ürün Transfer İsteği'}
            </h3>
          </div>
          <button
            type="button"
            disabled={processing}
            onClick={onClose}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4">
          {effectiveDecision && (
            <div
              className={`p-3 rounded-xl border text-xs font-bold ${
                effectiveDecision === 'APPROVED'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-red-50 border-red-300 text-red-900'
              }`}
            >
              {effectiveDecision === 'APPROVED'
                ? `Bu transfer isteği ${liveDecidedBy || currentUserName || 'hedef depo personeli'} tarafından onaylandı.`
                : `Bu transfer isteği ${liveDecidedBy || currentUserName || 'hedef depo personeli'} tarafından iptal edildi. Stoklarda herhangi bir değişiklik yapılmadı.`}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <span className="text-slate-500 block">Talep Eden Personel</span>
              <span className="font-bold text-slate-900">
                {meta.requester_name || notification.sender_name || '-'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Talep / Bildirim Zamanı</span>
              <span className="font-bold text-slate-900">
                {meta.formatted_date ||
                  (notification.created_at
                    ? new Date(notification.created_at).toLocaleString('tr-TR')
                    : '-')}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Kaynak Depo</span>
              <span className="font-bold text-slate-900">
                {meta.source_warehouse_name || meta.source_warehouse_code || '-'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Hedef Depo (Teslim Alacak)</span>
              <span className="font-bold text-indigo-800">
                {meta.target_warehouse_name || meta.target_warehouse_code || '-'}
              </span>
            </div>
            {requestId && (
              <div className="sm:col-span-2 pt-1 border-t border-slate-200">
                <span className="text-slate-500 block">Talep Kodu</span>
                <span className="font-mono font-bold text-slate-800">{requestId}</span>
              </div>
            )}
            {meta.note && (
              <div className="sm:col-span-2 pt-1.5 border-t border-slate-200">
                <span className="text-slate-500 block">Transfer Notu</span>
                <span className="font-semibold text-slate-800">{meta.note}</span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold uppercase text-slate-600">
              Transfer Edilecek Ürünler ({items.length} Kalem)
            </div>

            {items.length === 0 ? (
              <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
                {notification.message}
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {items.map((item, idx) => (
                  <div
                    key={`${item.productId || item.productSku}-${idx}`}
                    className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-slate-900 text-white rounded">
                          {item.productSku}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          {item.productName}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 text-xs font-bold bg-indigo-600 text-white rounded">
                        {item.quantity} {item.unit}
                      </span>
                    </div>

                    <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Kaynak Raf:{' '}
                        <strong className="font-mono text-slate-900">
                          {item.sourceShelfCode || '-'}
                        </strong>
                      </span>
                      <span>→</span>
                      <span>
                        Hedef Raf:{' '}
                        <strong className="font-mono text-indigo-800">
                          {item.targetShelfCode || '-'}
                        </strong>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {errorMsg}
            </div>
          )}

          {checkingStatus ? (
            <div className="py-2 text-center text-xs text-slate-500">
              Talep durumu kontrol ediliyor...
            </div>
          ) : canActOnRequest ? (
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={processing}
                onClick={handleRejectClick}
                className="py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white text-xs sm:text-sm font-bold shadow-sm transition"
              >
                {processing ? 'İşleniyor...' : 'İptal Et'}
              </button>

              <button
                type="button"
                disabled={processing}
                onClick={handleApproveClick}
                className="py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white text-xs sm:text-sm font-bold shadow-sm transition"
              >
                {processing ? 'Onaylanıyor...' : 'Onayla'}
              </button>
            </div>
          ) : (
            <div className="flex justify-end pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                Kapat
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}