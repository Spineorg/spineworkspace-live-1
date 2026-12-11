/**
 * OAuth JWT signing helper (RS256) — copied from gateway during Wave 1 decoupling.
 * Final home: @spineworkspace/auth-sdk.
 */

export interface JWTPayload {
  iss: string;
  aud: string;
  sub: string;
  tenant_id: string;
  role: string;
  scope: string;
  exp: number;
  iat: number;
  nbf?: number;
  [key: string]: any;
}

function base64UrlEncode(str: string): string {
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return base64UrlEncode(binary);
}

/**
 * Sign a JWT payload using RS256 with the private key.
 */
export async function signJWT(
  payload: Omit<JWTPayload, "iat">,
  privateJwkInput?: string | { get(): Promise<string> }
): Promise<string> {
  let privateJwkJson = "";
  if (privateJwkInput) {
    if (typeof privateJwkInput === "string") {
      privateJwkJson = privateJwkInput;
    } else if (typeof privateJwkInput.get === "function") {
      try {
        privateJwkJson = (await privateJwkInput.get()) || "";
      } catch {
        privateJwkJson = "";
      }
    }
  }
  if (!privateJwkJson) {
    throw new Error("CRITICAL: OAUTH_PRIVATE_KEY is not configured. JWT signing is disabled.");
  }
  const privateJwk = JSON.parse(privateJwkJson);

  const header = {
    alg: "RS256",
    typ: "JWT",
    kid: privateJwk.kid || "iw-oauth-key-1",
  };

  const fullPayload = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
  } as JWTPayload;

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));

  const signingData = `${headerB64}.${payloadB64}`;
  const dataBytes = new TextEncoder().encode(signingData);

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signatureBuffer = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, dataBytes);
  const signatureB64 = arrayBufferToBase64Url(signatureBuffer);
  return `${signingData}.${signatureB64}`;
}
