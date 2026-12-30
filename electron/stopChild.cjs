'use strict';

const { spawn } = require('node:child_process');

// `child.killed` turns true as soon as kill() delivers a signal, not when the
// process exits. Gating the SIGKILL escalation on it meant a Studio that
// ignored SIGTERM was never force-killed. Exit is known only from exitCode or
// signalCode, which Node sets when the child actually ends.
function hasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function signalProcess(child, signal) {
  if (typeof child.pid === 'number' && child.pid > 0) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Child may not be a process-group leader; fall back to direct child kill.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Process already exited between hasExited() and kill().
  }
}

function stopChild(child, { graceMs = 5_000, platform = process.platform } = {}) {
  if (!child || hasExited(child)) return;

  if (platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    return;
  }

  signalProcess(child, 'SIGTERM');
  setTimeout(() => {
    if (!hasExited(child)) signalProcess(child, 'SIGKILL');
  }, graceMs).unref();
}

module.exports = { stopChild };
