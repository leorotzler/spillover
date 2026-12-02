/** Cmd on macOS, Ctrl on Windows/Linux. */
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export const modKey = (e: KeyboardEvent | React.KeyboardEvent | MouseEvent | React.MouseEvent) => (isMac ? e.metaKey : e.ctrlKey);

export const MOD = isMac ? "⌘" : "Ctrl+";

/** Path helpers that work with both `\` and `/`. */
export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const stemOf = (p: string) => baseName(p).replace(/\.[^.]+$/, "");
export const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, "");
export const joinPath = (dir: string, name: string) => {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
};
