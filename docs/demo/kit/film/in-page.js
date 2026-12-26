// Runs in the page before its own code: draws a pointer, which a headless browser does not show,
// scrolls gently, notes when things appear, and stands in for a voice of the browser that is silent.
(() => {
  const noted = {};
  window.__noted = noted;

  /**
   * Notes the first time something is there, and the first time it has gone again.
   *
   * @param {string} selector - What to look for.
   * @param {string} name - What to call it.
   */
  const watch = (selector, name) => {
    const isThere = document.querySelector(selector) !== null;
    if (isThere && noted[name] === undefined) {
      noted[name] = Date.now();
    } else if (!isThere && noted[name] !== undefined && noted[`${name}-gone`] === undefined) {
      noted[`${name}-gone`] = Date.now();
    }
  };

  const pointer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', 'M1 1 L1 19 L6 14.5 L9 21.5 L12 20.2 L9 13.5 L15.5 13.5 Z');
  shape.setAttribute('fill', '#111');
  shape.setAttribute('stroke', '#fff');
  shape.setAttribute('stroke-width', '1.5');
  pointer.append(shape);
  pointer.setAttribute('width', '18');
  pointer.setAttribute('height', '24');
  Object.assign(pointer.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    zIndex: '2147483647',
    pointerEvents: 'none',
    visibility: 'hidden',
  });
  addEventListener(
    'mousemove',
    ({ clientX, clientY }) => {
      pointer.style.visibility = 'visible';
      pointer.style.transform = `translate(${clientX}px, ${clientY}px)`;
    },
    true,
  );
  new MutationObserver(() => {
    if (document.body && !pointer.isConnected) {
      document.documentElement.append(pointer);
    }
    watch('.landing', 'shown');
    watch('.nudge-line', 'nudge');
  }).observe(document, { childList: true, subtree: true });

  /**
   * Scrolls gently.
   *
   * @param {number} top - Where to.
   * @param {number} ms - How long it takes.
   * @returns {Promise<void>} Kept once it is there.
   */
  window.__scroll = (top, ms) =>
    new Promise((resolve) => {
      const from = window.scrollY;
      const to = Math.min(top, document.documentElement.scrollHeight - window.innerHeight);
      const began = performance.now();
      const step = (now) => {
        const share = Math.min((now - began) / ms, 1);
        const eased = ms > 5000 ? share : share * share * (3 - 2 * share);
        window.scrollTo(0, from + (to - from) * eased);
        if (share < 1) {
          requestAnimationFrame(step);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(step);
    });

  /** How long the silent voice takes over a question. The script keeps six seconds. */
  const SAYS_MS = 6000;
  const voice = { name: 'stand-in', lang: 'en-GB', localService: true, default: true };
  let timer;
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {} });
  Object.defineProperty(window, 'speechSynthesis', {
    value: {
      addEventListener() {},
      removeEventListener() {},
      getVoices: () => [voice],
      cancel: () => clearTimeout(timer),
      speak(utterance) {
        timer = setTimeout(() => {
          utterance.onstart?.();
          timer = setTimeout(() => utterance.onend?.(), SAYS_MS);
        }, 100);
      },
    },
  });
})();
