// Pure classification only. Future official metadata adapters can consume this
// descriptor without changing the submitted URL or the recipe checksum.
export type Video = {
  platform: "youtube" | "tiktok" | "instagram" | "unknown";
  kind: "video" | "short_link" | "unsupported";
  id?: string;
  normalizedUrl?: string;
};

export function identifyVideo(raw: string): Video {
  const unknown: Video = { platform: "unknown", kind: "unsupported" };
  // URL normalizes empty credentials, whitespace and backslashes. Reject
  // those spellings before checking the parsed hostname.
  if (!/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#]|$)/i.test(raw) || /[\\\s]/.test(raw)) return unknown;
  let url: URL;
  try { url = new URL(raw); } catch { return unknown; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return unknown;
  const host = url.hostname;
  const path = url.pathname;
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host)) {
    const ids = url.searchParams.getAll("v");
    const id = host === "youtu.be" ? /^\/([\w-]{11})\/?$/.exec(path)?.[1]
      : path === "/watch" && ids.length === 1 ? ids[0]
      : /^\/(?:shorts|embed)\/([\w-]{11})\/?$/.exec(path)?.[1];
    if (id && /^[\w-]{11}$/.test(id)) {
      return { platform: "youtube", kind: "video", id, normalizedUrl: "https://www.youtube.com/watch?v=" + id };
    }
  }
  const tiktok = ["tiktok.com", "www.tiktok.com"].includes(host);
  const shortHost = ["vm.tiktok.com", "vt.tiktok.com"].includes(host);
  if ((shortHost && /^\/[\w-]+\/?$/.test(path)) || (tiktok && /^\/t\/[\w-]+\/?$/.test(path))) {
    return { platform: "tiktok", kind: "short_link", normalizedUrl: url.origin + path };
  }
  if (tiktok) {
    const id = /^\/@[\w.]+\/video\/(\d{1,24})\/?$/.exec(path)?.[1];
    if (id) return { platform: "tiktok", kind: "video", id, normalizedUrl: url.origin + path };
  }
  if (["instagram.com", "www.instagram.com"].includes(host)) {
    const id = /^\/(?:reel|reels|p|tv)\/([\w-]{1,64})\/?$/.exec(path)?.[1];
    if (id) return { platform: "instagram", kind: "video", id, normalizedUrl: url.origin + path };
  }
  return unknown;
}
