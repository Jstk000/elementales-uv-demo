const byId = id => document.getElementById(id);

const storage = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch {}
  }
};

function isSafeHttpsUrl(raw) {
  try {
    const parsed = new URL(String(raw));
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

(() => {
  const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const plain = value => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // Theme management
  function syncThemeUI(dark) {
    document.documentElement.classList.toggle('dark', dark);
    const themeBtn = byId('theme');
    if (themeBtn) {
      themeBtn.setAttribute('aria-pressed', String(dark));
      themeBtn.setAttribute('aria-label', dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', dark ? '#1a171a' : '#851925');
  }

  syncThemeUI(document.documentElement.classList.contains('dark'));

  const themeBtn = byId('theme');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const dark = !document.documentElement.classList.contains('dark');
      syncThemeUI(dark);
      storage.set('elementales-theme', dark ? 'dark' : 'light');
    });
  }

  // Mobile navigation menu
  const nav = byId('navigation');
  const menuBtn = byId('menu');

  function setMenu(open) {
    if (!nav || !menuBtn) return;
    nav.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  }

  if (menuBtn && nav) {
    menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
    nav.addEventListener('click', event => {
      if (event.target.closest('a')) setMenu(false);
    });
    document.addEventListener('click', event => {
      if (nav.classList.contains('open') && !event.target.closest('header')) {
        setMenu(false);
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && nav.classList.contains('open')) {
        setMenu(false);
        menuBtn.focus();
      }
    });
  }

  // Multi-view separated tab router (#inicio, #materiales, #calculadora, #pomodoro, #comunidad)
  const VIEWS = ['inicio', 'materiales', 'calculadora', 'pomodoro', 'comunidad'];
  const ALIAS_MAP = {
    '': 'inicio',
    inicio: 'inicio',
    herramientas: 'inicio',
    materiales: 'materiales',
    malla: 'materiales',
    calculadora: 'calculadora',
    pomodoro: 'pomodoro',
    comunidad: 'comunidad',
    proyecto: 'comunidad'
  };

  let activeView = 'inicio';

  function activateView(rawHash, options = {}) {
    const cleanHash = String(rawHash || '').replace(/^#/, '').toLowerCase();
    const targetView = ALIAS_MAP[cleanHash] || 'inicio';
    activeView = targetView;

    VIEWS.forEach(viewId => {
      const section = byId(viewId);
      if (section) section.hidden = viewId !== targetView;
    });

    if (nav) {
      nav.querySelectorAll('a[data-nav]').forEach(link => {
        if (link.dataset.nav === targetView) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
    }

    if (options.updateHash !== false) {
      const desired = cleanHash === 'proyecto' ? '#proyecto' : '#' + targetView;
      if (location.hash !== desired) {
        history.pushState(null, '', desired);
      }
    }

    if (cleanHash === 'proyecto') {
      const proj = byId('proyecto');
      if (proj) proj.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    } else if (options.scrollTop !== false) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }

    setMenu(false);
  }

  document.addEventListener('click', event => {
    const navLink = event.target.closest('a[data-nav]');
    if (!navLink) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    activateView(navLink.getAttribute('href') || navLink.dataset.nav);
  });

  window.addEventListener('hashchange', () => {
    activateView(location.hash, { updateHash: false });
  });

  window.ElementalesRouter = {
    go(viewName) {
      activateView(viewName);
    }
  };

  activateView(location.hash || '#inicio', { updateHash: false, scrollTop: false });

  // =========================================================================
  // INTERACTIVE MALLA CURRICULAR & COLLECTIONS
  // =========================================================================
  const catalog = window.ELEMENTALES_CATALOG || { areas: {}, semesters: [], collections: [] };

  let mallaViewMode = window.innerWidth <= 760 ? 'single' : 'full';
  let availFilter = 'all';
  let areaFilter = '';
  let searchQuery = '';
  let activeSemesterNum = 1;
  let selectedCourseId = null;

  function courseMaterialInfo(course, semester) {
    const hasDirect = isSafeHttpsUrl(course.url);
    const hasSemester = isSafeHttpsUrl(semester.folderUrl);
    if (hasDirect) {
      return {
        kind: 'direct',
        available: true,
        badge: 'Material directo',
        url: course.url,
        semesterUrl: hasSemester ? semester.folderUrl : '',
        cta: 'Abrir carpeta del ramo en Drive ↗',
        explanation: 'Este ramo cuenta con carpeta propia en Google Drive con guías, apuntes y material de apoyo.'
      };
    }
    if (hasSemester) {
      return {
        kind: 'semester',
        available: true,
        badge: 'En carpeta semestral',
        url: semester.folderUrl,
        semesterUrl: '',
        cta: 'Abrir ' + semester.title + ' en Drive ↗',
        explanation: 'El material de este ramo está disponible dentro de la carpeta general de ' + semester.title + ' en Google Drive.'
      };
    }
    return {
      kind: 'soon',
      available: false,
      badge: 'Próximamente',
      url: '',
      semesterUrl: '',
      cta: '',
      explanation: 'Todavía estamos reuniendo guías y apuntes de este ramo. Si ya lo cursaste, puedes enviarnos tu material para habilitarlo en la malla.'
    };
  }

  function findCourseEntry(courseId) {
    for (const sem of catalog.semesters) {
      for (const course of sem.courses) {
        if (course.id === courseId) return { course, semester: sem };
      }
    }
    return null;
  }

  function getFilteredSemesters() {
    const terms = searchQuery.trim() ? plain(searchQuery.trim()).split(/\s+/) : [];
    const results = [];

    for (const sem of catalog.semesters) {
      const matchedCourses = [];
      for (const course of sem.courses) {
        const info = courseMaterialInfo(course, sem);
        if (availFilter === 'available' && !info.available) continue;
        if (availFilter === 'soon' && info.available) continue;
        if (areaFilter && course.area !== areaFilter) continue;

        if (terms.length) {
          const areaLabel = catalog.areas[course.area]?.label || '';
          const haystack = plain([
            course.name,
            course.code,
            course.keywords,
            sem.title,
            'semestre ' + sem.num,
            'semestre ' + sem.roman,
            'ano ' + sem.year,
            areaLabel
          ].join(' '));
          if (!terms.every(term => haystack.includes(term))) continue;
        }
        matchedCourses.push({ course, info });
      }
      if (matchedCourses.length) {
        results.push({ semester: sem, items: matchedCourses });
      }
    }
    return results;
  }

  function renderInspector() {
    const inspector = byId('courseInspector');
    if (!inspector) return;

    const found = selectedCourseId ? findCourseEntry(selectedCourseId) : null;
    if (!found) {
      inspector.className = 'course-inspector';
      const title = document.createElement('strong');
      title.textContent = 'Selecciona cualquier ramo de la malla';
      const p = document.createElement('p');
      p.textContent = 'Al hacer clic en un ramo verás si tiene carpeta directa o carpeta semestral en Google Drive, y podrás agregarlo a tu Calculadora de notas con un clic.';
      inspector.replaceChildren(title, p);
      return;
    }

    const { course, semester } = found;
    const info = courseMaterialInfo(course, semester);
    const areaMeta = catalog.areas[course.area] || { label: 'Asignatura' };

    inspector.className = 'course-inspector' + (info.available ? ' has-material' : '');
    inspector.replaceChildren();

    const top = document.createElement('div');
    top.className = 'inspector-top';

    const left = document.createElement('div');
    const meta = document.createElement('div');
    meta.className = 'inspector-meta';

    const semBadge = document.createElement('span');
    semBadge.className = 'count';
    semBadge.textContent = 'Semestre ' + semester.roman + ' · ' + semester.year + '° Año';

    const areaTag = document.createElement('span');
    areaTag.className = 'area-tag ' + course.area;
    areaTag.textContent = areaMeta.label;

    const statusPill = document.createElement('span');
    statusPill.className = 'status-pill ' + (info.kind === 'direct' ? 'ok' : info.kind === 'semester' ? 'neutral' : 'warn');
    statusPill.textContent = info.kind === 'direct' ? '✓ ' + info.badge : info.kind === 'semester' ? '✓ ' + info.badge : info.badge;

    meta.append(semBadge, areaTag, statusPill);

    if (course.code) {
      const codeEl = document.createElement('span');
      codeEl.className = 'malla-code';
      codeEl.textContent = 'Sigla: ' + course.code;
      meta.append(codeEl);
    }

    const h3 = document.createElement('h3');
    h3.textContent = course.name;

    left.append(meta, h3);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'text-btn';
    closeBtn.textContent = 'Cerrar detalle';
    closeBtn.addEventListener('click', () => {
      selectedCourseId = null;
      renderMalla();
    });

    top.append(left, closeBtn);

    const desc = document.createElement('p');
    desc.textContent = info.explanation;

    const actions = document.createElement('div');
    actions.className = 'actions';

    if (info.url) {
      const driveLink = document.createElement('a');
      driveLink.className = 'btn primary';
      driveLink.href = info.url;
      driveLink.target = '_blank';
      driveLink.rel = 'noopener noreferrer';
      driveLink.textContent = info.cta;
      actions.append(driveLink);

      if (info.semesterUrl && info.semesterUrl !== info.url) {
        const semLink = document.createElement('a');
        semLink.className = 'btn small';
        semLink.href = info.semesterUrl;
        semLink.target = '_blank';
        semLink.rel = 'noopener noreferrer';
        semLink.textContent = 'Ver carpeta de ' + semester.title + ' ↗';
        actions.append(semLink);
      }
    } else {
      const mailLink = document.createElement('a');
      mailLink.className = 'btn primary';
      mailLink.href = 'mailto:elementalesuv@gmail.com?subject=' + encodeURIComponent('Aporte de material: ' + course.name + ' (Semestre ' + semester.roman + ')');
      mailLink.textContent = 'Aportar material de este ramo';
      actions.append(mailLink);
    }

    const addCalcBtn = document.createElement('button');
    addCalcBtn.type = 'button';
    addCalcBtn.className = 'btn';
    addCalcBtn.textContent = '+ Agregar a mi Calculadora';
    addCalcBtn.addEventListener('click', () => {
      if (window.ElementalesGrades && typeof window.ElementalesGrades.addCourseFromCatalog === 'function') {
        window.ElementalesGrades.addCourseFromCatalog(course.name, course.code);
        activateView('#calculadora');
      }
    });
    actions.append(addCalcBtn);

    inspector.append(top, desc, actions);
  }

  function createCourseNode(course, semester, info) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'malla-node area-' + course.area + (info.available ? '' : ' is-upcoming');
    btn.setAttribute('aria-pressed', String(course.id === selectedCourseId));
    btn.addEventListener('click', () => {
      selectedCourseId = course.id;
      renderMalla();
      const inspector = byId('courseInspector');
      if (inspector) {
        inspector.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
      }
    });

    const title = document.createElement('span');
    title.className = 'malla-node-title';
    title.textContent = course.name;

    const foot = document.createElement('span');
    foot.className = 'malla-node-foot';

    const badge = document.createElement('span');
    badge.className = 'malla-badge ' + info.kind;
    badge.textContent = info.kind === 'direct' ? '✓ Directo' : info.kind === 'semester' ? '✓ En semestre' : 'Próximamente';

    foot.append(badge);

    if (course.code) {
      const code = document.createElement('span');
      code.className = 'malla-code';
      code.textContent = course.code;
      foot.append(code);
    }

    btn.append(title, foot);
    return btn;
  }

  function renderMalla() {
    const board = byId('mallaBoard');
    const picker = byId('semesterPicker');
    const matchesEl = byId('matches');
    const emptyEl = byId('materialsEmpty');
    const clearBtn = byId('clearFilters');
    const yearJumps = byId('yearJumps');
    if (!board || !picker || !matchesEl) return;

    const filtered = getFilteredSemesters();
    const totalCourses = filtered.reduce((acc, entry) => acc + entry.items.length, 0);
    const hasFilters = Boolean(searchQuery.trim() || areaFilter || availFilter !== 'all');

    if (clearBtn) clearBtn.hidden = !hasFilters;
    if (emptyEl) emptyEl.hidden = totalCourses > 0;
    if (yearJumps) yearJumps.hidden = mallaViewMode !== 'full' || totalCourses === 0;

    matchesEl.textContent = totalCourses
      ? totalCourses + (totalCourses === 1 ? ' ramo encontrado' : ' ramos encontrados') + ' en ' + filtered.length + (filtered.length === 1 ? ' semestre' : ' semestres')
      : 'Sin coincidencias en la malla para el filtro actual.';

    // Auto-select single match so user immediately sees action button
    if (totalCourses === 1 && !selectedCourseId) {
      selectedCourseId = filtered[0].items[0].course.id;
    }

    renderInspector();

    // Update mode toggle button states
    const fullBtn = byId('viewModeFull');
    const singleBtn = byId('viewModeSingle');
    if (fullBtn) fullBtn.setAttribute('aria-pressed', String(mallaViewMode === 'full'));
    if (singleBtn) singleBtn.setAttribute('aria-pressed', String(mallaViewMode === 'single'));

    board.replaceChildren();
    picker.replaceChildren();

    if (!totalCourses) {
      picker.hidden = true;
      return;
    }

    if (mallaViewMode === 'single') {
      picker.hidden = false;
      if (!filtered.some(entry => entry.semester.num === activeSemesterNum)) {
        activeSemesterNum = filtered[0].semester.num;
      }

      filtered.forEach(entry => {
        const sem = entry.semester;
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.role = 'tab';
        tab.className = 'chip';
        tab.setAttribute('aria-pressed', String(sem.num === activeSemesterNum));
        tab.setAttribute('aria-selected', String(sem.num === activeSemesterNum));
        tab.textContent = 'Semestre ' + sem.roman + ' (' + entry.items.length + ')';
        tab.addEventListener('click', () => {
          activeSemesterNum = sem.num;
          renderMalla();
        });
        picker.append(tab);
      });

      const currentEntry = filtered.find(entry => entry.semester.num === activeSemesterNum) || filtered[0];
      const sem = currentEntry.semester;

      const wrapPanel = document.createElement('div');
      wrapPanel.className = 'panel';

      const head = document.createElement('div');
      head.className = 'overview-head';

      const h3 = document.createElement('h3');
      h3.textContent = sem.title + ' · ' + sem.year + '° Año';
      head.append(h3);

      if (isSafeHttpsUrl(sem.folderUrl)) {
        const driveBtn = document.createElement('a');
        driveBtn.className = 'btn small primary';
        driveBtn.href = sem.folderUrl;
        driveBtn.target = '_blank';
        driveBtn.rel = 'noopener noreferrer';
        driveBtn.textContent = 'Abrir carpeta de ' + sem.title + ' en Drive ↗';
        head.append(driveBtn);
      } else {
        const soonPill = document.createElement('span');
        soonPill.className = 'status-pill neutral';
        soonPill.textContent = 'Material próximamente';
        head.append(soonPill);
      }

      const grid = document.createElement('div');
      grid.className = 'semester-focus-grid';
      grid.setAttribute('aria-label', sem.title);

      currentEntry.items.forEach(({ course, info }) => {
        grid.append(createCourseNode(course, sem, info));
      });

      wrapPanel.append(head, document.createElement('br'), grid);
      board.append(wrapPanel);
      return;
    }

    // Full horizontal 11-semester curriculum view
    picker.hidden = true;
    const scroller = document.createElement('div');
    scroller.className = 'malla-scroll';
    scroller.id = 'mallaScroller';

    const columns = document.createElement('div');
    columns.className = 'malla-columns';

    filtered.forEach(entry => {
      const sem = entry.semester;
      const col = document.createElement('section');
      col.className = 'sem-column';
      col.id = 'malla-sem-' + sem.num;
      col.setAttribute('aria-label', sem.title);

      const head = document.createElement('div');
      head.className = 'sem-col-head';

      const titleRow = document.createElement('div');
      titleRow.className = 'sem-col-title-row';

      const strong = document.createElement('strong');
      strong.textContent = 'Semestre ' + sem.roman;

      const yearSmall = document.createElement('small');
      yearSmall.textContent = sem.year + '° Año';

      titleRow.append(strong, yearSmall);
      head.append(titleRow);

      if (isSafeHttpsUrl(sem.folderUrl)) {
        const driveLink = document.createElement('a');
        driveLink.className = 'sem-drive-link';
        driveLink.href = sem.folderUrl;
        driveLink.target = '_blank';
        driveLink.rel = 'noopener noreferrer';
        driveLink.textContent = 'Carpeta del semestre ↗';
        head.append(driveLink);
      }

      const list = document.createElement('div');
      list.className = 'sem-course-list';
      entry.items.forEach(({ course, info }) => {
        list.append(createCourseNode(course, sem, info));
      });

      col.append(head, list);
      columns.append(col);
    });

    scroller.append(columns);
    board.append(scroller);
  }

  function renderCollections() {
    const grid = byId('collectionsGrid');
    if (!grid) return;
    grid.replaceChildren();

    (catalog.collections || []).forEach(col => {
      if (!isSafeHttpsUrl(col.url)) return;
      const card = document.createElement('a');
      card.className = 'collection-card';
      card.href = col.url;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';

      const small = document.createElement('small');
      small.textContent = col.kicker || 'COLECCIÓN';
      const strong = document.createElement('strong');
      strong.textContent = col.title;
      const p = document.createElement('p');
      p.textContent = col.description || '';
      const cta = document.createElement('span');
      cta.className = 'folder-cta';
      cta.textContent = 'Abrir en Drive ↗';

      card.append(small, strong, p, cta);
      grid.append(card);
    });

    // Contribution card
    const contrib = document.createElement('a');
    contrib.className = 'collection-card';
    contrib.href = 'mailto:elementalesuv@gmail.com?subject=' + encodeURIComponent('Aporte de material para la malla Elementales UV');

    const cSmall = document.createElement('small');
    cSmall.textContent = 'COLABORACIÓN';
    const cStrong = document.createElement('strong');
    cStrong.textContent = 'Aporta material de otros semestres';
    const cDesc = document.createElement('p');
    cDesc.textContent = '¿Tienes guías, resúmenes o pruebas de semestres IV al XI? Compártelos para ayudar a las próximas generaciones.';
    const cCta = document.createElement('span');
    cCta.className = 'folder-cta';
    cCta.textContent = 'Enviar material por correo →';

    contrib.append(cSmall, cStrong, cDesc, cCta);
    grid.append(contrib);
  }

  // Update home catalog stats dynamically
  const homeCatalogSummary = byId('homeCatalogSummary');
  if (homeCatalogSummary && catalog.semesters.length) {
    let availableCount = 0;
    catalog.semesters.forEach(sem => {
      sem.courses.forEach(course => {
        if (courseMaterialInfo(course, sem).available) availableCount++;
      });
    });
    const colCount = (catalog.collections || []).length;
    homeCatalogSummary.textContent = availableCount + ' ramos con material activo · ' + colCount + ' colecciones';
  }

  // Bind malla filter controls
  const queryInput = byId('query');
  const areaSelect = byId('areaFilter');
  const clearFiltersBtn = byId('clearFilters');
  const resetMaterialsBtn = byId('resetMaterials');

  if (queryInput) {
    queryInput.addEventListener('input', () => {
      searchQuery = queryInput.value;
      renderMalla();
    });
  }

  if (areaSelect) {
    areaSelect.addEventListener('change', () => {
      areaFilter = areaSelect.value;
      renderMalla();
    });
  }

  document.querySelectorAll('[data-avail]').forEach(btn => {
    btn.addEventListener('click', () => {
      availFilter = btn.dataset.avail;
      document.querySelectorAll('[data-avail]').forEach(other => {
        other.setAttribute('aria-pressed', String(other === btn));
      });
      renderMalla();
    });
  });

  const viewFullBtn = byId('viewModeFull');
  const viewSingleBtn = byId('viewModeSingle');
  if (viewFullBtn) {
    viewFullBtn.addEventListener('click', () => {
      mallaViewMode = 'full';
      renderMalla();
    });
  }
  if (viewSingleBtn) {
    viewSingleBtn.addEventListener('click', () => {
      mallaViewMode = 'single';
      renderMalla();
    });
  }

  document.querySelectorAll('[data-jump-sem]').forEach(btn => {
    btn.addEventListener('click', () => {
      const semNum = Number(btn.dataset.jumpSem);
      const col = byId('malla-sem-' + semNum);
      if (col) {
        col.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', inline: 'start', block: 'nearest' });
      }
    });
  });

  function resetMallaFilters() {
    searchQuery = '';
    areaFilter = '';
    availFilter = 'all';
    selectedCourseId = null;
    if (queryInput) queryInput.value = '';
    if (areaSelect) areaSelect.value = '';
    document.querySelectorAll('[data-avail]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.avail === 'all'));
    });
    renderMalla();
  }

  if (clearFiltersBtn) clearFiltersBtn.addEventListener('click', resetMallaFilters);
  if (resetMaterialsBtn) resetMaterialsBtn.addEventListener('click', resetMallaFilters);

  renderCollections();
  renderMalla();

  // Live summaries on Inicio + Nav Pomodoro badge
  window.addEventListener('elementales:grades-changed', event => {
    const el = byId('homeCalcSummary');
    if (!el || !event.detail) return;
    el.textContent = event.detail.homeText;
  });

  window.addEventListener('elementales:timer-state', event => {
    const detail = event.detail;
    if (!detail) return;
    const homeEl = byId('homePomoSummary');
    if (homeEl) {
      const blocksText = detail.todayBlocks
        ? ' (' + detail.todayBlocks + (detail.todayBlocks === 1 ? ' bloque' : ' bloques') + ')'
        : '';
      homeEl.textContent = 'Hoy: ' + detail.todayMinutes + ' min estudiados' + blocksText;
    }
    const badge = byId('navTimerBadge');
    if (badge) {
      const runningOrPaused = detail.state === 'running' || detail.state === 'paused';
      badge.hidden = !runningOrPaused;
      if (runningOrPaused) {
        badge.textContent = detail.clock;
      }
    }
  });

  // Offline status banner + Inicio pill
  const offlineBanner = byId('offlineBanner');
  const homeOfflineState = byId('homeOfflineState');
  function syncOnlineStatus() {
    const offline = navigator.onLine === false;
    if (offlineBanner) offlineBanner.hidden = !offline;
    if (homeOfflineState) homeOfflineState.textContent = offline ? 'Modo sin conexión' : 'Listo sin conexión';
  }
  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);
  syncOnlineStatus();

  // Progressive Web App: Service Worker & Install button
  let deferredPrompt = null;
  const installBtn = byId('install');

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredPrompt = event;
    if (installBtn) installBtn.hidden = false;
  });

  if (installBtn) {
    installBtn.addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch {}
      deferredPrompt = null;
      installBtn.hidden = true;
    });
  }

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    if (installBtn) installBtn.hidden = true;
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
