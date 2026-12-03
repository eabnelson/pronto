/** Local artifact HTML always runs with an opaque origin and no network access. */
export function widgetDocument(content: { html?: string; css?: string; javascript?: string }): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><style>${(content.css ?? "").replaceAll("</style", "<\\/style")}</style></head><body>${content.html ?? ""}<script>${(content.javascript ?? "").replaceAll("</script", "<\\/script")}</script></body></html>`;
}
