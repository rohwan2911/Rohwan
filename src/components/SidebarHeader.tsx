import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
  RefreshCw,
  LogOut,
  Search,
  Sprout,
  Menu,
  X,
} from 'lucide-react';
import type { RoleType, SysUser, ViewId } from '../types';
import { formatRoleLabel, translateDepartment } from '../utils/calculations';

export const NAV_SPRING = {
  type: 'spring' as const,
  stiffness: 250,
  damping: 26,
  mass: 0.9,
};

export const MAIN_TRANSITION = {
  duration: 0.45,
  ease: [0.22, 1, 0.36, 1] as const,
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
  'xnk-documents': 'Quản lý Booking & Đặt chỗ',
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
  pendingContractCount: number;
  pendingBookingCount: number;
  pendingUsersCount: number;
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
  pendingContractCount,
  pendingBookingCount,
  pendingUsersCount,
  onToggleCollapse,
  onNavigate,
}) => {
  const [logoError, setLogoError] = React.useState(false);

  // Viewport tracking for exact pixel morph coordinates (no CSS calc/transform distortion)
  const [viewport, setViewport] = React.useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  React.useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 3-stage symmetrical center-arc morphing state machine
  type MorphPhase =
    | 'sidebar'        // Resting left vertical sidebar
    | 'sidebar-fade'   // 0-100ms: fade out sidebar content, keep only logo
    | 'droplet-left'   // 64x64 emerald droplet at vertical center of left edge
    | 'droplet-center' // 64x64 emerald droplet passing right through screen center
    | 'droplet-bottom' // 64x64 emerald droplet at bottom-center
    | 'dock-fade'      // 0-100ms: fade out dock icons before shrinking to droplet
    | 'dock';          // Resting horizontal bottom dock (56px high)

  const [phase, setPhase] = React.useState<MorphPhase>(() => (collapsed ? 'dock' : 'sidebar'));
  const prevCollapsedRef = React.useRef<boolean>(collapsed);
  const timersRef = React.useRef<number[]>([]);

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  React.useEffect(() => {
    if (prevCollapsedRef.current === collapsed) return;
    prevCollapsedRef.current = collapsed;
    clearTimers();

    if (collapsed) {
      // Collapse: sidebar -> fade -> droplet-left -> droplet-center -> droplet-bottom -> dock
      setPhase('sidebar-fade');
      timersRef.current.push(
        window.setTimeout(() => setPhase('droplet-left'), 100),
        window.setTimeout(() => setPhase('droplet-center'), 320),
        window.setTimeout(() => setPhase('droplet-bottom'), 540),
        window.setTimeout(() => setPhase('dock'), 790)
      );
    } else {
      // Exact reverse expand: dock -> dock-fade -> droplet-bottom -> droplet-center -> droplet-left -> sidebar
      setPhase('dock-fade');
      timersRef.current.push(
        window.setTimeout(() => setPhase('droplet-bottom'), 100),
        window.setTimeout(() => setPhase('droplet-center'), 320),
        window.setTimeout(() => setPhase('droplet-left'), 540),
        window.setTimeout(() => setPhase('sidebar'), 790)
      );
    }

    return clearTimers;
  }, [collapsed]);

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
      : id === 'xnk-contract'
      ? pendingContractCount
      : id === 'xnk-documents'
      ? pendingBookingCount
      : id === 'admin-users'
      ? pendingUsersCount
      : 0;

  const initials = (currentUser.full_name || 'NS')
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  // Exact numeric coordinates for each morph phase
  const sidebarW = 248;
  const sidebarH = Math.max(320, viewport.h - 20);
  const dropletSize = 64;
  const dockH = 56;
  const visibleGroups = React.useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        title: g.title,
        items: g.items.filter((it) => role === 'ADMIN' || it.roles.includes(role)),
      })).filter((g) => g.items.length > 0),
    [role]
  );
  const groupDividerCount = Math.max(0, visibleGroups.length - 1);
  const itemCount = flatVisibleItems.length;
  // Exact pixel sum for smooth droplet -> dock landing:
  // protruding logo (44 - 10 = 34) + gap(4) + divider(13) + gap(4)
  // + N icons (N*44 - 4) + group dividers (1px + mx-1 + gap) + pr-3.5(14) + borders/safety(8)
  const rawDockW = 34 + 4 + 13 + 4 + Math.max(0, itemCount * 44 - 4) + groupDividerCount * 17 + 14 + 8;
  const dockW = Math.min(rawDockW, Math.round(viewport.w * 0.95));
  const dockLeft = Math.round((viewport.w - dockW) / 2);
  const dockTop = viewport.h - 20 - dockH;
  const dropletLeftX = 16;
  const dropletLeftTop = Math.round(viewport.h / 2 - dropletSize / 2);
  const dropletCenterX = Math.round(viewport.w / 2 - dropletSize / 2);
  const dropletCenterTop = Math.round(viewport.h / 2 - dropletSize / 2);
  const dropletBottomLeft = dropletCenterX;
  const dropletBottomTop = viewport.h - 20 - dropletSize;

  const targetBox = (() => {
    switch (phase) {
      case 'sidebar':
      case 'sidebar-fade':
        return {
          left: 10,
          top: 10,
          width: sidebarW,
          height: sidebarH,
          borderRadius: 22,
          scaleX: 1,
          scaleY: 1,
        };
      case 'droplet-left':
        // Symmetrical vertical-center pivot on the left edge (never shoots up to top: 0)
        return {
          left: dropletLeftX,
          top: dropletLeftTop,
          width: dropletSize,
          height: dropletSize,
          borderRadius: 9999,
          scaleX: 0.96,
          scaleY: 1.05,
        };
      case 'droplet-center':
        // Passing smoothly through the exact center of the screen
        return {
          left: dropletCenterX,
          top: dropletCenterTop,
          width: dropletSize,
          height: dropletSize,
          borderRadius: 9999,
          scaleX: 1.06,
          scaleY: 0.94,
        };
      case 'droplet-bottom':
        // Landing cleanly above bottom-center before expanding into Dock
        return {
          left: dropletBottomLeft,
          top: dropletBottomTop,
          width: dropletSize,
          height: dropletSize,
          borderRadius: 9999,
          scaleX: 0.95,
          scaleY: 1.05,
        };
      case 'dock':
      case 'dock-fade':
        return {
          left: dockLeft,
          top: dockTop,
          width: dockW,
          height: dockH,
          borderRadius: 9999,
          scaleX: 1,
          scaleY: 1,
        };
    }
  })();

  const isDropletPhase = phase === 'droplet-left' || phase === 'droplet-center' || phase === 'droplet-bottom';
  const showSidebarContent = phase === 'sidebar';
  const showDockContent = phase === 'dock';
  const showCenteredDropletLogo =
    phase === 'sidebar-fade' ||
    phase === 'droplet-left' ||
    phase === 'droplet-center' ||
    phase === 'droplet-bottom' ||
    phase === 'dock-fade';

  // Symmetrical curved arc trajectory: identical spring & easing in both directions
  const shellTransition = isDropletPhase
    ? {
        left: { duration: 0.34, ease: [0.42, 0, 0.58, 1] as const },
        top: { duration: 0.34, ease: [0.22, 1, 0.36, 1] as const },
        width: NAV_SPRING,
        height: NAV_SPRING,
        borderRadius: NAV_SPRING,
        scaleX: NAV_SPRING,
        scaleY: NAV_SPRING,
      }
    : NAV_SPRING;

  return (
    <motion.aside
      initial={false}
      animate={targetBox}
      transition={shellTransition}
      role="navigation"
      aria-label="Thanh điều hướng chính"
      className={`fixed z-50 select-none ${
        showDockContent
          ? 'hidden md:flex overflow-visible bg-transparent border-0 shadow-none items-center justify-center'
          : 'hidden md:block overflow-hidden'
      } ${
        isDropletPhase
          ? 'bg-[#0d3b29]/80 backdrop-blur-xl border border-emerald-300/40 shadow-[0_8px_32px_rgba(16,185,129,0.28)]'
          : showDockContent
          ? ''
          : 'nav-glass-shell'
      }`}
      style={{
        transition: 'background-color 280ms ease, border-color 280ms ease, box-shadow 280ms ease',
      }}
    >
      {/* Centered Liquid Droplet Logo (visible during fade & droplet travel phases) */}
      <AnimatePresence>
        {showCenteredDropletLogo && (
          <motion.div
            key="droplet-logo"
            initial={{ opacity: 0, scale: 0.78 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.1 } }}
            transition={{ duration: 0.18 }}
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
          >
            <div className="w-9 h-9 rounded-full bg-white/95 border border-emerald-200/50 p-1 flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.35)]">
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
          </motion.div>
        )}
      </AnimatePresence>

      {/* EXPANDED SIDEBAR CONTENT (mounts/fades cleanly without ever stretching) */}
      <AnimatePresence>
        {showSidebarContent && (
          <motion.div
            key="sidebar-content"
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.24, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="w-[248px] h-full flex flex-col overflow-hidden"
          >
            {/* Brand Header */}
            <div className="shrink-0 border-b border-[#186635]/80 flex items-center justify-between gap-2 pl-[15px] pr-2.5 py-2.5 h-[58px]">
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
                <div className="min-w-0 flex-1 overflow-hidden">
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
                className="p-1.5 rounded-xl text-[#f4d98a] hover:bg-white/10 active:scale-[0.95] shrink-0 cursor-pointer transition-colors"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            {/* Navigation List (scrollbar-none keeps icon column straight) */}
            <nav className="scrollbar-none relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-[11px] py-2 space-y-2.5">
              {NAV_GROUPS.map((group) => {
                const visibleItems = group.items.filter((it) => role === 'ADMIN' || it.roles.includes(role));
                if (visibleItems.length === 0) return null;
                return (
                  <div key={group.title}>
                    <div className="px-[14px] mb-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-200/80 whitespace-nowrap">
                      {group.title}
                    </div>
                    <div className="space-y-1">
                      {visibleItems.map((item) => {
                        const Icon = item.icon;
                        const active = activeView === item.id;
                        const badgeCount = getBadgeCount(item.id);

                        return (
                          <button
                            key={item.id}
                            type="button"
                            title={item.label}
                            onClick={() => onNavigate(item.id)}
                            className={`relative z-10 flex items-center gap-[11px] w-full h-[38px] pl-[14px] pr-[11px] rounded-[13px] text-[12.5px] font-semibold whitespace-nowrap overflow-hidden cursor-pointer text-left active:scale-[0.98] transition-colors ${
                              active
                                ? 'text-[#fff5d6]'
                                : 'text-emerald-50/90 hover:text-[#fff5d6] hover:bg-white/[0.08]'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="sidebar-active-pill"
                                transition={NAV_SPRING}
                                aria-hidden="true"
                                className="absolute inset-0 -z-10 rounded-[13px] bg-gradient-to-br from-[#16977f]/95 to-[#2f7d3e]/95 border border-[#f4d98a]/60 shadow-[0_1px_0_rgba(255,255,255,0.26)_inset,0_8px_18px_-6px_rgba(7,40,28,0.58)]"
                              />
                            )}
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="flex-1 whitespace-nowrap overflow-hidden text-ellipsis">
                              {item.label}
                            </span>
                            {badgeCount > 0 && (
                              <em className="not-italic px-1.5 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[10px] font-extrabold leading-none shrink-0">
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

            {/* Footer User */}
            <div
              className="shrink-0 border-t border-[#186635]/80 bg-[#07281c]/65 flex items-center gap-2.5 pl-[17px] pr-3 py-2.5 overflow-hidden"
              title={`${currentUser.full_name} · ${translateDepartment(currentUser.department)}`}
            >
              <div className="w-8 h-8 rounded-full bg-[#16977f] border border-[#f4d98a] text-[#fff5d6] text-xs font-extrabold flex items-center justify-center shrink-0">
                {initials || 'NS'}
              </div>
              <div className="min-w-0 flex-1 leading-tight overflow-hidden">
                <div className="text-xs font-bold text-[#fff5d6] whitespace-nowrap truncate">{currentUser.full_name}</div>
                <div className="text-[10px] text-[#f4d98a] font-semibold whitespace-nowrap truncate">
                  {translateDepartment(currentUser.department)} · {formatRoleLabel(currentUser.role) || 'Nhân viên'}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* FLOATING HORIZONTAL DOCK CONTENT (ripple reveal left -> right after droplet lands) */}
      <AnimatePresence>
        {showDockContent && (
          <motion.div
            key="dock-content"
            variants={{
              hidden: { opacity: 0 },
              visible: {
                opacity: 1,
                transition: { staggerChildren: 0.025, delayChildren: 0.03 },
              },
              exit: { opacity: 0, transition: { duration: 0.1 } },
            }}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="nav-dock-shell rounded-full w-fit max-w-[95vw] h-[56px] flex flex-row items-center gap-1 pl-0 pr-3.5 overflow-visible"
          >
            {/* Left-protruding clickable Company Logo -> expands back to Sidebar */}
            <motion.button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Mở rộng Sidebar"
              variants={{
                hidden: { opacity: 0, scale: 0.85, y: 4 },
                visible: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 320, damping: 24 } },
              }}
              className="dock-item relative -ml-2.5 w-11 h-11 rounded-full bg-white/95 border-2 border-emerald-200/70 hover:border-emerald-300 p-1 flex items-center justify-center shrink-0 shadow-[0_6px_18px_-4px_rgba(7,40,28,0.45)] hover:shadow-[0_0_16px_rgba(110,231,183,0.45)] hover:scale-105 active:scale-95 transition-transform duration-200 cursor-pointer"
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
              <span className="dock-tooltip">Mở rộng Sidebar</span>
            </motion.button>

            <span aria-hidden="true" className="w-[1px] h-6 bg-emerald-300/20 mx-1.5 shrink-0" />

            {/* Horizontal Dock Icons grouped with subtle vertical dividers */}
            {visibleGroups.map((group, groupIdx) => (
              <React.Fragment key={group.title}>
                {groupIdx > 0 && (
                  <span
                    aria-hidden="true"
                    className="w-px h-5 bg-emerald-300/25 shrink-0 mx-1"
                  />
                )}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  const badgeCount = getBadgeCount(item.id);

                  return (
                    <motion.button
                      key={item.id}
                      variants={{
                        hidden: { opacity: 0, scale: 0.85, y: 4 },
                        visible: { opacity: 1, scale: 1, y: 0, transition: { type: 'spring', stiffness: 320, damping: 24 } },
                      }}
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      aria-label={item.label}
                      className={`dock-item relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-transform duration-200 hover:scale-[1.15] hover:-translate-y-1 active:scale-95 ${
                        active ? 'text-[#fff5d6]' : 'text-emerald-50/90 hover:text-[#fff5d6] hover:bg-white/10'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="dock-active-pill"
                          transition={NAV_SPRING}
                          aria-hidden="true"
                          className="absolute inset-0 -z-10 rounded-full bg-gradient-to-br from-[#16977f] to-[#2f7d3e] border border-[#f4d98a]/65 shadow-[0_1px_0_rgba(255,255,255,0.3)_inset,0_8px_18px_-4px_rgba(22,151,127,0.65)]"
                        />
                      )}
                      <Icon className="w-[18px] h-[18px]" />
                      {badgeCount > 0 && (
                        <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#f4d98a] text-[#07281c] text-[9.5px] font-extrabold leading-none flex items-center justify-center shadow">
                          {badgeCount}
                        </span>
                      )}
                      <span className="dock-tooltip">{item.label}</span>
                    </motion.button>
                  );
                })}
              </React.Fragment>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.aside>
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
    <header className="hidden md:flex sticky top-0 z-30 sticky-header-bar px-4 py-2 flex-wrap items-center justify-between gap-2.5">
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
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-full border border-white/85 bg-white/85 text-[#07281c] placeholder-[#1e4231]/65 shadow-[0_6px_16px_-8px_rgba(7,40,28,0.18)] focus:bg-white focus:border-[#0f4a33] outline-none transition-colors duration-150"
          />
        </div>

        <button
          type="button"
          onClick={onManualRefresh}
          disabled={isSyncing}
          className="px-3 py-1.5 rounded-full bg-[#0f4a33] hover:bg-[#07281c] hover:-translate-y-0.5 text-[#fff5d6] border border-emerald-200/30 shadow-[0_8px_18px_-8px_rgba(7,40,28,0.4)] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-transform duration-150"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>{lastSyncedAt ? `Đồng bộ ${lastSyncedAt}` : 'Làm mới'}</span>
        </button>

        <div className="flex items-center gap-2 bg-[#0f4a33]/92 text-[#fff5d6] border border-emerald-200/25 rounded-full pl-3 pr-1.5 py-1 whitespace-nowrap shadow-[0_8px_18px_-8px_rgba(7,40,28,0.38)]">
          <div className="text-right leading-tight">
            <div className="text-xs font-bold">{currentUser.full_name}</div>
            <div className="text-[10px] text-[#f4d98a] font-semibold">
              {translateDepartment(currentUser.department)} · {formatRoleLabel(currentUser.role) || 'Nhân viên'}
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

interface MobileHeaderProps {
  currentUser: SysUser;
  isSyncing: boolean;
  onOpenMenu: () => void;
  onManualRefresh: () => void;
  onLogout: () => void;
}

export const MobileHeader: React.FC<MobileHeaderProps> = ({
  currentUser,
  isSyncing,
  onOpenMenu,
  onManualRefresh,
  onLogout,
}) => {
  const [logoError, setLogoError] = React.useState(false);
  return (
    <header className="md:hidden sticky top-0 z-30 bg-[#07281c]/95 backdrop-blur-md border-b border-emerald-200/20 text-[#fff5d6] mobile-safe-top">
      <div className="h-12 px-2.5 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="Mở menu điều hướng"
            className="w-8 h-8 rounded-lg bg-white/10 active:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4 text-[#f4d98a]" />
          </button>
          <div className="w-8 h-8 rounded-full bg-white p-0.5 flex items-center justify-center shrink-0 shadow overflow-hidden">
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
          <span className="text-xs font-extrabold tracking-wide text-[#fff5d6] whitespace-nowrap">
            <span className="sm:hidden">GREEN AGRI</span>
            <span className="hidden sm:inline">GREEN AGRI-EXPORTS</span>
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onManualRefresh}
            disabled={isSyncing}
            aria-label="Đồng bộ dữ liệu"
            className="w-8 h-8 rounded-full bg-white/10 active:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#f4d98a] ${isSyncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Đăng xuất"
            title={`${currentUser.full_name} — Đăng xuất`}
            className="w-8 h-8 rounded-full bg-[#8c3b3b]/90 active:bg-[#732e2e] flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 text-white" />
          </button>
        </div>
      </div>
    </header>
  );
};

interface MobileDrawerProps {
  open: boolean;
  currentUser: SysUser;
  role: RoleType;
  activeView: ViewId;
  pendingQuickLogCount: number;
  pendingQuotationCount: number;
  pendingPricingCount: number;
  pendingSignCount: number;
  pendingContractCount: number;
  pendingBookingCount: number;
  pendingUsersCount: number;
  onClose: () => void;
  onNavigate: (view: ViewId) => void;
  onLogout: () => void;
}

export const MobileDrawer: React.FC<MobileDrawerProps> = ({
  open,
  currentUser,
  role,
  activeView,
  pendingQuickLogCount,
  pendingQuotationCount,
  pendingPricingCount,
  pendingSignCount,
  pendingContractCount,
  pendingBookingCount,
  pendingUsersCount,
  onClose,
  onNavigate,
  onLogout,
}) => {
  const [logoError, setLogoError] = React.useState(false);

  const getBadgeCount = (id: ViewId): number => {
    if (id === 'sales-inquiry') return pendingQuickLogCount;
    if (id === 'sales-quotation') return pendingQuotationCount;
    if (id === 'xnk-pricing') return pendingPricingCount;
    if (id === 'sales-contracts') return pendingSignCount;
    if (id === 'xnk-contract') return pendingContractCount;
    if (id === 'xnk-documents') return pendingBookingCount;
    if (id === 'admin-users') return pendingUsersCount;
    return 0;
  };

  const initials = currentUser.full_name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  return (
    <AnimatePresence>
      {open && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/55"
          />
          <motion.aside
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            className="relative z-10 w-[82vw] max-w-[300px] h-[100dvh] bg-[#07281c]/95 backdrop-blur-xl border-r border-emerald-200/20 flex flex-col text-[#fff5d6] shadow-2xl mobile-safe-top mobile-safe-bottom"
          >
            <div className="px-4 py-3 border-b border-[#186635]/80 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-white p-0.5 flex items-center justify-center shrink-0 overflow-hidden">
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
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#fff5d6] truncate">GREEN AGRI-EXPORTS</div>
                  <div className="text-[10px] text-emerald-200/80">Nông Sản Xanh · ERP</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng menu"
                className="w-9 h-9 rounded-xl bg-white/10 active:bg-white/20 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5 text-[#f4d98a]" />
              </button>
            </div>

            <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 space-y-3">
              {NAV_GROUPS.map((group) => {
                const visibleItems = group.items.filter((it) => role === 'ADMIN' || it.roles.includes(role));
                if (visibleItems.length === 0) return null;
                return (
                  <div key={group.title}>
                    <div className="px-3 mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-200/80">
                      {group.title}
                    </div>
                    <div className="space-y-1">
                      {visibleItems.map((item) => {
                        const Icon = item.icon;
                        const active = activeView === item.id;
                        const badgeCount = getBadgeCount(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              onNavigate(item.id);
                              onClose();
                            }}
                            className={`flex items-center gap-3 w-full min-h-[44px] px-3 rounded-xl text-sm font-semibold text-left cursor-pointer transition-colors ${
                              active
                                ? 'bg-gradient-to-r from-[#16977f] to-[#2f7d3e] text-[#fff5d6] border border-[#f4d98a]/60'
                                : 'text-emerald-50/90 hover:bg-white/10 active:bg-white/15'
                            }`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="flex-1 truncate">{item.label}</span>
                            {badgeCount > 0 && (
                              <em className="not-italic px-2 py-0.5 rounded-full bg-[#f4d98a] text-[#07281c] text-[11px] font-extrabold leading-none shrink-0">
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

            <div className="px-4 py-3 border-t border-[#186635]/80 bg-[#051d14] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#16977f] border border-[#f4d98a] text-[#fff5d6] text-xs font-extrabold flex items-center justify-center shrink-0">
                  {initials || 'NS'}
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="text-xs font-bold text-[#fff5d6] truncate">{currentUser.full_name}</div>
                  <div className="text-[10px] text-[#f4d98a] font-semibold truncate">
                    {translateDepartment(currentUser.department)} · {formatRoleLabel(currentUser.role) || 'Nhân viên'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                aria-label="Đăng xuất"
                className="px-3 min-h-[36px] rounded-lg bg-[#8c3b3b] text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Thoát</span>
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};

