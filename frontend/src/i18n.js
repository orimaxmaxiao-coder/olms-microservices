// NEW (SRS UH-03): English, Thai and Simplified Chinese user interface.
// The pages are written in English; this module translates every visible text node and the
// placeholder / title / aria-label attributes with a dictionary (i18n-dict.json, ~740 phrases).
// A MutationObserver re-translates whatever React adds or changes, so switching language is
// immediate and needs no reload. Names, class titles and other user data are not in the
// dictionary and stay as they were typed. The choice is saved in this browser.
import DICT from './i18n-dict.json';

export const LANGS = [['en', 'EN'], ['th', 'ไทย'], ['zh', '中文']];
const KEY = 'olms_lang';
const ATTRS = ['placeholder', 'title', 'aria-label'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);

let lang = (() => { try { const l = localStorage.getItem(KEY); return DICT[l] ? l : 'en'; } catch { return 'en'; } })();
const original = new WeakMap(); // text node -> English text
const written = new WeakMap();  // text node -> text we wrote (to ignore our own mutations)
const attrState = new WeakMap(); // element -> { attr: { en, out } }

export const currentLang = () => lang;

// for sentences with numbers or names inside: t('You missed {missed} of {total} check-ins', { missed: 1, total: 2 })
export function t(template, vars = {}) {
  const text = (lang !== 'en' && DICT[lang][template]) || template;
  return text.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

// re-render a component when the language changes (for t() sentences)
import { useEffect, useState } from 'react';
export function useLang() {
  const [l, set] = useState(lang);
  useEffect(() => {
    const on = (e) => set(e.detail);
    window.addEventListener('olms:lang', on);
    return () => window.removeEventListener('olms:lang', on);
  }, []);
  return l;
}

function translate(s) {
  if (lang === 'en' || !s) return s;
  const key = s.replace(/\s+/g, ' ').trim();
  if (!key) return s;
  const t = DICT[lang][key];
  if (!t) return s;
  const lead = s.match(/^\s*/)[0];
  const tail = s.match(/\s*$/)[0];
  return lead + t + tail;
}

const skipped = (el) => !el || el.closest?.('[data-no-i18n]') || SKIP.has(el.tagName) || el.isContentEditable;

function doText(node) {
  if (skipped(node.parentElement)) return;
  const v = node.nodeValue;
  if (written.get(node) === v) return; // our own change
  original.set(node, v);
  const t = translate(v);
  if (t !== v) { written.set(node, t); node.nodeValue = t; } else written.delete(node);
}

function doAttrs(el) {
  if (skipped(el)) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const v = el.getAttribute(a);
    const st = attrState.get(el) || {};
    if (st[a] && st[a].out === v) continue;
    const t = translate(v);
    st[a] = { en: v, out: t };
    attrState.set(el, st);
    if (t !== v) el.setAttribute(a, t);
  }
}

function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  doAttrs(root);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) (n.nodeType === 3 ? doText(n) : doAttrs(n));
}

// switching: put the English back first, then translate again
function retranslateAll() {
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === 3) {
      if (original.has(n) && written.get(n) === n.nodeValue) { const en = original.get(n); written.set(n, en); n.nodeValue = en; }
      written.delete(n);
      doText(n);
    } else {
      const st = attrState.get(n);
      if (st) for (const a of Object.keys(st)) if (n.getAttribute(a) === st[a].out) n.setAttribute(a, st[a].en);
      attrState.delete(n);
      doAttrs(n);
    }
  }
}

export function setLang(l) {
  if (!DICT[l] && l !== 'en') return;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : l;
  retranslateAll();
  window.dispatchEvent(new CustomEvent('olms:lang', { detail: l }));
}

export function startI18n() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  walk(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
