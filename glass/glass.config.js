/*
 * Galaxy is served from the domain root by the server build, but the static
 * build can sit in a subfolder, so every path here starts from the folder
 * Galaxy was opened from:
 *   service worker   its scope, which is the folder servy.js is in
 *   page             the folder above this file (glass/glass.config.js)
 *   proxied worker   the address up to the proxy prefix
 */
(function () {
  let base;
  if (typeof ServiceWorkerGlobalScope !== "undefined" && self instanceof ServiceWorkerGlobalScope) {
    base = new URL(self.registration.scope).pathname;
  } else if (typeof document !== "undefined" && document.currentScript && document.currentScript.src) {
    base = new URL("..", document.currentScript.src).pathname;
  } else {
    const path = self.location.pathname;
    const i = path.indexOf("/ball/glass/");
    const j = path.indexOf("/glass/");
    base = i >= 0 ? path.slice(0, i + 1) : j >= 0 ? path.slice(0, j + 1) : "/";
  }

  self.__se$config = {
    prefix: base + "ball/glass/",
    encodeUrl: Fathom.codec.xor.encode,
    decodeUrl: Fathom.codec.xor.decode,
    handler: base + "glass/glass.handler.js",
    client: base + "glass/glass.client.js",
    bundle: base + "glass/glass.bundle.js",
    config: base + "glass/glass.config.js",
    sw: base + "glass/glass.sw.js",
  };
})();
