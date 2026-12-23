-- GREEN AGRI-EXPORTS — Batch 4 (P0/P1 API, Cross-Role RPC & Metadata RLS Hardening)
-- Applied on Supabase project cqxchzwksyfwguzavqbz

-- 1. Revoke direct EXECUTE on auth trigger function
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user_to_sys_users() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user_to_sys_users() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user_to_sys_users() FROM authenticated;

-- 2. Cross-role safe RPC: XNK/ADMIN updates inquiry_quotation after pricing
CREATE OR REPLACE FUNCTION public.xnk_update_inquiry_after_pricing(
  p_order_id text,
  p_status text,
  p_order_items text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_role text;
  v_count integer;
BEGIN
  v_role := (SELECT private.current_app_role());
  IF v_role NOT IN ('ADMIN', 'XNK') THEN
    RAISE EXCEPTION 'Không có quyền cập nhật trạng thái tính giá cho đơn hàng.';
  END IF;

  IF p_order_items IS NOT NULL THEN
    UPDATE public.inquiry_quotation
    SET inquiry_status = p_status, order_items = p_order_items
    WHERE order_id = p_order_id;
  ELSE
    UPDATE public.inquiry_quotation
    SET inquiry_status = p_status
    WHERE order_id = p_order_id;
  END IF;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.xnk_update_inquiry_after_pricing(text, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.xnk_update_inquiry_after_pricing(text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.xnk_update_inquiry_after_pricing(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.xnk_update_inquiry_after_pricing(text, text, text) TO service_role;

-- 3. Cross-role safe RPC: SALE/ADMIN updates ONLY selling incoterm & price on pricing_proposal
CREATE OR REPLACE FUNCTION public.sale_update_proposal_quote(
  p_order_id text,
  p_incoterm text DEFAULT NULL,
  p_final_selling_price text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_role text;
  v_count integer;
BEGIN
  v_role := (SELECT private.current_app_role());
  IF v_role NOT IN ('ADMIN', 'SALE') THEN
    RAISE EXCEPTION 'Không có quyền cập nhật báo giá trên đề xuất giá.';
  END IF;

  UPDATE public.pricing_proposal
  SET
    recommended_incoterm = COALESCE(NULLIF(trim(p_incoterm), ''), recommended_incoterm),
    final_selling_price = COALESCE(NULLIF(trim(p_final_selling_price), ''), final_selling_price)
  WHERE order_id = p_order_id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.sale_update_proposal_quote(text, text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sale_update_proposal_quote(text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.sale_update_proposal_quote(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sale_update_proposal_quote(text, text, text) TO service_role;

-- 4. Role-aware app_metadata reader: mask internal keys from SALE
CREATE OR REPLACE FUNCTION public.get_app_metadata_for_role()
RETURNS TABLE (
  namespace text,
  entity_id text,
  payload jsonb
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    m.namespace,
    m.entity_id,
    CASE
      WHEN m.namespace = 'proposal_extra_meta' AND (SELECT private.current_app_role()) = 'SALE' THEN
        m.payload
        - 'margin_pct'
        - 'min_margin_pct'
        - 'internal_cost_usd'
        - 'internal_profit_usd'
        - 'internal_cost'
        - 'internal_profit'
        - 'self_trucking'
        - 'fwd_quotes'
        - 'fwd_ocean'
        - 'fwd_trucking'
        - 'fwd_truck'
        - 'fwd_customs'
        - 'fwd_permits'
        - 'note'
        - 'calc_note'
        - 'goods_cost'
        - 'packing_cost'
      ELSE m.payload
    END AS payload
  FROM public.app_metadata m
  WHERE (SELECT private.current_app_role()) IN ('ADMIN', 'XNK', 'SALE');
$function$;

REVOKE EXECUTE ON FUNCTION public.get_app_metadata_for_role() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_app_metadata_for_role() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_app_metadata_for_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_metadata_for_role() TO service_role;

-- 5. Tighten direct RLS on app_metadata
DROP POLICY IF EXISTS app_metadata_active_roles ON public.app_metadata;
DROP POLICY IF EXISTS app_metadata_xnk_admin_all ON public.app_metadata;
DROP POLICY IF EXISTS app_metadata_sale_non_internal ON public.app_metadata;

CREATE POLICY app_metadata_xnk_admin_all
  ON public.app_metadata
  FOR ALL
  TO authenticated
  USING ((SELECT private.current_app_role()) = ANY (ARRAY['ADMIN'::text, 'XNK'::text]))
  WITH CHECK ((SELECT private.current_app_role()) = ANY (ARRAY['ADMIN'::text, 'XNK'::text]));

CREATE POLICY app_metadata_sale_non_internal
  ON public.app_metadata
  FOR ALL
  TO authenticated
  USING (
    (SELECT private.current_app_role()) = 'SALE'::text
    AND namespace <> 'proposal_extra_meta'::text
  )
  WITH CHECK (
    (SELECT private.current_app_role()) = 'SALE'::text
    AND namespace <> 'proposal_extra_meta'::text
  );
