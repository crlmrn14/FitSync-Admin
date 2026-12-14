const LOADED = new Map();
/** Loads a library once per visit (switching pages does not download or run it again). */
export function loadScript(src) {
  if (LOADED.has(src)) return LOADED.get(src);
  const p = new Promise((ok) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { LOADED.delete(src); ok(); };
    document.head.appendChild(s);
  });
  LOADED.set(src, p);
  return p;
}
