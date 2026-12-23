/**
 * The Command Center origins the platform wrote into this build, or an empty list when it wrote
 * none that is valid.
 *
 * The platform sets `VITE_COMMAND_CENTER_ORIGINS` to every address of its Command Center,
 * comma-separated, and `VITE_COMMAND_CENTER_ORIGIN` to the main one alone. An earlier platform sets
 * only the second.
 */
export function trustedCommandCenterOrigins(origins: string | undefined, origin: string | undefined) {
  const listed = (origins ?? "").split(",").map(value => value.trim()).filter(Boolean);
  const given = listed.length > 0 ? listed : [origin?.trim() ?? ""].filter(Boolean);
  const valid = given.filter((value) => {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && url.origin === value;
    }
    catch { return false; }
  });
  return valid.length === given.length ? [...new Set(valid)] : [];
}

/**
 * Why this build cannot talk to the page that embeds it, or null when nothing shows a mismatch.
 *
 * The platform writes the trusted Command Center origins into the site when it builds it. The embed
 * client posts only to those origins and accepts messages only from them, so a site opened by any
 * other Command Center never connects, and the browser drops the messages without an error the page
 * sees. `ancestorOrigins` (Chrome, Safari) names the real parent; without it, the handshake timeout
 * reports.
 */
export function embedOriginMismatch(trustedOrigins: readonly string[], ancestorOrigins: ArrayLike<string> | null | undefined) {
  const parent = ancestorOrigins && ancestorOrigins.length > 0 ? ancestorOrigins[0] : null;
  if (!parent || parent === "null" || trustedOrigins.includes(parent)) return null;
  return `This build of MetaTables Admin trusts Command Center at ${trustedOrigins.join(" and ")}, but ${parent} opened it. ` +
    "The platform writes its Command Center origins into the site when it builds it: add this address to the platform's Command Center origins, then redeploy the site.";
}
