export function withVideoFirstFrame(url) {
  // A start time just inside the first frame makes WebKit decode it while paused.
  return url && !url.includes('#') ? `${url}#t=0.001` : url;
}
