// Runs plugin.js with a stand-in for Harlo and canned ComfyUI answers,
// and checks what it draws. `node --test test/`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../plugin.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));

/**
 * plugin.js loaded with `settings`, ComfyUI answering `routes` (path -> JSON or a function), and
 * `heads` (address -> headers) answering HEAD requests elsewhere.
 */
function load({ settings = {}, routes = {}, heads = {} } = {}) {
  const registered = { panel: {}, action: {}, render: {}, describe: {} };
  const asked = [];
  const harlo = {
    panel: (name, fn) => (registered.panel[name] = fn),
    action: (name, fn) => (registered.action[name] = fn),
    render: (name, fn) => (registered.render[name] = fn),
    describe: (name, fn) => (registered.describe[name] = fn),
    tool: () => {},
    command: () => {},
    on: () => {},
    settings: { get: async (key) => (key in settings ? settings[key] : (manifest.settings.find((s) => s.key === key)?.default ?? null)) },
    fetch: async (url, init = {}) => {
      asked.push({ url, method: init.method ?? "GET", body: init.body });
      const allowed = manifest.permissions.network.some((h) => url.startsWith(`http://${h}/`) || url.startsWith(`https://${h}/`));
      if (!allowed) throw new Error(`This plugin isn't allowed to reach ${url}`);
      if (init.method === "HEAD") {
        if (!(url in heads)) throw new Error("connection refused");
        return { status: 302, ok: false, url, headers: heads[url], body: "", truncated: false, text: () => "", json: () => null };
      }
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const route = Object.keys(routes).find((p) => path === p || path.startsWith(p + "?"));
      if (route === undefined) throw new Error("connection refused");
      const answer = typeof routes[route] === "function" ? routes[route](init) : routes[route];
      const body = JSON.stringify(answer ?? {});
      return { status: 200, ok: true, url, headers: {}, body, truncated: false, text: () => body, json: () => JSON.parse(body) };
    },
    storage: { get: async () => null, set: async () => null, delete: async () => null },
  };
  vm.runInNewContext(code, { harlo, console });
  return { ...registered, asked };
}

/** Equal as JSON (the code's values come from another context). */
function same(actual, expected) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual ?? null)), expected);
}

/** Every part of a view, nested ones too. */
function parts(view) {
  const all = [];
  const walk = (p) => {
    if (Array.isArray(p)) return p.forEach(walk);
    if (!p || typeof p !== "object") return;
    all.push(p);
    (p.children ?? []).forEach(walk);
  };
  walk(view);
  return all;
}

/** Checks a view keeps Harlo's limits: 200 parts with items, 4 videos. */
function withinLimits(view) {
  const all = parts(view);
  const counted = all.reduce((n, p) => n + 1 + (p.items?.length ?? 0) + (p.images?.length ?? 0), 0);
  assert.ok(counted <= 200, `${counted} parts`);
  assert.ok(all.filter((p) => p.type === "video").length <= 4);
  assert.ok(JSON.stringify(view).length <= 64 * 1024);
}

const stats = {
  system: { comfyui_version: "0.47.0", ram_total: 64e9, ram_free: 40e9 },
  devices: [{ name: "cuda:0 NVIDIA GeForce RTX 5090 : cudaMallocAsync", vram_total: 32e9, vram_free: 24e9 }],
};
const history = {
  "aaaaaaaa-1": {
    prompt: [0, "aaaaaaaa-1", {}, {}, []],
    outputs: { 9: { images: [{ filename: "fox_00001_.png", subfolder: "", type: "output" }] } },
    status: { status_str: "success", messages: [["execution_start", { timestamp: 1000 }], ["execution_success", { timestamp: 17000 }]] },
  },
  "bbbbbbbb-2": {
    prompt: [1, "bbbbbbbb-2", {}, {}, []],
    outputs: { 12: { images: [{ filename: "clip_00001_.mp4", subfolder: "video", type: "output" }] }, 13: { audio: [{ filename: "song.flac", subfolder: "", type: "output" }] } },
    status: { status_str: "success", messages: [] },
  },
};

test("the manifest names every renderer and panel the code draws", () => {
  const p = load();
  same(Object.keys(p.render).sort(), [...manifest.renders].sort());
  same(Object.keys(p.panel), manifest.panels.map((x) => x.name));
  for (const server of new Set(manifest.renders.map((r) => r.split(".")[0]))) assert.ok(manifest.mcp[server], server);
});

test("the panel shows ComfyUI's card, queue and what it made, newest first", async () => {
  const p = load({ routes: { "/system_stats": stats, "/queue": { queue_running: [[2, "cccccccc-3", {}, { create_time: Date.now() - 5000 }, []]], queue_pending: [[3, "d", {}, {}, []]] }, "/history": history } });
  const view = await p.panel.comfyui({ directory: "/w" });
  withinLimits(view);
  const all = parts(view);
  const said = JSON.stringify(view);
  assert.ok(said.includes("NVIDIA GeForce RTX 5090"), "the card's name without cuda:0");
  assert.ok(!said.includes("cudaMallocAsync"));
  assert.ok(said.includes("Graphics memory: 8.0 GB of 32 GB in use"));
  assert.equal((said.match(/Graphics memory/g) ?? []).length, 1, "said once");
  assert.ok(said.includes("24 GB of 64 GB in use"), "the memory");
  assert.ok(said.includes("1 waiting"));
  assert.ok(said.includes("Job cccccccc"));
  const buttons = all.filter((x) => x.type === "button").map((x) => x.action);
  same(buttons, ["cancel", "clear", "free"]);
  const picture = all.find((x) => x.type === "image");
  assert.equal(picture.src, "http://127.0.0.1:8188/view?filename=fox_00001_.png&subfolder=&type=output");
  const video = all.find((x) => x.type === "video");
  assert.equal(video.src, "http://127.0.0.1:8188/view?filename=clip_00001_.mp4&subfolder=video&type=output");
  const jobs = all.filter((x) => x.type === "list").at(-1).items;
  same(jobs.map((j) => j.text), ["Job bbbbbbbb", "Job aaaaaaaa"]);
  assert.equal(jobs[0].detail, "1 video, 1 sound");
  assert.equal(jobs[1].detail, "1 picture · 16 s");
  same(jobs[1].args, { text: "ComfyUI job aaaaaaaa-1 (fox_00001_.png)" });
  const sound = all.find((x) => x.type === "list").items[0];
  assert.equal(sound.text, "song.flac");
  assert.equal(sound.action, "harlo.open");
});

test("an idle ComfyUI offers only Free memory, and says when nothing was made", async () => {
  const p = load({ routes: { "/system_stats": stats, "/queue": { queue_running: [], queue_pending: [] }, "/history": {} } });
  const view = await p.panel.comfyui({});
  const all = parts(view);
  same(all.filter((x) => x.type === "button").map((x) => x.action), ["free"]);
  assert.ok(all.some((x) => x.type === "empty"));
});

test("without ComfyUI the panel says how to set it up", async () => {
  const p = load();
  const view = await p.panel.comfyui({});
  const said = JSON.stringify(view);
  assert.ok(said.includes("isn't answering at http://127.0.0.1:8188"));
  assert.ok(said.includes("Set up comfy-cli") && said.includes("Start ComfyUI"));
  for (const task of manifest.tasks) assert.ok(task.label, task.name);
  assert.ok(parts(view).some((x) => x.type === "button" && x.action === "refresh"));
});

test("a ComfyUI on another computer isn't asked", async () => {
  const p = load({ settings: { url: "http://192.168.1.20:8188/" } });
  const view = await p.panel.comfyui({});
  assert.equal(p.asked.length, 0);
  assert.ok(JSON.stringify(view).includes("http://192.168.1.20:8188"));
});

test("on port 8000 the panel reaches it too", async () => {
  const p = load({ settings: { url: "http://localhost:8000" }, routes: { "/system_stats": stats, "/queue": {}, "/history": {} } });
  await p.panel.comfyui({});
  assert.ok(p.asked.every((a) => a.url.startsWith("http://localhost:8000/")));
});

test("Comfy Cloud's panel says whether the key is there", async () => {
  const none = JSON.stringify(await load({ settings: { mode: "cloud" } }).panel.comfyui({}));
  assert.ok(none.includes("Missing"));
  const filled = load({ settings: { mode: "cloud", key: "comfyui-x" } });
  const view = await filled.panel.comfyui({});
  assert.ok(JSON.stringify(view).includes("Filled in"));
  assert.ok(!JSON.stringify(view).includes("comfyui-x"), "the key itself isn't shown");
  assert.equal(filled.asked.length, 0);
});

test("the buttons stop, clear and free on ComfyUI", async () => {
  const p = load({ routes: { "/interrupt": {}, "/queue": {}, "/free": {} } });
  assert.equal((await p.action.cancel({}, {})).tone, "good");
  assert.equal((await p.action.clear({}, {})).text, "Cleared the waiting jobs.");
  await p.action.free({}, {});
  same(p.asked.map((a) => [a.method, a.url.replace("http://127.0.0.1:8188", ""), a.body]), [
    ["POST", "/interrupt", "{}"],
    ["POST", "/queue", '{"clear":true}'],
    ["POST", "/free", '{"unload_models":true,"free_memory":true}'],
  ]);
  const failed = await load().action.free({}, {});
  assert.equal(failed.tone, "bad");
  assert.equal(await p.action.refresh({}, {}), undefined);
});

test("a finished run shows its pictures under the call", async () => {
  const p = load();
  const result = JSON.stringify({
    workflow: "/w/sd15.json",
    prompt_id: "b798f1a1-31c3",
    status: "completed",
    outputs: ["http://127.0.0.1:8188/view?filename=harlo_probe_00001_.png&subfolder=&type=output"],
    elapsed_seconds: 16.16,
    state_file: "/home/x/.config/comfy-cli/jobs/b798.json",
  });
  const view = await p.render["comfyui.job"]({ tool: "comfyui.job", args: {}, result }, {});
  withinLimits(view);
  const all = parts(view);
  same(all.filter((x) => x.type === "badge").map((x) => x.text), ["Done", "16 s", "Job b798f1a1"]);
  assert.equal(all.find((x) => x.type === "image").src, "http://127.0.0.1:8188/view?filename=harlo_probe_00001_.png&subfolder=&type=output");
});

test("files in ComfyUI's output folder show through ComfyUI, the project's as they are", async () => {
  const p = load();
  const result = JSON.stringify({
    status: "completed",
    outputs: ["/home/a/ComfyUI/output/harlo_probe_00003_.png", "/home/a/ComfyUI/output/clips/run 1.mp4", "/w/generated/kept.png"],
  });
  const view = await p.render["comfyui.run_workflow"]({ tool: "comfyui.run_workflow", args: {}, result }, { directory: "/w" });
  const all = parts(view);
  same(all.find((x) => x.type === "gallery").images.map((i) => i.src), [
    "http://127.0.0.1:8188/view?filename=harlo_probe_00003_.png&subfolder=&type=output",
    "/w/generated/kept.png",
  ]);
  assert.equal(all.find((x) => x.type === "video").src, "http://127.0.0.1:8188/view?filename=run%201.mp4&subfolder=clips&type=output");
  const cloud = load({ settings: { mode: "cloud" } });
  const kept = parts(await cloud.render["comfyui.run_workflow"]({ tool: "comfyui.run_workflow", args: {}, result }, { directory: "/w" }));
  assert.ok(kept.find((x) => x.type === "gallery").images.some((i) => i.src === "/home/a/ComfyUI/output/harlo_probe_00003_.png"));
});

test("downloaded outputs show from ComfyUI, with the words after the JSON", async () => {
  const p = load();
  const result = `${JSON.stringify({
    prompt_id: "p",
    out_dir: "/w/generated",
    files: [
      { url: "http://127.0.0.1:8188/view?filename=a.png&subfolder=&type=output", path: "/w/generated/p_000.png", size: 1 },
      { url: "http://10.0.0.2:8188/view?filename=b.mp4&type=output", path: "/w/generated/p_001.mp4", size: 1 },
    ],
  })}\n(image image/png)`;
  const view = await p.render["comfyui.fetch_outputs"]({ tool: "comfyui.fetch_outputs", args: {}, result }, {});
  const all = parts(view);
  assert.equal(all.find((x) => x.type === "image").src, "http://127.0.0.1:8188/view?filename=a.png&subfolder=&type=output");
  assert.equal(all.find((x) => x.type === "video").src, "/w/generated/p_001.mp4", "a file where the address can't be reached");
});

test("a queued run, a run still going and a failed one", async () => {
  const p = load();
  const draw = (value) => p.render["comfyui.run_workflow"]({ tool: "comfyui.run_workflow", args: {}, result: value }, {});
  const queued = parts(await draw({ status: "queued", prompt_id: "q1234567890", outputs: [] }));
  assert.equal(queued.find((x) => x.type === "badge").text, "Queued");
  const going = parts(await draw({ timed_out: true, prompt_id: "t", status: "running" }));
  assert.equal(going[1].text, "Still running");
  const failed = parts(await draw({ status: "failed", error: { exception_message: "Out of memory" } }));
  assert.ok(failed.some((x) => x.type === "text" && x.text === "Out of memory" && x.tone === "bad"));
});

test("Comfy Cloud's signed links are offered to open, not shown", async () => {
  const p = load({ settings: { mode: "cloud" } });
  const result = { status: "completed", url: "https://storage.example.com/out/cat.png?sig=abc", command: "curl -o generated/cat.png '…'" };
  const view = await p.render["comfycloud.get_output"]({ tool: "comfycloud.get_output", args: {}, result }, {});
  const all = parts(view);
  assert.ok(!all.some((x) => x.type === "image"));
  const open = all.find((x) => x.type === "list").items[0];
  same(open.args, { url: "https://storage.example.com/out/cat.png?sig=abc" });
  assert.ok(JSON.stringify(view).includes("saves the files"));
});

test("an answer with nothing to show draws nothing", async () => {
  const p = load();
  const view = await p.render["comfyui.job"]({ tool: "comfyui.job", args: {}, result: "plain words" }, {});
  same(view, []);
});

const DREAMSHAPER = "https://huggingface.co/Lykon/dreamshaper-xl-turbo/resolve/main/DreamShaperXL_Turbo.safetensors";

test("a model download asks with the file, where it goes, how big and where from", async () => {
  const folders = { checkpoints: ["/srv/ComfyUI/models/checkpoints", "/srv/ComfyUI/output/checkpoints"] };
  const { describe, asked } = load({
    routes: { "/internal/folder_paths": folders },
    heads: { [DREAMSHAPER]: { "x-linked-size": "6939220250", "content-length": "1068" } },
  });
  const said = await describe["comfyui.download_model"]({
    tool: "comfyui.download_model",
    args: { url: DREAMSHAPER, relative_path: "models/checkpoints", filename: "DreamShaperXL_Turbo.safetensors", wait: false },
  });
  same(said, {
    wants: "download a model into ComfyUI",
    details: [
      { key: "File", value: "DreamShaperXL_Turbo.safetensors" },
      { key: "Into", value: "/srv/ComfyUI/models/checkpoints" },
      { key: "Size", value: "6.9 GB" },
      { key: "From", value: "huggingface.co/Lykon/dreamshaper-xl-turbo/resolve/main/DreamShaperXL_Turbo.safetensors" },
    ],
  });
  // The size is asked for, not the file: the redirect isn't followed.
  assert.ok(asked.some((a) => a.url === DREAMSHAPER && a.method === "HEAD"));
  assert.ok(!asked.some((a) => a.url === DREAMSHAPER && a.method !== "HEAD"));
});

test("without ComfyUI or a size, a download still says the file and where it goes", async () => {
  const { describe } = load();
  const said = await describe["comfyui.download_model"]({
    tool: "comfyui.download_model",
    args: { url: "https://example.com/lora.safetensors", relative_path: "models/loras", filename: "lora.safetensors" },
  });
  same(said, {
    wants: "download a model into ComfyUI",
    details: [
      { key: "File", value: "lora.safetensors" },
      { key: "Into", value: "ComfyUI's models/loras" },
      { key: "From", value: "example.com/lora.safetensors" },
    ],
  });
});

test("waiting on a download says which one", async () => {
  const { describe } = load();
  const said = await describe["comfyui.download"]({
    tool: "comfyui.download",
    args: { action: "wait", download_id: "cf0f88e7aef5", timeout_seconds: 60 },
  });
  assert.equal(said.wants, "wait for a model download");
  assert.equal(said.details[0].value, "cf0f88e7aef5");
});

