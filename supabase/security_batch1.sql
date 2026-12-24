-- GREEN AGRI-EXPORTS — Batch 1 (P0 Security & Data Integrity)
-- Applied on Supabase project cqxchzwksyfwguzavqbz

-- 1. Enforce active status check in private.current_app_role()
CREATE OR REPLACE FUNCTION private.current_app_role()
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN upper(coalesce(role, '')) LIKE '%ADMIN%'
      OR upper(coalesce(department, '')) LIKE '%QUẢN LÝ%'
      OR upper(coalesce(department, '')) LIKE '%QUAN LY%' THEN 'ADMIN'
    WHEN upper(coalesce(role, '')) LIKE '%DOCS%'
      OR upper(coalesce(role, '')) LIKE '%XNK%'
      OR upper(coalesce(department, '')) LIKE '%XUẤT NHẬP KHẨU%'
      OR upper(coalesce(department, '')) LIKE '%XUAT NHAP KHAU%' THEN 'XNK'
    WHEN upper(coalesce(role, '')) LIKE '%SALE%'
      OR upper(coalesce(department, '')) LIKE '%KINH DOANH%' THEN 'SALE'
    ELSE ''
  END
  FROM public.sys_users
  WHERE id = (SELECT auth.uid())
    AND lower(coalesce(status, '')) = 'active'
  LIMIT 1;
$function$;

-- 2. Lock down self-registration trigger: never trust client raw_user_meta_data role/department/status
CREATE OR REPLACE FUNCTION public.handle_new_auth_user_to_sys_users()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.sys_users (
    id,
    employee_id,
    full_name,
    department,
    role,
    email,
    status
  )
  VALUES (
    NEW.id,
    'NV-' || upper(left(NEW.id::text, 6)),
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1)),
    'Kinh doanh',
    'Sale',
    lower(NEW.email),
    'PENDING'
  )
  ON CONFLICT (email) DO NOTHING;

  RETURN NEW;
END;
$function$;

-- 3. Allow exact Active-only resolve_login_email for pre-login lookup by name/employee_id
CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_email text;
  v_clean text := trim(coalesce(p_identifier, ''));
BEGIN
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;

  IF position('@' in v_clean) > 0 THEN
    RETURN lower(v_clean);
  END IF;

  SELECT email INTO v_email
  FROM public.sys_users
  WHERE lower(coalesce(status, '')) = 'active'
    AND (
      lower(trim(employee_id)) = lower(v_clean)
      OR lower(trim(full_name)) = lower(v_clean)
    )
  LIMIT 1;

  RETURN lower(v_email);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.resolve_login_email(text) TO anon;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(text) TO service_role;

-- 4. Mask internal cost columns from SALE via role-aware RPC + tighten pricing_proposal SELECT policy
CREATE OR REPLACE FUNCTION public.get_pricing_proposals_for_role()
RETURNS TABLE (
  order_id text,
  xnk_rep text,
  schedule_id text,
  container_type text,
  container_qty bigint,
  total_freight_local text,
  insurance_cost text,
  goods_cost text,
  recommended_incoterm text,
  final_selling_price text,
  booking_date text,
  booking_status text,
  packing_pallet_cost text,
  insurance_code text,
  total_cartons bigint,
  total_pallets bigint,
  pallet_fee text,
  total_gross_weight bigint,
  total_cbm text,
  proposed_incoterms text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    p.order_id,
    p.xnk_rep,
    p.schedule_id,
    p.container_type,
    p.container_qty,
    CASE WHEN (SELECT private.current_app_role()) IN ('ADMIN', 'XNK') THEN p.total_freight_local ELSE NULL END,
    CASE WHEN (SELECT private.current_app_role()) IN ('ADMIN', 'XNK') THEN p.insurance_cost ELSE NULL END,
    CASE WHEN (SELECT private.current_app_role()) IN ('ADMIN', 'XNK') THEN p.goods_cost ELSE NULL END,
    p.recommended_incoterm,
    p.final_selling_price,
    p.booking_date,
    p.booking_status,
    CASE WHEN (SELECT private.current_app_role()) IN ('ADMIN', 'XNK') THEN p.packing_pallet_cost ELSE NULL END,
    p.insurance_code,
    p.total_cartons,
    p.total_pallets,
    CASE WHEN (SELECT private.current_app_role()) IN ('ADMIN', 'XNK') THEN p.pallet_fee ELSE NULL END,
    p.total_gross_weight,
    p.total_cbm,
    p.proposed_incoterms
  FROM public.pricing_proposal p
  WHERE (SELECT private.current_app_role()) IN ('ADMIN', 'XNK', 'SALE');
$function$;

REVOKE EXECUTE ON FUNCTION public.get_pricing_proposals_for_role() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_pricing_proposals_for_role() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_pricing_proposals_for_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_pricing_proposals_for_role() TO service_role;

DROP POLICY IF EXISTS pricing_proposal_read_all ON public.pricing_proposal;
DROP POLICY IF EXISTS pricing_proposal_read_xnk_admin ON public.pricing_proposal;
CREATE POLICY pricing_proposal_read_xnk_admin
  ON public.pricing_proposal
  FOR SELECT
  TO authenticated
  USING ((SELECT private.current_app_role()) = ANY (ARRAY['ADMIN'::text, 'XNK'::text]));

-- 5. Normalize Vietnamese-formatted numerics in pricing_proposal
UPDATE public.pricing_proposal
SET
  total_cbm = '18.203',
  goods_cost = '34190.40',
  total_freight_local = '1865.00',
  insurance_cost = '116.61',
  final_selling_price = '42414.06'
WHERE order_id = 'ORD-2026-001';

UPDATE public.pricing_proposal
SET
  total_cbm = '20.873',
  goods_cost = '30441.60',
  total_freight_local = '1055.00',
  insurance_cost = '102.49',
  final_selling_price = '37279.28'
WHERE order_id = 'ORD-2026-009';
