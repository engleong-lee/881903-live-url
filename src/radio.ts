import { getStreamUrlCached, invalidateStreamCache } from "./cache.js";
import type { Channel } from "./stream-utils.js";

export type RadioFormat = "aac" | "mp3";

const MAX_RESTARTS_PER_MINUTE = 5;

const CONTENT_TYPES: Record<RadioFormat, string> = {
  aac: "audio/aac",
  mp3: "audio/mpeg"
};

const CODEC_ARGS: Record<RadioFormat, string[]> = {
  aac: ["-c:a", "copy", "-f", "adts"],
  mp3: ["-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3"]
};

const spawnFfmpeg = async (channel: Channel, format: RadioFormat) => {
  const entry = await getStreamUrlCached(channel);
  const headers = [`Referer: ${entry.referer}`, entry.cookie ? `Cookie: ${entry.cookie}` : ""]
    .filter(Boolean)
    .map((header) => `${header}\r\n`)
    .join("");
  return Bun.spawn({
    cmd: [
      "ffmpeg",
      "-hide_banner",
      "-loglevel", "error",
      "-user_agent", entry.userAgent,
      "-headers", headers,
      "-readrate", "1",
      "-readrate_initial_burst", "10",
      "-i", entry.url,
      "-vn",
      ...CODEC_ARGS[format],
      "pipe:1"
    ],
    stdout: "pipe",
    stderr: "inherit"
  });
};

export const radioResponse = (request: Request, channel: Channel, format: RadioFormat) => {
  let current: ReturnType<typeof Bun.spawn> | null = null;
  let closed = false;
  const restarts: number[] = [];

  const stop = () => {
    closed = true;
    current?.kill();
  };
  request.signal.addEventListener("abort", stop);

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      while (!closed) {
        const now = Date.now();
        while (restarts.length && now - restarts[0] > 60_000) {
          restarts.shift();
        }
        if (restarts.length >= MAX_RESTARTS_PER_MINUTE) {
          console.error(`[radio ${channel}] too many restarts, giving up`);
          break;
        }
        restarts.push(now);

        try {
          current = await spawnFfmpeg(channel, format);
          console.log(`[radio ${channel}.${format}] ffmpeg started (pid ${current.pid})`);
          for await (const chunk of current.stdout as ReadableStream<Uint8Array>) {
            if (closed) break;
            controller.enqueue(chunk);
          }
          await current.exited;
        } catch (error) {
          if (closed) break;
          console.error(`[radio ${channel}]`, error instanceof Error ? error.message : error);
        }
        if (!closed) {
          console.log(`[radio ${channel}] stream ended, refreshing token`);
          invalidateStreamCache(channel);
        }
      }
      try {
        controller.close();
      } catch {
        // Already closed by client disconnect.
      }
    },
    cancel: stop
  });

  return new Response(body, {
    headers: {
      "Content-Type": CONTENT_TYPES[format],
      "Cache-Control": "no-store",
      "icy-name": `881903 Channel ${channel}`
    }
  });
};
