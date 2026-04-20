chrome.runtime.onInstalled.addListener(() => {
  /* Service worker keeps the extension alive for MV3; runner I/O happens in the popup. */
});
