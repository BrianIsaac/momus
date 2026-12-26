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
  pointer.setAttribute('viewBox', '0 0 18 24');
  shape.setAttribute('fill', '#111');
  shape.setAttribute('stroke', '#fff');
  shape.setAttribute('stroke-width', '1.5');
  pointer.append(shape);
  pointer.setAttribute('width', '12');
  pointer.setAttribute('height', '16');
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
    watch('.feedback-quote', 'written');
  }).observe(document, { childList: true, subtree: true });

  /**
   * Lists the lines of text and the controls that can be seen, with where they are in the window. What a
   * box hides of its own content does not count.
   *
   * @returns {{ name: string, top: number, bottom: number }[]} Each with its edges.
   */
  const listShown = () => {
    const shown = [];
    const keep = (name, element, { top, bottom, width }) => {
      let edges = [top, bottom];
      for (let box = element; box && box !== document.body; box = box.parentElement) {
        if (getComputedStyle(box).overflowY !== 'visible') {
          const around = box.getBoundingClientRect();
          edges = [Math.max(edges[0], around.top), Math.min(edges[1], around.bottom)];
        }
      }
      if (width > 0 && edges[1] - edges[0] > 1) {
        shown.push({ name, top: edges[0], bottom: edges[1] });
      }
    };
    for (const control of document.querySelectorAll('button, input, select, textarea, video')) {
      keep(control.textContent || control.id, control, control.getBoundingClientRect());
    }
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const line of range.getClientRects()) {
        // A line of text begins above its letters, and ends a little below their tails.
        const above = line.height * 0.18;
        const letters = { top: line.top + above, bottom: line.bottom - 1, width: line.width };
        keep(text.data.trim().slice(0, 40), text.parentElement, letters);
      }
    }
    return shown;
  };

  /**
   * Names what an edge of the window would cut in two.
   *
   * @param {{ name: string, top: number, bottom: number }[]} shown - What can be seen.
   * @param {number} by - How much further down the page would be.
   * @param {number} room - How far from an edge everything has to stay.
   * @returns {string[]} The names.
   */
  const listCut = (shown, by, room) =>
    shown
      .filter(({ top, bottom }) =>
        [0, window.innerHeight].some((edge) => top - by - room < edge && bottom - by + room > edge),
      )
      .map(({ name }) => name);

  /**
   * Finds the place nearest to one where no edge of the window cuts a line or a control.
   *
   * @param {number} top - The place that is wanted.
   * @returns {number} The place that was found, or the one that was wanted if there is none near it.
   */
  const findPlace = (top) => {
    const most = document.documentElement.scrollHeight - window.innerHeight;
    const shown = listShown();
    let found = Math.min(Math.max(top, 0), most);
    let least = Number.POSITIVE_INFINITY;
    for (const room of [8, 4, 0]) {
      for (let away = -60; away <= 60; away += 1) {
        const place = Math.round(top) + away;
        // To stand close to an edge is as bad as to be some way from the place that is wanted.
        const cost = Math.abs(away) + 3 * (8 - room);
        const isThere = place >= 0 && place <= most;
        if (isThere && cost < least && listCut(shown, place - window.scrollY, room).length === 0) {
          found = place;
          least = cost;
        }
      }
    }
    return found;
  };

  /** What was cut while the page stood still, with for how long and when it was last seen so. */
  window.__cut = {};
  let scrolling = 0;
  const LOOK_MS = 100;
  setInterval(() => {
    if (document.body && scrolling === 0) {
      for (const name of new Set(listCut(listShown(), 0, 0))) {
        const { ms = 0 } = window.__cut[name] ?? {};
        window.__cut[name] = { ms: ms + LOOK_MS, last: Date.now() };
      }
    }
  }, LOOK_MS);

  /**
   * Scrolls gently to the place nearest to one where nothing is cut.
   *
   * @param {number} top - Where to.
   * @param {number} ms - How long it takes.
   * @returns {Promise<void>} Kept once it is there.
   */
  window.__scroll = (top, ms) =>
    new Promise((resolve) => {
      const from = window.scrollY;
      const to = findPlace(top);
      scrolling += 1;
      const began = performance.now();
      const step = (now) => {
        const share = ms > 0 ? Math.min(Math.max((now - began) / ms, 0), 1) : 1;
        const eased = share * share * (3 - 2 * share);
        window.scrollTo(0, from + (to - from) * eased);
        if (share < 1) {
          requestAnimationFrame(step);
        } else {
          scrolling -= 1;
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
