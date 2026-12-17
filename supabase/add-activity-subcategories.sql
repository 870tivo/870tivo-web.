-- ============================================================================
-- Script: supabase/add-activity-subcategories.sql
-- Propósito:
--   1. Crear tabla catálogo `public.activity_categories` para categorías
--      específicas vinculadas a cada tipo de actividad principal.
--   2. Agregar columna `specific_category` a `public.activities` sin alterar
--      ni eliminar actividades existentes.
--   3. Configurar políticas RLS (lectura pública, escritura service_role).
--   4. Insertar semillas iniciales idempotentes para los 4 tipos de actividad.
-- ============================================================================

-- 1. Tabla catálogo de categorías específicas por tipo de actividad
CREATE TABLE IF NOT EXISTS public.activity_categories (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_type  text NOT NULL CHECK (activity_type IN ('ciclos-cine', 'club-lectura', 'talleres', 'encuentros')),
  name           text NOT NULL,
  slug           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT activity_categories_type_slug_unique UNIQUE (activity_type, slug)
);

CREATE INDEX IF NOT EXISTS activity_categories_type_name_idx
  ON public.activity_categories (activity_type, name);

-- 2. Row Level Security en public.activity_categories
ALTER TABLE public.activity_categories ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'activity_categories'
      AND policyname = 'public_read_activity_categories'
  ) THEN
    CREATE POLICY public_read_activity_categories
      ON public.activity_categories FOR SELECT
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'activity_categories'
      AND policyname = 'service_role_full_access_activity_categories'
  ) THEN
    CREATE POLICY service_role_full_access_activity_categories
      ON public.activity_categories FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END;
$$;

-- 3. Columna `specific_category` en `public.activities` (idempotente, sin tocar registros existentes)
ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS specific_category text;

CREATE INDEX IF NOT EXISTS activities_category_specific_idx
  ON public.activities (category, specific_category);

-- 4. Semillas iniciales idempotentes por tipo de actividad
INSERT INTO public.activity_categories (activity_type, name, slug)
VALUES
  -- Ciclos de cine
  ('ciclos-cine', 'Cine clásico', 'cine-clasico'),
  ('ciclos-cine', 'Cine de autor', 'cine-de-autor'),
  ('ciclos-cine', 'Cine colombiano', 'cine-colombiano'),
  ('ciclos-cine', 'Documental', 'documental'),
  ('ciclos-cine', 'Cine experimental', 'cine-experimental'),

  -- Club de lectura
  ('club-lectura', 'Literatura latinoamericana', 'literatura-latinoamericana'),
  ('club-lectura', 'Literatura femenina', 'literatura-femenina'),
  ('club-lectura', 'Poesía', 'poesia'),
  ('club-lectura', 'Ensayo y crítica', 'ensayo-y-critica'),
  ('club-lectura', 'Narrativa contemporánea', 'narrativa-contemporanea'),

  -- Talleres
  ('talleres', 'Escritura creativa', 'escritura-creativa'),
  ('talleres', 'Artes gráficas', 'artes-graficas'),
  ('talleres', 'Fotografía', 'fotografia'),
  ('talleres', 'Cine y audiovisual', 'cine-y-audiovisual'),
  ('talleres', 'Edición independiente', 'edicion-independiente'),

  -- Encuentros
  ('encuentros', 'Conversatorio', 'conversatorio'),
  ('encuentros', 'Feria independiente', 'feria-independiente'),
  ('encuentros', 'Música en vivo', 'musica-en-vivo'),
  ('encuentros', 'Micrófono abierto', 'microfono-abierto'),
  ('encuentros', 'Lanzamiento editorial', 'lanzamiento-editorial')
ON CONFLICT (activity_type, slug) DO NOTHING;

-- 5. Recargar caché de esquema de PostgREST
NOTIFY pgrst, 'reload schema';

