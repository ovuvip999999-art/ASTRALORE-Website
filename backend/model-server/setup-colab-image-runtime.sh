#!/usr/bin/env bash
# Build ASTRA's isolated Python 3.12 / PyTorch 2.5.1 CUDA 12.4 environment
# inside a temporary Colab T4 session. This installs runtime packages only:
# it does not download model weights, accept model terms, or start a server.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "ASTRA setup blocked: no NVIDIA GPU is visible." >&2
  exit 2
fi
nvidia-smi

python -m pip install --quiet "uv==0.8.17"
UV_BIN="$(python -c 'import os,site; print(os.path.join(site.getuserbase(),"bin"))')"
export PATH="$UV_BIN:$PATH"
uv python install 3.12.10
uv venv --clear --python 3.12.10 .venv-colab

PYTHON="$ROOT/.venv-colab/bin/python"
uv pip install --python "$PYTHON" "torch==2.5.1" --index-url https://download.pytorch.org/whl/cu124
uv pip install --python "$PYTHON" -r requirements-runtime.txt

"$PYTHON" - <<'PY'
import sys, torch, diffusers
from diffusers import StableDiffusion3Pipeline
assert sys.version_info[:2] == (3, 12), sys.version
assert torch.__version__.split("+")[0] == "2.5.1", torch.__version__
assert torch.version.cuda.startswith("12.4"), torch.version.cuda
assert diffusers.__version__ == "0.33.0", diffusers.__version__
assert torch.cuda.is_available(), "CUDA unavailable in isolated runtime"
free, total = torch.cuda.mem_get_info()
print("ASTRA isolated runtime ready")
print("Python:", sys.version.split()[0])
print("PyTorch:", torch.__version__)
print("CUDA build:", torch.version.cuda)
print("Diffusers:", diffusers.__version__)
print("GPU:", torch.cuda.get_device_name(0))
print("Free VRAM MiB:", free // 1048576)
print("Total VRAM MiB:", total // 1048576)
if free < 10 * 1024**3:
    raise SystemExit("Insufficient free VRAM: ASTRA image inference remains blocked.")
PY

echo "Setup complete. No model weights were downloaded; no image was generated."
