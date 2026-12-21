export function getApiBaseUrl() {
  return "/api";
}
export function joinApiUrl(base: string, path: string) {
  return base + (path.startsWith("/") ? path : "/" + path);
}
