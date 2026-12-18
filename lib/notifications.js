import { supabase } from '@/lib/supabase';

const activeReminderChecks = new Set();

export async function insertNotificationsSafe(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return;
  let payload = rows.map((r) => ({ ...r }));

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { error } = await supabase.from('notifications').insert(payload);
    if (!error) return;

    const missingColMatch =
      error.message?.match(/Could not find the '([^']+)' column/i) ||
      error.message?.match(/column "([^"]+)" of relation "notifications" does not exist/i);

    if (missingColMatch && missingColMatch[1]) {
      const badCol = missingColMatch[1];
      payload = payload.map((row) => {
        const copy = { ...row };
        delete copy[badCol];
        return copy;
      });
    } else {
      console.error('Bildirim eklenirken hata:', error.message);
      break;
    }
  }
}

export async function getWarehouseScopedRecipients({
  warehouseCode,
  actorUserId = null,
  onlySupervisors = false,
  includeSupervisors = true,
  extraUserIds = [],
}) {
  let profiles = null;

  const { data: rpcProfiles, error: rpcError } = await supabase.rpc(
    'get_notification_recipient_profiles'
  );

  if (!rpcError && Array.isArray(rpcProfiles) && rpcProfiles.length > 0) {
    profiles = rpcProfiles;
  } else {
    const { data: tableProfiles } = await supabase
      .from('profiles')
      .select('id, role, assigned_warehouse');
    if (Array.isArray(tableProfiles)) {
      profiles = tableProfiles;
    }
  }

  if (!Array.isArray(profiles) || profiles.length === 0) return [];

  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const recipients = new Map();

  profiles.forEach((p) => {
    if (!p?.id || p.id === actorUserId) return;

    if (includeSupervisors && (p.role === 'sorumlu' || p.role === 'yonetici')) {
      recipients.set(p.id, {
        id: p.id,
        role: p.role,
        assigned_warehouse: p.assigned_warehouse || null,
      });
      return;
    }

    if (
      !onlySupervisors &&
      p.role === 'personel' &&
      warehouseCode &&
      p.assigned_warehouse === warehouseCode
    ) {
      recipients.set(p.id, {
        id: p.id,
        role: p.role,
        assigned_warehouse: p.assigned_warehouse,
      });
    }
  });

  extraUserIds.forEach((uid) => {
    if (!uid || uid === actorUserId) return;
    const p = profileMap.get(uid);
    if (!p) return;
    recipients.set(uid, {
      id: p.id,
      role: p.role,
      assigned_warehouse: p.assigned_warehouse || null,
    });
  });

  return Array.from(recipients.values());
}

/**
 * 1) Personel yetersiz stok çıkışı yaptığında SADECE sorumlulara detaylı uyarı bildirimi gönderir.
 */
export async function notifyInsufficientStock({
  actorUserId,
  actorName,
  actorRole = 'Personel',
  warehouseCode,
  warehouseName,
  shelfCode,
  productId,
  productSku,
  productName,
  unit = 'Adet',
  requestedQty,
  availableQty,
  occurredAt = new Date().toISOString(),
}) {
  const recipients = await getWarehouseScopedRecipients({
    warehouseCode,
    actorUserId,
    onlySupervisors: true,
  });

  const formattedDate = new Date(occurredAt).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const detailMeta = {
    event: 'INSUFFICIENT_STOCK',
    actor_id: actorUserId,
    actor_name: actorName,
    actor_role: actorRole,
    warehouse_code: warehouseCode,
    warehouse_name: warehouseName || warehouseCode,
    shelf_code: shelfCode || '-',
    product_id: productId,
    product_sku: productSku,
    product_name: productName,
    unit,
    requested_qty: Number(requestedQty),
    available_qty: Number(availableQty),
    occurred_at: occurredAt,
    formatted_date: formattedDate,
  };

  const message = `${actorName} (${warehouseName || warehouseCode}), [${productSku}] ${productName} ürünü için ${shelfCode || '-'} rafından ${requestedQty} ${unit} çıkış talebinde bulundu; mevcut gerçek stok ${availableQty} ${unit}. (${formattedDate})`;

  const targetList =
    recipients.length > 0
      ? recipients
      : [{ id: null, role: 'sorumlu', assigned_warehouse: warehouseCode }];

  const rows = targetList.map((rec) => ({
    sender_id: actorUserId || null,
    sender_name: actorName || null,
    recipient_user_id: rec.id,
    recipient_role: rec.role,
    recipient_warehouse: warehouseCode || null,
    reference_type: 'INSUFFICIENT_STOCK',
    reference_code: productSku || null,
    type: 'INSUFFICIENT_STOCK',
    title: 'Yetersiz Stok Çıkış Talebi',
    message,
    is_read: false,
    metadata: detailMeta,
  }));

  await insertNotificationsSafe(rows);
}

/**
 * 2) Personel tedarik siparişi oluşturduğunda sorumluların ANA BİLDİRİM PANELİNE onay bildirimi gönderir.
 */
export async function notifySupplyOrderApprovalRequested({
  orderId,
  orderCode,
  warehouseCode,
  warehouseName,
  partyName,
  itemCount,
  requesterId,
  requesterName,
}) {
  const recipients = await getWarehouseScopedRecipients({
    warehouseCode,
    actorUserId: requesterId,
    onlySupervisors: true,
  });

  const targetList =
    recipients.length > 0
      ? recipients
      : [{ id: null, role: 'sorumlu', assigned_warehouse: warehouseCode }];

  const rows = targetList.map((rec) => ({
    sender_id: requesterId || null,
    sender_name: requesterName || null,
    recipient_user_id: rec.id,
    recipient_role: rec.role,
    recipient_warehouse: warehouseCode || null,
    reference_type: 'ORDER',
    reference_code: orderCode || null,
    type: 'ORDER_APPROVAL_REQUEST',
    title: 'Tedarik Siparişi Onayı Bekliyor',
    message: `${requesterName}, ${warehouseName} (${warehouseCode}) için ${partyName} tedarikçisine ${itemCount} kalemlik ${orderCode} numaralı sipariş talebi oluşturdu.`,
    is_read: false,
    metadata: {
      order_id: orderId,
      order_code: orderCode,
      warehouse_code: warehouseCode,
      warehouse_name: warehouseName,
      party_name: partyName,
      requester_id: requesterId,
      requester_name: requesterName,
    },
  }));

  await insertNotificationsSafe(rows);
}

/**
 * 3) Sorumlu tedarik siparişini onayladığında SADECE ilgili deponun personeline ve diğer sorumlulara bildirir.
 */
export async function notifySupplyOrderApproved({
  order,
  orderId,
  orderCode,
  warehouseCode,
  warehouseName,
  partyName,
  createdBy,
  requesterId,
  approvedById,
  approvedByName,
}) {
  const whCode = warehouseCode || order?.warehouse_code;
  const whName = warehouseName || order?.warehouse_name || whCode;
  const code = orderCode || order?.order_code;
  const supplier = partyName || order?.party_name;
  const creatorId = requesterId || createdBy || order?.created_by;

  const recipients = await getWarehouseScopedRecipients({
    warehouseCode: whCode,
    actorUserId: approvedById,
    onlySupervisors: false,
    extraUserIds: creatorId ? [creatorId] : [],
  });

  if (recipients.length === 0) return;

  const rows = recipients.map((rec) => ({
    sender_id: approvedById || null,
    sender_name: approvedByName || null,
    recipient_user_id: rec.id,
    recipient_role: rec.role,
    recipient_warehouse: whCode || null,
    reference_type: 'ORDER',
    reference_code: code || null,
    type: 'ORDER_APPROVED',
    title: 'Tedarik Siparişi Onaylandı',
    message: `${code} numaralı tedarik siparişi (${whName} • ${supplier}) ${approvedByName || 'Sorumlu'} tarafından onaylandı ve hazırlık sürecine alındı.`,
    is_read: false,
    metadata: {
      order_id: orderId || order?.id,
      order_code: code,
      warehouse_code: whCode,
      warehouse_name: whName,
    },
  }));

  await insertNotificationsSafe(rows);
}

/**
 * 4) Sipariş tamamlandığında veya iptal edildiğinde SADECE ilgili deponun personeline ve sorumlulara bildirir.
 */
export async function notifyOrderStatusUpdated({
  order,
  nextStatus,
  updatedById,
  updatedByName,
}) {
  if (!order) return;

  const whCode = order.warehouse_code;
  const whName = order.warehouse_name || whCode;
  const recipients = await getWarehouseScopedRecipients({
    warehouseCode: whCode,
    actorUserId: updatedById,
    onlySupervisors: false,
    extraUserIds: order.created_by ? [order.created_by] : [],
  });

  if (recipients.length === 0) return;

  const title =
    nextStatus === 'Tamamlandı'
      ? 'Sipariş Tamamlandı'
      : nextStatus === 'İptal Edildi'
      ? 'Sipariş İptal Edildi'
      : 'Sipariş Durumu Güncellendi';

  const message = `${order.order_code} numaralı siparişin (${whName} • ${order.party_name}) durumu ${updatedByName || 'Yetkili'} tarafından "${nextStatus}" olarak güncellendi.`;

  const rows = recipients.map((rec) => ({
    sender_id: updatedById || null,
    sender_name: updatedByName || null,
    recipient_user_id: rec.id,
    recipient_role: rec.role,
    recipient_warehouse: whCode || null,
    reference_type: 'ORDER',
    reference_code: order.order_code || null,
    type: 'ORDER_STATUS',
    title,
    message,
    is_read: false,
    metadata: {
      order_id: order.id,
      order_code: order.order_code,
      status: nextStatus,
      warehouse_code: whCode,
    },
  }));

  await insertNotificationsSafe(rows);
}

/**
 * 5) Stok yenilendiğinde SADECE ilgili deponun personeline ve sorumlulara bildirir.
 */
export async function notifyWatchersOnStockReplenished({
  productId,
  productSku,
  productName,
  unit = 'Adet',
  warehouseCode,
  warehouseName,
  newStockQty,
  updatedById,
  updatedByName,
}) {
  let watcherIds = [];
  try {
    const { data: watchers } = await supabase
      .from('stock_watchers')
      .select('user_id')
      .eq('product_id', productId)
      .eq('warehouse_code', warehouseCode);
    if (Array.isArray(watchers)) {
      watcherIds = watchers.map((w) => w.user_id).filter(Boolean);
    }
  } catch (_err) {
    // stock_watchers tablosu yoksa depo personeli + sorumlu listesiyle devam et
  }

  const recipients = await getWarehouseScopedRecipients({
    warehouseCode,
    actorUserId: updatedById,
    onlySupervisors: false,
    extraUserIds: watcherIds,
  });

  if (recipients.length === 0) return;

  const rows = recipients.map((rec) => ({
    sender_id: updatedById || null,
    sender_name: updatedByName || null,
    recipient_user_id: rec.id,
    recipient_role: rec.role,
    recipient_warehouse: warehouseCode || null,
    reference_type: 'STOCK',
    reference_code: productSku || null,
    type: 'STOCK_REPLENISHED',
    title: 'Stok Güncellendi / Sipariş Tamamlandı',
    message: `${warehouseName || warehouseCode} deposunda [${productSku}] ${productName} stoğu yenilendi (${updatedByName || 'Sistem'}). Güncel raf stoğu: ${newStockQty} ${unit}.`,
    is_read: false,
    metadata: {
      product_id: productId,
      product_sku: productSku,
      warehouse_code: warehouseCode,
      new_stock_qty: newStockQty,
    },
  }));

  await insertNotificationsSafe(rows);
}

/**
 * 6) Her ayın 15'i ve son günü kullanıcı sisteme girdiğinde
 * o güne ait periyodik stok sayım hatırlatması oluşturur (günde en fazla 1 kez).
 */
export async function checkAndTriggerStockCountReminder({
  userId,
  role,
  assignedWarehouse = null,
  warehouseName = null,
  testDate = null,
}) {
  if (!userId) return { triggered: false };

  const now = testDate ? new Date(testDate) : new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const lastDayOfMonth = new Date(year, month + 1, 0).getDate();

  const isFifteenth = day === 15;
  const isLastDay = day === lastDayOfMonth;

  if (!isFifteenth && !isLastDay) {
    return { triggered: false };
  }

  const monthStr = String(month + 1).padStart(2, '0');
  const dayStr = String(day).padStart(2, '0');
  const reminderCode = `SAYIM-${year}-${monthStr}-${dayStr}`;
  const lockKey = `${userId}:${reminderCode}`;

  if (activeReminderChecks.has(lockKey)) {
    return { triggered: false };
  }

  activeReminderChecks.add(lockKey);

  try {
    const periodLabel = isFifteenth
      ? 'Ay Ortası (15. Gün)'
      : `Ay Sonu (${lastDayOfMonth}. Gün)`;

    const scopeText = assignedWarehouse
      ? `${warehouseName || assignedWarehouse} (${assignedWarehouse})`
      : 'Tüm Depolar';

    const title = `Stok Sayım Hatırlatması • ${periodLabel}`;
    const message = `Bugün ${dayStr}.${monthStr}.${year} (${periodLabel}). ${scopeText} için periyodik raf ve stok sayım kontrolünü gerçekleştirmeyi unutmayın.`;

    const { data: existing } = await supabase
      .from('notifications')
      .select('id')
      .eq('recipient_user_id', userId)
      .eq('reference_code', reminderCode)
      .limit(1);

    if (!Array.isArray(existing) || existing.length === 0) {
      await insertNotificationsSafe([
        {
          sender_id: null,
          sender_name: 'Sistem Hatırlatıcısı',
          recipient_user_id: userId,
          recipient_role: role || null,
          recipient_warehouse: assignedWarehouse || null,
          reference_type: 'STOCK_COUNT',
          reference_code: reminderCode,
          type: 'STOCK_COUNT_REMINDER',
          title,
          message,
          is_read: false,
          metadata: {
            event: 'STOCK_COUNT_REMINDER',
            reminder_code: reminderCode,
            period_label: periodLabel,
            warehouse_code: assignedWarehouse || 'ALL',
          },
        },
      ]);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('atlas-notifications-updated'));
      }
    }

    return {
      triggered: true,
      reminderCode,
      periodLabel,
      title,
      message,
    };
  } finally {
    activeReminderChecks.delete(lockKey);
  }
}

/**
 * 7) Personel başka bir depoya transfer talebi oluşturduğunda
 * YALNIZCA hedef deponun personeline "Ürün Transfer İsteği" bildirimi gönderir.
 * Depo sorumlusuna veya yöneticiye bildirim göndermez.
 */
export async function notifyTransferApprovalRequested({
  requestId,
  batchIdempotencyKey,
  requesterId,
  requesterName,
  requesterEmail,
  requesterRole = 'personel',
  sourceWarehouseCode,
  sourceWarehouseName,
  targetWarehouseCode,
  targetWarehouseName,
  note = '',
  items = [],
  requestedAt = new Date().toISOString(),
}) {
  const recipients = await getWarehouseScopedRecipients({
    warehouseCode: targetWarehouseCode,
    actorUserId: requesterId,
    onlySupervisors: false,
    includeSupervisors: false,
  });

  const formattedDate = new Date(requestedAt).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const itemSummaryText = items
    .map((it) => `[${it.productSku}] ${it.productName} (${it.quantity} ${it.unit})`)
    .join(', ');

  const message = `${requesterName} (${sourceWarehouseName}), ${targetWarehouseName} deposuna ${items.length} kalem ürün transfer etmek istiyor: ${itemSummaryText}. (${formattedDate})`;

  const metadata = {
    event: 'TRANSFER_APPROVAL_REQUEST',
    request_id: requestId,
    batch_idempotency_key: batchIdempotencyKey,
    decision_status: 'PENDING',
    requester_id: requesterId,
    requester_name: requesterName,
    requester_email: requesterEmail || null,
    requester_role: requesterRole,
    source_warehouse_code: sourceWarehouseCode,
    source_warehouse_name: sourceWarehouseName,
    target_warehouse_code: targetWarehouseCode,
    target_warehouse_name: targetWarehouseName,
    note: note || '',
    requested_at: requestedAt,
    formatted_date: formattedDate,
    items,
  };

  const targetList =
    recipients.length > 0
      ? recipients
      : [{ id: null, role: 'personel', assigned_warehouse: targetWarehouseCode }];

  const rows = targetList.map((rec) => ({
    sender_id: requesterId || null,
    sender_name: requesterName || null,
    recipient_user_id: rec.id,
    recipient_role: 'personel',
    recipient_warehouse: targetWarehouseCode,
    reference_type: 'TRANSFER_REQUEST',
    reference_code: requestId,
    type: 'TRANSFER_APPROVAL_REQUEST',
    title: 'Ürün Transfer İsteği',
    message,
    is_read: false,
    metadata,
  }));

  await insertNotificationsSafe(rows);
}

/**
 * 8) Hedef depo personeli transfer isteğini onayladığında / iptal ettiğinde
 * isteği açan personele sonuç bildirimi gönderir.
 */
export async function notifyTransferDecisionResult({
  decision, // 'APPROVED' | 'CANCELLED'
  requestId,
  requesterId,
  requesterName,
  sourceWarehouseCode,
  sourceWarehouseName,
  targetWarehouseCode,
  targetWarehouseName,
  responderId,
  responderName,
  items = [],
}) {
  if (!requesterId) return;

  const isApproved = decision === 'APPROVED';
  const itemSummaryText = items
    .map((it) => `[${it.productSku}] ${it.productName} (${it.quantity} ${it.unit})`)
    .join(', ');

  const title = isApproved
    ? 'Transfer İsteğiniz Onaylandı'
    : 'Transfer İsteğiniz İptal Edildi';

  const message = isApproved
    ? `${sourceWarehouseName} → ${targetWarehouseName} transfer isteğiniz (${itemSummaryText}) ${responderName} tarafından onaylandı ve stoklar güncellendi.`
    : `${sourceWarehouseName} → ${targetWarehouseName} transfer isteğiniz (${itemSummaryText}) ${responderName} tarafından iptal edildi.`;

  await insertNotificationsSafe([
    {
      sender_id: responderId || null,
      sender_name: responderName || null,
      recipient_user_id: requesterId,
      recipient_role: 'personel',
      recipient_warehouse: sourceWarehouseCode || null,
      reference_type: 'TRANSFER_DECISION',
      reference_code: requestId || null,
      type: isApproved ? 'TRANSFER_APPROVED' : 'TRANSFER_CANCELLED',
      title,
      message,
      is_read: false,
      metadata: {
        event: isApproved ? 'TRANSFER_APPROVED' : 'TRANSFER_CANCELLED',
        decision,
        request_id: requestId,
        source_warehouse_code: sourceWarehouseCode,
        source_warehouse_name: sourceWarehouseName,
        target_warehouse_code: targetWarehouseCode,
        target_warehouse_name: targetWarehouseName,
        responder_id: responderId,
        responder_name: responderName,
        requester_name: requesterName,
        items,
      },
    },
  ]);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('atlas-notifications-updated'));
  }
}