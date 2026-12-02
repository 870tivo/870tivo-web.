/**
 * Inicializa carruseles de imágenes ([data-carousel="true"]) dentro de un contenedor dado.
 * Agrega botones Anterior/Siguiente, indicadores (dots), contador y soporte de teclado/scroll-snap.
 */
export function initPostCarousels(root: ParentNode = document): void {
  const carousels = root.querySelectorAll<HTMLElement>('[data-carousel="true"]');

  carousels.forEach((carousel) => {
    if (carousel.dataset.carouselReady === 'true') return;
    const track = carousel.querySelector<HTMLElement>('.post-carousel-track');
    if (!track) return;
    const trackEl = track;

    const slides = Array.from(track.querySelectorAll<HTMLElement>('.post-carousel-slide'));
    if (slides.length === 0) return;

    carousel.dataset.carouselReady = 'true';
    carousel.setAttribute('tabindex', '0');
    carousel.setAttribute('role', 'region');
    carousel.setAttribute('aria-roledescription', 'carrusel');
    carousel.setAttribute('aria-label', 'Galería de imágenes del artículo');

    // Envolver el track en un viewport relativo si no existe aún
    let viewport = carousel.querySelector<HTMLElement>('.post-carousel-viewport');
    if (!viewport) {
      viewport = document.createElement('div');
      viewport.className = 'post-carousel-viewport';
      track.parentNode?.insertBefore(viewport, track);
      viewport.appendChild(track);
    }

    if (slides.length === 1) {
      return;
    }

    let currentIndex = 0;

    // Botón Anterior
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'post-carousel-btn post-carousel-btn--prev';
    prevBtn.setAttribute('aria-label', 'Imagen anterior');
    prevBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>';

    // Botón Siguiente
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'post-carousel-btn post-carousel-btn--next';
    nextBtn.setAttribute('aria-label', 'Imagen siguiente');
    nextBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>';

    viewport.appendChild(prevBtn);
    viewport.appendChild(nextBtn);

    // Barra inferior: indicadores y contador
    const footer = document.createElement('div');
    footer.className = 'post-carousel-footer';

    const dotsWrap = document.createElement('div');
    dotsWrap.className = 'post-carousel-dots';
    dotsWrap.setAttribute('role', 'tablist');
    dotsWrap.setAttribute('aria-label', 'Indicadores de diapositivas');

    const dots: HTMLButtonElement[] = slides.map((_, idx) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `post-carousel-dot${idx === 0 ? ' is-active' : ''}`;
      dot.setAttribute('aria-label', `Ir a la imagen ${idx + 1} de ${slides.length}`);
      dot.setAttribute('aria-selected', idx === 0 ? 'true' : 'false');
      dot.addEventListener('click', () => goToSlide(idx));
      dotsWrap.appendChild(dot);
      return dot;
    });

    const counter = document.createElement('span');
    counter.className = 'post-carousel-counter';
    counter.textContent = `1 / ${slides.length}`;

    footer.appendChild(dotsWrap);
    footer.appendChild(counter);
    carousel.appendChild(footer);

    function updateUI(index: number) {
      currentIndex = Math.max(0, Math.min(slides.length - 1, index));
      dots.forEach((d, idx) => {
        const active = idx === currentIndex;
        d.classList.toggle('is-active', active);
        d.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      counter.textContent = `${currentIndex + 1} / ${slides.length}`;
      prevBtn.disabled = currentIndex === 0;
      nextBtn.disabled = currentIndex === slides.length - 1;
    }

    function goToSlide(index: number) {
      const clamped = Math.max(0, Math.min(slides.length - 1, index));
      const targetSlide = slides[clamped];
      if (!targetSlide) return;
      trackEl.scrollTo({
        left: targetSlide.offsetLeft,
        behavior: 'smooth',
      });
      updateUI(clamped);
    }

    prevBtn.addEventListener('click', () => goToSlide(currentIndex - 1));
    nextBtn.addEventListener('click', () => goToSlide(currentIndex + 1));

    carousel.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToSlide(currentIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToSlide(currentIndex + 1);
      }
    });

    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    trackEl.addEventListener(
      'scroll',
      () => {
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          const width = trackEl.clientWidth || 1;
          const idx = Math.round(trackEl.scrollLeft / width);
          updateUI(idx);
        }, 60);
      },
      { passive: true }
    );

    updateUI(0);
  });
}

