"""Downloads the starter model's files into comfy-cli's default ComfyUI.

Run by the plugin's "Get the starter model" task, with the path of
comfy-cli. Each file goes through `comfy model download`; one that is
already there is kept, so the task can be run again after a failure.
"""

import json
import os
import subprocess
import sys

BASE = "https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files"

# (folder under models/, file), smallest first.
FILES = [
    ("vae", "ae.safetensors"),
    ("text_encoders", "qwen_3_4b.safetensors"),
    ("diffusion_models", "z_image_turbo_bf16.safetensors"),
]


def workspace(comfy):
    """The ComfyUI folder comfy-cli uses now."""
    said = subprocess.run(
        [comfy, "--skip-prompt", "which"], capture_output=True, text=True, check=False
    ).stdout
    try:
        envelope = json.loads(said)
        data = envelope.get("data") or {}
        path = data.get("workspace_path") if data.get("exists") else None
    except ValueError:
        path = None
    return path


def main():
    comfy = sys.argv[1] if len(sys.argv) > 1 else "comfy"
    folder = workspace(comfy)
    if not folder or not os.path.isdir(folder):
        print("comfy-cli has no ComfyUI to put the model in: run Install ComfyUI or Use a ComfyUI you have first.")
        return 1
    print(f"ComfyUI: {folder}", flush=True)
    for kind, name in FILES:
        target = os.path.join(folder, "models", kind, name)
        if os.path.exists(target):
            print(f"{kind}/{name} is there already.", flush=True)
            continue
        print(f"Getting {kind}/{name}…", flush=True)
        done = subprocess.run(
            [
                comfy, "--skip-prompt", "--workspace", folder, "model", "download",
                "--url", f"{BASE}/{kind}/{name}",
                "--relative-path", f"models/{kind}",
            ],
            check=False,
        )
        if done.returncode != 0:
            print(f"Couldn't get {name}.")
            return done.returncode
    print("The starter model is there.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
