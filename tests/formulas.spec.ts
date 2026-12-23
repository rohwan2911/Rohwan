import { test, expect } from '@playwright/test';
import {
  computeCustomsSplit,
  computeFreightExpiryStatus,
  computeInsurancePremiumExact,
  computeInsuredValueExact,
  computeOrderPalletSummary,
  computeScheduleOceanAndMissing,
  formatCutoffCountdown,
  formatRoleLabel,
  normalizeRole,
  parseLocaleNumber,
  resolveContainerSpecs,
  solveOptimalContainerMix,
} from '../src/utils/calculations';
import type { PricingRate, ProductCatalog, ShippingSchedule } from '../src/types';

const SAMPLE_RATES: PricingRate[] = [
  {
    fee_category: 'CONTAINER',
    fee_code: 'CONT-20DC',
    fee_name_vie: "20'DC",
    scope_or_cont_type: '20DC',
    unit_basis: 'Cont',
    standard_rate: 0,
    net_kg: 28200,
    tare_kg: 33.2,
    max_per_pallet: 10,
  },
  {
    fee_category: 'CONTAINER',
    fee_code: 'CONT-20RF',
    fee_name_vie: "20'RF",
    scope_or_cont_type: "20'RF",
    unit_basis: 'Cont',
    standard_rate: 0,
    net_kg: 27400,
    tare_kg: 28.3,
    max_per_pallet: 9,
  },
  {
    fee_category: 'PACKING',
    fee_code: 'PKG-IQF-1K',
    fee_name_vie: 'IQF 1kg',
    scope_or_cont_type: 'REEFER',
    unit_basis: 'Carton',
    standard_rate: 2.5,
    net_kg: 10,
    tare_kg: 0.8,
    max_per_pallet: 54,
    dim_cm: '35x26x26',
  },
  {
    fee_category: 'PACKING',
    fee_code: 'PKG-PLT-YES',
    fee_name_vie: 'Pallet ISPM-15',
    scope_or_cont_type: 'ALL',
    unit_basis: 'Pallet',
    standard_rate: 18,
    net_kg: 0,
    tare_kg: 18,
    max_per_pallet: 1,
    dim_cm: '110x110x14',
  },
  {
    fee_category: 'CUSTOMS_FEE',
    fee_code: 'CUS-DEC',
    fee_name_vie: 'Khai báo hải quan',
    scope_or_cont_type: 'Xuất khẩu',
    unit_basis: 'Tờ khai',
    standard_rate: 35,
  },
  {
    fee_category: 'CUSTOMS_FEE',
    fee_code: 'FUM-MBR',
    fee_name_vie: 'Khử trùng container',
    scope_or_cont_type: 'Xuất khẩu',
    unit_basis: 'Cont',
    standard_rate: 45,
  },
];

const SAMPLE_PRODUCTS: ProductCatalog[] = [
  {
    sku_code: 'PEP-FRZ',
    product_group: 'Gia vị tươi',
    product_name_vie: 'Tiêu xanh cấp đông',
    product_name_eng: 'Frozen Green Pepper',
    unit_price: 5.2,
    hs_code: '0904.11.90',
    container_type: 'RF',
    storage_temperature: 'Đóng đông (-18°C)',
  },
  {
    sku_code: 'LEM-FRZ',
    product_group: 'Gia vị tươi',
    product_name_vie: 'Sả tươi cắt khúc cấp đông',
    product_name_eng: 'Frozen Cut Lemongrass',
    unit_price: 1.3,
    hs_code: '0710.80.00',
    container_type: 'RF',
    storage_temperature: 'Đóng đông (-18°C)',
  },
  {
    sku_code: 'CAS-W320',
    product_group: 'Hạt dinh dưỡng',
    product_name_vie: 'Hạt điều W320',
    product_name_eng: 'Cashew Nut W320',
    unit_price: 6.5,
    hs_code: '0801.32.00',
    container_type: 'DC',
    storage_temperature: 'Nhiệt độ thường',
  },
];

test.describe('Core costing & logistics formulas', () => {
  test('parseLocaleNumber handles en-US and vi-VN formats', () => {
    expect(parseLocaleNumber('18.203')).toBeCloseTo(18.203, 3);
    expect(parseLocaleNumber('$34.190,40')).toBeCloseTo(34190.4, 2);
    expect(parseLocaleNumber('$1,150.00')).toBeCloseTo(1150, 2);
  });

  test('computeOrderPalletSummary applies 1.05 mixed-cargo loss factor', () => {
    const res = computeOrderPalletSummary(
      [
        { sku: 'PEP-FRZ', name: 'Tiêu xanh cấp đông', weight: 4000, packingCode: 'PKG-IQF-1K', packingExtra: 0 },
        { sku: 'LEM-FRZ', name: 'Sả tươi cắt khúc cấp đông', weight: 2500, packingCode: 'PKG-IQF-1K', packingExtra: 0 },
      ],
      true,
      SAMPLE_RATES
    );
    expect(res.totalCartons).toBe(650);
    expect(res.palletLossApplied).toBe(true);
    // ceil((400/54 + 250/54) * 1.05) = ceil(12.6388) = 13
    expect(res.totalPallets).toBe(13);
    expect(res.palletFee).toBe(13 * 18);
  });

  test('resolveContainerSpecs applies 0.85 stuffing factor to theoretical ISO CBM', () => {
    const specs = resolveContainerSpecs(SAMPLE_RATES);
    expect(specs['20DC'].usableCbm).toBe(28.2);
    expect(specs["20'RF"].usableCbm).toBe(24.1);
    expect(specs["20'RF"].maxPallets).toBe(9);

    // Already-usable DB values should NOT be discounted twice
    const alreadyUsable = resolveContainerSpecs([
      { ...SAMPLE_RATES[1], tare_kg: 24 },
    ]);
    expect(alreadyUsable["20'RF"].usableCbm).toBe(24);
  });

  test('solveOptimalContainerMix allocates ORD-2026-002 (15.379 CBM) to 1 x 20\'RF', () => {
    const opt = solveOptimalContainerMix(
      [
        { sku: 'PEP-FRZ', name: 'Tiêu xanh cấp đông', weight: 4000, packingCode: 'PKG-IQF-1K', packingExtra: 0 },
        { sku: 'LEM-FRZ', name: 'Sả tươi cắt khúc cấp đông', weight: 2500, packingCode: 'PKG-IQF-1K', packingExtra: 0 },
      ],
      false,
      SAMPLE_PRODUCTS,
      SAMPLE_RATES
    );
    expect(opt.reeferMode).toBe('FCL');
    expect(opt.qty20RF).toBe(1);
    expect(opt.reeferFillPct20).toBe(64);
    expect(opt.dryMode).toBe('NONE');
  });

  test('computeScheduleOceanAndMissing does not double-count seal_fee', () => {
    const sch = {
      shipping_line: 'CMA CGM',
      pol: 'TIEN SA',
      pod: 'PORT KLANG',
      rate_20_rf: 1150,
      thc_20_reefer: 165,
      bill_seal_fee_shipment: 50,
      b_l_fee: 40,
      seal_fee: 10,
    } as ShippingSchedule;

    const mix1 = {
      q20dc: 0, q40dc: 0, q40hc: 0, q20rf: 1, q40rf: 0, q40rh: 0,
      dry: 0, reefer: 1, total: 1, dryMode: 'NONE' as const, reeferMode: 'FCL' as const,
      hasLcl: false, lclDryWeightKg: 0, lclDryCbm: 0, lclDryWm: 0,
      lclRfWeightKg: 0, lclRfCbm: 0, lclRfWm: 0, lclWeightKg: 0, lclCbm: 0, lclWm: 0,
      lclBasis: 'WM' as const, lclRate: 65, lclFreight: 0, summaryStr: "1 x 20'RF",
    };
    const r1 = computeScheduleOceanAndMissing(sch, mix1);
    expect(r1.ocean).toBe(1150);
    // 165 THC + 40 B/L + 10*1 Seal = 215 (NOT 225)
    expect(r1.surcharge).toBe(215);

    const mix2 = { ...mix1, q20rf: 2, reefer: 2, total: 2, summaryStr: "2 x 20'RF" };
    const r2 = computeScheduleOceanAndMissing(sch, mix2);
    // 330 THC + 40 B/L + 10*2 Seal = 390
    expect(r2.surcharge).toBe(390);
  });

  test('computeCustomsSplit scales per-container FUM-MBR fee', () => {
    expect(computeCustomsSplit(SAMPLE_RATES, 1)).toEqual({
      customsExportUsd: 35,
      permitsUsd: 45,
      customsTotal: 80,
    });
    expect(computeCustomsSplit(SAMPLE_RATES, 2)).toEqual({
      customsExportUsd: 35,
      permitsUsd: 90,
      customsTotal: 125,
    });
  });

  test('ICC 110% marine insurance exact formulas match to the cent', () => {
    const cfr = 107319.56;
    const ratePct = 0.25;
    const v = computeInsuredValueExact(cfr, ratePct);
    const i = computeInsurancePremiumExact(cfr, ratePct);
    expect(v).toBe(118377.05);
    expect(i).toBe(295.94);
    expect(Math.round((cfr + i) * 100) / 100).toBe(107615.5);
  });

  test('computeFreightExpiryStatus enforces transit bands and +2d for POT/Reefer', () => {
    const base = {
      shipping_line: 'TEST',
      pol: 'DAD',
      pod: 'PKL',
      etd: '2026-12-01',
      eta: '2026-12-06',
    } as ShippingSchedule;
    expect(computeFreightExpiryStatus(base).threshold).toBe(4);
    expect(computeFreightExpiryStatus({ ...base, pot: 'SINGAPORE' }).threshold).toBe(6);
    expect(computeFreightExpiryStatus({ ...base, eta: '2026-12-15' }).threshold).toBe(7);
    expect(computeFreightExpiryStatus({ ...base, eta: '2026-12-25' }).threshold).toBe(10);
    expect(computeFreightExpiryStatus({ ...base, eta: '2027-01-15' }).threshold).toBe(14);
    // ETA < ETD fallback transitDays = 14 -> baseThreshold = 7
    expect(computeFreightExpiryStatus({ ...base, eta: '2026-11-25' }).threshold).toBe(7);
  });

  test('formatCutoffCountdown normalizes space and computes tones', () => {
    const future2h = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    expect(formatCutoffCountdown(future2h)?.tone).toBe('danger');
    const past3h = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 16);
    expect(formatCutoffCountdown(past3h)?.label).toContain('Quá hạn');
  });

  test('role helpers map Docs and XNK cleanly', () => {
    expect(normalizeRole('Docs')).toBe('XNK');
    expect(normalizeRole('XNK')).toBe('XNK');
    expect(formatRoleLabel('XNK')).toBe('Docs');
    expect(formatRoleLabel('Docs')).toBe('Docs');
    expect(formatRoleLabel('Sale')).toBe('Sale');
    expect(formatRoleLabel('Admin')).toBe('Admin');
  });
});
