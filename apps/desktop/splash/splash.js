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

  function invoke(cmd) {
    var internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === "function") {
      return internals.invoke(cmd);
    }
    return Promise.resolve();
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
