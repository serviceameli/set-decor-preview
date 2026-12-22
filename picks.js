"use strict";

// The URL always has a portable version first. A sealed, immutable server copy
// replaces it only when the exact same revision has been acknowledged.
const pickLinks = (() => {
  const api = "/api/setdecor/v1/picks";
  const inline = "#d1.";
  const stored = "#s1.";
  const maxBytes = 48 * 1024;
  const initial = location.hash;
  const hasLink = /^#(?:d|s)\d+(?:\.|$)/.test(initial);
  const pako = window.pako;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", {fatal: true});
  let current = null, pending, failure, retryTimer, typingTimer, lastText = 0;
  let frozen = [];
  const assert = ok => { if (!ok) throw Error("Invalid selection"); };
  const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/, "");
  function decode(text) {
    assert(text.length <= 65536 && /^[a-zA-Z0-9_-]+$/.test(text));
    const raw = atob(text.replaceAll("-","+").replaceAll("_","/"));
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    assert(encode(bytes) === text);
    return bytes;
  }
  function pack(value) {
    const raw = encoder.encode(JSON.stringify(value));
    assert(raw.byteLength <= maxBytes);
    const bytes = pako.deflate(raw, {level: 6});
    assert(bytes.length + 28 <= maxBytes);
    return bytes;
  }
  function unpack(bytes) {
    const output = new Uint8Array(maxBytes);
    let end = 0;
    const reader = new pako.Inflate({chunkSize: 4096, windowBits: 15});
    reader.onData = chunk => {
      assert(end + chunk.length <= maxBytes);
      output.set(chunk, end);
      end += chunk.length;
    };
    reader.push(bytes, true);
    assert(reader.ended && !reader.err && !reader.strm.avail_in && end);
    const data = JSON.parse(decoder.decode(output.subarray(0,end)));
    assert(data?.version === 5);
    for (const field of ["form","choices","extras","drapeSides","textileChoices","notes"]) {
      const obj = data[field];
      assert(obj && typeof obj === "object" && !Array.isArray(obj));
    }
    for (const field of ["colors","eventDecor","pairRunners"]) assert(Array.isArray(data[field]));
    for (const [key, val] of Object.entries(data.form)) {
      assert(typeof val === "string" && val.length <= 1000);
      if (key === "venue") assert(!Object.hasOwn(Object.prototype, val));
    }
    for (const group of [data.choices, data.extras, ...Object.values(data.textileChoices)]) {
      for (const ids of Object.values(group)) assert(Array.isArray(ids) && ids.every(id => typeof id === "string"));
    }
    assert(Array.isArray(data.labels) && data.labels.every(row => Array.isArray(row) && row.length === 2 &&
      row.every(value => typeof value === "string" && value.length <= 350)));
    return data;
  }
  async function request(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(api + path, {
        ...options, signal: controller.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
      });
      if (!response.ok) throw Error(response.status === 404 ? "missing" : "offline");
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert(bytes.length <= maxBytes);
      return bytes;
    } finally { clearTimeout(timer); }
  }
  async function seal(bytes) {
    const raw = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt"]);
    const encrypted = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,bytes);
    const body = new Uint8Array(12+encrypted.byteLength);
    body.set(iv);
    body.set(new Uint8Array(encrypted),12);
    const result = await request("",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body});
    const {id} = JSON.parse(decoder.decode(result));
    assert(/^[A-Za-z0-9_-]{22}$/.test(id));
    return stored + id + "." + encode(raw);
  }
  async function load() {
    const value = location.hash;
    if (value.startsWith(inline)) return unpack(decode(value.slice(inline.length)));
    const match = /^#s1\.([a-zA-Z0-9_-]{22})\.([a-zA-Z0-9_-]{22})$/.exec(value);
    assert(match);
    const key = await crypto.subtle.importKey("raw", decode(match[2]),"AES-GCM",false,["decrypt"]);
    const bytes = await request("/"+match[1]);
    assert(bytes.length >= 32);
    const clear = await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},key,bytes.slice(12));
    return unpack(new Uint8Array(clear));
  }

  function describe(data) {
    const labels = new Map();
    const itemIds = [...Object.values(data.choices), ...Object.values(data.extras),
      ...Object.values(data.textileChoices).flatMap(group => Object.values(group))].flat();
    for (const id of itemIds) {
      const item = visibleDrape(items.get(id));
      if (item?.title) labels.set(id,item.title);
    }
    for (const id of data.colors) if (shades.has(id)) labels.set(id,shades.get(id).label);
    for (const part of eventDecorParts) for (const opt of part.options) {
      if (data.eventDecor.includes(opt.id)) labels.set(opt.id,opt.title);
    }
    for (const key of ["layout","presidium","ceremony"]) {
      const option = selectedVenueAsset(key);
      if (option) labels.set(option.id,option.title);
    }
    if (data.tableRunner && tableRunnerLabel()) labels.set("runner/"+data.tableRunner, tableRunnerLabel());
    for (const [id,label] of frozen) if (!labels.has(id)) labels.set(id,label);
    return [...labels];
  }
  function savedLabels(data) {
    const live = new Map(describe(selectionData()));
    frozen = data.labels.filter(([id,name]) => live.get(id) !== name);
  }
  function updateView(text="") {
    const node = document.querySelector("#link-status");
    if (!node) return;
    const fallback = document.querySelector("#manual-link");
    if (fallback && (text || current?.url !== fallback.value)) fallback.hidden = true;
    const saved = current?.fragment.startsWith(stored) && !failure;
    const field = document.querySelector("#saved-pick-link");
    const panel = document.querySelector("#saved-pick");
    if (panel) panel.hidden = !saved;
    if (field) field.value = saved ? current.url : "";
    const big = (current?.fragment.length || 0) > 1900;
    node.textContent = text || (failure ? "Не удалось обновить ссылку. Скачайте PDF или повторите попытку." :
      current?.fragment.startsWith(stored) ? "Подборка сохранена. Ссылка действует два года с момента создания." :
      current?.saving ? "Сохраняем подборку…" :
      big ? "Ссылка длинная. Если мессенджер её обрежет, отправьте PDF." :
      "Подборку можно отправить по ссылке из браузера.");
    node.classList.toggle("link-warning",Boolean(failure || (big && !current?.saving)));
    for (const btn of document.querySelectorAll("[data-send-pick]")) btn.disabled = Boolean(failure || !current);
  }
  function address(revision) {
    if (revision !== current) return;
    const url = new URL(location.href);
    url.searchParams.delete("setdecor-pdf");
    url.hash = revision.fragment;
    revision.url = url.href;
    try {
      if (location.href !== url.href) history.replaceState(history.state, "", url.href);
      if (location.hash !== revision.fragment) throw Error();
      failure = false;
    } catch {
      failure = true;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { address(revision); updateView(); },1200);
    }
  }
  async function shorten(revision) {
    if (revision?.promise) return revision.promise;
    if (current !== revision || !revision?.fragment.startsWith(inline)) return;
    revision.promise = shortenNow(revision);
    try { await revision.promise; } finally { delete revision.promise; }
  }
  async function shortenNow(revision) {
    if (current !== revision || !revision.bytes || revision.saving || !revision.fragment.startsWith(inline)) return;
    revision.saving = true;
    updateView();
    try {
      const fragment = await seal(revision.bytes);
      if (current !== revision) return;
      revision.fragment = fragment;
      address(revision);
    } catch { /* The portable fragment remains fully usable offline. */ }
    finally {
      revision.saving = false;
      if (revision === current) updateView();
    }
  }
  function queue(revision) {
    clearTimeout(pending);
    if (!revision || !revision.fragment.startsWith(inline) || !crypto.subtle) return;
    // Shorten at the summary, or earlier for long links.
    if (state.step === stepIndex.summary || revision.fragment.length > 1900) {
      pending = setTimeout(() => shorten(revision), 900);
    }
  }
  function sync(data, opened=false, typing=false) {
    const snapshot = {...data, labels:describe(data)};
    // Navigating between steps must not create new versions or new links.
    delete snapshot.reached;
    const fingerprint = JSON.stringify(snapshot);
    if (current?.fingerprint === fingerprint) { flush(); queue(current); return; }
    if (!opened && !current && !data.colors.length && !Object.values(data.form).some(Boolean)
        && !snapshot.labels.length && !Object.values(data.notes).some(Boolean)) return;
    try {
      const bytes = pack(snapshot);
      const fragment = opened ? location.hash : inline + encode(bytes);
      current = {fingerprint,bytes,fragment};
      clearTimeout(typingTimer);
      // Avoid exhausting history.replaceState on Safari during fast typing.
      // Finish immediately when focus moves to the address bar or a button.
      if (typing && Date.now() - lastText < 450) {
        typingTimer = setTimeout(flush, 320);
      } else {
        address(current);
        if (typing) lastText = Date.now();
      }
      queue(current);
    } catch {
      failure = true;
      current = null;
      try { history.replaceState(history.state,"",location.href.split("#")[0]); } catch {}
    }
    updateView();
  }
  function flush() {
    clearTimeout(typingTimer);
    if (current && (!current.url || failure) && current.fragment !== location.hash) {
      lastText = Date.now();
      address(current);
      updateView();
    }
  }
  window.addEventListener("blur",flush);
  window.addEventListener("pagehide",flush);
  document.addEventListener("focusout",flush);
  document.addEventListener("visibilitychange",flush);
  async function send(mode) {
    flush();
    const revision = current;
    if (!revision || failure) return updateView();
    if (mode === "share" && navigator.share) {
      try {
        await navigator.share({title:"Подборка Set Decor",url:revision.url});
        return;
      } catch (error) { if (error.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(revision.url);
      if (current === revision) updateView(revision.url.length > 1900 ? "Ссылка скопирована. Если мессенджер её обрежет, отправьте PDF." : "Ссылка скопирована. Отправьте её в сообщении.");
    } catch {
      updateView("Скопируйте выделенную ссылку.");
      const field = document.querySelector("#manual-link");
      if (field) {
        field.hidden = false;
        field.value = revision.url;
        field.focus();
        field.select();
      }
    }
  }
  async function ensureSaved(data) {
    sync(data);
    const revision = current;
    if (!revision || failure) throw Error("selection-save-failed");
    if (revision.fragment.startsWith(inline)) await shorten(revision);
    if (current !== revision) throw Error("selection-changed");
    if (failure || !revision.fragment.startsWith(stored)) throw Error("selection-save-failed");
    return {url:revision.url, fragment:revision.fragment};
  }
  function controls() {
    const copyIcon = '<svg class="brand-icon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/></svg>';
    return `<div class="pick-actions">
      <button class="button" type="button" data-send-pick="copy">${copyIcon}Скопировать ссылку</button>
      ${navigator.share ? `<button class="button secondary" type="button" data-send-pick="share">Поделиться ${brandIcon("arrow")}</button>` : ""}
      <button class="button secondary" type="button" data-download>Скачать PDF ${brandIcon("right", "icon-download")}</button>
    </div>`;
  }
  const changes = () => frozen.length ? `<section class="recap-palette" role="status">
    <h2>Изменения в каталоге</h2><p class="hint">При сохранении были выбраны эти варианты. Сейчас их нужно уточнить у декоратора.</p>
    <ul>${frozen.map(([,name])=>`<li>${escapeHtml(name)}</li>`).join("")}</ul></section>` : "";
  window.addEventListener("hashchange", () => {
    if (location.hash === current?.fragment) return;
    if (/^#(?:d|s)\d+\./.test(location.hash)) location.reload();
    else if (current) address(current);
  });
  window.addEventListener("online", () => queue(current));
  return {hasLink, load, savedLabels, sync, controls, send, updateView, changes, ensureSaved,
    missing:()=>frozen.map(([,name])=>name)};
})();
