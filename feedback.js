"use strict";

(() => {
  const byId = id => document.getElementById(id);
  if (byId("open-feedback").disabled) return;
  const dialog = byId("feedback-dialog");
  const form = byId("feedback-form");
  const message = byId("feedback-message");
  const note = byId("feedback-history-note");
  const attachmentBox = byId("feedback-attachments");
  const imageInput = byId("feedback-images");
  const attachmentNote = byId("attachment-note");
  const submit = form.querySelector("button[type=submit]");
  const attachments = [];
  const configured = document.querySelector('meta[name="feedback-api"]').content.trim();
  byId("close-feedback").onclick = () => dialog.close();
  if (!configured && location.hostname.endsWith(".github.io")) {
    form.hidden = true;
    byId("my-feedback").closest("section").hidden = true;
    message.textContent = "网站尚未接入线上反馈服务，暂时无法提交或查询反馈。";
    byId("open-feedback").onclick = () => dialog.showModal();
    return;
  }
  const origin = configured || (location.protocol === "file:" ? "http://127.0.0.1:18763" : location.origin);
  const base = new URL("/api/feedback", origin).href;
  const storageKey = "eink-feedback:" + base;
  const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2,"0")).join("");
  let visitor, pending, durable = true, refreshNumber = 0;

  function identity() {
    if (visitor) return visitor;
    try {
      visitor = localStorage.getItem(storageKey);
      if (!/^[a-f0-9]{48}$/.test(visitor || "")) {
        visitor = randomKey();
        localStorage.setItem(storageKey, visitor);
      }
    } catch {
      durable = false;
      visitor = randomKey();
    }
    return visitor;
  }

  async function request(path, values) {
    const response = await fetch(base + path, {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      headers: {"Content-Type":"application/json"}, signal: AbortSignal.timeout(values.images?.length ? 90000 : 12000),
      body: JSON.stringify({...values, visitor: identity()}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "服务暂时不可用");
    return data;
  }

  function renderAttachments() {
    const list = byId("attachment-previews");
    list.replaceChildren();
    for (const entry of attachments) {
      const row = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = entry.file.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "移除";
      remove.setAttribute("aria-label","移除 " + entry.file.name);
      remove.onclick = () => {
        attachments.splice(attachments.indexOf(entry),1);
        URL.revokeObjectURL(entry.preview.src);
        pending = null;
        attachmentNote.textContent = "";
        renderAttachments();
      };
      row.append(entry.preview, name, remove);
      list.append(row);
    }
  }

  async function addFiles(files) {
    if (!files.length || attachmentBox.disabled) return;
    attachmentNote.textContent = "";
    if (attachments.length + files.length > 3) {
      attachmentNote.textContent = "每条反馈最多附 3 张图片，请减少所选文件。";
      return;
    }
    const added = [];
    attachmentBox.disabled = submit.disabled = true;
    try {
      for (const file of files) {
        if (!["image/png","image/jpeg","image/webp"].includes(file.type)) throw Error("请选择 PNG、JPEG 或 WebP 图片。");
        if (file.size > 5 * 1024 * 1024) throw Error("单张图片不能超过 5 MB。");
        const preview = new Image();
        preview.alt = "";
        preview.src = URL.createObjectURL(file);
        added.push({file,preview});
        try { await preview.decode(); } catch { throw Error("无法读取图片：" + file.name); }
      }
      attachments.push(...added);
      pending = null;
      renderAttachments();
    } catch (error) {
      for (const entry of added) URL.revokeObjectURL(entry.preview.src);
      attachmentNote.textContent = error.message;
    } finally { attachmentBox.disabled = submit.disabled = false; }
  }
  imageInput.onchange = () => {
    const files = Array.from(imageInput.files);
    imageInput.value = "";
    addFiles(files);
  };
  for (const type of ["dragenter","dragover","dragleave","drop"]) {
    dialog.addEventListener(type,event => {
      event.preventDefault();
      event.stopPropagation();
      if (type === "drop") addFiles(Array.from(event.dataTransfer.files));
    });
  }
  function prepareImage({file}) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({name:file.name.slice(0,240),base64:reader.result.split(",")[1]});
      reader.onerror = () => reject(Error("图片读取失败"));
      reader.readAsDataURL(file);
    });
  }

  async function refresh() {
    const current = ++refreshNumber;
    note.textContent = "正在查询…";
    try {
      const {items} = await request("/status", {});
      if (current !== refreshNumber) return;
      const list = byId("feedback-list");
      list.replaceChildren();
      for (const item of items) {
        const row = document.createElement("li");
        const status = document.createElement("span");
        status.className = "feedback-badge";
        status.dataset.state = status.textContent = item.status;
        row.append("反馈 #" + item.id, status);
        list.append(row);
      }
      note.textContent = durable ? (items.length ? "" : "当前浏览器还没有提交记录。") : "浏览器存储不可用，本次关闭页面后将无法查询这些记录。";
    } catch {
      if (current === refreshNumber) note.textContent = "暂时无法连接反馈服务，请稍后再试。";
    }
  }

  byId("open-feedback").onclick = () => { dialog.showModal(); refresh(); };
  byId("refresh-feedback").onclick = refresh;
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const title = byId("feedback-title").value.trim();
    const detail = byId("feedback-detail").value.trim();
    if (!title || !detail) {
      message.textContent = "请填写问题标题和描述。";
      return;
    }
    // An uncertain response can be retried without creating another ticket.
    if (!pending || pending.title !== title || pending.detail !== detail) pending = {title,detail,requestId:randomKey()};
    attachmentBox.disabled = submit.disabled = true;
    byId("feedback-title").readOnly = byId("feedback-detail").readOnly = true;
    message.textContent = "正在提交…";
    try {
      const images = await Promise.all(attachments.map(prepareImage));
      const item = await request("", {...pending,images});
      if (!Number.isSafeInteger(item.id) || !item.status || (item.imageCount || 0) !== images.length) throw Error("无效回执");
      message.textContent = "反馈 #" + item.id + " 已收到，当前状态为“" + item.status + "”。";
      pending = null;
      for (const entry of attachments) URL.revokeObjectURL(entry.preview.src);
      attachments.length = 0;
      renderAttachments();
      attachmentNote.textContent = "";
      form.reset();
      await refresh();
    } catch {
      message.textContent = "未收到提交回执，填写内容已保留。请稍后重试。";
    } finally {
      attachmentBox.disabled = submit.disabled = false;
      byId("feedback-title").readOnly = byId("feedback-detail").readOnly = false;
    }
  };
})();
