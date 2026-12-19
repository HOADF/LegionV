// Локальный просмотрщик снимков: открытие, масштаб, перемещение и возврат к странице.
(() => {
  "use strict";

  function init() {
    const thumbnails = [...document.querySelectorAll("img.zoom-img")];
    if (!thumbnails.length) return;

    const dialog = document.createElement("dialog");
    dialog.className = "zoom-overlay";
    dialog.setAttribute("aria-label", "Просмотр изображения");

    if (typeof dialog.showModal !== "function") {
      // На старом браузере остаётся доступен встроенный просмотр оригинала.
      for (const thumbnail of thumbnails) {
        thumbnail.tabIndex = 0;
        thumbnail.setAttribute("role", "button");
        thumbnail.setAttribute("aria-label", thumbnail.alt ? "Открыть: " + thumbnail.alt : "Открыть изображение");
        const openOriginal = () => window.location.assign(thumbnail.currentSrc || thumbnail.src);
        thumbnail.addEventListener("click", openOriginal);
        thumbnail.addEventListener("keydown", event => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openOriginal();
          }
        });
      }
      return;
    }

    dialog.innerHTML = `
      <div class="zoom-toolbar">
        <button type="button" class="zoom-control" data-zoom="out" aria-label="Уменьшить">−</button>
        <span class="zoom-level" aria-live="polite" aria-atomic="true">100%</span>
        <button type="button" class="zoom-control" data-zoom="in" aria-label="Увеличить">+</button>
        <button type="button" class="zoom-control zoom-reset" data-zoom="reset" aria-label="Исходный размер">Сброс</button>
        <button type="button" class="zoom-control zoom-close" data-zoom="close" aria-label="Закрыть просмотр">×</button>
      </div>
      <div class="zoom-stage" tabindex="0" role="region" aria-label="Изображение. Масштаб двумя пальцами или колёсиком, перемещение стрелками или перетаскиванием">
        <img class="zoom-full-image" draggable="false" alt="">
        <p class="zoom-message" role="status" hidden></p>
      </div>`;
    document.body.append(dialog);

    const stage = dialog.querySelector(".zoom-stage");
    const image = dialog.querySelector(".zoom-full-image");
    const level = dialog.querySelector(".zoom-level");
    const message = dialog.querySelector(".zoom-message");
    const zoomOut = dialog.querySelector('[data-zoom="out"]');
    const zoomIn = dialog.querySelector('[data-zoom="in"]');
    const reset = dialog.querySelector('[data-zoom="reset"]');
    const close = dialog.querySelector('[data-zoom="close"]');

    const MIN = 1;
    const MAX = 6;
    const STEP = 1.4;
    const EPS = 0.0001;
    let scale = MIN, panX = 0, panY = 0;
    let baseW = 0, baseH = 0, stageW = 0, stageH = 0;
    let trigger = null, savedScroll = null;
    const pointers = new Map();
    let tapCandidate = null, lastTap = null, lastTouchAt = -Infinity;

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const midpoint = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
    const center = () => ({x: stageW / 2, y: stageH / 2});
    function point(event) {
      const rect = stage.getBoundingClientRect();
      return {x: event.clientX - rect.left, y: event.clientY - rect.top};
    }

    function updateButtons() {
      const ready = baseW > 0 && baseH > 0;
      const percent = Math.round(scale * 100) + "%";
      if (level.textContent !== percent) level.textContent = percent;
      zoomOut.disabled = !ready || scale <= MIN + EPS;
      zoomIn.disabled = !ready || scale >= MAX - EPS;
      reset.disabled = !ready || (scale <= MIN + EPS && !panX && !panY);
    }

    function render() {
      const maxX = Math.max(0, (baseW * scale - stageW) / 2);
      const maxY = Math.max(0, (baseH * scale - stageH) / 2);
      panX = clamp(panX, -maxX, maxX);
      panY = clamp(panY, -maxY, maxY);
      const x = (stageW - baseW * scale) / 2 + panX;
      const y = (stageH - baseH * scale) / 2 + panY;
      // Единственный владелец transform; масштаб и центрирование не конфликтуют.
      image.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
      stage.classList.toggle("can-pan", maxX > 0 || maxY > 0);
      updateButtons();
    }

    function fit() {
      if (!dialog.open || !image.naturalWidth || !image.naturalHeight) return;
      const rect = stage.getBoundingClientRect();
      stageW = rect.width;
      stageH = rect.height;
      if (!stageW || !stageH) return;
      const previousFit = baseW;
      const ratio = Math.min(stageW / image.naturalWidth, stageH / image.naturalHeight, 1);
      baseW = image.naturalWidth * ratio;
      baseH = image.naturalHeight * ratio;
      if (previousFit > 0) {
        panX *= baseW / previousFit;
        panY *= baseW / previousFit;
      }
      image.style.width = baseW + "px";
      image.style.height = baseH + "px";
      image.hidden = false;
      message.hidden = true;
      render();
    }

    function zoomAt(requestedScale, from = center(), to = from) {
      if (!baseW || !baseH) return;
      const next = clamp(requestedScale, MIN, MAX);
      const ratio = next / scale;
      panX = panX * ratio + (to.x - stageW / 2) - (from.x - stageW / 2) * ratio;
      panY = panY * ratio + (to.y - stageH / 2) - (from.y - stageH / 2) * ratio;
      scale = next;
      render();
    }

    function resetZoom() {
      scale = MIN;
      panX = 0;
      panY = 0;
      render();
    }

    function clearPointers() {
      for (const id of pointers.keys()) {
        if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
      }
      pointers.clear();
      tapCandidate = null;
      lastTap = null;
      stage.classList.remove("is-dragging");
    }

    function openViewer(thumbnail) {
      if (dialog.open || trigger) return;
      trigger = thumbnail;
      savedScroll = {x: window.scrollX, y: window.scrollY};
      document.body.style.setProperty("--zoom-scroll-top", -savedScroll.y + "px");
      document.documentElement.classList.add("zoom-open");
      document.body.classList.add("zoom-open");
      scale = MIN;
      panX = panY = 0;
      baseW = baseH = stageW = stageH = 0;
      clearPointers();
      lastTouchAt = -Infinity;

      image.hidden = true;
      image.alt = thumbnail.alt;
      image.removeAttribute("style");
      message.textContent = "Загрузка изображения…";
      message.hidden = false;
      updateButtons();
      dialog.showModal();
      close.focus({preventScroll: true});
      image.src = thumbnail.currentSrc || thumbnail.src;
      if (image.complete && image.naturalWidth) fit();
    }

    function restorePage() {
      clearPointers();
      image.removeAttribute("src");
      document.documentElement.classList.remove("zoom-open");
      document.body.classList.remove("zoom-open");
      document.body.style.removeProperty("--zoom-scroll-top");
      if (savedScroll) {
        window.scrollTo({left: savedScroll.x, top: savedScroll.y, behavior: "instant"});
      }
      if (trigger && trigger.isConnected) trigger.focus({preventScroll: true});
      trigger = null;
      savedScroll = null;
    }

    image.addEventListener("load", fit);
    image.addEventListener("error", () => {
      if (!dialog.open) return;
      baseW = baseH = 0;
      image.hidden = true;
      message.textContent = "Не удалось открыть изображение.";
      message.hidden = false;
      updateButtons();
    });

    zoomOut.addEventListener("click", () => zoomAt(scale / STEP));
    zoomIn.addEventListener("click", () => zoomAt(scale * STEP));
    reset.addEventListener("click", resetZoom);
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => {
      event.preventDefault();
      dialog.close();
    });
    dialog.addEventListener("close", restorePage);

    stage.addEventListener("pointerdown", event => {
      if (!baseW || (event.pointerType === "mouse" && event.button !== 0)) return;
      // Двух пальцев достаточно; дополнительный контакт не меняет жест.
      if (pointers.size >= 2) return;
      const p = point(event);
      pointers.set(event.pointerId, p);
      stage.setPointerCapture(event.pointerId);
      if (event.pointerType === "touch") lastTouchAt = performance.now();
      if (pointers.size === 1 && event.pointerType === "touch") {
        tapCandidate = {id: event.pointerId, start: p, time: performance.now()};
      } else {
        tapCandidate = null;
        lastTap = null;
      }
      stage.classList.add("is-dragging");
    });

    stage.addEventListener("pointermove", event => {
      if (!pointers.has(event.pointerId)) return;
      const before = [...pointers.values()];
      const previous = pointers.get(event.pointerId);
      const p = point(event);
      pointers.set(event.pointerId, p);
      if (tapCandidate && distance(tapCandidate.start, p) > 8) tapCandidate = null;
      if (pointers.size === 2) {
        const after = [...pointers.values()];
        const oldDistance = distance(before[0], before[1]);
        const newDistance = distance(after[0], after[1]);
        if (oldDistance > 1 && newDistance > 1) {
          zoomAt(scale * newDistance / oldDistance, midpoint(before[0], before[1]), midpoint(after[0], after[1]));
        }
      } else {
        panX += p.x - previous.x;
        panY += p.y - previous.y;
        render();
      }
    });

    function finishPointer(event, cancelled = false) {
      if (!pointers.has(event.pointerId)) return;
      if (!cancelled && event.pointerType === "touch" && tapCandidate && tapCandidate.id === event.pointerId) {
        const p = point(event);
        const now = performance.now();
        if (now - tapCandidate.time < 300 && distance(p, tapCandidate.start) <= 8) {
          if (lastTap && now - lastTap.time < 350 && distance(p, lastTap.point) <= 30) {
            if (scale > MIN + EPS) resetZoom();
            else zoomAt(2.5, p);
            lastTap = null;
          } else {
            lastTap = {point: p, time: now};
          }
        } else {
          lastTap = null;
        }
      } else if (cancelled) {
        lastTap = null;
      }
      pointers.delete(event.pointerId);
      if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
      tapCandidate = null;
      if (!pointers.size) stage.classList.remove("is-dragging");
    }
    stage.addEventListener("pointerup", event => finishPointer(event));
    stage.addEventListener("pointercancel", event => finishPointer(event, true));
    stage.addEventListener("lostpointercapture", event => finishPointer(event, true));

    stage.addEventListener("dblclick", event => {
      // Touch-двойное касание уже обработано pointerup.
      if (performance.now() - lastTouchAt < 500) return;
      if (scale > MIN + EPS) resetZoom();
      else zoomAt(2.5, point(event));
    });
    stage.addEventListener("wheel", event => {
      if (!baseW) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stageH : 1);
      zoomAt(scale * Math.exp(clamp(-delta * 0.002, -2, 2)), point(event));
    }, {passive: false});

    dialog.addEventListener("keydown", event => {
      const step = 48;
      if (event.key === "+" || event.key === "=") zoomAt(scale * STEP);
      else if (event.key === "-") zoomAt(scale / STEP);
      else if (event.key === "0") resetZoom();
      else if (event.key === "ArrowLeft") { panX -= step; render(); }
      else if (event.key === "ArrowRight") { panX += step; render(); }
      else if (event.key === "ArrowUp") { panY -= step; render(); }
      else if (event.key === "ArrowDown") { panY += step; render(); }
      else return;
      event.preventDefault();
    });

    if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(stage);
    else window.addEventListener("resize", fit);

    for (const thumbnail of thumbnails) {
      thumbnail.tabIndex = 0;
      thumbnail.setAttribute("role", "button");
      thumbnail.setAttribute("aria-haspopup", "dialog");
      thumbnail.setAttribute("aria-label", thumbnail.alt ? "Увеличить: " + thumbnail.alt : "Увеличить изображение");
      thumbnail.addEventListener("click", () => openViewer(thumbnail));
      thumbnail.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openViewer(thumbnail);
        }
      });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once: true});
  else init();
})();
