import React from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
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

export const NAV_SPRING = {
  type: 'spring' as const,
  stiffness: 240,
  damping: 26,
  mass: 0.9,
};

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

  return (
    <LayoutGroup id="rohwan-nav-morph">
      {!collapsed ? (
        <motion.aside
          key="sidebar-expanded"
          layoutId="main-navigation-container"
          transition={NAV_SPRING}
          style={{ borderRadius: 22 }}
          className="nav-glass-shell fixed left-[10px] top-[10px] bottom-[10px] w-[248px] z-50 flex flex-col overflow-hidden select-none"
        >
          {/* Brand Header */}
          <div className="shrink-0 border-b border-[#186635]/80 flex items-center justify-between gap-2 pl-[15px] pr-2.5 py-2.5 h-[58px]">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <motion.div
                layoutId="nav-brand-logo"
                transition={NAV_SPRING}
                className="w-9 h-9 rounded-full bg-white/95 border border-emerald-200/40 p-1 flex items-center justify-center shrink-0 shadow-sm overflow-hidden"
              >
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
              </motion.div>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key="brand-text"
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.24, delay: 0.08 }}
                  className="min-w-0 flex-1 overflow-hidden"
                >
                  <div className="text-[11px] font-extrabold text-[#fff5d6] tracking-normal whitespace-nowrap">
                    GREEN AGRI-EXPORTS
                  </div>
                  <div className="text-[10px] text-emerald-200/80 whitespace-nowrap">Nông Sản Xanh · ERP</div>
                </motion.div>
              </AnimatePresence>
            </div>
            <motion.button
              layoutId="nav-toggle-btn"
              transition={NAV_SPRING}
              type="button"
              onClick={onToggleCollapse}
              title="Thu gọn thành thanh Dock phía dưới"
              className="p-1.5 rounded-xl text-[#f4d98a] hover:bg-white/10 active:scale-[0.95] shrink-0 cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </motion.button>
          </div>

          {/* Navigation List (scrollbar hidden so icons align strictly straight) */}
          <nav className="scrollbar-none relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-[11px] py-2 space-y-2.5">
            {NAV_GROUPS.map((group) => {
              const visibleItems = group.items.filter((it) => role === 'ADMIN' || it.roles.includes(role));
              if (visibleItems.length === 0) return null;
              return (
                <div key={group.title}>
                  <motion.div
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.2, delay: 0.06 }}
                    className="px-[14px] mb-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-200/80 whitespace-nowrap"
                  >
                    {group.title}
                  </motion.div>
                  <div className="space-y-1">
                    {visibleItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeView === item.id;
                      const badgeCount = getBadgeCount(item.id);

                      return (
                        <motion.button
                          key={item.id}
                          layoutId={`nav-item-${item.id}`}
                          transition={NAV_SPRING}
                          type="button"
                          title={item.label}
                          onClick={() => onNavigate(item.id)}
                          className={`relative z-10 flex items-center gap-[11px] w-full h-[38px] pl-[14px] pr-[11px] rounded-[13px] text-[12.5px] font-semibold whitespace-nowrap overflow-hidden cursor-pointer text-left transition-colors ${
                            active
                              ? 'text-[#fff5d6]'
                              : 'text-emerald-50/90 hover:text-[#fff5d6] hover:bg-white/[0.08]'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="nav-active-pill"
                              transition={NAV_SPRING}
                              aria-hidden="true"
                              className="absolute inset-0 -z-10 rounded-[13px] bg-gradient-to-br from-[#16977f]/95 to-[#2f7d3e]/95 border border-[#f4d98a]/60 shadow-[0_1px_0_rgba(255,255,255,0.26)_inset,0_8px_18px_-6px_rgba(7,40,28,0.58)]"
                            />
                          )}
                          <motion.span layout="position" transition={NAV_SPRING} className="shrink-0 flex items-center justify-center">
                            <Icon className="w-4 h-4" />
                          </motion.span>
                          <motion.span
                            initial={{ opacity: 0, x: -8 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -6, transition: { duration: 0.14 } }}
                            transition={{ duration: 0.22, delay: 0.08 }}
                            className="flex-1 whitespace-nowrap overflow-hidden text-ellipsis"
                          >
                            {item.label}
                          </motion.span>
                          {badgeCount > 0 && (
                            <motion.em
                              initial={{ opacity: 0, scale: 0.8 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, transition: { duration: 0.12 } }}
                              className="not-italic px-1.5 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[10px] font-extrabold leading-none shrink-0"
                            >
                              {badgeCount}
                            </motion.em>
                          )}
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          {/* Footer User */}
          <div
            className="shrink-0 border-t border-[#186635]/80 bg-[#07281c]/65 flex items-center gap-2.5 pl-[17px] pr-3 py-2.5 overflow-hidden"
            title={`${currentUser.full_name} · ${translateDepartment(currentUser.department)}`}
          >
            <div className="w-8 h-8 rounded-full bg-[#16977f] border border-[#f4d98a] text-[#fff5d6] text-xs font-extrabold flex items-center justify-center shrink-0">
              {initials || 'NS'}
            </div>
            <motion.div
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={{ duration: 0.22, delay: 0.08 }}
              className="min-w-0 flex-1 leading-tight overflow-hidden"
            >
              <div className="text-xs font-bold text-[#fff5d6] whitespace-nowrap truncate">{currentUser.full_name}</div>
              <div className="text-[10px] text-[#f4d98a] font-semibold whitespace-nowrap truncate">
                {translateDepartment(currentUser.department)} · {currentUser.role || 'Staff'}
              </div>
            </motion.div>
          </div>
        </motion.aside>
      ) : (
        <motion.nav
          key="sidebar-dock"
          layoutId="main-navigation-container"
          transition={NAV_SPRING}
          style={{ borderRadius: 9999 }}
          role="navigation"
          aria-label="Thanh điều hướng nhanh"
          className="nav-dock-shell fixed bottom-[18px] left-0 right-0 mx-auto w-fit max-w-[calc(100vw-24px)] z-50 flex flex-row items-center gap-1 px-2.5 py-[7px] overflow-visible select-none"
        >
          {/* Brand Logo */}
          <motion.div
            layoutId="nav-brand-logo"
            transition={NAV_SPRING}
            className="w-8 h-8 rounded-full bg-white/95 border border-emerald-200/40 p-1 flex items-center justify-center shrink-0 shadow-sm mr-0.5"
          >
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
          </motion.div>

          <span aria-hidden="true" className="w-px h-6 bg-emerald-200/20 mx-0.5 shrink-0" />

          {/* Horizontal Morphing Icons */}
          {flatVisibleItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            const badgeCount = getBadgeCount(item.id);

            return (
              <motion.button
                key={item.id}
                layoutId={`nav-item-${item.id}`}
                transition={NAV_SPRING}
                whileHover={{ scale: 1.15, y: -4 }}
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-label={item.label}
                className={`dock-item relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                  active ? 'text-[#fff5d6]' : 'text-emerald-50/90 hover:text-[#fff5d6] hover:bg-white/10'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active-pill"
                    transition={NAV_SPRING}
                    aria-hidden="true"
                    className="absolute inset-0 -z-10 rounded-full bg-gradient-to-br from-[#16977f] to-[#2f7d3e] border border-[#f4d98a]/65 shadow-[0_1px_0_rgba(255,255,255,0.3)_inset,0_8px_18px_-4px_rgba(22,151,127,0.65)]"
                  />
                )}
                <motion.span layout="position" transition={NAV_SPRING} className="flex items-center justify-center">
                  <Icon className="w-[18px] h-[18px]" />
                </motion.span>
                {badgeCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#f4d98a] text-[#07281c] text-[9.5px] font-extrabold leading-none flex items-center justify-center shadow">
                    {badgeCount}
                  </span>
                )}
                <span className="dock-tooltip">{item.label}</span>
              </motion.button>
            );
          })}

          <span aria-hidden="true" className="w-px h-6 bg-emerald-200/20 mx-0.5 shrink-0" />

          {/* Expand back to Left Sidebar */}
          <motion.button
            layoutId="nav-toggle-btn"
            transition={NAV_SPRING}
            whileHover={{ scale: 1.12, y: -3 }}
            whileTap={{ scale: 0.95 }}
            type="button"
            onClick={onToggleCollapse}
            aria-label="Mở rộng lại thành Sidebar"
            className="dock-item relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-[#f4d98a] hover:bg-white/12 cursor-pointer"
          >
            <PanelLeftOpen className="w-[18px] h-[18px]" />
            <span className="dock-tooltip">Mở rộng Sidebar</span>
          </motion.button>
        </motion.nav>
      )}
    </LayoutGroup>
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
