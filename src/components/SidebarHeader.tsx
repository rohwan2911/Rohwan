import React from 'react';
import {
  LayoutDashboard,
  FilePlus2,
  FileSpreadsheet,
  FileSignature,
  Calculator,
  FileCheck2,
  FolderOpen,
  Users,
  Package,
  Ship,
  Receipt,
  FileCode2,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  LogOut,
  Search,
  Sprout,
} from 'lucide-react';
import type { RoleType, SysUser, ViewId } from '../types';
import { translateDepartment } from '../utils/calculations';

interface NavGroup {
  title: string;
  items: Array<{
    id: ViewId;
    label: string;
    icon: React.FC<{ className?: string }>;
    roles: RoleType[];
  }>;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Khu vực chung',
    items: [{ id: 'dashboard', label: 'Trang tổng quan', icon: LayoutDashboard, roles: ['SALES', 'XNK', 'ADMIN'] }],
  },
  {
    title: 'Phòng Kinh doanh',
    items: [
      { id: 'sales-inquiry', label: 'Danh sách tính giá', icon: FilePlus2, roles: ['SALES', 'ADMIN'] },
      { id: 'sales-quotation', label: 'Quản lý Báo giá', icon: FileSpreadsheet, roles: ['SALES', 'ADMIN'] },
      { id: 'sales-contracts', label: 'Hợp đồng chờ ký', icon: FileSignature, roles: ['SALES', 'ADMIN'] },
    ],
  },
  {
    title: 'XNK & Logistics',
    items: [
      { id: 'xnk-pricing', label: 'Bảng tính giá', icon: Calculator, roles: ['XNK', 'ADMIN'] },
      { id: 'xnk-contract', label: 'Hợp đồng Ngoại thương', icon: FileCheck2, roles: ['XNK', 'ADMIN'] },
      { id: 'xnk-documents', label: 'Tạo Booking', icon: FolderOpen, roles: ['XNK', 'ADMIN'] },
    ],
  },
  {
    title: 'DANH MỤC',
    items: [
      { id: 'sales-customers', label: 'Danh sách Khách hàng', icon: Users, roles: ['SALES', 'XNK', 'ADMIN'] },
      { id: 'master-products', label: 'Danh mục Sản phẩm', icon: Package, roles: ['SALES', 'XNK', 'ADMIN'] },
      { id: 'xnk-shipping', label: 'Lịch tàu & Cước vận chuyển', icon: Ship, roles: ['XNK', 'ADMIN'] },
      { id: 'xnk-rates', label: 'Bảng giá Phụ phí', icon: Receipt, roles: ['XNK', 'ADMIN'] },
      { id: 'admin-templates', label: 'Quản lý Phôi mẫu', icon: FileCode2, roles: ['XNK', 'ADMIN'] },
    ],
  },
  {
    title: 'Quản trị hệ thống',
    items: [{ id: 'admin-users', label: 'Tài khoản & Phân quyền', icon: ShieldCheck, roles: ['ADMIN'] }],
  },
];

const VIEW_TITLES: Record<ViewId, string> = {
  dashboard: 'Trang tổng quan Điều hành Xuất khẩu',
  'sales-inquiry': 'Danh sách Yêu cầu Tính giá (Inquiry & RFQ)',
  'sales-quotation': 'Quản lý Báo giá Khách hàng',
  'sales-contracts': 'Hợp đồng Chờ Ký & Xác nhận Khách',
  'sales-customers': 'Danh sách Khách hàng Quốc tế',
  'xnk-pricing': 'Bảng Tính giá XNK · FCL/LCL & Incoterms 2020',
  'xnk-contract': 'Quản lý Hợp đồng Ngoại thương',
  'xnk-documents': 'Quản lý Tạo Booking & Đặt chỗ Vận tải',
  'xnk-shipping': 'Lịch tàu & Cước vận chuyển Đường biển',
  'xnk-rates': 'Bảng giá Phụ phí, Bao bì, Bảo hiểm & Container',
  'master-products': 'Danh mục Sản phẩm Nông sản Xuất khẩu',
  'admin-templates': 'Quản lý Phôi mẫu Chứng từ',
  'admin-users': 'Tài khoản & Phân quyền Nhân sự',
};

interface SidebarProps {
  currentUser: SysUser;
  role: RoleType;
  activeView: ViewId;
  collapsed: boolean;
  pendingQuickLogCount: number;
  pendingQuotationCount: number;
  pendingPricingCount: number;
  pendingSignCount: number;
  onToggleCollapse: () => void;
  onNavigate: (view: ViewId) => void;
}

export const COMPANY_LOGO_URL =
  'https://cqxchzwksyfwguzavqbz.supabase.co/storage/v1/object/public/images/logo-icon.png';

export const Sidebar: React.FC<SidebarProps> = ({
  currentUser,
  role,
  activeView,
  collapsed,
  pendingQuickLogCount,
  pendingQuotationCount,
  pendingPricingCount,
  pendingSignCount,
  onToggleCollapse,
  onNavigate,
}) => {
  const [logoError, setLogoError] = React.useState(false);
  const navRef = React.useRef<HTMLElement | null>(null);
  const itemRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = React.useState<{ top: number; height: number; visible: boolean }>({
    top: 0,
    height: 38,
    visible: false,
  });

  const updatePill = React.useCallback(() => {
    const navEl = navRef.current;
    const btnEl = itemRefs.current[activeView];
    if (!navEl || !btnEl) {
      setPill((p) => (p.visible ? { ...p, visible: false } : p));
      return;
    }
    const navRect = navEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    const top = btnRect.top - navRect.top + navEl.scrollTop;
    const height = btnRect.height || 38;
    setPill({ top, height, visible: true });
  }, [activeView]);

  React.useLayoutEffect(() => {
    updatePill();
    // Re-sync after group-title max-height transition settles during collapse/expand
    const t1 = window.setTimeout(updatePill, 180);
    const t2 = window.setTimeout(updatePill, 420);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeView, collapsed, role, updatePill]);

  React.useEffect(() => {
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [updatePill]);

  const flatVisibleItems = NAV_GROUPS.flatMap((g) =>
    g.items.filter((it) => role === 'ADMIN' || it.roles.includes(role))
  );

  const getBadgeCount = (id: ViewId) =>
    id === 'sales-inquiry'
      ? pendingQuickLogCount
      : id === 'sales-quotation'
      ? pendingQuotationCount
      : id === 'xnk-pricing'
      ? pendingPricingCount
      : id === 'sales-contracts'
      ? pendingSignCount
      : 0;

  const initials = (currentUser.full_name || 'NS')
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  let staggerIndex = 0;

  return (
    <>
      <aside className={`app-sidebar flex flex-col overflow-hidden shrink-0 select-none ${collapsed ? 'is-collapsed' : ''}`}>
        {/* Brand header — fixed left axis for logo */}
        <div className="logo shrink-0 border-b border-[#186635]/80 flex items-center justify-between gap-2 pl-[15px] pr-2.5 py-2.5 h-[58px]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-full bg-white/95 border border-emerald-200/40 p-1 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
              {!logoError ? (
                <img
                  src={COMPANY_LOGO_URL}
                  alt="GREEN AGRI-EXPORTS"
                  onError={() => setLogoError(true)}
                  className="w-full h-full rounded-full object-contain"
                />
              ) : (
                <Sprout className="w-5 h-5 text-[#0f4a33]" />
              )}
            </div>
            <div
              className="sidebar-fluid-label min-w-0 flex-1 overflow-hidden"
              style={{ '--stagger-i': 0 } as React.CSSProperties}
            >
              <div className="text-[11px] font-extrabold text-[#fff5d6] tracking-normal whitespace-nowrap">
                GREEN AGRI-EXPORTS
              </div>
              <div className="text-[10px] text-emerald-200/80 whitespace-nowrap">Nông Sản Xanh · ERP</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Thu gọn thành thanh Dock phía dưới"
            className="p-1.5 rounded-xl text-[#f4d98a] hover:bg-white/10 active:scale-[0.97] shrink-0 cursor-pointer transition-all duration-200"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation list — scrollbar-none keeps icon column dead-straight */}
        <nav
          ref={navRef}
          className="scrollbar-none relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-[11px] py-2 space-y-2.5"
        >
          {/* Fluid sliding active indicator pill */}
          <span
            aria-hidden="true"
            className="nav-active-pill"
            style={{
              transform: `translate3d(0, ${pill.top}px, 0)`,
              height: `${pill.height}px`,
              opacity: pill.visible ? 1 : 0,
            }}
          />

          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((it) => role === 'ADMIN' || it.roles.includes(role));
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.title}>
                <div className="sidebar-group-title px-[14px] mb-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-200/80 whitespace-nowrap">
                  {group.title}
                </div>
                <div className="space-y-1">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeView === item.id;
                    const myStagger = ++staggerIndex;
                    const badgeCount = getBadgeCount(item.id);

                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          itemRefs.current[item.id] = el;
                        }}
                        type="button"
                        title={item.label}
                        onClick={() => onNavigate(item.id)}
                        className={`nav-item ${active ? 'is-active' : ''}`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span
                          className="sidebar-fluid-label flex-1 whitespace-nowrap overflow-hidden text-ellipsis"
                          style={{ '--stagger-i': myStagger } as React.CSSProperties}
                        >
                          {item.label}
                        </span>
                        {badgeCount > 0 && (
                          <em
                            className="not-italic sidebar-fluid-label px-1.5 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[10px] font-extrabold leading-none shrink-0"
                            style={{ '--stagger-i': myStagger } as React.CSSProperties}
                          >
                            {badgeCount}
                          </em>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Footer user — fixed left axis for avatar */}
        <div
          className="me shrink-0 border-t border-[#186635]/80 bg-[#07281c]/70 flex items-center gap-2.5 pl-[17px] pr-3 py-2.5 overflow-hidden"
          title={`${currentUser.full_name} · ${translateDepartment(currentUser.department)}`}
        >
          <div className="w-8 h-8 rounded-full bg-[#16977f] border border-[#f4d98a] text-[#fff5d6] text-xs font-extrabold flex items-center justify-center shrink-0">
            {initials || 'NS'}
          </div>
          <div
            className="sidebar-fluid-label min-w-0 flex-1 leading-tight overflow-hidden"
            style={{ '--stagger-i': staggerIndex + 1 } as React.CSSProperties}
          >
            <div className="text-xs font-bold text-[#fff5d6] whitespace-nowrap truncate">{currentUser.full_name}</div>
            <div className="text-[10px] text-[#f4d98a] font-semibold whitespace-nowrap truncate">
              {translateDepartment(currentUser.department)} · {currentUser.role || 'Staff'}
            </div>
          </div>
        </div>
      </aside>

      {/* macOS-style Floating Bottom Dock (shown when collapsed) */}
      <div
        role="navigation"
        aria-label="Thanh điều hướng nhanh"
        className={`floating-bottom-dock select-none ${collapsed ? 'is-visible' : ''}`}
      >
        {/* Brand emblem */}
        <div className="w-8 h-8 rounded-full bg-white/95 border border-emerald-200/40 p-1 flex items-center justify-center shrink-0 shadow-sm mr-1">
          {!logoError ? (
            <img
              src={COMPANY_LOGO_URL}
              alt="GREEN AGRI-EXPORTS"
              onError={() => setLogoError(true)}
              className="w-full h-full rounded-full object-contain"
            />
          ) : (
            <Sprout className="w-4 h-4 text-[#0f4a33]" />
          )}
        </div>

        <span aria-hidden="true" className="w-px h-6 bg-emerald-200/20 mx-0.5 shrink-0" />

        {/* Horizontal Dock icons (borderless when inactive, magnify + tooltip on hover) */}
        {flatVisibleItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          const badgeCount = getBadgeCount(item.id);

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-label={item.label}
              className={`dock-item ${active ? 'is-active' : ''}`}
            >
              <Icon className="w-[18px] h-[18px]" />
              {badgeCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#f4d98a] text-[#07281c] text-[9.5px] font-extrabold leading-none flex items-center justify-center shadow">
                  {badgeCount}
                </span>
              )}
              <span className="dock-tooltip">{item.label}</span>
            </button>
          );
        })}

        <span aria-hidden="true" className="w-px h-6 bg-emerald-200/20 mx-0.5 shrink-0" />

        {/* Expand back to left Sidebar button */}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Mở rộng lại thành Sidebar"
          className="dock-item text-[#f4d98a]"
        >
          <PanelLeftOpen className="w-[18px] h-[18px]" />
          <span className="dock-tooltip">Mở rộng Sidebar</span>
        </button>
      </div>
    </>
  );
};

interface HeaderProps {
  currentUser: SysUser;
  activeView: ViewId;
  quickSearch: string;
  lastSyncedAt: string;
  isSyncing: boolean;
  onQuickSearchChange: (val: string) => void;
  onManualRefresh: () => void;
  onLogout: () => void;
}

export const TopHeader: React.FC<HeaderProps> = ({
  currentUser,
  activeView,
  quickSearch,
  lastSyncedAt,
  isSyncing,
  onQuickSearchChange,
  onManualRefresh,
  onLogout,
}) => {
  return (
    <header className="sticky top-0 z-30 sticky-header-bar px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center gap-3 min-w-0">
        <div className="whitespace-nowrap">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#07281c]">
            GREEN AGRI-EXPORTS · Hệ thống Xuất khẩu
          </div>
          <h2 className="text-sm sm:text-base font-extrabold text-[#07281c] truncate leading-tight">
            {VIEW_TITLES[activeView]}
          </h2>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative w-52 sm:w-60">
          <Search className="w-3.5 h-3.5 text-[#0f4a33] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={quickSearch}
            onChange={(e) => onQuickSearchChange(e.target.value)}
            placeholder="Tìm nhanh mã đơn, HĐ, khách..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-full border border-white/85 bg-white/80 backdrop-blur-md text-[#07281c] placeholder-[#1e4231]/65 shadow-[0_6px_16px_-8px_rgba(7,40,28,0.18)] focus:bg-white focus:border-[#0f4a33] outline-none transition-all duration-200"
          />
        </div>

        <button
          type="button"
          onClick={onManualRefresh}
          disabled={isSyncing}
          className="px-3 py-1.5 rounded-full bg-[#0f4a33] hover:bg-[#07281c] hover:-translate-y-0.5 text-[#fff5d6] border border-emerald-200/30 shadow-[0_8px_18px_-8px_rgba(7,40,28,0.4)] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all duration-200"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>{lastSyncedAt ? `Đồng bộ ${lastSyncedAt}` : 'Làm mới'}</span>
        </button>

        <div className="flex items-center gap-2 bg-[#0f4a33]/92 text-[#fff5d6] border border-emerald-200/25 rounded-full pl-3 pr-1.5 py-1 whitespace-nowrap shadow-[0_8px_18px_-8px_rgba(7,40,28,0.38)]">
          <div className="text-right leading-tight">
            <div className="text-xs font-bold">{currentUser.full_name}</div>
            <div className="text-[10px] text-[#f4d98a] font-semibold">
              {translateDepartment(currentUser.department)} · {currentUser.role || 'Staff'}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Đăng xuất"
            className="p-1.5 rounded-lg bg-[#07281c]/50 hover:bg-[#8c3b3b] text-[#fff5d6] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
