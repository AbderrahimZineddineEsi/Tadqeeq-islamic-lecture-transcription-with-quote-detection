"""run.sh keeps the optional parts (local Laya, local Whisper) that are installed: scripts/wanted_extras.sh."""

import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def wanted(venv: Path, asked: str | None = None) -> list[str]:
    env = {k: v for k, v in os.environ.items() if k != "WAHY_EXTRAS"} | ({} if asked is None else {"WAHY_EXTRAS": asked})
    done = subprocess.run([ROOT / "scripts" / "wanted_extras.sh", venv], env=env, capture_output=True, text=True, check=True)
    return done.stdout.split()


def install(venv: Path, package: str) -> None:
    folder = venv / "lib" / "python3.12" / "site-packages" / package
    folder.mkdir(parents=True)
    (folder / "__init__.py").touch()


@pytest.mark.parametrize(("there", "asked", "expected"), [
    ([], None, []),                                                  # a plain install stays small
    ([], "laya", ["laya"]),
    (["laya"], None, ["laya"]),                                      # asked for once is enough
    (["laya"], "laya", ["laya"]),
    (["laya"], "local-asr", ["laya", "local-asr"]),                  # one does not push the other out
    (["laya", "faster_whisper"], "", ["laya", "local-asr"]),
    (["laya", "faster_whisper"], "none", []),
])
def test_what_is_installed_stays(tmp_path, there, asked, expected):
    for package in there:
        install(tmp_path, package)
    assert wanted(tmp_path, asked) == expected


def test_run_sh_uses_it():
    assert "scripts/wanted_extras.sh" in (ROOT / "run.sh").read_text(encoding="utf-8")
