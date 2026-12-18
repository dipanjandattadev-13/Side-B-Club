/* SIDE B CLUB — safe DOM helpers (src/lib/dom.js).
   Admin-editable text (product names, prices) is always assigned with
   textContent / setAttribute; there is no innerHTML helper for dynamic text
   anywhere in the app. */

export const qs = (selector, scope = document) => scope.querySelector(selector);
export const qsa = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        if (dataValue != null) node.dataset[dataKey] = String(dataValue);
      }
    } else if (key === 'style' && typeof value === 'object') {
      for (const [styleKey, styleValue] of Object.entries(value)) {
        if (styleValue != null) node.style.setProperty(styleKey, String(styleValue));
      }
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

function append(node, children) {
  const list = Array.isArray(children) ? children : [children];
  list.forEach((child) => {
    if (child == null || child === false) return;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  });
  return node;
}

export function clear(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function setAttr(node, name, value) {
  if (!node) return;
  if (value == null) node.removeAttribute(name);
  else node.setAttribute(name, String(value));
}

/** Only palette token names are allowed as swatch colour roles. */
export function safeVarRole(role) {
  return /^[a-z0-9-]+$/.test(role || '') ? `var(--${role})` : 'var(--beige)';
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Visible, enabled focusable descendants of `root` (skips inert subtrees). */
export function focusableIn(root) {
  if (!root) return [];
  return qsa(FOCUSABLE, root).filter((node) => !node.closest('[inert]') && node.getClientRects().length > 0);
}
