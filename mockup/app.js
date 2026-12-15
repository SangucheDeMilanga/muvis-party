/* Muvis Party mockup — catálogo = biblioteca real + arte/sinopsis TMDB (como Piwi) */

const TMDB_IMG = "https://image.tmdb.org/t/p";

/** Solo títulos que existen en library.json del host. */
const CATALOG = [
  {
    id: "bb",
    kind: "series",
    title: "Breaking Bad",
    year: 2008,
    addedAt: "2024-01-10",
    poster: `${TMDB_IMG}/w500/ztkUQFLlC19CCMYHW9o1zWhJRNq.jpg`,
    backdrop: `${TMDB_IMG}/w1280/9faGSFi5jam6pDWGNd0p8JcJgXQ.jpg`,
    lede: "Un profesor de química con cáncer terminal se asocia con un exalumno suyo para fabricar y vender metanfetamina a fin de que su familia no pase apuros económicos.",
    seasons: {
      2: [
        { id: "bb-207", code: "S02E07", title: "Negro y azul", hasNext: true, skipIntro: true },
        { id: "bb-208", code: "S02E08", title: "Mejor callado", hasNext: true, skipIntro: true },
        { id: "bb-209", code: "S02E09", title: "Cuatro días afuera", hasNext: false, skipIntro: true },
      ],
      3: [
        { id: "bb-301", code: "S03E01", title: "No más", hasNext: true, skipIntro: true },
        { id: "bb-302", code: "S03E02", title: "Caballo de Troya", hasNext: true, skipIntro: false },
        { id: "bb-310", code: "S03E10", title: "La mosca", hasNext: false, skipIntro: false },
      ],
      5: [
        { id: "bb-514", code: "S05E14", title: "Ozymandias", hasNext: true, skipIntro: true },
        { id: "bb-515", code: "S05E15", title: "Granite State", hasNext: true, skipIntro: true },
        { id: "bb-516", code: "S05E16", title: "Felina", hasNext: false, skipIntro: true },
      ],
    },
  },
  {
    id: "community",
    kind: "series",
    title: "Community",
    year: 2009,
    addedAt: "2024-06-01",
    poster: `${TMDB_IMG}/w500/3KUjDt8XY7w2Ku70UE0SECmv1zP.jpg`,
    backdrop: `${TMDB_IMG}/w1280/1xRfgONYmK3T6FSmbtcuo8eyxVt.jpg`,
    lede: "Un grupo de adultos inadaptados asisten a la Universidad Comunitaria de Greendale. Destaca Jeff Winger, un abogado carismático cuyo título fue invalidado; con sus compañeros arma un grupo de estudio donde mandan las discusiones y la camaradería.",
    seasons: {
      0: [
        { id: "co-01", code: "E01", title: "Piloto", hasNext: true, skipIntro: true },
        { id: "co-02", code: "E02", title: "Español 101", hasNext: true, skipIntro: true },
        { id: "co-03", code: "E03", title: "Introducción a la filmación", hasNext: true, skipIntro: false },
        { id: "co-12", code: "E12", title: "Religiones comparadas", hasNext: true, skipIntro: true },
        { id: "co-23", code: "E23", title: "Por un puñado de paintballs", hasNext: false, skipIntro: true },
      ],
    },
  },
  {
    id: "camino",
    kind: "movie",
    title: "El Camino",
    year: 2019,
    addedAt: "2024-03-15",
    poster: `${TMDB_IMG}/w500/ePXuKdXZuJx8hHMNr2yM4jY2L7Z.jpg`,
    backdrop: `${TMDB_IMG}/w1280/uLXK1LQM28XovWHPao3ViTeggXA.jpg`,
    lede: "Tiempo después del final de Breaking Bad, el fugitivo Jesse Pinkman huye de sus perseguidores, de la ley y de su pasado.",
  },
  {
    id: "primetime",
    kind: "movie",
    title: "Primetime",
    year: null,
    addedAt: "2025-11-20",
    poster: null,
    backdrop: null,
    lede: "Archivo local sin ficha en TMDB. Cuando la app real enlace metadata, acá va el overview.",
  },
];

const ROWS = [
  { id: "picks", title: "Elegidos de hoy", ids: ["bb", "community", "camino", "primetime"] },
  { id: "continue", title: "Seguir viendo", ids: ["community", "bb"] },
  { id: "series", title: "Series", ids: ["bb", "community"] },
  { id: "movies", title: "Películas", ids: ["camino", "primetime"] },
];

const state = {
  screen: "home",
  titleId: null,
  season: null,
  playing: null,
  party: false,
  pin: "4821",
  heroIndex: 0,
  heroTimer: null,
  paused: false,
  muted: false,
  chat: [{ kind: "system", text: "Sala lista. Compartí el PIN." }],
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function byId(id) {
  return CATALOG.find((item) => item.id === id);
}

function newestThree() {
  return [...CATALOG].sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt))).slice(0, 3);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function showScreen(name) {
  state.screen = name;
  $$(".screen").forEach((el) => el.classList.toggle("is-active", el.dataset.screen === name));
  if (name === "home") startHeroRotate();
  else stopHeroRotate();
  updateHint();
}

function updateHint() {
  const hint = $("#hint");
  if (!hint) return;
  const tips = {
    home: "Solo tu biblioteca. Hero = 3 más nuevas. Arte/sinopsis desde TMDB (mismo approach que Piwi).",
    detail: "Detalle con póster y overview de TMDB.",
    player: "",
    search: "Buscá por nombre. Esc cierra.",
  };
  hint.textContent = tips[state.screen] || "";
  hint.hidden = !hint.textContent;
}

function artStyle(item) {
  if (item.backdrop || item.poster) return "";
  return `--art: linear-gradient(155deg,#2a2150,#111)`;
}

function posterButton(item) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "poster";
  btn.dataset.id = item.id;
  btn.setAttribute("aria-label", item.title);
  if (!item.poster) btn.style.setProperty("--art", "linear-gradient(155deg,#2a2150,#111)");

  if (item.poster) {
    btn.innerHTML = `<img class="poster__art" src="${escapeHtml(item.poster)}" alt="" loading="lazy" />`;
  } else {
    btn.innerHTML = `<span class="poster__fallback"><strong>${escapeHtml(item.title)}</strong></span>`;
  }
  btn.addEventListener("click", () => openDetail(item.id));
  return btn;
}

function renderHeroSlide(item) {
  const hero = $("#hero");
  const bg = item.backdrop || item.poster;
  if (bg) {
    hero.style.setProperty("--hero-bg", `url("${bg}")`);
    hero.classList.add("has-image");
  } else {
    hero.style.setProperty("--hero-bg", "linear-gradient(135deg,#1a1040,#3a1a10)");
    hero.classList.remove("has-image");
  }
  $("#hero-title").textContent = item.title;
  $("#hero-lede").textContent = item.lede;
  $("#hero-play").onclick = () => openDetail(item.id);
  $("#hero-info").onclick = () => openDetail(item.id);

  const dots = $("#hero-dots");
  const trio = newestThree();
  dots.innerHTML = trio
    .map((_, i) => `<i class="${i === state.heroIndex ? "is-on" : ""}" data-hero="${i}"></i>`)
    .join("");
  $$("#hero-dots i").forEach((dot) => {
    dot.onclick = () => {
      state.heroIndex = Number(dot.dataset.hero);
      renderHeroSlide(trio[state.heroIndex]);
      startHeroRotate();
    };
  });
}

function startHeroRotate() {
  stopHeroRotate();
  const trio = newestThree();
  renderHeroSlide(trio[state.heroIndex % trio.length]);
  state.heroTimer = setInterval(() => {
    state.heroIndex = (state.heroIndex + 1) % trio.length;
    renderHeroSlide(trio[state.heroIndex]);
  }, 6000);
}

function stopHeroRotate() {
  if (state.heroTimer) clearInterval(state.heroTimer);
  state.heroTimer = null;
}

function renderHome() {
  const rails = $("#rails");
  rails.innerHTML = "";
  for (const row of ROWS) {
    const section = document.createElement("section");
    section.className = "rail";
    section.innerHTML = `
      <div class="rail__head">
        <h2 class="rail__title">${escapeHtml(row.title)}</h2>
        <span class="rail__more">Ver todo</span>
      </div>
      <div class="rail__track" data-row="${row.id}"></div>
    `;
    const track = $(".rail__track", section);
    row.ids.map(byId).filter(Boolean).forEach((item) => track.appendChild(posterButton(item)));
    rails.appendChild(section);
  }
  startHeroRotate();
}

function openDetail(id) {
  const item = byId(id);
  if (!item) return;
  state.titleId = id;
  const seasons = item.seasons ? Object.keys(item.seasons).map(Number).sort((a, b) => a - b) : [];
  state.season = seasons[0] ?? null;

  const root = $("#detail");
  const bg = item.backdrop || item.poster;
  if (bg) {
    root.style.setProperty("--art", `url("${bg}")`);
    root.classList.add("has-image");
  } else {
    root.style.setProperty("--art", "linear-gradient(135deg,#1a1040,#111)");
    root.classList.remove("has-image");
  }

  const posterEl = $("#detail-poster");
  if (item.poster) {
    posterEl.hidden = false;
    posterEl.src = item.poster;
    posterEl.alt = item.title;
  } else {
    posterEl.hidden = true;
  }

  $("#detail-kind").textContent = item.kind === "series" ? "Serie" : "Película";
  $("#detail-title").textContent = item.title;
  $("#detail-meta").textContent = item.kind === "series"
    ? `${item.year} · ${Object.values(item.seasons).flat().length} capítulos en este mock`
    : item.year
      ? `${item.year} · Película`
      : "Película local";
  $("#detail-lede").textContent = item.lede;

  $("#detail-play").onclick = () => {
    if (item.kind === "movie") startPlayback(item, null);
    else startPlayback(item, item.seasons[state.season][0]);
  };

  const tabs = $("#season-tabs");
  const list = $("#ep-list");
  tabs.innerHTML = "";
  list.innerHTML = "";

  if (item.kind === "movie") {
    tabs.hidden = true;
    list.hidden = true;
    $("#detail-eps-label").hidden = true;
  } else {
    tabs.hidden = false;
    list.hidden = false;
    $("#detail-eps-label").hidden = false;
    seasons.forEach((num) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.textContent = num <= 0 ? "Episodios" : `Temporada ${num}`;
      tab.classList.toggle("is-on", num === state.season);
      tab.onclick = () => {
        state.season = num;
        openDetail(id);
      };
      tabs.appendChild(tab);
    });
    (item.seasons[state.season] || []).forEach((ep) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ep-row";
      btn.innerHTML = `
        <span class="ep-row__code">${escapeHtml(ep.code)}</span>
        <span class="ep-row__title">${escapeHtml(ep.title)}</span>
        <span class="ep-row__play">▶ Play</span>
      `;
      btn.onclick = () => startPlayback(item, ep);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  showScreen("detail");
}

function startPlayback(item, episode) {
  state.playing = { item, episode };
  state.party = false;
  state.paused = false;
  $("#player-shell").classList.remove("is-party");
  const bg = item.backdrop || item.poster;
  if (bg) $("#player-fake").style.setProperty("--art", `url("${bg}")`);
  else $("#player-fake").style.setProperty("--art", "linear-gradient(155deg,#2a1f55,#120e22)");
  $("#player-title").textContent = item.title;
  $("#player-sub").textContent = episode
    ? `${episode.code} · ${episode.title}`
    : item.year
      ? `${item.year} · Película`
      : "Película";
  $("#party-start").hidden = false;
  syncPlayerControls();
  showScreen("player");
}

function syncPlayerControls() {
  const ep = state.playing?.episode;
  const pauseBtn = $("#ctrl-pause");
  pauseBtn.setAttribute("aria-label", state.paused ? "Reproducir" : "Pausa");
  pauseBtn.innerHTML = state.paused
    ? `<svg viewBox="0 0 24 24"><path d="M8 5l12 7-12 7V5z" fill="currentColor" stroke="none"/></svg>`
    : `<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" /></svg>`;

  const muteBtn = $("#ctrl-mute");
  muteBtn.setAttribute("aria-label", state.muted ? "Sonido" : "Silenciar");
  muteBtn.classList.toggle("is-muted", state.muted);

  const next = $("#ctrl-next");
  const skip = $("#ctrl-skip-intro");
  next.hidden = !(ep && ep.hasNext);
  skip.hidden = !(ep && ep.skipIntro);
}

function startParty() {
  state.party = true;
  state.pin = String(Math.floor(1000 + Math.random() * 9000));
  $("#player-shell").classList.add("is-party");
  $("#party-pin").textContent = state.pin;
  state.chat = [
    { kind: "system", text: `Party creada · PIN ${state.pin}` },
    { kind: "chat", name: "Vos (host)", text: "¿Arrancamos?" },
  ];
  renderChat();
  $("#party-start").hidden = true;
}

function endParty() {
  state.party = false;
  $("#player-shell").classList.remove("is-party");
  $("#party-start").hidden = false;
}

function renderChat() {
  const log = $("#chat-log");
  log.innerHTML = "";
  state.chat.forEach((msg) => {
    const div = document.createElement("div");
    div.className = `chat-line${msg.kind === "system" ? " is-system" : ""}`;
    div.innerHTML = msg.kind === "system"
      ? escapeHtml(msg.text)
      : `<strong>${escapeHtml(msg.name)}</strong>: ${escapeHtml(msg.text)}`;
    log.appendChild(div);
  });
  log.scrollTop = log.scrollHeight;
}

function sendChat(text) {
  const clean = text.trim();
  if (!clean) return;
  state.chat.push({ kind: "chat", name: "Vos", text: clean });
  renderChat();
}

function openSearch(open) {
  const overlay = $("#search-overlay");
  overlay.classList.toggle("is-open", open);
  if (open) {
    $("#search-input").value = "";
    renderSearch("");
    $("#search-input").focus();
  }
}

function renderSearch(query) {
  const q = query.trim().toLowerCase();
  const hits = CATALOG.filter((item) => !q || item.title.toLowerCase().includes(q));
  const box = $("#search-results");
  box.innerHTML = "";
  hits.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "search-hit";
    const thumb = item.poster
      ? `<img class="search-hit__thumb" src="${escapeHtml(item.poster)}" alt="" />`
      : `<span class="search-hit__thumb" style="--art:linear-gradient(155deg,#2a2150,#111)"></span>`;
    btn.innerHTML = `
      ${thumb}
      <span class="search-hit__meta">
        <strong>${escapeHtml(item.title)}</strong>
        <small>${item.kind === "series" ? "Serie" : "Película"}${item.year ? ` · ${item.year}` : ""}</small>
      </span>
    `;
    btn.onclick = () => {
      openSearch(false);
      openDetail(item.id);
    };
    box.appendChild(btn);
  });
}

function wireUi() {
  $("#btn-menu").onclick = () => $("#drawer").classList.add("is-open");
  $("#drawer-close").onclick = () => $("#drawer").classList.remove("is-open");
  $(".drawer__backdrop").onclick = () => $("#drawer").classList.remove("is-open");
  $$("[data-nav]").forEach((btn) => {
    btn.onclick = () => {
      $("#drawer").classList.remove("is-open");
      if (btn.dataset.nav === "home") showScreen("home");
      if (btn.dataset.nav === "search") openSearch(true);
    };
  });

  $("#btn-search").onclick = () => openSearch(true);
  $("#search-close").onclick = () => openSearch(false);
  $("#search-input").addEventListener("input", (ev) => renderSearch(ev.target.value));

  $("#detail-back").onclick = () => showScreen("home");
  $("#player-back").onclick = () => {
    endParty();
    if (state.titleId) openDetail(state.titleId);
    else showScreen("home");
  };

  $("#party-start").onclick = () => startParty();
  $("#party-close").onclick = () => endParty();
  $("#brand-home").onclick = (ev) => {
    ev.preventDefault();
    endParty();
    showScreen("home");
  };

  $("#ctrl-pause").onclick = () => {
    state.paused = !state.paused;
    syncPlayerControls();
  };
  $("#ctrl-mute").onclick = () => {
    state.muted = !state.muted;
    syncPlayerControls();
  };
  $("#ctrl-fs").onclick = () => {
    const shell = $("#player-shell");
    if (!document.fullscreenElement) shell.requestFullscreen?.();
    else document.exitFullscreen?.();
  };
  $("#ctrl-next").onclick = () => {
    const { item, episode } = state.playing || {};
    if (!item?.seasons || !episode) return;
    const all = Object.values(item.seasons).flat();
    const idx = all.findIndex((ep) => ep.id === episode.id);
    const next = all[idx + 1];
    if (next) startPlayback(item, next);
  };
  $("#ctrl-skip-intro").onclick = () => {
    $("#ctrl-skip-intro").hidden = true;
  };

  $("#chat-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const input = $("#chat-text");
    sendChat(input.value);
    input.value = "";
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      openSearch(false);
      $("#drawer").classList.remove("is-open");
    }
  });
}

renderHome();
wireUi();
showScreen("home");
