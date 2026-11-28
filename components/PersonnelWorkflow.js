'use client';

import { useMemo, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

const WAREHOUSES = [
  { code: 'DEPO-1', name: 'Pamukkale Depo', district: 'Pamukkale / Denizli' },
  { code: 'DEPO-2', name: 'Merkezefendi Depo', district: 'Merkezefendi / Denizli' },
  { code: 'DEPO-3', name: 'Acıpayam Depo', district: 'Acıpayam / Denizli' },
];

const WAREHOUSE_MAP = Object.fromEntries(WAREHOUSES.map((w) => [w.code, w]));

const ROLE_OPTIONS = [
  { value: 'personel', label: 'Depo Personeli' },
  { value: 'sef', label: 'Depo Şefi' },
  { value: 'sorumlu', label: 'Depo Sorumlusu' },
  { value: 'CUSTOM', label: '+ Yeni Rol Tanımla (Diğer)' },
];

const TABS = [
  { id: 'EKLE', label: 'Personel Ekle' },
  { id: 'CIKAR', label: 'Personel Çıkar' },
  { id: 'BILGILER', label: 'Personel Bilgileri' },
];

function formatRoleLabel(role) {
  if (!role) return 'Belirtilmemiş';
  const r = role.toLowerCase();
  if (r === 'yonetici') return 'Yönetici';
  if (r === 'sorumlu') return 'Depo Sorumlusu';
  if (r === 'sef') return 'Depo Şefi';
  if (r === 'personel') return 'Depo Personeli';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function getRoleBadgeStyle(role) {
  const r = (role || '').toLowerCase();
  if (r === 'sorumlu') return 'bg-amber-100 text-amber-800';
  if (r === 'sef') return 'bg-purple-100 text-purple-800';
  if (r === 'personel') return 'bg-sky-100 text-sky-800';
  return 'bg-teal-100 text-teal-800';
}

export default function PersonnelWorkflow({
  profiles = [],
  transactions = [],
  onReloadData,
  onBackToMenu,
}) {
  const [activeTab, setActiveTab] = useState('EKLE');

  // Personel Ekle form alanları
  const [fullName, setFullName] = useState('');
  const [selectedRoleOption, setSelectedRoleOption] = useState('personel');
  const [customRoleName, setCustomRoleName] = useState('');
  const [assignedWarehouse, setAssignedWarehouse] = useState('DEPO-1');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [addLoading, setAddLoading] = useState(false);

  // Personel Çıkar filtre & onay durumları
  const [removeSearch, setRemoveSearch] = useState('');
  const [removeRoleFilter, setRemoveRoleFilter] = useState('ALL');
  const [removeWarehouseFilter, setRemoveWarehouseFilter] = useState('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deleteLoadingId, setDeleteLoadingId] = useState(null);

  // Personel Bilgileri filtre & seçili çalışan durumu
  const [infoSearch, setInfoSearch] = useState('');
  const [infoRoleFilter, setInfoRoleFilter] = useState('ALL');
  const [infoWarehouseFilter, setInfoWarehouseFilter] = useState('ALL');
  const [selectedPersonId, setSelectedPersonId] = useState(null);

  const [feedback, setFeedback] = useState(null);

  // Yönetici dışındaki tüm çalışanlar (sorumlu, şef, personel ve sonradan eklenen roller)
  const employeeList = useMemo(() => {
    return profiles
      .filter((p) => p.role !== 'yonetici')
      .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'tr'));
  }, [profiles]);

  // Mevcut çalışanlardaki benzersiz roller (filtre açılır menüsü için)
  const availableRoles = useMemo(() => {
    const set = new Set(['sorumlu', 'sef', 'personel']);
    employeeList.forEach((p) => {
      if (p.role) set.add(p.role.toLowerCase());
    });
    return Array.from(set);
  }, [employeeList]);

  // Çalışan bazlı stok işlem sayısı
  const txCountByUser = useMemo(() => {
    const map = new Map();
    transactions.forEach((tx) => {
      const uid = tx.created_by ?? tx.user_id ?? tx.performed_by;
      if (uid) {
        map.set(uid, (map.get(uid) || 0) + 1);
      }
    });
    return map;
  }, [transactions]);

  function handleRoleOptionChange(newOption) {
    setSelectedRoleOption(newOption);
    if (newOption === 'sorumlu') {
      setAssignedWarehouse('');
    } else if (newOption === 'personel' && !assignedWarehouse) {
      setAssignedWarehouse('DEPO-1');
    }
  }

  const filteredRemoveList = useMemo(() => {
    const q = removeSearch.trim().toLowerCase();
    return employeeList.filter((p) => {
      const roleVal = (p.role || '').toLowerCase();
      if (removeRoleFilter !== 'ALL' && roleVal !== removeRoleFilter) return false;
      if (removeWarehouseFilter === 'UNASSIGNED') {
        if (p.assigned_warehouse) return false;
      } else if (
        removeWarehouseFilter !== 'ALL' &&
        p.assigned_warehouse !== removeWarehouseFilter
      ) {
        return false;
      }

      if (!q) return true;
      const whName = (WAREHOUSE_MAP[p.assigned_warehouse]?.name || 'tüm depolar').toLowerCase();
      const roleLabel = formatRoleLabel(p.role).toLowerCase();
      return (
        (p.full_name || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        roleLabel.includes(q) ||
        roleVal.includes(q) ||
        whName.includes(q)
      );
    });
  }, [employeeList, removeSearch, removeRoleFilter, removeWarehouseFilter]);

  const filteredInfoList = useMemo(() => {
    const q = infoSearch.trim().toLowerCase();
    return employeeList.filter((p) => {
      const roleVal = (p.role || '').toLowerCase();
      if (infoRoleFilter !== 'ALL' && roleVal !== infoRoleFilter) return false;
      if (infoWarehouseFilter === 'UNASSIGNED') {
        if (p.assigned_warehouse) return false;
      } else if (infoWarehouseFilter !== 'ALL' && p.assigned_warehouse !== infoWarehouseFilter) {
        return false;
      }

      if (!q) return true;
      const whName = (WAREHOUSE_MAP[p.assigned_warehouse]?.name || 'tüm depolar').toLowerCase();
      const roleLabel = formatRoleLabel(p.role).toLowerCase();
      return (
        (p.full_name || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        roleLabel.includes(q) ||
        roleVal.includes(q) ||
        whName.includes(q)
      );
    });
  }, [employeeList, infoSearch, infoRoleFilter, infoWarehouseFilter]);

  const selectedPerson = useMemo(() => {
    if (filteredInfoList.length === 0) return null;
    return filteredInfoList.find((p) => p.id === selectedPersonId) || filteredInfoList[0];
  }, [filteredInfoList, selectedPersonId]);

  async function handleAddPersonnel(e) {
    e.preventDefault();
    if (addLoading) return;
    setFeedback(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim().toLowerCase();
    const resolvedRole =
      selectedRoleOption === 'CUSTOM'
        ? customRoleName.trim().toLowerCase()
        : selectedRoleOption;

    if (!trimmedName || !trimmedEmail || password.length < 6) {
      setFeedback({
        type: 'error',
        text: 'Lütfen ad soyad, geçerli bir e-posta ve en az 6 karakterli bir şifre giriniz.',
      });
      return;
    }

    if (!resolvedRole || resolvedRole === 'yonetici') {
      setFeedback({
        type: 'error',
        text: 'Lütfen geçerli bir çalışan görevi / rolü giriniz.',
      });
      return;
    }

    if (resolvedRole === 'personel' && !assignedWarehouse) {
      setFeedback({
        type: 'error',
        text: 'Depo Personeli rolü için görevli olduğu depoyu seçmelisiniz.',
      });
      return;
    }

    setAddLoading(true);

    try {
      const isolatedClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        }
      );

      const { data: signUpData, error: signUpError } = await isolatedClient.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: {
            full_name: trimmedName,
            role: resolvedRole,
            assigned_warehouse: assignedWarehouse || null,
          },
        },
      });

      if (signUpError) throw signUpError;

      const newUserId = signUpData?.user?.id;
      if (!newUserId) {
        throw new Error('Kullanıcı hesabı oluşturulamadı. E-posta adresi zaten kayıtlı olabilir.');
      }

      const { error: rpcError } = await supabase.rpc('finalize_personnel_profile', {
        p_user_id: newUserId,
        p_full_name: trimmedName,
        p_email: trimmedEmail,
        p_role: resolvedRole,
        p_assigned_warehouse: assignedWarehouse || null,
        p_phone: phone.trim() || null,
      });

      if (rpcError) throw rpcError;

      const roleText = formatRoleLabel(resolvedRole);
      const whText = assignedWarehouse
        ? WAREHOUSE_MAP[assignedWarehouse]?.name || assignedWarehouse
        : 'Tüm Depolar (Genel Yetki)';

      setFeedback({
        type: 'success',
        text: `${trimmedName} (${trimmedEmail}) — ${roleText} (${whText}) olarak sisteme eklendi.`,
      });

      setFullName('');
      setCustomRoleName('');
      setEmail('');
      setPassword('');
      setPhone('');

      if (onReloadData) {
        await onReloadData();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Çalışan eklenirken hata oluştu: ${err?.message || 'Bilinmeyen hata'}`,
      });
    } finally {
      setAddLoading(false);
    }
  }

  async function handleRemovePersonnel(person) {
    if (deleteLoadingId) return;
    setFeedback(null);
    setDeleteLoadingId(person.id);

    try {
      const { error } = await supabase.rpc('delete_personnel_account', {
        p_target_user_id: person.id,
      });

      if (error) throw error;

      setConfirmDeleteId(null);
      setFeedback({
        type: 'success',
        text: `${person.full_name || person.email} (${formatRoleLabel(person.role)}) sistemden çıkarıldı.`,
      });

      if (onReloadData) {
        await onReloadData();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Çalışan çıkarılırken hata oluştu: ${err?.message || 'Bilinmeyen hata'}`,
      });
    } finally {
      setDeleteLoadingId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* ÜST NAVİGASYON */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {onBackToMenu ? (
          <button
            type="button"
            onClick={onBackToMenu}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 shadow-sm"
          >
            ← Ana Menüye Dön
          </button>
        ) : (
          <div />
        )}

        <span className="px-3 py-1 text-xs font-bold bg-indigo-100 text-indigo-800 rounded-full">
          Personel Yönetimi • Toplam {employeeList.length} Çalışan
        </span>
      </div>

      {/* SEKMELER */}
      <div className="bg-white rounded-xl p-4 shadow-sm border border-slate-200">
        <div className="flex flex-wrap gap-2">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setConfirmDeleteId(null);
                  setFeedback(null);
                }}
                className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
              : 'bg-red-50 border-red-300 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* ============================================================
          1. PERSONEL EKLE (SORUMLU, ŞEF, PERSONEL VE YENİ ROLLER)
         ============================================================ */}
      {activeTab === 'EKLE' && (
        <form
          onSubmit={handleAddPersonnel}
          className="bg-white rounded-xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-5"
        >
          <div>
            <h3 className="text-base font-bold text-slate-900">Yeni Çalışan Ekle</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Depo Sorumlusu, Depo Şefi, Depo Personeli veya yeni bir görev tanımıyla çalışan oluşturun.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Ad Soyad
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Örn: Ahmet Yılmaz"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Görevi / Rolü
              </label>
              <select
                value={selectedRoleOption}
                onChange={(e) => handleRoleOptionChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-semibold focus:border-indigo-600 focus:outline-none"
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {selectedRoleOption === 'CUSTOM' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Yeni Rol / Görev Adı
                </label>
                <input
                  type="text"
                  required
                  value={customRoleName}
                  onChange={(e) => setCustomRoleName(e.target.value)}
                  placeholder="Örn: sevkiyat, kalite, vardiya_amiri"
                  className="w-full rounded-lg border border-indigo-300 bg-indigo-50/40 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Görevli Olduğu Depo
              </label>
              <select
                value={assignedWarehouse}
                onChange={(e) => setAssignedWarehouse(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-semibold focus:border-indigo-600 focus:outline-none"
              >
                {selectedRoleOption !== 'personel' && (
                  <option value="">Tüm Depolar (Genel Yetki)</option>
                )}
                {WAREHOUSES.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Telefon Numarası (İsteğe Bağlı)
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Örn: 0555 123 45 67"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                E-posta Adresi
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="calisan@atlasdepo.com"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Giriş Şifresi (En Az 6 Karakter)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={addLoading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-bold py-3 rounded-xl shadow-sm transition"
          >
            {addLoading ? 'Çalışan Kaydediliyor...' : 'Çalışanı Sisteme Ekle'}
          </button>
        </form>
      )}

      {/* ============================================================
          2. PERSONEL ÇIKAR
         ============================================================ */}
      {activeTab === 'CIKAR' && (
        <div className="bg-white rounded-xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Personel Çıkar</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Sistemden çıkarılan çalışanın oturum ve depo erişimi kalıcı olarak sonlandırılır.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="text"
              value={removeSearch}
              onChange={(e) => setRemoveSearch(e.target.value)}
              placeholder="Ad soyad, e-posta, telefon veya görev ara..."
              className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
            />
            <select
              value={removeRoleFilter}
              onChange={(e) => setRemoveRoleFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-indigo-600 focus:outline-none"
            >
              <option value="ALL">Tüm Görevler</option>
              {availableRoles.map((r) => (
                <option key={r} value={r}>
                  {formatRoleLabel(r)}
                </option>
              ))}
            </select>
            <select
              value={removeWarehouseFilter}
              onChange={(e) => setRemoveWarehouseFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-indigo-600 focus:outline-none"
            >
              <option value="ALL">Tüm Depolar</option>
              <option value="UNASSIGNED">Tüm Depolar (Genel Yetkili)</option>
              {WAREHOUSES.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
            {filteredRemoveList.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Kriterlere uygun çalışan bulunamadı.
              </div>
            ) : (
              filteredRemoveList.map((person) => {
                const wh = WAREHOUSE_MAP[person.assigned_warehouse];
                const isConfirming = confirmDeleteId === person.id;
                const isDeleting = deleteLoadingId === person.id;

                return (
                  <div
                    key={person.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">
                          {person.full_name || 'İsimsiz Çalışan'}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 text-xs font-bold rounded-full ${getRoleBadgeStyle(
                            person.role
                          )}`}
                        >
                          {formatRoleLabel(person.role)}
                        </span>
                        <span className="px-2.5 py-0.5 text-xs font-semibold bg-slate-100 text-slate-700 rounded-full">
                          {wh ? wh.name : person.assigned_warehouse || 'Tüm Depolar'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {person.email || 'E-posta kayıtlı değil'}
                        {person.phone ? ` • ${person.phone}` : ''}
                      </div>
                    </div>

                    {isConfirming ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-red-700">
                          Emin misiniz?
                        </span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleRemovePersonnel(person)}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white text-xs font-bold"
                        >
                          {isDeleting ? 'Siliniyor...' : 'Evet, Çıkar'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold"
                        >
                          Vazgeç
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(person.id)}
                        className="px-3.5 py-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold transition"
                      >
                        Personeli Çıkar
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          3. PERSONEL BİLGİLERİ
         ============================================================ */}
      {activeTab === 'BILGILER' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl p-5 sm:p-6 shadow-sm border border-slate-200 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Personel Bilgileri Sorgula</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Ad soyad, görev/rol, e-posta, telefon veya depo adı yazarak çalışanları aratın ve bilgilerini inceleyin.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                value={infoSearch}
                onChange={(e) => setInfoSearch(e.target.value)}
                placeholder="Ad soyad, görev, e-posta, telefon veya depo ara..."
                className="sm:col-span-2 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
              <select
                value={infoRoleFilter}
                onChange={(e) => setInfoRoleFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-indigo-600 focus:outline-none"
              >
                <option value="ALL">Tüm Görevler</option>
                {availableRoles.map((r) => (
                  <option key={r} value={r}>
                    {formatRoleLabel(r)}
                  </option>
                ))}
              </select>
              <select
                value={infoWarehouseFilter}
                onChange={(e) => setInfoWarehouseFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-indigo-600 focus:outline-none"
              >
                <option value="ALL">Tüm Depolar</option>
                <option value="UNASSIGNED">Tüm Depolar (Genel Yetkili)</option>
                {WAREHOUSES.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            {filteredInfoList.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">
                Aramanızla eşleşen çalışan bulunamadı.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
                {/* Sol Liste: Eşleşen Çalışanlar */}
                <div className="lg:col-span-2 border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {filteredInfoList.map((person) => {
                    const wh = WAREHOUSE_MAP[person.assigned_warehouse];
                    const isSelected = selectedPerson?.id === person.id;

                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => setSelectedPersonId(person.id)}
                        className={`w-full text-left p-3.5 transition ${
                          isSelected ? 'bg-indigo-50/80' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-sm text-slate-900">
                            {person.full_name || 'İsimsiz Çalışan'}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-bold rounded-full ${getRoleBadgeStyle(
                              person.role
                            )}`}
                          >
                            {formatRoleLabel(person.role)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1">
                          {wh ? wh.name : person.assigned_warehouse || 'Tüm Depolar'} •{' '}
                          {person.email || '-'}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Sağ Panel: Seçili Çalışan Detay Kartı */}
                {selectedPerson && (
                  <div className="lg:col-span-3 border-2 border-indigo-200 bg-indigo-50/30 rounded-xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                      <div>
                        <span
                          className={`inline-block px-2.5 py-0.5 text-[11px] font-bold rounded-full mb-1 ${getRoleBadgeStyle(
                            selectedPerson.role
                          )}`}
                        >
                          {formatRoleLabel(selectedPerson.role)}
                        </span>
                        <h4 className="text-lg font-bold text-slate-900">
                          {selectedPerson.full_name || 'İsimsiz Çalışan'}
                        </h4>
                      </div>
                      <span className="px-3 py-1 text-xs font-bold bg-slate-900 text-white rounded-lg">
                        {WAREHOUSE_MAP[selectedPerson.assigned_warehouse]?.name ||
                          selectedPerson.assigned_warehouse ||
                          'Tüm Depolar'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-500">Görevi / Rolü</div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {formatRoleLabel(selectedPerson.role)} ({selectedPerson.role})
                        </div>
                      </div>

                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-500">
                          Görevli Depo ve Bölge
                        </div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {WAREHOUSE_MAP[selectedPerson.assigned_warehouse]
                            ? `${WAREHOUSE_MAP[selectedPerson.assigned_warehouse].name} (${WAREHOUSE_MAP[selectedPerson.assigned_warehouse].district})`
                            : selectedPerson.assigned_warehouse || 'Tüm Depolar (Genel Yetki)'}
                        </div>
                      </div>

                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-500">E-posta Adresi</div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {selectedPerson.email || 'Kayıtlı değil'}
                        </div>
                      </div>

                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-500">Telefon Numarası</div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {selectedPerson.phone || 'Belirtilmemiş'}
                        </div>
                      </div>

                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-500">
                          Kayıtlı Stok Hareketi
                        </div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {txCountByUser.get(selectedPerson.id) || 0} İşlem
                        </div>
                      </div>

                      <div className="bg-white p-3 rounded-lg border border-slate-200">
                        <div className="text-[11px] font-semibold text-slate-500">
                          Sisteme Kayıt Tarihi
                        </div>
                        <div className="font-bold text-slate-900 mt-0.5">
                          {selectedPerson.created_at
                            ? new Date(selectedPerson.created_at).toLocaleString('tr-TR')
                            : 'Bilinmiyor'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}