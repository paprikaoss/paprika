(function () {
  var isPt = /^pt\b/i.test(navigator.language || "");
  var copy = isPt
    ? {
        starting: "Iniciando servidor local e sidecars…",
        failed: "Paprika não pôde iniciar",
        pill: "Erro",
        folder: "Abrir pasta de dados",
        copyLog: "Copiar log",
        copied: "Copiado",
        retry: "Tentar novamente",
        retrying: "Tentando iniciar novamente…",
        minimize: "Minimizar",
        maximize: "Maximizar",
        close: "Fechar",
      }
    : {
        starting: "Starting local server and sidecars…",
        failed: "Paprika could not start",
        pill: "Error",
        folder: "Open data folder",
        copyLog: "Copy log",
        copied: "Copied",
        retry: "Try again",
        retrying: "Retrying startup…",
        minimize: "Minimize",
        maximize: "Maximize",
        close: "Close",
      };

  var statusEl = document.getElementById("status");
  var progressEl = document.getElementById("progress");
  var cardEl = document.getElementById("error-card");
  var titleEl = document.getElementById("error-title");
  var pillEl = document.getElementById("error-pill");
  var errEl = document.getElementById("error");
  var folderBtn = document.getElementById("btn-folder");
  var copyBtn = document.getElementById("btn-copy");
  var retryBtn = document.getElementById("btn-retry");

  statusEl.textContent = copy.starting;
  titleEl.textContent = copy.failed;
  pillEl.textContent = copy.pill;
  folderBtn.textContent = copy.folder;
  copyBtn.textContent = copy.copyLog;
  retryBtn.textContent = copy.retry;

  window.__paprikaSplashError = function (message) {
    statusEl.textContent = copy.failed;
    progressEl.style.display = "none";
    cardEl.setAttribute("data-visible", "true");
    errEl.textContent = String(message || "");
  };

  function invoke(cmd, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === "function") {
      return internals.invoke(cmd, args);
    }
    return Promise.resolve();
  }

  var chrome = window.__PAPRIKA_DESKTOP_CHROME__;
  if (chrome && chrome.customTitlebar) {
    document.documentElement.setAttribute(
      "data-chrome",
      chrome.controls === "native-left" ? "native-left" : "custom"
    );
    if (chrome.resizeEdges) {
      document.documentElement.setAttribute("data-resize-edges", "true");
    }
  }

  var minBtn = document.getElementById("win-min");
  var maxBtn = document.getElementById("win-max");
  var closeBtn = document.getElementById("win-close");
  if (minBtn) {
    minBtn.setAttribute("aria-label", copy.minimize);
    minBtn.addEventListener("click", function () {
      void invoke("plugin:window|minimize");
    });
  }
  if (maxBtn) {
    maxBtn.setAttribute("aria-label", copy.maximize);
    maxBtn.addEventListener("click", function () {
      void invoke("plugin:window|toggle_maximize");
    });
  }
  if (closeBtn) {
    closeBtn.setAttribute("aria-label", copy.close);
    closeBtn.addEventListener("click", function () {
      void invoke("plugin:window|close");
    });
  }
  var edges = document.querySelectorAll("[data-resize]");
  for (var i = 0; i < edges.length; i++) {
    edges[i].addEventListener("mousedown", function (event) {
      if (event.button !== 0) return;
      var direction = event.currentTarget.getAttribute("data-resize");
      if (direction) {
        event.preventDefault();
        void invoke("plugin:window|start_resize_dragging", { value: direction });
      }
    });
  }

  copyBtn.addEventListener("click", function () {
    var text = errEl.textContent || "";
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        copyBtn.textContent = copy.copied;
      });
    }
  });

  folderBtn.addEventListener("click", function () {
    void invoke("desktop_open_data_folder");
  });

  retryBtn.addEventListener("click", function () {
    cardEl.removeAttribute("data-visible");
    progressEl.style.display = "";
    statusEl.textContent = copy.retrying;
    void invoke("desktop_retry_start");
  });
})();
