// Thin wrapper around Electron's built-in `safeStorage` — encrypts secrets
// (DB connection URLs, the Anthropic API key) via the OS keychain (macOS
// Keychain / Windows DPAPI / libsecret on Linux) before they ever touch
// disk. No new dependency, no native-module ABI risk (unlike better-sqlite3
// elsewhere in this app) — safeStorage ships inside Electron itself.
import { safeStorage } from 'electron';

const ENCRYPTED_PREFIX = 'enc:';
const PLAINTEXT_PREFIX = 'plain:';

// Surfaced in Settings so a user on a machine with no OS keychain (some
// headless/minimal Linux setups) can actually see that their saved
// connection strings and API key are falling back to the tagged-plaintext
// form below, rather than that happening silently.
export function isEncryptionAvailable(): boolean {
  return safeStorage.isEncryptionAvailable();
}

// Encrypts `plaintext` for storage. Falls back to a tagged plaintext form
// when the OS keychain isn't available (some Linux setups with no keyring
// running) rather than refusing to save at all — still tagged so a later
// decrypt knows not to try to decrypt it as ciphertext.
export function encryptSecret(plaintext: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    return `${PLAINTEXT_PREFIX}${plaintext}`;
  }
  return `${ENCRYPTED_PREFIX}${safeStorage.encryptString(plaintext).toString('base64')}`;
}

// Decrypts a value written by encryptSecret. Also accepts old, pre-existing
// unprefixed plaintext (from before this encryption was added) so upgrading
// doesn't strand already-saved connections/keys.
export function decryptSecret(stored: string): string {
  if (stored.startsWith(PLAINTEXT_PREFIX)) return stored.slice(PLAINTEXT_PREFIX.length);
  if (stored.startsWith(ENCRYPTED_PREFIX)) {
    return safeStorage.decryptString(Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64'));
  }
  return stored;
}
