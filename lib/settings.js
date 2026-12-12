"use strict";

// The handful of choices about how the terminal behaves that are a matter of habit
// rather than of right and wrong. They belong to the application on this computer,
// not to a connection: someone who wants Enter to copy wants it on every host.
//
// Everything read back is checked against this list, so a value this build does not
// understand -- written by a later build, or edited by hand -- falls back to the
// default instead of being acted on.

const SETTINGS_KEY = "settings";

const DEFAULTS = Object.freeze({
  // Enter straight after a mouse selection copies it instead of reaching the shell,
  // as the Windows console does. Off, Enter is always Enter.
  enterCopiesSelection: false,
  // Let a program on the host put text on this computer's clipboard (OSC 52), which
  // is how tmux and vim copy over SSH. Reading the clipboard is never allowed.
  remoteClipboard: false,
  // Ask before closing a tab or a window that is connected. Closing one with a
  // transfer running or an unsaved edit is asked about whatever this says.
  confirmClose: true,
});

function normalizeSettings(input) {
  const given = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const settings = { ...DEFAULTS };
  for (const name of ["enterCopiesSelection", "remoteClipboard", "confirmClose"]) {
    if (typeof given[name] === "boolean") settings[name] = given[name];
  }
  return settings;
}

// What was stored, as settings. Anything unreadable is simply the defaults.
function parseSettings(text) {
  try {
    return normalizeSettings(JSON.parse(String(text ?? "")));
  } catch {
    return { ...DEFAULTS };
  }
}

module.exports = { DEFAULTS, SETTINGS_KEY, normalizeSettings, parseSettings };
