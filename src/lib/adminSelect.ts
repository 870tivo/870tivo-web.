/**
 * Sistema reutilizable de desplegable editorial accesible (AdminSelect)
 * Reemplaza visualmente los <select data-admin-select> nativos conservando el elemento
 * original en el DOM para validación HTML, formDraftManager y scripts existentes.
 */

interface AdminSelectInstance {
  select: HTMLSelectElement;
  trigger: HTMLButtonElement;
  labelEl: HTMLSpanElement;
  menu: HTMLDivElement;
  observer: MutationObserver;
  isOpen: boolean;
  activeIndex: number;
  typeAheadBuffer: string;
  typeAheadTimer: number | null;
}

const instances = new WeakMap<HTMLSelectElement, AdminSelectInstance>();
let activeInstance: AdminSelectInstance | null = null;
let globalListenersAttached = false;
let idCounter = 0;

function isSelectDisabled(select: HTMLSelectElement): boolean {
  return Boolean(select.disabled);
}

function getOptionLabel(option: HTMLOptionElement | undefined): string {
  if (!option) return '';
  return (option.textContent || option.label || option.value || '').trim();
}

function getSelectedOption(select: HTMLSelectElement): HTMLOptionElement | undefined {
  if (select.selectedIndex >= 0 && select.options[select.selectedIndex]) {
    return select.options[select.selectedIndex];
  }
  return Array.from(select.options).find((opt) => opt.value === select.value) || select.options[0];
}

function syncTriggerVisual(inst: AdminSelectInstance): void {
  const selected = getSelectedOption(inst.select);
  const label = getOptionLabel(selected) || 'Seleccionar...';
  const isPlaceholder = !selected || selected.value === '';

  inst.labelEl.textContent = label;
  inst.trigger.classList.toggle('is-placeholder', isPlaceholder);
  inst.trigger.disabled = isSelectDisabled(inst.select);
  inst.trigger.setAttribute('aria-disabled', String(inst.trigger.disabled));
}

function renderMenuOptions(inst: AdminSelectInstance): void {
  const { select, menu } = inst;
  menu.innerHTML = '';

  const options = Array.from(select.options);
  if (options.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'admin-select-empty';
    emptyEl.textContent = 'Sin opciones disponibles';
    menu.appendChild(emptyEl);
    return;
  }

  options.forEach((opt, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.role = 'option';
    item.id = `${menu.id}-opt-${index}`;
    item.dataset.value = opt.value;
    item.dataset.index = String(index);
    item.disabled = opt.disabled;

    const isSelected = opt.value === select.value && select.selectedIndex === index;
    item.setAttribute('aria-selected', String(isSelected));
    item.className = 'admin-select-option';
    if (isSelected) item.classList.add('is-selected');
    if (opt.value === '') item.classList.add('is-placeholder-option');
    if (opt.disabled) item.classList.add('is-disabled');

    const textSpan = document.createElement('span');
    textSpan.className = 'admin-select-option-label';
    textSpan.textContent = getOptionLabel(opt);

    const checkSpan = document.createElement('span');
    checkSpan.className = 'admin-select-option-check';
    checkSpan.setAttribute('aria-hidden', 'true');
    if (isSelected) {
      checkSpan.innerHTML =
        '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" /></svg>';
    }

    item.appendChild(textSpan);
    item.appendChild(checkSpan);

    item.addEventListener('mouseenter', () => {
      if (!opt.disabled) {
        setActiveOptionIndex(inst, index, false);
      }
    });

    item.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (opt.disabled) return;
      selectOptionByIndex(inst, index);
    });

    menu.appendChild(item);
  });
}

function getEnabledIndices(select: HTMLSelectElement): number[] {
  const result: number[] = [];
  for (let i = 0; i < select.options.length; i++) {
    if (!select.options[i].disabled) {
      result.push(i);
    }
  }
  return result;
}

function setActiveOptionIndex(inst: AdminSelectInstance, index: number, scrollIntoView = true): void {
  const optionBtns = Array.from(inst.menu.querySelectorAll<HTMLButtonElement>('[role="option"]'));
  optionBtns.forEach((btn) => btn.classList.remove('is-active'));

  if (index < 0 || index >= optionBtns.length) {
    inst.activeIndex = -1;
    inst.menu.removeAttribute('aria-activedescendant');
    return;
  }

  const targetBtn = optionBtns[index];
  if (!targetBtn || targetBtn.disabled) return;

  inst.activeIndex = index;
  targetBtn.classList.add('is-active');
  inst.menu.setAttribute('aria-activedescendant', targetBtn.id);

  if (scrollIntoView) {
    targetBtn.scrollIntoView({ block: 'nearest' });
  }
}

function positionMenu(inst: AdminSelectInstance): void {
  const rect = inst.trigger.getBoundingClientRect();
  const viewportHeight = window.innerHeight;
  const viewportWidth = window.innerWidth;
  const gap = 6;
  const maxMenuHeight = 264;

  // Medir alto real deseado del menú
  inst.menu.style.maxHeight = `${maxMenuHeight}px`;
  inst.menu.style.minWidth = `${Math.max(rect.width, 160)}px`;
  inst.menu.style.width = `${rect.width}px`;

  const naturalHeight = Math.min(inst.menu.scrollHeight || 180, maxMenuHeight);
  const spaceBelow = viewportHeight - rect.bottom - gap - 8;
  const spaceAbove = rect.top - gap - 8;

  const openAbove = spaceBelow < Math.min(naturalHeight, 180) && spaceAbove > spaceBelow;
  const availableHeight = Math.max(120, Math.min(maxMenuHeight, openAbove ? spaceAbove : spaceBelow));
  inst.menu.style.maxHeight = `${availableHeight}px`;

  const renderedHeight = Math.min(inst.menu.scrollHeight || naturalHeight, availableHeight);
  const top = openAbove ? Math.max(8, rect.top - gap - renderedHeight) : rect.bottom + gap;

  const menuWidth = Math.max(rect.width, inst.menu.offsetWidth || rect.width);
  let left = rect.left;
  if (left + menuWidth > viewportWidth - 8) {
    left = Math.max(8, viewportWidth - menuWidth - 8);
  }

  inst.menu.style.top = `${Math.round(top)}px`;
  inst.menu.style.left = `${Math.round(left)}px`;
  inst.menu.dataset.placement = openAbove ? 'top' : 'bottom';
}

function openMenu(inst: AdminSelectInstance): void {
  if (isSelectDisabled(inst.select)) return;
  if (activeInstance && activeInstance !== inst) {
    closeMenu(activeInstance, false);
  }

  renderMenuOptions(inst);
  if (!inst.menu.isConnected) {
    document.body.appendChild(inst.menu);
  }

  inst.isOpen = true;
  activeInstance = inst;
  inst.trigger.setAttribute('aria-expanded', 'true');
  inst.trigger.classList.add('is-open');
  inst.menu.classList.remove('hidden');

  positionMenu(inst);

  const selectedIdx = inst.select.selectedIndex >= 0 ? inst.select.selectedIndex : 0;
  setActiveOptionIndex(inst, selectedIdx, true);

  requestAnimationFrame(() => {
    inst.menu.classList.add('is-visible');
  });
}

function closeMenu(inst: AdminSelectInstance, restoreFocus = false): void {
  if (!inst.isOpen) return;
  inst.isOpen = false;
  inst.trigger.setAttribute('aria-expanded', 'false');
  inst.trigger.classList.remove('is-open');
  inst.menu.classList.remove('is-visible');
  inst.menu.classList.add('hidden');
  inst.activeIndex = -1;

  if (activeInstance === inst) {
    activeInstance = null;
  }

  if (restoreFocus) {
    inst.trigger.focus({ preventScroll: true });
  }
}

function selectOptionByIndex(inst: AdminSelectInstance, index: number): void {
  const option = inst.select.options[index];
  if (!option || option.disabled) return;

  const previousValue = inst.select.value;
  const previousIndex = inst.select.selectedIndex;

  inst.select.selectedIndex = index;
  inst.select.value = option.value;
  syncTriggerVisual(inst);
  closeMenu(inst, true);

  if (previousValue !== option.value || previousIndex !== index) {
    inst.select.dispatchEvent(new Event('change', { bubbles: true }));
    inst.select.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function moveActiveOption(inst: AdminSelectInstance, delta: 1 | -1): void {
  const enabled = getEnabledIndices(inst.select);
  if (enabled.length === 0) return;

  if (inst.activeIndex === -1) {
    const currentIdx = inst.select.selectedIndex;
    const target = enabled.includes(currentIdx) ? currentIdx : enabled[0];
    setActiveOptionIndex(inst, target, true);
    return;
  }

  const pos = enabled.indexOf(inst.activeIndex);
  if (pos === -1) {
    setActiveOptionIndex(inst, enabled[0], true);
    return;
  }

  const nextPos = (pos + delta + enabled.length) % enabled.length;
  setActiveOptionIndex(inst, enabled[nextPos], true);
}

function handleTypeAhead(inst: AdminSelectInstance, key: string): void {
  if (inst.typeAheadTimer) {
    window.clearTimeout(inst.typeAheadTimer);
  }
  inst.typeAheadBuffer += key.toLowerCase();
  inst.typeAheadTimer = window.setTimeout(() => {
    inst.typeAheadBuffer = '';
  }, 500);

  const options = Array.from(inst.select.options);
  const matchIdx = options.findIndex(
    (opt) => !opt.disabled && getOptionLabel(opt).toLowerCase().startsWith(inst.typeAheadBuffer)
  );
  if (matchIdx !== -1) {
    if (inst.isOpen) {
      setActiveOptionIndex(inst, matchIdx, true);
    } else {
      selectOptionByIndex(inst, matchIdx);
    }
  }
}

function attachGlobalListeners(): void {
  if (globalListenersAttached) return;
  globalListenersAttached = true;

  // Escape en fase de captura para cerrar únicamente el dropdown sin cerrar un modal padre
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && activeInstance?.isOpen) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeMenu(activeInstance, true);
      }
    },
    true
  );

  document.addEventListener('pointerdown', (e) => {
    if (!activeInstance?.isOpen) return;
    const target = e.target as Node | null;
    if (
      target &&
      !activeInstance.trigger.contains(target) &&
      !activeInstance.menu.contains(target)
    ) {
      closeMenu(activeInstance, false);
    }
  });

  window.addEventListener(
    'scroll',
    (e) => {
      if (!activeInstance?.isOpen) return;
      const target = e.target as Node | null;
      if (target && activeInstance.menu.contains(target)) return;
      positionMenu(activeInstance);
    },
    true
  );

  window.addEventListener('resize', () => {
    if (activeInstance?.isOpen) {
      positionMenu(activeInstance);
    }
  });
}

function enhanceSelect(select: HTMLSelectElement): void {
  if (instances.has(select)) {
    refreshAdminSelect(select);
    return;
  }

  attachGlobalListeners();

  idCounter += 1;
  const uid = idCounter;

  const hasLeftIcon =
    select.dataset.adminSelectIcon === 'left' || select.classList.contains('pl-9');

  // Ocultar flecha nativa SVG si el template tenía una decorativa marcada
  const parent = select.parentElement;
  if (parent) {
    parent
      .querySelectorAll<HTMLElement>('[data-admin-select-native-chevron]')
      .forEach((el) => el.classList.add('hidden'));
  }

  // Ocultar select nativo sin sacarlo del flujo de validación ni romper su ID/refs
  select.classList.add('admin-select-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'admin-select-trigger';
  if (hasLeftIcon) {
    trigger.classList.add('has-left-icon');
  }
  if (select.classList.contains('text-xs')) {
    trigger.classList.add('is-compact');
  }
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const menuId = `admin-select-menu-${uid}`;
  trigger.setAttribute('aria-controls', menuId);

  const labelEl = document.createElement('span');
  labelEl.className = 'admin-select-trigger-label';

  const chevronEl = document.createElement('span');
  chevronEl.className = 'admin-select-chevron';
  chevronEl.setAttribute('aria-hidden', 'true');
  chevronEl.innerHTML =
    '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" /></svg>';

  trigger.appendChild(labelEl);
  trigger.appendChild(chevronEl);

  const menu = document.createElement('div');
  menu.id = menuId;
  menu.role = 'listbox';
  menu.className = 'admin-select-menu hidden';

  select.insertAdjacentElement('afterend', trigger);

  // Asociar <label for="..."> al trigger custom para accesibilidad
  if (select.id) {
    const labelFor = document.querySelector<HTMLLabelElement>(`label[for="${select.id}"]`);
    if (labelFor) {
      trigger.setAttribute('aria-label', (labelFor.textContent || '').replace('*', '').trim());
    }
  }

  const observer = new MutationObserver(() => {
    syncTriggerVisual(inst);
    if (inst.isOpen) {
      renderMenuOptions(inst);
      positionMenu(inst);
    }
  });

  const inst: AdminSelectInstance = {
    select,
    trigger,
    labelEl,
    menu,
    observer,
    isOpen: false,
    activeIndex: -1,
    typeAheadBuffer: '',
    typeAheadTimer: null,
  };

  observer.observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'selected'],
  });

  // Sincronizar cambios externos en el <select> nativo (p.ej. al editar/restaurar) sin disparar change
  select.addEventListener('change', () => {
    syncTriggerVisual(inst);
    if (inst.isOpen) {
      renderMenuOptions(inst);
    }
  });

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    if (inst.isOpen) {
      closeMenu(inst, false);
    } else {
      openMenu(inst);
    }
  });

  trigger.addEventListener('keydown', (e) => {
    if (isSelectDisabled(select)) return;

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault();
        if (!inst.isOpen) {
          openMenu(inst);
        } else {
          moveActiveOption(inst, 1);
        }
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        if (!inst.isOpen) {
          openMenu(inst);
        } else {
          moveActiveOption(inst, -1);
        }
        break;
      }
      case 'Home': {
        if (inst.isOpen) {
          e.preventDefault();
          const enabled = getEnabledIndices(select);
          if (enabled.length > 0) setActiveOptionIndex(inst, enabled[0], true);
        }
        break;
      }
      case 'End': {
        if (inst.isOpen) {
          e.preventDefault();
          const enabled = getEnabledIndices(select);
          if (enabled.length > 0) setActiveOptionIndex(inst, enabled[enabled.length - 1], true);
        }
        break;
      }
      case 'Enter':
      case ' ': {
        e.preventDefault();
        if (!inst.isOpen) {
          openMenu(inst);
        } else if (inst.activeIndex >= 0) {
          selectOptionByIndex(inst, inst.activeIndex);
        }
        break;
      }
      case 'Tab': {
        if (inst.isOpen) {
          closeMenu(inst, false);
        }
        break;
      }
      default: {
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          handleTypeAhead(inst, e.key);
        }
        break;
      }
    }
  });

  // Si un <form> padre dispara reset, actualizar trigger en el siguiente microtask
  select.form?.addEventListener('reset', () => {
    window.setTimeout(() => syncTriggerVisual(inst), 0);
  });

  instances.set(select, inst);
  syncTriggerVisual(inst);
}

/**
 * Inicializa todos los <select data-admin-select> dentro de un contenedor raíz.
 */
export function initAdminSelects(root: ParentNode = document): void {
  const selects = root.querySelectorAll<HTMLSelectElement>('select[data-admin-select]');
  selects.forEach((select) => enhanceSelect(select));
}

/**
 * Fuerza la sincronización visual de un <select> mejorado tras cambios programáticos de `.value` o sus `<option>`.
 */
export function refreshAdminSelect(select: HTMLSelectElement | null | undefined): void {
  if (!select) return;
  const inst = instances.get(select);
  if (!inst) {
    if (select.hasAttribute('data-admin-select')) {
      enhanceSelect(select);
    }
    return;
  }
  syncTriggerVisual(inst);
  if (inst.isOpen) {
    renderMenuOptions(inst);
    positionMenu(inst);
  }
}

/**
 * Cierra cualquier desplegable AdminSelect abierto en la pantalla.
 */
export function closeAllAdminSelects(): void {
  if (activeInstance) {
    closeMenu(activeInstance, false);
  }
}

