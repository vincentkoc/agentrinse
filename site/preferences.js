// Every language has its own static page, so this only handles the theme, the
// copy buttons and moving between language pages.
(() => {
  const root = document.documentElement;
  const theme = document.querySelector("#theme");
  const language = document.querySelector("#language");
  const labels = root.dataset;
  function save(key, value) {
    try {
      localStorage.setItem(`agentrinse.${key}`, value);
    } catch {
      /* Session only. */
    }
  }
  function updateTheme() {
    const light = root.dataset.theme === "light";
    theme.title = light ? labels.labelDark : labels.labelLight;
    theme.setAttribute("aria-label", theme.title);
    document.querySelector('meta[name="theme-color"]').content = light ? "#fbfaf7" : "#121215";
  }
  theme.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    save("theme", root.dataset.theme);
    updateTheme();
  });
  language.value = root.lang;
  language.title = language.getAttribute("aria-label");
  // Navigate only to a page this document already lists as an alternate.
  language.addEventListener("change", () => {
    const page = [...document.querySelectorAll('link[rel="alternate"][hreflang]')].find(
      (link) => link.hreflang === language.value,
    );
    if (!page) return;
    save("language", page.hreflang);
    location.href = new URL(page.href).pathname;
  });
  updateTheme();
  document.querySelector(".preferences").hidden = false;

  for (const button of document.querySelectorAll("[data-c]")) {
    const label = button.querySelector("[data-i18n]") ?? button;
    const text = label.textContent;
    let reset;
    button.addEventListener("click", async () => {
      const copy = document.getElementById(button.dataset.c).textContent.trim();
      try {
        await navigator.clipboard.writeText(
          button.dataset.c === "prompt" ? copy.replace(/\s+/g, " ") : copy,
        );
        button.dataset.status = "copied";
      } catch {
        button.dataset.status = "failed";
      }
      label.textContent =
        button.dataset.status === "copied" ? labels.labelCopied : labels.labelFailed;
      clearTimeout(reset);
      reset = setTimeout(() => {
        delete button.dataset.status;
        label.textContent = text;
      }, 1500);
    });
  }
})();
