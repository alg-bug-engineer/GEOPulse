const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const site = "https://brandcitelab.com";
const versionURL = site + "/api/extension/version";
const downloadURL = site + "/downloads/brandcitelab-chrome.zip";

async function main() {
  const extension = path.resolve(__dirname, "../legacy/extension-4");
  const browser = await chromium.launchPersistentContext("", {
    executablePath: process.env.TEST_CHROME || chromium.executablePath(),
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension, "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent("serviceworker");
    const url = new URL("sidepanel.html", worker.url()).href;
    const installed = await worker.evaluate(() => chrome.runtime.getManifest().version);
    const newer = (Number(installed.split(".")[0]) + 1) + ".0.1";
    let reply = { json: { version: installed } };
    const checks = [], downloads = [], errors = [];
    await browser.route("https://**/*", route => {
      const request = route.request();
      if (request.url() === versionURL) {
        checks.push(request);
        return reply ? route.fulfill(reply) : route.abort();
      }
      if (request.url() === downloadURL) {
        downloads.push(request);
        return route.fulfill({
          contentType: "application/zip", body: "sample",
          headers: { "Content-Disposition": 'attachment; filename="brandcitelab-chrome.zip"' }
        });
      }
      return route.abort();
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", err => errors.push(err.message));
    await page.setViewportSize({ width: 320, height: 760 });
    const notice = page.locator("#extension-update");
    async function openPanel(result, show) {
      const previous = checks.length;
      reply = result;
      await page.goto(url, { waitUntil: "networkidle" });
      assert.equal(checks.length, previous + 1);
      assert.equal(await notice.isVisible(), show);
      assert.equal(await page.locator("#ext-version").innerText(), "v" + installed);
      assert.ok(await page.locator("#brand").isEditable());
    }

    await openPanel(reply, false);
    const comparisons = await page.evaluate(() => [
      isNewerExtensionVersion("4.8.10", "4.8.9"),
      isNewerExtensionVersion("4.10", "4.9.99"),
      isNewerExtensionVersion("4.8.9.1", "4.8.9"),
      isNewerExtensionVersion("4.8.9", "4.8.9.0"),
      isNewerExtensionVersion("4.8.9", "4.8.10"),
      isNewerExtensionVersion("5.0-beta", "4.8.9"),
      isNewerExtensionVersion("65536", "4.8.9")
    ]);
    assert.deepEqual(comparisons, [true, true, true, false, false, false, false]);
    for (const response of [
      { json: { version: "1.0" } }, { json: { version: "99.<invalid>" } },
      { body: "not JSON" }, { status: 503, json: { version: newer } }, null
    ]) await openPanel(response, false);

    const available = { json: { version: newer, downloadUrl: "https://example.invalid/other.zip" } };
    // A signed-in workspace must not attach its credentials to this public request.
    await worker.evaluate(() => chrome.storage.local.set({ bclCloudToken: "test-token" }));
    await browser.addCookies([{ name: "testSession", value: "test", url: site, sameSite: "None", secure: true }]);
    await openPanel(available, true);
    assert.equal(await notice.locator("#latest-version").innerText(), "v" + newer);
    assert.ok(await notice.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(downloads.length, 0);
    await notice.getByRole("button", { name: "稍后" }).click();
    assert.ok(await notice.isHidden());
    await openPanel(available, true);
    const link = notice.getByRole("link", { name: "下载更新" });
    assert.equal(await link.getAttribute("href"), downloadURL);
    const pendingDownload = page.waitForEvent("download");
    await link.click();
    const download = await pendingDownload;
    assert.equal(download.suggestedFilename(), "brandcitelab-chrome.zip");
    assert.equal(await download.failure(), null);
    assert.equal(download.url(), downloadURL);
    assert.equal(downloads.length, 1);
    assert.equal(page.url(), url);
    for (const request of checks) {
      assert.equal(request.method(), "GET");
      const headers = await request.allHeaders();
      assert.equal(headers.authorization, undefined);
      assert.equal(headers.cookie, undefined);
    }
    assert.deepEqual(errors, []);
    console.log("Passed automatic version checks, offline behavior, dismissal and official ZIP download.");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
