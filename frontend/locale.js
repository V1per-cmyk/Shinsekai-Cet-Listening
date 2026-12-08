export async function loadLocale(onChange = () => {}) {
  const dictionaries = Object.fromEntries(
    await Promise.all(
      ["zh_CN", "en", "ja"].map(async (language) => [language, await (await fetch(`locales/${language}.json`)).json()]),
    ),
  );
  let language = window.ShinsekaiHost?.getLanguage() || new URLSearchParams(location.search).get("lang") || "en";
  const t = (key) => dictionaries[language]?.[key] || dictionaries.en[key] || key;
  function render() {
    document.documentElement.lang = language.replace("_", "-");
    for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
    onChange(t);
  }
  window.ShinsekaiHost?.registerMessages(dictionaries);
  window.ShinsekaiHost?.onLocaleChange((locale) => {
    language = typeof locale === "string" ? locale : locale.language;
    render();
  });
  render();
  return t;
}
