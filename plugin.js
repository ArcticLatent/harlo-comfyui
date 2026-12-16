// @ts-check
/// <reference path="./harlo.d.ts" />

// The ComfyUI plugin's code: the panel beside sessions, its buttons, and
// the views under calls of ComfyUI's tools. It reaches ComfyUI's own web
// API on this computer; agents reach ComfyUI through its MCP server.

const DEFAULT_ADDRESS = "http://127.0.0.1:8188";
/** Where the panel may reach ComfyUI: plugin.json's `permissions.network`. */
const REACHABLE = ["127.0.0.1:8188", "localhost:8188", "127.0.0.1:8000", "localhost:8000"];
const SETTINGS_PAGE = "Settings → Plugins → comfyui";

const IMAGE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const VIDEO = /\.(mp4|webm|mov|mkv|m4v)$/i;
const AUDIO = /\.(flac|mp3|wav|ogg|opus|m4a|aac)$/i;

/** A view's limits (Harlo allows 200 parts and 4 videos). */
const MOST_PICTURES = 24;
const MOST_VIDEOS = 4;
const MOST_OTHERS = 8;
/** Jobs the panel lists. */
const RECENT_JOBS = 8;

/** The most downloads the panel follows; a new one replaces the oldest. */
const FOLLOWED = 12;

/**
 * How long a finished, failed or stopped download stays in the panel, in
 * milliseconds: long enough to be seen after a turn ends.
 */
const KEPT_FOR = 10 * 60 * 1000;

// ---------------------------------------------------------------- ComfyUI

/** The address ComfyUI listens at, without a trailing slash. */
async function address() {
  const said = await harlo.settings.get("url");
  const text = typeof said === "string" && said.trim() ? said.trim() : DEFAULT_ADDRESS;
  return text.replace(/\/+$/, "");
}

/** `host:port` of an address, with the scheme's own port when it names none. */
function hostOf(url) {
  const m = /^(https?):\/\/([^/?#]+)/i.exec(url);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  let host = m[2].toLowerCase().replace(/^.*@/, "");
  if (!/:\d+$/.test(host.replace(/^\[.*\]/, ""))) host += scheme === "https" ? ":443" : ":80";
  return host;
}

/** Whether the plugin may reach `url` (and so show what it points at). */
function reachable(url) {
  const host = hostOf(url);
  return host !== null && url.toLowerCase().startsWith("http://") && REACHABLE.includes(host);
}

/** ComfyUI's answer to GET `path`, as JSON. */
async function get(base, path) {
  const r = await harlo.fetch(base + path);
  if (!r.ok) throw new Error(`ComfyUI answered ${r.status} to ${path}.`);
  return r.json();
}

/** Sends `body` to ComfyUI's `path`. */
async function post(base, path, body) {
  const r = await harlo.fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!r.ok) throw new Error(`ComfyUI answered ${r.status} to ${path}.`);
}

/** The address of one of ComfyUI's files ({filename, subfolder, type}). */
function fileUrl(base, file) {
  const q = (k, v) => `${k}=${encodeURIComponent(v ?? "")}`;
  return `${base}/view?${q("filename", file.filename)}&${q("subfolder", file.subfolder)}&${q("type", file.type || "output")}`;
}

/** A file's name from its path or address (`filename=` for ComfyUI's). */
function nameOf(src) {
  const named = /[?&]filename=([^&#]+)/.exec(src);
  if (named) {
    try {
      return decodeURIComponent(named[1].replace(/\+/g, " "));
    } catch {
      return named[1];
    }
  }
  return src.replace(/[?#].*$/, "").split(/[\\/]/).pop() || src;
}

/** "image", "video", "audio" or null, by a file's name. */
function kindOf(src) {
  const name = nameOf(src);
  if (IMAGE.test(name)) return "image";
  if (VIDEO.test(name)) return "video";
  if (AUDIO.test(name)) return "audio";
  return null;
}

// ---------------------------------------------------------------- words

/** Bytes as words: "12.3 GB". */
function size(bytes) {
  if (typeof bytes !== "number" || !isFinite(bytes)) return "?";
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let unit = 0;
  while (n >= 1000 && unit < units.length - 1) {
    n /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Seconds as words: "16 s", "2 min 5 s". */
function seconds(s) {
  if (typeof s !== "number" || !isFinite(s)) return null;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}

/** "3 pictures", "1 video"… */
function counted(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/** A job's ID, short. */
function short(id) {
  return String(id ?? "").slice(0, 8);
}

/** A graphics card's name without ComfyUI's device words. */
function cardName(device) {
  const name = String(device?.name ?? "");
  return name.replace(/^cuda:\d+\s*/, "").replace(/\s*:\s*\w+$/, "") || name || "?";
}

// ---------------------------------------------------------------- media

/**
 * The parts that show `sources` (addresses or files): pictures in a
 * gallery, videos one under another, and the rest as a list that opens
 * them.
 */
function media(sources, { small = false } = {}) {
  const pictures = [];
  const videos = [];
  const others = [];
  for (const src of sources) {
    const kind = kindOf(src);
    const shown = reachable(src) || !/^https?:/i.test(src);
    if (kind === "image" && shown && pictures.length < MOST_PICTURES) {
      pictures.push({ src, alt: nameOf(src) });
    } else if (kind === "video" && shown && !small && videos.length < MOST_VIDEOS) {
      videos.push({ type: "video", src, caption: nameOf(src), loop: true });
    } else if (others.length < MOST_OTHERS) {
      const open = /^https?:/i.test(src) ? { url: src } : { path: src };
      others.push({ text: nameOf(src), detail: kind ?? "file", action: "harlo.open", args: open });
    }
  }
  /** @type {HarloPart[]} */
  const parts = [];
  if (pictures.length === 1 && !small) parts.push({ type: "image", ...pictures[0] });
  else if (pictures.length) parts.push({ type: "gallery", images: pictures });
  parts.push(...videos);
  if (others.length) parts.push({ type: "list", items: others });
  return parts;
}

/** Keys whose values are never outputs: inputs, logs, bookkeeping. */
const NOT_OUTPUTS = new Set(["workflow", "workflow_path", "state_file", "out_dir", "args", "params", "prompt", "inputs"]);

/**
 * The outputs a tool's answer names, in order: ComfyUI addresses, files
 * with a media type, and ComfyUI's `{filename, subfolder, type}` records.
 * Where a file is both downloaded and on ComfyUI, the address the panel
 * can reach wins, then the file.
 */
function outputsIn(value, base) {
  const found = [];
  const seen = new Set();
  const add = (src) => {
    if (src && !seen.has(src)) {
      seen.add(src);
      found.push(src);
    }
  };
  const walk = (v, depth) => {
    if (depth > 8 || v === null || v === undefined) return;
    if (typeof v === "string") {
      if (/^https?:\/\//i.test(v)) {
        if (/\/view\?/.test(v) || kindOf(v)) add(v);
      } else if (/^(\/|[A-Za-z]:[\\/])/.test(v) && kindOf(v)) {
        add(v);
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) walk(item, depth + 1);
      return;
    }
    if (typeof v !== "object") return;
    if (typeof v.url === "string" && typeof v.path === "string") {
      add(reachable(v.url) ? v.url : v.path);
      return;
    }
    if (typeof v.filename === "string" && base && kindOf(v.filename)) {
      add(fileUrl(base, v));
      return;
    }
    // (Asked for inline pictures, `fetch_outputs` names each of its files again under `media`, by the
    // saved file's resolved path alone: shown too, every picture would be there twice.)
    const again = Array.isArray(v.files) && v.files.length > 0;
    for (const [key, item] of Object.entries(v)) {
      if (!NOT_OUTPUTS.has(key) && !(again && key === "media")) walk(item, depth + 1);
    }
  };
  walk(value, 0);
  return found;
}

/**
 * How to show `src` from a view drawn for `directory`: a file in that
 * folder as it is, a file in ComfyUI's own output, input or temp folder
 * through ComfyUI's address for it (Harlo shows no files elsewhere), and
 * anything else as it is.
 */
function shownAs(src, base, directory) {
  if (/^https?:/i.test(src) || !base) return src;
  const path = src.replace(/\\/g, "/");
  const folder = String(directory ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (folder && path.startsWith(folder + "/")) return src;
  const m = /^.*\/(output|input|temp)\/(.+)$/.exec(path);
  if (!m) return src;
  const parts = m[2].split("/");
  const filename = parts.pop();
  return fileUrl(base, { filename, subfolder: parts.join("/"), type: m[1] });
}

/** A tool's answer as a value: its JSON, even with words after it. */
function parsed(result) {
  if (typeof result !== "string") return result;
  try {
    return JSON.parse(result);
  } catch {
    const from = result.indexOf("{");
    const to = result.lastIndexOf("}");
    if (from >= 0 && to > from) {
      try {
        return JSON.parse(result.slice(from, to + 1));
      } catch {
        // Words, then: shown as they are.
      }
    }
    return { text: result };
  }
}

// ---------------------------------------------------------------- downloads

/** The downloads the panel follows, oldest first, as kept in storage. */
async function followed() {
  const kept = await harlo.storage.get("downloads");
  return Array.isArray(kept) ? kept : [];
}

/**
 * Follows the download a call of `download_model` started, so the panel
 * shows it. Calls run side by side and each writes the whole list, so a
 * write another call overwrote is made again.
 */
async function follow(entry) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const kept = await followed();
    if (kept.some((d) => d.id === entry.id)) return;
    await harlo.storage.set("downloads", [...kept.filter((d) => d.id !== entry.id), entry].slice(-FOLLOWED));
  }
}

/** What comfy-cli says of download `id`; null when it can't be asked. */
async function statusOf(id) {
  try {
    return await harlo.mcp("comfyui.download", { action: "status", download_id: id });
  } catch {
    return null;
  }
}

/** The most downloads that ended lately the panel lists; the rest are counted. */
const ENDED_SHOWN = 3;

/** A folder as ComfyUI's own (`ComfyUI models/vae`), or as it is when it isn't in one. */
function comfyFolder(path) {
  const m = /[\\/]ComfyUI[\\/](.+)$/.exec(String(path ?? ""));
  return m ? `ComfyUI ${m[1].replace(/\\/g, "/")}` : String(path ?? "");
}

/** Whether a download's status says it's over. */
function over(status) {
  return /^(completed|failed|error|cancel)/.test(String(status ?? ""));
}

/**
 * The downloads section: each one running with its progress and a Stop,
 * and those that ended in the last minutes with how they ended.
 */
async function downloading() {
  const kept = await followed();
  if (!kept.length) return [];
  const now = Date.now();
  const seen = await Promise.all(kept.map(async (d) => ({ d, s: d.ended ? null : await statusOf(d.id) })));
  /** @type {HarloPart[]} */
  const shown = [];
  const ended = [];
  const keep = [];
  let changed = false;
  for (const { d, s } of seen) {
    let entry = d;
    if (s && over(s.status) && !d.ended) {
      const total = Number(s.total_bytes) || Number(s.completed_bytes) || d.total || null;
      entry = { ...d, ended: now, total, outcome: String(s.status), error: s.error ? String(s.error) : null };
      changed = true;
    }
    if (entry.ended && now - entry.ended > KEPT_FOR) {
      changed = true;
      continue;
    }
    keep.push(entry);
    const file = entry.file || "a model";
    if (entry.ended) {
      const outcome = String(entry.outcome ?? "");
      const done = /^completed/.test(outcome);
      const stopped = /^cancel/.test(outcome);
      const where = entry.folder ? `in ${comfyFolder(entry.folder)}` : "";
      ended.push({
        at: entry.ended,
        item: {
          text: file,
          detail: done
            ? [entry.total > 0 ? size(entry.total) : "", where].filter(Boolean).join(" · ")
            : entry.error || where,
          badge: done ? "Done" : stopped ? "Stopped" : "Failed",
          tone: done ? "good" : stopped ? "muted" : "bad",
        },
      });
      continue;
    }
    if (!s) {
      shown.push({ type: "progress", label: `${file} · can't check on it now` });
      continue;
    }
    const total = Number(s.total_bytes) || Number(entry.total) || 0;
    const got = Number(s.completed_bytes) || 0;
    const share = total > 0 ? Math.min(Math.max(got / total, 0), 1) : undefined;
    const amount = total > 0 ? `${size(got)} of ${size(total)}` : got > 0 ? size(got) : "starting";
    shown.push({ type: "progress", value: share, label: `${file} · ${amount}`, action: "stop_download", args: { id: entry.id }, button: "Stop" });
  }
  if (changed) await harlo.storage.set("downloads", keep);
  // Those that ended lately, newest first: a few, and how many more.
  ended.sort((a, b) => b.at - a.at);
  if (ended.length) shown.push({ type: "list", items: ended.slice(0, ENDED_SHOWN).map((e) => e.item) });
  if (ended.length > ENDED_SHOWN) {
    shown.push({ type: "text", text: `${counted(ended.length - ENDED_SHOWN, "more", "more")} ended in the last ${KEPT_FOR / 60000} minutes.`, tone: "muted" });
  }
  if (!shown.length) return [];
  const running = keep.filter((d) => !d.ended).length;
  return [
    { type: "divider" },
    { type: "heading", text: running ? `Downloading ${counted(running, "model", "models")}` : "Downloads" },
    ...shown,
  ];
}

harlo.action("stop_download", async (args) => {
  const kept = await followed();
  const entry = kept.find((d) => d.id === args?.id);
  if (!entry) return { type: "text", text: "That download isn't followed any more.", tone: "muted" };
  try {
    const said = await harlo.mcp("comfyui.download", { action: "cancel", download_id: entry.id });
    if (said?.cancelled === false) {
      return { type: "text", text: `${entry.file} wasn't stopped: ${said?.note ?? said?.status ?? "it had ended"}.`, tone: "warning" };
    }
    await harlo.storage.set("downloads", kept.map((d) => (d.id === entry.id ? { ...d, ended: Date.now(), outcome: "cancelled" } : d)));
    return { type: "text", text: `Stopped ${entry.file}; its partial file is removed.`, tone: "good" };
  } catch (e) {
    return { type: "text", text: `${entry.file} couldn't be stopped: ${e?.message ?? e}`, tone: "bad" };
  }
});

// ---------------------------------------------------------------- panel

harlo.panel("comfyui", async () => {
  if ((await harlo.settings.get("mode")) === "cloud") return cloudPanel();
  const base = await address();
  if (!reachable(base)) return elsewhere(base);
  let stats;
  try {
    stats = await get(base, "/system_stats");
  } catch (e) {
    return setup(base, e);
  }
  const [queue, history, downloads] = await Promise.all([
    get(base, "/queue").catch(() => null),
    get(base, `/history?max_items=${RECENT_JOBS}`).catch(() => null),
    downloading(),
  ]);
  return [...running(stats, queue), ...downloads, ...made(base, history)];
});

/** ComfyUI's state: its version, the card's memory, the queue and its buttons. */
function running(stats, queue) {
  const system = stats?.system ?? {};
  const device = (stats?.devices ?? [])[0];
  const busy = queue?.queue_running ?? [];
  const waiting = queue?.queue_pending ?? [];
  /** @type {HarloPart[]} */
  const parts = [{ type: "heading", text: "ComfyUI" }];
  /** @type {HarloPart[]} */
  const badges = [{ type: "badge", text: "Running", tone: "good" }];
  if (system.comfyui_version) badges.push({ type: "badge", text: `ComfyUI ${system.comfyui_version}`, tone: "muted" });
  if (busy.length) badges.push({ type: "badge", text: "Working", tone: "accent" });
  if (waiting.length) badges.push({ type: "badge", text: `${waiting.length} waiting`, tone: "warning" });
  parts.push({ type: "row", children: badges });

  const items = [];
  if (device) {
    items.push({ key: "Graphics card", value: cardName(device) });
  }
  if (system.ram_total > 0) {
    items.push({ key: "Memory", value: `${size(system.ram_total - system.ram_free)} of ${size(system.ram_total)} in use` });
  }
  if (items.length) parts.push({ type: "keyvalue", items });
  if (device?.vram_total > 0) {
    const used = device.vram_total - device.vram_free;
    parts.push({
      type: "progress",
      value: Math.min(Math.max(used / device.vram_total, 0), 1),
      label: `Graphics memory: ${size(used)} of ${size(device.vram_total)} in use`,
    });
  }

  for (const job of busy.slice(0, 2)) {
    const started = job?.[3]?.create_time;
    const since = typeof started === "number" ? seconds((Date.now() - started) / 1000) : null;
    parts.push({ type: "progress", label: `Job ${short(job?.[1])}${since ? ` · ${since}` : ""}` });
  }

  /** @type {HarloPart[]} */
  const buttons = [];
  if (busy.length) buttons.push({ type: "button", label: "Stop the job", action: "cancel", tone: "bad" });
  if (waiting.length) buttons.push({ type: "button", label: "Clear the waiting", action: "clear", tone: "warning" });
  buttons.push({ type: "button", label: "Free memory", action: "free" });
  parts.push({ type: "row", children: buttons });
  return parts;
}

/**
 * Outputs `sources`, newest first, as the panel's Made lately shows them: the newest
 * picture or video large, the rest small, pictures as thumbnails and
 * videos and sounds as files to open.
 */
function lately(sources) {
  const lead = sources.findIndex((src) => {
    const kind = kindOf(src);
    return (kind === "image" || kind === "video") && (reachable(src) || !/^https?:/i.test(src));
  });
  if (lead < 0) return media(sources, { small: true });
  const src = sources[lead];
  /** @type {HarloPart} */
  const large = kindOf(src) === "image"
    ? { type: "image", src, alt: nameOf(src) }
    : { type: "video", src, caption: nameOf(src), loop: true };
  return [large, ...media(sources.filter((_, i) => i !== lead), { small: true })];
}

/** What ComfyUI made lately: the outputs, newest first, and the jobs. */
function made(base, history) {
  const jobs = Object.entries(history ?? {})
    .map(([id, job]) => ({ id, job }))
    .sort((a, b) => (b.job?.prompt?.[0] ?? 0) - (a.job?.prompt?.[0] ?? 0));
  /** @type {HarloPart[]} */
  const parts = [{ type: "divider" }, { type: "heading", text: "Made lately" }];
  if (!jobs.length) {
    parts.push({ type: "empty", text: "Nothing yet. Ask an agent for a picture, a video or a sound." });
    return parts;
  }
  const sources = [];
  const items = [];
  for (const { id, job } of jobs) {
    const files = outputsIn(job?.outputs, base);
    sources.push(...files);
    const status = job?.status?.status_str;
    const kinds = files.map(kindOf);
    const said = [
      ["image", "picture", "pictures"],
      ["video", "video", "videos"],
      ["audio", "sound", "sounds"],
    ]
      .map(([k, one, many]) => [kinds.filter((x) => x === k).length, one, many])
      .filter(([n]) => n > 0)
      .map(([n, one, many]) => counted(/** @type {number} */ (n), String(one), String(many)));
    const took = tookOf(job?.status?.messages);
    items.push({
      text: `Job ${short(id)}`,
      detail: [said.join(", ") || "no files", took].filter(Boolean).join(" · "),
      badge: status === "success" ? "Done" : status === "error" ? "Failed" : status ?? "",
      tone: status === "success" ? "good" : status === "error" ? "bad" : "muted",
      action: "harlo.insert",
      args: { text: mention(id, files) },
    });
  }
  parts.push(...lately(sources));
  parts.push({ type: "text", text: "Pick a job to name it in your message.", tone: "muted" });
  parts.push({ type: "list", items });
  return parts;
}

/** How long a job took, from ComfyUI's messages about it. */
function tookOf(messages) {
  if (!Array.isArray(messages)) return null;
  const at = (kind) => messages.find((m) => m?.[0] === kind)?.[1]?.timestamp;
  const start = at("execution_start");
  const end = at("execution_success") ?? at("execution_error") ?? at("execution_interrupted");
  return typeof start === "number" && typeof end === "number" ? seconds((end - start) / 1000) : null;
}

/** Words that name a job and its files in a message. */
function mention(id, files) {
  const names = files.map(nameOf);
  return names.length
    ? `ComfyUI job ${id} (${names.join(", ")})`
    : `ComfyUI job ${id}`;
}

/** The panel when ComfyUI doesn't answer: what to set up, and where. */
function setup(base, error) {
  return [
    { type: "heading", text: "ComfyUI" },
    { type: "row", children: [{ type: "badge", text: "Not answering", tone: "warning" }] },
    { type: "text", text: `ComfyUI isn't answering at ${base}.` },
    {
      type: "section",
      title: "Setting it up",
      children: [
        {
          type: "list",
          items: [
            { text: "1. Set up comfy-cli", detail: "comfy-cli and comfy-mcp, in the plugin's own folder" },
            { text: "2. Install ComfyUI, or use one you have", detail: "Installing takes several GB" },
            { text: "3. Get the starter model", detail: "Z-Image Turbo, about 21 GB" },
            { text: "4. Start ComfyUI", detail: "It keeps running in the background" },
          ],
        },
        { type: "text", text: `Each is a button on the plugin's page: ${SETTINGS_PAGE}. Or choose Comfy Cloud there.`, tone: "muted" },
      ],
    },
    { type: "row", children: [{ type: "button", label: "Check again", action: "refresh" }] },
    // (What answered, when something did; not answering says it all.)
    ...(answered(error) ? [{ type: "text", text: String(error.message), tone: "muted", mono: true }] : []),
  ];
}

/** Whether `error` is ComfyUI's address answering wrongly, not silence. */
function answered(error) {
  return /^ComfyUI answered/.test(String(error?.message ?? ""));
}

/** The panel for a ComfyUI on another computer, which it can't reach. */
function elsewhere(base) {
  return [
    { type: "heading", text: "ComfyUI" },
    { type: "keyvalue", items: [{ key: "Address", value: base }] },
    {
      type: "text",
      text: "Agents use the ComfyUI at this address. The panel shows a ComfyUI on this computer only, on port 8188 or 8000.",
      tone: "muted",
    },
  ];
}

/** The panel in Comfy Cloud mode. */
async function cloudPanel() {
  const key = await harlo.settings.get("key");
  return [
    { type: "heading", text: "Comfy Cloud" },
    {
      type: "keyvalue",
      items: [
        { key: "API key", value: key ? "Filled in" : "Missing", tone: key ? "good" : "bad" },
        { key: "Server", value: "cloud.comfy.org/mcp" },
      ],
    },
    {
      type: "text",
      text: "Agents run jobs on Comfy Cloud. Runs need a Comfy Cloud subscription and are billed to its account.",
      tone: "muted",
    },
    key
      ? { type: "divider" }
      : { type: "text", text: `Fill in the API key on the plugin's page: ${SETTINGS_PAGE}.`, tone: "warning" },
    {
      type: "row",
      children: [
        { type: "button", label: "Open Comfy Cloud", action: "harlo.open", args: { url: "https://cloud.comfy.org" } },
        { type: "button", label: "API keys", action: "harlo.open", args: { url: "https://platform.comfy.org/profile/api-keys" } },
      ],
    },
  ];
}

// ---------------------------------------------------------------- actions

/** Runs `act` on the local ComfyUI, and says how it went. */
async function onComfy(act, done) {
  const base = await address();
  if (!reachable(base)) return { type: "text", text: "The panel can't reach that ComfyUI.", tone: "bad" };
  try {
    await act(base);
    return { type: "text", text: done, tone: "good" };
  } catch (e) {
    return { type: "text", text: `ComfyUI didn't: ${e?.message ?? e}`, tone: "bad" };
  }
}

harlo.action("refresh", async () => undefined);
harlo.action("cancel", () => onComfy((base) => post(base, "/interrupt"), "Stopped the job."));
harlo.action("clear", () => onComfy((base) => post(base, "/queue", { clear: true }), "Cleared the waiting jobs."));
harlo.action("free", () =>
  onComfy((base) => post(base, "/free", { unload_models: true, free_memory: true }), "Freed the models from memory."),
);

// ---------------------------------------------------------------- calls

/** A run's status as a badge. */
function statusBadge(value) {
  if (value?.timed_out) return { type: "badge", text: "Still running", tone: "warning" };
  const status = String(value?.status ?? value?.state ?? value?.job_status ?? "").toLowerCase();
  if (!status) return null;
  const tone = /complete|success|done|finished/.test(status)
    ? "good"
    : /fail|error|cancel|interrupt/.test(status)
      ? "bad"
      : "accent";
  const words = { completed: "Done", success: "Done", queued: "Queued", pending: "Queued", running: "Running", in_progress: "Running", failed: "Failed", error: "Failed", cancelled: "Cancelled" };
  return { type: "badge", text: words[status] ?? status, tone };
}

/** Why a run failed, when its answer says. */
function failure(value) {
  const e = value?.error;
  if (typeof e === "string") return e;
  if (e && typeof e === "object") return e.exception_message ?? e.message ?? e.code ?? null;
  return value?.exception_message ?? null;
}

/**
 * The view under a call of `download_model` that started a download in
 * the background: it's followed in the panel, and the view says where.
 * (A call's view stays as it was drawn, so it says the download started,
 * which stays true; how it goes and how it ended show in the panel.)
 */
async function startedView(value) {
  // (A call that waited and ran out of time carries the status inside.)
  const status = value.timed_out && value.status && typeof value.status === "object" ? value.status : value;
  const dest = String(status.dest ?? value.dest ?? "");
  const file = nameOf(dest) || "the model";
  const folder = dest.replace(/[\\/][^\\/]*$/, "");
  const total = Number(status.total_bytes) || null;
  await follow({ id: String(value.download_id), file, folder, total, at: Date.now() });
  const detail = [total ? size(total) : "", "progress in the ComfyUI panel"].filter(Boolean).join(" · ");
  return [{ type: "list", items: [{ text: file, detail, badge: "Started", tone: "muted" }] }];
}

/** The view under a call of one of ComfyUI's tools. */
async function callView({ tool, result }, context) {
  const value = parsed(result);
  const running = value?.timed_out || !over(value?.status);
  if (tool === "comfyui.download_model" && value?.download_id && running) {
    return startedView(value);
  }
  const base = (await harlo.settings.get("mode")) === "cloud" ? null : await address();
  /** @type {HarloPart[]} */
  const badges = [];
  const badge = statusBadge(value);
  if (badge) badges.push(badge);
  const took = seconds(value?.elapsed_seconds);
  if (took) badges.push({ type: "badge", text: took, tone: "muted" });
  const id = value?.prompt_id ?? value?.job_id ?? value?.id;
  if (typeof id === "string" && id) badges.push({ type: "badge", text: `Job ${short(id)}`, tone: "muted" });
  /** @type {HarloPart[]} */
  const parts = [];
  if (badges.length) parts.push({ type: "row", children: badges });
  const why = failure(value);
  if (why) parts.push({ type: "text", text: String(why), tone: "bad" });
  if (Array.isArray(value?.jobs)) {
    parts.push({
      type: "list",
      items: value.jobs.slice(0, 20).map((job) => ({
        text: `Job ${short(job?.prompt_id ?? job?.id)}`,
        badge: String(job?.status ?? ""),
        tone: "muted",
      })),
    });
  }
  const directory = context?.directory ?? context?.session?.directory;
  parts.push(...media(outputsIn(value, base).map((src) => shownAs(src, base, directory))));
  if (!parts.length) return [];
  if (tool.startsWith("comfycloud.") && /get_output$/.test(tool)) {
    parts.push({ type: "text", text: "Comfy Cloud's links last a short while: the agent saves the files with the command it gave.", tone: "muted" });
  }
  return parts;
}

// ---------------------------------------------------------------- asks

/** Hosts that say how big a file is when asked for its head. */
const SIZED = /^https:\/\/huggingface\.co\//i;

/**
 * How big the file at `url` is, in bytes, when its host says without
 * sending it; null otherwise. Hugging Face says so on the redirect to
 * where the file is, which isn't followed.
 */
async function sizeAt(url) {
  if (typeof url !== "string" || !SIZED.test(url)) return null;
  try {
    const r = await harlo.fetch(url, { method: "HEAD" });
    const n = Number(r.headers?.["x-linked-size"]);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/**
 * The folder `relative` (such as `models/checkpoints`) is in the ComfyUI
 * on this computer, as it says where its models are; its words for it
 * when it doesn't say.
 */
async function folderIn(relative) {
  const words = `ComfyUI's ${relative}`;
  const base = (await harlo.settings.get("mode")) === "cloud" ? null : await address();
  if (!base || !reachable(base)) return words;
  try {
    const paths = await get(base, "/internal/folder_paths");
    const first = (Object.values(paths ?? {}).flat().find((p) => typeof p === "string" && /[\\/]models[\\/]/.test(p)));
    if (!first) return words;
    const root = first.replace(/[\\/]models[\\/].*$/, "");
    return `${root}/${String(relative).replace(/^\/+/, "")}`;
  } catch {
    return words;
  }
}

/**
 * The place a download comes from, shortened: a Hugging Face repository
 * and revision, or else the host. The file is named apart.
 */
function fromWhere(url) {
  const text = String(url ?? "");
  const hf = /^https:\/\/huggingface\.co\/([^/?#]+\/[^/?#]+)\/(?:resolve|blob)\/([^/?#]+)\//i.exec(text);
  if (hf) {
    const revision = /^[0-9a-f]{40}$/i.test(hf[2]) ? hf[2].slice(0, 7) : decodeURIComponent(hf[2]);
    return `Hugging Face · ${hf[1]} · ${revision}`;
  }
  const host = /^https?:\/\/([^/?#]+)/i.exec(text);
  return host ? host[1] : text;
}

// What the person is asked to allow, in words: the file, where it goes,
// how big it is and where from.
harlo.describe("comfyui.download_model", async ({ args }) => {
  const relative = typeof args?.relative_path === "string" && args.relative_path ? args.relative_path : "models";
  const [into, bytes] = await Promise.all([folderIn(relative), sizeAt(args?.url)]);
  // Where it goes, as ComfyUI's own folder; the whole path, to copy.
  const folder = `ComfyUI ${String(relative).replace(/^\/+/, "")}`;
  const details = [
    { key: "File", value: String(args?.filename || nameOf(String(args?.url ?? "")) || "?") },
    { key: "Into", value: folder, ...(into.startsWith("ComfyUI's ") ? {} : { full: into }) },
  ];
  if (bytes) details.push({ key: "Size", value: size(bytes) });
  if (args?.url) details.push({ key: "From", value: fromWhere(args.url), full: String(args.url) });
  return { wants: "download a model into ComfyUI", details };
});
harlo.describe("comfyui.download", async ({ args }) => {
  const action = String(args?.action ?? "check");
  const words = { wait: "wait for a model download", status: "check on a model download", cancel: "stop a model download", list: "list model downloads" };
  const details = [];
  if (args?.download_id) details.push({ key: "Download", value: String(args.download_id) });
  if (args?.timeout_seconds) details.push({ key: "Waits", value: seconds(Number(args.timeout_seconds)) || `${args.timeout_seconds} s` });
  return { wants: words[action] ?? `${action} a model download`, details };
});

for (const tool of [
  "comfyui.download_model",
  "comfyui.download",
  "comfyui.run_workflow",
  "comfyui.run_template",
  "comfyui.generate_image",
  "comfyui.partner_generate",
  "comfyui.job",
  "comfyui.fetch_outputs",
  "comfycloud.run_template",
  "comfycloud.wait_for_job",
  "comfycloud.get_job_status",
  "comfycloud.get_output",
]) {
  harlo.render(tool, callView);
}
