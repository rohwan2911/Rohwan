import React, { useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  Send,
  Calculator,
  Check,
  Ship,
  Layers,
  ShieldCheck,
  Save,
  Eye,
  Plus,
  Trash2,
  Upload,
  X,
  ChevronDown,
  ChevronUp,
  Scale,
  FileText,
  Loader2,
  AlertTriangle,
  Lock,
  Unlock,
  Mail,
} from 'lucide-react';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import type {
  AppDataState,
  OrderItem,
  PricingProposal,
  ProposalExtraMeta,
  SysUser,
} from '../types';
import {
  buildCombinedInsuranceClauseEng,
  buildContainerMixState,
  cleanQuoteNoForCustomer,
  computeCustomsSplit,
  computeDomesticTruckingForMix,
  computeFreightExpiryStatus,
  computeInsurancePremiumExact,
  computeInsuredValueExact,
  computeItemPackingAndPallet,
  computeLocalChargesForMix,
  computeOrderPalletSummary,
  computeScheduleOceanAndMissing,
  resolveEffectiveInsuranceBaseCode,
  deduplicatePortName,
  fmtDecimal,
  fmtNumber,
  fmtUSD,
  formatDateDDMMYYYY,
  getInsuranceCatalog,
  getPackingOptionsForProduct,
  INCOTERMS_2020_MATRIX,
  isQuickCaptureStatus,
  isReeferProduct,
  isRepriceRequestedStatus,
  isWaitingPricingStatus,
  parseInsuranceCodeString,
  parseLocaleNumber,
  parseOrderItems,
  resolvePackingSpec,
  solveOptimalContainerMix,
  stripItemsTag,
  suggestCoFormCode,
  todayIsoDate,
  toNum,
  WORKFLOW_STATUS,
} from '../utils/calculations';
import { SearchableCombo } from './SearchableCombo';
import { getSupabaseAuthHeaders } from '../lib/supabase';
import type { PreviewModalTarget } from './Modals';
import { saveBookingPartnerHandoff } from '../services/supabaseService';

interface XnkCostingViewProps {
  data: AppDataState;
  currentUser: SysUser;
  proposalMetaMap: Record<string, ProposalExtraMeta>;
  onSaveProposal: (proposal: PricingProposal, extraMeta: ProposalExtraMeta, updatedItemsJson: string) => Promise<void>;
  onOpenPreview?: (target: PreviewModalTarget) => void;
  onOpenTimeline: (orderId: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string) => void;
}

interface AiChatMessage {
  role: 'user' | 'assistant';
  text: string;
  recommendedIncoterms?: string[];
  bestIncoterm?: string;
  reason?: string;
  recommendedInsuranceCode?: string;
  recommendedInsuranceAddons?: string[];
  insuranceReason?: string;
}

interface MultiFwdQuoteItem {
  id: string;
  fwdName: string;
  proposedPod?: string;
  scheduleNote: string;
  quoteRef: string;
  currencyBasis: string;
  contactEmail?: string;
  emailThreadRef?: string;
  oceanLocalStr: string;
  oceanLocalNote: string;
  truckingStr: string;
  truckingNote: string;
  customsStr: string;
  customsNote: string;
  permitsStr: string;
  permitsNote: string;
  otherSurchargeStr: string;
  otherSurchargeNote: string;
  fileName?: string;
  fileMimeType?: string;
  filePreviewUrl?: string;
  extractedTextSnippet?: string;
}

function createBlankFwdQuote(idx: number): MultiFwdQuoteItem {
  return {
    id: `fwd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fwdName: `FWD #${idx}`,
    proposedPod: '',
    scheduleNote: '',
    quoteRef: '',
    currencyBasis: 'USD / Lô (hoặc W/M)',
    contactEmail: '',
    emailThreadRef: '',
    oceanLocalStr: '',
    oceanLocalNote: 'Ocean Freight + CFS/THC/B/L/Local',
    truckingStr: '',
    truckingNote: 'Trucking nội địa / Giao kho CFS',
    customsStr: '',
    customsNote: 'Thủ tục Hải quan Xuất khẩu',
    permitsStr: '',
    permitsNote: 'Kiểm dịch / C/O / Hun trùng',
    otherSurchargeStr: '',
    otherSurchargeNote: 'Phụ phí phát sinh khác (nếu có)',
  };
}

function computeFwdItemTotal(item: MultiFwdQuoteItem): number {
  return (
    Math.round(
      (parseLocaleNumber(item.oceanLocalStr) +
        parseLocaleNumber(item.truckingStr) +
        parseLocaleNumber(item.customsStr) +
        parseLocaleNumber(item.permitsStr) +
        parseLocaleNumber(item.otherSurchargeStr)) *
        100
    ) / 100
  );
}

function parseFwdQuoteFallbackFromText(rawText: string, fileName: string) {
  const txt = rawText || '';
  const pickAmount = (re: RegExp): number => {
    const m = txt.match(re);
    if (!m) return 0;
    const raw = (m[1] || m[2] || '').replace(/,/g, '');
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 50000 ? Math.round((n / 25400) * 100) / 100 : n;
  };
  const ocean = pickAmount(/(?:ocean|freight|lcl|cfs|thc)[^\d$]{0,30}\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const truck = pickAmount(/(?:truck|trucking|pick\s*up|vận\s*tải)[^\d$]{0,30}\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const customs = pickAmount(/(?:customs|hải\s*quan|clearance)[^\d$]{0,30}\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const permits = pickAmount(/(?:phyto|c\/o|fumig|kiểm\s*dịch|hun\s*trùng)[^\d$]{0,30}\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const baseName = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return {
    fwdName: baseName ? baseName.slice(0, 48) : '',
    scheduleNote: '',
    quoteRef: '',
    currencyBasis: 'USD (Tự nhận diện từ file)',
    oceanLocalUsd: ocean,
    truckingUsd: truck,
    customsUsd: customs,
    permitsUsd: permits,
    otherSurchargeUsd: 0,
    note: '',
  };
}

export const XnkCostingView: React.FC<XnkCostingViewProps> = ({
  data,
  currentUser,
  proposalMetaMap,
  onSaveProposal,
  onOpenPreview,
  onOpenTimeline,
  onToast,
}) => {
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [itemsState, setItemsState] = useState<OrderItem[]>([]);
  const [usePallet, setUsePallet] = useState(false);
  const [palletRate, setPalletRate] = useState('18.00');
  const [packingManualCost, setPackingManualCost] = useState<string>('');

  // 6 ISO Containers + LCL
  const [q20dc, setQ20dc] = useState(0);
  const [q40dc, setQ40dc] = useState(0);
  const [q40hc, setQ40hc] = useState(0);
  const [q20rf, setQ20rf] = useState(0);
  const [q40rf, setQ40rf] = useState(0);
  const [q40rh, setQ40rh] = useState(0);
  const [lclBasis, setLclBasis] = useState<'WM' | 'CBM' | 'TON'>('WM');
  const [lclRateStr, setLclRateStr] = useState('65.00');
  const lclRate = parseLocaleNumber(lclRateStr);

  // Three-Layer LCL Preliminary Costing & Guardrails (overridden once real FWD quote is applied)
  const [lclCbmBufferPctStr, setLclCbmBufferPctStr] = useState('8'); // +5% to +10% CFS/pallet volume buffer
  const [lclSafetyVarPctOverride, setLclSafetyVarPctOverride] = useState(''); // blank = auto by Incoterm & Dry/Reefer
  const [lclBlDocFeeStr, setLclBlDocFeeStr] = useState('40'); // fixed per-shipment B/L & Doc fee
  const [lclFixedContingencyStr, setLclFixedContingencyStr] = useState('50'); // flat port/customs inspection contingency
  const [lclInsRouteRiskBuffer, setLclInsRouteRiskBuffer] = useState(false); // optional +0.05% route risk buffer on CIF/CIP
  const [lclFxBufferPctStr, setLclFxBufferPctStr] = useState('1.2'); // +1% to +1.5% (+200-300 VND/USD) FX buffer
  const [quoteValidityDaysStr, setQuoteValidityDaysStr] = useState('10'); // 7-15 days validity guardrail
  const [appliedFwdName, setAppliedFwdName] = useState('');

  // Route & Schedule
  const [countryFilter, setCountryFilter] = useState('');
  const [podFilter, setPodFilter] = useState('');
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [selectedScheduleRowKey, setSelectedScheduleRowKey] = useState('');
  const [khung2Collapsed, setKhung2Collapsed] = useState(false);
  const [bookingChannelLock, setBookingChannelLock] = useState<'NONE' | 'CARRIER' | 'FWD'>('NONE');
  const [khung2TempFilter, setKhung2TempFilter] = useState<'ALL' | 'DRY' | 'REEFER'>('ALL');
  const [khung2SizeFilter, setKhung2SizeFilter] = useState<'ALL' | '20' | '40' | '40HC' | '40RH'>('ALL');

  // Multi-FWD Floating Comparison Modal (persisted per order_id in localStorage)
  const [multiFwdModalOpen, setMultiFwdModalOpen] = useState(false);
  const [fwdQuotes, setFwdQuotes] = useState<MultiFwdQuoteItem[]>(() => [
    createBlankFwdQuote(1),
    createBlankFwdQuote(2),
  ]);
  const [activePreviewFwdId, setActivePreviewFwdId] = useState<string | null>(null);
  const [scanningFwdId, setScanningFwdId] = useState<string | null>(null);
  const [confirmClearFwdModal, setConfirmClearFwdModal] = useState(false);
  const [fwdStorageLoadedKey, setFwdStorageLoadedKey] = useState('');

  const multiFwdStorageKey = `green_agri_multi_fwd_${selectedOrderId || 'draft'}`;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(multiFwdStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setFwdQuotes(parsed);
          setActivePreviewFwdId(null);
          setFwdStorageLoadedKey(multiFwdStorageKey);
          return;
        }
      }
    } catch {
      // ignore corrupted local storage
    }
    setFwdQuotes([createBlankFwdQuote(1), createBlankFwdQuote(2)]);
    setActivePreviewFwdId(null);
    setFwdStorageLoadedKey(multiFwdStorageKey);
  }, [multiFwdStorageKey]);

  useEffect(() => {
    if (fwdStorageLoadedKey !== multiFwdStorageKey) return;
    try {
      localStorage.setItem(multiFwdStorageKey, JSON.stringify(fwdQuotes));
    } catch {
      // If image dataURL exceeds localStorage quota, persist without oversized previewUrl
      try {
        const slim = fwdQuotes.map((q) => ({
          ...q,
          filePreviewUrl: q.filePreviewUrl && q.filePreviewUrl.length > 350_000 ? undefined : q.filePreviewUrl,
        }));
        localStorage.setItem(multiFwdStorageKey, JSON.stringify(slim));
      } catch {
        // ignore quota errors
      }
    }
  }, [fwdQuotes, multiFwdStorageKey, fwdStorageLoadedKey]);

  useEffect(() => {
    if (!multiFwdModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMultiFwdModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [multiFwdModalOpen]);

  // Incoterms 2020 selection
  const [proposedIncoterms, setProposedIncoterms] = useState<string[]>(['CIF']);
  const [recIncoterm, setRecIncoterm] = useState('CIF');

  // Gemini AI Advisor
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiBestTerm, setAiBestTerm] = useState('');
  const [aiBestReason, setAiBestReason] = useState('');

  // Khung 4 Pricing & Insurance
  const [marginPctStr, setMarginPctStr] = useState('12');
  const [minMarginPctStr, setMinMarginPctStr] = useState('5');
  const marginPct = parseLocaleNumber(marginPctStr);
  const minMarginPct = parseLocaleNumber(minMarginPctStr);
  const [manualFloorPrice, setManualFloorPrice] = useState('');
  const [includeFreight, setIncludeFreight] = useState(true);
  const [includeInsurance, setIncludeInsurance] = useState(true);
  const [insBaseCode, setInsBaseCode] = useState('INS-ICC-A');
  const [insAddons, setInsAddons] = useState<string[]>([]);
  const [insBaseRateOverrideStr, setInsBaseRateOverrideStr] = useState('');
  const [insAddonRateOverrides, setInsAddonRateOverrides] = useState<Record<string, string>>({});
  const [insurerName, setInsurerName] = useState<string>(() => {
    try {
      return localStorage.getItem('green_agri_preferred_insurer') || 'Bảo Việt (Bao Viet Insurance)';
    } catch {
      return 'Bảo Việt (Bao Viet Insurance)';
    }
  });
  const [manualInsurance, setManualInsurance] = useState('');
  const [destExtraStr, setDestExtraStr] = useState('');
  const [importDutyStr, setImportDutyStr] = useState('');
  const destExtra = parseLocaleNumber(destExtraStr);
  const importDutyUsd = parseLocaleNumber(importDutyStr);
  const [calcNote, setCalcNote] = useState('');

  // Parallel Self vs FWD Comparison Matrix
  const [showFwdCompare, setShowFwdCompare] = useState(true);
  const [execOption, setExecOption] = useState<'SELF' | 'HYBRID' | 'FWD_ALL'>('SELF');
  const [selfOceanChecked, setSelfOceanChecked] = useState(true);
  const [fwdOceanStr, setFwdOceanStr] = useState('');
  const [selfTruckChecked, setSelfTruckChecked] = useState(true);
  const [selfTruckRateStr, setSelfTruckRateStr] = useState('');
  const [fwdTruckStr, setFwdTruckStr] = useState('');
  const [selfCustomsChecked, setSelfCustomsChecked] = useState(true);
  const [fwdCustomsStr, setFwdCustomsStr] = useState('');
  const [selfPermitsChecked, setSelfPermitsChecked] = useState(true);
  const [fwdPermitsStr, setFwdPermitsStr] = useState('');
  const fwdOcean = parseLocaleNumber(fwdOceanStr);
  const selfTruckRate = parseLocaleNumber(selfTruckRateStr);
  const fwdTruck = parseLocaleNumber(fwdTruckStr);
  const fwdCustoms = parseLocaleNumber(fwdCustomsStr);
  const fwdPermits = parseLocaleNumber(fwdPermitsStr);
  const [saving, setSaving] = useState(false);

  const insuranceCatalog = useMemo(() => getInsuranceCatalog(data.pricingRates), [data.pricingRates]);

  const orderOptions = useMemo(() => {
    const signedIds = new Set(
      data.orders
        .filter((o) => {
          const st = String(o.fulfillment_status || '').toLowerCase();
          return st.includes('đã ký') || st.includes('signed') || st.includes('booking') || st.includes('hoàn thành') || st.includes('completed');
        })
        .map((o) => o.order_id)
    );
    const officialInquiries = data.inquiries.filter(
      (i) => !isQuickCaptureStatus(i.inquiry_status) && (!signedIds.has(i.order_id) || i.order_id === selectedOrderId)
    );
    const prioritized = officialInquiries.slice().reverse().sort((a, b) => {
      const aUrgent = isWaitingPricingStatus(a.inquiry_status) || isRepriceRequestedStatus(a.inquiry_status) ? 0 : 1;
      const bUrgent = isWaitingPricingStatus(b.inquiry_status) || isRepriceRequestedStatus(b.inquiry_status) ? 0 : 1;
      return aUrgent - bUrgent;
    });
    return prioritized.map((i) => {
      const cus = data.consignees.find((c) => c.consignee_id === i.consignee_id);
      return {
        value: i.order_id,
        label: `${i.order_id} · ${cus?.consignee_name || i.consignee_id}`,
        subLabel: `${i.inquiry_status} · ${fmtNumber(i.net_weight_kgs)} KG`,
      };
    });
  }, [data.inquiries, data.consignees, data.orders, selectedOrderId]);

  const selectedInq = useMemo(() => data.inquiries.find((i) => i.order_id === selectedOrderId), [data.inquiries, selectedOrderId]);
  const selectedCus = useMemo(() => (selectedInq ? data.consignees.find((c) => c.consignee_id === selectedInq.consignee_id) : undefined), [data.consignees, selectedInq]);

  const loadOrderIntoCalculator = (orderId: string) => {
    setSelectedOrderId(orderId);
    setAiMessages([]);
    setAiBestTerm('');
    setAiBestReason('');
    setManualFloorPrice('');
    setManualInsurance('');
    setPackingManualCost('');

    const inq = data.inquiries.find((i) => i.order_id === orderId);
    if (!inq) {
      setSelectedScheduleId('');
      setItemsState([]);
      return;
    }
    const cus = data.consignees.find((c) => c.consignee_id === inq.consignee_id);
    const existingProp = data.proposals.find((p) => p.order_id === orderId);
    const existingMeta = proposalMetaMap[orderId];
    const parsed = parseOrderItems(inq, data.products, data.pricingRates);
    setItemsState(parsed);

    const pal = existingMeta?.use_pallet ?? (existingProp ? toNum(existingProp.total_pallets) > 0 : parsed.some((it) => it.palletCode === 'PKG-PLT-YES'));
    setUsePallet(pal);
    const stdPlt = resolvePackingSpec('PKG-PLT-YES', data.pricingRates).rate || 18;
    const savedPltRate =
      existingProp && toNum(existingProp.total_pallets) > 0 && toNum(existingProp.pallet_fee) > 0
        ? toNum(existingProp.pallet_fee) / toNum(existingProp.total_pallets)
        : stdPlt;
    setPalletRate(fmtDecimal(savedPltRate, 2));
    const inqPodClean = deduplicatePortName(inq.pod || cus?.default_pod || '');
    const matchedPodSch = inqPodClean
      ? data.schedules.find((s) => deduplicatePortName(s.pod).toLowerCase() === inqPodClean.toLowerCase())
      : undefined;
    setCountryFilter(cus?.country || matchedPodSch?.country || '');
    setPodFilter(inqPodClean);

    const optMix = solveOptimalContainerMix(parsed, pal, data.products, data.pricingRates);
    let nextQ20dc = optMix.qty20DC;
    let nextQ40dc = optMix.qty40DC;
    let nextQ40hc = optMix.qty40HC;
    let nextQ20rf = optMix.qty20RF;
    let nextQ40rf = optMix.qty40RF;
    let nextQ40rh = optMix.qty40RH;

    if (existingProp?.container_type) {
      const ctStr = existingProp.container_type;
      const matchQty = (typeRegex: RegExp) => {
        const m = ctStr.match(new RegExp(`(\\d+)\\s*x\\s*${typeRegex.source}`, 'i'));
        return m ? parseInt(m[1], 10) : 0;
      };
      const parsed20dc = matchQty(/20['’]?\s*DC/);
      const parsed40dc = matchQty(/40['’]?\s*DC/);
      const parsed40hc = matchQty(/40['’]?\s*HC/);
      const parsed20rf = matchQty(/20['’]?\s*RF/);
      const parsed40rf = matchQty(/40['’]?\s*RF/);
      const parsed40rh = matchQty(/40['’]?\s*RH/);
      const sumParsed = parsed20dc + parsed40dc + parsed40hc + parsed20rf + parsed40rf + parsed40rh;
      if (sumParsed > 0) {
        nextQ20dc = parsed20dc;
        nextQ40dc = parsed40dc;
        nextQ40hc = parsed40hc;
        nextQ20rf = parsed20rf;
        nextQ40rf = parsed40rf;
        nextQ40rh = parsed40rh;
      } else if (ctStr.toUpperCase().includes('LCL')) {
        nextQ20dc = 0;
        nextQ40dc = 0;
        nextQ40hc = 0;
        nextQ20rf = 0;
        nextQ40rf = 0;
        nextQ40rh = 0;
      }
    }

    setQ20dc(nextQ20dc);
    setQ40dc(nextQ40dc);
    setQ40hc(nextQ40hc);
    setQ20rf(nextQ20rf);
    setQ40rf(nextQ40rf);
    setQ40rh(nextQ40rh);

    setSelectedScheduleId(existingProp?.schedule_id || '');
    setLclBasis(existingMeta?.lcl_basis === 'TON' ? 'TON' : existingMeta?.lcl_basis === 'CBM' ? 'CBM' : 'WM');
    setLclRateStr(fmtDecimal(existingMeta?.lcl_rate && existingMeta.lcl_rate > 0 ? existingMeta.lcl_rate : 65, 2));
    setMarginPctStr(fmtNumber(existingMeta?.margin_pct !== undefined ? existingMeta.margin_pct : 12, 2));
    setMinMarginPctStr(fmtNumber(existingMeta?.min_margin_pct !== undefined ? existingMeta.min_margin_pct : 5, 2));
    setDestExtraStr(existingMeta?.dest_extra ? fmtDecimal(existingMeta.dest_extra, 2) : '');
    setImportDutyStr(existingMeta?.import_duty_usd ? fmtDecimal(existingMeta.import_duty_usd, 2) : '');
    setCalcNote(existingMeta?.note || '');

    const initMix = buildContainerMixState(
      { q20dc: nextQ20dc, q40dc: nextQ40dc, q40hc: nextQ40hc, q20rf: nextQ20rf, q40rf: nextQ40rf, q40rh: nextQ40rh },
      parsed,
      pal,
      'WM',
      65,
      data.products,
      data.pricingRates
    );
    const defaultTruck = computeDomesticTruckingForMix(initMix, data.pricingRates);
    const hasLclAuto =
      (nextQ20dc + nextQ40dc + nextQ40hc + nextQ20rf + nextQ40rf + nextQ40rh === 0 && parsed.length > 0) ||
      optMix.dryMode === 'LCL' ||
      optMix.reeferMode === 'LCL';
    const savedExec = existingMeta?.freight_exec_option || (hasLclAuto ? 'FWD_ALL' : 'SELF');
    setExecOption(savedExec);
    setShowFwdCompare(true);
    setFwdOceanStr(toNum(existingMeta?.fwd_ocean) > 0 ? fmtDecimal(existingMeta?.fwd_ocean, 2) : '');
    setFwdTruckStr(toNum(existingMeta?.fwd_trucking) > 0 ? fmtDecimal(existingMeta?.fwd_trucking, 2) : '');
    setFwdCustomsStr(toNum(existingMeta?.fwd_customs) > 0 ? fmtDecimal(existingMeta?.fwd_customs, 2) : '');
    setFwdPermitsStr(toNum(existingMeta?.fwd_permits) > 0 ? fmtDecimal(existingMeta?.fwd_permits, 2) : '');
    const savedSelfTruck = existingMeta?.self_trucking !== undefined ? toNum(existingMeta.self_trucking) : defaultTruck;
    setSelfTruckRateStr(savedSelfTruck > 0 ? fmtDecimal(savedSelfTruck, 2) : '');
    setSelfTruckChecked(true);
    setSelfOceanChecked(!hasLclAuto);
    setSelfCustomsChecked(true);
    setSelfPermitsChecked(true);

    const desired = (existingProp?.recommended_incoterm || inq.desired_incoterm || 'CIF').toUpperCase();
    const savedTerms = existingProp?.proposed_incoterms
      ? existingProp.proposed_incoterms.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean)
      : [];
    const isComp = String(inq.quotation_mode || '').toUpperCase().includes('COMP');
    const initTerms = savedTerms.length > 0 ? savedTerms : [desired];
    if (!initTerms.includes(desired)) initTerms.unshift(desired);
    if (isComp && savedTerms.length === 0) {
      ['FOB', 'CIF', 'CIP'].forEach((t) => {
        if (!initTerms.includes(t) && initTerms.length < 3) initTerms.push(t);
      });
    }
    setProposedIncoterms(initTerms);
    setRecIncoterm(desired);
    const rule = INCOTERMS_2020_MATRIX.find((r) => r.code === desired);
    const isColdOrder =
      nextQ20rf + nextQ40rf + nextQ40rh > 0 ||
      parsed.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));
    if (rule) {
      setIncludeFreight(rule.includeFreight);
      setIncludeInsurance(rule.includeIns);
      if (existingProp?.insurance_code) {
        const parsedIns = parseInsuranceCodeString(existingProp.insurance_code, data.pricingRates);
        const effBase = rule.includeIns
          ? resolveEffectiveInsuranceBaseCode(parsedIns.baseCode, desired, isColdOrder, data.pricingRates)
          : 'INS-NONE';
        setInsBaseCode(effBase);
        setInsAddons(effBase === 'INS-NONE' ? [] : parsedIns.addonCodes);
      } else {
        setInsBaseCode(
          rule.includeIns
            ? resolveEffectiveInsuranceBaseCode('INS-NONE', desired, isColdOrder, data.pricingRates)
            : 'INS-NONE'
        );
        setInsAddons([]);
      }
    }
  };

  const palletPool = useMemo(() => {
    return computeOrderPalletSummary(itemsState, usePallet, data.pricingRates, toNum(palletRate));
  }, [itemsState, usePallet, data.pricingRates, palletRate]);

  const effectivePackingCost = packingManualCost !== '' ? toNum(packingManualCost) : palletPool.totalPackingPalletCost;

  const mix = useMemo(() => {
    return buildContainerMixState(
      { q20dc, q40dc, q40hc, q20rf, q40rf, q40rh },
      itemsState,
      usePallet,
      lclBasis,
      lclRate,
      data.products,
      data.pricingRates
    );
  }, [q20dc, q40dc, q40hc, q20rf, q40rf, q40rh, itemsState, usePallet, lclBasis, lclRate, data.products, data.pricingRates]);

  // Auto-filter Khung 2 by cargo temperature (Dry vs Reefer) & container size when an order is selected
  useEffect(() => {
    if (!selectedOrderId && itemsState.length === 0) {
      setKhung2TempFilter('ALL');
      setKhung2SizeFilter('ALL');
      return;
    }
    const hasCold =
      mix.reefer > 0 ||
      itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));
    const hasDry =
      mix.dry > 0 ||
      itemsState.some((it) => !isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));

    if (hasCold && !hasDry) setKhung2TempFilter('REEFER');
    else if (hasDry && !hasCold) setKhung2TempFilter('DRY');
    else setKhung2TempFilter('ALL');

    const has20 = mix.q20dc > 0 || mix.q20rf > 0;
    const has40 = mix.q40dc > 0 || mix.q40rf > 0;
    const has40Hc = mix.q40hc > 0;
    const has40Rh = mix.q40rh > 0;
    const countGroups = [has20, has40, has40Hc, has40Rh].filter(Boolean).length;
    if (countGroups === 1) {
      if (has20) setKhung2SizeFilter('20');
      else if (has40) setKhung2SizeFilter('40');
      else if (has40Hc) setKhung2SizeFilter('40HC');
      else setKhung2SizeFilter('40RH');
    } else if (mix.total === 0 && palletPool.totalCbm > 0) {
      if (palletPool.totalCbm <= 28) setKhung2SizeFilter('20');
      else if (palletPool.totalCbm <= 58) setKhung2SizeFilter('40');
      else setKhung2SizeFilter(hasCold && !hasDry ? '40RH' : '40HC');
    } else {
      setKhung2SizeFilter('ALL');
    }
  }, [
    selectedOrderId,
    itemsState,
    data.products,
    mix.reefer,
    mix.dry,
    mix.q20dc,
    mix.q20rf,
    mix.q40dc,
    mix.q40rf,
    mix.q40hc,
    mix.q40rh,
    mix.total,
    palletPool.totalCbm,
  ]);

  const activeSch = useMemo(() => data.schedules.find((s) => s.schedule_id === selectedScheduleId), [data.schedules, selectedScheduleId]);

  const scheduleEvaluations = useMemo(() => {
    const cLow = countryFilter.trim().toLowerCase();
    const pClean = deduplicatePortName(podFilter).toLowerCase();
    const list = data.schedules.filter((s) => {
      if (cLow && s.country.trim().toLowerCase() !== cLow) return false;
      if (pClean && deduplicatePortName(s.pod).toLowerCase() !== pClean) return false;
      return true;
    });
    const hasCold = itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name)) || mix.reefer > 0;
    const leadDays = hasCold ? 7 : 5;
    const earliest = new Date();
    earliest.setHours(0, 0, 0, 0);
    earliest.setDate(earliest.getDate() + leadDays);

    const evalMix =
      mix.total > 0 || mix.hasLcl
        ? mix
        : buildContainerMixState(
            { q20dc: hasCold ? 0 : 1, q40dc: 0, q40hc: 0, q20rf: hasCold ? 1 : 0, q40rf: 0, q40rh: 0 },
            itemsState,
            usePallet,
            lclBasis,
            lclRate,
            data.products,
            data.pricingRates
          );

    const parseDateMs = (raw?: string | null): number | null => {
      const s = String(raw || '').trim();
      if (!s) return null;
      const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      const parsed = dmy ? new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])) : new Date(s);
      const ms = parsed.getTime();
      return Number.isNaN(ms) ? null : ms;
    };

    const evals = list.map((s) => {
      const res = computeScheduleOceanAndMissing(s, evalMix);
      const etdMs = parseDateMs(s.etd);
      const etaMs = parseDateMs(s.eta);
      const isTooTight = etdMs !== null && etdMs < earliest.getTime();
      const rawTransit = etdMs !== null && etaMs !== null ? Math.round((etaMs - etdMs) / 86400000) : null;
      const transitDays = rawTransit !== null && Number.isFinite(rawTransit) && rawTransit > 0 ? rawTransit : null;
      return { s, res, hasMissing: res.missing.length > 0, isTooTight, transitDays, totalCost: res.ocean + res.surcharge, leadDays };
    });

    const feasible = evals.filter((e) => !e.isTooTight && !e.hasMissing && e.totalCost > 0);
    let cheapestId = '';
    let fastestId = '';
    let optimalId = '';
    if (feasible.length > 0) {
      const minCost = Math.min(...feasible.map((e) => e.totalCost));
      const maxCost = Math.max(...feasible.map((e) => e.totalCost));
      const validTransits = feasible.map((e) => e.transitDays).filter((d): d is number => d !== null && d > 0);
      const minTransit = validTransits.length > 0 ? Math.min(...validTransits) : null;
      const maxTransit = validTransits.length > 0 ? Math.max(...validTransits) : null;
      let bestScore = Infinity;
      feasible.forEach((e) => {
        if (e.totalCost === minCost && !cheapestId) cheapestId = e.s.schedule_id;
        if (minTransit !== null && e.transitDays === minTransit && !fastestId) fastestId = e.s.schedule_id;
        const cNorm = maxCost > minCost ? (e.totalCost - minCost) / (maxCost - minCost) : 0;
        const tNorm =
          minTransit !== null && maxTransit !== null && maxTransit > minTransit && e.transitDays !== null
            ? (e.transitDays - minTransit) / (maxTransit - minTransit)
            : 1;
        const sc = 0.6 * cNorm + 0.4 * tNorm;
        if (sc < bestScore) {
          bestScore = sc;
          optimalId = e.s.schedule_id;
        }
      });
    }
    return { evals, cheapestId, fastestId, optimalId };
  }, [data.schedules, data.products, countryFilter, podFilter, itemsState, mix]);

  const countryOptions = useMemo(() => {
    const s = new Set<string>();
    data.schedules.forEach((x) => x.country && s.add(x.country.trim()));
    return Array.from(s).sort().map((v) => ({ value: v, label: v }));
  }, [data.schedules]);

  const podOptions = useMemo(() => {
    const s = new Set<string>();
    data.schedules
      .filter((x) => !countryFilter || x.country.trim().toLowerCase() === countryFilter.trim().toLowerCase())
      .forEach((x) => {
        const cleanPod = deduplicatePortName(x.pod);
        if (cleanPod) s.add(cleanPod);
      });
    return Array.from(s).sort().map((v) => ({ value: v, label: v }));
  }, [data.schedules, countryFilter]);

  const insuranceBaseOptions = useMemo(() => {
    return insuranceCatalog.basePolicies.map((p) => ({
      value: p.fee_code,
      label: `${p.fee_code} · ${p.fee_name_vie}`,
      subLabel: `Tỷ lệ phí: ${fmtDecimal(p.standard_rate, 2)}%`,
    }));
  }, [insuranceCatalog.basePolicies]);

  // Core Cost Components
  const goodsCost = useMemo(() => {
    return itemsState.reduce((sum, it) => {
      const prod = data.products.find((p) => p.sku_code.toLowerCase() === it.sku.toLowerCase());
      return sum + toNum(it.weight) * toNum(prod?.unit_price);
    }, 0);
  }, [itemsState, data.products]);

  const schOceanRes = useMemo(() => computeScheduleOceanAndMissing(activeSch, mix), [activeSch, mix]);
  const fullLocalTotal = useMemo(() => computeLocalChargesForMix(mix, data.pricingRates), [mix, data.pricingRates]);
  const defaultTruckRate = useMemo(() => computeDomesticTruckingForMix(mix, data.pricingRates), [mix, data.pricingRates]);
  const customsSplit = useMemo(() => computeCustomsSplit(data.pricingRates, mix.total), [data.pricingRates, mix.total]);
  const optContainerMix = useMemo(
    () => solveOptimalContainerMix(itemsState, usePallet, data.products, data.pricingRates),
    [itemsState, usePallet, data.products, data.pricingRates]
  );

  const insurerOptions = useMemo(
    () => [
      { value: 'Bảo Việt (Bao Viet Insurance)', label: 'Bảo Việt (Bao Viet Insurance)', subLabel: 'Mặc định · Hàng hải VN' },
      { value: 'PVI Insurance', label: 'PVI Insurance', subLabel: 'Bảo hiểm Dầu khí' },
      { value: 'PTI Insurance', label: 'PTI Insurance', subLabel: 'Bảo hiểm Bưu điện' },
      { value: 'MIC Insurance', label: 'MIC Insurance', subLabel: 'Bảo hiểm Quân đội' },
      { value: 'BIC (BIDV Insurance)', label: 'BIC (BIDV Insurance)', subLabel: 'Bảo hiểm BIDV' },
      { value: 'Tokio Marine Vietnam', label: 'Tokio Marine Vietnam', subLabel: 'Tuyến Nhật / Châu Á' },
      { value: 'Chubb Vietnam', label: 'Chubb Vietnam', subLabel: 'Tuyến EU / US / All Risks' },
      { value: 'Liberty Insurance', label: 'Liberty Insurance', subLabel: 'Hàng hóa quốc tế' },
    ],
    []
  );

  const baseInsRatePct = useMemo(() => {
    if (insBaseCode === 'INS-NONE') return 0;
    if (insBaseRateOverrideStr.trim() !== '') {
      return Math.max(0, parseLocaleNumber(insBaseRateOverrideStr));
    }
    return toNum(insuranceCatalog.byCode[insBaseCode]?.standard_rate);
  }, [insBaseCode, insBaseRateOverrideStr, insuranceCatalog]);

  const selectedInsRatePct = useMemo(() => {
    if (insBaseCode === 'INS-NONE') return 0;
    const addonRate = insAddons.reduce((s, ac) => {
      const ov = insAddonRateOverrides[ac];
      const rate =
        ov !== undefined && ov.trim() !== ''
          ? Math.max(0, parseLocaleNumber(ov))
          : toNum(insuranceCatalog.byCode[ac]?.standard_rate);
      return s + rate;
    }, 0);
    return Math.round((baseInsRatePct + addonRate) * 10000) / 10000;
  }, [insBaseCode, baseInsRatePct, insAddons, insAddonRateOverrides, insuranceCatalog]);

  const insCombinedCode = useMemo(() => {
    if (insBaseCode === 'INS-NONE') return 'INS-NONE';
    return insAddons.length > 0 ? `${insBaseCode} + ${insAddons.join(' + ')}` : insBaseCode;
  }, [insBaseCode, insAddons]);

  const insClauseEng = useMemo(
    () => buildCombinedInsuranceClauseEng(insBaseCode, insAddons, recIncoterm, data.pricingRates),
    [insBaseCode, insAddons, recIncoterm, data.pricingRates]
  );

  // Three-Layer LCL Preliminary Costing Engine (synced with solveOptimalContainerMix <55% usable 20' rule)
  const lclPrelim = useMemo(() => {
    const totalCbm = palletPool.totalCbm;
    const optRecommendsLcl = optContainerMix.dryMode === 'LCL' || optContainerMix.reeferMode === 'LCL';
    const isUnderOneContainer = mix.hasLcl || (mix.total === 0 && optRecommendsLcl && totalCbm > 0);
    const hasRealFwdOverride = fwdOcean > 0 || Boolean(appliedFwdName);
    const isPrelimActive = isUnderOneContainer && !hasRealFwdOverride;

    const isColdCargo =
      mix.reefer > 0 ||
      itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));

    const rawCbm = mix.hasLcl ? mix.lclCbm : totalCbm;
    const rawTons = (mix.hasLcl ? mix.lclWeightKg : palletPool.totalGrossWeightKg) / 1000;
    const cbmBufferPct = Math.max(0, parseLocaleNumber(lclCbmBufferPctStr));
    const bufferedCbm = rawCbm > 0 ? Math.ceil(rawCbm * (1 + cbmBufferPct / 100)) : 0;
    const bufferedWm = rawCbm > 0 || rawTons > 0 ? Math.max(1, Math.max(rawTons, bufferedCbm)) : 0;

    // Auto safety variance by Incoterm & Cold/Dry temperature group
    const isCfrOrCif =
      recIncoterm === 'CFR' || recIncoterm === 'CIF' || recIncoterm === 'CPT' || recIncoterm === 'CIP';
    const autoSafetyVarPct = isColdCargo ? 30 : isCfrOrCif ? 25 : 18;
    const autoSafetyRangeLabel = isColdCargo
      ? '+25% – +35% (Reefer / Đông lạnh)'
      : isCfrOrCif
      ? '+20% – +30% (CFR / CIF Hàng khô)'
      : '+15% – +20% (FOB / FCA Hàng khô)';
    const safetyVarPct =
      lclSafetyVarPctOverride.trim() !== ''
        ? Math.max(0, parseLocaleNumber(lclSafetyVarPctOverride))
        : autoSafetyVarPct;

    const fxBufferPct = Math.max(0, parseLocaleNumber(lclFxBufferPctStr));

    // Layer A: Volume-Variable Costs (Ocean + CFS + Domestic Trucking with W/M buffer & safety variance)
    const unitBasisQty =
      lclBasis === 'CBM' ? bufferedCbm : lclBasis === 'TON' ? Math.max(1, rawTons) : bufferedWm;
    const baseOceanCfsUsd = Math.round(unitBasisQty * (lclRate > 0 ? lclRate : 65) * 100) / 100;
    const baseTruckUsd = selfTruckRate > 0 ? selfTruckRate : defaultTruckRate;
    const layerAOceanCfsUsd = Math.round(baseOceanCfsUsd * (1 + safetyVarPct / 100) * 100) / 100;
    const layerATruckUsd =
      Math.round(baseTruckUsd * (1 + safetyVarPct / 100) * (1 + fxBufferPct / 100) * 100) / 100;
    const layerATotalUsd = Math.round((layerAOceanCfsUsd + layerATruckUsd) * 100) / 100;

    // Layer B: Fixed Per-Shipment Costs (DO NOT multiply by W/M or % of CBM!)
    const fixedBlDocUsd = Math.max(0, parseLocaleNumber(lclBlDocFeeStr));
    const fixedCustomsUsd = customsSplit.customsExportUsd;
    const fixedPermitsUsd = customsSplit.permitsUsd;
    const fixedContingencyUsd = Math.max(0, parseLocaleNumber(lclFixedContingencyStr));
    const layerBBaseUsd =
      Math.round((fixedBlDocUsd + fixedCustomsUsd + fixedPermitsUsd + fixedContingencyUsd) * 100) / 100;
    const layerBTotalUsd = Math.round(layerBBaseUsd * (1 + fxBufferPct / 100) * 100) / 100;

    const prelimTotalLogisticsUsd = Math.round((layerATotalUsd + layerBTotalUsd) * 100) / 100;

    return {
      isUnderOneContainer,
      hasRealFwdOverride,
      isPrelimActive,
      isColdCargo,
      isCfrOrCif,
      rawCbm,
      rawTons,
      cbmBufferPct,
      bufferedCbm,
      bufferedWm,
      autoSafetyVarPct,
      autoSafetyRangeLabel,
      safetyVarPct,
      fxBufferPct,
      baseOceanCfsUsd,
      baseTruckUsd,
      layerAOceanCfsUsd,
      layerATruckUsd,
      layerATotalUsd,
      fixedBlDocUsd,
      fixedCustomsUsd,
      fixedPermitsUsd,
      fixedContingencyUsd,
      layerBBaseUsd,
      layerBTotalUsd,
      prelimTotalLogisticsUsd,
    };
  }, [
    palletPool.totalCbm,
    palletPool.totalGrossWeightKg,
    optContainerMix,
    mix.hasLcl,
    mix.total,
    mix.reefer,
    mix.lclCbm,
    mix.lclWeightKg,
    fwdOcean,
    appliedFwdName,
    itemsState,
    data.products,
    lclCbmBufferPctStr,
    lclSafetyVarPctOverride,
    lclFxBufferPctStr,
    lclBasis,
    lclRate,
    selfTruckRate,
    defaultTruckRate,
    lclBlDocFeeStr,
    customsSplit.customsExportUsd,
    customsSplit.permitsUsd,
    lclFixedContingencyStr,
    recIncoterm,
  ]);

  // Final Calculations for Khung 4 (Exact Incoterms 2020, Insurance 110% & Selected Self/Hybrid/FWD or 3-Layer LCL Prelim)
  const costing = useMemo(() => {
    const goodsAndPack = goodsCost + effectivePackingCost;
    const exwSell = Math.round(goodsAndPack * (1 + marginPct / 100) * 100) / 100;

    const schOcean = schOceanRes.ocean;
    const schSurcharge = schOceanRes.surcharge;
    const selfOceanBase = schOcean + schSurcharge;
    const effSelfTruckVal = selfTruckRate > 0 ? selfTruckRate : defaultTruckRate;
    const selfCustomsVal = customsSplit.customsExportUsd;
    const selfPermitsVal = customsSplit.permitsUsd;

    const effFwdOcean = fwdOcean > 0 ? fwdOcean : selfOceanBase + (mix.hasLcl ? 0 : fullLocalTotal);
    const effFwdTruck = fwdTruck > 0 ? fwdTruck : effSelfTruckVal;
    const effFwdCustoms = fwdCustoms > 0 ? fwdCustoms : selfCustomsVal;
    const effFwdPermits = fwdPermits > 0 ? fwdPermits : selfPermitsVal;

    const selfOceanTotal = mix.hasLcl ? null : Math.round((selfOceanBase + fullLocalTotal) * 100) / 100;
    const selfTotal =
      selfOceanTotal !== null
        ? Math.round((selfOceanTotal + effSelfTruckVal + selfCustomsVal + selfPermitsVal) * 100) / 100
        : null;
    const fwdAllTotal = Math.round((effFwdOcean + effFwdTruck + effFwdCustoms + effFwdPermits) * 100) / 100;

    const hybridOcean = selfOceanChecked && selfOceanTotal !== null ? selfOceanTotal : effFwdOcean;
    const hybridTruck = selfTruckChecked ? effSelfTruckVal : effFwdTruck;
    const hybridCustoms = selfCustomsChecked ? selfCustomsVal : effFwdCustoms;
    const hybridPermits = selfPermitsChecked ? selfPermitsVal : effFwdPermits;
    const hybridTotal = Math.round((hybridOcean + hybridTruck + hybridCustoms + hybridPermits) * 100) / 100;

    // Feed selected execution option (or 3-Layer LCL Preliminary Engine when under 1 container & no real FWD quote yet)
    const useFwdOceanLine =
      (execOption === 'FWD_ALL' && fwdOcean > 0) ||
      (execOption === 'HYBRID' && (!selfOceanChecked || mix.hasLcl) && fwdOcean > 0) ||
      (mix.hasLcl && fwdOcean > 0 && selfOceanBase === 0);

    const activeTrucking = lclPrelim.isPrelimActive
      ? lclPrelim.layerATruckUsd
      : execOption === 'SELF'
      ? effSelfTruckVal
      : execOption === 'FWD_ALL'
      ? effFwdTruck
      : hybridTruck;
    const activeCustoms = lclPrelim.isPrelimActive
      ? lclPrelim.layerBTotalUsd
      : execOption === 'SELF'
      ? selfCustomsVal + selfPermitsVal
      : execOption === 'FWD_ALL'
      ? effFwdCustoms + effFwdPermits
      : hybridCustoms + hybridPermits;
    const activeLocal = lclPrelim.isPrelimActive || useFwdOceanLine ? 0 : fullLocalTotal;
    const activeOcean = lclPrelim.isPrelimActive
      ? lclPrelim.layerAOceanCfsUsd
      : useFwdOceanLine
      ? fwdOcean
      : schOcean;
    const activeSurcharge = lclPrelim.isPrelimActive || useFwdOceanLine ? 0 : schSurcharge;

    const originCharges = activeTrucking + activeLocal + activeCustoms;
    const fobSell = Math.round((exwSell + originCharges) * 100) / 100;

    const freightF = activeOcean + activeSurcharge;
    const cfrSell = Math.round((fobSell + freightF) * 100) / 100;

    const defaultCifPct = toNum(insuranceCatalog.byCode['INS-ICC-C']?.standard_rate) || 0.12;
    const defaultCipPct = toNum(insuranceCatalog.byCode['INS-ICC-A']?.standard_rate) || 0.25;
    const defaultFrzPct = toNum(insuranceCatalog.byCode['INS-FRZ-A']?.standard_rate) || 0.35;
    const isColdCargo = mix.reefer > 0 || itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));
    const routeRiskAddonPct = lclInsRouteRiskBuffer ? 0.05 : 0;
    const hasManualBaseRateOverride = insBaseCode !== 'INS-NONE' && insBaseRateOverrideStr.trim() !== '';
    const shareSelectedRate =
      selectedInsRatePct > 0 && (hasManualBaseRateOverride || (isColdCargo && insBaseCode === 'INS-FRZ-A'));
    const cifRatePct =
      ((recIncoterm === 'CIF' || shareSelectedRate) && selectedInsRatePct > 0
        ? selectedInsRatePct
        : isColdCargo
        ? defaultFrzPct
        : defaultCifPct) + routeRiskAddonPct;
    const cipRatePct =
      ((recIncoterm === 'CIP' || shareSelectedRate) && selectedInsRatePct > 0
        ? selectedInsRatePct
        : isColdCargo
        ? defaultFrzPct
        : defaultCipPct) + routeRiskAddonPct;
    const insCif = computeInsurancePremiumExact(cfrSell, cifRatePct);
    const insCip = computeInsurancePremiumExact(cfrSell, cipRatePct);
    const cifSell = Math.round((cfrSell + insCif) * 100) / 100;
    const cipSell = Math.round((cfrSell + insCip) * 100) / 100;

    const isExw = recIncoterm === 'EXW';
    const isFobGroup = recIncoterm === 'FCA' || recIncoterm === 'FAS' || recIncoterm === 'FOB';
    const isCfrGroup = recIncoterm === 'CFR' || recIncoterm === 'CPT';
    const isCif = recIncoterm === 'CIF';
    const isCip = recIncoterm === 'CIP';
    const isDestGroup = recIncoterm === 'DAP' || recIncoterm === 'DPU' || recIncoterm === 'DDP';

    const effTrucking = isExw ? 0 : activeTrucking;
    const localTotal = isExw ? 0 : activeLocal;
    const customsTotal = isExw ? 0 : activeCustoms;
    const effOcean = !isExw && !isFobGroup && includeFreight ? activeOcean : 0;
    const effSurcharge = !isExw && !isFobGroup && includeFreight ? activeSurcharge : 0;
    const effDest = isDestGroup
      ? toNum(destExtra) + (recIncoterm === 'DDP' ? toNum(importDutyUsd) : 0)
      : 0;

    let effInsurance = 0;
    if (isCif && includeInsurance) {
      effInsurance = manualInsurance !== '' ? toNum(manualInsurance) : insCif;
    } else if (isCip && includeInsurance) {
      effInsurance = manualInsurance !== '' ? toNum(manualInsurance) : insCip;
    } else if (isDestGroup && includeInsurance) {
      const ratePct = selectedInsRatePct > 0 ? selectedInsRatePct : defaultCifPct;
      effInsurance = manualInsurance !== '' ? toNum(manualInsurance) : computeInsurancePremiumExact(cfrSell, ratePct);
    } else if (isExw || isFobGroup || isCfrGroup || !includeInsurance) {
      effInsurance = 0;
    }

    const totalFreightLocal = effTrucking + localTotal + customsTotal + effOcean + effSurcharge + effDest;
    const finalSelling = isExw
      ? exwSell
      : isFobGroup
      ? fobSell
      : Math.round((fobSell + effOcean + effSurcharge + effDest + effInsurance) * 100) / 100;

    const totalInputCost = Math.round(
      (goodsCost + effectivePackingCost + effTrucking + localTotal + customsTotal + effOcean + effSurcharge + effInsurance + effDest) * 100
    ) / 100;
    const marginUsd = Math.round((finalSelling - totalInputCost) * 100) / 100;

    const computedFloor = Math.round(
      (goodsAndPack * (1 + minMarginPct / 100) +
        (isExw ? 0 : originCharges) +
        effOcean +
        effSurcharge +
        effDest +
        effInsurance) *
        100
    ) / 100;
    const floorPrice = manualFloorPrice !== '' ? toNum(manualFloorPrice) : computedFloor;

    const internalCost = lclPrelim.isPrelimActive
      ? lclPrelim.prelimTotalLogisticsUsd
      : execOption === 'SELF' && selfTotal !== null
      ? selfTotal
      : execOption === 'HYBRID'
      ? hybridTotal
      : fwdAllTotal;
    const buyerCharge = Math.round(totalFreightLocal * 100) / 100;
    const internalProfit = Math.round((buyerCharge - internalCost) * 100) / 100;

    return {
      effTrucking,
      effOcean,
      effSurcharge,
      localTotal,
      customsTotal,
      effDest,
      totalFreightLocal,
      effInsurance,
      totalInputCost,
      marginUsd,
      finalSelling,
      floorPrice,
      computedFloor,
      exwSell,
      fobSell,
      cfrSell,
      cifSell,
      cipSell,
      cifRatePct,
      cipRatePct,
      effSelfTruckVal,
      selfOceanTotal,
      selfTotal,
      hybridTotal,
      fwdAllTotal,
      internalCost,
      buyerCharge,
      internalProfit,
    };
  }, [
    goodsCost, effectivePackingCost, marginPct, selfTruckChecked, selfTruckRate, defaultTruckRate,
    fwdTruck, fullLocalTotal, customsSplit, schOceanRes, mix.hasLcl, mix.reefer, itemsState, data.products, fwdOcean,
    insuranceCatalog, recIncoterm, selectedInsRatePct, insBaseCode, insBaseRateOverrideStr, includeFreight, destExtra, importDutyUsd,
    includeInsurance, manualInsurance, minMarginPct, manualFloorPrice, fwdCustoms, fwdPermits,
    selfOceanChecked, selfCustomsChecked, selfPermitsChecked, execOption, lclPrelim, lclInsRouteRiskBuffer,
  ]);

  const applyIncotermToKhung4 = (code: string) => {
    setRecIncoterm(code);
    setManualFloorPrice('');
    const rule = INCOTERMS_2020_MATRIX.find((r) => r.code === code);
    const isCold = mix.reefer > 0 || itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));
    if (rule) {
      setIncludeFreight(rule.includeFreight);
      setIncludeInsurance(rule.includeIns);
      setManualInsurance('');
      setInsBaseRateOverrideStr('');
      if (!rule.includeIns) {
        setInsBaseCode('INS-NONE');
        setInsAddons([]);
      } else {
        const defaultCode = resolveEffectiveInsuranceBaseCode('INS-NONE', code, isCold, data.pricingRates);
        setInsBaseCode(defaultCode);
        setInsAddons(
          code === 'CIF' && !isCold && insuranceCatalog.byCode['INS-EXT-SWH'] ? ['INS-EXT-SWH'] : []
        );
      }
    }
  };

  const handleAskAi = async (autoApply: boolean) => {
    if (!selectedOrderId) {
      onToast('warning', 'Vui lòng chọn đơn hàng ở Khung 1 trước khi gọi AI.');
      return;
    }
    if (!autoApply && !aiQuestion.trim()) return;

    const userText = aiQuestion.trim() || `Phân tích đơn ${selectedOrderId} (${selectedCus?.consignee_name || ''} · ${countryFilter || '-'}) và đề xuất đồng thời Incoterms 2020 + gói Bảo hiểm tối ưu.`;
    const nextHistory = [...aiMessages, { role: 'user' as const, text: userText }];
    setAiMessages(nextHistory);
    if (!autoApply) setAiQuestion('');
    setAiLoading(true);

    try {
      const resp = await fetch('/api/gemini', {
        method: 'POST',
        headers: await getSupabaseAuthHeaders(),
        body: JSON.stringify({
          orderId: selectedOrderId,
          question: aiQuestion.trim(),
          chatHistory: aiMessages.map((m) => ({ role: m.role, text: m.text })),
          insuranceRates: insuranceCatalog.all,
          incotermsHandbook: data.incoterms,
          orderContext: {
            Order_ID: selectedOrderId,
            Customer: selectedCus?.consignee_name || selectedInq?.consignee_id,
            Country: countryFilter || selectedCus?.country || '',
            POD: podFilter || activeSch?.pod || '',
            Container_Mix: mix.summaryStr,
            Items: itemsState.map((i) => `${i.name} (${i.weight} KG)`),
            Payment_Terms: selectedInq?.proposed_payment_term || '',
            Requested_Incoterm: selectedInq?.desired_incoterm || '',
            Goods_And_Packing_USD: Math.round((goodsCost + effectivePackingCost) * 100) / 100,
            Ocean_Freight_And_Surcharge_USD: Math.round((schOceanRes.ocean + schOceanRes.surcharge) * 100) / 100,
          },
        }),
      });
      const json = await resp.json();
      if (!resp.ok || json.success === false) {
        throw new Error(json.message || 'Không thể kết nối Gemini AI.');
      }
      const recTerms: string[] = Array.isArray(json.recommendedIncoterms) ? json.recommendedIncoterms.map((x: string) => x.toUpperCase()) : [];
      const best = String(json.bestIncoterm || recTerms[0] || '').toUpperCase();
      const recIns = String(json.recommendedInsuranceCode || '').toUpperCase();
      const recAddons: string[] = Array.isArray(json.recommendedInsuranceAddons) ? json.recommendedInsuranceAddons.map((x: string) => x.toUpperCase()) : [];

      if (best) setAiBestTerm(best);
      if (json.reason) setAiBestReason(json.reason);

      setAiMessages([
        ...nextHistory,
        {
          role: 'assistant',
          text: json.replyText || 'Đã hoàn tất phân tích.',
          recommendedIncoterms: recTerms,
          bestIncoterm: best,
          reason: json.reason,
          recommendedInsuranceCode: recIns,
          recommendedInsuranceAddons: recAddons,
          insuranceReason: json.insuranceReason,
        },
      ]);

      if (autoApply && recTerms.length > 0) {
        setProposedIncoterms(recTerms);
        if (best) applyIncotermToKhung4(best);
        if (recIns && (best === 'CIF' || best === 'CIP' || !best)) {
          setInsBaseCode(recIns);
          setInsAddons(recAddons);
        }
      }
    } catch (err: any) {
      onToast('error', err?.message || 'Lỗi gọi Gemini AI.');
    } finally {
      setAiLoading(false);
    }
  };

  // Khung 3 comparison rows (synchronized with Khung 4 exact Incoterms 2020 formulas)
  const comparisonRows = useMemo(() => {
    const iccCRate = toNum(insuranceCatalog.byCode['INS-ICC-C']?.standard_rate) || 0.12;
    const iccARate = toNum(insuranceCatalog.byCode['INS-ICC-A']?.standard_rate) || 0.25;
    const frzARate = toNum(insuranceCatalog.byCode['INS-FRZ-A']?.standard_rate) || 0.35;
    const isColdComparison =
      mix.reefer > 0 ||
      itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));
    const goodsPack = goodsCost + effectivePackingCost;
    const originFees = (selfTruckChecked ? costing.effSelfTruckVal : fwdTruck) + fullLocalTotal + customsSplit.customsTotal;
    const freightF = (schOceanRes.ocean + schOceanRes.surcharge) > 0
      ? (schOceanRes.ocean + schOceanRes.surcharge)
      : (mix.hasLcl && fwdOcean > 0 ? fwdOcean : 0);

    return INCOTERMS_2020_MATRIX.filter((r) => proposedIncoterms.includes(r.code)).map((row) => {
      const exwVal = Math.round(goodsPack * (1 + marginPct / 100) * 100) / 100;
      const localAndCustoms = row.includeLocal ? originFees : 0;
      const freight = row.includeFreight ? freightF : 0;
      const dest = row.includeDest ? toNum(destExtra) + (row.code === 'DDP' ? toNum(importDutyUsd) : 0) : 0;
      const appliedFees = Math.round((localAndCustoms + freight + dest) * 100) / 100;
      let ins = 0;
      let insLabel = '';
      if (row.code === 'CIF') {
        const rate = isColdComparison ? frzARate : iccCRate;
        ins = computeInsurancePremiumExact(exwVal + localAndCustoms + freight, rate);
        insLabel = isColdComparison ? `Frozen A (${fmtDecimal(rate, 2)}%)` : `ICC C (${fmtDecimal(rate, 2)}%)`;
      } else if (row.code === 'CIP') {
        const rate = isColdComparison ? frzARate : iccARate;
        ins = computeInsurancePremiumExact(exwVal + localAndCustoms + freight, rate);
        insLabel = isColdComparison ? `Frozen A (${fmtDecimal(rate, 2)}%)` : `ICC A (${fmtDecimal(rate, 2)}%)`;
      }
      const total = Math.round((exwVal + appliedFees + ins) * 100) / 100;
      return { row, exwVal, appliedFees, ins, insLabel, total };
    });
  }, [
    proposedIncoterms, insuranceCatalog, goodsCost, effectivePackingCost, marginPct,
    selfTruckChecked, costing.effSelfTruckVal, fwdTruck, fullLocalTotal, customsSplit,
    schOceanRes, mix.hasLcl, mix.reefer, itemsState, data.products, fwdOcean, destExtra, importDutyUsd,
  ]);

  const optimalCode = useMemo(() => {
    if (aiBestTerm && proposedIncoterms.includes(aiBestTerm)) return aiBestTerm;
    if (proposedIncoterms.includes('CIP') && mix.reefer > 0) return 'CIP';
    if (proposedIncoterms.includes('CIF')) return 'CIF';
    return proposedIncoterms[0] || recIncoterm;
  }, [aiBestTerm, proposedIncoterms, mix.reefer, recIncoterm]);

  const handleSave = async () => {
    if (!selectedOrderId) {
      onToast('warning', 'Vui lòng chọn Mã đơn hàng ở Khung 1.');
      return;
    }
    const existingSignedOrder = data.orders.find((o) => o.order_id === selectedOrderId);
    if (existingSignedOrder) {
      const st = String(existingSignedOrder.fulfillment_status || '').toLowerCase();
      if (st.includes('đã ký') || st.includes('signed') || st.includes('booking') || st.includes('hoàn thành') || st.includes('completed')) {
        onToast('warning', `Đơn ${selectedOrderId} đã ký hợp đồng (${existingSignedOrder.contract_no || 'N/A'}) nên không thể ghi đè giá.`);
        return;
      }
    }
    if (mix.total <= 0 && !mix.hasLcl) {
      onToast('warning', 'Vui lòng nhập ít nhất 1 container hoặc hàng lẻ LCL.');
      return;
    }
    const usingCarrierSchedule = bookingChannelLock !== 'FWD' && fwdOcean <= 0 && Boolean(activeSch);
    if (usingCarrierSchedule && activeSch) {
      if (schOceanRes.missing.length > 0) {
        onToast('warning', `Lịch tàu ${activeSch.shipping_line} đang thiếu giá cước cho: ${schOceanRes.missing.join(', ')}. Vui lòng chọn lịch khác hoặc nhập báo giá FWD.`);
        return;
      }
      const exp = computeFreightExpiryStatus(activeSch);
      if (exp.state === 'EXPIRED') {
        onToast('warning', `Lịch tàu ${activeSch.shipping_line} đã hết hạn hiệu lực (${formatDateDDMMYYYY(activeSch.expiry_date)}). Vui lòng chọn lịch còn hạn.`);
        return;
      }
    }
    if (costing.floorPrice > 0 && costing.finalSelling < costing.floorPrice) {
      onToast(
        'warning',
        `Giá bán (${fmtUSD(costing.finalSelling)}) không được thấp hơn Giá sàn (${fmtUSD(costing.floorPrice)}). Vui lòng điều chỉnh trước khi lưu.`
      );
      return;
    }
    setSaving(true);
    try {
      const syncedProposed = proposedIncoterms.includes(recIncoterm) ? proposedIncoterms : [recIncoterm, ...proposedIncoterms];
      const proposal: PricingProposal = {
        order_id: selectedOrderId,
        xnk_rep: currentUser.full_name,
        schedule_id: selectedScheduleId,
        container_type: mix.summaryStr || (mix.hasLcl ? 'LCL (Forwarder)' : ''),
        container_qty: mix.total,
        total_freight_local: Math.round(costing.totalFreightLocal * 100) / 100,
        insurance_cost: Math.round(costing.effInsurance * 100) / 100,
        goods_cost: Math.round(goodsCost * 100) / 100,
        recommended_incoterm: recIncoterm,
        final_selling_price: Math.round(costing.finalSelling * 100) / 100,
        booking_date: todayIsoDate(),
        booking_status: WORKFLOW_STATUS.PRICED_READY,
        packing_pallet_cost: Math.round(effectivePackingCost * 100) / 100,
        insurance_code: insCombinedCode,
        total_cartons: palletPool.totalCartons,
        total_pallets: palletPool.totalPallets,
        pallet_fee: palletPool.palletFee,
        total_gross_weight: palletPool.totalGrossWeightKg,
        total_cbm: palletPool.totalCbm,
        proposed_incoterms: syncedProposed.join(', '),
      };
      const extraMeta: ProposalExtraMeta = {
        order_id: selectedOrderId,
        quotation_no: cleanQuoteNoForCustomer(
          proposalMetaMap[selectedOrderId]?.quotation_no || '',
          selectedOrderId
        ),
        floor_price_usd: Math.round(costing.floorPrice * 100) / 100,
        min_margin_pct: minMarginPct,
        margin_pct: marginPct,
        exw_price: costing.exwSell,
        fob_price: costing.fobSell,
        cfr_price: costing.cfrSell,
        cif_price: costing.cifSell,
        dest_extra: destExtra,
        import_duty_usd: importDutyUsd,
        freight_exec_option: execOption,
        self_trucking: costing.effSelfTruckVal,
        fwd_ocean: fwdOcean,
        fwd_trucking: fwdTruck,
        fwd_customs: fwdCustoms,
        fwd_permits: fwdPermits,
        internal_cost_usd: costing.internalCost,
        buyer_charge_usd: costing.buyerCharge,
        internal_profit_usd: costing.internalProfit,
        use_pallet: usePallet,
        lcl_basis: lclBasis,
        lcl_rate: lclRate,
        validity_days: Math.min(15, Math.max(7, Math.round(parseLocaleNumber(quoteValidityDaysStr) || 10))),
        note: calcNote,
      };
      await onSaveProposal(proposal, extraMeta, JSON.stringify(itemsState));
    } finally {
      setSaving(false);
    }
  };

  const updateFwdQuote = (id: string, patch: Partial<MultiFwdQuoteItem>) => {
    setFwdQuotes((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const handleScanFwdQuoteFile = async (fwdId: string, file: File) => {
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const allowed = ['jpg', 'jpeg', 'png', 'pdf', 'xlsx', 'docx'];
    if (!allowed.includes(ext)) {
      onToast('warning', 'Chỉ hỗ trợ quét file báo giá định dạng .jpg, .png, .pdf, .xlsx, .docx.');
      return;
    }

    setScanningFwdId(fwdId);
    try {
      let filePreviewUrl: string | undefined;
      let fileBase64 = '';
      let mimeType = file.type || '';
      let extractedText = '';

      if (ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'pdf') {
        if (!mimeType) {
          mimeType = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg';
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Không đọc được file tải lên.'));
          reader.readAsDataURL(file);
        });
        filePreviewUrl = dataUrl;
        fileBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      } else if (ext === 'docx') {
        const buf = await file.arrayBuffer();
        const res = await mammoth.convertToHtml({ arrayBuffer: buf });
        extractedText = (res.value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      } else if (ext === 'xlsx') {
        const buf = await file.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        const xmlParts: string[] = [];
        const sharedXml = await zip.file('xl/sharedStrings.xml')?.async('string');
        if (sharedXml) {
          xmlParts.push(sharedXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
        }
        const sheetFiles = Object.keys(zip.files).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
        for (const sf of sheetFiles.slice(0, 3)) {
          const sXml = await zip.file(sf)?.async('string');
          if (sXml) xmlParts.push(sXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
        }
        extractedText = xmlParts.join('\n').trim();
      }

      // Immediately attach file metadata + preview so user can inspect right away
      updateFwdQuote(fwdId, {
        fileName: file.name,
        fileMimeType: mimeType || ext,
        filePreviewUrl,
        extractedTextSnippet: extractedText ? extractedText.slice(0, 2000) : undefined,
      });

      // Call Gemini AI/OCR extraction endpoint
      let parsed: any = null;
      try {
        const resp = await fetch('/api/gemini', {
          method: 'POST',
          headers: await getSupabaseAuthHeaders(),
          body: JSON.stringify({
            action: 'extract_fwd_quote',
            fileName: file.name,
            fileBase64: fileBase64 || undefined,
            mimeType: fileBase64 ? mimeType : undefined,
            text: extractedText || undefined,
          }),
        });
        const json = await resp.json();
        if (resp.ok && json?.success && json?.extracted) {
          parsed = json.extracted;
        }
      } catch {
        // Fallback to local text parser below
      }

      if (!parsed) {
        parsed = parseFwdQuoteFallbackFromText(extractedText, file.name);
      }

      setFwdQuotes((prev) =>
        prev.map((q) => {
          if (q.id !== fwdId) return q;
          return {
            ...q,
            fwdName: parsed.fwdName?.trim() ? parsed.fwdName.trim() : q.fwdName,
            scheduleNote: parsed.scheduleNote?.trim() ? parsed.scheduleNote.trim() : q.scheduleNote,
            quoteRef: parsed.quoteRef?.trim() ? parsed.quoteRef.trim() : q.quoteRef,
            currencyBasis: parsed.currencyBasis?.trim() ? parsed.currencyBasis.trim() : q.currencyBasis,
            oceanLocalStr: toNum(parsed.oceanLocalUsd) > 0 ? fmtDecimal(toNum(parsed.oceanLocalUsd), 2) : q.oceanLocalStr,
            truckingStr: toNum(parsed.truckingUsd) > 0 ? fmtDecimal(toNum(parsed.truckingUsd), 2) : q.truckingStr,
            customsStr: toNum(parsed.customsUsd) > 0 ? fmtDecimal(toNum(parsed.customsUsd), 2) : q.customsStr,
            permitsStr: toNum(parsed.permitsUsd) > 0 ? fmtDecimal(toNum(parsed.permitsUsd), 2) : q.permitsStr,
            otherSurchargeStr: toNum(parsed.otherSurchargeUsd) > 0 ? fmtDecimal(toNum(parsed.otherSurchargeUsd), 2) : q.otherSurchargeStr,
            otherSurchargeNote: parsed.note?.trim() ? parsed.note.trim() : q.otherSurchargeNote,
          };
        })
      );
      setActivePreviewFwdId(fwdId);
      onToast('success', `Đã quét file ${file.name} và điền sẵn giá nháp (bạn có thể chỉnh sửa tự do mọi ô).`);
    } catch (err: any) {
      onToast('error', err?.message || 'Lỗi đọc file báo giá FWD.');
    } finally {
      setScanningFwdId(null);
    }
  };

  const applyFwdQuoteToCosting = (q: MultiFwdQuoteItem) => {
    const oceanPlusOther =
      Math.round((parseLocaleNumber(q.oceanLocalStr) + parseLocaleNumber(q.otherSurchargeStr)) * 100) / 100;
    const truckVal = parseLocaleNumber(q.truckingStr);
    const customsVal = parseLocaleNumber(q.customsStr);
    const permitsVal = parseLocaleNumber(q.permitsStr);

    if (oceanPlusOther > 0) setFwdOceanStr(fmtDecimal(oceanPlusOther, 2));
    if (truckVal > 0) setFwdTruckStr(fmtDecimal(truckVal, 2));
    if (customsVal > 0) setFwdCustomsStr(fmtDecimal(customsVal, 2));
    if (permitsVal > 0) setFwdPermitsStr(fmtDecimal(permitsVal, 2));

    setAppliedFwdName(q.fwdName?.trim() || 'FWD');
    setShowFwdCompare(true);
    setExecOption(mix.hasLcl ? 'FWD_ALL' : 'HYBRID');
    setBookingChannelLock('FWD');
    if (selectedOrderId) {
      saveBookingPartnerHandoff(selectedOrderId, {
        source: 'FWD',
        fwdName: q.fwdName?.trim() || '',
        contactEmail: q.contactEmail?.trim() || '',
        proposedPod: q.proposedPod?.trim() || '',
        quoteRef: q.quoteRef?.trim() || '',
        scheduleNote: q.scheduleNote?.trim() || '',
      });
    }
    setMultiFwdModalOpen(false);
    onToast('success', `Đã áp dụng giá thực tế từ ${q.fwdName || 'FWD'} (ghi đè dự toán sơ bộ 3 lớp) và khóa chéo kênh Hãng tàu trực tiếp.`);
  };

  const handleResetMultiFwdData = () => {
    const fresh = [createBlankFwdQuote(1), createBlankFwdQuote(2)];
    setFwdQuotes(fresh);
    setActivePreviewFwdId(null);
    setConfirmClearFwdModal(false);
    try {
      localStorage.removeItem(multiFwdStorageKey);
    } catch {
      // ignore
    }
    onToast('info', 'Đã xóa dữ liệu so sánh tạm trong cửa sổ So sánh nhiều FWD (không ảnh hưởng đơn hàng chính).');
  };

  return (
    <div className="space-y-5">
      {/* KHUNG 1: Order + Packing + 6 ISO Container Mix */}
      <div className="agri-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#f4d98a]" /> Khung 1 · Hồ sơ Đơn hàng, Đóng gói &amp; Phân bổ 6 Loại Container (FCL / LCL)
            </h3>
            <p className="text-[11px] text-[#d2ebe0]">Tự động tối ưu &lt; 55% cont 20' sang LCL hoặc phân bổ tổ hợp 20'DC / 40'DC / 40'HC / 20'RF / 40'RF / 40'RH</p>
          </div>
          <div className="w-80">
            <SearchableCombo
              value={selectedOrderId}
              onChange={loadOrderIntoCalculator}
              options={orderOptions}
              allowCustom={false}
              placeholder="-- Chọn Mã đơn hàng (RFQ) --"
            />
          </div>
        </div>

        {selectedInq && (
          <div className="agri-card-inner p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#186635]/30 pb-3">
              <div>
                <div className="font-extrabold text-sm text-[#07281c]">{selectedCus?.consignee_name || selectedInq.consignee_id}</div>
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  {selectedCus?.country && <span className="px-2 py-0.5 rounded bg-[#0f4a33] text-[#fff5d6] font-bold">{selectedCus.country}</span>}
                  <span className="px-2 py-0.5 rounded bg-[#f4d98a] text-[#07281c] font-bold">
                    C/O gợi ý: {suggestCoFormCode('', selectedCus?.country)}
                  </span>
                  {(() => {
                    const cleanReqPart = (v: unknown): string => {
                      const s = String(v ?? '').trim();
                      if (!s || /^[.\-·—\s]+$/.test(s)) return '';
                      return s;
                    };
                    const reqParts = [
                      cleanReqPart(selectedInq.desired_incoterm),
                      cleanReqPart(selectedInq.proposed_payment_term),
                    ].filter(Boolean);
                    if (reqParts.length === 0) return null;
                    return (
                      <span className="font-mono font-bold">
                        Yêu cầu: {reqParts.join(' · ')}
                      </span>
                    );
                  })()}
                </div>
              </div>
              <div className="text-right font-mono">
                <div>Tổng Net: <strong className="text-sm">{fmtNumber(selectedInq.net_weight_kgs)} KG</strong></div>
                <div className="text-[11px]">
                  Ghi chú: {(() => {
                    const raw = stripItemsTag(selectedInq.note).trim();
                    return !raw || /^[.\-·—\s]+$/.test(raw) ? '—' : raw;
                  })()}
                </div>
              </div>
            </div>

            {/* Tầng 1: Items Packing Breakdown */}
            <div className="overflow-x-auto pt-1 pb-2.5">
              <table className="w-full text-left border border-[#186635]/40 rounded-lg border-separate border-spacing-0">
                <thead className="bg-[#547d59] text-[#fff5d6] text-[11px]">
                  <tr>
                    <th className="p-2 text-center">SKU</th>
                    <th className="p-2 text-left">Sản phẩm</th>
                    <th className="p-2 text-left min-w-[240px]">Quy cách đóng gói</th>
                    <th className="p-2 text-center">KL / Số thùng</th>
                    <th className="p-2 text-center">Giá vốn / Bao bì</th>
                    <th className="p-2 text-center">Thành tiền hàng</th>
                  </tr>
                </thead>
                <tbody>
                  {itemsState.map((it, idx) => {
                    const prod = data.products.find((p) => p.sku_code.toLowerCase() === it.sku.toLowerCase());
                    const unitCost = toNum(prod?.unit_price);
                    const packOpts = getPackingOptionsForProduct(prod, data.pricingRates, data.lookups);
                    const packComboOptions = packOpts.map((pk) => ({
                      value: pk.code,
                      label: `${pk.code} – ${pk.name}`,
                      subLabel: `+$${fmtDecimal(pk.perKgRate, 2)}/kg`,
                    }));
                    const calc = computeItemPackingAndPallet(it.weight, it.packingCode, it.packingExtra, data.pricingRates);
                    return (
                      <tr key={idx} className="border-t border-[#186635]/30 bg-white/70 transition-colors duration-150 hover:bg-emerald-100/70">
                        <td className="p-2 text-center font-mono font-bold">{it.sku}</td>
                        <td className="p-2 text-left font-semibold">{it.name}</td>
                        <td className="p-2 text-left">
                          <SearchableCombo
                            value={it.packingCode}
                            options={packComboOptions}
                            allowCustom={false}
                            placeholder="Chọn quy cách đóng gói..."
                            onChange={(code) => {
                              const spec = resolvePackingSpec(code, data.pricingRates);
                              setItemsState((prev) => prev.map((r, i) => (i === idx ? { ...r, packingCode: code, packingName: spec.nameVie, packingExtra: spec.rate } : r)));
                              setPackingManualCost('');
                            }}
                          />
                        </td>
                        <td className="p-2 text-center font-mono whitespace-nowrap">{fmtNumber(it.weight)} KG · {fmtNumber(calc.cartons)} th</td>
                        <td className="p-2 text-center font-mono whitespace-nowrap">{fmtUSD(unitCost)} · BB: {fmtUSD(calc.packingCost)}</td>
                        <td className="p-2 text-center font-mono font-bold whitespace-nowrap">{fmtUSD(it.weight * unitCost)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Tầng 2: Pallet Pool + 6 Containers */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center bg-white/50 p-3 rounded-xl border border-[#186635]/40">
              <div className="lg:col-span-5 space-y-2">
                <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                  <input type="checkbox" checked={usePallet} onChange={(e) => { setUsePallet(e.target.checked); setPackingManualCost(''); }} className="accent-[#0f4a33]" />
                  <span>Đóng Pallet gỗ ISPM-15 (18 kg · 0.17 CBM/pallet)</span>
                </label>
                <div className="flex flex-wrap gap-3 text-[11px] font-mono">
                  <span>Thùng: <strong>{fmtNumber(palletPool.totalCartons)}</strong></span>
                  <span>Pallet: <strong>{fmtNumber(palletPool.totalPallets)}</strong></span>
                  <span>GW: <strong>{fmtDecimal(palletPool.totalGrossWeightKg, 2)} KG</strong></span>
                  <span>CBM: <strong>{fmtDecimal(palletPool.totalCbm, 3)}</strong></span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px]">Phí/Pallet ($):</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="VD: 18.00"
                    value={palletRate}
                    onChange={(e) => { setPalletRate(e.target.value); setPackingManualCost(''); }}
                    className="w-20 px-2 py-0.5 rounded border border-[#186635] font-mono"
                  />
                  <span className="text-[11px]">Tổng Bao bì &amp; Pallet ($):</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={fmtDecimal(palletPool.totalPackingPalletCost, 2)}
                    value={packingManualCost !== '' ? packingManualCost : fmtDecimal(palletPool.totalPackingPalletCost, 2)}
                    onChange={(e) => setPackingManualCost(e.target.value)}
                    className="w-24 px-2 py-0.5 rounded border border-[#186635] font-mono font-bold"
                  />
                </div>
              </div>

              <div className="lg:col-span-7 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[#07281c]">Phân bổ 6 Loại Container ISO</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setQ20dc(optContainerMix.qty20DC); setQ40dc(optContainerMix.qty40DC); setQ40hc(optContainerMix.qty40HC);
                        setQ20rf(optContainerMix.qty20RF); setQ40rf(optContainerMix.qty40RF); setQ40rh(optContainerMix.qty40RH);
                        onToast('info', 'Đã tính lại tổ hợp Container tối ưu (<55% thể tích xếp thực tế cont 20\' -> LCL qua FWD).');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#0f4a33] text-[#f4d98a] font-bold text-[11px] cursor-pointer hover:bg-[#07281c]"
                    >
                      Tối ưu tự động
                    </button>
                    <button
                      type="button"
                      onClick={() => setMultiFwdModalOpen(true)}
                      className="keep-btn-style px-2.5 py-1 rounded-lg bg-[#f4d98a] text-[#07281c] border border-[#186635] font-extrabold text-[11px] inline-flex items-center gap-1 cursor-pointer hover:brightness-95"
                    >
                      <Scale className="w-3.5 h-3.5" /> So sánh nhiều FWD
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {[
                    ["20'DC", q20dc, setQ20dc],
                    ["40'DC", q40dc, setQ40dc],
                    ["40'HC", q40hc, setQ40hc],
                    ["20'RF", q20rf, setQ20rf],
                    ["40'RF", q40rf, setQ40rf],
                    ["40'RH", q40rh, setQ40rh],
                  ].map(([lbl, val, setter]) => (
                    <div key={lbl as string} className="bg-[#d7eee4] p-1.5 rounded-lg border border-[#186635] text-center">
                      <div className="text-[10px] font-extrabold text-[#0f4a33]">{lbl as string}</div>
                      <input
                        type="number"
                        min={0}
                        value={val as number}
                        onChange={(e) => (setter as React.Dispatch<React.SetStateAction<number>>)(Math.max(0, Math.floor(toNum(e.target.value))))}
                        className="w-full text-center font-mono font-extrabold text-sm bg-transparent outline-none"
                      />
                    </div>
                  ))}
                </div>

                {/* Clean Horizontal Container / Tiered LCL Guidance Status Row */}
                {(() => {
                  const totalCbm = palletPool.totalCbm;
                  const totalTons = palletPool.totalGrossWeightKg / 1000;
                  const refWm = Math.max(1, Math.max(totalTons, totalCbm));
                  const optParts: string[] = [];
                  if (optContainerMix.qty20DC > 0) optParts.push(`${optContainerMix.qty20DC} x 20'DC`);
                  if (optContainerMix.qty40DC > 0) optParts.push(`${optContainerMix.qty40DC} x 40'DC`);
                  if (optContainerMix.qty40HC > 0) optParts.push(`${optContainerMix.qty40HC} x 40'HC`);
                  if (optContainerMix.qty20RF > 0) optParts.push(`${optContainerMix.qty20RF} x 20'RF`);
                  if (optContainerMix.qty40RF > 0) optParts.push(`${optContainerMix.qty40RF} x 40'RF`);
                  if (optContainerMix.qty40RH > 0) optParts.push(`${optContainerMix.qty40RH} x 40'RH`);
                  const optHasFcl = optParts.length > 0;
                  const optHasLcl = optContainerMix.dryMode === 'LCL' || optContainerMix.reeferMode === 'LCL';
                  const isUnderOneCont = mix.total === 0 && optHasLcl && totalCbm > 0;
                  const unitLabel = lclBasis === 'WM' ? '$/W/M' : lclBasis === 'CBM' ? '$/CBM' : '$/Tấn';

                  const fillLabels: string[] = [];
                  if (optContainerMix.dryMode !== 'NONE') {
                    fillLabels.push(`20'DC: ${optContainerMix.dryFillPct20}%`);
                  }
                  if (optContainerMix.reeferMode !== 'NONE') {
                    fillLabels.push(`20'RF: ${optContainerMix.reeferFillPct20}%`);
                  }
                  const fillSummary = fillLabels.join(' · ');
                  const suggestFclOverride = mix.total === 0 && optHasFcl;

                  let tierBadge = 'FCL Nguyên Cont';
                  let tierAdvice = 'Khuyên đi nguyên container (FCL) trực tiếp Hãng tàu.';
                  let tierTone = 'bg-[#0f4a33] text-[#f4d98a]';

                  if (totalCbm <= 0) {
                    tierBadge = 'Chưa có hàng';
                    tierAdvice = 'Chọn đơn hàng hoặc nhập khối lượng để tính phân bổ container.';
                  } else if (suggestFclOverride) {
                    tierBadge = `Đề xuất FCL: ${optParts.join(' + ')} (${fillSummary})`;
                    tierAdvice = `Khối lượng đạt ${fillSummary} thể tích/tải xếp thực tế cont 20' (≥ 55%). Bấm "Áp dụng đề xuất" để chuyển sang nguyên container.`;
                    tierTone = 'bg-[#b45309] text-white';
                  } else if (!optHasLcl && mix.total > 0) {
                    tierBadge = `FCL (${fillSummary})`;
                    tierAdvice = 'Đang tối ưu nguyên container (FCL) trực tiếp Hãng tàu.';
                    tierTone = 'bg-[#0f4a33] text-[#f4d98a]';
                  } else if (totalCbm < 1) {
                    tierBadge = '< 1 CBM · Min 1 W/M';
                    tierAdvice = 'Tối thiểu 1 W/M · Cân nhắc chuyển phát nhanh (Express) hoặc ghép LCL qua FWD.';
                    tierTone = 'bg-[#b45309] text-white';
                  } else if (optContainerMix.reeferMode === 'LCL') {
                    tierBadge = `LCL Lạnh (${fillSummary} < 55%)`;
                    tierAdvice = 'Reefer LCL ít tuyến & chi phí cao · Cân nhắc so sánh báo giá FWD vs. đi nguyên 1×20\'RF FCL.';
                    tierTone = 'bg-[#b45309] text-white';
                  } else {
                    tierBadge = `LCL qua FWD (${fillSummary} < 55%)`;
                    tierAdvice = 'Khuyên ghép LCL qua Forwarder (FWD) · Lưu ý phí CFS/CIC/D/O cảng đích khi bán CFR/CIF.';
                    tierTone = 'bg-[#16977f] text-white';
                  }

                  return (
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#d7eee4]/90 border border-[#186635]/40 rounded-lg px-2.5 py-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="keep-badge-color px-2 py-0.5 rounded bg-[#0f4a33] text-[#f4d98a] font-bold whitespace-nowrap">
                            {mix.summaryStr || 'Chưa phân bổ container'}
                          </span>
                          <span className={`keep-badge-color px-2 py-0.5 rounded font-extrabold whitespace-nowrap ${tierTone}`}>
                            {tierBadge}
                          </span>
                          {totalCbm > 0 && (
                            <>
                              <span className="px-2 py-0.5 rounded-full bg-white border border-[#186635]/40 text-[#07281c] font-mono font-bold whitespace-nowrap">
                                {fmtDecimal(mix.hasLcl ? mix.lclCbm : totalCbm, 2)} CBM
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-white border border-[#186635]/40 text-[#07281c] font-mono font-bold whitespace-nowrap">
                                {fmtDecimal(mix.hasLcl ? mix.lclWeightKg / 1000 : totalTons, 2)} Tấn
                              </span>
                              <span
                                title="W/M = max(Tấn, CBM) — giá trị tham khảo khi ghép LCL qua FWD"
                                className="px-2 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] font-mono font-extrabold whitespace-nowrap"
                              >
                                W/M: {fmtDecimal(mix.hasLcl ? mix.lclWm : refWm, 2)}
                              </span>
                            </>
                          )}
                        </div>

                        {(mix.hasLcl || isUnderOneCont) && (
                          <div className="inline-flex flex-nowrap items-center gap-1.5 whitespace-nowrap shrink-0">
                            <select
                              value={lclBasis}
                              onChange={(e) => setLclBasis(e.target.value as 'WM' | 'CBM' | 'TON')}
                              className="px-1.5 py-0.5 rounded border border-[#186635]/50 bg-white text-[#07281c] font-semibold text-[11px]"
                            >
                              <option value="WM">W/M</option>
                              <option value="CBM">CBM</option>
                              <option value="TON">Tấn</option>
                            </select>
                            <input
                              type="text"
                              inputMode="decimal"
                              placeholder="65.00"
                              value={lclRateStr}
                              onChange={(e) => setLclRateStr(e.target.value)}
                              className="w-16 px-1.5 py-0.5 rounded border border-[#186635]/60 bg-white text-[#07281c] font-mono font-bold text-center text-[11px]"
                            />
                            <span className="font-mono font-bold text-[#07281c] whitespace-nowrap">{unitLabel}</span>
                          </div>
                        )}
                      </div>

                      {(mix.hasLcl || isUnderOneCont || suggestFclOverride) && (
                        <div className="text-[11px] text-[#07281c] bg-white/70 border border-[#186635]/30 rounded-lg px-2.5 py-1 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#b45309] shrink-0" />
                            <span>{tierAdvice}</span>
                          </div>
                          {suggestFclOverride && (
                            <button
                              type="button"
                              onClick={() => {
                                setQ20dc(optContainerMix.qty20DC);
                                setQ40dc(optContainerMix.qty40DC);
                                setQ40hc(optContainerMix.qty40HC);
                                setQ20rf(optContainerMix.qty20RF);
                                setQ40rf(optContainerMix.qty40RF);
                                setQ40rh(optContainerMix.qty40RH);
                                onToast('success', `Đã áp dụng đề xuất: ${optParts.join(' + ')}.`);
                              }}
                              className="px-2 py-0.5 rounded bg-[#0f4a33] text-[#f4d98a] font-bold text-[10.5px] cursor-pointer hover:bg-[#07281c] whitespace-nowrap"
                            >
                              Áp dụng đề xuất
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* KHUNG 2: Route & Shipping Schedule Comparator */}
      <div className="agri-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
              <Ship className="w-4 h-4 text-[#f4d98a]" /> Khung 2 · So sánh &amp; Chọn Lịch Tàu ({selectedScheduleId || 'Chưa chọn'})
            </h3>
            {bookingChannelLock === 'CARRIER' && (
              <span className="keep-badge-color px-2 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[10.5px] font-extrabold inline-flex items-center gap-1">
                <Lock className="w-3 h-3" /> Đang chọn Hãng tàu (Khóa FWD)
              </span>
            )}
            {bookingChannelLock !== 'NONE' && (
              <button
                type="button"
                onClick={() => {
                  setBookingChannelLock('NONE');
                  onToast('info', 'Đã mở khóa chéo kênh đặt chỗ (Hãng tàu ↔ FWD).');
                }}
                className="px-2.5 py-1 rounded-lg bg-[#f4d98a] text-[#07281c] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
              >
                <Unlock className="w-3 h-3" /> Mở khóa kênh
              </button>
            )}
            {selectedScheduleId && bookingChannelLock !== 'FWD' && (
              <button
                type="button"
                onClick={() => setKhung2Collapsed((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-[#0f4a33] border border-[#f4d98a]/60 text-[#f4d98a] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-[#07281c]"
              >
                {khung2Collapsed ? (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" /> Mở rộng / Đổi lịch tàu ({scheduleEvaluations.evals.length})
                  </>
                ) : (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" /> Thu gọn lịch tàu
                  </>
                )}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            <div className="w-44">
              <SearchableCombo
                value={countryFilter}
                onChange={(nextCountry) => {
                  setCountryFilter(nextCountry);
                  if (podFilter && nextCountry) {
                    const stillValid = data.schedules.some(
                      (s) =>
                        s.country.trim().toLowerCase() === nextCountry.trim().toLowerCase() &&
                        deduplicatePortName(s.pod).toLowerCase() === deduplicatePortName(podFilter).toLowerCase()
                    );
                    if (!stillValid) setPodFilter('');
                  }
                }}
                options={countryOptions}
                placeholder="Lọc Quốc gia..."
              />
            </div>
            <div className="w-52">
              <SearchableCombo
                value={podFilter}
                onChange={setPodFilter}
                options={podOptions}
                placeholder="Lọc Cảng đến (POD)..."
              />
            </div>
          </div>
        </div>
        {/* Filter Tabs (Tất cả / Hàng Khô / Hàng Lạnh) + Size Filter + Xem tất cả */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg overflow-hidden border border-[#f4d98a]/50 bg-[#07281c]/50">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'DRY', label: 'Hàng Khô (DC/HC)' },
                  { id: 'REEFER', label: 'Hàng Lạnh (RF/RH)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setKhung2TempFilter(tab.id);
                    setKhung2Collapsed(false);
                  }}
                  className={`px-2.5 py-1 font-bold cursor-pointer transition-colors ${
                    khung2TempFilter === tab.id
                      ? 'bg-[#f4d98a] text-[#07281c]'
                      : 'text-[#fff5d6] hover:bg-white/10'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-lg overflow-hidden border border-[#186635] bg-[#07281c]/40">
              {(
                [
                  { id: 'ALL', label: 'Tất cả cỡ' },
                  { id: '20', label: "20'" },
                  { id: '40', label: "40'" },
                  { id: '40HC', label: "40'HC" },
                  { id: '40RH', label: "40'RH" },
                ] as const
              ).map((sz) => (
                <button
                  key={sz.id}
                  type="button"
                  onClick={() => {
                    setKhung2SizeFilter(sz.id);
                    setKhung2Collapsed(false);
                  }}
                  className={`px-2 py-1 font-mono font-bold cursor-pointer transition-colors ${
                    khung2SizeFilter === sz.id
                      ? 'bg-[#16977f] text-white'
                      : 'text-[#d2ebe0] hover:bg-white/10'
                  }`}
                >
                  {sz.label}
                </button>
              ))}
            </div>
          </div>

          {(khung2TempFilter !== 'ALL' || khung2SizeFilter !== 'ALL' || khung2Collapsed) && (
            <button
              type="button"
              onClick={() => {
                setKhung2TempFilter('ALL');
                setKhung2SizeFilter('ALL');
                setKhung2Collapsed(false);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#0f4a33] border border-[#f4d98a]/60 text-[#f4d98a] font-bold cursor-pointer hover:bg-[#07281c]"
            >
              Xem tất cả
            </button>
          )}
        </div>

        {bookingChannelLock === 'FWD' && (
          <div className="rounded-xl bg-[#07281c]/70 border border-[#f4d98a]/70 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#fff5d6]">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#f4d98a]" />
              Đã khóa chọn lịch Hãng tàu trực tiếp vì đơn hàng đang sử dụng báo giá <strong>Forwarder (FWD)</strong>. Bấm <strong>Mở khóa kênh</strong> nếu muốn chuyển lại Hãng tàu.
            </span>
          </div>
        )}

        {/* Style 1: Flat Rows Shipping Schedule Comparison Table */}
        <div className={`agri-table-wrap ${bookingChannelLock === 'FWD' ? 'opacity-55 pointer-events-none' : ''}`}>
          <div
            className="agri-table-scroll max-h-[300px] overflow-y-auto"
          >
            <table className="agri-table merged-split-table w-full" style={{ tableLayout: 'auto' }}>
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="text-center w-20 px-1.5">Mã lịch</th>
                  <th className="text-left w-36 px-2">Hãng tàu</th>
                  <th className="text-left w-40 px-2">Tuyến</th>
                  <th className="text-center w-28 px-1.5">ETD / ETA</th>
                  <th className="text-center w-24 px-2">Loại Cont</th>
                  <th className="text-center w-28 px-2">
                    Cước biển
                    <span className="th-unit">(USD/cont)</span>
                  </th>
                  <th className="text-center min-w-[230px] px-2">
                    Phụ phí tàu
                    <span className="th-unit">(USD)</span>
                  </th>
                  <th className="text-center w-28 px-2">
                    Tổng cước
                    <span className="th-unit">(USD)</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const flatRows: Array<{
                    rowKey: string;
                    sid: string;
                    ev: (typeof scheduleEvaluations.evals)[number];
                    code: string;
                    kind: 'DRY' | 'REEFER' | 'LCL';
                    sizeBucket: '20' | '40' | '40HC' | '40RH' | 'LCL';
                    qty: number;
                    oceanUsd: number;
                    totalSurcharge: number;
                    totalCost: number;
                    surchargeParts: string[];
                    isLcl?: boolean;
                  }> = [];

                  scheduleEvaluations.evals.forEach((ev) => {
                    const sid = ev.s.schedule_id;
                    const sch = ev.s;
                    const perContFuel = toNum(sch.baf_fee) + toNum(sch.lss_fee) + toNum(sch.pss_fee);
                    const hasBillSealCombined =
                      toNum(sch.bill_seal_fee_shipment) > 0 && toNum(sch.b_l_fee) <= 0 && toNum(sch.seal_fee) <= 0;
                    const sealPerCont = hasBillSealCombined ? 0 : toNum(sch.seal_fee);
                    const blPerShipment = hasBillSealCombined ? toNum(sch.bill_seal_fee_shipment) : toNum(sch.b_l_fee);

                    const allNaturalSpecs: Array<[string, number, number, 'DRY' | 'REEFER', '20' | '40' | '40HC' | '40RH', number]> = [
                      ["20'DC", toNum(sch.rate_20_dc), toNum(sch.thc_20_dry), 'DRY', '20', mix.q20dc],
                      ["20'RF", toNum(sch.rate_20_rf), toNum(sch.thc_20_reefer), 'REEFER', '20', mix.q20rf],
                      ["40'DC", toNum(sch.rate_40_dc), toNum(sch.thc_40_dry), 'DRY', '40', mix.q40dc],
                      ["40'RF", toNum(sch.rate_40_rf), toNum(sch.thc_40_reefer), 'REEFER', '40', mix.q40rf],
                      [
                        "40'HC",
                        toNum(sch.rate_40_hc) || (toNum(sch.rate_40_dc) > 0 ? Math.round(toNum(sch.rate_40_dc) * 1.05) : 0),
                        toNum(sch.thc_40_dry),
                        'DRY',
                        '40HC',
                        mix.q40hc,
                      ],
                      [
                        "40'RH",
                        toNum(sch.rate_40_rh) || (toNum(sch.rate_40_rf) > 0 ? Math.round(toNum(sch.rate_40_rf) * 1.05) : 0),
                        toNum(sch.thc_40_reefer),
                        'REEFER',
                        '40RH',
                        mix.q40rh,
                      ],
                    ];

                    allNaturalSpecs.forEach(([code, rate, thc, kind, sizeBucket, planQty], idx) => {
                      if (rate <= 0 && planQty <= 0) return;
                      if (khung2TempFilter !== 'ALL' && kind !== khung2TempFilter) return;
                      if (khung2SizeFilter !== 'ALL' && sizeBucket !== khung2SizeFilter) return;
                      const qty = planQty > 0 ? planQty : 1;
                      const oceanUsd = Math.round(qty * rate * 100) / 100;
                      const perContSurcharge = Math.round(qty * (thc + sealPerCont + perContFuel) * 100) / 100;
                      const totalSurcharge = Math.round((perContSurcharge + blPerShipment) * 100) / 100;
                      const totalCost = Math.round((oceanUsd + totalSurcharge) * 100) / 100;
                      const surchargeParts: string[] = [];
                      if (thc > 0) surchargeParts.push(`THC ${fmtUSD(thc * qty)}`);
                      if (sealPerCont > 0) surchargeParts.push(`Seal ${fmtUSD(sealPerCont * qty)}`);
                      if (perContFuel > 0) surchargeParts.push(`BAF/LSS/PSS ${fmtUSD(perContFuel * qty)}`);
                      if (blPerShipment > 0) surchargeParts.push(`B/L ${fmtUSD(blPerShipment)}/lô`);

                      flatRows.push({
                        rowKey: `${sid}::${code}::${idx}`,
                        sid,
                        ev,
                        code,
                        kind,
                        sizeBucket,
                        qty,
                        oceanUsd,
                        totalSurcharge,
                        totalCost,
                        surchargeParts,
                      });
                    });

                    if (mix.hasLcl && khung2TempFilter === 'ALL' && khung2SizeFilter === 'ALL') {
                      flatRows.push({
                        rowKey: `${sid}::LCL::99`,
                        sid,
                        ev,
                        code: `LCL (${fmtDecimal(mix.lclWm, 2)} W/M)`,
                        kind: 'LCL',
                        sizeBucket: 'LCL',
                        qty: 1,
                        oceanUsd: ev.res.lclOcean,
                        totalSurcharge: Math.round(ev.res.surcharge * 100) / 100,
                        totalCost: Math.round((ev.res.lclOcean + ev.res.surcharge) * 100) / 100,
                        surchargeParts: [],
                        isLcl: true,
                      });
                    }
                  });

                  const displayedRows = flatRows.filter((r) => {
                    if (!khung2Collapsed || !selectedScheduleId) return true;
                    if (selectedScheduleRowKey) return r.rowKey === selectedScheduleRowKey;
                    return r.sid === selectedScheduleId;
                  });

                  if (displayedRows.length === 0) {
                    return (
                      <tr>
                        <td colSpan={8} className="split-cell text-center py-6 text-xs opacity-75">
                          Không có lịch tàu khớp bộ lọc hiện tại. Bấm <strong>Xem tất cả</strong> để hiển thị toàn bộ lịch tàu.
                        </td>
                      </tr>
                    );
                  }

                  return displayedRows.map((row, rowIdx) => {
                    const { ev, sid } = row;
                    const sch = ev.s;
                    const isSelectedRow =
                      selectedScheduleId === sid &&
                      (selectedScheduleRowKey ? selectedScheduleRowKey === row.rowKey : rowIdx === 0);

                    const handleSelectFlatRow = () => {
                      if (bookingChannelLock === 'FWD') {
                        onToast('warning', 'Đang khóa theo kênh Forwarder (FWD). Bấm "Mở khóa kênh" để chuyển sang Hãng tàu.');
                        return;
                      }
                      if (isSelectedRow && !khung2Collapsed) {
                        setSelectedScheduleId('');
                        setSelectedScheduleRowKey('');
                        setKhung2Collapsed(false);
                        setBookingChannelLock('NONE');
                        return;
                      }
                      setSelectedScheduleId(sid);
                      setSelectedScheduleRowKey(row.rowKey);
                      setBookingChannelLock('CARRIER');
                      if (selectedOrderId) {
                        saveBookingPartnerHandoff(selectedOrderId, {
                          source: 'CARRIER',
                          scheduleId: sid,
                          shippingLine: sch.shipping_line,
                          etd: sch.etd,
                          eta: sch.eta,
                        });
                      }
                      if (mix.total === 0 && !mix.hasLcl && !row.isLcl) {
                        setQ20dc(row.code === "20'DC" ? 1 : 0);
                        setQ40dc(row.code === "40'DC" ? 1 : 0);
                        setQ40hc(row.code === "40'HC" ? 1 : 0);
                        setQ20rf(row.code === "20'RF" ? 1 : 0);
                        setQ40rf(row.code === "40'RF" ? 1 : 0);
                        setQ40rh(row.code === "40'RH" ? 1 : 0);
                      }
                      setKhung2Collapsed(true);
                    };

                    return (
                      <tr
                        key={row.rowKey}
                        onClick={handleSelectFlatRow}
                        className={`transition-colors duration-150 hover:bg-emerald-100/70 cursor-pointer ${rowIdx % 2 === 1 ? 'is-group-alt' : ''} ${
                          isSelectedRow ? 'is-split-selected' : ''
                        }`}
                      >
                        <td className="split-cell text-center font-mono text-[11px] font-bold whitespace-nowrap px-1.5">
                          {sid}
                        </td>
                        <td className="split-cell text-left px-2 max-w-[155px]">
                          <div className="text-xs font-bold truncate">{sch.shipping_line}</div>
                          <div className="flex flex-wrap gap-0.5 mt-0.5">
                            {ev.isTooTight && <span className="keep-badge-color px-1 py-0.5 rounded bg-[#8c3b3b] text-white text-[9.5px]">Sát ({ev.leadDays}d)</span>}
                            {!ev.isTooTight && sid === scheduleEvaluations.optimalId && <span className="keep-badge-color px-1 py-0.5 rounded bg-[#f4d98a] text-[#07281c] text-[9.5px] font-bold">★ Tối ưu</span>}
                            {!ev.isTooTight && sid === scheduleEvaluations.cheapestId && <span className="keep-badge-color px-1 py-0.5 rounded bg-[#0f4a33] text-white text-[9.5px]">Thấp nhất</span>}
                            {!ev.isTooTight && sid === scheduleEvaluations.fastestId && ev.transitDays !== null && ev.transitDays > 0 && <span className="keep-badge-color px-1 py-0.5 rounded bg-[#16977f] text-white text-[9.5px]">Nhanh ({ev.transitDays}d)</span>}
                          </div>
                        </td>
                        <td className="split-cell text-left px-2 text-[11px] max-w-[165px]">
                          <div className="font-semibold leading-tight">
                            {deduplicatePortName(sch.pol)} → {deduplicatePortName(sch.pod)}
                          </div>
                        </td>
                        <td className="split-cell text-center font-mono text-[11px] whitespace-nowrap px-1.5 leading-tight">
                          <div>ETD: {formatDateDDMMYYYY(sch.etd)}</div>
                          <div>ETA: {formatDateDDMMYYYY(sch.eta)}</div>
                        </td>
                        <td className="split-cell text-center font-mono font-bold whitespace-nowrap text-xs px-2">
                          <span
                            className={`keep-badge-color inline-block px-1.5 py-0.5 rounded text-[11px] font-extrabold ${
                              row.kind === 'REEFER'
                                ? 'bg-[#0f4a33] text-[#f4d98a]'
                                : 'bg-[#d7eee4] text-[#07281c] border border-[#186635]/40'
                            }`}
                          >
                            {row.isLcl ? row.code : `${row.qty} × ${row.code}`}
                          </span>
                        </td>
                        <td className="split-cell text-center font-mono font-bold whitespace-nowrap px-2">
                          {fmtUSD(row.oceanUsd)}
                        </td>
                        <td className="split-cell text-center font-mono text-xs px-2.5 py-2 align-middle">
                          <div className="space-y-1.5">
                            <div className="font-bold whitespace-nowrap leading-none">{fmtUSD(row.totalSurcharge)}</div>
                            {row.surchargeParts.length > 0 && (
                              <div className="text-[10.5px] opacity-85 leading-relaxed whitespace-normal break-words">
                                {row.surchargeParts.join(' · ')}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="split-cell text-center font-mono font-extrabold whitespace-nowrap px-2 text-[#0f4a33]">
                          {fmtUSD(row.totalCost)}
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Gemini AI Advisor + Incoterms 3-Criteria Filter + Khung 3 */}
      <div className="agri-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#f4d98a]" /> Trợ lý AI Gemini (Incoterms 2020 &amp; Bảo hiểm) + Khung 3 So sánh ĐK
          </h3>
          <button type="button" disabled={aiLoading} onClick={() => handleAskAi(true)} className="agri-btn-gold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4" />
            <span>{aiLoading ? 'Đang phân tích...' : 'Phân tích đơn hàng bằng AI'}</span>
          </button>
        </div>

        {/* AI Chat Box */}
        <div className="bg-[#07281c] border border-[#186635] rounded-xl p-3 space-y-2.5">
          <div className="max-h-52 overflow-y-auto space-y-2 text-xs">
            {aiMessages.length === 0 ? (
              <div className="text-[#9bccb8] italic text-center py-2">
                Chọn đơn hàng rồi bấm "Phân tích đơn hàng bằng AI" để Gemini đề xuất cặp Incoterms 2020 + Bảo hiểm hàng hóa tối ưu.
              </div>
            ) : (
              aiMessages.map((m, idx) => (
                <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[90%] p-2.5 rounded-xl ${m.role === 'user' ? 'bg-[#16977f] text-white' : 'bg-[#aed6c6] text-[#07281c]'}`}>
                    <div className="whitespace-pre-line">{m.text}</div>
                    {m.role === 'assistant' && m.recommendedIncoterms && m.recommendedIncoterms.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-[#186635]/30 flex flex-wrap items-center gap-1.5">
                        {m.recommendedIncoterms.map((c) => (
                          <span key={c} className={`px-2 py-0.5 rounded font-mono font-bold text-[11px] ${c === m.bestIncoterm ? 'bg-[#f4d98a] text-[#07281c]' : 'bg-[#0f4a33] text-white'}`}>
                            {c === m.bestIncoterm ? `★ ${c}` : c}
                          </span>
                        ))}
                        {m.recommendedInsuranceCode && (
                          <span className="px-2 py-0.5 rounded bg-[#0f4a33] text-[#f4d98a] font-mono font-bold text-[11px]">
                            BH: {m.recommendedInsuranceCode}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="flex gap-2">
            <input
              value={aiQuestion}
              onChange={(e) => setAiQuestion(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAskAi(false)}
              placeholder="Hỏi thêm Trợ lý AI về điều kiện giao hàng hoặc rủi ro bảo hiểm..."
              className="agri-input text-xs flex-1"
            />
            <button type="button" disabled={aiLoading} onClick={() => handleAskAi(false)} className="agri-btn-primary px-3 flex items-center gap-1">
              <Send className="w-3.5 h-3.5" /> Hỏi AI
            </button>
          </div>
        </div>

        {/* 11 Incoterms 2020 Checkboxes (Single Horizontal Row) */}
        <div className="agri-card-inner p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-extrabold text-[#07281c] uppercase text-[11px]">
              Chọn Điều kiện Incoterms 2020 cần tính / so sánh
            </span>
            {aiBestTerm && (
              <span className="px-2 py-0.5 rounded bg-[#0f4a33] text-[#f4d98a] font-mono font-bold text-[11px]">
                ★ AI Khuyến nghị: {aiBestTerm}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {INCOTERMS_2020_MATRIX.map((r) => {
              const checked = proposedIncoterms.includes(r.code);
              return (
                <label
                  key={r.code}
                  title={`${r.code} — ${r.fullName}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border-[1.5px] font-mono font-bold cursor-pointer ${
                    checked ? 'bg-[#0f4a33] border-[#f4d98a] text-[#fff5d6]' : 'bg-[#d7eee4] border-[#186635] text-[#07281c]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const next = checked
                        ? proposedIncoterms.filter((x) => x !== r.code)
                        : [...proposedIncoterms, r.code];
                      setProposedIncoterms(next.length > 0 ? next : [r.code]);
                    }}
                    className="accent-[#f4d98a]"
                  />
                  <span>{r.code}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Khung 3 Multi-Incoterm Comparison Table (when >=2 selected) */}
        {comparisonRows.length >= 2 && (
          <div className="agri-table-wrap">
            <div className="px-4 py-2.5 bg-[#0f4a33] border-b border-[#186635] flex items-center justify-between text-xs">
              <span className="font-extrabold text-[#fff5d6]">
                Khung 3 · So sánh {comparisonRows.length} Điều kiện Incoterms ({aiBestReason || `Đề xuất tối ưu: ${optimalCode}`})
              </span>
            </div>
            <div className="agri-table-scroll">
              <table className="agri-table">
                <thead>
                  <tr>
                    <th className="text-center">ĐK</th>
                    <th className="text-left">Cước chính</th>
                    <th className="text-left">Bảo hiểm</th>
                    <th className="text-left">Điểm chuyển rủi ro</th>
                    <th className="text-center">
                      Giá EXW
                      <span className="th-unit">(USD)</span>
                    </th>
                    <th className="text-center">
                      Phí áp dụng
                      <span className="th-unit">(USD)</span>
                    </th>
                    <th className="text-center">
                      Bảo hiểm
                      <span className="th-unit">(USD)</span>
                    </th>
                    <th className="text-center">
                      Giá chào dự kiến
                      <span className="th-unit">(USD)</span>
                    </th>
                    <th className="text-center">Áp dụng K4</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((item) => {
                    const isOpt = item.row.code === optimalCode;
                    const isCur = item.row.code === recIncoterm;
                    return (
                      <tr key={item.row.code} className={isOpt ? '!bg-[#f4d98a]/40' : ''}>
                        <td className="text-center font-mono font-bold">{item.row.code} {isOpt && '★'}</td>
                        <td className="text-left">{item.row.freightLabel}</td>
                        <td className="text-left">{item.row.insLabel}</td>
                        <td className="text-left">{item.row.riskLabel}</td>
                        <td className="text-center font-mono whitespace-nowrap">{fmtUSD(item.exwVal)}</td>
                        <td className="text-center font-mono whitespace-nowrap">{fmtUSD(item.appliedFees)}</td>
                        <td className="text-center font-mono whitespace-nowrap">{fmtUSD(item.ins)} {item.insLabel && <div className="text-[10px]">{item.insLabel}</div>}</td>
                        <td className="text-center font-mono font-extrabold whitespace-nowrap">{fmtUSD(item.total)}</td>
                        <td className="text-center">
                          <button
                            type="button"
                            onClick={() => applyIncotermToKhung4(item.row.code)}
                            className={`keep-btn-style px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${isCur ? 'bg-[#0f4a33] text-[#f4d98a]' : 'bg-[#d7eee4] text-[#07281c] border border-[#186635]'}`}
                          >
                            {isCur ? 'Đang chọn' : 'Áp dụng'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* KHUNG 4: Final Costing + Insurance Formula + 2-Way Self vs FWD Matrix */}
      <div className="agri-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#fff5d6] flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#f4d98a]" /> Khung 4 · Chốt Giá Bán, Bảo hiểm &amp; So sánh Nội bộ Tự làm vs Forwarder
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {proposedIncoterms.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => applyIncotermToKhung4(c)}
                className={`px-2.5 py-1 rounded-md font-mono text-xs font-extrabold cursor-pointer ${
                  recIncoterm === c ? 'bg-[#f4d98a] text-[#07281c]' : 'bg-[#07281c] text-[#fff5d6] border border-[#186635]'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          <div className="lg:col-span-7 agri-card-inner p-4 space-y-3">
            {/* Compact Margin / Floor Inputs (+ Conditional Group D Destination / Duty Inputs) */}
            <div className={`grid gap-2.5 items-end ${
              recIncoterm === 'DDP'
                ? 'grid-cols-2 sm:grid-cols-5'
                : ['DAP', 'DPU'].includes(recIncoterm)
                ? 'grid-cols-2 sm:grid-cols-4'
                : 'grid-cols-3'
            }`}>
              <div className="flex flex-col justify-end h-full">
                <label className="text-[11px] leading-tight font-bold mb-1.5 min-h-[26px] flex items-end">
                  Biên LN mục tiêu (%)
                </label>
                <input type="text" inputMode="decimal" placeholder="VD: 12" value={marginPctStr} onChange={(e) => setMarginPctStr(e.target.value)} className="agri-input font-mono font-bold" />
              </div>
              <div className="flex flex-col justify-end h-full">
                <label className="text-[11px] leading-tight font-bold mb-1.5 min-h-[26px] flex items-end">
                  Biên LN sàn (%)
                </label>
                <input type="text" inputMode="decimal" placeholder="VD: 5" value={minMarginPctStr} onChange={(e) => setMinMarginPctStr(e.target.value)} className="agri-input font-mono" />
              </div>
              <div className="flex flex-col justify-end h-full">
                <label className="text-[11px] leading-tight font-bold mb-1.5 min-h-[26px] flex items-end">
                  Giá Sàn ({recIncoterm} · $)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={fmtDecimal(costing.computedFloor, 2)}
                  value={manualFloorPrice !== '' ? manualFloorPrice : fmtDecimal(costing.computedFloor, 2)}
                  onChange={(e) => setManualFloorPrice(e.target.value)}
                  className="agri-input font-mono font-bold"
                />
              </div>
              {['DAP', 'DPU', 'DDP'].includes(recIncoterm) && (
                <div className="flex flex-col justify-end h-full">
                  <label className="text-[11px] leading-tight font-bold mb-1.5 min-h-[26px] flex items-end">
                    {recIncoterm === 'DPU' ? 'Phí Đích & Dỡ hàng (DPU $)' : `Phí Đích (${recIncoterm} $)`}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="VD: 450.00"
                    value={destExtraStr}
                    onChange={(e) => setDestExtraStr(e.target.value)}
                    className="agri-input font-mono"
                  />
                </div>
              )}
              {recIncoterm === 'DDP' && (
                <div className="flex flex-col justify-end h-full">
                  <label className="text-[11px] leading-tight font-bold mb-1.5 min-h-[26px] flex items-end">
                    Thuế NK (DDP $)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="VD: 320.00"
                    value={importDutyStr}
                    onChange={(e) => setImportDutyStr(e.target.value)}
                    className="agri-input font-mono"
                  />
                </div>
              )}
            </div>

            {/* Incoterms 2020 Freight Guardrail Warning for CFR/CIF/CPT/CIP with $0.00 ocean freight */}
            {['CFR', 'CIF', 'CPT', 'CIP'].includes(recIncoterm) && (costing.effOcean + costing.effSurcharge) <= 0 && (
              <div className="p-2.5 rounded-lg bg-[#fff5d6] border border-[#d4a017] text-[#8c3b3b] text-[11px] font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#8c3b3b]" />
                <span>
                  Cảnh báo Incoterms 2020: Điều kiện <strong className="font-mono">{recIncoterm}</strong> yêu cầu Người bán chịu cước vận tải quốc tế nhưng cước biển hiện là <strong className="font-mono">$0.00</strong>. Vui lòng chọn lịch tàu ở Khung 2 hoặc nhập báo giá FWD.
                </span>
              </div>
            )}

            {/* Flexible Marine Insurance Selector + Editable Base Rate R (%) + Editable Extension Clauses + Preferred Insurer */}
            <div className="p-3 rounded-xl bg-white/60 border border-[#186635]/40 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-[#07281c] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#0f4a33]" /> Bảo hiểm 110% ({recIncoterm}) · Tổng R = {fmtDecimal(selectedInsRatePct, 2)}%
                </span>
                <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                  <input type="checkbox" checked={includeInsurance} onChange={(e) => setIncludeInsurance(e.target.checked)} className="accent-[#0f4a33]" />
                  <span>Tính vào giá bán</span>
                </label>
              </div>

              {/* Preferred / Per-Shipment Insurer Reference */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-9">
                  <label className="block text-[10.5px] font-bold text-[#0f4a33] mb-1">
                    Công ty Bảo hiểm (Insurer · Mặc định / Điều chỉnh theo lô)
                  </label>
                  <SearchableCombo
                    value={insurerName}
                    onChange={(val) => setInsurerName(val)}
                    options={insurerOptions}
                    allowCustom
                    placeholder="Chọn hoặc nhập tên Công ty Bảo hiểm..."
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        localStorage.setItem('green_agri_preferred_insurer', insurerName.trim() || 'Bảo Việt (Bao Viet Insurance)');
                      } catch {
                        // ignore storage quota
                      }
                      onToast('success', `Đã lưu Công ty Bảo hiểm mặc định: ${insurerName.trim() || 'Bảo Việt'}.`);
                    }}
                    className="w-full py-1.5 px-2 rounded-lg bg-[#d7eee4] hover:bg-[#c5e5d7] border border-[#186635]/60 text-[#07281c] text-[10.5px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    Đặt làm mặc định
                  </button>
                </div>
              </div>

              {/* Base Coverage Package + Editable Base Rate R0 (%) + Editable Premium Amount (USD) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-6">
                  <label className="block text-[10.5px] font-bold text-[#0f4a33] mb-1">
                    Gói Bảo hiểm cơ bản
                  </label>
                  <SearchableCombo
                    value={insBaseCode}
                    onChange={(code) => {
                      setInsBaseCode(code);
                      setInsBaseRateOverrideStr('');
                      setManualInsurance('');
                      setIncludeInsurance(code !== 'INS-NONE');
                    }}
                    options={insuranceBaseOptions}
                    allowCustom={false}
                    placeholder="Chọn gói Bảo hiểm..."
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[10.5px] font-bold text-[#0f4a33] mb-1">
                    Tỷ lệ cơ bản R₀ (%)
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={insBaseCode === 'INS-NONE'}
                      placeholder={fmtDecimal(toNum(insuranceCatalog.byCode[insBaseCode]?.standard_rate), 2)}
                      value={
                        insBaseCode === 'INS-NONE'
                          ? '0.00'
                          : insBaseRateOverrideStr !== ''
                          ? insBaseRateOverrideStr
                          : fmtDecimal(toNum(insuranceCatalog.byCode[insBaseCode]?.standard_rate), 2)
                      }
                      onChange={(e) => {
                        setInsBaseRateOverrideStr(e.target.value);
                        setManualInsurance('');
                      }}
                      className="agri-input font-mono font-bold pr-6 disabled:opacity-50"
                      title="Tỷ lệ phí bảo hiểm cơ bản R₀ (%) — có thể chỉnh linh hoạt theo báo giá hãng bảo hiểm"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono font-extrabold text-[#0f4a33]">
                      %
                    </span>
                  </div>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[10.5px] font-bold text-[#0f4a33] mb-1">
                    Phí Bảo hiểm (USD)
                  </label>
                  <div className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-mono font-extrabold text-[#0f4a33]">
                      $
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={fmtDecimal(costing.effInsurance, 2)}
                      value={manualInsurance !== '' ? manualInsurance : fmtDecimal(costing.effInsurance, 2)}
                      onChange={(e) => setManualInsurance(e.target.value)}
                      className="agri-input font-mono font-bold pl-6"
                      title="Số tiền phí bảo hiểm thực tế (USD) — nhập trực tiếp nếu hãng bảo hiểm báo mức tối thiểu/trọn gói"
                    />
                  </div>
                </div>
              </div>

              {recIncoterm === 'CIP' && ['INS-NONE', 'INS-ICC-C', 'INS-ICC-B'].includes(insBaseCode) && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#fff5d6] border border-[#d4a017] text-[10.5px] font-semibold text-[#8c3b3b]">
                  <span>
                    Incoterms 2020: Điều kiện <strong className="font-mono">CIP</strong> bắt buộc mức bảo hiểm tối thiểu <strong className="font-mono">ICC (A)</strong> (hoặc <strong className="font-mono">Frozen Food A</strong> cho hàng lạnh).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const isCold = mix.reefer > 0 || itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name));
                      setInsBaseCode(resolveEffectiveInsuranceBaseCode('INS-NONE', 'CIP', isCold, data.pricingRates));
                      setInsBaseRateOverrideStr('');
                      setManualInsurance('');
                      setIncludeInsurance(true);
                    }}
                    className="px-2 py-0.5 rounded bg-[#0f4a33] text-[#f4d98a] font-bold cursor-pointer hover:brightness-110 shrink-0"
                  >
                    Chuyển sang ICC (A)
                  </button>
                </div>
              )}

              {/* Editable Extension Clauses (toggle + inline editable % rate per shipment) */}
              <div className="space-y-1">
                <div className="text-[10.5px] font-bold text-[#07281c]/80">
                  Điều khoản mở rộng (chọn &amp; chỉnh % linh hoạt theo báo giá Insurer):
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {insuranceCatalog.addons.map((a) => {
                    const checked = insAddons.includes(a.fee_code);
                    const rateStr =
                      insAddonRateOverrides[a.fee_code] !== undefined
                        ? insAddonRateOverrides[a.fee_code]
                        : fmtDecimal(a.standard_rate, 2);
                    return (
                      <div
                        key={a.fee_code}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] ${
                          insBaseCode === 'INS-NONE' ? 'opacity-50' : ''
                        } ${
                          checked
                            ? 'bg-[#0f4a33] text-[#fff5d6] border-[#186635]'
                            : 'bg-[#d7eee4] text-[#07281c] border-[#186635]'
                        }`}
                      >
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={insBaseCode === 'INS-NONE'}
                            checked={checked}
                            onChange={() => {
                              setManualInsurance('');
                              setInsAddons((prev) =>
                                checked ? prev.filter((x) => x !== a.fee_code) : [...prev, a.fee_code]
                              );
                            }}
                          />
                          <span className="font-mono font-bold" title={a.fee_name_vie}>
                            {a.fee_code}
                          </span>
                        </label>
                        <span className="opacity-75">+</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={insBaseCode === 'INS-NONE'}
                          value={rateStr}
                          onChange={(e) => {
                            const val = e.target.value;
                            setInsAddonRateOverrides((prev) => ({ ...prev, [a.fee_code]: val }));
                            if (!checked && insBaseCode !== 'INS-NONE') {
                              setInsAddons((prev) => [...prev, a.fee_code]);
                            }
                            setManualInsurance('');
                          }}
                          className={`w-11 px-1 py-0.5 rounded font-mono text-[10.5px] font-bold text-center outline-none ${
                            checked
                              ? 'bg-[#07281c] text-[#f4d98a] border border-[#f4d98a]/50'
                              : 'bg-white text-[#07281c] border border-[#186635]/40'
                          }`}
                          title={`Chỉnh tỷ lệ % cho ${a.fee_name_vie}`}
                        />
                        <span className="font-mono text-[10px] font-bold">%</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-[#0f4a33] pt-0.5 border-t border-[#186635]/15">
                <span className="font-mono">
                  V = ((C+F)×1.1)/(1-1.1×R) ={' '}
                  <strong>
                    {fmtUSD(computeInsuredValueExact(costing.cfrSell, selectedInsRatePct))}
                  </strong>{' '}
                  · I = R×V
                </span>
                {insClauseEng && (
                  <span className="font-semibold">
                    Điều khoản HĐ ({recIncoterm}): {insClauseEng}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: TỔNG HỢP CẤU TRÚC GIÁ NỘI BỘ (USD) (Exact Cent Reconciliation) */}
          <div className="lg:col-span-5 dash-xnk-dark p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-1.5 text-xs">
              <div className="text-[11px] font-extrabold uppercase text-[#f4d98a] tracking-wide mb-2">
                TỔNG HỢP CẤU TRÚC GIÁ NỘI BỘ (USD) · {recIncoterm}
              </div>
              <div className="flex justify-between">
                <span>1. Giá vốn hàng hóa:</span>
                <span className="font-mono font-bold">{fmtUSD(goodsCost)}</span>
              </div>
              <div className="flex justify-between">
                <span>2. Bao bì &amp; Pallet:</span>
                <span className="font-mono font-bold">{fmtUSD(effectivePackingCost)}</span>
              </div>
              <div className="flex justify-between">
                <span>3. Logistics đầu xuất (Truck + Local + HQ/C/O):</span>
                <span className="font-mono">{fmtUSD(costing.effTrucking + costing.localTotal + costing.customsTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>4. Cước vận tải quốc tế (Ocean + Phụ phí):</span>
                <span className="font-mono">{fmtUSD(costing.effOcean + costing.effSurcharge)}</span>
              </div>
              <div className="flex justify-between">
                <span>5. Phí bảo hiểm 110%:</span>
                <span className="font-mono">{fmtUSD(costing.effInsurance)}</span>
              </div>
              {['DAP', 'DPU', 'DDP'].includes(recIncoterm) && (
                <div className="flex justify-between">
                  <span>6. Phí đích &amp; Thuế NK ({recIncoterm}):</span>
                  <span className="font-mono">{fmtUSD(costing.effDest)}</span>
                </div>
              )}

              <div className="border-t border-white/20 pt-1.5 flex justify-between font-bold text-[#d2ebe0]">
                <span>= TỔNG CHI PHÍ ĐẦU VÀO (TOTAL COST):</span>
                <span className="font-mono">{fmtUSD(costing.totalInputCost)}</span>
              </div>
              <div className="flex justify-between text-[#9bccb8]">
                <span>+ Biên lợi nhuận mục tiêu ({fmtDecimal(marginPct, 1)}%):</span>
                <span className="font-mono font-bold text-[#f4d98a]">+{fmtUSD(costing.marginUsd)}</span>
              </div>

              <div className="border-t border-white/25 pt-2 flex justify-between text-base font-extrabold text-[#f4d98a]">
                <span>= GIÁ BÁN ĐỀ XUẤT ({recIncoterm}):</span>
                <span className="font-mono">{fmtUSD(costing.finalSelling)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-[#9bccb8]">
                <span>Giá sàn ({recIncoterm}) · Bình quân ($/KG):</span>
                <span className="font-mono font-bold text-white">
                  {fmtUSD(costing.floorPrice)} ·{' '}
                  {selectedInq && selectedInq.net_weight_kgs > 0
                    ? `$${fmtDecimal(costing.finalSelling / selectedInq.net_weight_kgs, 3)} / KG`
                    : '$0.000 / KG'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-5 gap-1 text-center text-[10px] font-mono">
              {(
                [
                  { code: 'EXW', val: costing.exwSell, ratePct: undefined },
                  { code: 'FOB', val: costing.fobSell, ratePct: undefined },
                  { code: 'CFR', val: costing.cfrSell, ratePct: undefined },
                  { code: 'CIF', val: costing.cifSell, ratePct: costing.cifRatePct },
                  { code: 'CIP', val: costing.cipSell, ratePct: costing.cipRatePct },
                ] as ReadonlyArray<{ code: string; val: number; ratePct?: number }>
              ).map((ref) => {
                const isActive = recIncoterm === ref.code;
                return (
                  <button
                    key={ref.code}
                    type="button"
                    onClick={() => applyIncotermToKhung4(ref.code)}
                    title={
                      ref.ratePct !== undefined
                        ? `${ref.code} · R = ${fmtDecimal(ref.ratePct, 2)}%`
                        : ref.code
                    }
                    className={`p-1.5 rounded transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#f4d98a]/25 border border-[#f4d98a] text-[#fff5d6]'
                        : 'bg-white/10 border border-transparent hover:bg-white/15'
                    }`}
                  >
                    <div className={isActive ? 'text-[#f4d98a] font-extrabold' : 'text-[#9bccb8]'}>
                      {ref.code}
                    </div>
                    <div className="font-bold truncate">{fmtUSD(ref.val)}</div>
                    {ref.ratePct !== undefined && (
                      <div className={`text-[9px] leading-tight mt-0.5 ${isActive ? 'text-[#f4d98a]/90' : 'text-[#9bccb8]/85'}`}>
                        R {fmtDecimal(ref.ratePct, 2)}%
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <input
              value={calcNote}
              onChange={(e) => setCalcNote(e.target.value)}
              placeholder="Ghi chú phương án giá gửi Sales..."
              className="w-full px-3 py-1.5 rounded-lg bg-[#0b3324] border border-[#186635] text-xs text-white outline-none"
            />

            <button
              type="button"
              disabled={saving || !selectedOrderId}
              onClick={handleSave}
              className="w-full agri-btn-gold py-2.5 flex items-center justify-center gap-2 text-xs disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Đang lưu...' : 'Lưu & Gửi Sales'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Saved Proposals Table */}
      <div className="agri-table-wrap">
        <div className="px-4 py-3 bg-[#0f4a33] border-b border-[#186635]">
          <h3 className="text-sm font-extrabold text-[#fff5d6]">Lịch sử Phương án Tính giá đã lập ({data.proposals.length})</h3>
        </div>
        <div className="agri-table-scroll">
          <table className="agri-table">
            <thead>
              <tr>
                <th className="text-center">Số Báo giá / Đơn</th>
                <th className="text-left">NV XNK</th>
                <th className="text-left">Tuyến / Container</th>
                <th className="text-center">
                  Giá vốn
                  <span className="th-unit">(USD)</span>
                </th>
                <th className="text-center">
                  Cước + BB + BH
                  <span className="th-unit">(USD)</span>
                </th>
                <th className="text-center">Incoterm</th>
                <th className="text-center">
                  Giá chào chốt
                  <span className="th-unit">(USD)</span>
                </th>
                <th className="text-center">Trạng thái &amp; Chứng từ</th>
              </tr>
            </thead>
            <tbody>
              {data.proposals.slice().reverse().map((p) => {
                const extra = proposalMetaMap[p.order_id];
                const inq = data.inquiries.find((i) => i.order_id === p.order_id);
                const cleanQuoteNo = cleanQuoteNoForCustomer(extra?.quotation_no || '', p.order_id);
                const sendCount =
                  typeof extra?.send_count === 'number' && extra.send_count > 0
                    ? extra.send_count
                    : inq?.sent_mail_link
                    ? 1
                    : 0;
                return (
                  <tr key={p.order_id}>
                    <td className="text-center">
                      <div className="font-mono font-bold">{cleanQuoteNo}</div>
                      <button type="button" onClick={() => onOpenTimeline(p.order_id)} className="font-mono text-[11px] hover:underline cursor-pointer">
                        {p.order_id}
                      </button>
                      {sendCount > 0 && (
                        <div className="mt-0.5">
                          <span className="keep-badge-color inline-block px-1.5 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[10px] font-extrabold">
                            Lần {sendCount}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="text-left">
                      <div className="font-semibold">{p.xnk_rep}</div>
                      <div className="font-mono text-[11px] opacity-80">{p.booking_date}</div>
                    </td>
                    <td className="text-left">
                      <div className="font-mono font-bold">{p.schedule_id || '-'}</div>
                      <div className="text-[11px]">{p.container_type}</div>
                    </td>
                    <td className="text-center font-mono font-bold whitespace-nowrap">{fmtUSD(p.goods_cost)}</td>
                    <td className="text-left font-mono text-[11px] whitespace-nowrap">
                      <div className="flex justify-between gap-2">
                        <span className="opacity-75">Cước:</span>
                        <span className="font-bold">{fmtUSD(p.total_freight_local)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="opacity-75">BB:</span>
                        <span>{fmtUSD(p.packing_pallet_cost)}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="opacity-75">BH:</span>
                        <span>{fmtUSD(p.insurance_cost)}</span>
                      </div>
                    </td>
                    <td className="text-center font-mono font-bold">{p.recommended_incoterm}</td>
                    <td className="text-center font-mono font-extrabold whitespace-nowrap">{fmtUSD(p.final_selling_price)}</td>
                    <td className="text-center space-y-1">
                      <div>
                        <span className="keep-badge-color inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0f4a33] text-[#fff5d6] text-[11px] font-bold">
                          <Check className="w-3 h-3" /> {p.booking_status}
                        </span>
                      </div>
                      {onOpenPreview && (
                        <div className="inline-flex flex-wrap justify-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenPreview({
                                kind: 'QUOTATION',
                                orderId: p.order_id,
                                initialQuotationTemplate: 'INTERNAL_COSTING_SHEET',
                              })
                            }
                            className="keep-btn-style px-2 py-0.5 rounded bg-[#07281c] text-[#f4d98a] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" /> Nội bộ
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenPreview({
                                kind: 'QUOTATION',
                                orderId: p.order_id,
                                initialQuotationTemplate: 'TMP_QUOTATION_01',
                              })
                            }
                            className="keep-btn-style px-2 py-0.5 rounded bg-[#f4d98a] text-[#07281c] text-[10.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" /> Báo giá
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {data.proposals.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-8 opacity-75">
                    Chưa có phương án tính giá nào được lập.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 85%-Width Floating Multi-FWD Comparison Modal */}
      {multiFwdModalOpen && (() => {
        const totals = fwdQuotes.map((q) => ({ id: q.id, total: computeFwdItemTotal(q) }));
        const positiveTotals = totals.filter((t) => t.total > 0);
        const cheapestFwdId =
          positiveTotals.length > 0
            ? positiveTotals.reduce((best, cur) => (cur.total < best.total ? cur : best)).id
            : '';
        const activePreviewFwd = activePreviewFwdId
          ? fwdQuotes.find((q) => q.id === activePreviewFwdId) || null
          : null;

        // Smart Quote Grouping by Cargo Attributes (Product Name/Category + Cold/Dry + Volume/Weight Scale + Inquiry Batch)
        const isColdCargo =
          itemsState.some((it) => isReeferProduct(data.products.find((p) => p.sku_code === it.sku), it.name)) ||
          mix.reefer > 0;
        const cargoNames = Array.from(
          new Set(
            itemsState
              .map((it) => {
                const p = data.products.find((pr) => pr.sku_code === it.sku);
                return p?.product_name_vie || it.name || '';
              })
              .filter(Boolean)
          )
        );
        const cargoGroupSummary = [
          cargoNames.length > 0 ? cargoNames.slice(0, 2).join(', ') : 'Lô hàng xuất khẩu',
          isColdCargo ? 'Hàng Lạnh (Reefer)' : 'Hàng Khô (Dry)',
          mix.hasLcl || mix.total === 0
            ? `LCL ${fmtDecimal(palletPool.totalCbm, 2)} CBM · ${fmtNumber(palletPool.totalGrossWeightKg)} KG`
            : mix.summaryStr,
          selectedOrderId ? `Đợt ${selectedOrderId}` : 'Đợt nháp',
        ].join(' · ');

        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setMultiFwdModalOpen(false);
            }}
            className="fixed inset-0 z-50 bg-[#07281c]/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-5"
          >
            <div
              style={{ fontFamily: "'Be Vietnam Pro', 'Segoe UI', sans-serif" }}
              className="relative bg-[#547d59] border-2 border-[#f4d98a]/80 rounded-2xl shadow-2xl w-[85vw] max-w-[1440px] max-h-[90vh] flex flex-col overflow-hidden text-[#f4f8f5]"
            >
              {/* Modal Header */}
              <div className="px-5 py-3.5 bg-[#0f4a33] border-b-2 border-[#186635] flex flex-wrap items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-extrabold text-[#fff5d6] flex items-center gap-2">
                    <Scale className="w-4 h-4 text-[#f4d98a] shrink-0" />
                    <span>So sánh Báo giá Nhiều Forwarder (FWD)</span>
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="keep-badge-color px-2 py-0.5 rounded bg-[#07281c] border border-[#f4d98a]/50 text-[#f4d98a] font-bold">
                      Nhóm theo thuộc tính hàng: {cargoGroupSummary}
                    </span>
                    <span className="text-[#d2ebe0] opacity-85">
                      (Không khóa cứng theo mã SKU hay POD — mỗi FWD có thể đề xuất POD riêng)
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setFwdQuotes((prev) => [...prev, createBlankFwdQuote(prev.length + 1)])}
                    className="px-3 py-1.5 rounded-lg bg-[#f4d98a] text-[#07281c] text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer hover:brightness-95"
                  >
                    <Plus className="w-3.5 h-3.5" /> Thêm FWD
                  </button>
                  {!confirmClearFwdModal ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearFwdModal(true)}
                      className="px-3 py-1.5 rounded-lg bg-[#8c3b3b] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer hover:brightness-110"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Xóa dữ liệu
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#8c3b3b] text-white text-[11px] font-bold">
                      <span>Xóa bảng so sánh FWD?</span>
                      <button
                        type="button"
                        onClick={handleResetMultiFwdData}
                        className="px-2 py-0.5 rounded bg-[#f4d98a] text-[#07281c] font-extrabold cursor-pointer"
                      >
                        Xác nhận
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearFwdModal(false)}
                        className="px-2 py-0.5 rounded bg-[#07281c] text-white cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setMultiFwdModalOpen(false)}
                    title="Đóng cửa sổ (dữ liệu vẫn được giữ ngầm tự động)"
                    aria-label="Đóng"
                    className="ml-1 w-8 h-8 rounded-lg bg-[#07281c]/80 border border-[#f4d98a]/40 text-[#fff5d6] hover:bg-[#8c3b3b] hover:border-[#8c3b3b] inline-flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {bookingChannelLock === 'CARRIER' && (
                <div className="px-5 py-2 bg-[#07281c] border-b border-[#f4d98a]/50 flex flex-wrap items-center justify-between gap-2 text-xs text-[#fff5d6] shrink-0">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#f4d98a]" />
                    Đơn hàng đang khóa theo kênh <strong>Hãng tàu trực tiếp (<span className="font-mono">{selectedScheduleId}</span>)</strong>. Mở khóa nếu bạn muốn chuyển sang áp dụng báo giá FWD.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBookingChannelLock('NONE');
                      onToast('info', 'Đã mở khóa kênh — bạn có thể áp dụng báo giá FWD.');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#f4d98a] text-[#07281c] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Unlock className="w-3 h-3" /> Mở khóa / Chuyển sang FWD
                  </button>
                </div>
              )}

              {/* Modal Body: Horizontal Side-by-Side Comparison Matrix + Active-FWD File/Image Viewer Popover */}
              <div className="flex-1 min-h-0 flex overflow-hidden">
                <div className="flex-1 min-w-0 overflow-auto p-4">
                  <div className="rounded-xl border-2 border-[#186635] shadow-md bg-[#d7eee4]" style={{ width: `${376 + fwdQuotes.length * 285}px`, minWidth: '100%' }}>
                    <table
                      className="agri-table merged-split-table no-split-hover table-fixed w-full"
                    >
                      <colgroup>
                        <col style={{ width: '198px' }} />
                        <col style={{ width: '178px' }} />
                        {fwdQuotes.map((q) => (
                          <col key={`col-${q.id}`} style={{ width: '285px' }} />
                        ))}
                      </colgroup>
                      <thead className="sticky top-0 z-20">
                        <tr>
                          {/* Column 1: Cost Items (Compact Sticky Left) */}
                          <th className="text-left px-3 py-3 align-top sticky left-0 z-30 bg-[#547d59] border-r-2 border-[#186635] normal-case whitespace-normal">
                            <div className="text-xs font-extrabold text-[#fff5d6] uppercase tracking-wide">
                              Hạng mục chi phí
                            </div>
                            <div className="text-[10.5px] font-normal text-[#d2ebe0] mt-1 leading-snug">
                              So sánh ngang giữa Công ty Tự làm &amp; các FWD (USD)
                            </div>
                          </th>

                          {/* Column 2: Công ty Tự làm (Compact Baseline + Hybrid toggles) */}
                          <th className="text-left px-2.5 py-2.5 align-top bg-[#3d6b4d] border-r-2 border-[#186635] normal-case whitespace-normal">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-1">
                                <span className="keep-badge-color px-2 py-0.5 rounded bg-[#07281c] text-[#f4d98a] font-extrabold text-[11px]">
                                  Công ty Tự làm
                                </span>
                              </div>
                              <div className="font-mono font-black text-xs text-[#fff5d6] whitespace-nowrap">
                                {mix.hasLcl ? 'LCL → FWD' : fmtUSD(costing.selfTotal || 0)}
                              </div>
                              <div className="text-[10.5px] font-normal text-[#d2ebe0] leading-snug">
                                Tick từng dòng để chọn <strong>Hybrid</strong>
                              </div>
                              <div className="flex flex-col gap-1 pt-0.5">
                                <button
                                  type="button"
                                  disabled={mix.hasLcl || bookingChannelLock === 'FWD'}
                                  onClick={() => {
                                    setExecOption('SELF');
                                    setSelfOceanChecked(true);
                                    setSelfTruckChecked(true);
                                    setSelfCustomsChecked(true);
                                    setSelfPermitsChecked(true);
                                    setBookingChannelLock('CARRIER');
                                    onToast('success', 'Đã chọn phương án Công ty Tự làm 100%.');
                                  }}
                                  className={`w-full px-2 py-1 rounded text-[10.5px] font-extrabold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                    execOption === 'SELF' && !mix.hasLcl
                                      ? 'bg-[#f4d98a] text-[#07281c]'
                                      : 'bg-[#0f4a33] text-[#fff5d6] border border-[#f4d98a]/40'
                                  }`}
                                >
                                  Tự làm 100%
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExecOption('HYBRID');
                                    onToast('info', 'Đang bật chế độ Kết hợp (Hybrid) theo các mục đã tick.');
                                  }}
                                  className={`w-full px-2 py-1 rounded text-[10.5px] font-extrabold cursor-pointer ${
                                    execOption === 'HYBRID'
                                      ? 'bg-[#f4d98a] text-[#07281c]'
                                      : 'bg-[#0f4a33] text-[#fff5d6] border border-[#f4d98a]/40'
                                  }`}
                                >
                                  Hybrid (<span className="font-mono">{fmtUSD(costing.hybridTotal)}</span>)
                                </button>
                              </div>
                            </div>
                          </th>

                          {/* Columns 3+: FWD #1, FWD #2, FWD #3... Side-by-Side */}
                          {fwdQuotes.map((q, qIdx) => {
                            const totalUsd = computeFwdItemTotal(q);
                            const isCheapest = Boolean(cheapestFwdId && cheapestFwdId === q.id);
                            const isScanning = scanningFwdId === q.id;
                            const isPreviewActive = activePreviewFwdId === q.id;

                            const handleReplyOrEmailFwd = () => {
                              if (bookingChannelLock === 'CARRIER') {
                                onToast('warning', 'Đang khóa theo kênh Hãng tàu. Bấm "Mở khóa / Chuyển sang FWD" ở trên trước khi chốt FWD.');
                                return;
                              }
                              applyFwdQuoteToCosting(q);
                              const to = (q.contactEmail || '').trim();
                              const subj = q.quoteRef
                                ? `Re: Quotation ${q.quoteRef} - Booking Confirmation (${selectedOrderId || 'RFQ'})`
                                : `Booking Request - ${selectedOrderId || 'Export Shipment'} (${q.proposedPod || podFilter || 'POD TBC'})`;
                              const body = [
                                `Dear ${q.fwdName || 'Forwarder Team'},`,
                                '',
                                `We would like to confirm your quotation${q.quoteRef ? ` (${q.quoteRef})` : ''} for our shipment:`,
                                `- Cargo Group: ${cargoGroupSummary}`,
                                q.proposedPod ? `- Proposed POD: ${q.proposedPod}` : '',
                                q.scheduleNote ? `- Schedule / ETD: ${q.scheduleNote}` : '',
                                `- Quoted Total: ${fmtUSD(totalUsd)}`,
                                '',
                                'Please confirm vessel/voyage, Booking Confirmation (BC), CFS warehouse address, all Cut-off times, and Free Time (DEM/DET).',
                                '',
                                'Best regards,',
                                'XNK & Logistics Department · GREEN AGRICULTURAL PRODUCTS EXPORT CO., LTD',
                              ]
                                .filter(Boolean)
                                .join('\n');
                              const gmailUrl = new URL('https://mail.google.com/mail/');
                              gmailUrl.searchParams.set('view', 'cm');
                              gmailUrl.searchParams.set('fs', '1');
                              if (to) gmailUrl.searchParams.set('to', to);
                              gmailUrl.searchParams.set('su', subj);
                              gmailUrl.searchParams.set('body', body);
                              window.open(gmailUrl.toString(), '_blank', 'noopener,noreferrer');
                            };

                            return (
                              <th
                                key={q.id}
                                className="text-left px-3 py-2.5 align-top bg-[#487556] border-r border-[#186635]/70 normal-case whitespace-normal"
                              >
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="keep-badge-color px-2 py-0.5 rounded bg-[#07281c] text-[#f4d98a] text-[11px] font-extrabold">
                                      FWD #{qIdx + 1}
                                    </span>
                                    {isCheapest && (
                                      <span className="keep-badge-color px-1.5 py-0.5 rounded bg-[#f4d98a] text-[#07281c] text-[10px] font-extrabold">
                                        ★ Rẻ nhất
                                      </span>
                                    )}
                                    {fwdQuotes.length > 1 && (
                                      <button
                                        type="button"
                                        title="Xóa cột FWD này"
                                        onClick={() => {
                                          setFwdQuotes((prev) => prev.filter((item) => item.id !== q.id));
                                          if (activePreviewFwdId === q.id) setActivePreviewFwdId(null);
                                        }}
                                        className="p-1 rounded bg-[#8c3b3b] text-white hover:brightness-110 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>

                                  <input
                                    type="text"
                                    value={q.fwdName}
                                    placeholder="Tên công ty FWD..."
                                    onChange={(e) => updateFwdQuote(q.id, { fwdName: e.target.value })}
                                    className="w-full px-2 py-1 rounded border border-[#186635] bg-white text-[#07281c] text-xs font-bold"
                                  />

                                  <div className="grid grid-cols-2 gap-1.5">
                                    <input
                                      type="text"
                                      value={q.proposedPod || ''}
                                      placeholder="POD đề xuất..."
                                      onChange={(e) => updateFwdQuote(q.id, { proposedPod: e.target.value })}
                                      className="w-full px-2 py-1 rounded border border-[#186635]/60 bg-white/95 text-[#07281c] text-[11px]"
                                    />
                                    <input
                                      type="email"
                                      value={q.contactEmail || ''}
                                      placeholder="Email FWD..."
                                      onChange={(e) => updateFwdQuote(q.id, { contactEmail: e.target.value })}
                                      className="w-full px-2 py-1 rounded border border-[#186635]/60 bg-white/95 text-[#07281c] text-[11px]"
                                    />
                                  </div>

                                  <div className="grid grid-cols-2 gap-1.5">
                                    <input
                                      type="text"
                                      value={q.scheduleNote}
                                      placeholder="Tàu / ETD / Transit"
                                      onChange={(e) => updateFwdQuote(q.id, { scheduleNote: e.target.value })}
                                      className="w-full px-2 py-1 rounded border border-[#186635]/50 bg-white/90 text-[#07281c] text-[11px]"
                                    />
                                    <input
                                      type="text"
                                      value={q.quoteRef}
                                      placeholder="Số BG / Hiệu lực"
                                      onChange={(e) => updateFwdQuote(q.id, { quoteRef: e.target.value })}
                                      className="w-full px-2 py-1 rounded border border-[#186635]/50 bg-white/90 text-[#07281c] text-[11px] font-mono"
                                    />
                                  </div>

                                  {/* Upload & Active-FWD Preview Trigger */}
                                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                    <label className="keep-btn-style inline-flex items-center gap-1 px-2 py-1 rounded bg-[#07281c] text-[#f4d98a] text-[10.5px] font-bold cursor-pointer hover:brightness-110">
                                      {isScanning ? (
                                        <>
                                          <Loader2 className="w-3 h-3 animate-spin" /> Đang quét...
                                        </>
                                      ) : (
                                        <>
                                          <Upload className="w-3 h-3" /> Quét ảnh / File BG
                                        </>
                                      )}
                                      <input
                                        type="file"
                                        accept=".jpg,.jpeg,.png,.pdf,.xlsx,.docx"
                                        className="hidden"
                                        disabled={isScanning}
                                        onChange={(e) => {
                                          const f = e.target.files?.[0];
                                          e.target.value = '';
                                          if (f) void handleScanFwdQuoteFile(q.id, f);
                                        }}
                                      />
                                    </label>
                                    {q.fileName && (
                                      <button
                                        type="button"
                                        onClick={() => setActivePreviewFwdId((cur) => (cur === q.id ? null : q.id))}
                                        className={`keep-btn-style inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-bold cursor-pointer border ${
                                          isPreviewActive
                                            ? 'bg-[#f4d98a] text-[#07281c] border-[#07281c]'
                                            : 'bg-white text-[#0f4a33] border-[#186635]'
                                        }`}
                                      >
                                        <Eye className="w-3 h-3" /> {isPreviewActive ? 'Đang xem' : 'Xem file'}
                                      </button>
                                    )}
                                  </div>

                                  {/* Apply & Reply Email Buttons */}
                                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                                    <button
                                      type="button"
                                      disabled={bookingChannelLock === 'CARRIER'}
                                      onClick={() => applyFwdQuoteToCosting(q)}
                                      className="keep-btn-style px-2 py-1 rounded bg-[#16977f] text-white text-[10.5px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed"
                                    >
                                      <Check className="w-3 h-3" /> Áp dụng FWD
                                    </button>
                                    <button
                                      type="button"
                                      disabled={bookingChannelLock === 'CARRIER'}
                                      onClick={handleReplyOrEmailFwd}
                                      className="keep-btn-style px-2 py-1 rounded bg-[#f4d98a] text-[#07281c] text-[10.5px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer hover:brightness-95 disabled:opacity-45 disabled:cursor-not-allowed"
                                    >
                                      <Mail className="w-3 h-3" /> Chốt &amp; Reply
                                    </button>
                                  </div>
                                </div>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>

                      <tbody>
                        {(
                          [
                            {
                              key: 'ocean',
                              label: '1. Cước biển & Local/CFS',
                              labelLine2: '',
                              sub: 'Ocean Freight + CFS / THC / B/L',
                              nowrapTitle: true,
                              valKey: 'oceanLocalStr' as const,
                              noteKey: 'oceanLocalNote' as const,
                              placeholder: '420.00',
                              selfChecked: selfOceanChecked && !mix.hasLcl,
                              selfDisabled: mix.hasLcl,
                              onToggleSelf: (checked: boolean) => {
                                setSelfOceanChecked(checked);
                                setExecOption('HYBRID');
                              },
                              selfDisplay: mix.hasLcl ? 'LCL → FWD' : fmtUSD(costing.selfOceanTotal || 0),
                            },
                            {
                              key: 'truck',
                              label: '2. Trucking nội địa',
                              labelLine2: '',
                              sub: 'Nhà máy → Cảng / Kho CFS',
                              nowrapTitle: false,
                              valKey: 'truckingStr' as const,
                              noteKey: 'truckingNote' as const,
                              placeholder: '160.00',
                              selfChecked: selfTruckChecked,
                              selfDisabled: false,
                              onToggleSelf: (checked: boolean) => {
                                setSelfTruckChecked(checked);
                                setExecOption('HYBRID');
                                if (checked && selfTruckRate === 0 && defaultTruckRate > 0) {
                                  setSelfTruckRateStr(fmtDecimal(defaultTruckRate, 2));
                                }
                              },
                              isSelfTruckInput: true,
                            },
                            {
                              key: 'customs',
                              label: '3. Hải quan Xuất khẩu',
                              labelLine2: '',
                              sub: 'Tờ khai, thông quan, kiểm hóa',
                              nowrapTitle: false,
                              valKey: 'customsStr' as const,
                              noteKey: 'customsNote' as const,
                              placeholder: '95.00',
                              selfChecked: selfCustomsChecked,
                              selfDisabled: false,
                              onToggleSelf: (checked: boolean) => {
                                setSelfCustomsChecked(checked);
                                setExecOption('HYBRID');
                              },
                              selfDisplay: fmtUSD(customsSplit.customsExportUsd),
                            },
                            {
                              key: 'permits',
                              label: '4. Giấy phép',
                              labelLine2: '(KD / C/O / Hun trùng)',
                              sub: 'Kiểm dịch, C/O, Hun trùng',
                              nowrapTitle: false,
                              valKey: 'permitsStr' as const,
                              noteKey: 'permitsNote' as const,
                              placeholder: '120.00',
                              selfChecked: selfPermitsChecked,
                              selfDisabled: false,
                              onToggleSelf: (checked: boolean) => {
                                setSelfPermitsChecked(checked);
                                setExecOption('HYBRID');
                              },
                              selfDisplay: fmtUSD(customsSplit.permitsUsd),
                            },
                            {
                              key: 'other',
                              label: '5. Phụ phí khác',
                              labelLine2: '',
                              sub: 'Phí phát sinh ngoài 4 nhóm',
                              nowrapTitle: false,
                              valKey: 'otherSurchargeStr' as const,
                              noteKey: 'otherSurchargeNote' as const,
                              placeholder: '0.00',
                              selfChecked: false,
                              selfDisabled: true,
                              onToggleSelf: () => {},
                              selfDisplay: '$0.00',
                            },
                          ]
                        ).map((row, rIdx) => (
                          <tr key={row.key} className={rIdx % 2 === 1 ? 'is-group-alt' : ''}>
                            {/* Col 1: Compact Cost Item (Zero clipping) */}
                            <td className="merged-cell text-left px-3 py-2.5 sticky left-0 z-10 border-r-2 border-[#186635] whitespace-normal">
                              <div className={`font-extrabold text-[11.5px] text-[#07281c] leading-snug ${row.nowrapTitle ? 'whitespace-nowrap' : ''}`}>
                                {row.label}
                              </div>
                              {row.labelLine2 && (
                                <div className="font-bold text-[10.5px] text-[#0f4a33] leading-snug">
                                  {row.labelLine2}
                                </div>
                              )}
                              <div className="text-[10.5px] opacity-80 leading-snug mt-0.5 break-words">{row.sub}</div>
                            </td>

                            {/* Col 2: Compact Công ty Tự làm */}
                            <td className="split-cell text-center px-2.5 py-2.5 border-r-2 border-[#186635]">
                              <div className="flex items-center justify-center gap-1.5">
                                {!row.selfDisabled && (
                                  <input
                                    type="checkbox"
                                    title="Tick để Công ty tự làm hạng mục này (Hybrid)"
                                    checked={row.selfChecked}
                                    onChange={(e) => row.onToggleSelf(e.target.checked)}
                                    className="accent-[#0f4a33] cursor-pointer shrink-0"
                                  />
                                )}
                                {row.isSelfTruckInput ? (
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    placeholder={defaultTruckRate > 0 ? fmtDecimal(defaultTruckRate, 2) : '180.00'}
                                    value={selfTruckRateStr !== '' ? selfTruckRateStr : defaultTruckRate > 0 ? fmtDecimal(defaultTruckRate, 2) : ''}
                                    onChange={(e) => setSelfTruckRateStr(e.target.value)}
                                    className="w-24 px-1.5 py-1 rounded border border-[#186635]/60 bg-white text-[#07281c] text-center font-mono font-bold text-xs"
                                  />
                                ) : (
                                  <span className="font-mono font-bold text-xs text-[#07281c] whitespace-nowrap">
                                    {row.selfDisplay}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Cols 3+: FWD #1, #2, #3... */}
                            {fwdQuotes.map((q) => (
                              <td key={`${q.id}-${row.key}`} className="split-cell px-3 py-2 border-r border-[#186635]/30">
                                <div className="space-y-1">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    placeholder={`$ ${row.placeholder}`}
                                    value={String(q[row.valKey] || '')}
                                    onChange={(e) => updateFwdQuote(q.id, { [row.valKey]: e.target.value })}
                                    className="w-full px-2 py-1 rounded border border-[#186635]/60 bg-white text-[#07281c] text-center font-mono font-bold text-xs"
                                  />
                                  <input
                                    type="text"
                                    placeholder="Ghi chú hạng mục..."
                                    value={String(q[row.noteKey] || '')}
                                    onChange={(e) => updateFwdQuote(q.id, { [row.noteKey]: e.target.value })}
                                    className="w-full px-2 py-0.5 rounded border border-[#186635]/25 bg-white/85 text-[#07281c] text-[10.5px]"
                                  />
                                </div>
                              </td>
                            ))}
                          </tr>
                        ))}

                        {/* Summary Row: TỔNG CHI PHÍ (USD) — High-Contrast, Auto-Summed & Quick Actions */}
                        <tr className="schedule-group-start summary-total-row">
                          <td className="summary-label-cell text-left px-3 py-3 sticky left-0 z-10 border-r-2 border-[#186635]">
                            <div className="summary-gold-title font-extrabold text-xs uppercase text-[#f4d98a]">
                              TỔNG CHI PHÍ (USD)
                            </div>
                            <div className="text-[10px] text-[#fff5d6]/90 mt-0.5">
                              Tự động cộng từng cột FWD
                            </div>
                          </td>
                          <td className="summary-self-cell text-center px-2.5 py-3 border-r-2 border-[#186635]">
                            <div className="keep-hover-color font-mono font-black text-sm text-[#07281c] whitespace-nowrap">
                              {mix.hasLcl ? 'LCL → FWD' : fmtUSD(costing.selfTotal || 0)}
                            </div>
                            <div className="keep-hover-color text-[10.5px] font-bold text-[#0f4a33] whitespace-nowrap">
                              Hybrid: <span className="font-mono">{fmtUSD(costing.hybridTotal)}</span>
                            </div>
                          </td>
                          {fwdQuotes.map((q) => {
                            const totalUsd = computeFwdItemTotal(q);
                            const isCheapest = Boolean(cheapestFwdId && cheapestFwdId === q.id);
                            const diffVsSelf = !mix.hasLcl && (costing.selfTotal || 0) > 0 && totalUsd > 0
                              ? totalUsd - (costing.selfTotal || 0)
                              : null;
                            return (
                              <td
                                key={`${q.id}-total`}
                                className={`text-center px-3 py-3 border-r border-[#186635]/30 ${
                                  isCheapest ? 'summary-fwd-cheapest' : 'summary-fwd-cell'
                                }`}
                              >
                                <div className="keep-hover-color font-mono font-black text-sm text-[#07281c] whitespace-nowrap">
                                  {fmtUSD(totalUsd)}
                                </div>
                                {isCheapest && (
                                  <div className="keep-hover-color text-[10.5px] font-extrabold text-[#0f4a33]">
                                    ★ Phương án FWD rẻ nhất
                                  </div>
                                )}
                                {diffVsSelf !== null && (
                                  <div className={`keep-hover-color text-[10.5px] font-bold whitespace-nowrap ${diffVsSelf <= 0 ? 'text-[#0f4a33]' : 'text-[#8c3b3b]'}`}>
                                    {diffVsSelf <= 0 ? (
                                      <>Tiết kiệm <span className="font-mono">{fmtUSD(Math.abs(diffVsSelf))}</span></>
                                    ) : (
                                      <>Cao hơn Tự làm <span className="font-mono">+{fmtUSD(diffVsSelf)}</span></>
                                    )}
                                  </div>
                                )}
                                <div className="mt-1.5 flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={bookingChannelLock === 'CARRIER'}
                                    onClick={() => applyFwdQuoteToCosting(q)}
                                    className="keep-btn-style px-2.5 py-1 rounded bg-[#16977f] text-white text-[10.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed"
                                  >
                                    <Check className="w-3 h-3" /> Áp dụng {q.fwdName ? q.fwdName.slice(0, 12) : 'FWD'}
                                  </button>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Active-FWD File/Image Viewer Popover (Only opens for the clicked FWD) */}
                {activePreviewFwd && (
                  <div className="w-[38%] min-w-[320px] max-w-[520px] border-l-2 border-[#186635] bg-[#07281c]/95 text-[#fff5d6] flex flex-col shrink-0">
                    <div className="px-4 py-2.5 bg-[#0f4a33] border-b border-[#186635] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-[#f4d98a] truncate">
                          Đối chiếu File: {activePreviewFwd.fwdName}
                        </div>
                        <div className="text-[10.5px] opacity-80 truncate">
                          {activePreviewFwd.fileName || 'Không có tên file'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActivePreviewFwdId(null)}
                        aria-label="Đóng xem file"
                        className="p-1 rounded bg-[#8c3b3b] text-white cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-auto p-3 flex items-center justify-center">
                      {activePreviewFwd.filePreviewUrl &&
                      activePreviewFwd.fileMimeType?.startsWith('image/') ? (
                        <img
                          src={activePreviewFwd.filePreviewUrl}
                          alt={activePreviewFwd.fileName || 'Báo giá FWD'}
                          className="max-w-full max-h-full object-contain rounded-lg border border-[#f4d98a]/40 shadow"
                        />
                      ) : activePreviewFwd.filePreviewUrl &&
                        activePreviewFwd.fileMimeType === 'application/pdf' ? (
                        <iframe
                          src={activePreviewFwd.filePreviewUrl}
                          title={activePreviewFwd.fileName || 'PDF báo giá FWD'}
                          className="w-full h-full min-h-[420px] rounded-lg bg-white"
                        />
                      ) : activePreviewFwd.extractedTextSnippet ? (
                        <pre className="w-full h-full overflow-auto text-[11px] font-mono whitespace-pre-wrap bg-[#0f4a33]/60 p-3 rounded-lg border border-[#186635] text-[#f4f8f5]">
                          {activePreviewFwd.extractedTextSnippet}
                        </pre>
                      ) : (
                        <div className="text-xs opacity-75 text-center p-6">
                          File đã được quét. Không có bản xem trước trực tiếp cho định dạng này.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Compact Auto-Save Status Strip (No redundant bottom close button — use top-right ✕, backdrop, or Esc) */}
              <div className="px-5 py-2 bg-[#0f4a33] border-t border-[#186635] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#d2ebe0] shrink-0">
                <span>
                  Dữ liệu tự động lưu ngầm theo đơn <strong className="font-mono text-[#f4d98a]">{selectedOrderId || 'draft'}</strong>. Nhấn <strong>✕</strong> (hoặc <kbd className="px-1 py-0.5 rounded bg-[#07281c] text-[#f4d98a] text-[10px]">Esc</kbd>) để đóng tạm mà không mất số liệu.
                </span>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
