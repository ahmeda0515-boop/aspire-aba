const configuredAppOrigin = import.meta.env.VITE_ASPIRE_APP_ORIGIN?.trim();
export const PRODUCTION_APP_ORIGIN = "https://app.aspireaba.net";

function normalizeOrigin(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  try {
    const url = new URL(value);
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveAppOrigin(
  configuredOrigin: string | undefined,
  hostname: string,
): string | null {
  const configured = normalizeOrigin(configuredOrigin);
  if (configured) return configured;

  if (hostname === "aspireaba.net" || hostname === "www.aspireaba.net") {
    return PRODUCTION_APP_ORIGIN;
  }

  return null;
}

export function resolveGeneratedDeploymentRedirect(
  currentUrl: string,
): string | null {
  try {
    const current = new URL(currentUrl);
    if (!current.hostname.endsWith(".replit.app")) {
      return null;
    }

    return new URL(
      `${current.pathname}${current.search}${current.hash}`,
      PRODUCTION_APP_ORIGIN,
    ).toString();
  } catch {
    return null;
  }
}

const appOrigin = resolveAppOrigin(
  configuredAppOrigin,
  typeof window === "undefined" ? "" : window.location.hostname,
);

export function appUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  if (appOrigin) {
    return `${appOrigin}${normalizedPath}`;
  }

  const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
  return `${basePath}${normalizedPath}`;
}