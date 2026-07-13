(function () {
  if (window.__sdListenerAdded) return;
  window.__sdListenerAdded = true;

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "SD_SHOW_OVERLAY") showOverlay(msg.dataUrl);
  });

  const COLORS = ["#ef4444", "#facc15", "#3b82f6", "#22c55e", "#111827", "#ffffff"];
  const LASER_HOLD_GRACE_MS = 1500; // how long to wait after pen-up before fading
  const LASER_FADE_MS = 400; // duration of the fade-out animation itself
  const LASER_COLOR = "#ff1a1a"; // punchier, more saturated red than the old #ff3b30
  const LASER_HEAD_COLOR = "#ff8066"; // brighter core for the head dot

  function showOverlay(dataUrl) {
    closeOverlay(); // discard any previous session before starting a fresh one

    const dpr = window.devicePixelRatio || 1;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const state = {
      tool: "pen",
      color: COLORS[0],
      strokes: [], // {tool, color, points:[{x,y}]}
      laserStrokes: [], // array of point arrays — each pen-down starts a new one
      laserActive: false, // pointer currently down with the laser tool
      laserRafId: null,
      laserFadeTimeout: null,
      activeStroke: null,
      activeText: null,
    };

    const restoreOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    const root = document.createElement("div");
    root.id = "sd-root";
    root.__sdRestoreOverflow = restoreOverflow;

    const bg = document.createElement("img");
    bg.id = "sd-bg";
    bg.src = dataUrl;
    bg.draggable = false;

    const drawCanvas = document.createElement("canvas");
    drawCanvas.id = "sd-draw-canvas";
    const laserCanvas = document.createElement("canvas");
    laserCanvas.id = "sd-laser-canvas";
    [drawCanvas, laserCanvas].forEach((c) => {
      c.width = vw * dpr;
      c.height = vh * dpr;
    });

    const drawCtx = drawCanvas.getContext("2d");
    drawCtx.scale(dpr, dpr);
    drawCtx.lineCap = "round";
    drawCtx.lineJoin = "round";

    const laserCtx = laserCanvas.getContext("2d");
    laserCtx.scale(dpr, dpr);

    const textLayer = document.createElement("div");
    textLayer.id = "sd-text-layer";

    const toolbar = buildToolbar(state, {
      onToolChange: (tool) => setTool(tool),
      onColorChange: (color) => {
        state.color = color;
        refreshSwatches();
      },
      onClear: () => {
        state.strokes = [];
        state.laserStrokes = [];
        state.laserActive = false;
        if (state.laserFadeTimeout) clearTimeout(state.laserFadeTimeout);
        state.laserFadeTimeout = null;
        if (state.laserRafId) cancelAnimationFrame(state.laserRafId);
        state.laserRafId = null;
        laserCtx.clearRect(0, 0, vw, vh);
        textLayer.innerHTML = "";
        redrawStrokes();
      },
      onClose: () => closeOverlay(),
    });

    const hint = document.createElement("div");
    hint.id = "sd-hint";
    hint.textContent = "Esc or ✕ to close — nothing here is ever saved";

    root.append(bg, drawCanvas, laserCanvas, textLayer, toolbar, hint);
    document.body.appendChild(root);
    window.__sdRoot = root;
    root.__sdState = state;

    function setTool(tool) {
      state.tool = tool;
      root.style.cursor = tool === "text" ? "text" : "crosshair";
      refreshToolButtons();
    }

    function refreshToolButtons() {
      toolbar.querySelectorAll("[data-tool]").forEach((btn) => {
        btn.classList.toggle("sd-active", btn.dataset.tool === state.tool);
      });
    }

    function refreshSwatches() {
      toolbar.querySelectorAll("[data-color]").forEach((btn) => {
        btn.classList.toggle("sd-active", btn.dataset.color === state.color);
      });
    }

    function toolStyle(tool, color) {
      if (tool === "highlighter") return { color, width: 18, alpha: 0.35, composite: "source-over" };
      if (tool === "eraser") return { color: "#000", width: 26, alpha: 1, composite: "destination-out" };
      return { color, width: 3, alpha: 1, composite: "source-over" }; // pen
    }

    function redrawStrokes() {
      drawCtx.clearRect(0, 0, vw, vh);
      for (const s of state.strokes) paintStroke(drawCtx, s);
    }

    function paintStroke(ctx, s) {
      if (s.points.length < 1) return;
      const style = toolStyle(s.tool, s.color);
      ctx.save();
      ctx.globalAlpha = style.alpha;
      ctx.globalCompositeOperation = style.composite;
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width;
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i].x, s.points[i].y);
      if (s.points.length === 1) ctx.lineTo(s.points[0].x + 0.1, s.points[0].y + 0.1);
      ctx.stroke();
      ctx.restore();
    }

    function localPoint(e) {
      const rect = root.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    function commitActiveTextIfAny() {
      if (state.activeText) {
        state.activeText.classList.remove("sd-editing");
        state.activeText.contentEditable = "false";
        if (!state.activeText.textContent.trim()) state.activeText.remove();
        state.activeText = null;
      }
    }

    // Draws every laser stroke as its own smoothed path (no per-point
    // "beads", and no line connecting separate pen-down segments), plus a
    // bright head dot at the very latest point. `alphaMul` scales the
    // whole thing, used to fade it out after pen-up.
    function renderLaser(alphaMul) {
      laserCtx.clearRect(0, 0, vw, vh);
      const strokes = state.laserStrokes;
      if (strokes.length === 0 || alphaMul <= 0) return;

      for (const pts of strokes) {
        if (pts.length === 0) continue;
        laserCtx.save();
        laserCtx.globalAlpha = alphaMul;
        laserCtx.strokeStyle = LASER_COLOR;
        laserCtx.lineWidth = 6;
        laserCtx.lineCap = "round";
        laserCtx.lineJoin = "round";
        laserCtx.shadowColor = LASER_COLOR;
        laserCtx.shadowBlur = 20;

        if (pts.length === 1) {
          laserCtx.beginPath();
          laserCtx.arc(pts[0].x, pts[0].y, 3, 0, Math.PI * 2);
          laserCtx.fillStyle = LASER_COLOR;
          laserCtx.fill();
        } else {
          // Quadratic-curve through midpoints for a smooth continuous line
          // even when consecutive samples are far apart from a fast swipe.
          laserCtx.beginPath();
          laserCtx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length - 1; i++) {
            const mx = (pts[i].x + pts[i + 1].x) / 2;
            const my = (pts[i].y + pts[i + 1].y) / 2;
            laserCtx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
          }
          laserCtx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
          laserCtx.stroke();
        }
        laserCtx.restore();
      }

      const lastStroke = strokes[strokes.length - 1];
      const head = lastStroke[lastStroke.length - 1];
      if (head) {
        laserCtx.save();
        laserCtx.globalAlpha = alphaMul;
        laserCtx.fillStyle = LASER_HEAD_COLOR;
        laserCtx.shadowColor = LASER_COLOR;
        laserCtx.shadowBlur = 24;
        laserCtx.beginPath();
        laserCtx.arc(head.x, head.y, 6, 0, Math.PI * 2);
        laserCtx.fill();
        laserCtx.restore();
      }
    }

    // Called on pen-up: wait LASER_HOLD_GRACE_MS untouched, then fade the
    // trail out over LASER_FADE_MS. Cancelled/resumed from if the user
    // starts writing again before the grace period elapses.
    function scheduleLaserFade() {
      state.laserFadeTimeout = setTimeout(() => {
        state.laserFadeTimeout = null;
        const fadeStart = performance.now();
        const tick = () => {
          const alpha = Math.max(0, 1 - (performance.now() - fadeStart) / LASER_FADE_MS);
          renderLaser(alpha);
          if (alpha > 0) {
            state.laserRafId = requestAnimationFrame(tick);
          } else {
            state.laserRafId = null;
            state.laserStrokes = [];
            laserCtx.clearRect(0, 0, vw, vh);
          }
        };
        state.laserRafId = requestAnimationFrame(tick);
      }, LASER_HOLD_GRACE_MS);
    }

    function cancelLaserFade() {
      if (state.laserFadeTimeout) {
        clearTimeout(state.laserFadeTimeout);
        state.laserFadeTimeout = null;
      }
      if (state.laserRafId) {
        cancelAnimationFrame(state.laserRafId);
        state.laserRafId = null;
      }
    }

    root.addEventListener("pointerdown", (e) => {
      if (e.target.closest("#sd-toolbar")) return;
      const pt = localPoint(e);

      if (state.tool === "text") {
        commitActiveTextIfAny();
        const node = document.createElement("div");
        node.className = "sd-text-node sd-editing";
        node.contentEditable = "true";
        node.style.left = pt.x + "px";
        node.style.top = pt.y + "px";
        node.style.color = state.color === "#ffffff" ? "#111827" : state.color;
        textLayer.appendChild(node);
        node.focus();
        state.activeText = node;
        node.addEventListener("blur", () => {
          if (!node.textContent.trim()) node.remove();
          node.classList.remove("sd-editing");
          node.contentEditable = "false";
          if (state.activeText === node) state.activeText = null;
        });
        return;
      }

      commitActiveTextIfAny();

      if (state.tool === "laser") {
        cancelLaserFade(); // keep existing strokes visible instead of restarting the trail
        state.laserActive = true;
        state.laserStrokes.push([pt]); // new pen-down = new segment, never joined to the last one
        renderLaser(1);
        root.setPointerCapture(e.pointerId);
        return;
      }

      const stroke = { tool: state.tool, color: state.color, points: [pt] };
      state.activeStroke = stroke;
      state.strokes.push(stroke);
      root.setPointerCapture(e.pointerId);
    });

    root.addEventListener("pointermove", (e) => {
      if (e.buttons !== 1) return;

      // Use coalesced events so fast swipes don't leave gaps between the
      // few pointermove events the browser actually dispatches.
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      const list = events && events.length ? events : [e];

      if (state.tool === "laser" && state.laserActive) {
        const current = state.laserStrokes[state.laserStrokes.length - 1];
        for (const ev of list) current.push(localPoint(ev));
        renderLaser(1);
        return;
      }

      if (state.activeStroke) {
        for (const ev of list) state.activeStroke.points.push(localPoint(ev));
        redrawStrokes();
      }
    });

    function endStroke() {
      state.activeStroke = null;
      if (state.laserActive) {
        state.laserActive = false;
        scheduleLaserFade();
      }
    }
    root.addEventListener("pointerup", endStroke);
    root.addEventListener("pointercancel", endStroke);

    function onKeydown(e) {
      if (e.key === "Escape") closeOverlay();
    }
    document.addEventListener("keydown", onKeydown, true);
    root.__sdKeydownHandler = onKeydown;

    refreshToolButtons();
    refreshSwatches();
  }

  function buildToolbar(state, handlers) {
    const bar = document.createElement("div");
    bar.id = "sd-toolbar";

    const tools = [
      { tool: "pen", label: "✏️", title: "Pen" },
      { tool: "highlighter", label: "🖍️", title: "Highlighter" },
      { tool: "laser", label: "🔴", title: "Laser pointer" },
      { tool: "text", label: "T", title: "Text" },
      { tool: "eraser", label: "🧹", title: "Eraser" },
    ];

    for (const t of tools) {
      const btn = document.createElement("button");
      btn.className = "sd-btn";
      btn.dataset.tool = t.tool;
      btn.title = t.title;
      btn.textContent = t.label;
      btn.addEventListener("click", () => handlers.onToolChange(t.tool));
      bar.appendChild(btn);
    }

    const sep1 = document.createElement("div");
    sep1.className = "sd-sep";
    bar.appendChild(sep1);

    for (const c of ["#ef4444", "#facc15", "#3b82f6", "#22c55e", "#111827", "#ffffff"]) {
      const sw = document.createElement("button");
      sw.className = "sd-swatch";
      sw.dataset.color = c;
      sw.style.background = c;
      if (c === "#ffffff") sw.style.boxShadow = "inset 0 0 0 1px rgba(0,0,0,0.3)";
      sw.title = c;
      sw.addEventListener("click", () => handlers.onColorChange(c));
      bar.appendChild(sw);
    }

    const sep2 = document.createElement("div");
    sep2.className = "sd-sep";
    bar.appendChild(sep2);

    const clearBtn = document.createElement("button");
    clearBtn.className = "sd-btn";
    clearBtn.title = "Clear all";
    clearBtn.textContent = "🗑️";
    clearBtn.addEventListener("click", () => handlers.onClear());
    bar.appendChild(clearBtn);

    const closeBtn = document.createElement("button");
    closeBtn.className = "sd-btn";
    closeBtn.title = "Close (Esc)";
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => handlers.onClose());
    bar.appendChild(closeBtn);

    return bar;
  }

  function closeOverlay() {
    const root = window.__sdRoot;
    if (!root) return;
    if (root.__sdKeydownHandler) {
      document.removeEventListener("keydown", root.__sdKeydownHandler, true);
    }
    if (root.__sdState) {
      if (root.__sdState.laserFadeTimeout) clearTimeout(root.__sdState.laserFadeTimeout);
      if (root.__sdState.laserRafId) cancelAnimationFrame(root.__sdState.laserRafId);
    }
    document.documentElement.style.overflow = root.__sdRestoreOverflow || "";
    root.remove();
    window.__sdRoot = null;
  }
})();
