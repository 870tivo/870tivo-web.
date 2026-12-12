import { isValidYouTubeVideoId } from './videoEmbed';

let pageLoadBound = false;

/**
 * Inicializa fachadas ligeras de YouTube ([data-youtube-lite="true"]) dentro de un contenedor.
 * Al hacer clic, revalida el ID de video y reemplaza la fachada usando únicamente DOM APIs.
 */
export function initYouTubeLiteEmbeds(root: ParentNode = document): void {
  const containers = root.querySelectorAll<HTMLElement>('[data-youtube-lite="true"]');

  containers.forEach((container) => {
    if (container.dataset.youtubeLiteReady === 'true') return;

    const initialVideoId = (container.dataset.videoId || '').trim();
    if (!isValidYouTubeVideoId(initialVideoId)) return;

    container.dataset.youtubeLiteReady = 'true';

    container.addEventListener(
      'click',
      () => {
        const videoId = (container.dataset.videoId || '').trim();
        if (!isValidYouTubeVideoId(videoId)) return;

        const iframe = document.createElement('iframe');
        iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`;
        iframe.title = 'Reproductor de video de YouTube';
        iframe.allow =
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        iframe.allowFullscreen = true;
        iframe.className = 'youtube-lite-iframe';

        container.classList.add('is-activated');
        container.replaceChildren(iframe);
      },
      { once: true }
    );
  });
}

/**
 * Activa fachadas YouTube Lite en carga inicial y navegaciones `astro:page-load`
 * sin duplicar listeners globales.
 */
export function setupYouTubeLiteEmbeds(): void {
  if (typeof document === 'undefined') return;

  initYouTubeLiteEmbeds(document);

  if (!pageLoadBound) {
    pageLoadBound = true;
    document.addEventListener('astro:page-load', () => {
      initYouTubeLiteEmbeds(document);
    });
  }
}

