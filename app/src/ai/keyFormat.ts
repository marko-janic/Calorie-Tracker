/** Only a guard against pasting something that is not a key. */
const MAX_KEY_LENGTH = 512;

/** Printable ASCII without whitespace: what an HTTP header value can safely carry. */
const KEY_CHARACTERS = /^[\x21-\x7E]+$/;

/** A problem with the shape of an API key, or null. The key is trimmed first, like setApiKey does. */
export function apiKeyProblem(apiKey: string): string | null {
  const key = apiKey.trim();
  if (key.length > MAX_KEY_LENGTH) {
    return `The key is longer than ${MAX_KEY_LENGTH} characters. Did you paste something else?`;
  }
  if (!KEY_CHARACTERS.test(key)) {
    return 'The key contains spaces or invalid characters.';
  }
  return null;
}
