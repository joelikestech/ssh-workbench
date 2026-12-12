"use strict";

// Uploads and downloads that say how far they have got and can be stopped part way,
// over SFTP and over SCP.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SshManager } = require("../lib/ssh-manager");
const { startTestServer } = require("./helpers/ssh-test-server");

function temporaryDirectory(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ssh-workbench-${label}-`));
}

/* ------------------------------------------------- transfers: progress, cancel */

async function withSession(protocol, run, serverOptions = {}) {
  const remoteRoot = temporaryDirectory("progress-remote");
  const localRoot = temporaryDirectory("progress-local");
  const server = await startTestServer({ root: remoteRoot, refuseSftp: protocol === "scp", ...serverOptions });
  const manager = new SshManager({
    knownHostsPath: path.join(localRoot, "known-hosts.json"),
    confirmHost: async () => ({ accept: true, remember: false }),
  });
  try {
    await manager.connect({
      host: server.host, port: server.port, username: server.username,
      authType: "password", password: server.password, protocol: protocol === "scp" ? "scp" : "sftp",
    });
    return await run({ manager, server, remoteRoot, localRoot });
  } finally {
    await manager.disconnect();
    await server.close();
    fs.rmSync(remoteRoot, { recursive: true, force: true });
    fs.rmSync(localRoot, { recursive: true, force: true });
  }
}

function leftovers(directory) {
  const found = [];
  const walk = (folder) => {
    for (const name of fs.readdirSync(folder)) {
      const full = path.join(folder, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (name.includes(".part") || name.includes("ssh-workbench") || name.startsWith(".")) found.push(full);
    }
  };
  walk(directory);
  return found;
}

for (const protocol of ["sftp", "scp"]) {
  test(`${protocol}: an upload reports its progress and says when it is done`, async () => {
    await withSession(protocol, async ({ manager, remoteRoot, localRoot }) => {
      const tree = path.join(localRoot, "tree");
      fs.mkdirSync(path.join(tree, "inner"), { recursive: true });
      fs.writeFileSync(path.join(tree, "one.bin"), Buffer.alloc(300 * 1024, 1));
      fs.writeFileSync(path.join(tree, "inner", "two.bin"), Buffer.alloc(200 * 1024, 2));
      const events = [];
      manager.on("transfer-progress", (event) => events.push(event));
      await manager.upload([tree], remoteRoot);
      assert.equal(fs.statSync(path.join(remoteRoot, "tree", "inner", "two.bin")).size, 200 * 1024);
      const last = events[events.length - 1];
      assert.equal(last.done, true);
      assert.equal(last.cancelled, false);
      assert.equal(last.files, 2);
      assert.equal(last.bytes, 500 * 1024);
      const named = new Set(events.filter((event) => !event.done).map((event) => event.name));
      assert.ok(named.has("one.bin") && named.has("two.bin"), "each file is named as it is copied");
      assert.ok(events.every((event) => event.kind === "upload"));
      assert.ok(events.filter((event) => !event.done).every((event) => event.fileBytes <= (event.fileSize || Infinity)));
    });
  });

  test(`${protocol}: a download reports its progress and says when it is done`, async () => {
    await withSession(protocol, async ({ manager, remoteRoot, localRoot }) => {
      fs.writeFileSync(path.join(remoteRoot, "big.bin"), Buffer.alloc(400 * 1024, 3));
      const events = [];
      manager.on("transfer-progress", (event) => events.push(event));
      const saved = await manager.download([path.join(remoteRoot, "big.bin")], localRoot);
      assert.equal(fs.statSync(saved[0]).size, 400 * 1024);
      const last = events[events.length - 1];
      assert.deepEqual({ done: last.done, files: last.files, bytes: last.bytes, kind: last.kind },
        { done: true, files: 1, bytes: 400 * 1024, kind: "download" });
      assert.ok(events.some((event) => !event.done && event.name === "big.bin"));
    });
  });

  test(`${protocol}: a cancelled download stops mid-file and leaves nothing partial behind`, async () => {
    await withSession(protocol, async ({ manager, remoteRoot, localRoot }) => {
      fs.writeFileSync(path.join(remoteRoot, "huge.bin"), Buffer.alloc(24 * 1024 * 1024, 4));
      const target = path.join(localRoot, "out");
      fs.mkdirSync(target);
      let cancelledAt = null;
      manager.on("transfer-progress", (event) => {
        if (!event.done && event.fileBytes > 0 && cancelledAt === null) {
          cancelledAt = event.fileBytes;
          manager.cancelTransfers();
        }
      });
      const events = [];
      manager.on("transfer-progress", (event) => events.push(event));
      await assert.rejects(manager.download([path.join(remoteRoot, "huge.bin")], target), /Download cancelled; nothing was copied/);
      assert.ok(cancelledAt !== null && cancelledAt < 24 * 1024 * 1024, "it was stopped before the end");
      assert.deepEqual(fs.readdirSync(target), [], "no partial file and no temporary copy");
      assert.equal(events[events.length - 1].cancelled, true);
      // The session is still usable afterwards.
      const listing = await manager.list(remoteRoot);
      assert.ok(listing.entries.some((entry) => entry.name === "huge.bin"));
    }, { latency: 2 });
  });

  test(`${protocol}: a cancelled upload keeps the files that finished and removes the one that did not`, async () => {
    await withSession(protocol, async ({ manager, remoteRoot, localRoot }) => {
      const tree = path.join(localRoot, "batch");
      fs.mkdirSync(tree);
      fs.writeFileSync(path.join(tree, "a-small.txt"), "done before the cancel\n");
      fs.writeFileSync(path.join(tree, "b-huge.bin"), Buffer.alloc(24 * 1024 * 1024, 5));
      fs.writeFileSync(path.join(tree, "c-never.txt"), "never reached\n");
      manager.on("transfer-progress", (event) => {
        if (!event.done && event.name === "b-huge.bin" && event.fileBytes > 0) manager.cancelTransfers();
      });
      await assert.rejects(manager.upload([tree], remoteRoot), /Upload cancelled; 1 file already copied was kept/);
      const arrived = fs.readdirSync(path.join(remoteRoot, "batch")).sort();
      assert.deepEqual(arrived, ["a-small.txt"], "the finished file stays; the partial one and its temporary copy do not");
      assert.deepEqual(leftovers(remoteRoot), []);
      // A second transfer is not cancelled by the first one's flag.
      await manager.upload([path.join(tree, "c-never.txt")], remoteRoot);
      assert.equal(fs.readFileSync(path.join(remoteRoot, "c-never.txt"), "utf8"), "never reached\n");
    }, { latency: 2 });
  });
}

test("cancelling with nothing in progress does nothing", async () => {
  await withSession("sftp", async ({ manager }) => {
    assert.deepEqual(manager.cancelTransfers(), { cancelled: 0 });
  });
});
