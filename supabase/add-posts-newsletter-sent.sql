-- ============================================================================
-- Migración: Control de envío de newsletter en public.posts
-- Propósito: Evitar reenvíos duplicados de correo a suscriptores cuando se
--            edita o republica un artículo que ya fue notificado previamente.
-- ============================================================================

ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS newsletter_sent_at timestamptz NULL;

-- Marcar los artículos ya publicados existentes para no reenviarles correo
-- retroactivamente al editar o volver a guardar.
UPDATE public.posts
SET newsletter_sent_at = NOW()
WHERE status = 'publicado'
  AND newsletter_sent_at IS NULL;

