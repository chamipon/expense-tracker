export function allowed(
  subject: string | undefined,
  list = process.env.HEARTH_GOOGLE_IDS,
) {
  const ids = list?.split(",").map((id) => id.trim()) ?? [];
  return (
    !!subject &&
    ids.length >= 1 &&
    ids.length <= 2 &&
    ids.every((id) => /^\d{1,255}$/.test(id)) &&
    ids.includes(subject)
  );
}
export function localMode() {
  return (
    process.env.NODE_ENV === "development" &&
    !process.env.VERCEL &&
    process.env.HEARTH_LOCAL === "1"
  );
}
export function configured() {
  return Boolean(
    process.env.AUTH_GOOGLE_ID &&
    process.env.AUTH_GOOGLE_SECRET &&
    process.env.AUTH_SECRET &&
    process.env.AUTH_SECRET.length >= 32,
  );
}
