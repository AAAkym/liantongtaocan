// Keep device-specific controls out of a shared session before /config loads.
// The server independently enforces access for every request.
export const sharedLink =
  typeof location !== "undefined" &&
  !["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
