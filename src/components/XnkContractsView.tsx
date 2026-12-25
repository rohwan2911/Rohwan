import React, { useEffect, useMemo, useState } from 'react';
import { FileCheck2, Send, ArrowRightCircle, Ship, FolderOpen, Edit3, Eye, FileDown, ShieldCheck, AlertTriangle, Clock, Plus, Building2, Lock, Unlock, Mail, Copy, ExternalLink } from 'lucide-react';
import type { AppDataState, OrderLogisticsMeta, OrderMaster, ProposalExtraMeta, SysUser, ViewId } from '../types';
import {
  COMPLETED_ORDER_STATUS,
  deduplicatePortName,
  fmtNumber,
  fmtUSD,
  formatCutoffCountdown,
  formatDateDDMMYYYY,
  formatEditableNumber,
  getEffectiveFulfillmentStatus,
  getNextContractMilestone,
  getOrderStage6Number,
  INCOTERMS_2020_MATRIX,
  isConfirmedStatus,
  parseLocaleNumber,
  suggestCoFormCode,
  toNum,
} from '../utils/calculations';
import type { PreviewModalTarget } from './Modals';
import { SearchableCombo } from './SearchableCombo';
import { isStoredDocumentPath, openDocumentWithSignedUrl } from '../services/supabaseService';
import { supabase } from '../lib/supabase';

function isLcPaymentOrder(ord: OrderMaster, meta?: OrderLogisticsMeta): boolean {
  if (meta?.payment_method_type === 'L/C') return true;
  if (meta?.payment_method_type === 'T/T') return false;
  const term = String(ord.payment_terms || '').toUpperCase();
  return /L\/C|\bLC[\s-]|LETTER OF CREDIT/.test(term);
}

function isPaymentGateCleared(ord: OrderMaster, meta?: OrderLogisticsMeta): boolean {
  if (!meta) return false;
  if (isLcPaymentOrder(ord, meta)) {
    const hasLcEvidence = Boolean(String(meta.deposit_lc_ref || '').trim() && String(meta.deposit_lc_bank || '').trim());
    const checklistOk = Boolean(
      meta.lc_chk_expiry && meta.lc_chk_latest_ship && meta.lc_chk_46a_docs && meta.lc_chk_21day_pres
    );
    return hasLcEvidence && checklistOk && Boolean(meta.payment_gate_verified);
  }
  const contractVal = toNum(ord.contract_value);
  if (contractVal <= 0) return false;
  const minDeposit = Math.round(contractVal * 0.3 * 100) / 100;
  const hasDepositAmount = toNum(meta.deposit_amount_usd) >= minDeposit;
  const hasTtRef = Boolean(String(meta.deposit_lc_ref || '').trim());
  return Boolean(meta.payment_gate_verified && hasDepositAmount && hasTtRef);
}

interface XnkContractsViewProps {
  activeView: Extract<ViewId, 'xnk-contract' | 'xnk-documents'>;
  data: AppDataState;
  currentUser: SysUser;
  quickSearch: string;
  highlightedOrderId?: string;
  orderMetaMap: Record<string, OrderLogisticsMeta>;
  proposalMetaMap?: Record<string, ProposalExtraMeta>;
  onCreateContractDraft: (orderId: string) => Promise<void>;
  onUpdateContractAndMeta: (order: OrderMaster, metaPatch: Partial<OrderLogisticsMeta>) => Promise<void>;
  onSendContractToSales: (order: OrderMaster) => Promise<void>;
  onAdvanceMilestone: (order: OrderMaster, nextStatus: string) => Promise<void>;
  onOpenPreview: (target: PreviewModalTarget) => void;
  onOpenTimeline: (orderId: string) => void;
  onRequestConfirm: (title: string, message: string, onConfirm: () => Promise<void>, danger?: boolean) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string) => void;
}

export const XnkContractsView: React.FC<XnkContractsViewProps> = ({
  activeView,
  data,
  quickSearch,
  highlightedOrderId,
  orderMetaMap,
  proposalMetaMap,
  onCreateContractDraft,
  onUpdateContractAndMeta,
  onSendContractToSales,
  onAdvanceMilestone,
  onOpenPreview,
  onOpenTimeline,
  onRequestConfirm,
  onToast,
}) => {
  const [editOrder, setEditOrder] = useState<OrderMaster | null>(null);
  const [editMeta, setEditMeta] = useState<OrderLogisticsMeta>({ order_id: '' });
  const [saving, setSaving] = useState(false);

  const pendingConfirmed = useMemo(() => {
    const existingIds = new Set(data.orders.map((o) => o.order_id));
    return data.inquiries.filter((i) => isConfirmedStatus(i.inquiry_status) && !existingIds.has(i.order_id));
  }, [data.inquiries, data.orders]);

  const qLower = quickSearch.trim().toLowerCase();
  const filteredOrders = useMemo(() => {
    return data.orders
      .filter((o) => {
        if (!qLower) return true;
        const cus = data.consignees.find((c) => c.consignee_id === o.consignee_id);
        return `${o.order_id} ${o.contract_no} ${cus?.consignee_name || ''} ${o.sku_code} ${o.pod}`.toLowerCase().includes(qLower);
      })
      .slice()
      .reverse();
  }, [data.orders, data.consignees, qLower]);

  const [quickOrderSelect, setQuickOrderSelect] = useState('');

  const contractOrderSelectOptions = useMemo(() => {
    const existingOpts = data.orders
      .slice()
      .reverse()
      .map((o) => {
        const cus = data.consignees.find((c) => c.consignee_id === o.consignee_id);
        return {
          value: o.order_id,
          label: `${o.order_id} · ${o.contract_no}`,
          subLabel: `${cus?.consignee_name || o.consignee_id} · ${o.applied_incoterm} · ${o.pod || '-'}`,
        };
      });
    const pendingOpts = pendingConfirmed.map((i) => {
      const cus = data.consignees.find((c) => c.consignee_id === i.consignee_id);
      return {
        value: i.order_id,
        label: `${i.order_id} · Chờ tạo Nháp HĐ`,
        subLabel: `${cus?.consignee_name || i.consignee_id} · ${fmtNumber(i.net_weight_kgs)} KG`,
      };
    });
    return activeView === 'xnk-contract' ? [...pendingOpts, ...existingOpts] : existingOpts;
  }, [data.orders, data.consignees, pendingConfirmed, activeView]);

  const openEditContractModal = (ord: OrderMaster) => {
    const meta = orderMetaMap[ord.order_id] || { order_id: ord.order_id };
    setEditOrder({ ...ord, co_form: ord.co_form || suggestCoFormCode(ord.pod, data.consignees.find((c) => c.consignee_id === ord.consignee_id)?.country) });
    setEditMeta({ ...meta });
  };

  const handleQuickJumpOrder = (orderId: string) => {
    setQuickOrderSelect(orderId);
    if (!orderId) return;
    const existing = data.orders.find((o) => o.order_id === orderId);
    if (existing) {
      openEditContractModal(existing);
      return;
    }
    const pending = pendingConfirmed.find((i) => i.order_id === orderId);
    if (pending && activeView === 'xnk-contract') {
      void onCreateContractDraft(pending.order_id);
    }
  };

  const signedOrders = useMemo(() => {
    return filteredOrders.filter((ord) => {
      const meta = orderMetaMap[ord.order_id];
      const st = String(ord.fulfillment_status || '').toLowerCase();
      return Boolean(
        meta?.is_locked ||
          st.includes('3.') ||
          st.includes('4.') ||
          st.includes('5.') ||
          st.includes('6.') ||
          st.includes('hoàn tất')
      );
    });
  }, [filteredOrders, orderMetaMap]);

  const [bookingModalOrder, setBookingModalOrder] = useState<OrderMaster | null>(null);
  const [bookingModalMeta, setBookingModalMeta] = useState<OrderLogisticsMeta>({ order_id: '' });

  const openBookingModal = (ord: OrderMaster) => {
    const existingMeta = orderMetaMap[ord.order_id] || { order_id: ord.order_id };
    const prop = data.proposals.find((p) => p.order_id === ord.order_id);
    let handoff: {
      source?: 'CARRIER' | 'FWD';
      fwdName?: string;
      contactEmail?: string;
      proposedPod?: string;
      quoteRef?: string;
      scheduleId?: string;
      shippingLine?: string;
      etd?: string;
      eta?: string;
    } | null = null;
    try {
      const raw = localStorage.getItem(`green_agri_booking_partner_${ord.order_id}`);
      if (raw) handoff = JSON.parse(raw);
    } catch {
      handoff = null;
    }

    const defaultSource: 'CARRIER' | 'FWD' =
      existingMeta.booking_source === 'FWD' || existingMeta.booking_source === 'CARRIER'
        ? existingMeta.booking_source
        : handoff?.source === 'FWD'
        ? 'FWD'
        : handoff?.source === 'CARRIER'
        ? 'CARRIER'
        : String(prop?.container_type || '').toUpperCase().includes('LCL')
        ? 'FWD'
        : 'CARRIER';

    const matchedSch = data.schedules.find(
      (s) => s.schedule_id === (existingMeta.schedule_id || handoff?.scheduleId || prop?.schedule_id || '')
    );

    const lockedFromPricing: 'CARRIER' | 'FWD' | '' =
      existingMeta.booking_channel_locked ||
      handoff?.source ||
      (existingMeta.bk_no ? defaultSource : '');

    setBookingModalOrder({
      ...ord,
      pod: defaultSource === 'FWD' && handoff?.proposedPod ? handoff.proposedPod : ord.pod,
    });
    setBookingModalMeta({
      ...existingMeta,
      order_id: ord.order_id,
      booking_source: defaultSource,
      booking_channel_locked: lockedFromPricing,
      schedule_id: existingMeta.schedule_id || handoff?.scheduleId || prop?.schedule_id || '',
      fwd_name:
        existingMeta.fwd_name ||
        (defaultSource === 'FWD' ? handoff?.fwdName || '' : handoff?.shippingLine || matchedSch?.shipping_line || ''),
      ves_voy:
        existingMeta.ves_voy ||
        (defaultSource === 'CARRIER' && matchedSch ? [matchedSch.vessel, matchedSch.voyage].filter(Boolean).join(' / ') : ''),
      etd_date: existingMeta.etd_date || handoff?.etd || matchedSch?.etd || '',
      eta_date: existingMeta.eta_date || handoff?.eta || matchedSch?.eta || '',
      booking_contact_email: existingMeta.booking_contact_email || handoff?.contactEmail || '',
      booking_email_thread_id: existingMeta.booking_email_thread_id || handoff?.quoteRef || '',
      booking_email_mode: existingMeta.booking_email_mode || (handoff?.quoteRef ? 'REPLY' : 'NEW'),
      carrier_bk_no: existingMeta.carrier_bk_no || (defaultSource === 'CARRIER' ? existingMeta.bk_no || '' : ''),
      fwd_bk_no: existingMeta.fwd_bk_no || (defaultSource === 'FWD' ? existingMeta.bk_no || '' : ''),
    });
  };

  if (activeView === 'xnk-documents') {
    const bookedCount = signedOrders.filter((ord) => {
      const m = orderMetaMap[ord.order_id];
      return Boolean(m?.bk_no || m?.carrier_bk_no || m?.fwd_bk_no);
    }).length;
    const unbookedCount = signedOrders.length - bookedCount;

    return (
      <div key="xnk-documents" className="space-y-4">
        <div className="agri-table-wrap">
          <div className="px-4 py-3 bg-[#0f4a33] border-b border-[#186635] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
                <Ship className="w-4 h-4 text-[#f4d98a]" /> Quản lý Tạo Booking &amp; Đặt chỗ Vận tải ({signedOrders.length} HĐ đã ký)
              </h3>
              {unbookedCount > 0 && (
                <span className="keep-badge-color px-2 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[11px] font-extrabold">
                  {unbookedCount} đơn chờ tạo Booking
                </span>
              )}
              {bookedCount > 0 && (
                <span className="keep-badge-color px-2 py-0.5 rounded-full bg-[#16977f] text-white text-[11px] font-bold">
                  {bookedCount} đơn đã có Booking
                </span>
              )}
            </div>
            <div className="w-72">
              <SearchableCombo
                dark
                value={quickOrderSelect}
                onChange={(oid) => {
                  setQuickOrderSelect(oid);
                  const found = signedOrders.find((o) => o.order_id === oid);
                  if (found) openBookingModal(found);
                }}
                options={signedOrders.map((o) => {
                  const cus = data.consignees.find((c) => c.consignee_id === o.consignee_id);
                  return {
                    value: o.order_id,
                    label: `${o.order_id} · ${o.contract_no}`,
                    subLabel: `${cus?.consignee_name || o.consignee_id} · ${deduplicatePortName(o.pod)}`,
                  };
                })}
                allowCustom={false}
                placeholder="Chọn nhanh Hợp đồng đã ký..."
              />
            </div>
          </div>
          <div className="agri-table-scroll">
            <table className="agri-table">
              <thead>
                <tr>
                  <th className="text-center">Hợp đồng / Đơn</th>
                  <th className="text-left">Khách hàng · ĐK / Thanh toán</th>
                  <th className="text-left">Hàng hóa · KL · Kế hoạch Cont</th>
                  <th className="text-left">Tuyến &amp; Chi tiết Booking</th>
                  <th className="text-center">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {signedOrders.map((ord) => {
                  const cus = data.consignees.find((c) => c.consignee_id === ord.consignee_id);
                  const prop = data.proposals.find((p) => p.order_id === ord.order_id);
                  const meta = orderMetaMap[ord.order_id];
                  const isHighlighted = highlightedOrderId === ord.order_id;
                  const paymentGateOk = isPaymentGateCleared(ord, meta);
                  const isLc = isLcPaymentOrder(ord, meta);
                  const bkNo = meta?.bk_no || meta?.carrier_bk_no || meta?.fwd_bk_no || '';
                  const hasBooking = Boolean(bkNo);
                  const isFwd = meta?.booking_source === 'FWD';
                  const cutoffs: Array<{ label: string; iso?: string }> = [
                    { label: 'CY', iso: meta?.cy_cutoff },
                    { label: 'CFS', iso: meta?.cfs_cutoff },
                    { label: 'S/I', iso: meta?.si_cutoff },
                    { label: 'VGM', iso: meta?.vgm_cutoff },
                    { label: 'Draft B/L', iso: meta?.draft_bl_cutoff },
                    { label: 'HQ', iso: meta?.customs_cutoff },
                  ].filter((c) => Boolean(c.iso));
                  const prodObj = data.products.find((p) => p.sku_code === ord.sku_code);
                  return (
                    <tr key={ord.order_id} className={isHighlighted ? '!bg-[#f4d98a]/40 ring-2 ring-inset ring-[#186635]' : ''}>
                      <td className="text-center">
                        <div className="font-mono font-bold whitespace-nowrap">{ord.contract_no}</div>
                        <button type="button" onClick={() => onOpenTimeline(ord.order_id)} className="font-mono text-[11px] hover:underline cursor-pointer whitespace-nowrap">
                          {ord.order_id}
                        </button>
                        <div className="mt-1">
                          <span className="keep-badge-color inline-block px-1.5 py-0.5 rounded bg-[#0f4a33] text-[#fff5d6] text-[10px] font-bold">
                            Đã ký{meta?.signed_date ? ` (${meta.signed_date})` : ''}
                          </span>
                        </div>
                      </td>
                      <td className="text-left">
                        <div className="font-bold">{cus?.consignee_name || ord.consignee_id}</div>
                        <div className="text-[11px] opacity-85 flex flex-wrap items-center gap-1 mt-0.5">
                          <span className="font-mono font-bold">{ord.applied_incoterm}</span>
                          <span>·</span>
                          <span className="font-mono font-bold whitespace-nowrap">{fmtUSD(ord.contract_value)}</span>
                          <span>·</span>
                          <span>{ord.payment_terms || '-'}</span>
                        </div>
                        <div className="mt-1">
                          <span
                            className={`keep-badge-color inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              paymentGateOk ? 'bg-[#16977f] text-white' : 'bg-[#b45309] text-white'
                            }`}
                          >
                            {paymentGateOk ? (
                              <>
                                <ShieldCheck className="w-3 h-3" />
                                {isLc
                                  ? `L/C đã duyệt${meta?.deposit_lc_ref ? ` (${meta.deposit_lc_ref})` : ''}`
                                  : `Đã nhận cọc T/T${meta?.deposit_amount_usd ? ` · ${fmtUSD(meta.deposit_amount_usd)}` : ''}`}
                              </>
                            ) : (
                              <>
                                <AlertTriangle className="w-3 h-3" />
                                {isLc ? 'Chờ xác nhận L/C' : 'Chờ xác nhận cọc T/T'}
                              </>
                            )}
                          </span>
                        </div>
                      </td>
                      <td className="text-left text-xs">
                        <div className="font-bold">{prodObj?.product_name_vie || ord.sku_code}</div>
                        <div className="font-mono text-[11px] whitespace-nowrap mt-0.5">
                          <span className="font-bold">{fmtNumber(ord.nw_confirmed_kgs)} KG</span>
                          {' · '}
                          <span className="keep-badge-color inline-block px-1.5 py-0.2 rounded bg-[#d7eee4] text-[#07281c] font-bold text-[10.5px]">
                            {prop?.container_type || meta?.cargo_mode || 'FCL'}
                          </span>
                        </div>
                        {meta?.cont_seal_list && (
                          <div className="font-mono text-[10.5px] opacity-80 mt-0.5">Cont/Seal: {meta.cont_seal_list}</div>
                        )}
                      </td>
                      <td className="text-left text-xs space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">
                            {deduplicatePortName(ord.pol)} → {deduplicatePortName(ord.pod)}
                          </span>
                          <span
                            className={`keep-badge-color px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                              hasBooking ? 'bg-[#16977f] text-white' : 'bg-[#f4d98a] text-[#07281c]'
                            }`}
                          >
                            {hasBooking ? (isFwd ? 'Booking FWD' : 'Booking Hãng tàu') : 'Chưa tạo Booking'}
                          </span>
                        </div>
                        {hasBooking ? (
                          <div className="text-[11px] space-y-0.5">
                            <div className="font-mono">
                              <strong>BK: {bkNo}</strong>
                              {meta?.fwd_name ? ` · ${meta.fwd_name}` : ''}
                              {meta?.ves_voy ? ` · ${meta.ves_voy}` : ''}
                            </div>
                            <div className="font-mono text-[10.5px] opacity-85">
                              {meta?.etd_date ? `ETD: ${formatDateDDMMYYYY(meta.etd_date)}` : ''}
                              {meta?.eta_date ? ` · ETA: ${formatDateDDMMYYYY(meta.eta_date)}` : ''}
                              {!isFwd && meta?.empty_pickup_depot ? ` · Cấp rỗng: ${meta.empty_pickup_depot}` : ''}
                              {!isFwd && meta?.cy_dropoff_depot ? ` · Hạ CY: ${meta.cy_dropoff_depot}` : ''}
                              {isFwd && meta?.cfs_warehouse ? ` · Kho CFS: ${meta.cfs_warehouse}` : ''}
                            </div>
                            {cutoffs.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {cutoffs.map((c) => {
                                  const cd = formatCutoffCountdown(c.iso);
                                  return (
                                    <span
                                      key={c.label}
                                      title={`${c.label}: ${c.iso}`}
                                      className={`keep-badge-color inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                                        cd?.tone === 'danger'
                                          ? 'bg-[#8c3b3b] text-white'
                                          : cd?.tone === 'warning'
                                          ? 'bg-[#b45309] text-white'
                                          : 'bg-[#0f4a33] text-[#fff5d6]'
                                      }`}
                                    >
                                      <Clock className="w-2.5 h-2.5" />
                                      {c.label}: {cd?.label || c.iso}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] opacity-70 italic">
                            Bấm "+ Tạo Booking" để chọn lịch tàu trực tiếp hoặc nhập Booking từ FWD.
                          </div>
                        )}
                      </td>
                      <td className="text-center space-y-1.5">
                        <div>
                          <span
                            className={`keep-badge-color inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              hasBooking ? 'bg-[#16977f] text-white' : 'bg-[#f4d98a]/80 text-[#07281c]'
                            }`}
                          >
                            {hasBooking ? 'Đã có Booking' : 'Chờ tạo Booking'}
                          </span>
                        </div>
                        <div>
                          <button
                            type="button"
                            onClick={() => {
                              if (!hasBooking && !paymentGateOk) {
                                onToast(
                                  'warning',
                                  'Vui lòng xác nhận Cổng Thanh toán (Cọc T/T hoặc Checklist L/C MT700) tại màn Hợp đồng trước khi tạo Booking.'
                                );
                                return;
                              }
                              openBookingModal(ord);
                            }}
                            className={`keep-btn-style px-3 py-1.5 rounded text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                              hasBooking
                                ? 'bg-[#0f4a33] text-[#fff5d6] border border-[#f4d98a]/50'
                                : !paymentGateOk
                                ? 'bg-[#8c3b3b]/85 text-white'
                                : 'bg-[#f4d98a] text-[#07281c]'
                            }`}
                          >
                            {hasBooking ? (
                              <>
                                <Edit3 className="w-3 h-3" /> Sửa Booking
                              </>
                            ) : !paymentGateOk ? (
                              <>
                                <Lock className="w-3 h-3" /> Chờ duyệt Cọc/L/C
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" /> Tạo Booking
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {signedOrders.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-8 opacity-75">
                      Chưa có Hợp đồng đã ký nào để tạo Booking. (Chỉ hiển thị đơn sau khi Khách hàng đã ký Hợp đồng.)
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Dedicated Booking Creation / Edit Modal (Direct Carrier or FWD) */}
        {bookingModalOrder && (
          <BookingSetupModal
            data={data}
            order={bookingModalOrder}
            meta={bookingModalMeta}
            saving={saving}
            onChangeOrder={setBookingModalOrder}
            onChangeMeta={setBookingModalMeta}
            onClose={() => setBookingModalOrder(null)}
            onSave={async () => {
              const isFwdMode = bookingModalMeta.booking_source === 'FWD';
              const resolvedBkNo = isFwdMode
                ? (bookingModalMeta.fwd_bk_no || bookingModalMeta.bk_no || '').trim()
                : (bookingModalMeta.carrier_bk_no || bookingModalMeta.bk_no || '').trim();
              if (!resolvedBkNo) {
                onToast('warning', 'Vui lòng nhập Số Booking (Booking No.) trước khi lưu.');
                return;
              }
              setSaving(true);
              try {
                const normalizedMeta: OrderLogisticsMeta = {
                  ...bookingModalMeta,
                  order_id: bookingModalOrder.order_id,
                  bk_no: resolvedBkNo,
                  carrier_bk_no: isFwdMode ? bookingModalMeta.carrier_bk_no : resolvedBkNo,
                  fwd_bk_no: isFwdMode ? resolvedBkNo : bookingModalMeta.fwd_bk_no,
                };
                await onUpdateContractAndMeta(bookingModalOrder, normalizedMeta);
                setBookingModalOrder(null);
                onToast('success', `Đã lưu Booking ${resolvedBkNo} cho hợp đồng ${bookingModalOrder.contract_no}.`);
              } finally {
                setSaving(false);
              }
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div key="xnk-contract" className="space-y-5">
      {pendingConfirmed.length > 0 && (
        <div className="agri-card p-4 space-y-3 border-l-4 border-l-[#f4d98a]">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-[#f4d98a]" /> Đơn hàng Khách đã chốt · Chờ Khởi tạo Hợp đồng ({pendingConfirmed.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingConfirmed.map((inq) => {
              const prop = data.proposals.find((p) => p.order_id === inq.order_id);
              const cus = data.consignees.find((c) => c.consignee_id === inq.consignee_id);
              return (
                <div key={inq.order_id} className="agri-card-inner p-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-[#07281c]">{inq.order_id} · {cus?.consignee_name || inq.consignee_id}</div>
                    <div className="truncate opacity-85">{inq.product_name_vie || inq.sku_code} · {fmtNumber(inq.net_weight_kgs)} KG · {fmtUSD(prop?.final_selling_price || 0)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCreateContractDraft(inq.order_id)}
                    className="agri-btn-primary shrink-0 py-1.5 px-3 text-xs"
                  >
                    Khởi tạo Nháp HĐ
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="agri-table-wrap">
        <div className="px-4 py-3 bg-[#0f4a33] border-b border-[#186635] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#fff5d6]">Quản lý Hợp đồng Ngoại thương ({filteredOrders.length} HĐ)</h3>
          <div className="w-72">
            <SearchableCombo
              dark
              value={quickOrderSelect}
              onChange={handleQuickJumpOrder}
              options={contractOrderSelectOptions}
              allowCustom={false}
              placeholder="Chọn nhanh Order ID / Hợp đồng..."
            />
          </div>
        </div>
        <div className="agri-table-scroll">
          <table className="agri-table">
            <thead>
              <tr>
                <th className="text-center">Đơn / Số Hợp đồng</th>
                <th className="text-left">Khách hàng</th>
                <th className="text-left">Sản phẩm · KL</th>
                <th className="text-center">Incoterm / TT</th>
                <th className="text-left">POL → POD / Booking</th>
                <th className="text-center">
                  Giá trị HĐ<span className="th-unit">(USD)</span>
                </th>
                <th className="text-center">Trạng thái</th>
                <th className="text-center">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.map((ord) => {
                const cus = data.consignees.find((c) => c.consignee_id === ord.consignee_id);
                const meta = orderMetaMap[ord.order_id];
                const propExtra = proposalMetaMap?.[ord.order_id];
                const sendCount =
                  typeof propExtra?.send_count === 'number' && propExtra.send_count > 0
                    ? propExtra.send_count
                    : 0;
                const isLocked = Boolean(meta?.is_locked);
                const stageNum = getOrderStage6Number(ord, meta);
                const nextM = getNextContractMilestone(stageNum);
                const statusTxt = getEffectiveFulfillmentStatus(ord, meta);
                const displayStatus = !isLocked
                  ? 'Chờ ký'
                  : stageNum >= 7
                  ? COMPLETED_ORDER_STATUS
                  : statusTxt;
                const paymentGateOk = isPaymentGateCleared(ord, meta);
                const isLc = isLcPaymentOrder(ord, meta);
                return (
                  <tr key={ord.order_id}>
                    <td className="text-center">
                      <button type="button" onClick={() => onOpenTimeline(ord.order_id)} className="font-mono font-bold hover:underline cursor-pointer">
                        {ord.order_id}
                      </button>
                      <div className="font-mono font-bold">{ord.contract_no}</div>
                      <div className="text-[10.5px] opacity-80">{ord.contract_date}</div>
                      <div className="mt-1 flex items-center justify-center flex-wrap gap-1">
                        <span className={`keep-badge-color inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${isLocked ? 'bg-[#0f4a33] text-[#fff5d6]' : 'bg-[#f4d98a] text-[#07281c]'}`}>
                          {isLocked ? `Đã ký (${meta?.signed_date || 'OK'})` : meta?.sent_to_sales ? 'Đã gửi Sales ký' : 'Bản nháp XNK'}
                        </span>
                        {sendCount > 0 && (
                          <span className="keep-badge-color inline-block px-1.5 py-0.5 rounded-full bg-[#16977f] text-white text-[10px] font-extrabold">
                            Lần {sendCount}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="text-left">
                      <div className="font-bold">{cus?.consignee_name || ord.consignee_id}</div>
                      <div className="text-[11px] opacity-80">NV: {ord.in_charge_staff}</div>
                    </td>
                    <td className="text-left">
                      <div className="font-mono font-bold">{ord.sku_code}</div>
                      <div className="font-mono text-[11px] whitespace-nowrap">{fmtNumber(ord.nw_confirmed_kgs)} KG</div>
                    </td>
                    <td className="text-center">
                      <div className="font-mono font-bold">{ord.applied_incoterm}</div>
                      <div className="text-[11px]">{ord.payment_terms}</div>
                    </td>
                    <td className="text-left text-xs">
                      <div className="font-semibold">{ord.pol} → {ord.pod}</div>
                      {meta?.bk_no && <div className="font-mono text-[11px]">BK: {meta.bk_no}</div>}
                    </td>
                    <td className="text-center font-mono font-extrabold whitespace-nowrap">{fmtUSD(ord.contract_value)}</td>
                    <td className="text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span className="keep-badge-color inline-block px-2 py-0.5 rounded bg-[#0f4a33] text-[#fff5d6] text-[11px] font-bold">
                          {displayStatus}
                        </span>
                        {isLocked && (
                          <span
                            className={`keep-badge-color inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              paymentGateOk
                                ? 'bg-[#16977f] text-white'
                                : 'bg-[#b45309] text-white'
                            }`}
                          >
                            {paymentGateOk ? (
                              <>
                                <ShieldCheck className="w-2.5 h-2.5" />
                                {isLc ? 'L/C MT700 Đạt' : 'Cọc T/T Đạt'}
                              </>
                            ) : (
                              <>
                                <AlertTriangle className="w-2.5 h-2.5" />
                                {isLc ? 'Chờ duyệt L/C' : 'Chờ duyệt Cọc T/T'}
                              </>
                            )}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="text-center space-y-1">
                      <div className="inline-flex justify-center gap-1 flex-wrap">
                        <button type="button" onClick={() => onOpenPreview({ kind: 'CONTRACT', orderId: ord.order_id })} className="keep-btn-style px-2 py-1 rounded bg-[#0f4a33] text-[#fff5d6] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                          <Eye className="w-3 h-3" /> Xem HĐ
                        </button>
                        {ord.contract_link && (
                          <button
                            type="button"
                            onClick={() =>
                              openDocumentWithSignedUrl(ord.contract_link).catch((err: any) =>
                                onToast('error', err?.message || 'Không thể tải file Hợp đồng.')
                              )
                            }
                            className="keep-btn-style px-2 py-1 rounded bg-[#f4d98a] text-[#07281c] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileDown className="w-3 h-3" /> Tải HĐ
                          </button>
                        )}
                        <button type="button" onClick={() => openEditContractModal(ord)} className="keep-btn-style px-2 py-1 rounded bg-[#d7eee4] text-[#07281c] border border-[#186635] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer">
                          <Edit3 className="w-3 h-3" /> Sửa
                        </button>
                      </div>
                      <div className="flex justify-center flex-wrap gap-1">
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() =>
                              onRequestConfirm(
                                'Gửi Hợp đồng cho Sales đưa khách ký?',
                                `Hợp đồng ${ord.contract_no} sẽ xuất hiện tại mục "Hợp đồng chờ ký" của Phòng Kinh doanh.`,
                                () => onSendContractToSales(ord)
                              )
                            }
                            className="keep-btn-style px-2.5 py-1 rounded bg-[#f4d98a] text-[#07281c] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Send className="w-3 h-3" /> Gửi sale
                          </button>
                        )}
                        {isLocked && nextM && (
                          stageNum <= 3 && !paymentGateOk ? (
                            <button
                              type="button"
                              onClick={() => {
                                openEditContractModal(ord);
                                onToast('warning', 'Vui lòng xác nhận Cổng Thanh toán (Cọc T/T hoặc Checklist L/C MT700) trước khi mở khóa Booking & Đóng hàng.');
                              }}
                              className="keep-btn-style px-2.5 py-1 rounded bg-[#b45309] text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ShieldCheck className="w-3 h-3" /> Duyệt Cọc / L/C
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onAdvanceMilestone(ord, nextM.nextStatus)}
                              className="keep-btn-style px-2.5 py-1 rounded bg-[#16977f] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ArrowRightCircle className="w-3 h-3" /> {nextM.label}
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-8 opacity-75">
                    Chưa có Hợp đồng Ngoại thương nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editOrder && (() => {
        const stLow = String(editOrder.fulfillment_status || '').toLowerCase();
        const isSignedContract = Boolean(
          orderMetaMap[editOrder.order_id]?.is_locked ||
            stLow.includes('3.') ||
            stLow.includes('4.') ||
            stLow.includes('5.') ||
            stLow.includes('6.') ||
            stLow.includes('hoàn tất')
        );
        return (
          <ContractBookingModal
            data={data}
            order={editOrder}
            meta={editMeta}
            isLocked={isSignedContract}
            saving={saving}
            onChangeOrder={setEditOrder}
            onChangeMeta={setEditMeta}
            onClose={() => setEditOrder(null)}
            onSave={async () => {
              if (!isSignedContract && !editOrder.pod.trim()) {
                onToast('warning', 'Vui lòng nhập Cảng đến (POD).');
                return;
              }
              setSaving(true);
              try {
                if (isSignedContract) {
                  // Signed contract is immutable: keep original contract untouched and only record post-signing payment-gate status/notifications
                  const originalOrder = data.orders.find((o) => o.order_id === editOrder.order_id) || editOrder;
                  const resolvedIsLc = isLcPaymentOrder(originalOrder, editMeta);
                  const paymentStatusPatch: Partial<OrderLogisticsMeta> = {
                    payment_method_type: editMeta.payment_method_type || (resolvedIsLc ? 'L/C' : 'T/T'),
                    deposit_amount_usd: editMeta.deposit_amount_usd,
                    deposit_lc_date: editMeta.deposit_lc_date,
                    deposit_lc_ref: String(editMeta.deposit_lc_ref || '').trim(),
                    deposit_lc_bank: String(editMeta.deposit_lc_bank || '').trim(),
                    deposit_lc_note: editMeta.deposit_lc_note,
                    deposit_lc_doc_link: String(editMeta.deposit_lc_doc_link || '').trim(),
                    deposit_lc_status: editMeta.deposit_lc_status || (resolvedIsLc ? 'OPENED_LC' : 'RECEIVED_TT'),
                    payment_gate_verified: Boolean(editMeta.payment_gate_verified),
                    lc_chk_expiry: Boolean(editMeta.lc_chk_expiry),
                    lc_chk_latest_ship: Boolean(editMeta.lc_chk_latest_ship),
                    lc_chk_46a_docs: Boolean(editMeta.lc_chk_46a_docs),
                    lc_chk_21day_pres: Boolean(editMeta.lc_chk_21day_pres),
                  };
                  await onUpdateContractAndMeta(originalOrder, paymentStatusPatch);
                  const mergedMeta: OrderLogisticsMeta = { ...editMeta, ...paymentStatusPatch };
                  if (isPaymentGateCleared(originalOrder, mergedMeta)) {
                    onToast('success', `Đã duyệt Cổng Thanh toán cho ${originalOrder.contract_no} — đã mở khóa Tạo Booking!`);
                  } else if (isLcPaymentOrder(originalOrder, mergedMeta)) {
                    const missing: string[] = [];
                    if (!String(mergedMeta.deposit_lc_ref || '').trim()) missing.push('Số L/C (MT700)');
                    if (!String(mergedMeta.deposit_lc_bank || '').trim()) missing.push('Ngân hàng phát hành');
                    if (
                      !(
                        mergedMeta.lc_chk_expiry &&
                        mergedMeta.lc_chk_latest_ship &&
                        mergedMeta.lc_chk_46a_docs &&
                        mergedMeta.lc_chk_21day_pres
                      )
                    ) {
                      missing.push('đủ 4 mục kiểm tra L/C');
                    }
                    onToast(
                      'warning',
                      `Đã lưu nhưng CHƯA đạt Cổng L/C: thiếu ${missing.join(', ') || 'xác nhận duyệt L/C'}.`
                    );
                  } else {
                    const minDep = Math.round(toNum(originalOrder.contract_value) * 0.3 * 100) / 100;
                    const missing: string[] = [];
                    if (toNum(mergedMeta.deposit_amount_usd) < minDep) {
                      missing.push(`cọc ≥ 30% (${fmtUSD(minDep)})`);
                    }
                    if (!String(mergedMeta.deposit_lc_ref || '').trim()) {
                      missing.push('mã MT103/SWIFT');
                    }
                    if (!mergedMeta.payment_gate_verified) {
                      missing.push('tick "Đã xác nhận tiền vào TK USD"');
                    }
                    onToast(
                      'warning',
                      `Đã lưu nhưng CHƯA đạt Cổng T/T: cần ${missing.join(', ')}.`
                    );
                  }
                } else {
                  await onUpdateContractAndMeta(editOrder, editMeta);
                  onToast('success', `Đã cập nhật Hợp đồng ${editOrder.contract_no} & Cut-offs.`);
                }
                setEditOrder(null);
              } finally {
                setSaving(false);
              }
            }}
          />
        );
      })()}
    </div>
  );
};

interface ContractBookingModalProps {
  data: AppDataState;
  order: OrderMaster;
  meta: OrderLogisticsMeta;
  isLocked: boolean;
  saving: boolean;
  onChangeOrder: (o: OrderMaster) => void;
  onChangeMeta: (m: OrderLogisticsMeta) => void;
  onClose: () => void;
  onSave: () => Promise<void>;
}

const ContractBookingModal: React.FC<ContractBookingModalProps> = ({
  data,
  order,
  meta,
  isLocked,
  saving,
  onChangeOrder,
  onChangeMeta,
  onClose,
  onSave,
}) => {
  const cus = useMemo(
    () => data.consignees.find((c) => c.consignee_id === order.consignee_id),
    [data.consignees, order.consignee_id]
  );

  const [depositAmountStr, setDepositAmountStr] = useState<string>(() =>
    meta.deposit_amount_usd ? formatEditableNumber(meta.deposit_amount_usd, 2) : ''
  );

  useEffect(() => {
    setDepositAmountStr(meta.deposit_amount_usd ? formatEditableNumber(meta.deposit_amount_usd, 2) : '');
  }, [order.order_id]);

  const incotermOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; subLabel?: string }>();
    data.incoterms.forEach((h) => {
      const code = String(h.incoterms_code || '').trim().toUpperCase();
      if (!code) return;
      map.set(code, { value: code, label: code, subLabel: h.full_name || h.risk_transfer_point });
    });
    INCOTERMS_2020_MATRIX.forEach((r) => {
      if (!map.has(r.code)) {
        map.set(r.code, { value: r.code, label: r.code, subLabel: r.fullName });
      }
    });
    return Array.from(map.values());
  }, [data.incoterms]);

  const coFormOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string; subLabel?: string }>();
    data.lookups
      .filter((l) => /co|c\/o|origin/i.test(`${l.category} ${l.code} ${l.display_name_vie}`))
      .forEach((l) => {
        const val = l.display_name_vie || l.code;
        if (val) map.set(val.toUpperCase(), { value: val, label: val, subLabel: l.contract_text_eng || l.code });
      });
    [
      { value: 'Form B', label: 'Form B', subLabel: 'Non-preferential C/O (General)' },
      { value: 'Form D', label: 'Form D', subLabel: 'ATIGA (ASEAN)' },
      { value: 'Form E', label: 'Form E', subLabel: 'ACFTA (China)' },
      { value: 'Form AK', label: 'Form AK', subLabel: 'AKFTA / VKFTA (Korea)' },
      { value: 'Form AJ', label: 'Form AJ', subLabel: 'AJCEP / VJEPA (Japan)' },
      { value: 'Form EUR.1', label: 'Form EUR.1', subLabel: 'EVFTA (EU)' },
      { value: 'Form CPTPP', label: 'Form CPTPP', subLabel: 'CPTPP Member Countries' },
      { value: 'Form RCEP', label: 'Form RCEP', subLabel: 'RCEP Member Countries' },
      { value: 'Form AANZ', label: 'Form AANZ', subLabel: 'AANZFTA (Australia / NZ)' },
      { value: 'Form AI', label: 'Form AI', subLabel: 'AIFTA (India)' },
    ].forEach((d) => {
      if (!map.has(d.value.toUpperCase())) map.set(d.value.toUpperCase(), d);
    });
    return Array.from(map.values());
  }, [data.lookups]);

  const paymentOptions = useMemo(() => {
    const set = new Map<string, { value: string; label: string; subLabel?: string }>();
    data.lookups
      .filter((l) => String(l.category).toUpperCase().includes('PAYMENT'))
      .forEach((l) => {
        const val = l.contract_text_eng || l.display_name_vie;
        if (val) set.set(val.toLowerCase(), { value: val, label: val, subLabel: l.display_name_vie !== val ? l.display_name_vie : l.code });
      });
    [
      'T/T 30% Deposit / 70% against B/L copy',
      'T/T 100% in advance',
      'Irrevocable L/C at sight',
      'D/P at sight',
      'D/A 30 days',
    ].forEach((d) => {
      if (!set.has(d.toLowerCase())) set.set(d.toLowerCase(), { value: d, label: d });
    });
    return Array.from(set.values());
  }, [data.lookups]);

  const polOptions = useMemo(() => {
    const set = new Set<string>(['Cát Lái (HCMC)', 'Hải Phòng', 'Đà Nẵng', 'Cái Mép - Thị Vải']);
    data.schedules.forEach((s) => s.pol && set.add(s.pol.trim()));
    return Array.from(set).sort().map((v) => ({ value: v, label: v }));
  }, [data.schedules]);

  const podOptions = useMemo(() => {
    const countryLow = (cus?.country || '').trim().toLowerCase();
    const matched = data.schedules.filter((s) => !countryLow || s.country.trim().toLowerCase() === countryLow);
    const pool = matched.length > 0 ? matched : data.schedules;
    const map = new Map<string, { value: string; label: string; subLabel?: string }>();
    pool.forEach((s) => {
      if (!s.pod) return;
      const p = s.pod.trim();
      if (!map.has(p.toLowerCase())) {
        map.set(p.toLowerCase(), { value: p, label: p, subLabel: s.country || undefined });
      }
    });
    // Also include remaining PODs if country filter narrowed the list
    if (matched.length > 0 && matched.length < data.schedules.length) {
      data.schedules.forEach((s) => {
        if (!s.pod) return;
        const p = s.pod.trim();
        if (!map.has(p.toLowerCase())) {
          map.set(p.toLowerCase(), { value: p, label: p, subLabel: `${s.country || ''} (Khác quốc gia KH)` });
        }
      });
    }
    return Array.from(map.values());
  }, [data.schedules, cus?.country]);

  return (
    <div className="fixed inset-0 z-50 bg-[#07281c]/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5">
      <div className="bg-[#547d59] border-2 border-[#186635] rounded-t-2xl sm:rounded-2xl shadow-2xl w-full max-w-[100vw] sm:max-w-3xl max-h-[92dvh] overflow-y-auto overscroll-contain text-[#f4f8f5] mobile-safe-bottom">
        <div className="px-5 py-3.5 bg-[#0f4a33] border-b-2 border-[#186635] flex items-center justify-between">
          <div>
            <h4 className="text-sm sm:text-base font-extrabold text-[#fff5d6] flex items-center gap-2">
              {isLocked ? <Lock className="w-4 h-4 text-[#f4d98a]" /> : <FileCheck2 className="w-4 h-4 text-[#f4d98a]" />}
              {isLocked
                ? `Hợp đồng Ngoại thương Đã ký (Nguyên trạng · Chỉ đọc) · ${order.contract_no}`
                : `Chỉnh sửa Hợp đồng Ngoại thương · ${order.contract_no}`}
            </h4>
            {isLocked && (
              <p className="text-[11px] text-[#f4d98a] mt-0.5">
                Hợp đồng đã ký bất biến — không chỉnh sửa hay chèn thêm hạng mục vận hành/Booking vào HĐ. Cập nhật sau ký chỉ ghi nhận trạng thái thanh toán &amp; thông báo.
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="px-2.5 py-1 rounded bg-[#8c3b3b] text-white text-xs font-bold cursor-pointer">Đóng</button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {isLocked && (
            <div className="rounded-xl bg-[#fff5d6] border border-[#d4a017] text-[#07281c] px-3.5 py-2.5 flex items-start gap-2 text-[11px]">
              <Lock className="w-4 h-4 text-[#8c3b3b] shrink-0 mt-0.5" />
              <div>
                <div className="font-extrabold text-[#8c3b3b]">Hợp đồng đã ký — Khóa toàn bộ điều khoản thương mại</div>
                <div className="mt-0.5 opacity-90">
                  Mọi cập nhật sau ký (xác nhận Cọc T/T / L/C bên dưới, hoặc Đặt chỗ &amp; Cut-off tại mục <strong>Tạo Booking</strong>) chỉ cập nhật trạng thái vận hành &amp; thông báo, tuyệt đối không làm thay đổi nội dung Hợp đồng đã ký.
                </div>
              </div>
            </div>
          )}

          <div className="agri-card-inner p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold mb-1">KL Net Xác nhận (KG)</label>
              <input type="number" disabled={isLocked} value={order.nw_confirmed_kgs} onChange={(e) => onChangeOrder({ ...order, nw_confirmed_kgs: toNum(e.target.value) })} className="agri-input font-mono disabled:opacity-60" />
            </div>
            <div>
              <label className="block font-bold mb-1">Incoterm áp dụng</label>
              <SearchableCombo
                disabled={isLocked}
                value={order.applied_incoterm}
                onChange={(v) => onChangeOrder({ ...order, applied_incoterm: v.toUpperCase() })}
                options={incotermOptions}
                allowCustom
                placeholder="Chọn Incoterm..."
              />
            </div>
            <div>
              <label className="block font-bold mb-1">Giá trị HĐ (USD)</label>
              {isLocked ? (
                <input
                  type="text"
                  disabled
                  value={formatEditableNumber(order.contract_value, 2)}
                  className="agri-input font-mono font-bold disabled:opacity-75"
                />
              ) : (
                <input
                  type="number"
                  step="0.01"
                  value={order.contract_value}
                  onChange={(e) => onChangeOrder({ ...order, contract_value: toNum(e.target.value) })}
                  className="agri-input font-mono font-bold"
                />
              )}
            </div>
            <div>
              <label className="block font-bold mb-1">C/O Form</label>
              <SearchableCombo
                disabled={isLocked}
                value={order.co_form}
                onChange={(v) => onChangeOrder({ ...order, co_form: v })}
                options={coFormOptions}
                allowCustom
                placeholder="Chọn Form C/O..."
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-bold mb-1">Thanh toán</label>
              <SearchableCombo
                disabled={isLocked}
                value={order.payment_terms}
                onChange={(v) => onChangeOrder({ ...order, payment_terms: v })}
                options={paymentOptions}
                allowCustom
                placeholder="Chọn điều khoản thanh toán..."
              />
            </div>
            <div>
              <label className="block font-bold mb-1">POL (Cảng đi)</label>
              <SearchableCombo
                disabled={isLocked}
                value={order.pol}
                onChange={(v) => onChangeOrder({ ...order, pol: v })}
                options={polOptions}
                allowCustom
                placeholder="Chọn Cảng đi..."
              />
            </div>
            <div>
              <label className="block font-bold mb-1">POD (Cảng đến{cus?.country ? ` · ${cus.country}` : ''})</label>
              <SearchableCombo
                disabled={isLocked}
                value={order.pod}
                onChange={(v) => onChangeOrder({ ...order, pod: v })}
                options={podOptions}
                allowCustom
                placeholder="Chọn Cảng đến..."
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block font-bold mb-1">Đường dẫn Tệp Hợp đồng đã ký</label>
              <input
                disabled={isLocked}
                value={order.contract_link}
                onChange={(e) => onChangeOrder({ ...order, contract_link: e.target.value })}
                placeholder="orders/..."
                className="agri-input disabled:opacity-60"
              />
            </div>
          </div>

          {/* Payment Gate Status & Notification Panel (Post-signing status tracking without mutating the signed contract) */}
          {(() => {
            const isLc = isLcPaymentOrder(order, meta);
            const targetDeposit = Math.round(toNum(order.contract_value) * 0.3 * 100) / 100;
            const gateOk = isPaymentGateCleared(order, meta);
            const hasHandoverInfo = Boolean(
              meta.deposit_lc_status === 'RECEIVED_TT' ||
                meta.deposit_lc_status === 'OPENED_LC' ||
                meta.deposit_amount_usd ||
                meta.deposit_lc_ref ||
                meta.deposit_lc_bank ||
                meta.deposit_lc_note ||
                meta.deposit_lc_doc_link
            );
            const cleanDocUrl = String(meta.deposit_lc_doc_link || '').trim();
            const hasValidExternalUrl = /^https?:\/\//i.test(cleanDocUrl);
            return (
              <div className={`agri-card-inner p-3.5 space-y-2.5 border-2 ${gateOk ? 'border-[#16977f]' : 'border-[#b45309]'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-extrabold text-[#07281c] uppercase text-[11px] flex items-center gap-1.5">
                    <ShieldCheck className={`w-4 h-4 ${gateOk ? 'text-[#16977f]' : 'text-[#b45309]'}`} />
                    Trạng thái Thanh toán / Cọc &amp; L/C (Cổng xác nhận cuối — mở khóa Booking)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onChangeMeta({ ...meta, payment_method_type: 'T/T' })}
                      className={`px-2 py-0.5 rounded text-[10.5px] font-bold cursor-pointer ${!isLc ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-white/70 text-[#07281c]'}`}
                    >
                      Cọc T/T (30%)
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeMeta({ ...meta, payment_method_type: 'L/C' })}
                      className={`px-2 py-0.5 rounded text-[10.5px] font-bold cursor-pointer ${isLc ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-white/70 text-[#07281c]'}`}
                    >
                      L/C MT700
                    </button>
                  </div>
                </div>

                {hasHandoverInfo && (
                  <div className="rounded-lg bg-white/75 border border-[#186635]/30 px-3 py-2 text-[11px] text-[#07281c] space-y-1">
                    <div className="font-extrabold text-[#0f4a33] flex flex-wrap items-center justify-between gap-1">
                      <span>Thông tin Sales đã bàn giao</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          gateOk ? 'bg-[#16977f] text-white' : 'bg-[#b45309] text-white'
                        }`}
                      >
                        {gateOk ? 'Đã xác nhận' : 'Chờ XNK xác nhận'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3 gap-y-0.5 font-mono text-[10.5px]">
                      <div>Hình thức: <strong>{isLc ? 'L/C' : 'T/T'}</strong></div>
                      <div>Số tiền: <strong>{meta.deposit_amount_usd ? fmtUSD(meta.deposit_amount_usd) : '—'}</strong></div>
                      <div>Ngày: <strong>{meta.deposit_lc_date || '—'}</strong></div>
                      <div className="sm:col-span-2">MT103/Ref: <strong>{meta.deposit_lc_ref || '—'}</strong></div>
                      <div>NH: <strong className="font-sans">{meta.deposit_lc_bank || '—'}</strong></div>
                    </div>
                    {meta.deposit_lc_note && (
                      <div className="text-[10.5px] border-t border-[#186635]/15 pt-1">
                        <span className="font-bold">Ghi chú bàn giao:</span> {meta.deposit_lc_note}
                      </div>
                    )}
                    {hasValidExternalUrl && (
                      <div className="pt-0.5">
                        <a
                          href={cleanDocUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0f4a33] text-[#f4d98a] font-bold text-[10.5px] hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" /> Xem chứng từ đính kèm (link ngoài)
                        </a>
                      </div>
                    )}
                  </div>
                )}

                {!isLc ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <div>
                      <label className="block font-bold mb-1">Cọc T/T thực nhận (30% ≈ {fmtUSD(targetDeposit)})</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={depositAmountStr}
                        placeholder={formatEditableNumber(targetDeposit, 2)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setDepositAmountStr(raw);
                          const parsed = Math.round(parseLocaleNumber(raw) * 100) / 100;
                          onChangeMeta({ ...meta, payment_method_type: 'T/T', deposit_amount_usd: parsed, deposit_lc_status: 'RECEIVED_TT' });
                        }}
                        onBlur={() => {
                          if (!depositAmountStr.trim()) return;
                          const parsed = Math.round(parseLocaleNumber(depositAmountStr) * 100) / 100;
                          setDepositAmountStr(formatEditableNumber(parsed, 2));
                        }}
                        className="agri-input font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-bold mb-1">Mã điện chuyển tiền (MT103 / Bank Ref)</label>
                      <input
                        value={meta.deposit_lc_ref || ''}
                        placeholder="VD: FT2611280091"
                        onChange={(e) => onChangeMeta({ ...meta, payment_method_type: 'T/T', deposit_lc_ref: e.target.value })}
                        className="agri-input font-mono"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 p-2 rounded-lg bg-white/80 border border-[#186635]/40 font-bold text-[#07281c] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(meta.payment_gate_verified)}
                        onChange={(e) =>
                          onChangeMeta({
                            ...meta,
                            payment_method_type: 'T/T',
                            payment_gate_verified: e.target.checked,
                            deposit_lc_status: e.target.checked ? 'RECEIVED_TT' : meta.deposit_lc_status,
                          })
                        }
                        className="accent-[#0f4a33] w-4 h-4"
                      />
                      <span>Đã xác nhận tiền vào TK USD</span>
                    </label>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-bold mb-1">Số L/C (MT700 Reference)</label>
                        <input
                          value={meta.deposit_lc_ref || ''}
                          placeholder="VD: LC-2026-88991"
                          onChange={(e) => onChangeMeta({ ...meta, payment_method_type: 'L/C', deposit_lc_ref: e.target.value, deposit_lc_status: 'OPENED_LC' })}
                          className="agri-input font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold mb-1">Ngân hàng phát hành (Issuing Bank)</label>
                        <input
                          value={meta.deposit_lc_bank || ''}
                          placeholder="VD: MUFG Bank / SMBC"
                          onChange={(e) => onChangeMeta({ ...meta, payment_method_type: 'L/C', deposit_lc_bank: e.target.value })}
                          className="agri-input"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {(
                        [
                          ['lc_chk_expiry', '1. Expiry Date & Place hợp lệ'],
                          ['lc_chk_latest_ship', '2. Latest Shipment Date khả thi theo ETD'],
                          ['lc_chk_46a_docs', '3. 46A Documents Required khớp chứng từ'],
                          ['lc_chk_21day_pres', '4. 21-day Presentation Period (Field 48)'],
                        ] as const
                      ).map(([field, label]) => (
                        <label key={field} className="inline-flex items-center gap-2 p-1.5 rounded bg-white/80 border border-[#186635]/30 font-semibold text-[#07281c] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(meta[field])}
                            onChange={(e) => {
                              const nextMeta: OrderLogisticsMeta = { ...meta, payment_method_type: 'L/C', [field]: e.target.checked };
                              const all4 = Boolean(
                                nextMeta.lc_chk_expiry &&
                                  nextMeta.lc_chk_latest_ship &&
                                  nextMeta.lc_chk_46a_docs &&
                                  nextMeta.lc_chk_21day_pres
                              );
                              nextMeta.payment_gate_verified = all4;
                              if (all4) nextMeta.deposit_lc_status = 'OPENED_LC';
                              onChangeMeta(nextMeta);
                            }}
                            className="accent-[#0f4a33]"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-[#07281c] text-white font-bold cursor-pointer">Đóng</button>
            <button type="button" disabled={saving} onClick={onSave} className="agri-btn-gold px-5">
              {saving
                ? 'Loading...'
                : isLocked
                ? 'Cập nhật Trạng thái Thanh toán'
                : 'Lưu Hợp đồng Ngoại thương'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface BookingSetupModalProps {
  data: AppDataState;
  order: OrderMaster;
  meta: OrderLogisticsMeta;
  saving: boolean;
  onChangeOrder: (o: OrderMaster) => void;
  onChangeMeta: (m: OrderLogisticsMeta) => void;
  onClose: () => void;
  onSave: () => Promise<void>;
}

const BookingSetupModal: React.FC<BookingSetupModalProps> = ({
  data,
  order,
  meta,
  saving,
  onChangeOrder,
  onChangeMeta,
  onClose,
  onSave,
}) => {
  const cus = useMemo(
    () => data.consignees.find((c) => c.consignee_id === order.consignee_id),
    [data.consignees, order.consignee_id]
  );
  const prop = useMemo(
    () => data.proposals.find((p) => p.order_id === order.order_id),
    [data.proposals, order.order_id]
  );

  const isFwd = meta.booking_source === 'FWD';
  const lockedChannel = meta.booking_channel_locked || '';
  const isCarrierLockedOut = lockedChannel === 'FWD';
  const isFwdLockedOut = lockedChannel === 'CARRIER';
  const emailMode: 'REPLY' | 'NEW' = meta.booking_email_mode === 'REPLY' ? 'REPLY' : 'NEW';
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [hasBookingNoteReceived, setHasBookingNoteReceived] = useState<boolean>(() =>
    Boolean(
      meta.cy_cutoff ||
        meta.cfs_cutoff ||
        meta.si_cutoff ||
        meta.vgm_cutoff ||
        meta.customs_cutoff ||
        meta.draft_bl_cutoff
    )
  );

  const scheduleOptions = useMemo(() => {
    const countryLow = (cus?.country || '').trim().toLowerCase();
    const sorted = data.schedules.slice().sort((a, b) => {
      const aMatch = countryLow && a.country.trim().toLowerCase() === countryLow ? 0 : 1;
      const bMatch = countryLow && b.country.trim().toLowerCase() === countryLow ? 0 : 1;
      return aMatch - bMatch;
    });
    return sorted.map((s) => ({
      value: s.schedule_id,
      label: `${s.schedule_id} · ${s.shipping_line} (${deduplicatePortName(s.pol)} → ${deduplicatePortName(s.pod)})`,
      subLabel: `${s.country} · ${s.vessel || '-'} ${s.voyage || ''} · ETD ${s.etd || '-'}`,
    }));
  }, [data.schedules, cus?.country]);

  const commodityLabel = useMemo(() => {
    const skus = String(order.sku_code || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (skus.length === 0) return 'Vietnamese Agricultural Products';
    const names = skus
      .map((sku) => {
        const p = data.products.find((x) => x.sku_code.trim().toLowerCase() === sku.toLowerCase());
        return p?.product_name_eng || p?.product_name_vie || '';
      })
      .filter(Boolean);
    return names.length > 0 ? names.join(', ') : 'Vietnamese Agricultural Products';
  }, [data.products, order.sku_code]);

  const defaultEmailSubject = useMemo(() => {
    const base = `Booking Request - ${order.contract_no} (${order.order_id}) | ${deduplicatePortName(order.pol)} -> ${deduplicatePortName(order.pod)} | ${prop?.container_type || meta.cargo_mode || (isFwd ? 'LCL' : 'FCL')}`;
    if (emailMode === 'REPLY') {
      const existing = (meta.booking_email_subject || '').trim();
      if (existing) return /^re:/i.test(existing) ? existing : `Re: ${existing}`;
      return `Re: ${base}`;
    }
    return (meta.booking_email_subject || '').trim() || base;
  }, [emailMode, meta.booking_email_subject, order.contract_no, order.order_id, order.pol, order.pod, prop?.container_type, meta.cargo_mode, isFwd]);

  const defaultBookingEmailBody = useMemo(() => {
    const partnerName = meta.fwd_name || (isFwd ? 'Forwarder Operations Team' : 'Carrier Booking Desk');
    const lines: Array<string | null> = [
      `Dear ${partnerName},`,
      '',
      emailMode === 'REPLY'
        ? `Following up on our quotation email thread${meta.booking_email_thread_id ? ` (Ref/Thread: ${meta.booking_email_thread_id})` : ''}, we would like to confirm the booking for the shipment below:`
        : `We would like to place a booking request for the following export shipment:`,
      '',
      `- Shipper: GREEN AGRICULTURAL PRODUCTS EXPORT CO., LTD`,
      `- Contract / Order Ref: ${order.contract_no} / ${order.order_id}`,
      `- Commodity: ${commodityLabel}`,
      `- Net Weight / Volume: ${fmtNumber(order.nw_confirmed_kgs)} KG${prop?.total_cbm ? ` / ${prop.total_cbm} CBM` : ''}`,
      `- Mode / Container Plan: ${prop?.container_type || meta.cargo_mode || (isFwd ? 'LCL via FWD' : 'FCL Direct Carrier')}`,
      `- Route: ${deduplicatePortName(order.pol)} -> ${deduplicatePortName(order.pod)}`,
      `- Target ETD / ETA: ${meta.etd_date || 'ASAP'} / ${meta.eta_date || 'TBC'}`,
      !isFwd && meta.ves_voy ? `- Requested Vessel / Voyage: ${meta.ves_voy}` : null,
      !isFwd && meta.empty_pickup_depot ? `- Preferred Empty Pick-up Depot: ${meta.empty_pickup_depot}` : null,
      !isFwd && meta.cy_dropoff_depot ? `- CY Drop-off: ${meta.cy_dropoff_depot}` : null,
      isFwd && meta.cfs_warehouse ? `- CFS Warehouse: ${meta.cfs_warehouse}` : null,
      meta.reefer_temp ? `- Reefer Setting: ${meta.reefer_temp}` : null,
      meta.booking_note ? `- Remarks / Portal Ref: ${meta.booking_note}` : null,
      '',
      'Kindly confirm the vessel/voyage, issue the official Booking Confirmation (Booking Note), and advise all partner-issued Cut-off times (CY/CFS, S/I, VGM, Customs, Draft B/L) along with applicable Free Time (DEM/DET).',
      '',
      'Best regards,',
      'XNK & Logistics Department',
      'GREEN AGRICULTURAL PRODUCTS EXPORT CO., LTD',
    ];
    return lines.filter((l): l is string => l !== null).join('\n');
  }, [meta, isFwd, emailMode, order, commodityLabel, prop]);

  const [emailBodyDraft, setEmailBodyDraft] = useState(defaultBookingEmailBody);
  const [emailBodyEdited, setEmailBodyEdited] = useState(false);

  const effectiveEmailBody = emailBodyEdited ? emailBodyDraft : defaultBookingEmailBody;

  const handleOpenGmailBooking = () => {
    const to = (meta.booking_contact_email || '').trim();
    const cc = emailMode === 'REPLY' && meta.booking_reply_all ? (meta.booking_cc_emails || '').trim() : (meta.booking_cc_emails || '').trim();
    const gmailUrl = new URL('https://mail.google.com/mail/');
    gmailUrl.searchParams.set('view', 'cm');
    gmailUrl.searchParams.set('fs', '1');
    if (to) gmailUrl.searchParams.set('to', to);
    if (cc) gmailUrl.searchParams.set('cc', cc);
    gmailUrl.searchParams.set('su', defaultEmailSubject);
    gmailUrl.searchParams.set('body', effectiveEmailBody);
    window.open(gmailUrl.toString(), '_blank', 'noopener,noreferrer');
    onChangeMeta({
      ...meta,
      booking_email_sent_at: new Date().toISOString(),
      booking_channel_locked: isFwd ? 'FWD' : 'CARRIER',
    });
  };

  const handleOpenMailtoBooking = () => {
    const to = (meta.booking_contact_email || '').trim();
    const cc = (meta.booking_cc_emails || '').trim();
    const params = new URLSearchParams();
    if (cc) params.set('cc', cc);
    params.set('subject', defaultEmailSubject);
    params.set('body', effectiveEmailBody);
    window.location.href = `mailto:${encodeURIComponent(to)}?${params.toString()}`;
    onChangeMeta({
      ...meta,
      booking_email_sent_at: new Date().toISOString(),
      booking_channel_locked: isFwd ? 'FWD' : 'CARRIER',
    });
  };

  const handleScanGmailInbox = () => {
    const q = encodeURIComponent(
      [meta.booking_email_thread_id, meta.fwd_name, order.order_id, deduplicatePortName(order.pod)]
        .filter(Boolean)
        .join(' ')
    );
    window.open(`https://mail.google.com/mail/u/0/#search/${q}`, '_blank', 'noopener,noreferrer');
  };

  const [threadProvider, setThreadProvider] = useState<'gmail' | 'outlook'>(
    meta.booking_email_provider === 'outlook' ? 'outlook' : 'gmail'
  );
  const [threadSearching, setThreadSearching] = useState(false);
  const [threadResults, setThreadResults] = useState<
    Array<{
      provider: 'gmail' | 'outlook';
      threadId: string;
      messageId: string;
      rfcMessageId: string;
      subject: string;
      from: string;
      to: string;
      cc: string;
      date: string;
      snippet: string;
    }>
  >([]);
  const [threadApiNote, setThreadApiNote] = useState('');
  const [creatingDraft, setCreatingDraft] = useState(false);
  const [gmailConnected, setGmailConnected] = useState<{ connected: boolean; email?: string }>({ connected: false });
  const [gmailConnecting, setGmailConnecting] = useState(false);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token || '';
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/gmail-status', { headers });
        if (!res.ok || !active) return;
        const json = await res.json();
        if (active) {
          setGmailConnected({ connected: Boolean(json?.connected), email: json?.email || undefined });
        }
      } catch {
        // ignore status check errors when offline/local
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleConnectGmail = async () => {
    setGmailConnecting(true);
    setThreadApiNote('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/gmail-oauth-start', { headers });
      const dataRes = await res.json();
      if (!res.ok || !dataRes?.url) {
        setThreadApiNote(dataRes?.error || 'Không thể khởi tạo kết nối Gmail OAuth.');
        return;
      }
      window.location.href = dataRes.url;
    } catch (err: any) {
      setThreadApiNote(err?.message || 'Lỗi kết nối /api/gmail-oauth-start.');
    } finally {
      setGmailConnecting(false);
    }
  };

  const handleSearchEmailThreads = async () => {
    setThreadSearching(true);
    setThreadApiNote('');
    try {
      const authHeaders = await getAuthHeaders();
      const q = [meta.booking_contact_email, meta.fwd_name, order.contract_no, order.order_id, deduplicatePortName(order.pod)]
        .filter(Boolean)
        .slice(0, 2)
        .join(' ');
      const res = await fetch('/api/email-thread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          action: 'search',
          provider: threadProvider,
          query: q,
          maxResults: 6,
        }),
      });
      const dataRes = await res.json();
      if (!res.ok || !dataRes.success) {
        setThreadResults([]);
        setThreadApiNote(dataRes.error || 'Không thể tìm email gốc qua API.');
        return;
      }
      const list = Array.isArray(dataRes.threads) ? dataRes.threads : [];
      setThreadResults(list);
      if (list.length === 0) {
        setThreadApiNote('Không tìm thấy email báo giá phù hợp. Hãy nhập từ khóa email/tên đối tác rồi thử lại.');
      }
    } catch (err: any) {
      setThreadApiNote(err?.message || 'Lỗi kết nối /api/email-thread.');
    } finally {
      setThreadSearching(false);
    }
  };

  const handleCreateReplyDraft = async () => {
    setCreatingDraft(true);
    setThreadApiNote('');
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/email-thread', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          action: 'create_draft',
          provider: threadProvider,
          threadId: meta.booking_email_thread_id || '',
          messageId: meta.booking_email_message_id || '',
          rfcMessageId: meta.booking_rfc_message_id || '',
          subject: meta.booking_email_subject ?? defaultEmailSubject,
          to: (meta.booking_contact_email || '').trim(),
          cc: (meta.booking_cc_emails || '').trim(),
          body: effectiveEmailBody,
          replyAll: Boolean(meta.booking_reply_all),
        }),
      });
      const dataRes = await res.json();
      if (!res.ok || !dataRes.success) {
        setThreadApiNote(dataRes.error || 'Không thể tạo Reply Draft.');
        return;
      }
      onChangeMeta({
        ...meta,
        booking_email_provider: dataRes.provider || threadProvider,
        booking_email_thread_id: dataRes.threadId || meta.booking_email_thread_id,
        booking_email_draft_id: dataRes.draftId || '',
        booking_email_draft_url: dataRes.draftUrl || '',
        booking_channel_locked: isFwd ? 'FWD' : 'CARRIER',
      });
      setThreadApiNote(
        `Đã tạo Draft Reply trong đúng luồng ${threadProvider === 'outlook' ? 'Outlook / M365' : 'Gmail / Workspace'}!`
      );
    } catch (err: any) {
      setThreadApiNote(err?.message || 'Lỗi kết nối /api/email-thread.');
    } finally {
      setCreatingDraft(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#07281c]/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-[#547d59] border-2 border-[#186635] rounded-t-2xl sm:rounded-2xl w-full max-w-[100vw] sm:max-w-3xl max-h-[92dvh] overflow-y-auto overscroll-contain text-[#f4f8f5] shadow-2xl mobile-safe-bottom">
        <div className="px-5 py-3.5 bg-[#0f4a33] border-b border-[#186635] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
              <Ship className="w-4 h-4 text-[#f4d98a]" />
              {meta.bk_no ? 'Cập nhật Booking Vận tải' : 'Tạo Booking Vận tải Mới'} · {order.contract_no}
            </h3>
            <p className="text-[11px] text-[#d2ebe0] mt-0.5">
              {order.order_id} · {cus?.consignee_name || order.consignee_id} · {order.applied_incoterm} ·{' '}
              {fmtNumber(order.nw_confirmed_kgs)} KG ({prop?.container_type || meta.cargo_mode || 'FCL'})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded bg-[#8c3b3b] text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Đóng
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* 2-Way Cross-Lock Banner */}
          {lockedChannel && (
            <div className="rounded-xl bg-[#07281c]/70 border border-[#f4d98a]/70 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 text-[#fff5d6]">
                <Lock className="w-3.5 h-3.5 text-[#f4d98a] shrink-0" />
                <span>
                  Khóa 1 đơn = 1 đối tác đặt chỗ:{' '}
                  <strong className="text-[#f4d98a]">
                    {lockedChannel === 'CARRIER'
                      ? `Hãng tàu trực tiếp (${meta.fwd_name || 'FCL'})`
                      : `Forwarder (${meta.fwd_name || 'FWD / LCL'})`}
                  </strong>{' '}
                  — kênh còn lại đã được khóa để tránh trùng Booking.
                </span>
              </div>
              <button
                type="button"
                onClick={() => onChangeMeta({ ...meta, booking_channel_locked: '' })}
                className="px-2.5 py-1 rounded-lg bg-[#f4d98a] text-[#07281c] font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Unlock className="w-3 h-3" /> Mở khóa / Đổi kênh
              </button>
            </div>
          )}

          {/* Two Parallel Booking Flows Switch with 2-Way Cross-Locking */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isCarrierLockedOut}
              onClick={() =>
                onChangeMeta({
                  ...meta,
                  booking_source: 'CARRIER',
                  booking_channel_locked: 'CARRIER',
                })
              }
              className={`p-3 rounded-xl border-2 text-left transition ${
                isCarrierLockedOut
                  ? 'opacity-45 cursor-not-allowed bg-[#07281c]/25 border-[#186635]/50 text-[#d2ebe0]'
                  : !isFwd
                  ? 'bg-[#0f4a33] border-[#f4d98a] text-[#fff5d6] cursor-pointer'
                  : 'bg-[#07281c]/35 border-[#186635] text-[#d2ebe0] hover:bg-[#0f4a33]/60 cursor-pointer'
              }`}
            >
              <div className="font-extrabold flex items-center justify-between gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5">
                  <Ship className="w-4 h-4 text-[#f4d98a]" />
                  Đặt trực tiếp Hãng tàu (FCL)
                </span>
                {isCarrierLockedOut && <Lock className="w-3.5 h-3.5 text-[#f4d98a]" />}
              </div>
              <div className="text-[10.5px] opacity-80 mt-0.5">
                {isCarrierLockedOut
                  ? 'Đã khóa vì đang chọn FWD (Bấm Mở khóa ở trên để chuyển).'
                  : 'Chọn lịch tàu shipping_schedule, e-Booking Portal, bãi cấp rỗng, hạ CY & Cut-off từ BC'}
              </div>
            </button>
            <button
              type="button"
              disabled={isFwdLockedOut}
              onClick={() =>
                onChangeMeta({
                  ...meta,
                  booking_source: 'FWD',
                  booking_channel_locked: 'FWD',
                })
              }
              className={`p-3 rounded-xl border-2 text-left transition ${
                isFwdLockedOut
                  ? 'opacity-45 cursor-not-allowed bg-[#07281c]/25 border-[#186635]/50 text-[#d2ebe0]'
                  : isFwd
                  ? 'bg-[#0f4a33] border-[#f4d98a] text-[#fff5d6] cursor-pointer'
                  : 'bg-[#07281c]/35 border-[#186635] text-[#d2ebe0] hover:bg-[#0f4a33]/60 cursor-pointer'
              }`}
            >
              <div className="font-extrabold flex items-center justify-between gap-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-[#f4d98a]" />
                  Đặt qua Forwarder (FWD / LCL)
                </span>
                {isFwdLockedOut && <Lock className="w-3.5 h-3.5 text-[#f4d98a]" />}
              </div>
              <div className="text-[10.5px] opacity-80 mt-0.5">
                {isFwdLockedOut
                  ? 'Đã khóa vì đang chọn Hãng tàu trực tiếp (Bấm Mở khóa ở trên để chuyển).'
                  : 'Nhập tên FWD, số Booking FWD, kho CFS nhận hàng & lịch CFS Cut-off từ Booking Note'}
              </div>
            </button>
          </div>

          {!isFwd ? (
            <div className="agri-card-inner p-4 space-y-3">
              <div className="font-extrabold text-[#07281c] uppercase text-[11px]">
                Thông tin Booking Trực tiếp Hãng tàu (FCL · e-Booking / Email)
              </div>
              <div>
                <label className="block font-bold mb-1">Chọn Lịch tàu (shipping_schedule)</label>
                <SearchableCombo
                  value={meta.schedule_id || ''}
                  onChange={(sid) => {
                    const sch = data.schedules.find((s) => s.schedule_id === sid);
                    if (sch) {
                      onChangeOrder({
                        ...order,
                        pol: sch.pol || order.pol,
                        pod: sch.pod || order.pod,
                      });
                      onChangeMeta({
                        ...meta,
                        booking_source: 'CARRIER',
                        booking_channel_locked: 'CARRIER',
                        schedule_id: sid,
                        fwd_name: sch.shipping_line || meta.fwd_name,
                        ves_voy: [sch.vessel, sch.voyage].filter(Boolean).join(' / ') || meta.ves_voy,
                        etd_date: sch.etd || meta.etd_date,
                        eta_date: sch.eta || meta.eta_date,
                      });
                    } else {
                      onChangeMeta({ ...meta, schedule_id: sid });
                    }
                  }}
                  options={scheduleOptions}
                  allowCustom={false}
                  placeholder="Chọn lịch tàu để tự điền Hãng tàu, Tàu/Chuyến, ETD/ETA..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold mb-1">Số Booking Hãng tàu *</label>
                  <input
                    value={meta.carrier_bk_no || meta.bk_no || ''}
                    placeholder="VD: BK-MAEU-260412"
                    onChange={(e) =>
                      onChangeMeta({
                        ...meta,
                        booking_source: 'CARRIER',
                        booking_channel_locked: 'CARRIER',
                        carrier_bk_no: e.target.value,
                        bk_no: e.target.value,
                      })
                    }
                    className="agri-input font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Hãng tàu (Carrier)</label>
                  <input
                    value={meta.fwd_name || ''}
                    placeholder="VD: MAERSK / ONE / CMA CGM"
                    onChange={(e) => onChangeMeta({ ...meta, fwd_name: e.target.value })}
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Tên Tàu / Chuyến (Ves / Voy)</label>
                  <input
                    value={meta.ves_voy || ''}
                    placeholder="VD: MAERSK JAKARTA / 614N"
                    onChange={(e) => onChangeMeta({ ...meta, ves_voy: e.target.value })}
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Bãi cấp Cont rỗng (Empty Pick-up Depot)</label>
                  <input
                    value={meta.empty_pickup_depot || ''}
                    placeholder="VD: Depot Tân Cảng Mỹ Thủy / Suối Tiên"
                    onChange={(e) => onChangeMeta({ ...meta, empty_pickup_depot: e.target.value })}
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Bãi hạ Cont hàng (CY Drop-off)</label>
                  <input
                    value={meta.cy_dropoff_depot || ''}
                    placeholder="VD: Cảng Cát Lái (HCMC) / Cái Mép"
                    onChange={(e) => onChangeMeta({ ...meta, cy_dropoff_depot: e.target.value })}
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Số Container / Seal</label>
                  <input
                    value={meta.cont_seal_list || ''}
                    placeholder="VD: MSKU1234567 / SL88991"
                    onChange={(e) => onChangeMeta({ ...meta, cont_seal_list: e.target.value })}
                    className="agri-input font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">ETD (Ngày tàu chạy)</label>
                  <input
                    type="date"
                    value={meta.etd_date || ''}
                    onChange={(e) => onChangeMeta({ ...meta, etd_date: e.target.value })}
                    className="agri-input font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">ETA (Ngày tàu đến)</label>
                  <input
                    type="date"
                    value={meta.eta_date || ''}
                    onChange={(e) => onChangeMeta({ ...meta, eta_date: e.target.value })}
                    className="agri-input font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Nhiệt độ Reefer (nếu hàng lạnh)</label>
                  <input
                    value={meta.reefer_temp || ''}
                    placeholder="VD: -18°C / +12°C, Vent 25%"
                    onChange={(e) => onChangeMeta({ ...meta, reefer_temp: e.target.value })}
                    className="agri-input font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1">
                  Cổng e-Booking Hãng tàu / Mã yêu cầu / Ghi chú Free Time (DEM/DET)
                </label>
                <input
                  value={meta.booking_note || ''}
                  placeholder="VD: https://maersk.com/booking/... · Yêu cầu 14 ngày Free DEM/DET, duyệt hàng lạnh..."
                  onChange={(e) => onChangeMeta({ ...meta, booking_note: e.target.value })}
                  className="agri-input"
                />
              </div>

              <div className="pt-2 border-t border-[#186635]/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-[#07281c] uppercase text-[10.5px]">
                      Các mốc Cut-off trên Booking Note (Do Hãng tàu cấp)
                    </div>
                    <p className="text-[10.5px] opacity-75">
                      Không tự ấn định khi tạo yêu cầu đặt chỗ — chỉ ghi nhận sau khi nhận Booking Note từ Hãng tàu.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#d7eee4] border border-[#186635]/50 font-bold text-[#07281c] cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={hasBookingNoteReceived}
                      onChange={(e) => setHasBookingNoteReceived(e.target.checked)}
                      className="accent-[#0f4a33]"
                    />
                    <span>Đã nhận Booking Note (Cập nhật Cut-off)</span>
                  </label>
                </div>
                {hasBookingNoteReceived && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      ['CY Cut-off (Hạ bãi)', 'cy_cutoff'],
                      ['S/I Cut-off', 'si_cutoff'],
                      ['VGM Cut-off', 'vgm_cutoff'],
                      ['Customs / Vào sổ tàu', 'customs_cutoff'],
                      ['Draft B/L Cut-off', 'draft_bl_cutoff'],
                    ].map(([label, key]) => (
                      <div key={key}>
                        <label className="block font-bold mb-1">{label}</label>
                        <input
                          type="datetime-local"
                          value={(meta as any)[key] || ''}
                          onChange={(e) => onChangeMeta({ ...meta, [key]: e.target.value })}
                          className="agri-input font-mono text-xs"
                        />
                        {(() => {
                          const cd = formatCutoffCountdown((meta as any)[key]);
                          if (!cd) return null;
                          return (
                            <div
                              className={`mt-0.5 text-[10px] font-mono font-bold ${
                                cd.tone === 'danger'
                                  ? 'text-[#8c3b3b]'
                                  : cd.tone === 'warning'
                                  ? 'text-[#b45309]'
                                  : 'text-[#0f4a33]'
                              }`}
                            >
                              {cd.label}
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="agri-card-inner p-4 space-y-3">
              <div className="font-extrabold text-[#07281c] uppercase text-[11px]">
                Thông tin Booking qua Forwarder (FWD) · Cut-off cập nhật từ Booking Note FWD
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Tên Forwarder (FWD Name) *</label>
                  <input
                    value={meta.fwd_name || ''}
                    placeholder="VD: Kuehne+Nagel / ITL / Gemadept Logistics"
                    onChange={(e) =>
                      onChangeMeta({ ...meta, booking_source: 'FWD', booking_channel_locked: 'FWD', fwd_name: e.target.value })
                    }
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Số Booking FWD (Booking No.) *</label>
                  <input
                    value={meta.fwd_bk_no || meta.bk_no || ''}
                    placeholder="VD: FWD-HCM-2026-0881"
                    onChange={(e) =>
                      onChangeMeta({
                        ...meta,
                        booking_source: 'FWD',
                        booking_channel_locked: 'FWD',
                        fwd_bk_no: e.target.value,
                        bk_no: e.target.value,
                      })
                    }
                    className="agri-input font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Kho CFS nhận hàng (CFS Warehouse)</label>
                  <input
                    value={meta.cfs_warehouse || ''}
                    placeholder="VD: Kho CFS số 3 - Cảng Cát Lái"
                    onChange={(e) => onChangeMeta({ ...meta, cfs_warehouse: e.target.value })}
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Đại lý tại cảng đến (POD Agent)</label>
                  <input
                    value={meta.pod_agent || ''}
                    placeholder="VD: Japan Freight Agency Co., Ltd"
                    onChange={(e) => onChangeMeta({ ...meta, pod_agent: e.target.value })}
                    className="agri-input"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">ETD dự kiến</label>
                  <input
                    type="date"
                    value={meta.etd_date || ''}
                    onChange={(e) => onChangeMeta({ ...meta, etd_date: e.target.value })}
                    className="agri-input font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">ETA dự kiến</label>
                  <input
                    type="date"
                    value={meta.eta_date || ''}
                    onChange={(e) => onChangeMeta({ ...meta, eta_date: e.target.value })}
                    className="agri-input font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold mb-1">Ghi chú giao nhận / Free Time / FWD</label>
                <input
                  value={meta.booking_note || ''}
                  placeholder="VD: Giao hàng vào cổng B, liên hệ anh Hùng kho CFS, xin xác nhận Free Time..."
                  onChange={(e) => onChangeMeta({ ...meta, booking_note: e.target.value })}
                  className="agri-input"
                />
              </div>

              <div className="pt-2 border-t border-[#186635]/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-[#07281c] uppercase text-[10.5px]">
                      Các mốc Cut-off trên Booking Note (Do FWD cấp)
                    </div>
                    <p className="text-[10.5px] opacity-75">
                      Không tự ấn định khi tạo yêu cầu đặt chỗ — chỉ ghi nhận sau khi nhận Booking Note từ FWD.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#d7eee4] border border-[#186635]/50 font-bold text-[#07281c] cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={hasBookingNoteReceived}
                      onChange={(e) => setHasBookingNoteReceived(e.target.checked)}
                      className="accent-[#0f4a33]"
                    />
                    <span>Đã nhận Booking Note (Cập nhật Cut-off)</span>
                  </label>
                </div>
                {hasBookingNoteReceived && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      ['CFS Cut-off (LCL)', 'cfs_cutoff'],
                      ['CY Cut-off (FCL)', 'cy_cutoff'],
                      ['S/I Cut-off', 'si_cutoff'],
                      ['VGM Cut-off', 'vgm_cutoff'],
                      ['Customs / Vào sổ tàu', 'customs_cutoff'],
                      ['Draft B/L Cut-off', 'draft_bl_cutoff'],
                    ].map(([label, key]) => (
                      <div key={key}>
                        <label className="block font-bold mb-1">{label}</label>
                        <input
                          type="datetime-local"
                          value={(meta as any)[key] || ''}
                          onChange={(e) => onChangeMeta({ ...meta, [key]: e.target.value })}
                          className="agri-input font-mono text-xs"
                        />
                        {(() => {
                          const cd = formatCutoffCountdown((meta as any)[key]);
                          if (!cd) return null;
                          return (
                            <div
                              className={`mt-0.5 text-[10px] font-mono font-bold ${
                                cd.tone === 'danger'
                                  ? 'text-[#8c3b3b]'
                                  : cd.tone === 'warning'
                                  ? 'text-[#b45309]'
                                  : 'text-[#0f4a33]'
                              }`}
                            >
                              {cd.label}
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Flexible Booking Email / Reply Composer with Pre-Filled Directly Editable Body */}
          <div className="agri-card-inner p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold text-[#07281c] uppercase text-[11px] flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-[#0f4a33]" />
                Email Đặt chỗ ({isFwd ? 'Forwarder' : 'Hãng tàu'})
              </div>
              <div className="inline-flex rounded-lg overflow-hidden border border-[#186635]">
                <button
                  type="button"
                  onClick={() => onChangeMeta({ ...meta, booking_email_mode: 'REPLY' })}
                  className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                    emailMode === 'REPLY' ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-white text-[#07281c]'
                  }`}
                >
                  Reply luồng Email báo giá
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMeta({ ...meta, booking_email_mode: 'NEW' })}
                  className={`px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                    emailMode === 'NEW' ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-white text-[#07281c]'
                  }`}
                >
                  Soạn Email mới (Zalo / ĐT)
                </button>
              </div>
            </div>

            {emailMode === 'REPLY' && (
              <div className="space-y-2 bg-white/75 p-2.5 rounded-lg border border-[#186635]/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg overflow-hidden border border-[#186635]/60">
                      <button
                        type="button"
                        onClick={() => setThreadProvider('gmail')}
                        className={`px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                          threadProvider === 'gmail' ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-white text-[#07281c]'
                        }`}
                      >
                        Gmail / Workspace
                      </button>
                      <button
                        type="button"
                        onClick={() => setThreadProvider('outlook')}
                        className={`px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                          threadProvider === 'outlook' ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-white text-[#07281c]'
                        }`}
                      >
                        Outlook / M365
                      </button>
                    </div>
                    {threadProvider === 'gmail' && (
                      <button
                        type="button"
                        disabled={gmailConnecting}
                        onClick={handleConnectGmail}
                        className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                          gmailConnected.connected
                            ? 'bg-[#e2f2eb] text-[#0f4a33] border-[#16977f]'
                            : 'bg-[#f4d98a] text-[#07281c] border-[#d4a017]'
                        }`}
                      >
                        {gmailConnecting
                          ? 'Đang mở Google...'
                          : gmailConnected.connected
                          ? gmailConnected.email
                            ? `Đã kết nối: ${gmailConnected.email}`
                            : 'Đã kết nối Gmail'
                          : 'Kết nối Gmail'}
                      </button>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 font-bold text-[#07281c] cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={Boolean(meta.booking_reply_all)}
                      onChange={(e) => onChangeMeta({ ...meta, booking_reply_all: e.target.checked })}
                      className="accent-[#0f4a33]"
                    />
                    <span>Reply All (CC)</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-6">
                    <label className="block font-bold mb-1">Mã luồng / Tiêu đề email báo giá gốc</label>
                    <input
                      value={meta.booking_email_thread_id || ''}
                      placeholder="VD: Thread ID hoặc chọn từ nút Tìm mail gốc..."
                      onChange={(e) => onChangeMeta({ ...meta, booking_email_thread_id: e.target.value })}
                      className="agri-input font-mono text-[11px]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      disabled={threadSearching}
                      onClick={handleSearchEmailThreads}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0f4a33] text-[#f4d98a] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer hover:bg-[#07281c] disabled:opacity-60"
                    >
                      {threadSearching ? 'Đang tìm...' : 'Tìm mail gốc (API)'}
                    </button>
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      disabled={creatingDraft}
                      onClick={handleCreateReplyDraft}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#16977f] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer hover:bg-[#0f6f5d] disabled:opacity-60"
                    >
                      {creatingDraft ? 'Đang tạo...' : 'Tạo Draft Reply'}
                    </button>
                  </div>
                </div>

                {threadProvider === 'gmail' && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleScanGmailInbox}
                      className="text-[10.5px] font-bold text-[#0f4a33] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" /> Mở tìm kiếm thủ công trên Gmail
                    </button>
                  </div>
                )}

                {threadApiNote && (
                  <div className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md bg-[#0f4a33]/10 text-[#07281c] border border-[#186635]/30 flex flex-wrap items-center justify-between gap-2">
                    <span>{threadApiNote}</span>
                    {meta.booking_email_draft_url && (
                      <a
                        href={meta.booking_email_draft_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-extrabold text-[#0f4a33] underline inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" /> Mở Draft để duyệt &amp; gửi
                      </a>
                    )}
                  </div>
                )}

                {threadResults.length > 0 && (
                  <div className="space-y-1 max-h-44 overflow-y-auto pr-1">
                    {threadResults.map((item) => {
                      const active = meta.booking_email_thread_id === item.threadId && meta.booking_email_message_id === item.messageId;
                      return (
                        <button
                          key={`${item.provider}-${item.messageId}`}
                          type="button"
                          onClick={() => {
                            const emailMatch = item.from.match(/<([^>]+)>/);
                            const senderEmail = (emailMatch ? emailMatch[1] : item.from).trim();
                            onChangeMeta({
                              ...meta,
                              booking_email_provider: item.provider,
                              booking_email_thread_id: item.threadId,
                              booking_email_message_id: item.messageId,
                              booking_rfc_message_id: item.rfcMessageId,
                              booking_email_subject: /^re:/i.test(item.subject) ? item.subject : `Re: ${item.subject}`,
                              booking_contact_email: senderEmail || meta.booking_contact_email,
                              booking_cc_emails: item.cc || meta.booking_cc_emails,
                            });
                            setThreadApiNote(`Đã gắn đúng luồng "${item.subject}". Bấm "Tạo Draft Reply" để tạo nháp trong thread này.`);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#0f4a33] text-[#fff5d6] border-[#f4d98a]'
                              : 'bg-white text-[#07281c] border-[#186635]/25 hover:bg-[#e2f2eb]'
                          }`}
                        >
                          <div className="font-bold truncate">{item.subject}</div>
                          <div className="opacity-80 truncate">{item.from} · {item.date}</div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold mb-1">
                  Email nhận Booking (To) {emailMode === 'NEW' ? '— nhập thủ công tự do' : ''}
                </label>
                <input
                  type="email"
                  value={meta.booking_contact_email || ''}
                  placeholder={isFwd ? 'VD: ops@forwarder.vn' : 'VD: booking.vn@maersk.com'}
                  onChange={(e) => onChangeMeta({ ...meta, booking_contact_email: e.target.value })}
                  className="agri-input font-mono"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">CC (tùy chọn, cách nhau dấu phẩy)</label>
                <input
                  value={meta.booking_cc_emails || ''}
                  placeholder="VD: sales@greenagri.vn, docs@partner.com"
                  onChange={(e) => onChangeMeta({ ...meta, booking_cc_emails: e.target.value })}
                  className="agri-input font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold mb-1">Tiêu đề Email (Subject)</label>
              <input
                value={meta.booking_email_subject ?? defaultEmailSubject}
                onChange={(e) => onChangeMeta({ ...meta, booking_email_subject: e.target.value })}
                className="agri-input font-semibold"
              />
            </div>

            {/* Pre-Filled Directly Editable Email Body Editor */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block font-bold">Nội dung Email đặt Booking (Có thể chỉnh sửa trực tiếp)</label>
                {emailBodyEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setEmailBodyDraft(defaultBookingEmailBody);
                      setEmailBodyEdited(false);
                    }}
                    className="text-[10.5px] font-bold text-[#0f4a33] hover:underline cursor-pointer"
                  >
                    Khôi phục mẫu tự điền
                  </button>
                )}
              </div>
              <textarea
                rows={9}
                value={effectiveEmailBody}
                onChange={(e) => {
                  setEmailBodyDraft(e.target.value);
                  setEmailBodyEdited(true);
                }}
                className="w-full rounded-lg border border-[#186635]/60 bg-white text-[#07281c] p-2.5 text-[11.5px] leading-relaxed font-sans outline-none focus:ring-2 focus:ring-[#0f4a33]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleOpenGmailBooking}
                  className="px-3 py-1.5 rounded-lg bg-[#0f4a33] text-[#f4d98a] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer hover:bg-[#07281c]"
                >
                  <Send className="w-3 h-3" /> {emailMode === 'REPLY' ? 'Mở Gmail Reply Booking' : 'Mở Gmail gửi Booking'}
                </button>
                <button
                  type="button"
                  onClick={handleOpenMailtoBooking}
                  className="px-2.5 py-1.5 rounded-lg bg-white text-[#07281c] border border-[#186635] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Mail className="w-3 h-3" /> Mở ứng dụng Mail
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(`Subject: ${defaultEmailSubject}\n\n${effectiveEmailBody}`);
                    setCopiedEmail(true);
                    setTimeout(() => setCopiedEmail(false), 1800);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#d7eee4] text-[#07281c] border border-[#186635]/60 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" /> {copiedEmail ? 'Đã copy ✓' : 'Copy nội dung Email'}
                </button>
              </div>
              {meta.booking_email_sent_at && (
                <span className="text-[10.5px] font-semibold text-[#0f4a33]">
                  Đã mở gửi lúc {new Date(meta.booking_email_sent_at).toLocaleString('vi-VN')}
                </span>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-[#07281c] text-white font-bold cursor-pointer"
            >
              Hủy
            </button>
            <button type="button" disabled={saving} onClick={onSave} className="agri-btn-gold px-5">
              {saving ? 'Đang lưu...' : 'Lưu Booking Vận tải'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
