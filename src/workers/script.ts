// Only executable code is held by these two page-wide URLs, never user data.
const scripts = new Map<string, string>();
export function scriptURL(code: string) {
  let url = scripts.get(code);
  if (!url) {
    url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    scripts.set(code, url);
  }
  return url;
}
export function releaseScripts() {
  for (const url of scripts.values()) URL.revokeObjectURL(url);
  scripts.clear();
}
