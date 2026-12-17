// colter.dev — command palette. A visible "search or jump to…" bar; Cmd/Ctrl+K focuses it.
// Fuzzy-matches services, projects (featured + recent), socials, and actions; Enter runs.
(() => {
  const input = document.getElementById("command-input");
  const list = document.getElementById("command-list");
  if (!input || !list) return;
  const root = input.closest(".command");

  const openUrl = (u) => window.open(u, "_blank", "noopener");
  const toast = (msg) => window.colterToast(msg, 1500);
  async function copy(txt, msg) { try { await navigator.clipboard.writeText(txt); toast(msg); } catch { toast("Copy failed"); } }
  // open (never toggle) the settings panel: running this while it is already open must not close it
  const openSettings = () => {
    const b = document.getElementById("settings-btn");
    if (b && b.getAttribute("aria-expanded") !== "true") b.click();
  };

  const STATIC = [
    { label: "LLM Inference Benchmark Lab", hint: "project", run: () => openUrl("https://github.com/ColterD/llm-inference-benchmark-lab") },
    { label: "Agent Reliability Lab", hint: "project", run: () => openUrl("https://github.com/ColterD/agent-reliability-lab") },
    { label: "OmniRoute", hint: "service", run: () => openUrl("https://llm.colter.dev/") },
    { label: "Colter+", hint: "service", run: () => openUrl("https://colter.plus") },
    { label: "emily", hint: "project", run: () => jumpCard("emily") },
    { label: "coco", hint: "project", run: () => jumpCard("coco") },
    { label: "GitHub profile", hint: "social", run: () => openUrl("https://github.com/ColterD") },
    { label: "Bluesky", hint: "social", run: () => openUrl("https://bsky.app/profile/colter.dev") },
    { label: "LinkedIn", hint: "social", run: () => openUrl("https://www.linkedin.com/in/colter-dahlberg/") },
    { label: "Email Colter", hint: "social", run: () => { location.href = "mailto:hello@colter.dev"; } },
    { label: "Copy email address", hint: "action", run: () => copy("hello@colter.dev", "hello@colter.dev copied") },
    { label: "View source", hint: "repo", run: () => openUrl("https://github.com/ColterD/colter.dev") },
    { label: "Display & accessibility", hint: "settings", run: openSettings },
  ];
  // also index the SSR'd recent-repo cards
  const motionOff = () => { const c = document.documentElement.classList; return c.contains("anim-off") || (!c.contains("anim-on") && window.matchMedia("(prefers-reduced-motion: reduce)").matches); };
  const scrollToCard = (title) => title?.closest(".card")?.scrollIntoView({ behavior: motionOff() ? "auto" : "smooth", block: "center" });
  function recentRepos() {
    const out = [];
    document.querySelectorAll("#repo-cards .card__title").forEach((t) => {
      const name = t.textContent.trim();
      if (name && t.closest(".card")) out.push({ label: name, hint: "recent", run: () => scrollToCard(t) });
    });
    return out;
  }
  const allCmds = () => STATIC.concat(recentRepos());
  function jumpCard(name) {
    scrollToCard([...document.querySelectorAll(".card__title")].find((x) => x.textContent.trim().toLowerCase() === name));
  }

  let matches = [];
  let active = 0;

  function fuzzy(q, cmds) {
    q = q.trim().toLowerCase();
    if (!q) return cmds;
    return cmds.map((c) => {
      const l = c.label.toLowerCase(); let score = -1;
      if (l.startsWith(q)) score = 100 - l.length;
      else if (l.includes(q)) score = Math.max(1, 60 - l.length);   // floor: a long name must still match
      else if ((c.hint || "").toLowerCase().includes(q)) score = 10;  // "settings", "service", "social" find their group
      else { let i = 0; for (const ch of l) { if (ch === q[i]) i++; if (i === q.length) break; } if (i === q.length) score = 20; }
      return { c, score };
    }).filter((x) => x.score >= 0).sort((a, b) => b.score - a.score).map((x) => x.c);
  }

  function render(q) {
    matches = fuzzy(q, allCmds());
    active = 0;
    const noMatch = !matches.length && q.trim() !== "";
    const items = matches.map((c, i) => {
      const li = document.createElement("li");
      li.className = "command__opt" + (i === 0 ? " active" : "");
      li.setAttribute("role", "option");
      li.id = "cmd-opt-" + i;
      li.dataset.i = i;
      li.setAttribute("aria-selected", i === 0 ? "true" : "false");
      const label = document.createElement("span"); label.className = "label"; label.textContent = c.label;
      const hint = document.createElement("span"); hint.className = "hint"; hint.textContent = c.hint || "";
      li.append(label, hint);
      return li;
    });
    if (noMatch) {
      const li = document.createElement("li");
      li.className = "command__empty"; li.setAttribute("role", "presentation"); li.textContent = "No matching commands";
      items.push(li);
    }
    list.replaceChildren(...items);
    // Only open the dropdown when the input actually has focus (click/tab/Cmd+K) —
    // never on page load, even though default matches are pre-populated.
    const focused = document.activeElement === input;
    const open = (matches.length > 0 || noMatch) && focused;
    list.classList.toggle("open", open);
    input.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && matches.length) input.setAttribute("aria-activedescendant", "cmd-opt-0");
    else input.removeAttribute("aria-activedescendant");   // an empty value is not a valid id reference
  }
  function setActive(i) {
    if (!matches.length) return;
    active = (i + matches.length) % matches.length;
    list.querySelectorAll(".command__opt").forEach((el, idx) => {
      const on = idx === active; el.classList.toggle("active", on); el.setAttribute("aria-selected", on ? "true" : "false");
    });
    input.setAttribute("aria-activedescendant", "cmd-opt-" + active);
    list.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }
  function runActive() { if (matches[active]) { const fn = matches[active].run; closeCmd(); fn(); } }
  function clear() { input.value = ""; render(""); list.classList.remove("open"); input.setAttribute("aria-expanded", "false"); input.blur(); }

  input.addEventListener("input", () => render(input.value));
  input.addEventListener("focus", () => render(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(active - 1); }
    else if (e.key === "Enter") { e.preventDefault(); runActive(); }
  });
  list.addEventListener("click", (e) => { const opt = e.target.closest(".command__opt"); if (opt) { active = +opt.dataset.i; runActive(); } });
  list.addEventListener("mousemove", (e) => { const opt = e.target.closest(".command__opt"); if (opt && +opt.dataset.i !== active) setActive(+opt.dataset.i); });

  // The palette is an overlay, hidden by default: Cmd/Ctrl+K toggles it.
  // (Deliberately not wired into the settings panel — that's for a11y controls;
  // a hidden ⌘K palette is the standard pattern and ready to grow.)
  let opener = null;
  function openCmd() {
    if (!root.classList.contains("open")) opener = document.activeElement;
    root.classList.add("open"); root.inert = false;
    cmdBtn?.setAttribute("aria-expanded", "true");
    input.focus(); input.select(); render(input.value);
  }
  function closeCmd() {
    const focusInside = root.contains(document.activeElement); // clear() blurs the input, so capture first
    clear();
    input.removeAttribute("aria-activedescendant"); // clear() may re-render default matches and re-set it
    root.classList.remove("open"); root.inert = true;
    cmdBtn?.setAttribute("aria-expanded", "false");
    // return focus to whatever opened the palette so keyboard users keep their place
    if (opener && focusInside) opener.focus();
    opener = null;
  }
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      root.classList.contains("open") ? closeCmd() : openCmd();
    } else if (e.key === "Escape" && root.classList.contains("open")) {
      closeCmd(); // from any control, not only the input
    }
  });
  // Tabbing out of the palette closes it instead of leaving the overlay open behind the page
  root.addEventListener("focusout", (e) => {
    const to = e.relatedTarget;
    if (root.classList.contains("open") && to && !root.contains(to) && !cmdBtn?.contains(to)) closeCmd();
  });
  // the on-screen search button (touch users have no Cmd/Ctrl+K) toggles the palette too
  const cmdBtn = document.getElementById("cmd-btn");
  cmdBtn?.addEventListener("click", () => {
    root.classList.contains("open") ? closeCmd() : openCmd();
    cmdBtn.setAttribute("aria-expanded", root.classList.contains("open") ? "true" : "false");
  });
  document.addEventListener("click", (e) => {
    if (root.classList.contains("open") && !root.contains(e.target) && !cmdBtn?.contains(e.target)) closeCmd();
  });

  render("");
})();
