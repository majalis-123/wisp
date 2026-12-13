import { useEffect, useState } from "react";

export type ThemeMode = "system" | "light" | "dark";

const STORAGE_KEY = "wisp_theme";
const THEME_EVENT = "wisp:theme-change";
const THEME_COLOR = { light: "#ffffff", dark: "#141930" } as const;

function paintThemeColor(mode: ThemeMode): void {
  const dark =
    mode === "system"
      ? window.matchMedia?.("(prefers-color-scheme: dark)").matches === true
      : mode === "dark";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? THEME_COLOR.dark : THEME_COLOR.light);
}

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    // ignore storage errors
  }
  return "system";
}

export function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement;
  if (mode === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", mode);
  }
  paintThemeColor(mode);
}

export function initTheme(): void {
  applyTheme(readStoredTheme());
}

export function setThemeMode(mode: ThemeMode): void {
  try {
    if (mode === "system") {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // ignore storage errors
  }
  applyTheme(mode);
  window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVENT, { detail: mode }));
}

export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(() => readStoredTheme());
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false,
  );

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onMq = (e: MediaQueryListEvent) => {
      setSystemDark(e.matches);
      if (!document.documentElement.hasAttribute("data-theme")) {
        paintThemeColor("system");
      }
    };
    mq?.addEventListener("change", onMq);

    const onTheme = (e: Event) => {
      const next = (e as CustomEvent<ThemeMode>).detail;
      setMode(next ?? readStoredTheme());
    };
    window.addEventListener(THEME_EVENT, onTheme);

    return () => {
      mq?.removeEventListener("change", onMq);
      window.removeEventListener(THEME_EVENT, onTheme);
    };
  }, []);

  const resolved: "light" | "dark" =
    mode === "system" ? (systemDark ? "dark" : "light") : mode;

  const toggleLightDark = () => {
    setThemeMode(resolved === "dark" ? "light" : "dark");
  };

  return { mode, resolved, setTheme: setThemeMode, toggleLightDark };
}
