"""Judges the engine's practice findings with several Laya models at once (private notebook).
The models are the outputs of the training notebooks (attached), and today's published one."""
import glob, os, subprocess, sys
from pathlib import Path

subprocess.run([sys.executable, "-m", "pip", "install", "-q", "laya>=0.4.12,<0.5"], check=True)
from huggingface_hub import snapshot_download
from laya.agent import _fix_tokenizer_config
import torch

ROWS = glob.glob("/kaggle/input/**/practice.jsonl", recursive=True)[0]
r6 = snapshot_download("ZenoAbderrahim/laya-wahy-r6-v3_mixed", allow_patterns=["*.json", "*.safetensors", "tokenizer/*", "encoder/*"], local_dir="/kaggle/tmp/r6")
try:
    _fix_tokenizer_config(r6)
except Exception as e:
    print("tokenizer config left as it is:", e)
models = {"r6": r6}
for log in glob.glob("/kaggle/input/**/out/*/train_log.json", recursive=True):
    models[Path(log).parent.name] = str(Path(log).parent)
for cfg in glob.glob("/kaggle/input/**/laya-v4-chosen/**/rl_agent_config.json", recursive=True):   # the model the app uses now
    models[Path(cfg).parent.name] = str(Path(cfg).parent)
print(models, flush=True)
waiting, running, gpus = list(models.items()), {}, torch.cuda.device_count()
while waiting or running:   # one model on each card
    for g in range(gpus):
        if g in running and running[g].poll() is not None:
            print("card", g, "exit", running.pop(g).returncode, flush=True)
        if g not in running and waiting:
            name, path = waiting.pop(0)
            running[g] = subprocess.Popen([sys.executable, str(Path(ROWS).parent / "predict.py"), path, f"/kaggle/working/practice_{name}.json", ROWS],
                                          env={**os.environ, "CUDA_VISIBLE_DEVICES": str(g)})
    for p in list(running.values()):
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
print(os.listdir("/kaggle/working"))
