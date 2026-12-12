// The relay helper: a Cloudflare Worker that gives the Buzzworthy site
// short-lived passwords for Cloudflare's TURN relay. The relay's real key has to
// stay on a server, and this is that server.
//
// It is one plain file on purpose: paste all of it into the Worker editor in
// Cloudflare's dashboard. docs/RELAY.md has the steps. It needs two secrets:
//   TURN_KEY_ID         the TURN key's ID
//   TURN_KEY_API_TOKEN  the TURN key's secret
//
// The Origin check stops other websites from using this. It doesn't stop a
// program that sends a made-up Origin, so the passwords must expire.

const SITE_ORIGIN = "https://wittywitters.github.io";

/** Developers' own computers, on any port. */
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * 8 hours. The host gets its password when the room opens and keeps it for the
 * whole game, so this has to outlast a long evening.
 */
const LIFETIME_SECONDS = 8 * 60 * 60;

export default {
  /**
   * @param {Request} request
   * @param {{ TURN_KEY_ID?: string, TURN_KEY_API_TOKEN?: string }} env
   */
  async fetch(request, env) {
    const origin = request.headers.get("Origin") ?? "";
    if (origin !== SITE_ORIGIN && !LOCAL_ORIGIN.test(origin)) {
      return reply(403, { error: "This address only answers the Buzzworthy site." });
    }
    if (request.method === "OPTIONS") return reply(204, null, origin);
    if (request.method !== "GET") return reply(405, { error: "Use GET." }, origin);

    // Pasting often brings a space or a line break along.
    const keyId = env.TURN_KEY_ID?.trim();
    const token = env.TURN_KEY_API_TOKEN?.trim();
    if (!keyId || !token) {
      return reply(500, { error: "The secrets TURN_KEY_ID and TURN_KEY_API_TOKEN must both be set." }, origin);
    }

    const iceServers = await askCloudflare(keyId, token);
    return iceServers ? reply(200, { iceServers }, origin) : reply(502, { error: "Cloudflare's relay gave no password." }, origin);
  },
};

/**
 * The ICE servers with a new password, or null if Cloudflare gave none.
 * Logs only what can't hold the key: an error's own text could include the address, which has the key's ID in it.
 * @param {string} keyId
 * @param {string} token
 * @returns {Promise<unknown[] | null>}
 */
async function askCloudflare(keyId, token) {
  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: LIFETIME_SECONDS }),
      },
    );
    if (!response.ok) {
      console.error(`Cloudflare TURN replied ${response.status}`);
      return null;
    }
    const { iceServers } = /** @type {{ iceServers?: unknown }} */ (await response.json());
    if (Array.isArray(iceServers) && iceServers.length > 0) return iceServers;
    console.error("Cloudflare TURN replied without any ICE servers");
  } catch {
    console.error("Cloudflare TURN couldn't be reached, or its reply couldn't be read");
  }
  return null;
}

/**
 * @param {number} status
 * @param {object | null} body
 * @param {string} [allowedOrigin] Who may read the reply. Left out: no website.
 */
function reply(status, body, allowedOrigin) {
  /** @type {Record<string, string>} */
  const headers = { "Cache-Control": "no-store", Vary: "Origin" };
  if (body) headers["Content-Type"] = "application/json";
  if (allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = allowedOrigin;
    headers["Access-Control-Allow-Methods"] = "GET";
  }
  return new Response(body && JSON.stringify(body), { status, headers });
}
