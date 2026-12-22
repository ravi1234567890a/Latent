// Model files are stored as base64 inside JSON, because the hosted page only serves known file types.
export const bytes = s =>
  Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : Uint8Array.from(atob(s), c => c.charCodeAt(0));

// Loads `<dir>models.json` ({ file name: base64 }) and returns a function from file name to URL.
export async function modelFiles(dir) {
  const r = await fetch(new URL(dir + 'models.json', document.baseURI));
  if (!r.ok) throw new Error('Could not load the detection model.');
  const urls = Object.fromEntries(
    Object.entries(await r.json()).map(([n, s]) => [n, URL.createObjectURL(new Blob([bytes(s)]))]),
  );
  return f => urls[f] || new URL(dir + f, document.baseURI).href;
}
