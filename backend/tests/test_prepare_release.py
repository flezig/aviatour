"""Use a disposable local repository and a stub of GitHub. Never deploy from tests."""
import importlib.util
from pathlib import Path
import subprocess

import pytest


script = Path(__file__).resolve().parents[2] / "scripts" / "prepare_release.py"
spec = importlib.util.spec_from_file_location("prepare_release", script)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


@pytest.fixture
def repo(tmp_path, monkeypatch):
    root = tmp_path / "checkout"
    root.mkdir()
    monkeypatch.setattr(release, "ROOT", root)
    git = release.git
    git("init", "--quiet", "-b", "main")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@example.org")
    git("config", "commit.gpgsign", "false")
    for path in ["web/index.html", "backend/app/main.py", "pyproject.toml", "vercel.json",
                 ".vercelignore", "backend/fare_history/archive.py", ".gitignore"]:
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(".env\n*.sqlite3\n")
    git("add", ".")
    git("commit", "-qm", "base")
    git("commit", "--allow-empty", "-qm", "feature")
    head = git("rev-parse", "HEAD").decode().strip()
    data = {"sha": head, "runs": [{"head_sha": head, "conclusion": "success"}]}

    def api(path):
        if path == "branches/main":
            return {"commit": {"sha": data["sha"]}}
        assert path == f"actions/workflows/web-checks.yml/runs?branch=main&event=push&head_sha={head}&per_page=1"
        return {"workflow_runs": data["runs"]}

    monkeypatch.setattr(release, "github", api)
    return data


def test_clean_export_keeps_other_files_and_private_data_out(repo, tmp_path):
    (release.ROOT / "web/.env").write_text("ignored")
    (release.ROOT / "backend/app/history.sqlite3").write_text("ignored")
    sha = release.verify(["HEAD^", "HEAD"])
    assert sha == repo["sha"]
    output = tmp_path / "stage"
    release.export(sha, output)
    assert {str(p.relative_to(output)) for p in output.rglob("*") if p.is_file()} == {
        "web/index.html", "backend/app/main.py", "vercel.json", ".vercelignore", "pyproject.toml"}
    with pytest.raises(FileExistsError):
        release.export(sha, output)


def test_rejects_uncommitted_work_and_outdated_main(repo):
    path = release.ROOT / "web/untracked"
    path.write_text("pending")
    with pytest.raises(ValueError, match="локальные изменения"):
        release.verify([])
    path.unlink()
    repo["sha"] = "0" * 40
    with pytest.raises(ValueError, match="версия main"):
        release.verify([])


def test_rejects_missing_commit_and_unsuccessful_or_unrelated_checks(repo):
    other = release.git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "other").decode().strip()
    with pytest.raises(ValueError, match="не входит"):
        release.verify([other])
    for runs in [[], [{"head_sha": other, "conclusion": "success"}],
                 [{"head_sha": repo["sha"], "conclusion": "failure"}],
                 [{"head_sha": repo["sha"], "conclusion": None}]]:
        repo["runs"] = runs
        with pytest.raises(ValueError, match="Web checks"):
            release.verify([])


def test_rejects_tracked_database(repo, tmp_path):
    (release.ROOT / "web/history.sqlite3").write_text("fixture")
    release.git("add", "-f", "web/history.sqlite3")
    release.git("commit", "-qm", "unexpected db")
    output = tmp_path / "stage"
    with pytest.raises(ValueError, match="history.sqlite3"):
        release.export("HEAD", output)
    assert not output.exists()
