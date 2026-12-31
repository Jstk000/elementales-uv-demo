(() => {
  const STORAGE_KEY = 'elementales-grades-v3';
  const LEGACY_KEY = 'elementales-grades-v2';
  const RULE_KEYS = ['direct', 'eligible', 'rounding', 'examWeight', 'finalTarget'];
  const DEFAULT_RULES = { direct: '4,0', eligible: '3,0', rounding: 'yes', examWeight: '', finalTarget: '4,0' };
  const MAX_COURSES = 40;
  const MAX_ROWS = 40;
  const MAX_IMPORT_BYTES = 262144;

  const EXAMPLE_ROWS = [
    ['Taller 1', '10', 'real', '5,0'],
    ['Prueba 1', '25', 'real', '4,4'],
    ['Taller 2', '15', 'pending', ''],
    ['Prueba 2', '20', 'pending', ''],
    ['Prueba 3', '30', 'pending', '']
  ];

  const blankRow = () => ['', '', 'pending', ''];
  const makeId = () => 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  const clone = obj => JSON.parse(JSON.stringify(obj));

  function makeCourse(name, rules, rows) {
    return {
      id: makeId(),
      name: String(name || 'Ramo 1').slice(0, 60),
      rules: { ...DEFAULT_RULES, ...(rules || {}) },
      rows: Array.isArray(rows) && rows.length ? rows : [blankRow()]
    };
  }

  function sanitizeRules(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      direct: typeof src.direct === 'string' ? src.direct.slice(0, 12) : DEFAULT_RULES.direct,
      eligible: typeof src.eligible === 'string' ? src.eligible.slice(0, 12) : DEFAULT_RULES.eligible,
      rounding: src.rounding === 'no' ? 'no' : 'yes',
      examWeight: typeof src.examWeight === 'string' ? src.examWeight.slice(0, 12) : DEFAULT_RULES.examWeight,
      finalTarget: typeof src.finalTarget === 'string' ? src.finalTarget.slice(0, 12) : DEFAULT_RULES.finalTarget
    };
  }

  function sanitizeRows(rawRows) {
    if (!Array.isArray(rawRows)) return [blankRow()];
    const clean = [];
    for (const row of rawRows.slice(0, MAX_ROWS)) {
      if (!Array.isArray(row) || row.length !== 4) continue;
      if (!row.every(val => typeof val === 'string')) continue;
      const type = row[2] === 'real' ? 'real' : 'pending';
      clean.push([row[0].slice(0, 80), row[1].slice(0, 12), type, row[3].slice(0, 12)]);
    }
    return clean.length ? clean : [blankRow()];
  }

  function sanitizeCourse(raw, fallbackName) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(raw.id) ? raw.id : makeId();
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : fallbackName;
    return {
      id,
      name,
      rules: sanitizeRules(raw.rules),
      rows: sanitizeRows(raw.rows)
    };
  }

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.courses)) return null;
    const seen = new Set();
    const courses = [];
    for (let i = 0; i < raw.courses.length && courses.length < MAX_COURSES; i++) {
      const course = sanitizeCourse(raw.courses[i], 'Ramo ' + (courses.length + 1));
      if (!course) continue;
      while (seen.has(course.id)) course.id = makeId();
      seen.add(course.id);
      courses.push(course);
    }
    if (!courses.length) return null;
    const activeId = typeof raw.activeId === 'string' && seen.has(raw.activeId) ? raw.activeId : courses[0].id;
    return { version: 3, activeId, courses };
  }

  function loadInitialState() {
    try {
      const v3 = JSON.parse(storage.get(STORAGE_KEY));
      const clean = sanitizeState(v3);
      if (clean) return clean;
    } catch {}

    // Automatic lossless migration from v2 single-course storage
    try {
      const v2 = JSON.parse(storage.get(LEGACY_KEY));
      if (v2 && Array.isArray(v2.rows) && v2.rows.length) {
        const migrated = makeCourse('Mi ramo', sanitizeRules(v2), sanitizeRows(v2.rows));
        return { version: 3, activeId: migrated.id, courses: [migrated] };
      }
    } catch {}

    const first = makeCourse('Ramo 1');
    return { version: 3, activeId: first.id, courses: [first] };
  }

  let state = loadInitialState();
  let undoEntry = null;

  const getActiveCourse = () => state.courses.find(c => c.id === state.activeId) || state.courses[0];
  const saveState = () => storage.set(STORAGE_KEY, JSON.stringify(state));

  // Pure integer grade arithmetic (thousandths of grade, hundredths of percent)
  const fmt = (value, digits = 3) => value.toLocaleString('es-CL', { maximumFractionDigits: digits });
  const gradeText = value => value.toFixed(1).replace('.', ',');

  function fixed(raw, places) {
    const value = String(raw || '').trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(value) || (value.split('.')[1]?.length || 0) > places) return NaN;
    return Math.round(Number(value) * 10 ** places);
  }

  const grade = raw => fixed(raw, 3);
  const weight = raw => fixed(raw, 2);
  const gradeValid = g => g >= 1000 && g <= 7000;
  const threshold = (g, round) => (round ? g - 50 : g);

  function neededTenths(target, contribution, remaining, round) {
    return Math.ceil((threshold(target, round) * 10000 - contribution) / (remaining * 100));
  }

  function formatNeeded(tenths) {
    if (tenths <= 10) return 'basta la nota mínima (1,0)';
    if (tenths > 70) return 'inalcanzable aun con 7,0';
    return gradeText(tenths / 10);
  }

  function isCustomRules(rules) {
    return RULE_KEYS.some(key => rules[key] !== DEFAULT_RULES[key]);
  }

  function isBlankCourse(course) {
    return course.rows.length === 1 &&
      course.rows[0].every((val, idx) => idx === 2 || val.trim() === '') &&
      !isCustomRules(course.rules);
  }

  function evaluateCourse(course) {
    const settings = course.rules;
    const direct = fixed(settings.direct, 1) * 100;
    const eligible = fixed(settings.eligible, 1) * 100;
    const finalTarget = fixed(settings.finalTarget, 1) * 100;
    const round = settings.rounding === 'yes';
    const exam = settings.examWeight.trim() ? weight(settings.examWeight) : null;

    if (![direct, eligible, finalTarget].every(gradeValid) || eligible >= direct) {
      return {
        status: 'error',
        badge: 'Revisión',
        title: 'Revisa las reglas del ramo.',
        summaryLine: 'Reglas por corregir',
        lines: ['Usa mínimos de 1,0 a 7,0 con un decimal. El mínimo para ir a examen debe ser menor que el de eximición.'],
        evaluatedPct: 0,
        assignedPct: 0
      };
    }

    if (exam !== null && !(exam > 0 && exam <= 10000)) {
      return {
        status: 'error',
        badge: 'Revisión',
        title: 'Revisa la ponderación del examen.',
        summaryLine: 'Ponderación de examen inválida',
        lines: ['Ingresa un porcentaje mayor que 0 y hasta 100 % en «Reglas del ramo».'],
        evaluatedPct: 0,
        assignedPct: 0
      };
    }

    let assigned = 0;
    let known = 0;
    let simulated = 0;
    let contribution = 0;
    const incompleteNames = [];

    for (const [i, [rawName, rawW, type, rawG]] of course.rows.entries()) {
      const name = rawName.trim();
      const w = rawW.trim();
      const g = rawG.trim();

      if (!name && !w && !g) continue;

      if (name && !w && !g) {
        incompleteNames.push(name);
        continue;
      }

      const pct = weight(w);
      if (!(pct > 0 && pct <= 10000)) {
        return {
          status: 'error',
          badge: 'Revisión',
          title: 'Revisa la ponderación de la evaluación ' + (i + 1) + '.',
          summaryLine: 'Falta ponderación válida',
          lines: ['Ingresa un porcentaje mayor que 0 con hasta dos decimales.'],
          evaluatedPct: Math.min(100, (known + simulated) / 100),
          assignedPct: Math.min(100, assigned / 100)
        };
      }

      assigned += pct;

      if (type === 'pending' && !g) continue;

      const mark = grade(g);
      if (!gradeValid(mark)) {
        return {
          status: 'error',
          badge: 'Revisión',
          title: 'Revisa la nota de la evaluación ' + (i + 1) + '.',
          summaryLine: 'Nota fuera de rango',
          lines: ['Ingresa un valor entre 1,0 y 7,0. Para una evaluación pendiente puedes dejar la simulación vacía.'],
          evaluatedPct: Math.min(100, (known + simulated) / 100),
          assignedPct: Math.min(100, assigned / 100)
        };
      }

      if (type === 'real') known += pct;
      else simulated += pct;
      contribution += mark * pct;
    }

    if (assigned > 10000) {
      return {
        status: 'error',
        badge: 'Revisión',
        title: 'Las ponderaciones superan el 100 %.',
        summaryLine: 'Suma ' + fmt(assigned / 100) + ' % (>100 %)',
        lines: ['Actualmente tus evaluaciones suman ' + fmt(assigned / 100) + ' %. Ajusta los porcentajes para no exceder el 100 %.'],
        evaluatedPct: Math.min(100, (known + simulated) / 100),
        assignedPct: 100
      };
    }

    if (!assigned) {
      const lines = ['También puedes cargar un ejemplo o agregar ramos directamente desde la malla curricular.'];
      if (incompleteNames.length) {
        lines.unshift('Aún falta indicar la ponderación (%) de: ' + incompleteNames.join(', ') + '.');
      }
      return {
        status: 'neutral',
        badge: 'Sin datos',
        title: 'Agrega la ponderación de tu primera evaluación.',
        summaryLine: 'Sin evaluaciones ingresadas',
        lines,
        evaluatedPct: 0,
        assignedPct: 0
      };
    }

    const remaining = 10000 - known - simulated;
    const evaluatedPct = (known + simulated) / 100;
    const progress = fmt(known / 100) + ' % confirmado · ' + fmt(simulated / 100) + ' % simulado · ' + fmt(remaining / 100) + ' % por estimar.';

    if (remaining) {
      const needDirect = neededTenths(direct, contribution, remaining, round);
      const needEligible = neededTenths(eligible, contribution, remaining, round);
      const lines = [
        progress,
        'Para eximirte (' + settings.direct + '): ' + formatNeeded(needDirect) + '.',
        'Para tener derecho a examen (' + settings.eligible + '): ' + formatNeeded(needEligible) + '.'
      ];

      if (assigned < 10000) {
        lines.push('Queda un ' + fmt((10000 - assigned) / 100) + ' % sin asignar a evaluaciones. Se incluye en lo pendiente.');
      }
      if (incompleteNames.length) {
        lines.push('Sin ponderación todavía (no incluido): ' + incompleteNames.join(', ') + '.');
      }

      let status = 'neutral';
      let badge = 'En curso';
      let summaryLine = 'Necesitas ' + formatNeeded(needDirect) + ' en ' + fmt(remaining / 100) + ' %';

      if (needDirect <= 10) {
        status = 'ok';
        badge = '✓ Eximición asegurada';
        summaryLine = 'Eximición asegurada (' + fmt(evaluatedPct) + ' % evaluado)';
      } else if (needEligible > 70) {
        status = 'danger';
        badge = '✕ Sin alcance a examen';
        summaryLine = 'No alcanza mínimo de examen';
      } else if (needDirect > 70) {
        status = 'warn';
        badge = '! Camino a examen';
        summaryLine = 'Examen: necesitas ' + formatNeeded(needEligible);
      }

      return {
        status,
        badge,
        title: 'Promedio necesario en lo pendiente',
        summaryLine,
        lines,
        evaluatedPct,
        assignedPct: assigned / 100
      };
    }

    const raw = contribution / 10000000;
    const rounded = Math.floor((contribution + 500000) / 1000000) / 10;
    const pass = contribution >= threshold(direct, round) * 10000;
    const qualifies = contribution >= threshold(eligible, round) * 10000;
    const displayGrade = round ? gradeText(rounded) : fmt(raw, 2);
    const lines = [
      progress,
      'Promedio ponderado: ' + fmt(raw, 7) + (round ? ' → ' + gradeText(rounded) + ' al redondear.' : '.')
    ];

    let status = pass ? 'ok' : qualifies ? 'warn' : 'danger';
    let badge = pass ? '✓ Eximido' : qualifies ? '! Examen' : '✕ Sin examen';
    let summaryLine = 'Prom. ' + displayGrade + (simulated ? ' (sim.)' : '');

    if (!pass && qualifies && exam !== null) {
      const numerator = threshold(finalTarget, round) * 100000000 - contribution * (10000 - exam);
      const tenths = Math.ceil(numerator / (exam * 1000000));
      if (tenths > 70) {
        status = 'danger';
        badge = '✕ Examen inalcanzable';
        summaryLine = 'Prom. ' + displayGrade + ' · Meta fuera de alcance';
        lines.push('La meta final (' + settings.finalTarget + ') queda fuera de alcance con este porcentaje de examen.');
      } else {
        const minExam = gradeText(Math.max(10, tenths) / 10);
        summaryLine = 'Prom. ' + displayGrade + ' · Examen mín. ' + minExam;
        lines.push('Nota mínima en el examen (' + settings.examWeight + ' %): ' + minExam + '.');
      }
    } else if (!pass && qualifies) {
      lines.push('Agrega la ponderación del examen en «Reglas del ramo» para calcular la nota necesaria.');
    }

    if (incompleteNames.length) {
      lines.push('Sin ponderación todavía (no incluido): ' + incompleteNames.join(', ') + '.');
    }

    const title = (simulated ? 'Simulación · ' : '') + (pass ? 'Te eximes' : qualifies ? 'Vas a examen' : 'Sin derecho a examen');
    return {
      status,
      badge: (simulated ? 'Simulación · ' : '') + badge,
      title,
      summaryLine,
      lines,
      evaluatedPct: 100,
      assignedPct: 100
    };
  }

  function showUndo(message, snapshot) {
    undoEntry = { message, snapshot };
    byId('undoMessage').textContent = message;
    byId('undoBar').hidden = false;
  }

  function clearUndo() {
    undoEntry = null;
    byId('undoBar').hidden = true;
  }

  function buildHomeSummary(evaluations) {
    const withData = evaluations.filter(ev => ev.assignedPct > 0 || ev.status === 'error').length;
    if (!withData && state.courses.length === 1 && isBlankCourse(state.courses[0])) {
      return { homeText: 'Sin evaluaciones ingresadas todavía' };
    }
    const okCount = evaluations.filter(ev => ev.status === 'ok').length;
    const warnCount = evaluations.filter(ev => ev.status === 'warn').length;
    const dangerCount = evaluations.filter(ev => ev.status === 'danger').length;
    const parts = [state.courses.length + (state.courses.length === 1 ? ' ramo guardado' : ' ramos guardados')];
    if (okCount) parts.push(okCount + ' eximición');
    if (warnCount) parts.push(warnCount + ' examen');
    if (dangerCount) parts.push(dangerCount + ' en riesgo');
    return { homeText: parts.join(' · ') };
  }

  // Rendering UI via DOM API
  function renderOverviewAndTabs(evaluations) {
    const overviewEl = byId('semesterOverview');
    const tabsEl = byId('courseTabs');

    const counts = { ok: 0, warn: 0, danger: 0, neutral: 0 };
    evaluations.forEach(ev => {
      if (ev.status === 'ok') counts.ok++;
      else if (ev.status === 'warn') counts.warn++;
      else if (ev.status === 'danger') counts.danger++;
      else counts.neutral++;
    });

    overviewEl.replaceChildren();
    const head = document.createElement('div');
    head.className = 'overview-head';

    const heading = document.createElement('h3');
    heading.textContent = 'Resumen general del semestre (' + state.courses.length + (state.courses.length === 1 ? ' ramo)' : ' ramos)');

    const countWrap = document.createElement('div');
    countWrap.className = 'overview-counts';
    const pills = [
      ['ok', counts.ok + ' eximición'],
      ['warn', counts.warn + ' examen'],
      ['danger', counts.danger + ' en riesgo'],
      ['neutral', counts.neutral + ' en curso']
    ];
    pills.forEach(([cls, text]) => {
      if (text.startsWith('0 ')) return;
      const pill = document.createElement('span');
      pill.className = 'status-pill ' + cls;
      pill.textContent = text;
      countWrap.append(pill);
    });
    if (!countWrap.children.length) {
      const pill = document.createElement('span');
      pill.className = 'status-pill neutral';
      pill.textContent = 'Agrega evaluaciones para ver tu avance';
      countWrap.append(pill);
    }

    head.append(heading, countWrap);

    const grid = document.createElement('div');
    grid.className = 'overview-grid';

    state.courses.forEach((course, idx) => {
      const ev = evaluations[idx];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'overview-chip' + (course.id === state.activeId ? ' active' : '');
      chip.addEventListener('click', () => {
        state.activeId = course.id;
        renderAll();
      });

      const title = document.createElement('strong');
      title.textContent = course.name || 'Ramo ' + (idx + 1);

      const pill = document.createElement('span');
      pill.className = 'status-pill ' + (ev.status === 'error' ? 'danger' : ev.status);
      pill.textContent = ev.badge;

      const detail = document.createElement('small');
      detail.textContent = ev.summaryLine;

      chip.append(title, pill, detail);
      grid.append(chip);
    });

    overviewEl.append(head, grid);

    tabsEl.replaceChildren();
    state.courses.forEach((course, idx) => {
      const ev = evaluations[idx];
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.role = 'tab';
      tab.className = 'course-tab';
      tab.setAttribute('aria-selected', String(course.id === state.activeId));
      tab.addEventListener('click', () => {
        state.activeId = course.id;
        renderAll();
      });

      const dot = document.createElement('span');
      dot.className = 'status-dot ' + (ev.status === 'error' ? 'danger' : ev.status);
      dot.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = course.name || 'Ramo ' + (idx + 1);

      tab.append(dot, label);
      tabsEl.append(tab);
    });

    if (state.courses.length < MAX_COURSES) {
      const addTab = document.createElement('button');
      addTab.type = 'button';
      addTab.className = 'btn small';
      addTab.textContent = '+ Nuevo ramo';
      addTab.addEventListener('click', () => {
        const next = makeCourse('Ramo ' + (state.courses.length + 1));
        state.courses.push(next);
        state.activeId = next.id;
        clearUndo();
        renderAll();
        byId('courseName').focus();
        byId('courseName').select();
      });
      tabsEl.append(addTab);
    }
  }

  function syncRulesBadge(course) {
    const badge = byId('rulesBadge');
    const custom = isCustomRules(course.rules);
    badge.hidden = !custom;
    if (!custom) return;

    const parts = [];
    if (course.rules.direct !== DEFAULT_RULES.direct) parts.push('Exim. ' + course.rules.direct);
    if (course.rules.eligible !== DEFAULT_RULES.eligible) parts.push('Ex. mín. ' + course.rules.eligible);
    if (course.rules.examWeight.trim()) parts.push('Examen ' + course.rules.examWeight.trim() + ' %');
    if (course.rules.rounding === 'no') parts.push('Sin redondeo');
    if (course.rules.finalTarget !== DEFAULT_RULES.finalTarget) parts.push('Meta final ' + course.rules.finalTarget);
    badge.textContent = parts.length ? parts.join(' · ') : 'Personalizadas';
  }

  function updateResultOnly() {
    saveState();
    const course = getActiveCourse();
    syncRulesBadge(course);

    const evaluations = state.courses.map(evaluateCourse);
    const activeIndex = Math.max(0, state.courses.findIndex(c => c.id === course.id));
    const current = evaluations[activeIndex];

    renderOverviewAndTabs(evaluations);

    const pct = Math.max(0, Math.min(100, Math.round(current.evaluatedPct)));
    byId('gradeMeter').value = pct;
    byId('gradeMeterText').textContent = fmt(current.evaluatedPct, 1) + ' % evaluado · ' + fmt(current.assignedPct, 1) + ' % asignado';

    const resultEl = byId('result');
    resultEl.className = 'result status-' + current.status;

    const head = document.createElement('div');
    head.className = 'result-head';

    const pill = document.createElement('span');
    pill.className = 'status-pill ' + (current.status === 'error' ? 'danger' : current.status);
    pill.textContent = current.badge;

    const title = document.createElement('strong');
    title.textContent = current.title;

    head.append(pill, title);

    const paragraphs = current.lines.map(line => {
      const p = document.createElement('p');
      p.textContent = line;
      return p;
    });

    resultEl.replaceChildren(head, ...paragraphs);

    window.dispatchEvent(new CustomEvent('elementales:grades-changed', {
      detail: buildHomeSummary(evaluations)
    }));
  }

  function createLabeledInput(labelText, attrs) {
    const label = document.createElement('label');
    const span = document.createElement('span');
    span.textContent = labelText;
    const input = document.createElement('input');
    Object.entries(attrs).forEach(([k, v]) => input.setAttribute(k, v));
    label.append(span, input);
    return { label, span, input };
  }

  function renderRows(focusIndex) {
    const course = getActiveCourse();
    const container = byId('rows');
    container.replaceChildren();

    course.rows.forEach((row, index) => {
      const group = document.createElement('div');
      group.className = 'grade-row';

      const nameField = createLabeledInput('Evaluación', {
        maxlength: '80',
        placeholder: 'Ej. Prueba ' + (index + 1)
      });
      nameField.input.value = row[0];

      const weightField = createLabeledInput('Ponderación (%)', {
        inputmode: 'decimal',
        placeholder: '25'
      });
      weightField.input.value = row[1];

      const typeLabel = document.createElement('label');
      typeLabel.textContent = 'Estado';
      const typeSelect = document.createElement('select');
      const optPending = document.createElement('option');
      optPending.value = 'pending';
      optPending.textContent = 'Pendiente';
      const optReal = document.createElement('option');
      optReal.value = 'real';
      optReal.textContent = 'Con nota';
      typeSelect.append(optPending, optReal);
      typeSelect.value = row[2];
      typeLabel.append(typeSelect);

      const gradeField = createLabeledInput('', { inputmode: 'decimal' });
      gradeField.input.value = row[3];

      const syncGradeLabel = () => {
        gradeField.span.textContent = row[2] === 'real' ? 'Nota confirmada' : 'Simular nota';
        gradeField.input.placeholder = row[2] === 'real' ? 'Ej. 4,7' : 'Opcional';
      };
      syncGradeLabel();

      const fields = [nameField.input, weightField.input, typeSelect, gradeField.input];
      fields.forEach((el, i) => {
        const handler = () => {
          row[i] = el.value;
          syncGradeLabel();
          updateResultOnly();
        };
        el.addEventListener('input', handler);
        if (el.tagName === 'SELECT') el.addEventListener('change', handler);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'remove';
      removeBtn.textContent = '×';
      removeBtn.setAttribute('aria-label', 'Eliminar evaluación ' + (index + 1));
      removeBtn.addEventListener('click', () => {
        const hasContent = row.some((v, idx) => idx !== 2 && v.trim() !== '');
        if (hasContent) {
          showUndo('Se eliminó la evaluación «' + (row[0].trim() || 'Evaluación ' + (index + 1)) + '».', clone(state));
        }
        course.rows.splice(index, 1);
        if (!course.rows.length) course.rows.push(blankRow());
        renderRows(Math.min(index, course.rows.length - 1));
      });

      group.append(nameField.label, weightField.label, typeLabel, gradeField.label, removeBtn);
      container.append(group);

      if (index === focusIndex) nameField.input.focus();
    });

    updateResultOnly();
  }

  function renderAll(focusRowIndex) {
    const course = getActiveCourse();
    byId('courseName').value = course.name;
    RULE_KEYS.forEach(key => {
      byId(key).value = course.rules[key];
    });
    byId('deleteCourse').textContent = state.courses.length > 1 ? 'Eliminar ramo' : 'Vaciar ramo';
    renderRows(focusRowIndex);
  }

  // Public hook so the interactive Malla can add a course in 1 click
  window.ElementalesGrades = {
    addCourseFromCatalog(courseName) {
      const cleanName = String(courseName || '').trim().slice(0, 60);
      if (!cleanName) return;
      const existing = state.courses.find(c => c.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        state.activeId = existing.id;
        renderAll();
        return;
      }
      if (state.courses.length === 1 && isBlankCourse(state.courses[0]) && /^Ramo \d+$/.test(state.courses[0].name)) {
        state.courses[0].name = cleanName;
        state.activeId = state.courses[0].id;
      } else if (state.courses.length < MAX_COURSES) {
        const added = makeCourse(cleanName);
        state.courses.push(added);
        state.activeId = added.id;
      }
      clearUndo();
      renderAll();
    }
  };

  // Event listeners
  byId('courseName').addEventListener('input', event => {
    const course = getActiveCourse();
    course.name = event.target.value.slice(0, 60);
    updateResultOnly();
  });

  RULE_KEYS.forEach(key => {
    const el = byId(key);
    const handler = () => {
      const course = getActiveCourse();
      course.rules[key] = el.value;
      updateResultOnly();
    };
    el.addEventListener('input', handler);
    if (el.tagName === 'SELECT') el.addEventListener('change', handler);
  });

  byId('resetRules').addEventListener('click', () => {
    const course = getActiveCourse();
    if (!isCustomRules(course.rules)) return;
    showUndo('Se restablecieron las reglas estándar de «' + (course.name || 'este ramo') + '».', clone(state));
    course.rules = { ...DEFAULT_RULES };
    renderAll();
  });

  byId('add').addEventListener('click', () => {
    const course = getActiveCourse();
    if (course.rows.length >= MAX_ROWS) return;
    course.rows.push(blankRow());
    renderRows(course.rows.length - 1);
  });

  byId('clear').addEventListener('click', () => {
    const course = getActiveCourse();
    showUndo('Se limpiaron las evaluaciones de «' + (course.name || 'este ramo') + '».', clone(state));
    course.rows = [blankRow()];
    renderRows(0);
  });

  byId('example').addEventListener('click', () => {
    const course = getActiveCourse();
    showUndo('Se cargó un ejemplo en «' + (course.name || 'este ramo') + '».', clone(state));
    course.rows = EXAMPLE_ROWS.map(row => [...row]);
    if (!course.name || /^Ramo \d+$/.test(course.name)) {
      course.name = 'Cálculo Diferencial (ejemplo)';
    }
    renderAll();
  });

  byId('duplicateCourse').addEventListener('click', () => {
    if (state.courses.length >= MAX_COURSES) return;
    const course = getActiveCourse();
    const copy = makeCourse((course.name || 'Ramo') + ' (copia)', clone(course.rules), clone(course.rows));
    state.courses.push(copy);
    state.activeId = copy.id;
    clearUndo();
    renderAll();
  });

  byId('deleteCourse').addEventListener('click', () => {
    const course = getActiveCourse();
    const label = course.name || 'este ramo';
    showUndo('Se eliminó «' + label + '».', clone(state));
    if (state.courses.length > 1) {
      const idx = state.courses.findIndex(c => c.id === course.id);
      state.courses.splice(idx, 1);
      state.activeId = state.courses[Math.max(0, idx - 1)].id;
    } else {
      course.name = 'Ramo 1';
      course.rules = { ...DEFAULT_RULES };
      course.rows = [blankRow()];
    }
    renderAll();
  });

  byId('undoAction').addEventListener('click', () => {
    if (!undoEntry) return;
    state = undoEntry.snapshot;
    clearUndo();
    renderAll();
  });

  byId('dismissUndo').addEventListener('click', clearUndo);

  // Export & Import JSON backups
  byId('exportGrades').addEventListener('click', () => {
    const now = new Date();
    const dateStamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')
    ].join('-');
    const payload = {
      app: 'Elementales UV',
      version: 3,
      exportedAt: now.toISOString(),
      activeId: state.activeId,
      courses: state.courses
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'elementales-notas-' + dateStamp + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  const importInput = byId('importFile');
  byId('importGrades').addEventListener('click', () => {
    importInput.value = '';
    importInput.click();
  });

  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      showUndo('El archivo supera el tamaño máximo permitido (256 KB).', clone(state));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const nextState = sanitizeState(parsed);
        if (!nextState) throw new Error('invalid');
        const previous = clone(state);
        state = nextState;
        showUndo('Se importaron ' + state.courses.length + (state.courses.length === 1 ? ' ramo.' : ' ramos.'), previous);
        renderAll();
      } catch {
        showUndo('No se pudo importar: el archivo no tiene un formato de respaldo válido de Elementales UV.', clone(state));
      }
    };
    reader.readAsText(file);
  });

  renderAll();
})();
