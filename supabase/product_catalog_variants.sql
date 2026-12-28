-- Additive migration for product_catalog primary-packaging SKU variants
-- Safe to re-run (IF NOT EXISTS). Does NOT drop or modify existing columns/rows.

ALTER TABLE public.product_catalog
  ADD COLUMN IF NOT EXISTS base_sku text,
  ADD COLUMN IF NOT EXISTS pack_code text,
  ADD COLUMN IF NOT EXISTS pack_name_vie text,
  ADD COLUMN IF NOT EXISTS pack_name_eng text,
  ADD COLUMN IF NOT EXISTS ref_price_usd_kg numeric,
  ADD COLUMN IF NOT EXISTS is_default_variant boolean DEFAULT true;

-- Backfill existing base SKU rows safely
UPDATE public.product_catalog
SET
  base_sku = COALESCE(NULLIF(TRIM(base_sku), ''), sku_code),
  is_default_variant = COALESCE(is_default_variant, true)
WHERE base_sku IS NULL OR TRIM(base_sku) = '' OR is_default_variant IS NULL;

CREATE INDEX IF NOT EXISTS idx_product_catalog_base_sku
  ON public.product_catalog (base_sku);
