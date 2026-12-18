export async function safeFetchJson<T = Record<string, unknown>>(
  url: string,
  options?: RequestInit
): Promise<T> {
  const resp = await fetch(url, options);
  const contentType = resp.headers.get('content-type') || '';
  const rawText = await resp.text();

  if (!contentType.includes('application/json')) {
    if (rawText.trim().startsWith('<')) {
      throw new Error(
        `The server returned an unexpected page (HTTP ${resp.status}) instead of data. Please try again in a moment.`
      );
    }
    throw new Error(rawText.slice(0, 200) || `Request failed (HTTP ${resp.status}).`);
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error(`Invalid server response (HTTP ${resp.status}). Please try again.`);
  }

  if (!resp.ok) {
    let message =
      typeof data.error === 'string' && data.error
        ? data.error
        : `Request failed (HTTP ${resp.status}).`;
    // Unwrap nested JSON error messages if returned by upstream SDK
    try {
      const nested = JSON.parse(message);
      if (nested?.error?.message) {
        message = String(nested.error.message);
      }
    } catch {
      // Plain error string
    }
    throw new Error(message);
  }

  return data as T;
}
