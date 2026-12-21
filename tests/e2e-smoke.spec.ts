import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'https://greenagri-exports.vercel.app';
const SCREENSHOT_DIR = path.join(process.cwd(), 'tests', 'screenshots');
const E2E_EMAIL = process.env.E2E_EMAIL || '';
const E2E_PASSWORD = process.env.E2E_PASSWORD || '';

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

interface Telemetry {
  consoleErrors: string[];
  pageErrors: string[];
  failedResponses: Array<{ url: string; status: number; method: string }>;
  failedRequests: Array<{ url: string; reason: string }>;
}

function attachTelemetry(page: Page): Telemetry {
  const telemetry: Telemetry = {
    consoleErrors: [],
    pageErrors: [],
    failedResponses: [],
    failedRequests: [],
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      telemetry.consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    telemetry.pageErrors.push(err.message || String(err));
  });

  page.on('response', (res) => {
    if (res.status() >= 400) {
      telemetry.failedResponses.push({
        url: res.url(),
        status: res.status(),
        method: res.request().method(),
      });
    }
  });

  page.on('requestfailed', (req) => {
    telemetry.failedRequests.push({
      url: req.url(),
      reason: req.failure()?.errorText || 'unknown',
    });
  });

  return telemetry;
}

async function checkHorizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      hasOverflow: doc.scrollWidth > doc.clientWidth + 1,
    };
  });
}

test.describe('GREEN AGRI-EXPORTS E2E Smoke Suite', () => {
  test('1. Page load, console/network health, assets & desktop layout', async ({ page }) => {
    const telemetry = attachTelemetry(page);

    const response = await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    expect(response, 'Main document response should exist').not.toBeNull();
    expect(response!.status(), 'Main document should return HTTP 200').toBe(200);

    // Brand heading and login controls should render
    await expect(page.getByRole('heading', { name: 'GREEN AGRI-EXPORTS' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng ký tài khoản' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập Hệ thống' })).toBeVisible();

    // Ensure Supabase env vars are configured on the target deployment
    const missingEnvBanner = page.locator('text=Chưa phát hiện');
    await expect(missingEnvBanner).toHaveCount(0);

    // Check logo image loads without broken image state
    const images = await page.evaluate(() =>
      Array.from(document.querySelectorAll('img')).map((img) => ({
        src: img.src,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
      }))
    );
    for (const img of images) {
      expect.soft(img.complete && img.naturalWidth > 0, `Image broken: ${img.src}`).toBe(true);
    }

    // Check horizontal overflow on desktop
    const overflow = await checkHorizontalOverflow(page);
    expect.soft(
      overflow.hasOverflow,
      `Desktop horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
    ).toBe(false);

    // Capture full-page screenshot of Login screen (desktop)
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'login-desktop.png'),
      fullPage: true,
    });

    // Report telemetry cleanly
    if (telemetry.consoleErrors.length > 0) {
      console.log('CONSOLE ERRORS:', JSON.stringify(telemetry.consoleErrors, null, 2));
    }
    if (telemetry.pageErrors.length > 0) {
      console.log('PAGE ERRORS:', JSON.stringify(telemetry.pageErrors, null, 2));
    }
    if (telemetry.failedResponses.length > 0) {
      console.log('FAILED HTTP RESPONSES:', JSON.stringify(telemetry.failedResponses, null, 2));
    }
    if (telemetry.failedRequests.length > 0) {
      console.log('FAILED REQUESTS:', JSON.stringify(telemetry.failedRequests, null, 2));
    }

    expect(telemetry.pageErrors, `Uncaught page errors: ${telemetry.pageErrors.join('; ')}`).toHaveLength(0);
    expect(telemetry.consoleErrors, `Console errors: ${telemetry.consoleErrors.join('; ')}`).toHaveLength(0);
    expect(
      telemetry.failedResponses,
      `HTTP 4xx/5xx responses: ${JSON.stringify(telemetry.failedResponses)}`
    ).toHaveLength(0);
  });

  test('2. Auth UI: Register tab, Sales/XNK department selector & validation', async ({ page }) => {
    const telemetry = attachTelemetry(page);
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    // Switch to Register tab
    await page.getByRole('button', { name: 'Đăng ký tài khoản' }).click();
    await expect(page.getByText('Họ và tên nhân sự *')).toBeVisible();
    await expect(page.getByText('Phòng ban đăng ký *')).toBeVisible();

    // Verify both SALES & XNK departments are selectable
    const deptSelect = page.locator('select');
    await expect(deptSelect).toBeVisible();
    await deptSelect.selectOption('XNK');
    await expect(deptSelect).toHaveValue('XNK');
    await deptSelect.selectOption('SALES');
    await expect(deptSelect).toHaveValue('SALES');

    // Verify client-side password mismatch validation
    await page.getByPlaceholder('Nguyễn Văn A').fill('nguyen van test');
    await page.getByPlaceholder('name@greenagri-vn.com').fill('e2e-test@example.com');
    const pwInputs = page.locator('input[type="password"]');
    await pwInputs.nth(0).fill('password123');
    await pwInputs.nth(1).fill('password456');
    await page.getByRole('button', { name: 'Gửi Yêu cầu Đăng ký' }).click();

    await expect(page.getByText('Mật khẩu xác nhận không khớp.')).toBeVisible();

    // Check auto-capitalization helper on full name
    await expect(page.getByPlaceholder('Nguyễn Văn A')).toHaveValue('Nguyen Van Test');

    // Capture full-page screenshot of Register screen (desktop)
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'register-desktop.png'),
      fullPage: true,
    });

    // Switch back to Login tab
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Đăng nhập Hệ thống' })).toBeVisible();

    expect(telemetry.pageErrors).toHaveLength(0);
    expect(telemetry.consoleErrors).toHaveLength(0);
    expect(telemetry.failedResponses).toHaveLength(0);
  });

  test('3. Mobile viewport layout & overflow check (390x844)', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const telemetry = attachTelemetry(page);

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'GREEN AGRI-EXPORTS' })).toBeVisible();

    const overflow = await checkHorizontalOverflow(page);
    expect.soft(
      overflow.hasOverflow,
      `Mobile horizontal overflow detected: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
    ).toBe(false);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'login-mobile.png'),
      fullPage: true,
    });

    expect(telemetry.pageErrors).toHaveLength(0);
    expect(telemetry.consoleErrors).toHaveLength(0);
    expect(telemetry.failedResponses).toHaveLength(0);

    await context.close();
  });

  test('3b. Login submit with invalid email/password (check Supabase response & errors)', async ({ page }) => {
    const telemetry = attachTelemetry(page);
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    await page.getByPlaceholder('Email, họ tên hoặc mã NV...').fill('e2e-nonexistent@example.com');
    await page.locator('input[type="password"]').fill('WrongPassword123!');
    await page.getByRole('button', { name: 'Đăng nhập Hệ thống' }).click();

    // Wait for error banner to appear
    const errBanner = page.locator('div.bg-\\[\\#8c3b3b\\]');
    await expect(errBanner).toBeVisible({ timeout: 10_000 });
    const errText = (await errBanner.innerText()).trim();
    console.log('[3b] UI Error Banner:', errText);
    console.log('[3b] Failed HTTP Responses:', JSON.stringify(telemetry.failedResponses, null, 2));
    console.log('[3b] Console Errors:', JSON.stringify(telemetry.consoleErrors, null, 2));
    console.log('[3b] Page Errors:', JSON.stringify(telemetry.pageErrors, null, 2));

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'login-invalid-email.png'),
      fullPage: true,
    });

    expect(telemetry.pageErrors, `Uncaught page errors: ${telemetry.pageErrors.join('; ')}`).toHaveLength(0);
    expect(errText.length).toBeGreaterThan(0);
  });

  test('3c. Login submit with non-email identifier (check RPC & sys_users fallback)', async ({ page }) => {
    const telemetry = attachTelemetry(page);
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    await page.getByPlaceholder('Email, họ tên hoặc mã NV...').fill('E2E_NO_SUCH_EMP_999');
    await page.locator('input[type="password"]').fill('WrongPassword123!');
    await page.getByRole('button', { name: 'Đăng nhập Hệ thống' }).click();

    const errBanner = page.locator('div.bg-\\[\\#8c3b3b\\]');
    await expect(errBanner).toBeVisible({ timeout: 10_000 });
    const errText = (await errBanner.innerText()).trim();
    console.log('[3c] UI Error Banner:', errText);
    console.log('[3c] Failed HTTP Responses:', JSON.stringify(telemetry.failedResponses, null, 2));
    console.log('[3c] Console Errors:', JSON.stringify(telemetry.consoleErrors, null, 2));
    console.log('[3c] Page Errors:', JSON.stringify(telemetry.pageErrors, null, 2));

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'login-invalid-identifier.png'),
      fullPage: true,
    });

    expect(telemetry.pageErrors, `Uncaught page errors: ${telemetry.pageErrors.join('; ')}`).toHaveLength(0);
    expect(errText.length).toBeGreaterThan(0);
  });

  test('3d. Register form client-side validation (short password)', async ({ page }) => {
    const telemetry = attachTelemetry(page);
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    await page.getByRole('button', { name: 'Đăng ký tài khoản' }).click();
    await page.getByPlaceholder('Nguyễn Văn A').fill('Test User');
    await page.getByPlaceholder('name@greenagri-vn.com').fill('e2e-test@example.com');
    const pwInputs = page.locator('input[type="password"]');
    await pwInputs.nth(0).fill('12345');
    await pwInputs.nth(1).fill('12345');
    await page.getByRole('button', { name: 'Gửi Yêu cầu Đăng ký' }).click();

    await expect(page.getByText('Mật khẩu phải có ít nhất 6 ký tự.')).toBeVisible();
    expect(telemetry.pageErrors).toHaveLength(0);
    expect(telemetry.consoleErrors).toHaveLength(0);
    expect(telemetry.failedResponses).toHaveLength(0);
  });

  test('4. Authenticated navigation & workspaces (Sales / XNK)', async ({ page }) => {
    test.skip(
      !E2E_EMAIL || !E2E_PASSWORD,
      'Skipped: Live app requires real Supabase Auth (set E2E_EMAIL and E2E_PASSWORD to run authenticated workspace checks).'
    );

    const telemetry = attachTelemetry(page);
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    await page.getByPlaceholder('Email, họ tên hoặc mã NV...').fill(E2E_EMAIL);
    await page.locator('input[type="password"]').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Đăng nhập Hệ thống' }).click();

    await expect(page.getByRole('navigation', { name: 'Thanh điều hướng chính' })).toBeVisible({
      timeout: 15_000,
    });

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'dashboard-desktop.png'),
      fullPage: true,
    });

    const navLabels = [
      { label: 'Danh sách tính giá', file: 'sales-inquiry.png' },
      { label: 'Quản lý Báo giá', file: 'sales-quotation.png' },
      { label: 'Hợp đồng chờ ký', file: 'sales-contracts.png' },
      { label: 'Bảng tính giá', file: 'xnk-pricing.png' },
      { label: 'Hợp đồng Ngoại thương', file: 'xnk-contract.png' },
      { label: 'Tạo Booking', file: 'xnk-documents.png' },
    ];

    for (const item of navLabels) {
      const btn = page.getByRole('button', { name: item.label }).first();
      if ((await btn.count()) > 0 && (await btn.isVisible())) {
        await btn.click();
        await page.waitForTimeout(600);
        const overflow = await checkHorizontalOverflow(page);
        expect.soft(
          overflow.hasOverflow,
          `Overflow in "${item.label}": scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
        ).toBe(false);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, item.file),
          fullPage: true,
        });
      }
    }

    expect(telemetry.pageErrors).toHaveLength(0);
    expect(telemetry.consoleErrors).toHaveLength(0);
    expect(telemetry.failedResponses).toHaveLength(0);
  });

  test('5. Core workflow check: Incoterms E/F vs CIF/FOB floor price & save validation', async () => {
    const costingPath = path.join(process.cwd(), 'src', 'components', 'XnkCostingView.tsx');
    const calcPath = path.join(process.cwd(), 'src', 'utils', 'calculations.ts');
    const costingSrc = fs.readFileSync(costingPath, 'utf8');
    const calcSrc = fs.readFileSync(calcPath, 'utf8');

    // 5a. Verify EXW vs FOB/FCA/FAS vs CFR/CPT vs CIF/CIP exclusions in XnkCostingView.tsx
    expect(costingSrc).toContain('const effTrucking = isExw ? 0 : activeTrucking;');
    expect(costingSrc).toContain('const localTotal = isExw ? 0 : activeLocal;');
    expect(costingSrc).toContain('const customsTotal = isExw ? 0 : activeCustoms;');
    expect(costingSrc).toContain('const effOcean = !isExw && !isFobGroup && includeFreight ? activeOcean : 0;');
    expect(costingSrc).toContain('const effSurcharge = !isExw && !isFobGroup && includeFreight ? activeSurcharge : 0;');

    // 5b. Verify computedFloor recalculates using Incoterm-scoped cost components
    const computedFloorMatch = costingSrc.match(/const computedFloor = Math\.round\(([\s\S]*?)\)\s*\/\s*100;/);
    expect(computedFloorMatch, 'computedFloor formula should exist').not.toBeNull();
    const formula = computedFloorMatch![1];
    expect(formula).toContain('(isExw ? 0 : originCharges)');
    expect(formula).toContain('effOcean');
    expect(formula).toContain('effInsurance');

    // 5c. Check if computeFloorPriceScaled properly scales across E/F/C/D Incoterms & ICC 110% insurance formula
    expect(calcSrc).toContain('export function computeFloorPriceScaled');
    expect(calcSrc).toContain("if (inc === 'EXW' && exw > 0)");
    expect(calcSrc).toContain("if ((inc === 'FOB' || inc === 'FCA' || inc === 'FAS') && fob > 0)");
    expect(calcSrc).toContain("if ((inc === 'CFR' || inc === 'CPT') && cfr > 0)");
    expect(calcSrc).toContain("if (inc === 'CIF' && cif > 0)");
    expect(calcSrc).toContain('const v = (cfValue * 1.1) / (1 - 1.1 * r);');
    expect(calcSrc).toContain('if (maxFill20 < 0.55)');

    // 5d. Check handleSave validation when finalSelling < floorPrice
    const handleSaveMatch = costingSrc.match(/const handleSave = async \(\) => \{([\s\S]*?)setSaving\(true\);/);
    expect(handleSaveMatch, 'handleSave pre-submit guard block should exist').not.toBeNull();
    const preSubmitGuards = handleSaveMatch![1];
    expect(
      /floorPrice|finalSelling\s*</.test(preSubmitGuards),
      'src/components/XnkCostingView.tsx handleSave() must validate floor price before saving.'
    ).toBe(true);
  });

  test('6. Core workflow check: Booking prerequisites & L/C or T/T deposit lock', async () => {
    const contractsPath = path.join(process.cwd(), 'src', 'components', 'XnkContractsView.tsx');
    const contractsSrc = fs.readFileSync(contractsPath, 'utf8');

    // Verify L/C 4-point MT700 checklist & T/T payment gate logic exists
    expect(contractsSrc).toContain('function isPaymentGateCleared');
    expect(contractsSrc).toContain('meta.lc_chk_expiry');
    expect(contractsSrc).toContain('meta.lc_chk_latest_ship');
    expect(contractsSrc).toContain('meta.lc_chk_46a_docs');
    expect(contractsSrc).toContain('meta.lc_chk_21day_pres');
    expect(contractsSrc).toContain('meta.payment_gate_verified');

    // Verify both Contract view AND Booking button enforce paymentGateOk
    expect(contractsSrc).toContain(
      'Vui lòng xác nhận Cổng Thanh toán (Cọc T/T hoặc Checklist L/C MT700) trước khi mở khóa Booking & Đóng hàng.'
    );
    expect(contractsSrc).toContain('if (!hasBooking && !paymentGateOk)');
    expect(contractsSrc).toContain('Chờ duyệt Cọc/L/C');

    // Verify Booking email resolves multi-SKU names & keeps blank separator lines
    expect(contractsSrc).toContain('const commodityLabel = useMemo(');
    expect(contractsSrc).toContain('.filter((l): l is string => l !== null)');
  });

  test('7. Data integrity check: ORD/contract_no generation, INQ cleanup & status sync', async () => {
    const servicePath = path.join(process.cwd(), 'src', 'services', 'supabaseService.ts');
    const serviceSrc = fs.readFileSync(servicePath, 'utf8');
    const supabaseLibPath = path.join(process.cwd(), 'src', 'lib', 'supabase.ts');
    const supabaseLibSrc = fs.readFileSync(supabaseLibPath, 'utf8');

    // ORD-YYYY-XXX fetches fresh IDs from Supabase and checks delete error for retired INQ-
    expect(serviceSrc).toContain("supabase.from('inquiry_quotation').select('order_id')");
    expect(serviceSrc).toContain("supabase.from('order_master').select('order_id')");
    expect(serviceSrc).toContain('const { error: retireErr } = await supabase.from(\'inquiry_quotation\').delete()');

    // contract_no uses fresh max sequence instead of state.orders.length + 1
    expect(serviceSrc).not.toContain('const seq = state.orders.length + 1;');
    expect(serviceSrc).toContain("supabase.from('order_master').select('contract_no')");

    // Status sync updates verify errors
    expect(serviceSrc).toContain('Lỗi đồng bộ trạng thái RFQ khi gửi ký HĐ');
    expect(serviceSrc).toContain('Lỗi đồng bộ trạng thái RFQ sau khi ký HĐ');
    expect(serviceSrc).toContain('Lỗi đồng bộ trạng thái hoàn tất RFQ');

    // Vietnamese auth error mapping
    expect(supabaseLibSrc).toContain('/invalid login credentials/i');
  });
});
