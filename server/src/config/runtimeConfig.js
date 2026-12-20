export function validateJwtSecret(value = process.env.JWT_SECRET) {
  if (typeof value !== "string" || value.length < 32 || value.length > 256
      || /change_this|changeme|replace_me|your_secret/i.test(value)) {
    throw new Error("JWT_SECRET must be a non-placeholder secret of 32-256 characters.");
  }
  return value;
}

export function getAllowedOrigins(value = process.env.CLIENT_ORIGIN) {
  if (typeof value !== "string" || !value.trim()) return false;
  const origins = value.split(",").map((origin) => origin.trim()).filter(Boolean);
  if (origins.includes("*")) {
    throw new Error("CLIENT_ORIGIN must not include '*' when credentials are enabled.");
  }
  return origins.length ? origins : false;
}

export function getRequestTimeoutMs(value = process.env.REQUEST_TIMEOUT_MS) {
  if (value === undefined || value === "") return 600000;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 15000 || parsed > 3600000) {
    throw new Error("Invalid REQUEST_TIMEOUT_MS");
  }
  return parsed;
}
