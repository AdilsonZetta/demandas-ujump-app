/* App shell + planilha.
   A planilha pública não envia CORS. O app carrega o gviz como script.
   Rede primeiro: com internet, a resposta nova segue para a página.
   Sem rede, devolve o último script confirmado e, se faltar, o modelo salvo. */
var SHELL_CACHE = "ujump-shell-v37";
var DATA_CACHE = "ujump-data-v1";
var SHELL_FILES = [
  "index.html",
  "styles.css",
  "logic.js",
  "config.js",
  "app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
];

var pendingSheets = Object.create(null);
var ackedClients = Object.create(null);

function abs(path) {
  return new URL(path, self.location).href;
}

function isSheetRequest(url) {
  return url.hostname === "docs.google.com" && url.pathname.indexOf("/spreadsheets/") !== -1 && url.pathname.endsWith("/gviz/tq");
}

function sheetCacheKey(requestUrl) {
  var url = new URL(requestUrl);
  url.searchParams.delete("t");
  url.searchParams.delete("_");
  return url.toString();
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return Promise.all(
        SHELL_FILES.map(function (path) {
          var url = abs(path) + "?v=" + encodeURIComponent(SHELL_CACHE);
          return fetch(url, { cache: "no-store" }).then(function (response) {
            if (!response.ok) throw new Error("Falha ao pré-carregar " + path);
            return cache.put(abs(path), response);
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

function rescueUrl(clientUrl) {
  var url;
  try {
    url = new URL(clientUrl);
  } catch (err) {
    return "";
  }
  if (url.searchParams.get("shell") === SHELL_CACHE || url.searchParams.get("v") === SHELL_CACHE) return "";
  url.searchParams.set("shell", SHELL_CACHE);
  url.searchParams.set("v", SHELL_CACHE);
  url.searchParams.delete("t");
  return url.href;
}

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key !== SHELL_CACHE && key !== DATA_CACHE) return caches.delete(key);
          return undefined;
        })
      );
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      return self.clients.matchAll({ type: "window", includeUncontrolled: true });
    }).then(function (list) {
      var watched = list.map(function (client) { return client.id; });
      list.forEach(function (client) {
        client.postMessage({ type: "shell-update", version: SHELL_CACHE });
      });
      return new Promise(function (resolve) {
        setTimeout(resolve, 900);
      }).then(function () {
        return watched;
      });
    }).then(function (watched) {
      return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
        return { watched: watched, list: list };
      });
    }).then(function (snap) {
      return Promise.all(snap.list.map(function (client) {
        if (snap.watched.indexOf(client.id) === -1 || ackedClients[client.id]) return undefined;
        var next = rescueUrl(client.url);
        if (!next || typeof client.navigate !== "function") return undefined;
        return client.navigate(next).catch(function () { return undefined; });
      }));
    })
  );
});

function networkFirstSheet(request) {
  var key = sheetCacheKey(request.url);
  var sheet = new URL(request.url).searchParams.get("sheet") || "";
  return fetch(request, { cache: "no-store" }).then(function (fresh) {
    if (request.destination === "script") {
      pendingSheets[sheet] = { key: key, response: fresh.clone() };
    }
    return fresh;
  }).catch(function () {
    if (request.destination !== "script") {
      return new Response("", { status: 504, statusText: "Offline" });
    }
    return caches.open(DATA_CACHE).then(function (cache) {
      return cache.match(key).then(function (cached) {
        if (cached) return cached;
        return new Response("", { status: 504, statusText: "Offline" });
      });
    });
  });
}

function isShellPath(url) {
  if (url.origin !== self.location.origin) return false;
  var shellPrefix = new URL("./", self.location).pathname;
  return url.pathname.indexOf(shellPrefix) === 0;
}

function shellNeedsReload(request, url) {
  if (request.mode === "navigate" || request.destination === "document") return true;
  if (request.destination === "script" || request.destination === "style") return true;
  return /\.(html|js|css|webmanifest)$/.test(url.pathname) || /\/$/.test(url.pathname);
}

function shellNetworkUrl(requestUrl) {
  var url = new URL(requestUrl);
  url.searchParams.delete("t");
  url.searchParams.delete("shell");
  if (!url.searchParams.get("v")) url.searchParams.set("v", SHELL_CACHE);
  return url.toString();
}

function shellCacheUrl(requestUrl) {
  var url = new URL(requestUrl);
  url.search = "";
  url.hash = "";
  return url.toString();
}

function networkFirstShell(request) {
  var url = new URL(request.url);
  var freshRequest = shellNeedsReload(request, url);
  var network = freshRequest
    ? fetch(shellNetworkUrl(request.url), { cache: "no-store", credentials: "same-origin", redirect: "follow" })
    : fetch(request);
  return network.then(function (fresh) {
    if (fresh && fresh.ok && fresh.type === "basic" && !fresh.redirected) {
      var copy = fresh.clone();
      caches.open(SHELL_CACHE).then(function (cache) {
        return cache.put(shellCacheUrl(request.url), copy);
      });
    }
    return fresh;
  }).catch(function () {
    return caches.open(SHELL_CACHE).then(function (cache) {
      return cache.match(shellCacheUrl(request.url)).then(function (cached) {
        if (cached) return cached;
        if (request.mode === "navigate") return cache.match(abs("index.html"));
        return new Response("", { status: 504, statusText: "Offline" });
      });
    });
  });
}

self.addEventListener("fetch", function (event) {
  var url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.pathname.endsWith("/sw.js")) return;
  if (url.pathname.endsWith("/version.json")) {
    event.respondWith(
      fetch(event.request.url, { cache: "no-store", credentials: "same-origin", redirect: "follow" }).catch(function () {
        return new Response("", { status: 504, statusText: "Offline" });
      })
    );
    return;
  }
  if (url.pathname.endsWith("/offline-model.json")) {
    event.respondWith(
      caches.open(DATA_CACHE).then(function (cache) {
        return cache.match(abs("offline-model.json")).then(function (cached) {
          return cached || new Response("", { status: 404 });
        });
      })
    );
    return;
  }
  if (isSheetRequest(url)) {
    event.respondWith(networkFirstSheet(event.request));
    return;
  }
  if (url.pathname.indexOf("/criativos/") !== -1) return;
  if (isShellPath(url)) {
    event.respondWith(networkFirstShell(event.request));
  }
});

function scopedNotificationUrl(raw) {
  var scopeHref = (self.registration && self.registration.scope) || new URL("./", self.location).href;
  var scope = new URL(scopeHref);
  var value = String(raw || "").trim();
  if (!value) return new URL("./", scope).href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    var absolute;
    try {
      absolute = new URL(value);
    } catch (err) {
      return new URL("./", scope).href;
    }
    if (absolute.href.indexOf(scope.href) === 0) return absolute.href;
    if (absolute.origin !== scope.origin) return new URL("./", scope).href;
    value = absolute.pathname + absolute.search + absolute.hash;
  }
  if (value.charAt(0) === "/") {
    if (value.indexOf(scope.pathname) === 0) return new URL(value, scope.origin).href;
    value = "./" + value.replace(/^\/+/, "");
  }
  if (value.charAt(0) === "?" || value.charAt(0) === "#") value = "./" + value;
  return new URL(value, scope).href;
}

self.addEventListener("push", function (event) {
  var payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (err) {
    payload = { body: event.data ? event.data.text() : "" };
  }
  var target = scopedNotificationUrl(payload.url || "./");
  var rawTag = String(payload.tag || "").trim();
  var tag = rawTag && rawTag !== "ujump"
    ? rawTag
    : "ujump-" + String(payload.id || "") + "-" + Date.now();
  var options = {
    body: payload.body || "",
    icon: abs("icons/icon-192.png"),
    badge: abs("icons/icon-192.png"),
    data: { url: target },
  };
  if (tag) {
    options.tag = tag;
    options.renotify = true;
  }
  event.waitUntil(self.registration.showNotification(payload.title || "Demandas", options));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var raw = (event.notification.data && event.notification.data.url) || "./";
  var target = scopedNotificationUrl(raw);
  var scope = (self.registration && self.registration.scope) || new URL("./", self.location).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url.indexOf(scope) !== 0) continue;
      var client = list[i];
      client.postMessage({ type: "notification-open", url: target });
      var pending = client.focus();
      if (typeof client.navigate === "function") {
        pending = Promise.resolve(pending).then(function () {
          return client.navigate(target);
        }).then(function (navigated) {
          if (navigated && navigated.focus) return navigated.focus();
          return client.focus();
        }).catch(function () {
          return client.focus();
        });
      }
      return pending;
    }
    if (self.clients.openWindow) return self.clients.openWindow(target);
    return undefined;
  }));
});

self.addEventListener("message", function (event) {
  var data = event.data || {};
  if (data.type === "shell-ack" && event.source) {
    ackedClients[event.source.id] = true;
    return;
  }
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "commit-sheet") {
    var pending = pendingSheets[data.sheet || ""];
    delete pendingSheets[data.sheet || ""];
    if (!pending) return;
    event.waitUntil(
      caches.open(DATA_CACHE).then(function (cache) {
        return cache.put(pending.key, pending.response);
      })
    );
    return;
  }
  if (data.type === "discard-sheet") {
    delete pendingSheets[data.sheet || ""];
    return;
  }
  if (data.type === "store-model") {
    event.waitUntil(
      caches.open(DATA_CACHE).then(function (cache) {
        return cache.put(
          abs("offline-model.json"),
          new Response(JSON.stringify(data.model), {
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );
  }
});
