---
name: comfyui
description: Make or change pictures, videos and sound with ComfyUI, through the comfyui MCP server (ComfyUI on this computer) or comfycloud (Comfy Cloud). Use when asked to generate an image, a video or audio, to run a ComfyUI workflow or template, or to set up or look after ComfyUI.
---

# Making media with ComfyUI

The ComfyUI plugin gives you one of two MCP servers, by the plugin's "Where it runs" setting:

- `comfyui`: comfy-mcp, driving the ComfyUI on this computer (or the address the setting names) through comfy-cli. Free to run, except partner models.
- `comfycloud`: Comfy Cloud's own server. Every run is billed to the person's Comfy Cloud account.

Use whichever one you have. If neither is there, say the plugin isn't set up and point to its page (Settings → Extensions → Plugins → comfyui); don't install anything yourself.

## On this computer (`comfyui`)

1. **Check first.** `server_info` once, before anything else. If ComfyUI isn't up, `launch_comfyui` starts it. If comfy-cli has no ComfyUI, tell the person to run "Install ComfyUI" (or "Use a ComfyUI you have") on the plugin's page.
2. **Pick what to run.**
   - A quick picture from words: `generate_image` (the Z-Image Turbo template). It needs the starter model; if a model is missing, say so and point to "Get the starter model" on the plugin's page, or offer `download_model` for a model the person names.
   - Anything else: `search_templates` for a template that fits (video, image editing, upscaling, audio…), `get_template` to see its parameters and whether this install can run it, then `run_template` with `params`.
   - A workflow file the person has: `run_workflow` with its path. `validate_workflow` and `workflow_deps` tell you what it's missing before you run it.
   - Check models with `search_models` before running something that names one.
3. **Don't wait on long runs.** Pass `wait: false` to `run_template`, `run_workflow` and `generate_image` for anything slower than a few seconds (always for video), then `job` with `action: "watch"` and the `prompt_id`. Watching shows the person each step's progress on the call's row. `job` with `action: "error"` says why a run failed; `get_logs` helps when ComfyUI itself crashed (often out of graphics memory: `free_memory`, then try smaller).
4. **Keep the outputs in the project.** When a run is done, `fetch_outputs` with `out_dir` set to the `generated/` folder of the session's project (an absolute path), so the files sit beside the work. Say where they are, with paths relative to the project. If `fetch_outputs` fails (it can't reach a ComfyUI on another port or computer), download each address in the job's `outputs` into `generated/` with the shell instead.

The person sees each run's pictures and videos under its call, and the ComfyUI panel shows the queue and what was made lately. Don't describe a picture you haven't looked at; `fetch_outputs` with `inline_images: true` lets you see a small copy.

## On Comfy Cloud (`comfycloud`)

1. `get_server_info` once, to see that the key works.
2. `search_templates` → `get_template_schema` → `run_template`, or `submit_workflow` for an API-format workflow. `get_prompting_guide` gives a model family's best settings.
3. `wait_for_job` (not repeated `get_job_status`), then `get_output`. It gives a short-lived signed link and a ready `curl` command: run that command in the shell as it is, with the file put in the project's `generated/` folder. Don't change the link.

## Spending

Some things cost money: partner models (`partner_generate`, and templates or workflows with partner nodes) on either server, and every run on Comfy Cloud.

- Say what will spend before you run it; on Comfy Cloud, `estimate_credits` prices partner nodes (a 0 means "not priced", not free).
- Set `confirm_spend: true` only after the person said yes to this spend in this conversation. Never to get past an error.
- When the server asks the person through a question form, let them answer it; don't ask again yourself.

## Taking care of ComfyUI

`install_node`, `update_comfyui`, `switch_comfyui_version` and `download_model` change the person's install: do them only when asked, and say what they will change first. `stop_comfyui` ends runs in progress.
