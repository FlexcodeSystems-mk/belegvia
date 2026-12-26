// Language of the screens. The page is written in German. When English is chosen, this file swaps
// every known German text for its English one as it appears on the page.
(function () {
  const stored = (() => {
    try {
      return localStorage.getItem("lang");
    } catch {
      return null;
    }
  })();
  // German unless English was chosen with the switch.
  const lang = stored === "en" ? "en" : "de";
  const KB = (window.KB = { lang, t: (text) => text, missing: new Set() });
  KB.setLanguage = (next) => {
    try {
      localStorage.setItem("lang", next === "en" ? "en" : "de");
    } catch {
      // Without storage the choice lasts for this page only.
    }
    location.reload();
  };
  document.documentElement.lang = lang;
  if (lang !== "en") return;

  const sources = [window.KB_EN, window.KB_EN_CLOUD].filter(Boolean);
  const exact = Object.assign({}, ...sources.map((source) => source.exact));
  const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = sources
    .flatMap((source) => source.patterns || [])
    .map(([german, english]) => [new RegExp(`^${german.split("{}").map(escapeRegex).join("(.*?)")}$`, "s"), english]);

  // One text: the whole text if known, otherwise the first pattern that fits. Unknown text stays as it is.
  // A changing part of a pattern can itself be a known word, or a list of known words.
  const part = (value) => {
    const clean = (value || "").trim();
    if (exact[clean] !== undefined) return exact[clean];
    if (clean.includes(", ")) return clean.split(", ").map((item) => exact[item] ?? item).join(", ");
    return value ?? "";
  };
  const lookup = (clean) => {
    if (exact[clean] !== undefined) return exact[clean];
    for (const [pattern, replacement] of patterns) {
      const match = pattern.exec(clean);
      if (match) return replacement.replace(/\$(\d)/g, (_all, index) => part(match[Number(index)]));
    }
    return undefined;
  };
  // One text: the whole text if known, otherwise the first pattern that fits, otherwise each part between
  // the dots of a list like "A · B". Unknown text stays as it is.
  KB.t = (text) => {
    const clean = String(text).replace(/\s+/g, " ").trim();
    if (!clean) return text;
    let english = lookup(clean);
    if (clean.includes(" · ")) {
      const pieces = (english ?? clean).split(" · ");
      const done = pieces.map((piece) => lookup(piece) ?? piece);
      if (done.some((piece, index) => piece !== pieces[index])) english = done.join(" · ");
    }
    if (english === undefined) {
      if (/[äöüÄÖÜß]/.test(clean) || /\b(und|der|die|das|nicht|oder|für|mit|noch|keine?)\b/.test(clean)) KB.missing.add(clean);
      return text;
    }
    if (/[äöüÄÖÜß]/.test(english)) KB.missing.add(english);
    const lead = /^\s*/.exec(text)[0];
    const tail = /\s*$/.exec(text)[0];
    return lead + english + tail;
  };

  const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"];
  const skip = (node) => {
    const parent = node.nodeType === 1 ? node : node.parentElement;
    return !parent || parent.closest("script, style, textarea, pre, code, [data-keep-language]") !== null;
  };
  const translateText = (node) => {
    if (skip(node)) return;
    const english = KB.t(node.nodeValue);
    if (english !== node.nodeValue) node.nodeValue = english;
  };
  const translateElement = (element) => {
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute?.(name);
      if (value) {
        const english = KB.t(value);
        if (english !== value) element.setAttribute(name, english);
      }
    }
  };
  const translateTree = (root) => {
    if (root.nodeType === 3) return translateText(root);
    if (root.nodeType !== 1) return;
    translateElement(root);
    for (const element of root.querySelectorAll("*")) translateElement(element);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(translateText);
  };
  const start = () => {
    translateTree(document.body);
    document.title = KB.t(document.title);
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "characterData") translateText(change.target);
        else if (change.type === "attributes") translateElement(change.target);
        else change.addedNodes.forEach(translateTree);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
