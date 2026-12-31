// English and all executable commands live in the HTML, including without JS.
(() => {
  const root = document.documentElement;
  const theme = document.querySelector("#theme");
  const language = document.querySelector("#language");
  const description = document.querySelector('meta[name="description"]');
  const original = [...document.querySelectorAll("[data-i18n]")].map((el) => [
    el,
    el.cloneNode(true),
  ]);
  const english = {
    language: "Language",
    light: "Switch to light mode",
    dark: "Switch to dark mode",
    copied: "copied",
    failed: "copy failed",
    copy: "copy",
    hand: "Copy agent prompt",
    sponsor: "Sponsor",
    method: "Install method",
    love: "love",
    description: description.content,
  };
  let messages = english;
  function save(key, value) {
    try {
      localStorage.setItem(`agentrinse.${key}`, value);
    } catch {
      /* Session only. */
    }
  }
  function updateTheme() {
    const light = root.dataset.theme === "light";
    theme.title = light ? messages.dark : messages.light;
    theme.setAttribute("aria-label", theme.title);
    document.querySelector('meta[name="theme-color"]').content = light ? "#fbfaf7" : "#121215";
  }
  theme.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    save("theme", root.dataset.theme);
    updateTheme();
  });

  // Translations can position existing commands and attribution, never supply HTML.
  function translate(source, text) {
    const slots = source.querySelectorAll("code, svg, a");
    const fragment = document.createDocumentFragment();
    for (const part of text.split(/(\{\d+\}|\*\*.*?\*\*)/)) {
      if (/^\{\d+\}$/.test(part)) {
        fragment.append(slots[Number(part.slice(1, -1))].cloneNode(true));
      } else if (part.startsWith("**")) {
        const bold = document.createElement("b");
        bold.textContent = part.slice(2, -2);
        fragment.append(bold);
      } else fragment.append(part);
    }
    return fragment;
  }
  let revision = 0;
  async function setLanguage(locale, remember = false) {
    const request = ++revision;
    let next = english;
    try {
      if (locale !== "en") {
        const response = await fetch(`locales/${locale}.json`);
        if (!response.ok) throw new Error("Missing translation");
        next = await response.json();
      }
      if (request !== revision) return;
      const content = original.map(([el, source]) =>
        next === english
          ? [...source.cloneNode(true).childNodes]
          : [translate(source, next[el.dataset.i18n])],
      );
      original.forEach(([el], i) => el.replaceChildren(...content[i]));
    } catch {
      if (request === revision) language.value = root.lang;
      return;
    }
    messages = next;
    root.lang = language.value = locale;
    document.querySelector("#locale-code").textContent = locale.split("-")[0].toUpperCase();
    document.querySelector(".tabs").setAttribute("aria-label", messages.method);
    document.querySelector(".made svg").setAttribute("aria-label", messages.love);
    document.querySelector("nav .love").parentElement.title = messages.sponsor;
    language.setAttribute("aria-label", messages.language);
    language.title = messages.language;
    description.content = messages.description;
    updateTheme();
    if (remember) save("language", locale);
  }
  const supported = [...language.options].map((option) => option.value);
  let saved;
  try {
    saved = localStorage.getItem("agentrinse.language");
  } catch {
    /* Detect instead. */
  }
  const detected = (navigator.languages?.length ? navigator.languages : [navigator.language])
    .map((tag) => tag.split("-")[0].toLowerCase())
    .map((code) => (code === "zh" ? "zh-CN" : code))
    .find((code) => supported.includes(code));
  language.addEventListener("change", () => setLanguage(language.value, true));
  updateTheme();
  document.querySelector(".preferences").hidden = false;
  setLanguage(supported.includes(saved) ? saved : detected || "en");

  for (const button of document.querySelectorAll("[data-c]")) {
    const label = button.querySelector("[data-i18n]") ?? button;
    let reset;
    button.addEventListener("click", async () => {
      const text = document.getElementById(button.dataset.c).textContent.trim();
      try {
        await navigator.clipboard.writeText(
          button.dataset.c === "prompt" ? text.replace(/\s+/g, " ") : text,
        );
        button.dataset.status = "copied";
      } catch {
        button.dataset.status = "failed";
      }
      label.textContent = messages[button.dataset.status];
      clearTimeout(reset);
      reset = setTimeout(() => {
        delete button.dataset.status;
        label.textContent = messages[label.dataset.i18n];
      }, 1500);
    });
  }
})();
