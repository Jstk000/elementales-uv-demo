# Elementales UV

Sitio web de apoyo entre pares para estudiantes de **Ingeniería Civil Industrial de la Universidad de Valparaíso**.

## Espacios separados en la aplicación

- **Inicio (`#inicio`)** — Bienvenida, resumen en vivo de tus herramientas y acceso limpio a cada espacio.
- **Malla y Materiales (`#materiales`)** — Malla curricular interactiva de los **11 semestres** de Ingeniería Civil Industrial UV, buscable por nombre cotidiano del ramo (sin depender de siglas), con vista completa o por semestre, panel de detalle, integración directa con la calculadora y sección separada para colecciones generales (Biblioteca digital y Logos UV).
- **Calculadora de notas (`#calculadora`)** — Gestión de varios ramos simultáneos con reglas independientes, resumen general del semestre, estado académico por colores y texto, deshacer cambios y respaldo portable en JSON.
- **Pomodoro (`#pomodoro`)** — Bloques configurables (`15–50 min`), contador de minutos estudiados hoy, progreso en vivo en la pestaña y en la barra superior mientras navegas otros espacios.
- **Comunidad y Proyecto (`#comunidad`)** — Acceso a Discord, Instagram, correo de aportes, misión/valores, equipo, preguntas frecuentes y nota de privacidad local.

## Estructura de archivos

- `index.html` — Estructura de vistas separadas, metadatos SEO/Open Graph y política CSP estricta.
- `404.html` — Página de error personalizada para GitHub Pages.
- `styles.css` — Estilos editoriales (modo claro/oscuro, malla interactiva y estados académicos AAA).
- `theme-init.js` — Inicialización temprana del tema para evitar parpadeos al cargar.
- `materials.js` — Malla completa de 11 semestres y colecciones (única fuente de verdad).
- `site.js` — Navegación por vistas, malla interactiva, filtros, detección offline y PWA.
- `grades.js` — Calculadora de notas multirramo con aritmética exacta en enteros y migración desde v2.
- `timer.js` — Temporizador Pomodoro con registro diario local.
- `manifest.webmanifest` y `sw.js` — Instalación PWA y funcionamiento sin conexión.
- `MANTENCION.md` — Guía rápida para sumar nuevos enlaces de ramos, semestres o integrantes.

## Probar localmente

```powershell
python -m http.server 4173 --bind 127.0.0.1
```

Luego abre `http://127.0.0.1:4173/` en tu navegador.
