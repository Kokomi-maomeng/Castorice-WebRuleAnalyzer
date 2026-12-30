"""Read-only checks for a four-package release. Never creates a tag or uploads."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REPO = "Kokomi-maomeng/Castorice-WebRuleAnalyzer"
TARGETS = {
    "windows-amd64.zip": ("windows/amd64", "Castorice-WebRuleAnalyzer.exe"),
    "linux-amd64.tar.gz": ("linux/amd64", "castorice"),
    "docker-amd64.tar.gz": ("linux/amd64", "castorice"),
    "macos-arm64.tar.gz": ("darwin/arm64", "castorice"),
}


def run(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True, encoding="utf-8").strip()


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_package(path, exe):
    files = {}
    required = {"BUILD-INFO.json", "SHA256SUMS.txt", exe}
    name = path.name.removesuffix(".tar.gz").removesuffix(".zip")
    seen = set()

    def add(key, get):
        file = PurePosixPath(key.replace(chr(92), "/"))
        require(file.parts and file.parts[0] == name and ".." not in file.parts, f"Unexpected path in {name}")
        require(file not in seen, f"Duplicate member in {name}")
        seen.add(file)
        require(not {"data", "exports", ".git", ".runtime"}.intersection(file.parts), f"Runtime files in {name}")
        if len(file.parts) == 2 and file.name in required:
            files[file.name] = get()

    if path.suffix == ".zip":
        with zipfile.ZipFile(path) as archive:
            for item in archive.infolist():
                if not item.is_dir():
                    add(item.filename, lambda: archive.read(item))
    else:
        with tarfile.open(path, "r:gz") as archive:
            for item in archive:
                if item.isdir():
                    continue
                require(item.isfile(), f"Nonregular member in {name}")
                if item.name == f"{name}/{exe}":
                    require(item.mode & 0o111, f"Missing executable bit in {name}")
                add(item.name, lambda: archive.extractfile(item).read())
    require(required == set(files), f"Missing build data in {name}")
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--preview", action="store_true", help="Explicitly allow a local unsigned or dirty preview")
    mode.add_argument("--published", action="store_true", help="Also require immutable release and GitHub attestations")
    args = parser.parse_args()
    version = (ROOT / "VERSION").read_text().strip()
    tag = "v" + version.removesuffix(".0")
    directory = args.directory.resolve()
    prefix = f"Castorice-WebRuleAnalyzer-{tag}-"
    head = run("git", "rev-parse", "HEAD")
    expected = {"version": version, "source_revision": head, "source_tree": run("git", "rev-parse", "HEAD^{tree}"),
                "go_sum_sha256": digest((ROOT / "backend/go.sum").read_bytes()),
                "npm_lock_sha256": digest((ROOT / "frontend/package-lock.json").read_bytes())}
    run("node", "scripts/sync-version.mjs", "--check-preview" if args.preview else "--check")
    if not args.preview:
        require(not run("git", "status", "--porcelain"), "Formal release requires a clean working tree")
        require(run("git", "rev-parse", f"refs/tags/{tag}^{{commit}}") == head, "Tag and HEAD differ")
        # Use a trusted checkout of the protected branch for this keyring.
        keyring = (ROOT / ".github/release-signers").as_posix()
        run("git", "-c", f"gpg.ssh.allowedSignersFile={keyring}", "verify-tag", tag)
        require(run("git", "cat-file", "tag", tag).splitlines()[2] == f"tag {tag}", "Wrong signed tag name")
    packages = {prefix + target for target in TARGETS}
    assets = packages | {p + ".sha256" for p in packages}
    actual = {p.name for p in directory.glob(prefix + "*") if p.is_file() and p.name.endswith((".tar.gz", ".zip", ".sha256"))}
    require(actual == assets, "Package set differs: " + str(sorted(assets ^ actual)))
    linux = set()
    for name, (target, exe) in TARGETS.items():
        path = directory / (prefix + name)
        package_hash = digest(path.read_bytes())
        require(Path(str(path)+".sha256").read_text().split() == [package_hash, path.name], f"Bad checksum for {name}")
        files = read_package(path, exe)
        info = json.loads(files["BUILD-INFO.json"])
        exe_hash = digest(files[exe])
        require(files["SHA256SUMS.txt"].decode().split() == [exe_hash, exe], f"Bad executable digest for {name}")
        for key, value in dict(expected, target=target, executable=exe, executable_sha256=exe_hash).items():
            require(info.get(key) == value, f"{name}: inconsistent {key}")
        require(all(info.get(k) for k in ("go", "node", "npm")), f"Missing toolchain in {name}")
        require(args.preview or info.get("source_dirty") is False, f"Unclean source in {name}")
        if target == "linux/amd64":
            linux.add(exe_hash)
        print(path.name, package_hash, "source_dirty", info["source_dirty"])
    require(len(linux) == 1, "Docker and Linux binaries differ")
    if args.published:
        data = json.loads(run("gh", "api", f"repos/{REPO}/releases/tags/{tag}"))
        require(data.get("immutable") is True and not data["draft"], "Release is mutable or unpublished")
        require(len(data["assets"]) == len(assets) and {a["name"] for a in data["assets"]} == assets, "Remote asset set differs")
        run("gh", "release", "verify", tag, "--repo", REPO)
        for name in sorted(assets):
            run("gh", "release", "verify-asset", tag, str(directory / name), "--repo", REPO)
    print("PREVIEW ONLY" if args.preview else "PUBLISHED" if args.published else "SIGNED TAG", head)


if __name__ == "__main__":
    main()
