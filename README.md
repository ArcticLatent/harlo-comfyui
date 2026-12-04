# ComfyUI for Harlo

A [Harlo](https://github.com/ArcticLatent/harlo) plugin that lets agents make pictures, videos and sound with [ComfyUI](https://github.com/Comfy-Org/ComfyUI), on your own computer or on [Comfy Cloud](https://cloud.comfy.org).

- Agents run ComfyUI's templates and workflows, watch their progress, and save what they make in the project's `generated/` folder. A skill tells them how.
- What a run made shows under its call in the session: pictures, and videos you can play. It shows on the iPhone app too.
- The **ComfyUI** panel beside sessions shows whether ComfyUI is running, the graphics card and its memory, the job in progress, and what was made lately. Its buttons stop the job, clear the queue and free the graphics memory. Picking a job names it in your message.
- The plugin's page sets everything up: comfy-cli, ComfyUI itself, a starter model, and starting and stopping ComfyUI.

It needs Harlo 2.2.0 or newer. [The plugin's page on harlo.run](https://harlo.run/plugins/comfyui) shows each step, with what to ask and what it looks like.

## Adding it

In Harlo, open Settings → Plugins, type `https://github.com/ArcticLatent/harlo-comfyui` and press Add. Read what it asks for (below), then allow it.

### On this computer

On the plugin's page, under "What it needs on the server's computer", run in order:

1. **Set up comfy-cli.** Makes a Python environment in the plugin's own folder and installs [comfy-cli](https://github.com/Comfy-Org/comfy-cli) and [comfy-mcp](https://github.com/Comfy-Org/comfy-mcp) from PyPI. It turns comfy-cli's usage reports off. Run it again to update them.
2. **Install ComfyUI** in `~/comfy/ComfyUI`, choosing your graphics card (several GB), or **Use a ComfyUI you have** by its folder.
3. **Get the starter model**: Z-Image Turbo, about 21 GB, which agents make pictures with when no other model is asked for. Agents can download others when you ask.
4. **Start ComfyUI.** It runs in the background, also after Harlo closes, until **Stop ComfyUI**.

The setup needs Python 3.10 or newer. ComfyUI listens at `http://127.0.0.1:8188` unless you change "ComfyUI's address". Agents can use a ComfyUI on another computer at its address; the panel shows a ComfyUI on this computer only (port 8188 or 8000). Models agents download go into the ComfyUI set up on this computer (the one Install ComfyUI or Use a ComfyUI you have chose), so for a ComfyUI on another computer, download them there.

### On Comfy Cloud

Set "Where it runs" to Comfy Cloud and fill in a Comfy API key from [platform.comfy.org](https://platform.comfy.org/profile/api-keys). Runs need a Comfy Cloud subscription and are billed to that account.

## What it asks for, and why

| It asks for | Why |
|---|---|
| Starting `comfy-mcp` from its folder, with the address and your API key in its environment | The MCP server agents use for ComfyUI on this computer. Only while "Where it runs" is "This computer". |
| Reaching `https://cloud.comfy.org/mcp` with your API key | Comfy Cloud's MCP server. Only while it's "Comfy Cloud". |
| Running `python3`, comfy-cli and comfy-mcp to read their versions | The page says whether they're installed. |
| Its setup tasks: `python3 -m venv`, `pip install`, `comfy install`, `comfy set-default`, `comfy model download` (through `setup/starter_models.py`), `comfy launch`, `comfy stop`, `comfy tracking disable` | Each runs only when you press its button, and shows what it prints. |
| Its code reaching `127.0.0.1` and `localhost` on ports 8188 and 8000 | The panel reads ComfyUI's state and outputs, and its buttons ask ComfyUI to stop a job, clear its queue or free memory. |
| Its code reaching `huggingface.co` | When an agent asks to download a model from Hugging Face, the card asking you says how big the file is. Only the file's size is asked for (a `HEAD` request), never the file. Nothing else on the network. |
| Its code calling comfy-mcp's `download` tool, without asking | The panel shows how far each download an agent started has got, and its Stop button cancels one. That tool only checks on, waits for or stops a download; it never starts one. |

Agents are told to download a model only when you ask, and to say first what it will change. To have Harlo ask before each download as well, turn on **Ask before each model download** on the plugin's page, or add this rule to the `permissions` list in `harlo.jsonc`: `{ "action": "comfyui_download_model", "resource": "*", "effect": "ask" }`. The card then names the file, the ComfyUI folder it goes into, its size when Hugging Face says, and where it comes from, apart from the rule that asks. Allow once lets that one download run; when an agent's script downloads several files, Allow for this script lets the rest of its downloads run without asking, until that script ends. Without either, Harlo's default rules let a download run without asking. While a download runs, the panel shows how far it got, with a button to stop it.

Paid things are never run without your yes: partner models and Comfy Cloud runs are confirmed with you first, and comfy-mcp refuses to spend without it.

comfy-mcp is licensed under the AGPL-3.0. This plugin doesn't include it: its setup task installs it from PyPI on your computer.

## Working on it

```sh
node --test test/
```

The tests run `plugin.js` with a stand-in for Harlo and canned ComfyUI answers. `harlo.d.ts` gives editors the types of what the code can use.

## Licence

MIT.
