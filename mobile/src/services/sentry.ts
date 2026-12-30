const SENTRY_DSN = (import.meta.env.VITE_SENTRY_DSN || '').trim();

interface ParsedDsn {
  endpoint: string;
  key: string;
}

const parseDsn = (dsn: string): ParsedDsn | null => {
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\//, '');
    if (!url.username || !projectId) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/store/`,
      key: url.username,
    };
  } catch {
    return null;
  }
};

const parsedDsn = SENTRY_DSN ? parseDsn(SENTRY_DSN) : null;

export const captureError = (error: unknown, context?: Record<string, unknown>): void => {
  if (!parsedDsn) return;
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;

  const payload = {
    level: 'error',
    platform: 'javascript',
    message,
    extra: {
      ...context,
      stack,
      url: typeof window !== 'undefined' ? window.location.href : undefined,
    },
    tags: {
      app: 'keke-ride-mobile',
      version: '1.3.1',
    },
  };

  void fetch(`${parsedDsn.endpoint}?sentry_version=7&sentry_key=${encodeURIComponent(parsedDsn.key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => undefined);
};

export const initSentry = (): void => {
  if (!parsedDsn || typeof window === 'undefined') return;

  window.addEventListener('error', (event) => {
    captureError(event.error || event.message, { source: event.filename, line: event.lineno });
  });

  window.addEventListener('unhandledrejection', (event) => {
    captureError(event.reason, { type: 'unhandledrejection' });
  });
};
