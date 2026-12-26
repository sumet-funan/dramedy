// The colour theme: a palette from themes.css, and light, dark or whatever the device
// uses. This is a plain script in the head, not a module, so that the colours are set
// before anything is drawn. The app reads it as dramedyTheme.
(() => {
  const PALETTES = ['field', 'twilight', 'sea', 'tea', 'mono'];
  const MODES = ['auto', 'light', 'dark'];
  const PALETTE_KEY = 'dramedy-palette';
  const MODE_KEY = 'dramedy-theme';
  const deviceDark = globalThis.matchMedia?.('(prefers-color-scheme: dark)');

  function saved(key, options) {
    try {
      const value = localStorage.getItem(key);
      return options.includes(value) ? value : options[0];
    } catch {
      return options[0];
    }
  }

  function keep(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private windows can block storage, and the choice then lasts for this visit.
    }
  }

  let palette = saved(PALETTE_KEY, PALETTES);
  let mode = saved(MODE_KEY, MODES);

  function apply() {
    const page = globalThis.document?.documentElement;
    if (!page) return;
    page.dataset.palette = palette;
    page.dataset.theme = mode === 'auto' ? (deviceDark?.matches ? 'dark' : 'light') : mode;
    // A home screen keeps the icon it was given when the app was added there.
    document.querySelector('link[rel="icon"]')?.setAttribute('href', `icons/${palette}.svg`);
    document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', `icons/${palette}.png`);
    // The browser's own bar takes the colour of the sky.
    const sky = getComputedStyle(page).getPropertyValue('--sky-top').trim();
    if (sky) {
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => { meta.content = sky; });
    }
  }

  globalThis.dramedyTheme = {
    palettes: PALETTES,
    modes: MODES,
    get palette() { return palette; },
    get mode() { return mode; },
    setPalette(id) {
      if (!PALETTES.includes(id)) return;
      palette = id;
      keep(PALETTE_KEY, id);
      apply();
    },
    setMode(id) {
      if (!MODES.includes(id)) return;
      mode = id;
      keep(MODE_KEY, id);
      apply();
    },
  };

  deviceDark?.addEventListener?.('change', apply);
  apply();
})();
