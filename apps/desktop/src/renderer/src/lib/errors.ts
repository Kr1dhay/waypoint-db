// Turns an error from an IPC call into text fit to show a user.
//
// Electron wraps every error thrown in a main-process handler as
// "Error invoking remote method 'db:runQuery': Error: <the real message>".
// That prefix is noise for users and leaks internal channel names.
export function cleanIpcError(e: unknown): string {
  let message = e instanceof Error ? e.message : typeof e === 'string' ? e : String(e);
  message = message.replace(/^Error invoking remote method '[^']+':\s*/, '');
  // Usually followed by one or more "Error: " / "TypeError: " class prefixes.
  for (let i = 0; i < 3; i++) message = message.replace(/^(?:[A-Z][A-Za-z]*Error|Error):\s*/, '');
  return message.trim() || 'Something went wrong.';
}
