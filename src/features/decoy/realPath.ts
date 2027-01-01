import { resolvePath } from "react-router-dom";

/**
 * The decoy moves the address like the real app does. Where the real app was is
 * kept here, also across a reload, and put back once the real PIN is entered.
 */
const REAL_PATH_KEY = "letterhouse-lock-path";

function read(): string | null {
  try {
    return sessionStorage.getItem(REAL_PATH_KEY);
  } catch {
    return null;
  }
}

let realPath = read();

/** The first call counts. Later ones would only see where the decoy went. */
export function keepRealPath(path: string): void {
  if (realPath !== null) return;
  // The router tidies up the addresses it is sent to, such as "//". Kept untidy,
  // this one would never match where the app arrives.
  const { pathname, search } = resolvePath(path);
  realPath = pathname + search;
  try {
    sessionStorage.setItem(REAL_PATH_KEY, realPath);
  } catch {
    /* still known until the next reload */
  }
}

export function isRealPathKept(): boolean {
  return realPath !== null;
}

/** Where to go before showing the real app, or null if it is already there. */
export function pathToRestore(pathname: string): string | null {
  return realPath !== null && realPath.split("?")[0] !== pathname ? realPath : null;
}

export function forgetRealPath(): void {
  if (realPath === null) return;
  realPath = null;
  try {
    sessionStorage.removeItem(REAL_PATH_KEY);
  } catch {
    /* ignore */
  }
}
