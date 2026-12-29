// Shared helpers for calling the app's API routes from client components.
// They never throw: a network error, an HTML login page or an invalid JSON body
// comes back as a failed result so the UI can show a message.

async function readJson(res) {
  try {
    return JSON.parse(await res.text());
  } catch {
    return null;
  }
}

/** fetch + JSON parse. `status: 0` means the request failed before a response
 *  arrived (network error). Returns { ok, status, data }. */
export async function requestJson(url, options = {}) {
  try {
    const res = await fetch(url, options);
    return { ok: res.ok, status: res.status, data: await readJson(res) };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/** POST a JSON body. Returns { ok, status, data }. */
export function postJson(url, body) {
  return requestJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Message for a failed call: network and session cases first, then the
 *  server's error, then the caller's fallback i18n key. */
export function apiErrorText({ status, data }, t, fallbackKey) {
  if (status === 0) return t("common.errNetwork");
  if (status === 401) return t("common.errSession");
  return data?.message || data?.error || (fallbackKey ? t(fallbackKey) : "");
}
