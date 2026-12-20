"""Build the tracked extension and submit changed packages on schedule or by explicit version."""
import io
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
import zipfile

ITEM = "bheibjhmgmlhalbjhkampgnlbkkhdlgb"
PUBLISHER = "16974d4f-9520-40c0-8c9c-2ef496f92fc5"
RESOURCE = f"v2/publishers/{PUBLISHER}/items/{ITEM}"
TAG = "cws-submitted/"


def git(*args):
    return subprocess.check_output(["git", *args])


def version(value):
    if not re.fullmatch(r"(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,3}", value):
        raise ValueError("Invalid Chrome version")
    parts = tuple(map(int, value.split(".")))
    if max(parts) > 65535 or not max(parts):
        raise ValueError("Invalid Chrome version")
    return parts + (0,) * (4 - len(parts))


def next_version(source, previous):
    if version(source) > version(previous):
        return source
    parts = list(map(int, previous.split(".")))
    parts[-1] += 1
    result = ".".join(map(str, parts))
    version(result)
    return result


def sources(ref):
    paths = git("ls-tree", "-rz", "--name-only", ref, "extension/").decode().split("\0")
    files = {}
    for path in filter(None, paths):
        name = path.removeprefix("extension/")
        if not name.endswith((".js", ".html", ".css", ".png", ".json")):
            raise ValueError(f"Unexpected package file: {name}")
        files[name] = git("show", f"{ref}:{path}")
    return files


def package(files, release, client_id):
    if not re.fullmatch(r"397087022498-[a-z0-9]+\.apps\.googleusercontent\.com", client_id):
        raise ValueError("Missing or invalid store OAuth client ID")
    manifest = json.loads(files["manifest.json"])
    manifest["version"] = release
    manifest["oauth2"]["client_id"] = client_id
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        for name, content in sorted(files.items()):
            if name == "manifest.json":
                content = json.dumps(manifest, ensure_ascii=False).encode()
            archive.writestr(zipfile.ZipInfo(name), content, zipfile.ZIP_DEFLATED)
    return data.getvalue()


def api(method, body=None):
    path = ("upload/" if method == "upload" else "") + RESOURCE + ":" + method
    headers = {"Authorization": "Bearer " + os.environ["STORE_TOKEN"]}
    if body is not None:
        headers["Content-Type"] = "application/zip" if method == "upload" else "application/json"
    req = urllib.request.Request("https://chromewebstore.googleapis.com/" + path, body, headers)
    try:
        with urllib.request.urlopen(req, timeout=90) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{method}: {error.code} {error.read().decode()[:500]}") from error


def revisions(status):
    for key in ("publishedItemRevisionStatus", "submittedItemRevisionStatus"):
        revision = status.get(key) or {}
        for channel in revision.get("distributionChannels", []):
            if channel.get("crxVersion"):
                yield channel["crxVersion"], revision.get("state")


def submit(payload, release):
    upload = api("upload", payload)
    state = upload["uploadState"]
    if upload.get("crxVersion") and upload["crxVersion"] != release:
        raise RuntimeError("Store returned an unexpected version")
    for _ in range(30):
        if state != "IN_PROGRESS":
            break
        time.sleep(10)
        state = api("fetchStatus").get("lastAsyncUploadState")
    if state != "SUCCEEDED":
        raise RuntimeError(f"Upload did not succeed: {state}")
    response = api("publish", b'{"publishType":"DEFAULT_PUBLISH","blockOnWarnings":true}')
    if response.get("state") not in ("PENDING_REVIEW", "PUBLISHED"):
        raise RuntimeError(f"Unexpected submission state: {response.get('state')}")
    print(f"Submitted {release}: {response['state']}")


def main():
    tags = git("tag", "--list", TAG + "*").decode().splitlines()
    baseline = max(tags, key=lambda tag: version(tag[len(TAG):]))
    previous = baseline[len(TAG):]
    status = api("fetchStatus")
    if status.get("itemId") != ITEM or status.get("takenDown") or status.get("warned"):
        raise RuntimeError("Check the Chrome Web Store item before publishing")
    live = list(revisions(status))
    print("Store revisions:", live, "Last recorded submission:", previous)
    files = sources("HEAD")
    release = next_version(json.loads(files["manifest.json"])["version"], previous)
    payload = package(files, release, os.environ["CLIENT_ID"].strip())
    print("Validated ZIP:", len(files), "files,", len(payload), "bytes")
    if files == sources("refs/tags/" + baseline):
        print("No changes in extension/. Nothing to submit.")
        return
    event = os.environ["GITHUB_EVENT_NAME"]
    requested = os.environ.get("SUBMIT_VERSION", "").strip()
    if event == "workflow_dispatch" and requested and requested != release:
        raise RuntimeError("Requested version does not match candidate " + release)
    if event != "schedule" and not (event == "workflow_dispatch" and requested):
        print("Manual check only. Candidate version:", release)
        return
    if status.get("submittedItemRevisionStatus", {}).get("state") in ("PENDING_REVIEW", "STAGED"):
        print("Previous version still in review or staged. Retry next Saturday.")
        return
    if not live or max(version(v) for v, _ in live) != version(previous):
        raise RuntimeError("Store and submission tags differ. Reconcile before uploading.")
    if status.get("lastAsyncUploadState") == "IN_PROGRESS":
        raise RuntimeError("An upload is already in progress")
    submit(payload, release)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print("version=" + release, file=output)


if __name__ == "__main__":
    main()
