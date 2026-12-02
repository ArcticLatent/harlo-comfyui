"""Runs the plugin in a scratch Harlo server against a real ComfyUI.

    python3 -I test/live.py --harlo ~/Projects/harlo --comfyui http://127.0.0.1:8190 \
        --folder ~/scratch/ComfyUI --workflow probe/sd15.json

The server is Harlo's sandbox (tools/sandbox.sh): its own HOME, password and
scripted model, never the real setup. The plugin is copied there, allowed
to reach the test ComfyUI's port, set up with its own tasks (comfy-cli and
comfy-mcp from PyPI into its data folder), pointed at the ComfyUI folder,
and then:

- the panel is drawn and shows the card and what ComfyUI made,
- its pictures come through Harlo's picture endpoint,
- the Free memory button answers,
- a scripted agent runs the workflow through comfy-mcp and saves the
  outputs into the project, and the call's view shows the picture.

ComfyUI must be running at --comfyui with the workflow's model installed.
With --into, it uses a sandbox that's already running (the file `tools/gui-drive.py
env` writes), and leaves it running to look at.
"""

import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--harlo", required=True, help="Harlo's checkout (its tools/sandbox.sh)")
    ap.add_argument("--comfyui", required=True, help="the test ComfyUI's address, on this computer")
    ap.add_argument("--folder", required=True, help="the test ComfyUI's folder")
    ap.add_argument("--workflow", required=True, help="an API-format workflow that ComfyUI can run")
    ap.add_argument("--into", help="a running sandbox to use and keep, as `tools/gui-drive.py env` prints it (a file)")
    a = ap.parse_args()
    if a.into:
        said = dict(line.split("=", 1) for line in open(a.into).read().splitlines() if "=" in line)
        box = {"URL": said["url"], "PASSWORD": said["password"], "PROJECT": said["project"], "DIR": said["sandbox"]}
        return run(a, box)
    sandbox = os.path.join(a.harlo, "tools", "sandbox.sh")
    env = dict(os.environ, HARLO_SANDBOX_PATH="/usr/bin:/bin")
    said = subprocess.run([sandbox], capture_output=True, text=True, check=True, env=env).stdout
    box = dict(line.split("=", 1) for line in said.splitlines() if "=" in line)
    box = {k: v.strip("'\"") for k, v in box.items()}
    try:
        run(a, box)
    finally:
        subprocess.run([sandbox, "stop", box["DIR"]], check=False, capture_output=True)


class Api:
    def __init__(self, url, password):
        self.url = url.rstrip("/")
        self.auth = "Basic " + base64.b64encode(f"harlo:{password}".encode()).decode()

    def call(self, method, path, body=None, raw=False, timeout=60):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.url + path, data=data, method=method)
        req.add_header("Authorization", self.auth)
        req.add_header("Content-Type", "application/json")
        try:
            r = urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            raise SystemExit(f"FAIL {method} {path}: {e.code} {e.read().decode(errors='replace')[:800]}") from None
        with r:
            got = r.read()
            return (r.status, r.headers.get("content-type"), got) if raw else json.loads(got or b"null")


def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what, flush=True)
    if not ok:
        raise SystemExit(1)


def plugin(api):
    listed = api.call("GET", "/harlo/plugins")
    listed = listed.get("data", listed) if isinstance(listed, dict) else listed
    items = listed if isinstance(listed, list) else listed.get("plugins", [])
    return next(p for p in items if p.get("name") == "comfyui")


def wait_task(api, name, most=900):
    """Waits for the last run of task `name` to end; its status and output."""
    end = time.time() + most
    while time.time() < end:
        runs = [r for r in plugin(api).get("runs", []) if r.get("task") == name]
        if runs and runs[-1].get("status") != "running":
            return runs[-1]["status"], runs[-1].get("output") or [runs[-1].get("error") or ""]
        time.sleep(2)
    raise SystemExit(f"FAIL the task {name} didn't end")


def run(a, box):
    api = Api(box["URL"], box["PASSWORD"])
    project = box["PROJECT"]
    port = urllib.parse.urlsplit(a.comfyui).port
    host = f"127.0.0.1:{port}"

    # The plugin, allowed to reach the test ComfyUI's port.
    copy = os.path.join(box["DIR"], "repos", "comfyui")
    shutil.copytree(ROOT, copy, ignore=shutil.ignore_patterns(".git", "node_modules", "__pycache__"))
    manifest = json.load(open(os.path.join(copy, "plugin.json")))
    manifest["permissions"]["network"].append(host)
    # (A Harlo built before its 2.2.0 release says it's older.)
    manifest.pop("minHarlo", None)
    json.dump(manifest, open(os.path.join(copy, "plugin.json"), "w"), indent=2)
    code = open(os.path.join(copy, "plugin.js")).read()
    code = code.replace('"localhost:8000"];', f'"localhost:8000", "{host}"];', 1)
    open(os.path.join(copy, "plugin.js"), "w").write(code)
    git = ["git", "-C", copy, "-c", "user.name=Test", "-c", "user.email=test@example.com"]
    subprocess.run(["git", "init", "-q", "-b", "main", copy], check=True)
    subprocess.run(git + ["add", "."], check=True)
    subprocess.run(git + ["commit", "-qm", "test"], check=True)

    api.call("POST", "/harlo/plugins", {"src": copy}, timeout=120)
    api.call("POST", "/harlo/plugins/comfyui/approve")
    p = plugin(api)
    check(not p.get("error"), f"Harlo took the plugin ({p.get('error') or p.get('version')})")
    api.call("PUT", "/harlo/plugins/comfyui/settings", {"url": a.comfyui})

    # The panel before comfy-cli: ComfyUI answers, so it draws its state.
    def panel():
        drawn = api.call("POST", "/harlo/plugins/comfyui/panels/comfyui", {"directory": project})
        return drawn.get("data", drawn)

    view = json.dumps(panel())
    check('"Running"' in view, "the panel shows ComfyUI running")
    check("Graphics memory" in view, "the panel shows the graphics memory")

    # Setting up with its own tasks.
    api.call("POST", "/harlo/plugins/comfyui/tasks/setup", {})
    state, output = wait_task(api, "setup")
    check(state == "done", f"Set up comfy-cli: {state} ({(output or [''])[-1]})")
    api.call("POST", "/harlo/plugins/comfyui/tasks/use", {"inputs": {"folder": a.folder}})
    state, output = wait_task(api, "use", most=120)
    check(state == "done", f"Use a ComfyUI you have: {state}")
    needs = {r.get("name"): r for r in plugin(api).get("requires", [])}
    check(all(r.get("ok") for r in needs.values()), "what it needs is there: " + ", ".join(f"{k} {v.get('version') or ''}".strip() for k, v in needs.items()))

    # A scripted agent runs the workflow through comfy-mcp.
    workflow = os.path.join(project, "workflow.json")
    graph = json.load(open(a.workflow))
    for node in graph.values():
        if isinstance(node, dict) and "seed" in node.get("inputs", {}):
            node["inputs"]["seed"] = int(time.time())  # (a new picture, not ComfyUI's cached one)
    json.dump(graph, open(workflow, "w"))
    generated = os.path.join(project, "generated")
    run = f"return await tools.comfyui.run_workflow({{workflow_path: {json.dumps(workflow)}, wait: true, timeout_seconds: 100}})"
    fetch = f"const done = await tools.comfyui.run_workflow({{workflow_path: {json.dumps(workflow)}, wait: true, timeout_seconds: 100}}); return await tools.comfyui.fetch_outputs({{prompt_id: done.prompt_id, out_dir: {json.dumps(generated)}}})"
    steps = [
        [["tool", "execute " + json.dumps({"code": "return await tools.comfyui.server_info({})"})]],
        [["tool", "execute " + json.dumps({"code": run})]],
        [["tool", "execute " + json.dumps({"code": fetch})]],
        [["say", "Made it."]],
    ]
    scripts_path = os.path.join(box["DIR"], "scripts.json")
    scripts = json.load(open(scripts_path)) if os.path.exists(scripts_path) else {}
    scripts["Make the picture."] = steps
    json.dump(scripts, open(scripts_path, "w"))
    session = api.call("POST", f"/api/session?directory={urllib.parse.quote(project)}", {})
    sid = session["data"]["id"]
    api.call("POST", f"/api/session/{sid}/prompt", {"text": "Make the picture."})
    messages = wait_rows(api, sid, "Made it.")
    if os.environ.get("LIVE_DUMP"):
        json.dump(messages, open(os.environ["LIVE_DUMP"], "w"), indent=1)
    calls = [c for m in messages["data"] for part in m.get("content") or [] if part.get("type") == "tool"
             for c in (part["state"].get("metadata") or {}).get("toolCalls", [])]
    by_tool = {c["tool"]: c for c in calls}
    check(all(c["status"] == "completed" for c in calls), "the agent's calls ran: " + ", ".join(by_tool))

    def picture(src):
        q = urllib.parse.urlencode({"src": src, "directory": project})
        status, kind, body = api.call("GET", f"/harlo/plugins/comfyui/picture?{q}", raw=True)
        return status == 200 and (kind or "").startswith("image/") and len(body) > 1000

    def pictures(view):
        out = []
        def walk(p):
            if isinstance(p, list):
                for x in p:
                    walk(x)
            elif isinstance(p, dict):
                if p.get("type") == "image":
                    out.append(p["src"])
                out.extend(i["src"] for i in p.get("images", []))
                walk(p.get("children", []))
        walk(view)
        return out

    ran = by_tool.get("comfyui.run_workflow", {}).get("view") or {}
    shown = pictures(ran.get("view"))
    check(ran.get("plugin") == "comfyui" and len(shown) == 1, f"the run's view shows its picture ({shown})")
    check(picture(shown[0]), "Harlo hands the run's picture to windows")
    saved = sorted(os.listdir(generated)) if os.path.isdir(generated) else []
    check(any(f.endswith(".png") for f in saved), f"the outputs are saved in the project: {saved}")
    fetched = pictures((by_tool.get("comfyui.fetch_outputs", {}).get("view") or {}).get("view"))
    check(len(fetched) == 1 and picture(fetched[0]), f"the saved picture shows under its call ({fetched})")

    after = panel()
    made = pictures(after)
    check(bool(made) and picture(made[0]), f"the panel shows what was made ({made[:1]})")
    freed = api.call("POST", "/harlo/plugins/comfyui/actions/free", {"directory": project})
    check("Freed" in json.dumps(freed), "Free memory frees ComfyUI's memory")


def wait_rows(api, sid, last, most=300):
    """The session's messages once its last reply is `last`."""
    end = time.time() + most
    while time.time() < end:
        got = api.call("GET", f"/api/session/{sid}/message")
        if last in json.dumps(got):
            return got
        time.sleep(2)
    raise SystemExit("FAIL the session didn't finish")


if __name__ == "__main__":
    sys.exit(main())
