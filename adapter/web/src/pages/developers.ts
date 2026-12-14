function chapter(key: string, label: string, subtitle: string, file = "") {
  return { key, label, subtitle, file, href: key === "index" ? "/" : "/" + key, raw: "/" + key + ".md" };
}

export const developerPages = [
  chapter("index", "Overview", "Building clients on Zo", "docs/building-clients.md"),
  chapter("quickstart", "Quickstart", "Build a Rust & Rune client", "docs/rust-clients.md"),
  chapter("architecture", "Architecture", "Data flow, access & sync", "ARCHITECTURE.md"),
  chapter("adapter", "Zo adapter", "Gateway & workspace Function", "adapter/README.md"),
  chapter("framework", "Client framework", "Shared state, transport & UI", "framework/README.md"),
  chapter("protocol", "Workspace protocol", "Records & capabilities", "docs/workspace-protocol.md"),
  chapter("pronto", "Pronto example", "The social feed client", "clients/pronto/README.md"),
  chapter("reference", "Actions & schemas", "Requests, inputs & Zo versions"),
  chapter("rust", "Rust API", "Signatures & source links"),
  chapter("compatibility", "Zo compatibility", "Track upstream changes", "docs/zo-compatibility.md"),
  chapter("maintenance", "Maintenance", "Checks, upgrades & releases", "docs/maintaining-clients.md"),
  chapter("changelog", "Changelog", "Recent repository changes"),
];
