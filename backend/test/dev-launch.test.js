'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { nodeVersionSupported, dependenciesReady } = require('../../scripts/dev-launch.cjs');

test('one-command bootstrap checks supported Node versions without running setup', () => {
  assert.equal(nodeVersionSupported('22.12.0'), false);
  assert.equal(nodeVersionSupported('22.13.0'), true);
  assert.equal(nodeVersionSupported('24.1.0'), true);
  assert.equal(nodeVersionSupported('21.9.0'), false);
});

test('one-command bootstrap detects missing dependencies without changing a new database', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-dev-'));
  try {
    assert.equal(dependenciesReady(directory), false);
    assert.equal(fs.existsSync(path.join(directory, 'new.db')), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
