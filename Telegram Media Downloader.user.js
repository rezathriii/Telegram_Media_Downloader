// ==UserScript==
// @name         Telegram Media Downloader
// @name:en      Telegram Media Downloader
// @version      1.1.0
// @namespace    https://github.com/rezathriii/Telegram-Media-Downloader
// @description  Download images, GIFs, videos, and voice messages on the Telegram webapp from private channels that disable downloading and restrict saving content
// @description:en  Download images, GIFs, videos, and voice messages on the Telegram webapp from private channels that disable downloading and restrict saving content
// @author       rev
// @license      GNU GPLv3
// @website      https://github.com/rezathriii/Telegram-Media-Downloader
// @match        https://web.telegram.org/*
// @icon         https://img.icons8.com/color/452/telegram-app--v5.png
// ==/UserScript==

(function () {
  const logger = {
    info: (message, fileName = null) => {
      console.log(
        `[Tel Download] ${fileName ? `${fileName}: ` : ""}${message}`,
      );
    },
    error: (message, fileName = null) => {
      console.error(
        `[Tel Download] ${fileName ? `${fileName}: ` : ""}${message}`,
      );
    },
  };
  // Unicode values for icons (used in /k/ app)
  // https://github.com/morethanwords/tweb/blob/master/src/icons.ts
  const DOWNLOAD_ICON = "\uE95E";
  const FORWARD_ICON = "\uE97A";
  const contentRangeRegex = /^bytes (\d+)-(\d+)\/(\d+)$/;
  const REFRESH_DELAY = 500;
  // Progress UI mode: 'panel' = visible panel (default),
  // 'background' = minimal background indicator, 'hidden' = no UI shown
  const PROGRESS_MODE = "panel";
  const hashCode = (s) => {
    var h = 0,
      l = s.length,
      i = 0;
    if (l > 0) {
      while (i < l) {
        h = ((h << 5) - h + s.charCodeAt(i++)) | 0;
      }
    }
    return h >>> 0;
  };

  // Queue for click-collected downloads (persisted to sessionStorage)
  const QUEUE_KEY = "tel-downloader-queue-v1";
  let downloadQueue = [];

  const loadQueue = () => {
    try {
      const raw = sessionStorage.getItem(QUEUE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) downloadQueue = parsed;
    } catch (e) {
      logger.error("Failed to load queue: " + e.message);
    }
  };

  const saveQueue = () => {
    try {
      sessionStorage.setItem(QUEUE_KEY, JSON.stringify(downloadQueue));
    } catch (e) {
      logger.error("Failed to save queue: " + e.message);
    }
  };

  const parseFileNameFromUrl = (url) => {
    if (!url) return null;
    if (url.startsWith("blob:")) return "blob_" + hashCode(url).toString(36);
    try {
      const parts = url.split("/");
      const last = parts[parts.length - 1];
      const meta = JSON.parse(decodeURIComponent(last));
      if (meta && meta.fileName) return meta.fileName;
    } catch (e) {
      // ignore
    }
    try {
      const u = new URL(url, location.origin);
      const seg = u.pathname.split("/").filter(Boolean).pop();
      if (seg) return decodeURIComponent(seg);
    } catch (e) {}
    return "unknown_" + hashCode(url).toString(36);
  };

  const addToQueue = (url, type) => {
    if (!url) return false;
    // Prevent duplicates for same URL unless previous entry errored
    const existing = downloadQueue.find((it) => it.url === url);
    if (existing && existing.status !== "error") {
      // already in queue
      showToast("Already in queue");
      // refresh timestamp
      existing.createdAt = new Date().toISOString();
      saveQueue();
      renderQueuePanel();
      return false;
    }
    const id = hashCode(url + "|" + Date.now()).toString(36);
    const item = {
      id,
      url,
      fileName: parseFileNameFromUrl(url),
      type:
        type ||
        (url.indexOf("audio") >= 0
          ? "audio"
          : url.indexOf(".jpg") >= 0 || url.indexOf(".png") >= 0
            ? "image"
            : "video"),
      status: "queued",
      createdAt: new Date().toISOString(),
    };
    downloadQueue.push(item);
    saveQueue();
    renderQueuePanel();
    showToast("Added to queue");
    return true;
  };

  const removeFromQueue = (id) => {
    downloadQueue = downloadQueue.filter((it) => it.id !== id);
    saveQueue();
    renderQueuePanel();
  };

  const startDownloadItem = (item) => {
    if (!item || !item.url) return;
    item.status = "downloading";
    item.progress = 0;
    renderQueuePanel();
    const onComplete = () => {
      item.status = "done";
      item.progress = 100;
      saveQueue();
      renderQueuePanel();
    };
    const onError = (err) => {
      logger.error(
        "Download failed: " + (err && err.message ? err.message : err),
        item.fileName,
      );
      item.status = "error";
      saveQueue();
      renderQueuePanel();
    };
    const onProgress = (p) => {
      item.progress = p;
      renderQueuePanel();
    };

    try {
      if (item.type === "audio")
        tel_download_audio(item.url, {
          hideProgress: true,
          onComplete,
          onError,
          onProgress,
        });
      else if (item.type === "image")
        tel_download_image(item.url, {
          hideProgress: true,
          onComplete,
          onError,
          onProgress,
        });
      else
        tel_download_video(item.url, {
          hideProgress: true,
          onComplete,
          onError,
          onProgress,
        });
    } catch (e) {
      onError(e);
    }
  };

  const downloadAll = () => {
    // start downloads sequentially to avoid overload
    const toDownload = downloadQueue.filter((it) => it.status === "queued");
    let idx = 0;
    const next = () => {
      if (idx >= toDownload.length) return;
      const it = toDownload[idx++];
      startDownloadItem(it);
      setTimeout(next, 500);
    };
    next();
  };

  // Queue UI
  let queuePanelOpen = false;
  const renderQueuePanel = () => {
    const container = document.getElementById("tel-downloader-queue-container");
    if (!container) return;
    const list = container.querySelector(".td-queue-list");
    const count = container.querySelector(".td-queue-count");
    list.innerHTML = "";
    downloadQueue.forEach((it) => {
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.justifyContent = "space-between";
      row.style.alignItems = "center";
      row.style.padding = "4px 6px";
      row.style.borderBottom = "1px solid rgba(255,255,255,0.04)";

      const label = document.createElement("div");
      label.style.flex = "1";
      label.style.marginRight = "6px";
      label.style.overflow = "hidden";
      label.style.textOverflow = "ellipsis";
      label.style.whiteSpace = "nowrap";
      label.textContent = it.fileName || it.url;
      if (it.status && it.status !== "queued") {
        const statusSpan = document.createElement("span");
        statusSpan.style.marginLeft = "6px";
        statusSpan.style.color = "#B6C649";
        statusSpan.style.fontSize = "11px";
        statusSpan.textContent = `(${it.status}${it.progress ? ` ${it.progress}%` : ""})`;
        label.appendChild(statusSpan);
      }

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "6px";

      const dl = document.createElement("button");
      dl.textContent = it.status === "queued" ? "Download" : it.status;
      dl.style.cursor = "pointer";
      dl.onclick = () => startDownloadItem(it);

      const rem = document.createElement("button");
      rem.textContent = "Remove";
      rem.style.cursor = "pointer";
      rem.onclick = () => removeFromQueue(it.id);

      actions.appendChild(dl);
      actions.appendChild(rem);
      row.appendChild(label);
      row.appendChild(actions);
      list.appendChild(row);
    });
    count.textContent = downloadQueue.length;
  };

  const toggleQueuePanel = () => {
    const container = document.getElementById("tel-downloader-queue-container");
    if (!container) return;
    const bodyDiv = container.querySelector(".td-queue-body");
    const footer = container.querySelector(".td-queue-footer");
    const title = container.querySelector(".td-queue-title");
    const countEl = container.querySelector(".td-queue-count");
    queuePanelOpen = !queuePanelOpen;
    if (queuePanelOpen) {
      container.style.minWidth = "180px";
      container.style.maxWidth = "320px";
      container.style.transform = "translateY(-50%)";
      container.style.height = "auto";
      // show gray rounded panel when expanded
      container.style.background = "rgba(10,10,10,0.8)";
      container.style.boxShadow = "0 2px 12px rgba(0,0,0,0.35)";
      bodyDiv.style.display = "block";
      if (footer) footer.style.display = "flex";
      if (title) title.style.display = "block";
      // restore count styling for expanded header
      if (countEl) {
        countEl.style.width = "auto";
        countEl.style.height = "auto";
        countEl.style.padding = "2px 6px";
        countEl.style.borderRadius = "12px";
      }
      container.style.borderRadius = "8px";
    } else {
      container.style.minWidth = "56px";
      container.style.maxWidth = "56px";
      container.style.height = "56px";
      // hide gray panel when collapsed
      container.style.background = "transparent";
      container.style.boxShadow = "none";
      bodyDiv.style.display = "none";
      if (footer) footer.style.display = "none";
      if (title) title.style.display = "none";
      // compact icon: center count
      if (countEl) {
        // make the badge slightly smaller than the container and fully circular
        countEl.style.width = "44px";
        countEl.style.height = "44px";
        countEl.style.margin = "0 auto";
        countEl.style.padding = "0";
        countEl.style.borderRadius = "50%";
        countEl.style.fontSize = "16px";
        countEl.style.fontWeight = "600";
        countEl.style.opacity = "0.95";
      }
      container.style.borderRadius = "50%";
    }
  };

  const createQueuePanel = () => {
    loadQueue();
    const body = document.querySelector("body");
    const container = document.createElement("div");
    container.id = "tel-downloader-queue-container";
    container.style.position = "fixed";
    container.style.top = "50%";
    container.style.transform = "translateY(-50%)";
    container.style.right = "12px";
    container.style.zIndex = 1001;
    container.style.background = "transparent"; // remove gray circle behind badge
    container.style.color = "#fff";
    container.style.borderRadius = "50%";
    container.style.fontSize = "12px";
    container.style.minWidth = "56px";
    container.style.maxWidth = "56px";
    container.style.height = "56px";
    container.style.boxShadow = "none";
    container.style.overflow = "hidden";

    const head = document.createElement("div");
    head.style.display = "flex";
    head.style.alignItems = "center";
    head.style.justifyContent = "space-between";
    head.style.padding = "6px";

    const title = document.createElement("div");
    title.className = "td-queue-title";
    title.textContent = "Queue";
    title.style.display = "none";

    const ctr = document.createElement("div");
    ctr.style.display = "flex";
    ctr.style.alignItems = "center";
    ctr.style.gap = "8px";

    const count = document.createElement("div");
    count.className = "td-queue-count";
    count.textContent = downloadQueue.length;
    // Make the badge a solid circular dot
    count.style.background = "rgba(182,198,73,0.95)";
    count.style.color = "#000";
    count.style.padding = "0";
    count.style.borderRadius = "50%";
    count.style.fontSize = "16px";
    count.style.fontWeight = "600";
    count.style.width = "44px";
    count.style.height = "44px";
    count.style.margin = "0 auto";

    // Make the count the clickable compact icon (centered)
    count.style.display = "flex";
    count.style.alignItems = "center";
    count.style.justifyContent = "center";
    count.style.width = "44px";
    count.style.height = "44px";
    count.style.padding = "0";
    count.style.borderRadius = "50%";
    count.style.cursor = "pointer";
    count.onclick = toggleQueuePanel;

    const toggle = document.createElement("button");
    toggle.textContent = "▸";
    toggle.style.cursor = "pointer";
    // hide the separate toggle; clicking the count opens the panel
    toggle.style.display = "none";

    ctr.appendChild(count);
    ctr.appendChild(toggle);
    head.appendChild(title);
    head.appendChild(ctr);

    const bodyDiv = document.createElement("div");
    bodyDiv.className = "td-queue-body";
    bodyDiv.style.display = "none";
    bodyDiv.style.maxHeight = "260px";
    bodyDiv.style.overflow = "auto";

    const list = document.createElement("div");
    list.className = "td-queue-list";

    const footer = document.createElement("div");
    footer.className = "td-queue-footer";
    footer.style.display = "flex";
    footer.style.gap = "6px";
    footer.style.padding = "6px";

    const downloadAllBtn = document.createElement("button");
    downloadAllBtn.textContent = "Download All";
    downloadAllBtn.style.cursor = "pointer";
    downloadAllBtn.onclick = downloadAll;

    const clearBtn = document.createElement("button");
    clearBtn.textContent = "Clear";
    clearBtn.style.cursor = "pointer";
    clearBtn.onclick = () => {
      downloadQueue = [];
      saveQueue();
      renderQueuePanel();
    };

    footer.appendChild(downloadAllBtn);
    footer.appendChild(clearBtn);
    footer.style.display = "none";

    bodyDiv.appendChild(list);
    container.appendChild(head);
    container.appendChild(bodyDiv);
    container.appendChild(footer);
    body.appendChild(container);
    renderQueuePanel();
  };

  // Transient toast helper shown near the queue icon
  const showToast = (message, duration = 2000) => {
    try {
      // remove existing toast if any
      const prev = document.getElementById("tel-downloader-toast");
      if (prev) prev.remove();

      const toast = document.createElement("div");
      toast.id = "tel-downloader-toast";
      toast.textContent = message;
      toast.style.position = "fixed";
      // position slightly left of the queue icon (which is right:12px)
      toast.style.right = "80px";
      toast.style.top = "50%";
      toast.style.transform = "translateY(-50%)";
      toast.style.background = "rgba(0,0,0,0.8)";
      toast.style.color = "#fff";
      toast.style.padding = "8px 12px";
      toast.style.borderRadius = "8px";
      toast.style.zIndex = 1002;
      toast.style.boxShadow = "0 2px 8px rgba(0,0,0,0.3)";
      toast.style.opacity = "0";
      toast.style.transition = "opacity 160ms ease-in-out";
      document.body.appendChild(toast);
      // force reflow then show
      void toast.offsetWidth;
      toast.style.opacity = "1";
      setTimeout(() => {
        toast.style.opacity = "0";
        setTimeout(() => toast.remove(), 200);
      }, duration);
    } catch (e) {
      /* ignore */
    }
  };

  const createProgressBar = (videoId, fileName) => {
    if (PROGRESS_MODE === "hidden") return;
    const isDarkMode =
      document.querySelector("html").classList.contains("night") ||
      document.querySelector("html").classList.contains("theme-dark");
    const container = document.getElementById(
      "tel-downloader-progress-bar-container",
    );
    const innerContainer = document.createElement("div");
    innerContainer.id = "tel-downloader-progress-" + videoId;
    innerContainer.style.width = "20rem";
    innerContainer.style.marginTop = "0.4rem";
    innerContainer.style.padding = "0.6rem";
    innerContainer.style.backgroundColor = isDarkMode
      ? "rgba(0,0,0,0.3)"
      : "rgba(0,0,0,0.6)";

    const flexContainer = document.createElement("div");
    flexContainer.style.display = "flex";
    flexContainer.style.justifyContent = "space-between";

    const title = document.createElement("p");
    title.className = "filename";
    title.style.margin = 0;
    title.style.color = "white";
    title.innerText = fileName;

    const closeButton = document.createElement("div");
    closeButton.style.cursor = "pointer";
    closeButton.style.fontSize = "1.2rem";
    closeButton.style.color = isDarkMode ? "#8a8a8a" : "white";
    closeButton.innerHTML = "&times;";
    // Hide the UI instead of removing it so the download continues
    closeButton.onclick = function () {
      try {
        innerContainer.style.display = "none";
        innerContainer.dataset.hidden = "1";
      } catch (e) {
        /* ignore */
      }
    };

    // If in background mode, make the bar smaller and hide the close button
    if (PROGRESS_MODE === "background") {
      innerContainer.style.width = "10rem";
      innerContainer.style.padding = "0.2rem";
      progressBar.style.height = "1rem";
      closeButton.style.display = "none";
    }

    const progressBar = document.createElement("div");
    progressBar.className = "progress";
    progressBar.style.backgroundColor = "#e2e2e2";
    progressBar.style.position = "relative";
    progressBar.style.width = "100%";
    progressBar.style.height = "1.6rem";
    progressBar.style.borderRadius = "2rem";
    progressBar.style.overflow = "hidden";

    const counter = document.createElement("p");
    counter.style.position = "absolute";
    counter.style.zIndex = 5;
    counter.style.left = "50%";
    counter.style.top = "50%";
    counter.style.transform = "translate(-50%, -50%)";
    counter.style.margin = 0;
    counter.style.color = "black";
    const progress = document.createElement("div");
    progress.style.position = "absolute";
    progress.style.height = "100%";
    progress.style.width = "0%";
    progress.style.backgroundColor = "#6093B5";

    progressBar.appendChild(counter);
    progressBar.appendChild(progress);
    flexContainer.appendChild(title);
    flexContainer.appendChild(closeButton);
    innerContainer.appendChild(flexContainer);
    innerContainer.appendChild(progressBar);
    container.appendChild(innerContainer);
  };

  const updateProgress = (videoId, fileName, progress) => {
    const innerContainer = document.getElementById(
      "tel-downloader-progress-" + videoId,
    );
    if (!innerContainer) return; // UI disabled or not created
    // If user hid the UI, show it again (we update in background)
    if (innerContainer.dataset.hidden === "1") {
      innerContainer.style.display = "";
      delete innerContainer.dataset.hidden;
    }
    innerContainer.querySelector("p.filename").innerText = fileName;
    const progressBar = innerContainer.querySelector("div.progress");
    progressBar.querySelector("p").innerText = progress + "%";
    progressBar.querySelector("div").style.width = progress + "%";
  };

  const completeProgress = (videoId) => {
    const progressBar = document
      .getElementById("tel-downloader-progress-" + videoId)
      .querySelector("div.progress");
    progressBar.querySelector("p").innerText = "Completed";
    progressBar.querySelector("div").style.backgroundColor = "#B6C649";
    progressBar.querySelector("div").style.width = "100%";
  };

  const AbortProgress = (videoId) => {
    const progressBar = document
      .getElementById("tel-downloader-progress-" + videoId)
      .querySelector("div.progress");
    progressBar.querySelector("p").innerText = "Aborted";
    progressBar.querySelector("div").style.backgroundColor = "#D16666";
    progressBar.querySelector("div").style.width = "100%";
  };

  const tel_download_video = (url, opts = {}) => {
    let _blobs = [];
    let _next_offset = 0;
    let _total_size = null;
    let _file_extension = "mp4";

    const videoId =
      (Math.random() + 1).toString(36).substring(2, 10) +
      "_" +
      Date.now().toString();
    let fileName = hashCode(url).toString(36) + "." + _file_extension;

    // Some video src is in format:
    // 'stream/{"dcId":5,"location":{...},"size":...,"mimeType":"video/mp4","fileName":"xxxx.MP4"}'
    try {
      const metadata = JSON.parse(
        decodeURIComponent(url.split("/")[url.split("/").length - 1]),
      );
      if (metadata.fileName) {
        fileName = metadata.fileName;
      }
    } catch (e) {
      // Invalid JSON string, pass extracting fileName
    }
    logger.info(`URL: ${url}`, fileName);

    // If it's a blob URL, try direct download (for star-purchased or authenticated content)
    if (url.startsWith("blob:")) {
      logger.info("Blob URL detected, attempting direct download", fileName);
      fetch(url, { credentials: "include" })
        .then((res) => res.blob())
        .then((blob) => {
          const blobUrl = window.URL.createObjectURL(blob);
          const a = document.createElement("a");
          document.body.appendChild(a);
          a.href = blobUrl;
          a.download = fileName;
          a.click();
          document.body.removeChild(a);
          window.URL.revokeObjectURL(blobUrl);
          logger.info("Blob download triggered", fileName);
        })
        .catch((err) => {
          logger.error("Blob download failed: " + err.message, fileName);
        });
      return;
    }

    const fetchNextPart = (_writable) => {
      fetch(url, {
        method: "GET",
        headers: {
          Range: `bytes=${_next_offset}-`,
        },
        credentials: "include",
        "User-Agent":
          "User-Agent Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:109.0) Gecko/20100101 Firefox/117.0",
      })
        .then((res) => {
          if (![200, 206].includes(res.status)) {
            throw new Error("Non 200/206 response was received: " + res.status);
          }
          const mime = res.headers.get("Content-Type").split(";")[0];
          if (!mime.startsWith("video/")) {
            throw new Error("Get non video response with MIME type " + mime);
          }
          _file_extension = mime.split("/")[1];
          fileName =
            fileName.substring(0, fileName.indexOf(".") + 1) + _file_extension;

          const contentRange = res.headers.get("Content-Range");

          // Handle videos without range support (like star-purchased content)
          if (!contentRange && res.status === 200) {
            logger.info(
              "Video doesn't support range requests, downloading in full",
              fileName,
            );
            const contentLength = res.headers.get("Content-Length");
            if (contentLength) {
              _total_size = parseInt(contentLength);
              _next_offset = _total_size;
              logger.info(`Full download: ${_total_size} bytes`, fileName);
            } else {
              // If no content-length, we'll get the full blob anyway
              _total_size = 1; // Set to non-zero to proceed
              _next_offset = 1;
            }
            return res.blob();
          }

          const match = contentRange
            ? contentRange.match(contentRangeRegex)
            : null;
          if (!match && contentRange) {
            throw new Error("Invalid Content-Range header: " + contentRange);
          }
          if (!match && !contentRange) {
            // Fallback for missing Content-Range
            logger.info(
              "No Content-Range header, treating as full download",
              fileName,
            );
            const contentLength = res.headers.get("Content-Length");
            if (contentLength) {
              _total_size = parseInt(contentLength);
              _next_offset = _total_size;
            } else {
              _total_size = 1;
              _next_offset = 1;
            }
            return res.blob();
          }

          const startOffset = parseInt(match[1]);
          const endOffset = parseInt(match[2]);
          const totalSize = parseInt(match[3]);

          if (startOffset !== _next_offset) {
            logger.error("Gap detected between responses.", fileName);
            logger.info("Last offset: " + _next_offset, fileName);
            logger.info("New start offset " + match[1], fileName);
            throw "Gap detected between responses.";
          }
          if (_total_size && totalSize !== _total_size) {
            logger.error("Total size differs", fileName);
            throw "Total size differs";
          }

          _next_offset = endOffset + 1;
          _total_size = totalSize;

          logger.info(
            `Get response: ${res.headers.get(
              "Content-Length",
            )} bytes data from ${res.headers.get("Content-Range")}`,
            fileName,
          );
          const prog = ((_next_offset * 100) / _total_size).toFixed(0);
          logger.info(`Progress: ${prog}%`, fileName);
          if (opts.onProgress) {
            try {
              opts.onProgress(Number(prog));
            } catch (e) {}
          } else {
            updateProgress(videoId, fileName, prog);
          }
          return res.blob();
        })
        .then((resBlob) => {
          if (_writable !== null) {
            _writable.write(resBlob).then(() => {});
          } else {
            _blobs.push(resBlob);
          }
        })
        .then(() => {
          if (!_total_size) {
            logger.error(
              "_total_size is NULL, attempting to save anyway",
              fileName,
            );
            // Try to save what we have
            if (_blobs.length > 0) {
              save();
              if (opts.onComplete) {
                try {
                  opts.onComplete();
                } catch (e) {}
              } else {
                completeProgress(videoId);
              }
            }
            return;
          }

          if (_next_offset < _total_size) {
            fetchNextPart(_writable);
          } else {
            if (_writable !== null) {
              _writable.close().then(() => {
                logger.info("Download finished", fileName);
              });
            } else {
              save();
            }
            if (opts.onComplete) {
              try {
                opts.onComplete();
              } catch (e) {}
            } else {
              completeProgress(videoId);
            }
          }
        })
        .catch((reason) => {
          logger.error(reason, fileName);
          if (opts.onError) {
            try {
              opts.onError(reason);
            } catch (e) {}
          } else {
            AbortProgress(videoId);
          }
        });
    };

    const save = () => {
      logger.info("Finish downloading blobs", fileName);
      logger.info("Concatenating blobs and downloading...", fileName);

      const blob = new Blob(_blobs, { type: "video/mp4" });
      const blobUrl = window.URL.createObjectURL(blob);

      logger.info("Final blob size: " + blob.size + " bytes", fileName);

      const a = document.createElement("a");
      document.body.appendChild(a);
      a.href = blobUrl;
      a.download = fileName;
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);

      logger.info("Download triggered", fileName);
    };

    const supportsFileSystemAccess =
      "showSaveFilePicker" in window &&
      (() => {
        try {
          return window.self === window.top;
        } catch {
          return false;
        }
      })();

    // Safari and some browsers don't support File System Access API
    // Always use the blob method as it's more compatible
    if (supportsFileSystemAccess && false) {
      // Disabled for better compatibility
      window
        .showSaveFilePicker({
          suggestedName: fileName,
        })
        .then((handle) => {
          handle
            .createWritable()
            .then((writable) => {
              fetchNextPart(writable);
              createProgressBar(videoId, fileName);
            })
            .catch((err) => {
              console.error(err.name, err.message);
            });
        })
        .catch((err) => {
          if (err.name !== "AbortError") {
            console.error(err.name, err.message);
          }
        });
    } else {
      fetchNextPart(null);
      if (!opts.hideProgress) createProgressBar(videoId, fileName);
    }
  };

  const tel_download_audio = (url, opts = {}) => {
    let _blobs = [];
    let _next_offset = 0;
    let _total_size = null;
    const fileName = hashCode(url).toString(36) + ".ogg";

    // If it's a blob URL, try direct download (for star-purchased or authenticated content)
    if (url.startsWith("blob:")) {
      logger.info("Blob URL detected, attempting direct download", fileName);
      fetch(url, { credentials: "include" })
        .then((res) => res.blob())
        .then((blob) => {
          const blobUrl = window.URL.createObjectURL(blob);
          const a = document.createElement("a");
          document.body.appendChild(a);
          a.href = blobUrl;
          a.download = fileName;
          a.click();
          document.body.removeChild(a);
          window.URL.revokeObjectURL(blobUrl);
          logger.info("Blob download triggered", fileName);
          if (opts.onComplete) {
            try {
              opts.onComplete();
            } catch (e) {}
          }
        })
        .catch((err) => {
          logger.error("Blob download failed: " + err.message, fileName);
          if (opts.onError) {
            try {
              opts.onError(err);
            } catch (e) {}
          }
        });
      return;
    }

    const fetchNextPart = (_writable) => {
      fetch(url, {
        method: "GET",
        headers: {
          Range: `bytes=${_next_offset}-`,
        },
        credentials: "include",
      })
        .then((res) => {
          if (res.status !== 206 && res.status !== 200) {
            logger.error(
              "Non 200/206 response was received: " + res.status,
              fileName,
            );
            return;
          }

          const mime = res.headers.get("Content-Type").split(";")[0];
          if (!mime.startsWith("audio/")) {
            logger.error(
              "Get non audio response with MIME type " + mime,
              fileName,
            );
            throw "Get non audio response with MIME type " + mime;
          }

          const contentRange = res.headers.get("Content-Range");

          // Handle audio without range support (like star-purchased content)
          if (!contentRange && res.status === 200) {
            logger.info(
              "Audio doesn't support range requests, downloading in full",
              fileName,
            );
            const contentLength = res.headers.get("Content-Length");
            if (contentLength) {
              _total_size = parseInt(contentLength);
              _next_offset = _total_size;
            }
            return res.blob();
          }

          try {
            const match = contentRange.match(contentRangeRegex);

            if (!match) {
              throw new Error("Invalid Content-Range header: " + contentRange);
            }

            const startOffset = parseInt(match[1]);
            const endOffset = parseInt(match[2]);
            const totalSize = parseInt(match[3]);

            if (startOffset !== _next_offset) {
              logger.error("Gap detected between responses.");
              logger.info("Last offset: " + _next_offset);
              logger.info("New start offset " + match[1]);
              throw "Gap detected between responses.";
            }
            if (_total_size && totalSize !== _total_size) {
              logger.error("Total size differs");
              throw "Total size differs";
            }

            _next_offset = endOffset + 1;
            _total_size = totalSize;
            if (opts.onProgress && _total_size) {
              try {
                opts.onProgress(Math.floor((_next_offset * 100) / _total_size));
              } catch (e) {}
            }
          } finally {
            logger.info(
              `Get response: ${res.headers.get(
                "Content-Length",
              )} bytes data from ${res.headers.get("Content-Range")}`,
            );
            return res.blob();
          }
        })
        .then((resBlob) => {
          if (_writable !== null) {
            _writable.write(resBlob).then(() => {});
          } else {
            _blobs.push(resBlob);
          }
        })
        .then(() => {
          if (_next_offset < _total_size) {
            if (opts.onProgress && _total_size) {
              try {
                opts.onProgress(Math.floor((_next_offset * 100) / _total_size));
              } catch (e) {}
            }
            fetchNextPart(_writable);
          } else {
            if (_writable !== null) {
              _writable.close().then(() => {
                logger.info("Download finished", fileName);
              });
            } else {
              save();
            }
            if (opts.onComplete) {
              try {
                opts.onComplete();
              } catch (e) {}
            }
          }
        })
        .catch((reason) => {
          logger.error(reason, fileName);
          if (opts.onError) {
            try {
              opts.onError(reason);
            } catch (e) {}
          }
        });
    };

    const save = () => {
      logger.info(
        "Finish downloading blobs. Concatenating blobs and downloading...",
        fileName,
      );

      let blob = new Blob(_blobs, { type: "audio/ogg" });
      const blobUrl = window.URL.createObjectURL(blob);

      logger.info("Final blob size in bytes: " + blob.size, fileName);

      blob = 0;

      const a = document.createElement("a");
      document.body.appendChild(a);
      a.href = blobUrl;
      a.download = fileName;
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);

      logger.info("Download triggered", fileName);
    };

    const supportsFileSystemAccess =
      "showSaveFilePicker" in window &&
      (() => {
        try {
          return window.self === window.top;
        } catch {
          return false;
        }
      })();

    // Safari and some browsers don't support File System Access API
    // Always use the blob method as it's more compatible
    if (supportsFileSystemAccess && false) {
      // Disabled for better compatibility
      window
        .showSaveFilePicker({
          suggestedName: fileName,
        })
        .then((handle) => {
          handle
            .createWritable()
            .then((writable) => {
              fetchNextPart(writable);
            })
            .catch((err) => {
              console.error(err.name, err.message);
            });
        })
        .catch((err) => {
          if (err.name !== "AbortError") {
            console.error(err.name, err.message);
          }
        });
    } else {
      fetchNextPart(null);
    }
  };

  const tel_download_image = (imageUrl, opts = {}) => {
    const fileName =
      (Math.random() + 1).toString(36).substring(2, 10) + ".jpeg"; // assume jpeg

    const a = document.createElement("a");
    document.body.appendChild(a);
    a.href = imageUrl;
    a.download = fileName;
    a.click();
    document.body.removeChild(a);

    logger.info("Download triggered", fileName);
    if (opts.onComplete) {
      try {
        opts.onComplete();
      } catch (e) {}
    }
  };

  logger.info("Initialized");

  // For webz /a/ webapp
  setInterval(() => {
    // Stories
    const storiesContainer = document.getElementById("StoryViewer");
    if (storiesContainer) {
      console.log("storiesContainer");
      const createDownloadButton = () => {
        console.log("createDownloadButton");
        const downloadIcon = document.createElement("i");
        downloadIcon.className = "icon icon-download";
        const downloadButton = document.createElement("button");
        downloadButton.className =
          "Button TkphaPyQ tiny translucent-white round tel-download";
        downloadButton.appendChild(downloadIcon);
        downloadButton.setAttribute("type", "button");
        downloadButton.setAttribute("title", "Download");
        downloadButton.setAttribute("aria-label", "Download");
        downloadButton.onclick = () => {
          // 1. Story with video
          const video = storiesContainer.querySelector("video");
          const videoSrc =
            video?.src ||
            video?.currentSrc ||
            video?.querySelector("source")?.src;
          if (videoSrc) {
            addToQueue(videoSrc, "video");
          } else {
            // 2. Story with image
            const images = storiesContainer.querySelectorAll("img.PVZ8TOWS");
            if (images.length > 0) {
              const imageSrc = images[images.length - 1]?.src;
              if (imageSrc) addToQueue(imageSrc, "image");
            }
          }
        };
        return downloadButton;
      };

      const storyHeader =
        storiesContainer.querySelector(".GrsJNw3y") ||
        storiesContainer.querySelector(".DropdownMenu").parentNode;
      if (storyHeader && !storyHeader.querySelector(".tel-download")) {
        console.log("storyHeader");
        storyHeader.insertBefore(
          createDownloadButton(),
          storyHeader.querySelector("button"),
        );
      }
    }

    // All media opened are located in .media-viewer-movers > .media-viewer-aspecter
    const mediaContainer = document.querySelector(
      "#MediaViewer .MediaViewerSlide--active",
    );
    const mediaViewerActions = document.querySelector(
      "#MediaViewer .MediaViewerActions",
    );
    if (!mediaContainer || !mediaViewerActions) return;

    // Videos in channels
    const videoPlayer = mediaContainer.querySelector(
      ".MediaViewerContent > .VideoPlayer",
    );
    const img = mediaContainer.querySelector(".MediaViewerContent > div > img");
    // 1. Video player detected - Video or GIF
    // container > .MediaViewerSlides > .MediaViewerSlide > .MediaViewerContent > .VideoPlayer > video[src]
    if (videoPlayer) {
      const downloadIcon = document.createElement("i");
      downloadIcon.className = "icon icon-download";
      const downloadButton = document.createElement("button");
      downloadButton.className =
        "Button smaller translucent-white round tel-download";
      downloadButton.setAttribute("type", "button");
      downloadButton.setAttribute("title", "Download");
      downloadButton.setAttribute("aria-label", "Download");
      const videoUrl = videoPlayer.querySelector("video").currentSrc;
      downloadButton.setAttribute("data-tel-download-url", videoUrl);
      downloadButton.appendChild(downloadIcon);
      downloadButton.onclick = () => {
        addToQueue(videoPlayer.querySelector("video").currentSrc, "video");
      };

      // Add download button to video controls
      const controls = videoPlayer.querySelector(".VideoPlayerControls");
      if (controls) {
        const buttons = controls.querySelector(".buttons");
        if (!buttons.querySelector("button.tel-download")) {
          const spacer = buttons.querySelector(".spacer");
          spacer.after(downloadButton);
        }
      }

      // Add/Update/Remove download button to topbar
      if (mediaViewerActions.querySelector("button.tel-download")) {
        const telDownloadButton = mediaViewerActions.querySelector(
          "button.tel-download",
        );
        if (
          mediaViewerActions.querySelectorAll('button[title="Download"]')
            .length > 1
        ) {
          // There's existing download button, remove ours
          mediaViewerActions.querySelector("button.tel-download").remove();
        } else if (
          telDownloadButton.getAttribute("data-tel-download-url") !== videoUrl
        ) {
          // Update existing button
          telDownloadButton.onclick = () => {
            addToQueue(videoPlayer.querySelector("video").currentSrc, "video");
          };
          telDownloadButton.setAttribute("data-tel-download-url", videoUrl);
        }
      } else if (
        !mediaViewerActions.querySelector('button[title="Download"]')
      ) {
        // Add the button if there's no download button at all
        mediaViewerActions.prepend(downloadButton);
      }
    } else if (img && img.src) {
      const downloadIcon = document.createElement("i");
      downloadIcon.className = "icon icon-download";
      const downloadButton = document.createElement("button");
      downloadButton.className =
        "Button smaller translucent-white round tel-download";
      downloadButton.setAttribute("type", "button");
      downloadButton.setAttribute("title", "Download");
      downloadButton.setAttribute("aria-label", "Download");
      downloadButton.setAttribute("data-tel-download-url", img.src);
      downloadButton.appendChild(downloadIcon);
      downloadButton.onclick = () => {
        addToQueue(img.src, "image");
      };

      // Add/Update/Remove download button to topbar
      if (mediaViewerActions.querySelector("button.tel-download")) {
        const telDownloadButton = mediaViewerActions.querySelector(
          "button.tel-download",
        );
        if (
          mediaViewerActions.querySelectorAll('button[title="Download"]')
            .length > 1
        ) {
          // There's existing download button, remove ours
          mediaViewerActions.querySelector("button.tel-download").remove();
        } else if (
          telDownloadButton.getAttribute("data-tel-download-url") !== img.src
        ) {
          // Update existing button
          telDownloadButton.onclick = () => {
            addToQueue(img.src, "image");
          };
          telDownloadButton.setAttribute("data-tel-download-url", img.src);
        }
      } else if (
        !mediaViewerActions.querySelector('button[title="Download"]')
      ) {
        // Add the button if there's no download button at all
        mediaViewerActions.prepend(downloadButton);
      }
    }
  }, REFRESH_DELAY);

  // For webk /k/ webapp
  setInterval(() => {
    /* Voice Message or Circle Video */
    const pinnedAudio = document.body.querySelector(".pinned-audio");
    let dataMid;
    let downloadButtonPinnedAudio =
      document.body.querySelector("._tel_download_button_pinned_container") ||
      document.createElement("button");
    if (pinnedAudio) {
      dataMid = pinnedAudio.getAttribute("data-mid");
      downloadButtonPinnedAudio.className =
        "btn-icon tgico-download _tel_download_button_pinned_container";
      downloadButtonPinnedAudio.innerHTML = `<span class="tgico button-icon">${DOWNLOAD_ICON}</span>`;
    }
    const audioElements = document.body.querySelectorAll("audio-element");
    audioElements.forEach((audioElement) => {
      const bubble = audioElement.closest(".bubble");
      if (
        !bubble ||
        bubble.querySelector("._tel_download_button_pinned_container")
      ) {
        return; /* Skip if there's already a download button */
      }
      if (
        dataMid &&
        downloadButtonPinnedAudio.getAttribute("data-mid") !== dataMid &&
        audioElement.getAttribute("data-mid") === dataMid
      ) {
        downloadButtonPinnedAudio.onclick = (e) => {
          e.stopPropagation();
          if (isAudio) {
            addToQueue(link, "audio");
          } else {
            addToQueue(link, "video");
          }
        };
        downloadButtonPinnedAudio.setAttribute("data-mid", dataMid);
        const link =
          audioElement.audio && audioElement.audio.getAttribute("src");
        const isAudio =
          audioElement.audio && audioElement.audio instanceof HTMLAudioElement;
        if (link) {
          pinnedAudio
            .querySelector(".pinned-container-wrapper-utils")
            .appendChild(downloadButtonPinnedAudio);
        }
      }
    });

    // Stories
    const storiesContainer = document.getElementById("stories-viewer");
    if (storiesContainer) {
      const createDownloadButton = () => {
        const downloadButton = document.createElement("button");
        downloadButton.className = "btn-icon rp tel-download";
        downloadButton.innerHTML = `<span class="tgico">${DOWNLOAD_ICON}</span><div class="c-ripple"></div>`;
        downloadButton.setAttribute("type", "button");
        downloadButton.setAttribute("title", "Download");
        downloadButton.setAttribute("aria-label", "Download");
        downloadButton.onclick = () => {
          // 1. Story with video
          const video = storiesContainer.querySelector("video.media-video");
          const videoSrc =
            video?.src ||
            video?.currentSrc ||
            video?.querySelector("source")?.src;
          if (videoSrc) {
            addToQueue(videoSrc, "video");
          } else {
            // 2. Story with image
            const imageSrc =
              storiesContainer.querySelector("img.media-photo")?.src;
            if (imageSrc) addToQueue(imageSrc, "image");
          }
        };
        return downloadButton;
      };

      const storyHeader = storiesContainer.querySelector(
        "[class^='_ViewerStoryHeaderRight']",
      );
      if (storyHeader && !storyHeader.querySelector(".tel-download")) {
        storyHeader.prepend(createDownloadButton());
      }

      const storyFooter = storiesContainer.querySelector(
        "[class^='_ViewerStoryFooterRight']",
      );
      if (storyFooter && !storyFooter.querySelector(".tel-download")) {
        storyFooter.prepend(createDownloadButton());
      }
    }

    // All media opened are located in .media-viewer-movers > .media-viewer-aspecter
    const mediaContainer = document.querySelector(".media-viewer-whole");
    if (!mediaContainer) return;
    const mediaAspecter = mediaContainer.querySelector(
      ".media-viewer-movers .media-viewer-aspecter",
    );
    const mediaButtons = mediaContainer.querySelector(
      ".media-viewer-topbar .media-viewer-buttons",
    );
    if (!mediaAspecter || !mediaButtons) return;

    // Query hidden buttons and unhide them
    const hiddenButtons = mediaButtons.querySelectorAll("button.btn-icon.hide");
    let onDownload = null;
    for (const btn of hiddenButtons) {
      btn.classList.remove("hide");
      if (btn.textContent === FORWARD_ICON) {
        btn.classList.add("tgico-forward");
      }
      if (btn.textContent === DOWNLOAD_ICON) {
        btn.classList.add("tgico-download");
        // Use official download buttons
        onDownload = () => {
          btn.click();
        };
        logger.info("onDownload", onDownload);
      }
    }

    if (mediaAspecter.querySelector(".ckin__player")) {
      // 1. Video player detected - Video and it has finished initial loading
      // container > .ckin__player > video[src]

      // add download button to videos
      const controls = mediaAspecter.querySelector(
        ".default__controls.ckin__controls",
      );
      if (controls && !controls.querySelector(".tel-download")) {
        const brControls = controls.querySelector(
          ".bottom-controls .right-controls",
        );
        const downloadButton = document.createElement("button");
        downloadButton.className =
          "btn-icon default__button tgico-download tel-download";
        downloadButton.innerHTML = `<span class="tgico">${DOWNLOAD_ICON}</span>`;
        downloadButton.setAttribute("type", "button");
        downloadButton.setAttribute("title", "Download");
        downloadButton.setAttribute("aria-label", "Download");
        if (onDownload) {
          downloadButton.onclick = onDownload;
        } else {
          downloadButton.onclick = () => {
            addToQueue(mediaAspecter.querySelector("video").src, "video");
          };
        }
        brControls.prepend(downloadButton);
      }
    } else if (
      mediaAspecter.querySelector("video") &&
      mediaAspecter.querySelector("video") &&
      !mediaButtons.querySelector("button.btn-icon.tgico-download")
    ) {
      // 2. Video HTML element detected, could be either GIF or unloaded video
      // container > video[src]
      const downloadButton = document.createElement("button");
      downloadButton.className = "btn-icon tgico-download tel-download";
      downloadButton.innerHTML = `<span class="tgico button-icon">${DOWNLOAD_ICON}</span>`;
      downloadButton.setAttribute("type", "button");
      downloadButton.setAttribute("title", "Download");
      downloadButton.setAttribute("aria-label", "Download");
      if (onDownload) {
        downloadButton.onclick = onDownload;
      } else {
        downloadButton.onclick = () => {
          addToQueue(mediaAspecter.querySelector("video").src, "video");
        };
      }
      mediaButtons.prepend(downloadButton);
    } else if (!mediaButtons.querySelector("button.btn-icon.tgico-download")) {
      // 3. Image without download button detected
      // container > img.thumbnail
      if (
        !mediaAspecter.querySelector("img.thumbnail") ||
        !mediaAspecter.querySelector("img.thumbnail").src
      ) {
        return;
      }
      const downloadButton = document.createElement("button");
      downloadButton.className = "btn-icon tgico-download tel-download";
      downloadButton.innerHTML = `<span class="tgico button-icon">${DOWNLOAD_ICON}</span>`;
      downloadButton.setAttribute("type", "button");
      downloadButton.setAttribute("title", "Download");
      downloadButton.setAttribute("aria-label", "Download");
      if (onDownload) {
        downloadButton.onclick = onDownload;
      } else {
        downloadButton.onclick = () => {
          addToQueue(mediaAspecter.querySelector("img.thumbnail").src, "image");
        };
      }
      mediaButtons.prepend(downloadButton);
    }
  }, REFRESH_DELAY);

  // Progress bar container setup
  (function setupProgressBar() {
    const body = document.querySelector("body");
    const container = document.createElement("div");
    container.id = "tel-downloader-progress-bar-container";
    container.style.position = "fixed";
    container.style.bottom = 0;
    container.style.right = 0;
    if (location.pathname.startsWith("/k/")) {
      container.style.zIndex = 4;
    } else {
      container.style.zIndex = 999;
    }
    body.appendChild(container);
  })();
  // create queue UI on init
  try {
    createQueuePanel();
  } catch (e) {
    console.error(e && e.message);
  }

  logger.info("Completed script setup.");
})();
