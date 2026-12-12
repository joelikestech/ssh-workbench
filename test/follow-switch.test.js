"use strict";

// The per-connection switch that turns following `sudo su` off.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SshManager } = require("../lib/ssh-manager");
const { ProfileStore } = require("../lib/profile-store");
const { startTestServer } = require("./helpers/ssh-test-server");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function temporaryDirectory(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ssh-workbench-${label}-`));
}

/* ------------------------------------------------------- following, switched off */

test("with following switched off the host's process table is never read", async () => {
  for (const followSudo of [false, true]) {
    const remoteRoot = temporaryDirectory("follow-remote");
    const localRoot = temporaryDirectory("follow-local");
    const server = await startTestServer({ root: remoteRoot });
    const manager = new SshManager({
      knownHostsPath: path.join(localRoot, "known-hosts.json"),
      confirmHost: async () => ({ accept: true, remember: false }),
    });
    try {
      const connection = await manager.connect({
        host: server.host, port: server.port, username: server.username,
        authType: "password", password: server.password, protocol: "sftp", followSudo,
      });
      assert.equal(connection.followSudo, followSudo);
      const commands = [];
      const exec = manager.client.exec.bind(manager.client);
      manager.client.exec = (command, ...rest) => { commands.push(command); return exec(command, ...rest); };
      await manager.startTerminal({ columns: 80, rows: 24 });
      manager.terminalInput("sudo su\r");
      await sleep(900);
      const probes = commands.filter((command) => command.includes("ps -A")).length;
      if (followSudo) assert.ok(probes >= 1, "following reads the process table after Enter");
      else assert.equal(probes, 0, "switched off, nothing is run on the host behind the terminal");
    } finally {
      await manager.disconnect();
      await server.close();
      fs.rmSync(remoteRoot, { recursive: true, force: true });
      fs.rmSync(localRoot, { recursive: true, force: true });
    }
  }
});

test("a saved connection remembers that following is off, and one saved before the choice still follows", () => {
  const directory = temporaryDirectory("follow-store");
  const filePath = path.join(directory, "connections.json");
  const build = () => new ProfileStore({
    filePath,
    encrypt: (text) => Buffer.from(text, "utf8"),
    decrypt: (data) => Buffer.from(data).toString("utf8"),
    canEncrypt: () => true,
  });
  try {
    const store = build();
    const connection = { host: "a.example.test", port: 22, username: "alice", authType: "agent", jump: { enabled: false } };
    const off = store.save({ name: "quiet", connection: { ...connection, followSudo: false }, startPath: "~" });
    const on = store.save({ name: "default", connection, startPath: "~" });
    const reopened = build();
    assert.equal(reopened.get(off.id).connection.followSudo, false);
    assert.equal(reopened.get(on.id).connection.followSudo, true);
    // A file written before the setting existed has no such field at all.
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    for (const profile of raw.profiles) delete profile.connection.followSudo;
    fs.writeFileSync(filePath, JSON.stringify(raw));
    const older = build();
    assert.equal(older.get(off.id).connection.followSudo, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
