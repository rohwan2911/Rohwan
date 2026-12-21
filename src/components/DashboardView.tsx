import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Anchor,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  Mail,
  MapPin,
  Package,
  Phone,
  Ship,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  AppDataState,
  InquiryQuotation,
  OrderLogisticsMeta,
  ProposalExtraMeta,
  RoleType,
  ViewId,
} from '../types';
import {
  COMPLETED_ORDER_STATUS,
  computeFreightExpiryStatus,
  deduplicatePortName,
  fmtNumber,
  fmtUSD,
  formatDateDDMMYYYY,
  getEffectiveFulfillmentStatus,
  getOrderStage6Number,
  isConfirmedStatus,
  isPricedReadyStatus,
  isQuickCaptureStatus,
  isSentWaitingCustomerStatus,
  isWaitingPricingStatus,
  parseOrderItems,
  stripItemsTag,
} from '../utils/calculations';
import { SearchableCombo } from './SearchableCombo';

const DASHBOARD_4_STAGES = [
  '1. Yêu cầu tính giá',
  '2. Báo giá & Chốt đơn',
  '3. Hợp đồng & Cọc',
  '4. Tạo Booking',
] as const;

interface DashboardViewProps {
  data: AppDataState;
  role: RoleType;
  orderMetaMap: Record<string, OrderLogisticsMeta>;
  proposalMetaMap: Record<string, ProposalExtraMeta>;
  onNavigate: (view: ViewId, highlightId?: string) => void;
  onOpenTimeline: (orderId: string) => void;
  onDeletePreContract?: (orderId: string) => Promise<void>;
  onRequestConfirm?: (
    title: string,
    message: string,
    onConfirm: () => Promise<void>,
    danger?: boolean
  ) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  role,
  orderMetaMap,
  onNavigate,
  onOpenTimeline,
  onDeletePreContract,
  onRequestConfirm,
}) => {
  const [activeTab, setActiveTab] = useState<'sales' | 'xnk'>(role === 'XNK' ? 'xnk' : 'sales');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [selectedQuickLog, setSelectedQuickLog] = useState<InquiryQuotation | null>(null);

  useEffect(() => {
    if (role === 'XNK') setActiveTab('xnk');
  }, [role]);

  const didAutoSelectRef = useRef(false);

  useEffect(() => {
    if (didAutoSelectRef.current) return;
    if (!selectedOrderId && (data.orders.length > 0 || data.inquiries.length > 0)) {
      didAutoSelectRef.current = true;
      if (data.orders.length > 0) setSelectedOrderId(data.orders[data.orders.length - 1].order_id);
      else setSelectedOrderId(data.inquiries[data.inquiries.length - 1].order_id);
    }
  }, [data.orders, data.inquiries, selectedOrderId]);

  const salesMetrics = useMemo(() => {
    const quickLogs = data.inquiries
      .filter((i) => isQuickCaptureStatus(i.inquiry_status))
      .slice()
      .reverse();
    const waiting = data.inquiries.filter((i) => isWaitingPricingStatus(i.inquiry_status));
    const priced = data.inquiries.filter((i) => isPricedReadyStatus(i.inquiry_status));
    const sent = data.inquiries.filter((i) => isSentWaitingCustomerStatus(i.inquiry_status));

    const signedOrderIds = new Set(
      data.orders
        .filter((ord) => {
          const meta = orderMetaMap[ord.order_id];
          return Boolean(meta?.is_locked) || getOrderStage6Number(ord, meta) >= 3;
        })
        .map((o) => o.order_id)
    );
    const confirmedIds = new Set<string>();
    data.inquiries.forEach((i) => {
      if (isConfirmedStatus(i.inquiry_status) && !signedOrderIds.has(i.order_id)) {
        confirmedIds.add(i.order_id);
      }
    });
    data.orders.forEach((ord) => {
      if (!signedOrderIds.has(ord.order_id)) {
        confirmedIds.add(ord.order_id);
      }
    });
    const confirmed = Array.from(confirmedIds);

    const now = Date.now();
    const overdueFollowUps = sent.filter((i) => {
      const ts = i.timestamp ? new Date(i.timestamp.replace(' ', 'T')).getTime() : NaN;
      return !Number.isNaN(ts) && now - ts > 72 * 3600000;
    });
    return { quickLogs, waiting, priced, sent, confirmed, overdueFollowUps };
  }, [data.inquiries, data.orders, orderMetaMap]);

  const xnkMetrics = useMemo(() => {
    const waitingPricing = data.inquiries
      .filter((i) => isWaitingPricingStatus(i.inquiry_status))
      .map((inq) => {
        const cus = data.consignees.find((c) => c.consignee_id === inq.consignee_id);
        return {
          id: inq.order_id,
          label: `${inq.order_id} · ${cus?.consignee_name || inq.consignee_id}`,
          sub: `${fmtNumber(inq.net_weight_kgs)} KG · ${inq.desired_incoterm || '-'}`,
          inq,
          cus,
        };
      });

    const waitingContract = data.orders
      .filter((ord) => {
        const meta = orderMetaMap[ord.order_id];
        const st = getEffectiveFulfillmentStatus(ord, meta);
        if (st === COMPLETED_ORDER_STATUS) return false;
        return !meta?.is_locked && getOrderStage6Number(ord, meta) <= 2;
      })
      .map((ord) => {
        const cus = data.consignees.find((c) => c.consignee_id === ord.consignee_id);
        return {
          id: ord.order_id,
          label: `${ord.contract_no} · ${cus?.consignee_name || ord.consignee_id}`,
          sub: `${fmtUSD(ord.contract_value)} · ${ord.pod || '-'}`,
          ord,
          cus,
        };
      });

    const waitingBooking = data.orders
      .filter((ord) => {
        const meta = orderMetaMap[ord.order_id];
        const st = getEffectiveFulfillmentStatus(ord, meta);
        if (st === COMPLETED_ORDER_STATUS) return false;
        const hasBooking = Boolean(meta?.bk_no || meta?.carrier_bk_no || meta?.fwd_bk_no);
        return (Boolean(meta?.is_locked) || getOrderStage6Number(ord, meta) >= 3) && !hasBooking;
      })
      .map((ord) => {
        const cus = data.consignees.find((c) => c.consignee_id === ord.consignee_id);
        return {
          id: ord.order_id,
          label: `${ord.contract_no} · ${cus?.consignee_name || ord.consignee_id}`,
          sub: `${fmtUSD(ord.contract_value)} · ${ord.pod || '-'}`,
          ord,
          cus,
        };
      });

    const booked = data.orders
      .filter((ord) => {
        const meta = orderMetaMap[ord.order_id];
        const hasBooking = Boolean(meta?.bk_no || meta?.carrier_bk_no || meta?.fwd_bk_no);
        return hasBooking || getOrderStage6Number(ord, meta) >= 4;
      })
      .map((ord) => {
        const meta = orderMetaMap[ord.order_id];
        const cus = data.consignees.find((c) => c.consignee_id === ord.consignee_id);
        const bkNo = meta?.bk_no || meta?.carrier_bk_no || meta?.fwd_bk_no || '';
        return {
          id: ord.order_id,
          label: `${ord.contract_no} · ${cus?.consignee_name || ord.consignee_id}`,
          sub: bkNo ? `BK: ${bkNo}` : `${fmtUSD(ord.contract_value)} · ${ord.pod || '-'}`,
        };
      });

    const actionItems: Array<{
      key: string;
      code: string;
      subCode?: string;
      customerName: string;
      taskType: 'PRICING' | 'BOOKING';
      badge: string;
      detail: string;
      targetView: ViewId;
      highlightId: string;
    }> = [
      ...waitingPricing.map((item) => ({
        key: `pricing-${item.id}`,
        code: item.inq.order_id,
        customerName: item.cus?.consignee_name || item.inq.consignee_id,
        taskType: 'PRICING' as const,
        badge: 'Chờ tính giá',
        detail: `${item.inq.product_name_vie || item.inq.sku_code || '-'} · ${fmtNumber(item.inq.net_weight_kgs)} KG`,
        targetView: 'xnk-pricing' as ViewId,
        highlightId: item.id,
      })),
      ...waitingBooking.map((item) => ({
        key: `booking-${item.id}`,
        code: item.ord.contract_no,
        subCode: item.ord.order_id,
        customerName: item.cus?.consignee_name || item.ord.consignee_id,
        taskType: 'BOOKING' as const,
        badge: 'Chờ tạo Booking',
        detail: `${fmtUSD(item.ord.contract_value)} · ${deduplicatePortName(item.ord.pol) || 'Cát Lái'} → ${deduplicatePortName(item.ord.pod) || '-'}`,
        targetView: 'xnk-documents' as ViewId,
        highlightId: item.id,
      })),
    ];

    return {
      cards: [
        {
          key: 'pricing',
          title: 'Chờ tính giá',
          count: waitingPricing.length,
          kpiClass: 'kpi-1',
          targetView: 'xnk-pricing' as ViewId,
          cta: 'Mở Bảng tính giá →',
          items: waitingPricing,
        },
        {
          key: 'contract',
          title: 'Chờ ký HĐ & Cọc',
          count: waitingContract.length,
          kpiClass: 'kpi-3',
          targetView: 'xnk-contract' as ViewId,
          cta: 'Mở Hợp đồng Ngoại thương →',
          items: waitingContract,
        },
        {
          key: 'wait-booking',
          title: 'Chờ tạo Booking',
          count: waitingBooking.length,
          kpiClass: 'kpi-2',
          targetView: 'xnk-documents' as ViewId,
          cta: 'Mở Tạo Booking →',
          items: waitingBooking,
        },
        {
          key: 'booked',
          title: 'Đã đặt Booking',
          count: booked.length,
          kpiClass: 'kpi-4',
          targetView: 'xnk-documents' as ViewId,
          cta: 'Xem danh sách Booking →',
          items: booked,
        },
      ],
      actionItems,
    };
  }, [data.inquiries, data.orders, data.consignees, orderMetaMap]);

  const orderSelectorOptions = useMemo(() => {
    const list: Array<{ value: string; label: string; subLabel?: string }> = [];
    const seen = new Set<string>();
    data.orders
      .slice()
      .reverse()
      .forEach((o) => {
        seen.add(o.order_id);
        const cus = data.consignees.find((c) => c.consignee_id === o.consignee_id);
        list.push({
          value: o.order_id,
          label: `${o.order_id} · ${o.contract_no}`,
          subLabel: `${cus?.consignee_name || o.consignee_id} · ${fmtUSD(o.contract_value)}`,
        });
      });
    data.inquiries
      .slice()
      .reverse()
      .forEach((i) => {
        if (seen.has(i.order_id)) return;
        const cus = data.consignees.find((c) => c.consignee_id === i.consignee_id);
        list.push({
          value: i.order_id,
          label: `${i.order_id} (RFQ)`,
          subLabel: `${cus?.consignee_name || i.consignee_id} · ${fmtNumber(i.net_weight_kgs)} KG`,
        });
      });
    return list;
  }, [data.orders, data.inquiries, data.consignees]);

  const selectedDetail = useMemo(() => {
    const order = data.orders.find((o) => o.order_id === selectedOrderId) || null;
    const inq = data.inquiries.find((i) => i.order_id === selectedOrderId) || null;
    const prop = data.proposals.find((p) => p.order_id === selectedOrderId) || null;
    const meta = selectedOrderId ? orderMetaMap[selectedOrderId] : undefined;
    const cusId = order?.consignee_id || inq?.consignee_id || '';
    const cus = data.consignees.find((c) => c.consignee_id === cusId) || null;
    const sch = prop ? data.schedules.find((s) => s.schedule_id === prop.schedule_id) || null : null;
    const hasSelection = Boolean(order || inq);

    const hasBooking = Boolean(meta?.bk_no || meta?.carrier_bk_no || meta?.fwd_bk_no);
    const stage6 = order ? getOrderStage6Number(order, meta) : 0;

    let stage4Num = 0;
    let isAllDone = false;
    if (hasSelection) {
      if (order) {
        if (stage6 >= 7) {
          stage4Num = 4;
          isAllDone = true;
        } else if (hasBooking || stage6 >= 4) {
          stage4Num = 4;
        } else {
          stage4Num = 3;
        }
      } else if (prop || (inq && (isPricedReadyStatus(inq.inquiry_status) || isSentWaitingCustomerStatus(inq.inquiry_status) || isConfirmedStatus(inq.inquiry_status)))) {
        stage4Num = 2;
      } else {
        stage4Num = 1;
      }
    }

    const pct = !hasSelection ? 0 : isAllDone || (stage4Num === 4 && hasBooking) ? 100 : Math.round((stage4Num / 4) * 100);
    return { order, inq, prop, meta, cus, sch, hasSelection, stage4Num, isAllDone, hasBooking, pct };
  }, [selectedOrderId, data, orderMetaMap]);

  const freightAlerts = useMemo(() => {
    return data.schedules
      .map((sch) => ({ sch, status: computeFreightExpiryStatus(sch) }))
      .filter((item) => item.status.state === 'EXPIRED' || item.status.state === 'EXPIRING')
      .sort((a, b) => (a.status.daysLeft ?? 999) - (b.status.daysLeft ?? 999));
  }, [data.schedules]);

  const selectedQuickLogDetails = useMemo(() => {
    if (!selectedQuickLog) return null;
    const cus = data.consignees.find((c) => c.consignee_id === selectedQuickLog.consignee_id) || null;
    const parsedItems = parseOrderItems(selectedQuickLog, data.products, data.pricingRates);
    const noteClean = stripItemsTag(selectedQuickLog.note);
    return {
      inq: selectedQuickLog,
      cus,
      companyName: cus?.consignee_name || selectedQuickLog.consignee_id || 'Khách hàng mới',
      address: selectedQuickLog.address || cus?.address || '',
      country: cus?.country || '',
      contact: selectedQuickLog.contact || cus?.contact_person || '',
      phone: selectedQuickLog.phone || cus?.phone || '',
      email: selectedQuickLog.email || cus?.email || '',
      parsedItems,
      noteClean,
    };
  }, [selectedQuickLog, data.consignees, data.products, data.pricingRates]);

  return (
    <div className="space-y-3.5">
      {role !== 'XNK' && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex bg-[#07281c]/90 backdrop-blur-md p-1 rounded-full border border-emerald-200/20 shadow-[0_8px_20px_-10px_rgba(7,40,28,0.45)]">
            <button
              type="button"
              onClick={() => setActiveTab('sales')}
              className={`px-4 py-1.5 rounded-full text-xs font-extrabold transition-all duration-200 cursor-pointer ${
                activeTab === 'sales'
                  ? 'bg-[#f4d98a] text-[#07281c] shadow-sm'
                  : 'text-emerald-50/85 hover:text-white'
              }`}
            >
              Phòng Kinh doanh (Sales)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('xnk')}
              className={`px-4 py-1.5 rounded-full text-xs font-extrabold transition-all duration-200 cursor-pointer ${
                activeTab === 'xnk'
                  ? 'bg-[#f4d98a] text-[#07281c] shadow-sm'
                  : 'text-emerald-50/85 hover:text-white'
              }`}
            >
              Phòng XNK &amp; Logistics
            </button>
          </div>

          {role === 'SALES' && activeTab === 'xnk' && (
            <div className="px-3 py-1.5 rounded-full bg-[#07281c] border border-[#f4d98a]/70 text-[#f4d98a] text-xs font-semibold flex items-center gap-1.5 shadow-sm">
              <Eye className="w-4 h-4" />
              <span>Chế độ Chỉ xem (Sales theo dõi tiến độ XNK &amp; Booking)</span>
            </div>
          )}
        </div>
      )}

      {activeTab === 'sales' ? (
        <div className="space-y-3.5">
          {/* 2-Column Balanced Sales Layout: Left (~58%) Chờ tư vấn + Quick-Log Table | Right (~42%) 2x2 KPI Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-7 flex flex-col gap-3 min-w-0">
              <div
                className="kpi kpi-5 flex items-center justify-between gap-4"
                onClick={() => onNavigate('sales-inquiry')}
              >
                <div>
                  <div className="text-[11px] font-bold uppercase text-[#d2ebe0]">Chờ tư vấn</div>
                  <div className="text-3xl font-extrabold mt-1 font-mono text-[#f4d98a]">
                    {salesMetrics.quickLogs.length}
                  </div>
                  <div className="text-[11px] text-[#fff5d6]/90 mt-1">
                    Lead ghi nhận nhanh (INQ-...) · Click dòng bên dưới để tư vấn
                  </div>
                </div>
                <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 border border-white/25 text-xs font-bold text-[#fff5d6] whitespace-nowrap">
                  Mở Ghi nhận nhanh <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>

              <div className="agri-table-wrap flex-1 flex flex-col min-w-0">
                <div className="px-4 py-2.5 bg-[#0f4a33] border-b border-emerald-200/20 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-[#fff5d6]">
                    Ghi nhận nhanh (INQ-...) — Chờ tư vấn ({salesMetrics.quickLogs.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate('sales-inquiry')}
                    className="text-xs font-bold text-[#f4d98a] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Quản lý →
                  </button>
                </div>
                <div className="agri-table-scroll flex-1 min-h-[210px] max-h-[320px]">
                  <table className="agri-table">
                    <thead>
                      <tr>
                        <th className="text-center">Mã INQ</th>
                        <th className="text-left">Tên khách</th>
                        <th className="text-left">Liên hệ</th>
                        <th className="text-left">Mặt hàng quan tâm</th>
                      </tr>
                    </thead>
                    <tbody>
                      {salesMetrics.quickLogs.map((q) => {
                        const cus = data.consignees.find((c) => c.consignee_id === q.consignee_id);
                        const contactPerson = q.contact || cus?.contact_person || '';
                        const contactWay = q.phone || cus?.phone || q.email || cus?.email || '';
                        const items = parseOrderItems(q, data.products, data.pricingRates);
                        const productSummary =
                          items.length > 0
                            ? items.map((it) => it.name || it.sku).filter(Boolean).join(', ')
                            : q.product_name_vie || q.sku_code || stripItemsTag(q.note) || '-';
                        return (
                          <tr
                            key={q.order_id}
                            onClick={() => setSelectedQuickLog(q)}
                            className="interactive-row cursor-pointer"
                            title="Bấm để xem chi tiết liên hệ & chuyển sang Tạo RFQ"
                          >
                            <td className="text-center font-mono font-bold whitespace-nowrap">{q.order_id}</td>
                            <td className="text-left font-semibold">
                              <div className="truncate max-w-[190px]">{cus?.consignee_name || q.consignee_id}</div>
                              {(cus?.country || q.address) && (
                                <div className="text-[10.5px] opacity-75 truncate max-w-[190px]">
                                  {cus?.country || q.address}
                                </div>
                              )}
                            </td>
                            <td className="text-left">
                              <div className="text-xs font-medium truncate max-w-[160px]">{contactPerson || '-'}</div>
                              {contactWay && (
                                <div className="text-[10.5px] font-mono opacity-80 truncate max-w-[160px]">
                                  {contactWay}
                                </div>
                              )}
                            </td>
                            <td className="text-left">
                              <div className="text-xs truncate max-w-[200px]">{productSummary}</div>
                            </td>
                          </tr>
                        );
                      })}
                      {salesMetrics.quickLogs.length === 0 && (
                        <tr>
                          <td colSpan={4} className="text-center py-8 opacity-80">
                            Chưa có khách hàng ghi nhận nhanh (INQ-...) nào đang chờ tư vấn.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch">
              <div className="kpi kpi-1 flex flex-col justify-between" onClick={() => onNavigate('sales-inquiry')}>
                <div className="text-[11px] font-bold uppercase text-[#d2ebe0]">Chờ XNK tính giá</div>
                <div className="text-3xl font-extrabold mt-2 font-mono text-[#f4d98a]">
                  {salesMetrics.waiting.length}
                </div>
                <div className="text-[11px] text-[#fff5d6]/90 mt-2">Click để mở Danh sách RFQ →</div>
              </div>
              <div className="kpi kpi-2 flex flex-col justify-between" onClick={() => onNavigate('sales-quotation')}>
                <div className="text-[11px] font-bold uppercase text-[#d2ebe0]">Đã có giá · Chờ báo khách</div>
                <div className="text-3xl font-extrabold mt-2 font-mono text-[#f4d98a]">
                  {salesMetrics.priced.length}
                </div>
                <div className="text-[11px] text-[#fff5d6]/90 mt-2">Click để gửi Báo giá →</div>
              </div>
              <div className="kpi kpi-3 flex flex-col justify-between" onClick={() => onNavigate('sales-quotation')}>
                <div className="text-[11px] font-bold uppercase text-[#fff5d6]">Đã gửi · Chờ phản hồi</div>
                <div className="text-3xl font-extrabold mt-2 font-mono text-[#fff5d6]">
                  {salesMetrics.sent.length}
                </div>
                <div className="text-[11px] text-[#fff5d6]/90 mt-2">
                  {salesMetrics.overdueFollowUps.length} đơn quá 72 giờ
                </div>
              </div>
              <div className="kpi kpi-4 flex flex-col justify-between" onClick={() => onNavigate('sales-contracts')}>
                <div className="text-[11px] font-bold uppercase text-[#d2ebe0]">Đã chốt · Chờ ký HĐ</div>
                <div className="text-3xl font-extrabold mt-2 font-mono text-[#f4d98a]">
                  {salesMetrics.confirmed.length}
                </div>
                <div className="text-[11px] text-[#fff5d6]/90 mt-2">Theo dõi ký hợp đồng →</div>
              </div>
            </div>
          </div>

          {salesMetrics.overdueFollowUps.length > 0 && (
            <div className="agri-card p-3.5 border-l-4 border-l-[#f4d98a]">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#f4d98a] mb-2">
                <AlertCircle className="w-4 h-4" />
                <span>
                  Cảnh báo Follow-up Báo giá quá 3 ngày (72h) chưa có phản hồi ({salesMetrics.overdueFollowUps.length} đơn)
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {salesMetrics.overdueFollowUps.map((i) => {
                  const cus = data.consignees.find((c) => c.consignee_id === i.consignee_id);
                  return (
                    <div key={i.order_id} className="agri-card-inner p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-[#07281c]">{i.order_id}</span> ·{' '}
                        <span className="font-bold text-[#07281c]">{cus?.consignee_name || i.consignee_id}</span>
                        <div className="text-[11px] text-[#2d4f3d]">Ngày gửi: {i.timestamp}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('sales-quotation', i.order_id)}
                        className="agri-btn-primary py-1 px-3 text-[11px]"
                      >
                        Mở Báo giá
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Tier 1: 35% Left 2x2 KPI Grid + 65% Right "Việc cần xử lý ngay" Panel */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-4 grid grid-cols-2 gap-2.5">
              {xnkMetrics.cards.map((card) => (
                <div
                  key={card.key}
                  onClick={() => onNavigate(card.targetView)}
                  className={`kpi ${card.kpiClass} flex flex-col justify-between`}
                >
                  <div>
                    <div className="text-[11px] font-bold leading-snug text-[#fff5d6]">{card.title}</div>
                    <div className="text-3xl font-extrabold font-mono mt-1.5 text-[#f4d98a]">{card.count}</div>
                  </div>
                  <div className="text-[10.5px] text-[#d2ebe0] mt-1.5">{card.cta}</div>

                  {card.items.length > 0 && (
                    <div className="kpi-popover space-y-1.5">
                      <div className="text-[10px] font-bold uppercase text-[#f4d98a] border-b border-white/15 pb-1">
                        {card.title} ({card.items.length})
                      </div>
                      {card.items.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOrderId(it.id);
                          }}
                          className="w-full text-left p-1.5 rounded-lg bg-white/10 hover:bg-[#16977f] text-[11px] text-white transition-colors cursor-pointer"
                        >
                          <div className="font-bold truncate">{it.label}</div>
                          <div className="text-[10px] text-[#f4d98a]">{it.sub}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="lg:col-span-8 agri-table-wrap flex flex-col min-w-0">
              <div className="relative z-10 px-4 py-3 bg-[#0f4a33] border-b border-[#186635] flex flex-wrap items-center justify-between gap-2 shrink-0 min-h-[46px]">
                <div className="flex items-center gap-2 min-w-0">
                  <ClipboardList className="w-4 h-4 text-[#f4d98a] shrink-0" />
                  <h3 className="text-sm font-extrabold text-[#fff5d6] leading-snug">
                    Việc cần xử lý ngay
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded bg-[#07281c] text-[#f4d98a] font-mono text-xs font-bold whitespace-nowrap shrink-0">
                  {xnkMetrics.actionItems.length} việc đang chờ
                </span>
              </div>
              <div className="agri-table-scroll flex-1 min-h-[210px] max-h-[300px]">
                <table className="agri-table">
                  <thead>
                    <tr>
                      <th className="text-center">Mã đơn / HĐ</th>
                      <th className="text-left">Khách hàng</th>
                      <th className="text-left">Thông tin đơn</th>
                      <th className="text-center">Tác vụ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {xnkMetrics.actionItems.map((row) => (
                      <tr
                        key={row.key}
                        onClick={() => onNavigate(row.targetView, row.highlightId)}
                        className="interactive-row cursor-pointer"
                        title={
                          row.taskType === 'PRICING'
                            ? 'Bấm để mở Bảng tính giá'
                            : 'Bấm để mở Tạo Booking'
                        }
                      >
                        <td className="text-center whitespace-nowrap">
                          <div className="font-mono font-bold">{row.code}</div>
                          {row.subCode && (
                            <div className="text-[10.5px] font-mono opacity-80">{row.subCode}</div>
                          )}
                        </td>
                        <td className="text-left font-semibold">{row.customerName}</td>
                        <td className="text-left text-xs">{row.detail}</td>
                        <td className="text-center whitespace-nowrap">
                          <span
                            className={`keep-badge-color inline-block px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                              row.taskType === 'PRICING'
                                ? 'bg-[#f4d98a] text-[#07281c]'
                                : 'bg-[#0f4a33] text-[#fff5d6]'
                            }`}
                          >
                            {row.badge}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {xnkMetrics.actionItems.length === 0 && (
                      <tr>
                        <td colSpan={4} className="text-center py-8 opacity-80">
                          Tuyệt vời! Hiện không có đơn chờ tính giá hay hợp đồng chờ tạo Booking.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Tier 2: Synced Order Detail (65% left) + 4-Step Progress Ring & Interactive Checklist (35% right) */}
          <div className="dash-xnk-dark p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 border-b border-white/10 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-[#f4d98a]">
                  Theo dõi Chi tiết Đơn hàng
                </h3>
                <p className="text-xs text-[#9bccb8]">
                  Đồng bộ trực tiếp giữa chi tiết thương mại – vận hành và tiến độ 4 mốc thực tế
                </p>
              </div>
              <div className="w-72 sm:w-80">
                <SearchableCombo
                  dark
                  allowCustom={false}
                  value={selectedOrderId}
                  onChange={setSelectedOrderId}
                  options={orderSelectorOptions}
                  placeholder="Chọn Mã đơn / Hợp đồng..."
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-8 space-y-3">
                {selectedDetail.order || selectedDetail.inq ? (
                  <>
                    <div className="rounded-2xl bg-white/5 border border-white/15 p-4">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#f4d98a] mb-2.5">
                        1. Thông tin Thương mại
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Mã đơn</div>
                          <button
                            type="button"
                            onClick={() => onOpenTimeline(selectedOrderId)}
                            className="font-mono font-bold text-[#f4d98a] hover:underline mt-0.5 cursor-pointer"
                          >
                            {selectedOrderId}
                          </button>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Số HĐ / RFQ</div>
                          <div className="font-mono font-bold text-white mt-0.5">
                            {selectedDetail.order?.contract_no || 'Chưa cấp số HĐ'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Giá trị (USD)</div>
                          <div className="font-mono font-extrabold text-emerald-300 mt-0.5">
                            {fmtUSD(
                              selectedDetail.order?.contract_value ||
                                selectedDetail.prop?.final_selling_price ||
                                0
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Khách hàng</div>
                          <div className="font-semibold text-white mt-0.5">
                            {selectedDetail.cus?.consignee_name ||
                              selectedDetail.order?.consignee_id ||
                              selectedDetail.inq?.consignee_id}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Thanh toán</div>
                          <div className="text-white mt-0.5">
                            {selectedDetail.order?.payment_terms ||
                              selectedDetail.inq?.proposed_payment_term ||
                              '-'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Incoterms 2020</div>
                          <div className="font-mono font-bold text-[#2dd4bf] mt-0.5">
                            {selectedDetail.order?.applied_incoterm ||
                              selectedDetail.prop?.recommended_incoterm ||
                              selectedDetail.inq?.desired_incoterm ||
                              '-'}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/5 border border-white/15 p-4">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#2dd4bf] mb-2.5">
                        2. Hàng hóa &amp; Vận chuyển
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Khối lượng Net / Gross</div>
                          <div className="font-mono font-bold text-white mt-0.5">
                            {fmtNumber(
                              selectedDetail.order?.nw_confirmed_kgs ||
                                selectedDetail.inq?.net_weight_kgs ||
                                0
                            )}{' '}
                            KG
                            {selectedDetail.prop?.total_gross_weight
                              ? ` / ${fmtNumber(selectedDetail.prop.total_gross_weight)} KG`
                              : ''}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Container / Quy cách</div>
                          <div className="font-mono text-white mt-0.5">
                            {selectedDetail.prop?.container_type || 'FCL/LCL'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">POL → POD</div>
                          <div className="font-semibold text-white mt-0.5">
                            {selectedDetail.order?.pol || selectedDetail.sch?.pol || 'Cát Lái'} →{' '}
                            {selectedDetail.order?.pod || selectedDetail.sch?.pod || '-'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Booking No.</div>
                          <div className="font-mono text-[#f4d98a] mt-0.5">
                            {selectedDetail.meta?.bk_no ||
                              selectedDetail.meta?.carrier_bk_no ||
                              selectedDetail.meta?.fwd_bk_no ||
                              'Chưa cập nhật'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Tàu / Chuyến</div>
                          <div className="text-white mt-0.5">
                            {selectedDetail.meta?.ves_voy ||
                              (selectedDetail.sch
                                ? `${selectedDetail.sch.vessel} / ${selectedDetail.sch.voyage}`
                                : '-')}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#9bccb8] text-[11px]">Cont / Seal</div>
                          <div className="font-mono text-white mt-0.5">
                            {selectedDetail.meta?.cont_seal_list || '-'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-10 text-center text-[#9bccb8] text-xs">
                    Chưa có dữ liệu đơn hàng.
                  </div>
                )}
              </div>

              <div className="lg:col-span-4 rounded-2xl bg-white/5 border border-white/15 p-4 flex flex-col items-center">
                <div className="relative w-32 h-32 mb-3">
                  <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                    <circle
                      cx="60"
                      cy="60"
                      r="50"
                      fill="none"
                      stroke="rgba(255,255,255,0.12)"
                      strokeWidth="10"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="50"
                      fill="none"
                      stroke="#f4d98a"
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeDasharray={314}
                      strokeDashoffset={314 - (314 * selectedDetail.pct) / 100}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                    <span className="text-2xl font-extrabold font-mono text-[#f4d98a]">
                      {selectedDetail.hasSelection ? `${selectedDetail.pct}%` : '—'}
                    </span>
                    <span className="text-[10px] text-[#9bccb8] leading-tight mt-0.5">
                      {!selectedDetail.hasSelection
                        ? 'Chưa chọn đơn'
                        : selectedDetail.isAllDone || selectedDetail.hasBooking
                        ? 'Hoàn tất 4/4'
                        : `Mốc ${selectedDetail.stage4Num}/4`}
                    </span>
                  </div>
                </div>

                <div className="w-full space-y-2 text-xs">
                  {DASHBOARD_4_STAGES.map((st, idx) => {
                    const num = idx + 1;
                    const done =
                      selectedDetail.hasSelection &&
                      (selectedDetail.isAllDone ||
                        (num === 4 && selectedDetail.hasBooking) ||
                        selectedDetail.stage4Num > num);
                    const active =
                      selectedDetail.hasSelection &&
                      !done &&
                      selectedDetail.stage4Num === num;
                    return (
                      <div
                        key={st}
                        className={`px-3 py-2 rounded-lg flex items-center gap-2 border ${
                          done
                            ? 'bg-[#0f4a33] border-[#16977f] text-[#d2ebe0]'
                            : active
                            ? 'bg-[#f4d98a] border-[#186635] text-[#07281c] font-extrabold'
                            : 'bg-white/5 border-white/10 text-[#9bccb8]/70'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#2dd4bf] shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{st}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Tier 3: Compact Full-width Freight Expiry Tracker (Expired & Expiring Soon only) */}
          <div className="agri-table-wrap">
            <div className="px-4 py-2.5 bg-[#0f4a33] border-b border-[#186635] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ship className="w-4 h-4 text-[#f4d98a]" />
                <h3 className="text-sm font-extrabold text-[#fff5d6]">
                  Cảnh báo Hạn Giá Cước Tàu ({freightAlerts.length} tuyến cần lưu ý)
                </h3>
              </div>
              <span className="text-[11px] text-[#9bccb8]">
                Chỉ hiển thị tuyến Sắp hết hạn / Quá hạn · Bấm dòng để mở Lịch tàu &amp; Cước
              </span>
            </div>
            <div className="agri-table-scroll max-h-[260px]">
              <table className="agri-table">
                <thead>
                  <tr>
                    <th className="text-center">Mã Lịch</th>
                    <th className="text-left">Hãng tàu</th>
                    <th className="text-left">Tuyến (POL → POD)</th>
                    <th className="text-center">ETD / ETA</th>
                    <th className="text-center">Transit / Ngưỡng</th>
                    <th className="text-center">Hết hạn cước</th>
                    <th className="text-center">Cảnh báo</th>
                  </tr>
                </thead>
                <tbody>
                  {freightAlerts.map(({ sch, status }) => (
                    <tr
                      key={sch.schedule_id}
                      onClick={() => onNavigate('xnk-shipping', sch.schedule_id)}
                      className="interactive-row cursor-pointer"
                    >
                      <td className="text-center font-mono font-bold underline whitespace-nowrap">
                        {sch.schedule_id}
                      </td>
                      <td className="text-left font-semibold">{sch.shipping_line}</td>
                      <td className="text-left">
                        <div className="font-semibold">
                          {deduplicatePortName(sch.pol)} → {deduplicatePortName(sch.pod)}
                        </div>
                        {sch.pot && sch.pot !== '-' && (
                          <div className="text-[10.5px] opacity-80 flex items-center gap-1">
                            <Anchor className="w-3 h-3" /> POT: {sch.pot}
                          </div>
                        )}
                      </td>
                      <td className="text-center font-mono text-xs whitespace-nowrap">
                        <div>ETD: {formatDateDDMMYYYY(sch.etd)}</div>
                        <div>ETA: {formatDateDDMMYYYY(sch.eta)}</div>
                      </td>
                      <td className="text-center font-mono whitespace-nowrap">
                        {status.transitDays}d / ≤{status.threshold}d
                      </td>
                      <td className="text-center font-mono whitespace-nowrap">
                        {formatDateDDMMYYYY(sch.expiry_date)}
                      </td>
                      <td className="text-center whitespace-nowrap">
                        <span
                          className={`keep-badge-color inline-block px-2 py-0.5 rounded text-[11px] font-extrabold ${
                            status.state === 'EXPIRED'
                              ? 'bg-[#8c3b3b] text-white'
                              : 'bg-[#f4d98a] text-[#07281c]'
                          }`}
                        >
                          {status.daysLeft !== null && status.daysLeft < 0
                            ? `Quá hạn ${Math.abs(status.daysLeft)}d`
                            : `Sắp hết hạn (${status.daysLeft}d)`}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {freightAlerts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-6 opacity-80">
                        Tất cả biểu cước lịch tàu hiện đang còn hạn an toàn.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Floating Detail Modal for Sales Quick-Log (INQ-...) */}
      {selectedQuickLogDetails &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
            onClick={() => setSelectedQuickLog(null)}
          >
            <div
              className="w-full max-w-xl rounded-2xl bg-[#edf5f0] border border-white/90 shadow-[0_24px_56px_-12px_rgba(7,40,28,0.45)] overflow-hidden flex flex-col max-h-[90vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 bg-[#0f4a33] text-[#fff5d6] flex items-center justify-between gap-3">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#f4d98a]">
                    Chi tiết Ghi nhận nhanh · Chờ tư vấn
                  </div>
                  <h3 className="text-base font-extrabold mt-0.5 flex items-center gap-2">
                    <span className="font-mono text-[#f4d98a]">{selectedQuickLogDetails.inq.order_id}</span>
                    <span>· {selectedQuickLogDetails.companyName}</span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedQuickLog(null)}
                  className="p-1.5 rounded-full hover:bg-white/15 text-[#fff5d6] cursor-pointer"
                  aria-label="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5 overflow-y-auto text-xs text-[#07281c]">
                <div className="bento-card p-3.5 space-y-2.5">
                  <div className="font-extrabold text-[11px] uppercase tracking-wider text-[#0f4a33]">
                    Thông tin Khách hàng &amp; Liên hệ
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="text-[10.5px] font-semibold text-[#3f6454]">Tên công ty</div>
                      <div className="font-bold text-sm mt-0.5">{selectedQuickLogDetails.companyName}</div>
                    </div>
                    <div>
                      <div className="text-[10.5px] font-semibold text-[#3f6454] flex items-center gap-1">
                        <User className="w-3 h-3" /> Người liên hệ
                      </div>
                      <div className="font-semibold mt-0.5">{selectedQuickLogDetails.contact || '-'}</div>
                    </div>
                    <div className="sm:col-span-2">
                      <div className="text-[10.5px] font-semibold text-[#3f6454] flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> Địa chỉ / Quốc gia
                      </div>
                      <div className="mt-0.5">
                        {[selectedQuickLogDetails.address, selectedQuickLogDetails.country]
                          .filter(Boolean)
                          .join(' · ') || '-'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10.5px] font-semibold text-[#3f6454] flex items-center gap-1">
                        <Phone className="w-3 h-3" /> Điện thoại
                      </div>
                      {selectedQuickLogDetails.phone ? (
                        <a
                          href={`tel:${selectedQuickLogDetails.phone.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1 font-mono font-bold text-[#0f4a33] hover:underline mt-0.5"
                        >
                          {selectedQuickLogDetails.phone}
                        </a>
                      ) : (
                        <div className="mt-0.5 opacity-60">Chưa có</div>
                      )}
                    </div>
                    <div>
                      <div className="text-[10.5px] font-semibold text-[#3f6454] flex items-center gap-1">
                        <Mail className="w-3 h-3" /> Email
                      </div>
                      {selectedQuickLogDetails.email ? (
                        <a
                          href={`mailto:${selectedQuickLogDetails.email}`}
                          className="inline-flex items-center gap-1 font-bold text-[#0f4a33] hover:underline mt-0.5 break-all"
                        >
                          {selectedQuickLogDetails.email}
                        </a>
                      ) : (
                        <div className="mt-0.5 opacity-60">Chưa có</div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="bento-card p-3.5 space-y-2">
                  <div className="font-extrabold text-[11px] uppercase tracking-wider text-[#0f4a33] flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5" /> Mặt hàng &amp; Quy cách đóng gói
                  </div>
                  {selectedQuickLogDetails.parsedItems.length > 0 ? (
                    <div className="space-y-1.5">
                      {selectedQuickLogDetails.parsedItems.map((it, idx) => (
                        <div
                          key={`${it.sku}-${idx}`}
                          className="px-3 py-2 rounded-xl bg-[#edf5f0] border border-[#0f4a33]/15 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-mono font-bold text-[#0f4a33]">{it.sku}</span>{' '}
                            <span className="font-semibold">{it.name}</span>
                          </div>
                          <div className="text-[11px] text-[#2d4f3d]">
                            {it.packingName || it.packingCode || 'Chưa chọn quy cách'}
                            {it.weight > 0 ? ` · ${fmtNumber(it.weight)} KG` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-[#edf5f0] border border-[#0f4a33]/15">
                      {selectedQuickLogDetails.inq.product_name_vie ||
                        selectedQuickLogDetails.inq.sku_code ||
                        'Chưa chọn mặt hàng cụ thể'}
                    </div>
                  )}
                </div>

                <div className="bento-card p-3.5 space-y-1.5">
                  <div className="font-extrabold text-[11px] uppercase tracking-wider text-[#0f4a33]">
                    Ghi chú tư vấn
                  </div>
                  <div className="text-xs leading-relaxed whitespace-pre-wrap text-[#1e3d2f]">
                    {selectedQuickLogDetails.noteClean || 'Không có ghi chú.'}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-white/80 border-t border-[#0f4a33]/15 flex flex-wrap items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const targetId = selectedQuickLogDetails.inq.order_id;
                    const label = selectedQuickLogDetails.companyName;
                    if (onRequestConfirm && onDeletePreContract) {
                      onRequestConfirm(
                        'Xác nhận xóa Lead ghi nhận nhanh',
                        `Bạn có chắc chắn muốn xóa / đánh dấu không chốt lead ${targetId} (${label})?`,
                        async () => {
                          await onDeletePreContract(targetId);
                          setSelectedQuickLog(null);
                        },
                        true
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#8c3b3b] hover:bg-[#732e2e] text-white text-xs font-extrabold transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa / Không chốt
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetId = selectedQuickLogDetails.inq.order_id;
                    setSelectedQuickLog(null);
                    onNavigate('sales-inquiry', targetId);
                  }}
                  className="agri-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs"
                >
                  <span>Chuyển sang Tạo RFQ</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
