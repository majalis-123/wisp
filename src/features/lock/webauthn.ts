const CREDENTIAL_ID_KEY = "letterhouse-webauthn-cred";

function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBuffer(value: string): ArrayBuffer {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function isWebAuthnAvailable(): boolean {
  return typeof window !== "undefined" && !!window.PublicKeyCredential;
}

export function hasWebAuthnCredential(): boolean {
  return !!localStorage.getItem(CREDENTIAL_ID_KEY);
}

export async function registerWebAuthn(): Promise<boolean> {
  if (!isWebAuthnAvailable()) return false;
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "wisp", id: window.location.hostname },
        user: {
          id: crypto.getRandomValues(new Uint8Array(16)),
          name: "wisp-user",
          displayName: "wisp",
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "preferred",
        },
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;

    if (!credential) return false;
    localStorage.setItem(CREDENTIAL_ID_KEY, bufferToBase64Url(credential.rawId));
    return true;
  } catch {
    return false;
  }
}

export async function verifyWebAuthn(): Promise<boolean> {
  if (!isWebAuthnAvailable()) return false;
  const credId = localStorage.getItem(CREDENTIAL_ID_KEY);
  if (!credId) return false;
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const result = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            type: "public-key",
            id: base64UrlToBuffer(credId),
          },
        ],
        userVerification: "required",
        timeout: 60_000,
      },
    });
    return !!result;
  } catch {
    return false;
  }
}

export function clearWebAuthnCredential(): void {
  localStorage.removeItem(CREDENTIAL_ID_KEY);
}
