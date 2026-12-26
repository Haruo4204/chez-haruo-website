(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const REPO = "Haruo4204/chez-haruo";
  const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let activeFilter = "all";
  let activeSource = "all";
  let favorites = new Set(["celeste", "stardew"]);
  let selectedCardId = null;
  let toastTimer;

  const toast = message => {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
  };

  // Mobile navigation
  const toggle = $(".menu-toggle");
  const nav = $("#primary-nav");
  if (toggle && nav) {
    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!expanded));
      nav.classList.toggle("is-open", !expanded);
    });
    $$("a", nav).forEach(link =>
      link.addEventListener("click", () => {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      })
    );
  }
  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  // Scroll-triggered entrance animations
  const revealItems = $$(".reveal");
  if ("IntersectionObserver" in window && !reducedMotion) {
    const observer = new IntersectionObserver(
      entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            entry.target.classList.add("visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -30px 0px" }
    );
    revealItems.forEach(item => observer.observe(item));
  } else {
    revealItems.forEach(item => item.classList.add("visible"));
  }

  // Subtle GPU-accelerated 3D tilt on the hero app preview
  const heroPreview = $("#hero-preview");
  if (heroPreview && !reducedMotion && window.matchMedia("(pointer: fine)").matches) {
    let rafId = 0;
    heroPreview.addEventListener("pointermove", event => {
      const rect = heroPreview.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        heroPreview.style.setProperty("--rx", `${(-y * 3.2).toFixed(2)}deg`);
        heroPreview.style.setProperty("--ry", `${(x * 3.2).toFixed(2)}deg`);
      });
    });
    heroPreview.addEventListener("pointerleave", () => {
      cancelAnimationFrame(rafId);
      heroPreview.style.setProperty("--rx", "1.5deg");
      heroPreview.style.setProperty("--ry", "0deg");
    });
  }

  // Interactive demo library
  const cards = $$(".game-card");
  const grid = $("#game-grid");
  const search = $("#game-search");
  const sort = $("#game-sort");
  const empty = $("#empty-state");
  const favoriteCount = $("#favorite-count");
  const count = $("#library-count");
  const demoStatusLine = $("#demo-status-line");

  const inspector = $("#game-inspector");
  const inspectorSource = $("#inspector-source");
  const inspectorTitle = $("#inspector-title");
  const inspectorGenre = $("#inspector-genre");
  const inspectorDrive = $("#inspector-drive");
  const inspectorSize = $("#inspector-size");
  const inspectorAch = $("#inspector-ach");
  const inspectorLast = $("#inspector-last");
  const inspectorLaunch = $("#inspector-launch");
  const inspectorClose = $("#inspector-close");

  const playingCount = $("#playing-count");
  const defaultOrder = ["hades", "celeste", "stardew", "alanwake", "valorant", "hollow"];
  const defaultLast = new Map(cards.map(card => [card.dataset.gameId, card.dataset.last]));
  const idleStatus = "DEMO · NO REAL GAMES ARE STARTED";
  let recentOrder = [...defaultOrder];

  // One pretend session at a time: starting -> playing -> stopped.
  let session = null;
  const cardById = id => cards.find(card => card.dataset.gameId === id);
  const titleOf = card => $("h4", card).textContent;

  const paintSession = () => {
    cards.forEach(card => {
      const mine = session?.id === card.dataset.gameId;
      const playing = mine && session.playing;
      card.classList.toggle("is-playing", Boolean(playing));
      $(".playing-badge", card).hidden = !playing;
      const button = $(".game-action", card);
      button.textContent = playing ? "■ Stop" : mine ? "Starting…" : "▶ Play";
      button.setAttribute("aria-label", `${playing ? "Stop" : mine ? "Starting" : "Play"} ${titleOf(card)} (demo)`);
      if (selectedCardId === card.dataset.gameId) {
        inspectorLaunch.textContent = button.textContent;
        inspectorLast.textContent = playing ? "Playing now" : card.dataset.last || "—";
      }
    });
    playingCount.textContent = session?.playing ? "1" : "0";
  };

  const paintClock = () => {
    if (!session) {
      demoStatusLine.textContent = idleStatus;
      return;
    }
    const name = titleOf(cardById(session.id)).toUpperCase();
    if (!session.playing) {
      demoStatusLine.textContent = `DEMO · STARTING ${name}…`;
      return;
    }
    const seconds = Math.floor((Date.now() - session.startedAt) / 1000);
    const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    demoStatusLine.textContent = `DEMO · PLAYING ${name} · ${clock}`;
  };

  const endSession = () => {
    if (!session) return null;
    clearTimeout(session.startTimer);
    clearInterval(session.clockTimer);
    const card = cardById(session.id);
    if (session.playing) {
      card.dataset.last = "Just now";
      recentOrder = [session.id, ...recentOrder.filter(id => id !== session.id)];
    }
    session = null;
    return card;
  };

  const togglePlay = card => {
    const id = card.dataset.gameId;
    if (session?.id === id) {
      if (!session.playing) return;
      const focused = document.activeElement;
      endSession();
      paintSession();
      paintClock();
      updateLibrary();
      if (focused?.isConnected) focused.focus({ preventScroll: true });
      toast(`${titleOf(card)} stopped. The real app adds this time to your hours.`);
      return;
    }
    endSession();
    const next = { id, playing: false };
    session = next;
    next.startTimer = setTimeout(() => {
      next.playing = true;
      next.startedAt = Date.now();
      next.clockTimer = setInterval(paintClock, 1000);
      paintSession();
      paintClock();
      updateLibrary();
      toast(`Demo: pretending to play ${titleOf(card)}.`);
    }, 900);
    paintSession();
    paintClock();
    updateLibrary();
  };

  const hour = new Date().getHours();
  setGreeting(hour < 5 || hour >= 18 ? "Good evening" : hour < 12 ? "Good morning" : "Good afternoon");
  function setGreeting(text) {
    const el = $("#demo-greeting");
    if (el) el.textContent = `${text}, Player.`;
  }
  if (/Mac|iPhone|iPad/.test(navigator.platform)) {
    $$("#cmd-trigger kbd, #playground-cmd-btn").forEach(el => {
      el.textContent = "⌘K";
    });
  }

  const openInspector = card => {
    if (!inspector || !card) return;
    selectedCardId = card.dataset.gameId;
    cards.forEach(item => item.classList.toggle("is-selected", item === card));
    const title = $("h4", card).textContent;
    inspectorSource.textContent = (card.dataset.source || "local").toUpperCase();
    inspectorTitle.textContent = title;
    inspectorGenre.textContent = $(".game-info p", card).textContent;
    inspectorDrive.textContent = card.dataset.drive || "—";
    inspectorSize.textContent = card.dataset.size || "—";
    inspectorAch.textContent = card.dataset.achievements || "—";
    inspectorLast.textContent = card.dataset.last || "—";
    inspector.hidden = false;
    paintSession();
  };

  const closeInspector = () => {
    if (!inspector) return;
    selectedCardId = null;
    cards.forEach(item => item.classList.remove("is-selected"));
    inspector.hidden = true;
  };

  const updateLibrary = () => {
    const term = (search.value || "").trim().toLowerCase();
    let visible = 0;

    cards.forEach(card => {
      const id = card.dataset.gameId;
      const source = card.dataset.source || "local";
      const title = $("h4", card).textContent.toLowerCase();
      const genre = $(".game-info p", card).textContent.toLowerCase();
      const isFavorite = favorites.has(id);
      const isPlaying = session?.id === id && session.playing;

      const matchesFilter =
        activeFilter === "all" ||
        (activeFilter === "favorites" && isFavorite) ||
        (activeFilter === "playing" && isPlaying);
      const matchesSource = activeSource === "all" || source === activeSource;
      const matchesText = !term || title.includes(term) || genre.includes(term) || source.includes(term);

      const show = matchesFilter && matchesSource && matchesText;
      card.hidden = !show;
      if (show) visible++;
    });

    const sorted = [...cards].sort((a, b) => {
      if (sort.value === "az") return $("h4", a).textContent.localeCompare($("h4", b).textContent);
      if (sort.value === "hours") return parseFloat($(".playtime", b).textContent) - parseFloat($(".playtime", a).textContent);
      return recentOrder.indexOf(a.dataset.gameId) - recentOrder.indexOf(b.dataset.gameId);
    });
    const currentOrder = [...grid.children];
    const orderChanged = sorted.some((card, idx) => currentOrder[idx] !== card);
    if (orderChanged) sorted.forEach(card => grid.appendChild(card));

    count.textContent = String(visible).padStart(2, "0");
    favoriteCount.textContent = String(favorites.size);
    empty.hidden = visible !== 0;
    empty.textContent =
      activeFilter === "playing" && !session?.playing
        ? "Nothing is running. Go to All games and press Play."
        : "No sample games match those filters.";

    if (selectedCardId) {
      const activeCard = cards.find(c => c.dataset.gameId === selectedCardId);
      if (!activeCard || activeCard.hidden) closeInspector();
    }
  };

  search.addEventListener("input", updateLibrary);
  sort.addEventListener("change", updateLibrary);

  $$(".filter-button").forEach(button =>
    button.addEventListener("click", () => {
      activeFilter = button.dataset.filter;
      $$(".filter-button").forEach(item => item.classList.toggle("active", item === button));
      updateLibrary();
    })
  );

  $$(".source-pill").forEach(pill =>
    pill.addEventListener("click", () => {
      activeSource = pill.dataset.source;
      $$(".source-pill").forEach(item => item.classList.toggle("active", item === pill));
      updateLibrary();
    })
  );

  $$(".view-btn").forEach(btn =>
    btn.addEventListener("click", () => {
      const isCompact = btn.dataset.view === "list";
      grid.classList.toggle("is-compact", isCompact);
      $$(".view-btn").forEach(item => {
        const active = item === btn;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
    })
  );

  grid.addEventListener("click", event => {
    const favorite = event.target.closest(".favorite-button");
    if (favorite) {
      const card = favorite.closest(".game-card");
      const id = card.dataset.gameId;
      const title = $("h4", card).textContent;
      const shouldFavorite = !favorites.has(id);
      if (shouldFavorite) favorites.add(id);
      else favorites.delete(id);
      favorite.setAttribute("aria-pressed", String(shouldFavorite));
      favorite.setAttribute("aria-label", shouldFavorite ? `Remove ${title} from favorites` : `Add ${title} to favorites`);
      favorite.textContent = shouldFavorite ? "♥" : "♡";
      updateLibrary();
      toast(shouldFavorite ? `${title} added to favorites` : `${title} removed from favorites`);
      return;
    }

    const launch = event.target.closest('[data-action="launch"]');
    if (launch) {
      togglePlay(launch.closest(".game-card"));
      return;
    }

    const card = event.target.closest(".game-card");
    if (card) openInspector(card);
  });

  grid.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target.classList.contains("game-card")) {
      event.preventDefault();
      openInspector(event.target);
    }
  });

  inspectorLaunch?.addEventListener("click", () => {
    const card = cardById(selectedCardId);
    if (card) togglePlay(card);
  });
  inspectorClose?.addEventListener("click", closeInspector);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !inspector.hidden && !$("dialog[open]")) closeInspector();
  });

  $("#reset-library").addEventListener("click", () => {
    endSession();
    recentOrder = [...defaultOrder];
    cards.forEach(card => {
      card.dataset.last = defaultLast.get(card.dataset.gameId);
    });
    favorites = new Set(["celeste", "stardew"]);
    search.value = "";
    sort.value = "recent";
    activeFilter = "all";
    activeSource = "all";
    grid.classList.remove("is-compact");
    $$(".view-btn").forEach(btn => {
      const isGrid = btn.dataset.view === "grid";
      btn.classList.toggle("active", isGrid);
      btn.setAttribute("aria-pressed", String(isGrid));
    });
    $$(".filter-button").forEach(button => button.classList.toggle("active", button.dataset.filter === "all"));
    $$(".source-pill").forEach(pill => pill.classList.toggle("active", pill.dataset.source === "all"));
    $$(".favorite-button").forEach(button => {
      const card = button.closest(".game-card");
      const title = $("h4", card).textContent;
      const on = favorites.has(card.dataset.gameId);
      button.setAttribute("aria-pressed", String(on));
      button.setAttribute("aria-label", on ? `Remove ${title} from favorites` : `Add ${title} to favorites`);
      button.textContent = on ? "♥" : "♡";
    });
    closeInspector();
    paintSession();
    paintClock();
    updateLibrary();
    toast("Demo library reset");
  });
  updateLibrary();

  // Live project metadata & latest release
  const setText = (selector, value) => {
    const el = $(selector);
    if (el) el.textContent = value;
  };
  const number = value => new Intl.NumberFormat().format(Number(value || 0));
  const formatBytes = bytes => {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };
  const dateLabel = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  };

  async function getJSON(path, timeout = 7000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(path, { headers: { Accept: "application/json" }, signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const err = new Error(data.error || `Request failed (${response.status})`);
        err.status = response.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadProject() {
    try {
      const data = await getJSON("/api/project");
      setText("#stat-stars", number(data.stars));
      setText("#stat-forks", number(data.forks));
      setText("#stat-issues", number(data.openIssues));
    } catch {
      ["#stat-stars", "#stat-forks", "#stat-issues"].forEach(s => setText(s, "—"));
    }
  }

  const isSafeHttpsUrl = value => typeof value === "string" && /^https:\/\//i.test(value);

  function renderAssets(assets) {
    const container = $("#release-assets");
    if (!container) return;
    container.innerHTML = "";
    const useful = assets.filter(a => a && a.name && isSafeHttpsUrl(a.downloadUrl) && /\.(exe|zip|msi)$/i.test(a.name)).slice(0, 4);
    if (!useful.length) {
      container.hidden = true;
      return;
    }
    useful.forEach(asset => {
      const link = document.createElement("a");
      link.className = "asset-pill";
      link.href = asset.downloadUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = `↓ ${asset.name}`;
      link.appendChild(nameSpan);
      const sizeText = formatBytes(asset.size);
      if (sizeText) {
        const sizeEl = document.createElement("small");
        sizeEl.textContent = sizeText;
        link.appendChild(sizeEl);
      }
      container.appendChild(link);
    });
    container.hidden = false;
  }

  async function loadRelease() {
    try {
      const release = await getJSON("/api/releases/latest");
      if (!release.available) {
        setText("#release-version", "No published release found");
        setText("#release-chip-version", "Release feed");
        setText("#release-chip-state", "No release published yet");
        setText("#release-description", "There is no published GitHub release to display yet. Check the repository for updates.");
        setText("#api-status-text", "GitHub connected · no release");
        return;
      }

      const version = release.tagName || release.name || "Latest";
      setText("#release-version", version);
      setText("#release-box-version", version.length > 13 ? `${version.slice(0, 12)}…` : version);
      setText("#release-chip-version", version);
      setText("#release-chip-state", release.stale ? "Cached release" : "Latest GitHub release");
      setText("#release-date", dateLabel(release.publishedAt));
      setText(
        "#release-description",
        release.name && release.name !== version
          ? release.name
          : "The latest published Chez Haruo build, served from GitHub Releases."
      );
      setText("#api-status-text", release.stale ? "Cached GitHub release" : "Live GitHub release data");

      const assets = Array.isArray(release.assets) ? release.assets : [];
      renderAssets(assets);

      const setup = assets.find(asset => /\.exe$/i.test(asset.name));
      const portable = assets.find(asset => /windows.*x64.*\.zip$/i.test(asset.name) || /\.zip$/i.test(asset.name));
      const preferred = setup || portable;
      const preferredUrl = preferred && isSafeHttpsUrl(preferred.downloadUrl) ? preferred.downloadUrl : "";
      const releaseUrl = isSafeHttpsUrl(release.url) ? release.url : RELEASES_URL;
      const url = preferredUrl || releaseUrl;
      const label = setup ? "Download Setup" : portable ? "Download Portable" : "View latest release";

      const releaseBtn = $("#release-download");
      if (releaseBtn) {
        releaseBtn.href = url;
        releaseBtn.textContent = `${label} ↗`;
      }
      const heroBtn = $("#hero-download");
      if (heroBtn) heroBtn.href = url;
      setText("#hero-download-label", preferred ? label : `View ${version}`);
      const footerBtn = $("#footer-download");
      if (footerBtn) footerBtn.href = url;
    } catch {
      setText("#release-version", "Live release feed unavailable");
      setText("#release-chip-state", "Using GitHub fallback link");
      setText("#api-status-text", "API unavailable · GitHub fallback ready");
      setText(
        "#release-description",
        "The live release service could not be reached. You can still open the GitHub Releases page directly."
      );
    }
  }
  Promise.allSettled([loadProject(), loadRelease()]);

  // Feedback form
  const message = $("#feedback-message");
  const counter = $("#feedback-counter");
  const feedbackForm = $("#feedback-form");
  const feedbackStatus = $("#feedback-status");

  message.addEventListener("input", () => {
    const len = message.value.trim().length;
    counter.textContent = `${message.value.length} / 2000`;
    counter.className = len >= 15 ? "counter-ready" : "counter-muted";
  });

  feedbackForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#feedback-submit");
    const payload = { type: $("#feedback-type").value, message: message.value.trim() };

    if (payload.message.length < 15) {
      feedbackStatus.className = "form-status is-error";
      feedbackStatus.textContent = "Please add a little more detail (at least 15 characters).";
      message.focus();
      return;
    }

    button.disabled = true;
    button.textContent = "Sending…";
    feedbackStatus.className = "form-status";
    feedbackStatus.textContent = "";

    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 429) {
          const retry = Number(response.headers.get("retry-after") || 0);
          const mins = retry > 60 ? `${Math.ceil(retry / 60)} minute(s)` : "a little while";
          throw new Error(`Rate limit reached. Please wait ${mins} or open a GitHub issue.`);
        }
        throw new Error(data.error || "Could not send feedback.");
      }
      feedbackForm.reset();
      counter.textContent = "0 / 2000";
      counter.className = "counter-muted";
      feedbackStatus.className = "form-status is-success";
      feedbackStatus.textContent = "Thanks — your feedback was received privately.";
      toast("Feedback received. Thank you!");
    } catch (error) {
      feedbackStatus.className = "form-status is-error";
      feedbackStatus.textContent = `${error.message} You can also open a GitHub issue.`;
    } finally {
      button.disabled = false;
      button.textContent = "Send feedback ↗";
    }
  });

  // Command palette with full keyboard navigation + single-key shortcuts
  const dialog = $("#command-dialog");
  const commandInput = $("#command-input");
  const commandButtons = $$("#command-list button");
  let activeIndex = 0;

  const visibleCommands = () => commandButtons.filter(b => !b.hidden);
  const updateActiveCommand = () => {
    const visible = visibleCommands();
    if (!visible.length) return;
    activeIndex = ((activeIndex % visible.length) + visible.length) % visible.length;
    commandButtons.forEach(b => b.classList.remove("is-active"));
    visible[activeIndex].classList.add("is-active");
  };

  const runCommand = button => {
    if (!button) return;
    const target = button.dataset.go;
    dialog.close();
    if (target.startsWith("http")) window.open(target, "_blank", "noopener,noreferrer");
    else $(target)?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
  };

  const openPalette = () => {
    if (!dialog.open) dialog.showModal();
    commandInput.value = "";
    commandButtons.forEach(button => {
      button.hidden = false;
    });
    activeIndex = 0;
    updateActiveCommand();
    commandInput.focus();
  };

  $("#cmd-trigger")?.addEventListener("click", openPalette);
  $("#playground-cmd-btn")?.addEventListener("click", openPalette);

  commandButtons.forEach(button => button.addEventListener("click", () => runCommand(button)));

  commandInput.addEventListener("input", () => {
    const term = commandInput.value.toLowerCase();
    commandButtons.forEach(button => {
      button.hidden = !button.textContent.toLowerCase().includes(term);
    });
    activeIndex = 0;
    updateActiveCommand();
  });

  commandInput.addEventListener("keydown", event => {
    const visible = visibleCommands();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeIndex++;
      updateActiveCommand();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeIndex--;
      updateActiveCommand();
    } else if (event.key === "Enter") {
      event.preventDefault();
      runCommand(visible[activeIndex]);
    } else if (!commandInput.value && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      const match = commandButtons.find(b => b.dataset.key === event.key.toLowerCase());
      if (match) {
        event.preventDefault();
        runCommand(match);
      }
    }
  });

  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });

  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else openPalette();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (event.key === "/" && !dialog.open && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
      event.preventDefault();
      search?.focus();
    }
  });

  // Screenshot lightbox
  const lightbox = $("#lightbox-dialog");
  const lightboxImg = $("#lightbox-img");
  const lightboxCaption = $("#lightbox-caption");

  $$("[data-zoom-src]").forEach(trigger =>
    trigger.addEventListener("click", () => {
      if (!lightbox) return;
      lightboxImg.src = trigger.dataset.zoomSrc;
      lightboxImg.alt = trigger.dataset.zoomCaption || "Chez Haruo screenshot";
      lightboxCaption.textContent = trigger.dataset.zoomCaption || "Screenshot";
      lightbox.showModal();
    })
  );
  const closeLightbox = () => {
    if (!lightbox) return;
    lightbox.close();
    lightboxImg.removeAttribute("src");
  };
  $("#lightbox-close")?.addEventListener("click", closeLightbox);
  lightbox?.addEventListener("click", event => {
    if (event.target === lightbox) closeLightbox();
  });
  lightbox?.addEventListener("close", () => {
    lightboxImg.removeAttribute("src");
  });

  $("#back-top")?.addEventListener("click", () =>
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" })
  );
})();
