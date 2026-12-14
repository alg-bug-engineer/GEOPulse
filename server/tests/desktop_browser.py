"""Offline Q3 browser exercise. Run with the server environment and a cached Playwright CLI.

    server/.venv/bin/python -B server/tests/desktop_browser.py

Set PWCLI to a playwright-cli executable if not on PATH. Only generated screenshots
and print samples leave the temporary directory. No real credentials or traffic.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
from threading import Thread
import time
from zipfile import ZipFile

import httpx
import uvicorn

SERVER = Path(__file__).resolve().parents[1]
OUTPUT = SERVER.parent / "output" / "playwright" / "desktop-v1.5.0-q3"
sys.path.insert(0, str(SERVER))
API = "/api/v1"
START = 1793757600  # synthetic November 2026 period
END = START + 21 * 86400
PUBLICATION = {"url": "https://example.org/shared-boards", "publishedAt": START + 7 * 86400}
QUESTIONS = [
    "如何管理跨部门的项目看板？", "有哪些适合小型团队的项目工具？", "如何安排异步协作？",
    "云帆协作可以管理哪些任务？", "云帆协作是否支持共享？",
]


def seed(client):
    ticket = client.post(API + "/devices/bindings", json={"deviceName": "Synthetic desktop"}).raise_for_status().json()
    device = client.post(API + "/devices/exchange", json=dict(id=ticket["id"], secret=ticket["secret"])).raise_for_status().json()
    original = client.headers["Authorization"]
    client.headers["Authorization"] = "Bearer " + device["token"]
    brand = dict(name="CloudSail", aliases=["云帆协作"], ownedDomains=["example.org"], competitors=[])
    response = client.post(API + "/projects/bind", json=dict(localProjectId="browser-demo", **brand,
                           includeSearch=True, includeAnswers=True, includeCitations=True, includePublications=True))
    binding = response.raise_for_status().json()
    for run, start in (("baseline", START), ("followup", END)):
        after = run == "followup"
        records = []
        for i in range(10):
            cited = i in ((0, 1, 3) if after else (0,))
            retrieved = i in ((2,) if after else (1, 2))
            status = "timeout" if i == (9 if after else 8) else "success"
            answer = ("云帆协作支持跨部门共享看板。 CloudSail supports shared task boards."
                      if i not in (2, 5, 6) else "建议定期回顾任务进度。")
            records.append(dict(
                recordId=f"s-{i}", taskSlot=i % 5, sampleIndex=1, promptId="q" + str(i % 5),
                promptText=QUESTIONS[i % 5], platformKey="Doubao" if i < 5 else "DeepSeek",
                status=status, capturedAt=start + i * 30, humanAudited=i < 4, needsReview=i >= 4,
                recommended=i < 2, misidentified=i == 4,
                answerMarkdown=answer + " UNSELECTED_ANSWER" if status == "success" else "",
                citations=([dict(url=PUBLICATION["url"], title="CloudSail · Shared boards" if cited else "SEARCH_ONLY",
                                 citeType="cited" if cited else "retrieved_only")] if cited or retrieved else []),
            ))
        data = json.dumps(records, ensure_ascii=False)
        digest = hashlib.sha256(data.encode()).hexdigest()
        common = dict(schemaVersion=1, bindingId=binding["bindingId"], bindingVersion=binding["bindingVersion"],
                      revision=1, baseVersion=0, chunkCount=1)
        path = API + "/runs/" + run
        client.put(path + "/chunks/0", json=dict(common, digest=digest, data=data)).raise_for_status()
        hits = [dict(engine="baidu", at=start + 10, urls=[PUBLICATION["url"]] if after else []),
                dict(engine="baidu", at=start + 120, urls=[])]
        if after:
            hits.append(dict(engine="baidu", at=START, urls=[PUBLICATION["url"]]))
        commit = dict(common, chunkDigests=[digest], plannedSteps=10, startedAt=start, completedAt=start + 600,
                      promptVersion="team-2026-11", brandVersion="brand-v3", conditions="PRIVATE_SETTINGS",
                      searches=hits, publications=[PUBLICATION] if after else [], brand=brand)
        client.post(path + "/commit", json=commit).raise_for_status()
    client.headers["Authorization"] = original
    old = dict(id="chrome-only", brand="Chrome sample", dateLabel="11-01", records=[
        dict(platform="Chrome", prompt="Example?", answer="Only an old snapshot", promptIndex=1)])
    client.post("/api/sync/snapshot", json=old).raise_for_status()


def run_browser(directory, base, token):
    cli = (os.getenv("PWCLI") or shutil.which("playwright-cli")
           or str(Path.home() / ".codex" / "skills" / "playwright" / "scripts" / "playwright_cli.sh"))
    args = [cli] if Path(cli).exists() else ["npx", "--offline", "--package", "@playwright/cli", "playwright-cli"]
    session = "q3" + secrets.token_hex(4)

    def call(*commands):
        output = subprocess.run([*args, "-s=" + session, *commands], cwd=directory, text=True,
                                env=dict(os.environ, npm_config_offline="true"), timeout=120,
                                capture_output=True, check=False)
        result = output.stdout + output.stderr
        if output.returncode or "### Error" in result:
            raise RuntimeError(result[:3000])
        return result

    script = (SERVER / "tests" / "desktop_browser.js").read_text()
    with ZipFile(SERVER / "downloads" / "brandcitelab-chrome.zip") as archive:
        files = {name: archive.read(name).decode() for name in ("background.js", "cloud.js", "model.js")}
        files["version"] = json.loads(archive.read("manifest.json"))["version"]
    script = script.replace("__CHROME_TEST__", (SERVER / "tests" / "chrome_bridge.js").read_text())
    script = script.replace("__BOOTSTRAP__", json.dumps(dict(base=base, token=token, files=files)))
    (directory / "flow.js").write_text(script)
    try:
        call("open", "about:blank", "--browser=" + os.getenv("PW_BROWSER", "chrome"))
        call("snapshot")
        result = call("run-code", "--filename=flow.js")
        if "Q3_BROWSER_PASSED" not in result:
            raise RuntimeError(result[:3000])
        print(result.split("### Ran Playwright")[0].strip())
    finally:
        call("close")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for artifact in directory.glob("sample-*"):
        shutil.copyfile(artifact, OUTPUT / artifact.name)
    print(f"Q3_BROWSER_PASSED · {OUTPUT}")


def main():
    with tempfile.TemporaryDirectory(prefix="bcl-q3-") as tmp, socket.socket() as sock:
        directory = Path(tmp)
        os.environ.update(BCL_DB_PATH=tmp + "/main.db", BCL_ANALYTICS_DB_PATH=tmp + "/analytics.db",
                          BCL_SECRET_DIR=tmp + "/keys", BCL_PAUSE_WRITES="0", BCL_PAUSE_SHARING="0",
                          BCL_PILOT_ONLY="0", BCL_PAUSE_HOSTED="0", BCL_PAUSE_PUBLIC_READS="0")
        import app
        import db

        async def synthetic_model(instruction, payload):
            return {"model": "synthetic", "value": {"entities": [
                dict(name="CloudSail", label="推荐", quote="推荐 CloudSail。", reason="示例")], "actions": []}}

        app.call_cloud_llm = synthetic_model
        sock.bind(("127.0.0.1", 0))
        base = "http://127.0.0.1:" + str(sock.getsockname()[1])
        server = uvicorn.Server(uvicorn.Config(app.app, access_log=False, log_level="warning"))
        thread = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 10
            while not server.started:
                if not thread.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("Local service did not start")
                time.sleep(0.05)
            token, now = secrets.token_urlsafe(32), int(time.time())
            with db.get_conn() as conn:
                conn.execute("""INSERT INTO users(id,email,plan,created_at,plan_expires_at)
                    VALUES(1,'demo@example.org','pro',?,?)""", (now, now + 3600))
                conn.execute("INSERT INTO sessions VALUES(?,1,?,?)", (token, now, now + 3600))
            with httpx.Client(base_url=base, trust_env=False, headers={"Authorization": "Bearer " + token}) as client:
                seed(client)
                original = client.get(API + "/runs/followup").raise_for_status().json()
            run_browser(directory, base, token)
            with httpx.Client(base_url=base, trust_env=False, headers={"Authorization": "Bearer " + token}) as client:
                assert original == client.get(API + "/runs/followup").raise_for_status().json()
            with db.get_conn() as conn:
                assert conn.execute("SELECT count(*) FROM snapshots WHERE id='followup'").fetchone()[0] == 1
                assert conn.execute("SELECT count(*) FROM analysis_requests WHERE state='settled'").fetchone()[0] == 1
                assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 4
        finally:
            server.should_exit = True
            thread.join(5)


if __name__ == "__main__":
    main()
