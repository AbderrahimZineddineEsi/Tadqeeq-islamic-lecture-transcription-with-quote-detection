"""The Kaggle run of Laya's fourth data set: two ways to train, judged on the same cards.
  base: from the public base model.   more: from the last best model (run 6, v3_mixed).
Private notebook, private data set. Everything needed later is written to /kaggle/working/out."""
import glob, json, os, shutil, subprocess, sys, time
from pathlib import Path

subprocess.run([sys.executable, "-m", "pip", "install", "-q", "laya>=0.4.12,<0.5"], check=True)
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
import torch
from huggingface_hub import snapshot_download
from laya.agent import _fix_tokenizer_config

gpus = torch.cuda.device_count(); print("gpus", gpus, [torch.cuda.get_device_name(i) for i in range(gpus)], flush=True)
DATA = next(Path(p).parent for p in glob.glob("/kaggle/input/**/plan.json", recursive=True))
RUNS = None   # a second notebook on the same data set names its own runs here
PLAN, OUT = json.loads((DATA / "plan.json").read_text()), Path("/kaggle/working/out"); OUT.mkdir(parents=True, exist_ok=True)


def checkpoint(repo, to):
    shutil.copytree(snapshot_download(repo, allow_patterns=["*.json", "*.safetensors", "tokenizer/*", "encoder/*"]), to, dirs_exist_ok=True)
    try:
        _fix_tokenizer_config(str(to))
    except Exception as e:
        print("tokenizer config left as it is:", e)
    return to


STARTS = {"base": checkpoint("convaiinnovations/laya-multilingual", Path("/kaggle/tmp/base")), "more": checkpoint("ZenoAbderrahim/laya-wahy-r6-v3_mixed", Path("/kaggle/tmp/r6"))}
EXTRA = json.dumps({"wahy_envelope": 3, "wahy_envelope_options": {"passages": True}, "wahy_questions": ["verdict"]})


def predict(model, name, gpu):
    return subprocess.Popen([sys.executable, str(DATA / "predict.py"), str(model), str(OUT / f"pred_{name}.json"), *[str(DATA / f) for f in PLAN["tests"]]],
                            env={**os.environ, "CUDA_VISIBLE_DEVICES": str(gpu)})


before = predict(STARTS["more"], "r6", 0); before.wait()
for run in RUNS or PLAN["runs"]:
    t, out = time.time(), Path("/kaggle/tmp") / run["name"]
    cmd = ["torchrun", "--standalone", f"--nproc_per_node={max(1, gpus)}", str(DATA / "train_ddp.py"), str(STARTS[run["from"]]), str(out), "--train", str(DATA / "train.jsonl"),
           "--val", str(DATA / "val.jsonl"), "--name", f"laya-wahy-r7-{run['name']}", "--questions", "verdict", "--cfg-extra", EXTRA, *run["args"].split()]
    print("$", " ".join(cmd), flush=True)
    code = subprocess.run(cmd).returncode
    print(run["name"], "exit", code, round((time.time() - t) / 60), "min", flush=True)
    if code == 0:
        shutil.copy(out / "train_log.json", OUT / f"train_log_{run['name']}.json")
        shutil.copytree(out, OUT / run["name"], ignore=shutil.ignore_patterns("checkpoint_latest"), dirs_exist_ok=True)
        predict(out, run["name"], 0).wait()
print("all done", os.listdir(OUT))
