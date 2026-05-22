const API_URL = "http://localhost:5000";

export async function apiFetch(path, { token, method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (_err) {
    throw new Error("Cannot connect to backend. Start backend server on port 5000.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Request failed");
  return data;
}

// Reads a Server-Sent Events stream from the backend and forwards events to
// the supplied callbacks. Each SSE `data:` line is either the sentinel
// `[DONE]` or a JSON object of shape `{ delta?, reasoning?, error? }`.
// Resolves when the stream ends; rejects only on non-abort network/HTTP errors.
export async function apiStream(path, { token, method = "POST", body, signal, onChunk, onReasoning } = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    if (signal?.aborted) return;
    throw new Error("Cannot connect to backend. Start backend server on port 5000.");
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.message) message = data.message;
    } catch (_) {}
    throw new Error(message);
  }

  if (!res.body || !res.body.getReader) {
    throw new Error("Streaming not supported by this browser.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      let read;
      try {
        read = await reader.read();
      } catch (err) {
        if (signal?.aborted) return;
        throw err;
      }
      const { done, value } = read;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const rawEvent = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const dataLine = rawEvent
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l.startsWith("data:"));
        if (!dataLine) continue;
        const payload = dataLine.slice(5).trim();
        if (payload === "[DONE]") {
          try { reader.cancel(); } catch (_) {}
          return;
        }
        let parsed;
        try { parsed = JSON.parse(payload); } catch (_) { continue; }
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.reasoning != null && onReasoning) onReasoning(parsed.reasoning);
        if (parsed.delta != null && onChunk) onChunk(parsed.delta);
      }
    }
  } finally {
    try { reader.releaseLock?.(); } catch (_) {}
  }
}

export { API_URL };
