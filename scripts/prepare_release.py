"""Verify the tested main revision and optionally export only the Vercel inputs."""
import argparse
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile


ROOT = Path(__file__).resolve().parents[1]
REPO = "flezig/aviatour"
INPUTS = ("web", "backend/app", "pyproject.toml", "vercel.json", ".vercelignore")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def github(path):
    return json.loads(subprocess.check_output(
        ["gh", "api", "--hostname", "github.com", f"repos/{REPO}/{path}"], cwd=ROOT
    ))


def verify(required):
    if git("status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("Есть локальные изменения. Для выпуска откройте чистую рабочую папку.")
    sha = git("rev-parse", "HEAD").decode().strip()
    for ref in required:
        commit = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()
        if git("merge-base", sha, commit).decode().strip() != commit:
            raise ValueError(f"В выпуск не входит {ref}.")
    if github("branches/main")["commit"]["sha"] != sha:
        raise ValueError("На GitHub другая версия main. Обновите ветку и проверьте её заново.")
    runs = github("actions/workflows/web-checks.yml/runs?"
                  f"branch=main&event=push&head_sha={sha}&per_page=1")["workflow_runs"]
    if not runs or runs[0]["head_sha"] != sha or runs[0]["conclusion"] != "success":
        raise ValueError(f"Нет успешной проверки Web checks для main {sha}.")
    return sha


def export(sha, folder):
    # Read the verified Git objects, never the working tree or ignored files.
    archive = git("archive", "--format=tar", sha, "--", *INPUTS)
    with tarfile.open(fileobj=io.BytesIO(archive)) as files:
        for item in files:
            path = Path(item.name)
            if (not (item.isdir() or item.isfile()) or "private" in path.parts
                    or path.name.startswith(".env") or path.name.endswith((".env", ".db", ".pyc"))
                    or ".sqlite" in path.name):
                raise ValueError(f"Проверьте содержимое выпуска — {item.name}")
        folder.mkdir(mode=0o700)
        try:
            files.extractall(folder, filter="data")
        except Exception:
            shutil.rmtree(folder)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require", action="append", default=[], metavar="COMMIT",
                        help="проверить, что коммит участника входит в main")
    parser.add_argument("--output", type=Path, help="новая папка для Vercel вне репозитория")
    args = parser.parse_args()
    try:
        sha = verify(args.require)
        if args.output:
            if args.output.resolve().is_relative_to(ROOT):
                raise ValueError("Выберите новую папку за пределами репозитория.")
            export(sha, args.output)
    except (ValueError, OSError, subprocess.CalledProcessError, tarfile.TarError) as error:
        parser.exit(1, f"Выпуск остановлен. {error}\n")
    print(sha)


if __name__ == "__main__":
    main()
