-- Consolidated Supabase setup (migrations 0000..0014 + storage bucket)
INSERT INTO storage.buckets (id, name, public) VALUES ('product-photos', 'product-photos', false) ON CONFLICT (id) DO NOTHING;

-- === 0000_roles_and_sellers.sql ===
CREATE TYPE public.app_role AS ENUM ('admin', 'vendedor');

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  role public.app_role NOT NULL,
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own roles" ON public.user_roles FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;

CREATE TABLE public.sellers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  nome text NOT NULL,
  email text NOT NULL,
  whatsapp text NOT NULL,
  slug text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  product_rows integer[] NOT NULL DEFAULT '{}',
  rates text NOT NULL DEFAULT '1:3.2,6:7.8,10:10.5,12:12.5',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sellers TO authenticated;
GRANT ALL ON public.sellers TO service_role;
ALTER TABLE public.sellers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manages sellers" ON public.sellers FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "seller reads own" ON public.sellers FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.assign_admin_on_signup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF lower(NEW.email) = 'kevinnikolas417@gmail.com' THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'admin') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_admin AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.assign_admin_on_signup();

INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin' FROM auth.users WHERE lower(email) = 'kevinnikolas417@gmail.com'
ON CONFLICT DO NOTHING;

-- === 0001_quotes_and_min_prices.sql ===
CREATE TABLE public.product_min_prices (
  product_row integer PRIMARY KEY,
  min_price numeric NOT NULL CHECK (min_price >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_min_prices TO authenticated;
GRANT ALL ON public.product_min_prices TO service_role;
ALTER TABLE public.product_min_prices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manages min prices" ON public.product_min_prices FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "authenticated reads min prices" ON public.product_min_prices FOR SELECT TO authenticated USING (true);

CREATE TABLE public.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  seller_id uuid NOT NULL REFERENCES public.sellers(id) ON DELETE CASCADE,
  cliente_nome text NOT NULL,
  cliente_whatsapp text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  observacoes text NOT NULL DEFAULT '',
  validade date NOT NULL,
  status text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado','aceito')),
  rates text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotes TO authenticated;
GRANT ALL ON public.quotes TO service_role;
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "seller reads own quotes" ON public.quotes FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "seller creates own quotes" ON public.quotes FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "seller updates own quotes" ON public.quotes FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "seller deletes own quotes" ON public.quotes FOR DELETE TO authenticated USING (user_id = auth.uid());
CREATE POLICY "admin manages quotes" ON public.quotes FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- === 0002_promissory_installments.sql ===
CREATE TABLE public.promissory_installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_row integer NOT NULL,
  numero integer NOT NULL,
  vencimento date NOT NULL,
  valor numeric NOT NULL,
  data_pagamento date,
  valor_pago numeric,
  forma_pagamento text NOT NULL DEFAULT '',
  periodicidade text NOT NULL DEFAULT 'mensal',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_row, numero)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.promissory_installments TO authenticated;
GRANT ALL ON public.promissory_installments TO service_role;
ALTER TABLE public.promissory_installments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manages installments" ON public.promissory_installments FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE INDEX ON public.promissory_installments (client_row);

-- === 0003_product_photos_policies.sql ===
CREATE POLICY "Public read product photos" ON storage.objects FOR SELECT USING (bucket_id = 'product-photos');
CREATE POLICY "Admins upload product photos" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'product-photos' AND public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins delete product photos" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'product-photos' AND public.has_role(auth.uid(), 'admin'));

-- === 0004_products_table.sql ===
CREATE SEQUENCE IF NOT EXISTS public.products_row_seq START 2;
CREATE TABLE public.products (
  "row" integer PRIMARY KEY DEFAULT nextval('public.products_row_seq'),
  modelo text NOT NULL,
  variacao text NOT NULL DEFAULT '',
  custo numeric NOT NULL DEFAULT 0,
  venda numeric NOT NULL DEFAULT 0,
  estoque integer NOT NULL DEFAULT 0,
  foto text NOT NULL DEFAULT '',
  lucro_tipo text NOT NULL DEFAULT 'fixo',
  lucro numeric NOT NULL DEFAULT 0,
  categoria text NOT NULL DEFAULT '',
  categoria_pai text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER SEQUENCE public.products_row_seq OWNED BY public.products."row";
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT ALL ON public.products TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.products_row_seq TO authenticated, service_role;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manages products" ON public.products FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Public read product photos" ON storage.objects;
CREATE POLICY "Admins read product photos" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'product-photos' AND public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins update product photos" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'product-photos' AND public.has_role(auth.uid(), 'admin'));

-- === 0005_image_library.sql ===
CREATE TABLE public.image_library (
  key text PRIMARY KEY,
  foto text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.image_library TO authenticated;
GRANT ALL ON public.image_library TO service_role;
ALTER TABLE public.image_library ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manages image library" ON public.image_library FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- === 0006_create_category_order.sql ===
CREATE TABLE public.category_order (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo TEXT NOT NULL CHECK (tipo IN ('pai', 'sub')),
  nome TEXT NOT NULL,
  posicao INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tipo, nome)
);
GRANT SELECT ON public.category_order TO anon;
GRANT SELECT ON public.category_order TO authenticated;
GRANT ALL ON public.category_order TO service_role;
ALTER TABLE public.category_order ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Qualquer um pode ler a ordem das categorias" ON public.category_order FOR SELECT TO anon, authenticated USING (true);

-- === 0007_banners_and_featured.sql ===
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS destaque boolean NOT NULL DEFAULT false;
CREATE TABLE public.banners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  imagem_url text NOT NULL DEFAULT '',
  titulo text NOT NULL DEFAULT '',
  subtitulo text NOT NULL DEFAULT '',
  link_tipo text NOT NULL DEFAULT 'nenhum' CHECK (link_tipo IN ('categoria','produto','url','nenhum')),
  link_valor text NOT NULL DEFAULT '',
  ordem integer NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  inicio timestamptz,
  fim timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.banners TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.banners TO authenticated;
GRANT ALL ON public.banners TO service_role;
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
CREATE POLICY "public reads active banners" ON public.banners FOR SELECT TO anon, authenticated USING (ativo AND (inicio IS NULL OR inicio <= now()) AND (fim IS NULL OR fim >= now()));
CREATE POLICY "admin manages banners" ON public.banners FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin'::app_role)) WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

-- === 0008_seller_banners.sql ===
ALTER TABLE public.banners ADD COLUMN IF NOT EXISTS vendedor_id uuid REFERENCES public.sellers(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS banners_vendedor_idx ON public.banners(vendedor_id, ordem);
ALTER TABLE public.sellers ADD COLUMN IF NOT EXISTS banner_modo text NOT NULL DEFAULT 'padrao' CHECK (banner_modo IN ('padrao','proprios'));
DROP POLICY IF EXISTS "public reads active banners" ON public.banners;
REVOKE SELECT ON public.banners FROM anon;

-- === 0009_price_radar.sql ===
CREATE TABLE public.radar_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  estrategia text NOT NULL DEFAULT 'mediana',
  delta_menor numeric NOT NULL DEFAULT 50,
  lucro_min numeric NOT NULL DEFAULT 500,
  imposto numeric NOT NULL DEFAULT 1.5,
  frete numeric NOT NULL DEFAULT 20,
  folga numeric NOT NULL DEFAULT 5,
  limite int NOT NULL DEFAULT 20,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.radar_settings (id) VALUES (1);
CREATE TABLE public.radar_results (
  product_row int PRIMARY KEY,
  consulta text NOT NULL DEFAULT '',
  ofertas jsonb NOT NULL DEFAULT '[]',
  analyzed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.radar_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_row int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  menor numeric, mediana numeric, n int NOT NULL DEFAULT 0, meu_preco numeric NOT NULL DEFAULT 0
);
CREATE INDEX radar_snapshots_row_idx ON public.radar_snapshots(product_row, created_at);
CREATE TABLE public.radar_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  consultas int NOT NULL DEFAULT 1
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.radar_settings, public.radar_results, public.radar_snapshots, public.radar_usage TO authenticated;
GRANT ALL ON public.radar_settings, public.radar_results, public.radar_snapshots, public.radar_usage TO service_role;
ALTER TABLE public.radar_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.radar_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin radar settings" ON public.radar_settings FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admin radar results" ON public.radar_results FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admin radar snapshots" ON public.radar_snapshots FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "admin radar usage" ON public.radar_usage FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- === 0010_product_variants.sql ===
CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id integer NOT NULL REFERENCES public.products("row") ON DELETE CASCADE,
  cor text NOT NULL DEFAULT 'Ãšnica',
  cor_hex text NOT NULL DEFAULT '#d1d5db',
  custo numeric NOT NULL DEFAULT 0,
  lucro numeric NOT NULL DEFAULT 0,
  preco_venda numeric NOT NULL DEFAULT 0,
  imagem_url text,
  disponivel boolean NOT NULL DEFAULT true,
  ordem integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_variants_product_idx ON public.product_variants(product_id, ordem);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_variants TO authenticated;
GRANT ALL ON public.product_variants TO service_role;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manages variants" ON public.product_variants FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role)) WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));
INSERT INTO public.product_variants (product_id, cor, custo, lucro, preco_venda, disponivel, ordem)
SELECT p."row", COALESCE(NULLIF(trim(c.cor), ''), 'Ãšnica'), p.custo, p.lucro, p.venda, p.estoque > 0, (c.ord - 1)::int
FROM public.products p
CROSS JOIN LATERAL (
  SELECT x AS cor, ord FROM unnest(CASE WHEN trim(p.variacao) = '' THEN ARRAY['Ãšnica'] ELSE regexp_split_to_array(p.variacao, '\s*[,;/]\s*') END) WITH ORDINALITY AS t(x, ord)
  WHERE trim(x) <> '' OR trim(p.variacao) = ''
) c;

-- === 0011_quote_entrada.sql ===
ALTER TABLE public.quotes ADD COLUMN entrada numeric(12,2) NOT NULL DEFAULT 0 CHECK (entrada >= 0);
COMMENT ON COLUMN public.quotes.entrada IS 'Valor de entrada pago pelo cliente; abatido do total para saldo/parcelas';

-- === 0012_seller_categories.sql ===
ALTER TABLE public.sellers ADD COLUMN categorias text[] NOT NULL DEFAULT '{}'::text[];
COMMENT ON COLUMN public.sellers.categorias IS 'Parent categories visible to the seller; empty = all';

-- === 0013_product_recognition.sql ===
-- Product recognition, supplier aliases, canonical keys and price history.
-- Admin-only RLS on all new tables so sellers and public pages never see costs or supplier aliases.

CREATE OR REPLACE FUNCTION public.normalize_product_text(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            lower(
              translate(
                coalesce(input, ''),
                'Ã¡Ã Ã¢Ã£Ã¤Ã©Ã¨ÃªÃ«Ã­Ã¬Ã®Ã¯Ã³Ã²Ã´ÃµÃ¶ÃºÃ¹Ã»Ã¼Ã§Ã±ÃÃ€Ã‚ÃƒÃ„Ã‰ÃˆÃŠÃ‹ÃÃŒÃŽÃÃ“Ã’Ã”Ã•Ã–ÃšÃ™Ã›ÃœÃ‡Ã‘',
                'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'
              )
            ),
            '\be[\s\-]+sim\b',
            'esim',
            'g'
          ),
          '(\d+)\s*(gb|tb|mm|hz|w)\b',
          '\1\2',
          'g'
        ),
        '[^a-z0-9]+',
        ' ',
        'g'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS canonical_key text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS previous_custo numeric,
  ADD COLUMN IF NOT EXISTS previous_venda numeric,
  ADD COLUMN IF NOT EXISTS last_import_at timestamptz;

CREATE OR REPLACE FUNCTION public.sync_product_canonical_key()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.canonical_key := public.normalize_product_text(
    concat_ws(' ', NEW.modelo, NULLIF(trim(NEW.variacao), ''))
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_sync_canonical_key ON public.products;
CREATE TRIGGER products_sync_canonical_key
  BEFORE INSERT OR UPDATE OF modelo, variacao ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_product_canonical_key();

UPDATE public.products
SET canonical_key = public.normalize_product_text(
  concat_ws(' ', modelo, NULLIF(trim(variacao), ''))
)
WHERE canonical_key = '' OR canonical_key IS NULL;

CREATE INDEX IF NOT EXISTS products_canonical_key_idx
  ON public.products (canonical_key);

CREATE TABLE IF NOT EXISTS public.product_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_row integer NOT NULL REFERENCES public.products("row") ON DELETE CASCADE,
  alias_key text NOT NULL,
  raw_nome text NOT NULL DEFAULT '',
  raw_cores text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alias_key)
);

CREATE INDEX IF NOT EXISTS product_aliases_product_idx
  ON public.product_aliases (product_row);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_aliases TO authenticated;
GRANT ALL ON public.product_aliases TO service_role;
ALTER TABLE public.product_aliases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin manages product aliases" ON public.product_aliases;
CREATE POLICY "admin manages product aliases" ON public.product_aliases
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

-- Seed initial aliases from existing products so current catalog items are immediately recognized.
INSERT INTO public.product_aliases (product_row, alias_key, raw_nome, raw_cores)
SELECT
  p."row",
  public.normalize_product_text(concat_ws(' ', p.modelo, NULLIF(trim(p.variacao), ''))),
  p.modelo,
  p.variacao
FROM public.products p
WHERE public.normalize_product_text(concat_ws(' ', p.modelo, NULLIF(trim(p.variacao), ''))) <> ''
ON CONFLICT (alias_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.product_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_row integer NOT NULL REFERENCES public.products("row") ON DELETE CASCADE,
  custo_anterior numeric NOT NULL DEFAULT 0,
  custo_novo numeric NOT NULL DEFAULT 0,
  venda_anterior numeric NOT NULL DEFAULT 0,
  venda_novo numeric NOT NULL DEFAULT 0,
  origem text NOT NULL DEFAULT 'import',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_price_history_row_idx
  ON public.product_price_history (product_row, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_price_history TO authenticated;
GRANT ALL ON public.product_price_history TO service_role;
ALTER TABLE public.product_price_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin manages product price history" ON public.product_price_history;
CREATE POLICY "admin manages product price history" ON public.product_price_history
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));


-- === 0014_security_hardening.sql ===
-- Security hardening:
-- 1. Restrict product_min_prices SELECT policy to admins and active sellers (not any unassigned authenticated user).
-- 2. Lock search_path on product recognition helper functions (prevents search_path hijacking).
-- 3. Add explicit admin-only write RLS policy on category_order.

DROP POLICY IF EXISTS "authenticated reads min prices" ON public.product_min_prices;
CREATE POLICY "admin or active seller reads min prices" ON public.product_min_prices
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR EXISTS (
      SELECT 1 FROM public.sellers s
      WHERE s.user_id = auth.uid() AND s.active = true
    )
  );

ALTER FUNCTION public.normalize_product_text(text) SET search_path = public;
ALTER FUNCTION public.sync_product_canonical_key() SET search_path = public;

DROP POLICY IF EXISTS "admin manages category order" ON public.category_order;
CREATE POLICY "admin manages category order" ON public.category_order
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));




-- Grant admin role to existing user(s) created before setup
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin'::public.app_role FROM auth.users
ON CONFLICT (user_id, role) DO NOTHING;

