import { type Channel } from "./stream-utils.js";

const LOGO_PATHS: Record<Channel, string> = {
  903: new URL("./assets/logo-903.png", import.meta.url).pathname,
  881: new URL("./assets/logo-881.png", import.meta.url).pathname
};

export const logoResponse = async (channel: Channel) => {
  const file = Bun.file(LOGO_PATHS[channel]);
  return new Response(file, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400"
    }
  });
};
