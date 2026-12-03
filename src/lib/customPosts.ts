import { posts as defaultPosts, type BlogPost } from './posts';

/**
 * Helpers puros en memoria (sin lectura/escritura en archivos JSON locales).
 * La fuente de verdad para artículos del Blog es `public.posts` en Supabase.
 */

export function getCustomPosts(): BlogPost[] {
  return [];
}

export function getAllMergedPosts(): BlogPost[] {
  return [...defaultPosts];
}

export function calculateReadingTime(text: string): string {
  const words = text ? text.trim().split(/\s+/).filter(Boolean).length : 0;
  const minutes = Math.max(1, Math.ceil(words / 180));
  return `${minutes} MIN DE LECTURA`;
}
