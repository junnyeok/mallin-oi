export function withVideoFirstFrame(url) {
  // Seek past the short leading edit in phone videos so WebKit can draw the opening image while paused.
  return url && !url.includes('#') ? `${url}#t=0.033` : url;
}
