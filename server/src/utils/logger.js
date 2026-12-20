import { randomUUID } from "node:crypto";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function requestLogger(req, res, next) {
  const rawId = req.get("X-Request-ID")?.trim();
  const requestId = rawId && REQUEST_ID_PATTERN.test(rawId) ? rawId : randomUUID();
  req.requestId = requestId;
  res.set("X-Request-ID", requestId);
  const started = Date.now();
  res.on("finish", () => {
    console.log(JSON.stringify({
      event: "http_request",
      request_id: requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      duration_ms: Date.now() - started,
      user_id: req.userId,
    }));
  });
  next();
}
