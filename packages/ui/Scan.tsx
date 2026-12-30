"use client";
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Camera, QrCode } from "lucide-react";
import jsQR from "jsqr";

function read(
  source: HTMLVideoElement | ImageBitmap,
  canvas: HTMLCanvasElement,
) {
  const live = source instanceof HTMLVideoElement;
  const w = live ? source.videoWidth : source.width,
    h = live ? source.videoHeight : source.height;
  if (!w || !h) return;
  const sw = live ? Math.min(w, h) : w,
    sh = live ? sw : h;
  const scale = Math.min(1, (live ? 720 : 1600) / Math.max(sw, sh));
  const width = Math.round(sw * scale),
    height = Math.round(sh * scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error();
  ctx.drawImage(
    source,
    (w - sw) / 2,
    (h - sh) / 2,
    sw,
    sh,
    0,
    0,
    width,
    height,
  );
  return jsQR(ctx.getImageData(0, 0, width, height).data, width, height)?.data;
}
export function Scan({
  receive,
  parseLink,
}: {
  receive: () => void;
  parseLink: (text: string, origin: string) => string;
}) {
  const video = useRef<HTMLVideoElement>(null),
    done = useRef(false);
  const [value, edit] = useState(""),
    [error, tell] = useState(""),
    [attempt, retry] = useState(0);
  const [state, status] = useState("Starting camera…");
  function navigate(url: string) {
    if (done.current || !video.current) return;
    done.current = true;
    (video.current.srcObject as MediaStream | null)
      ?.getTracks()
      .forEach((t) => t.stop());
    location.assign(url);
  }
  function follow(text: string) {
    try {
      navigate(parseLink(text, location.origin));
    } catch {
      tell("Use a Treyl payment or bill link from this site.");
    }
  }

  useEffect(() => {
    const player = video.current!;
    const canvas = document.createElement("canvas");
    let stream: MediaStream | undefined,
      timer: number,
      generation = 0;
    function stop() {
      generation++;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      player.srcObject = null;
    }
    async function start() {
      stop();
      if (document.hidden || done.current) return;
      const id = generation;
      status("Starting camera…");
      if (!navigator.mediaDevices?.getUserMedia) {
        status(
          "Camera unavailable. Open Treyl on HTTPS or localhost, or choose a QR photo.",
        );
        return;
      }
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (id !== generation || done.current) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = media;
        player.srcObject = media;
        media.getVideoTracks()[0].onended = () => {
          if (id === generation) {
            stop();
            status("Camera disconnected. Try again.");
          }
        };
        await player.play();
        if (id !== generation) return;
        status("");
        function frame() {
          if (id !== generation || done.current) return;
          try {
            if (player.readyState >= 2) {
              const code = read(player, canvas);
              if (code) follow(code);
            }
          } catch {
            stop();
            status("Camera preview unavailable. Choose a QR photo instead.");
            return;
          }
          if (!done.current) timer = window.setTimeout(frame, 200);
        }
        frame();
      } catch (e) {
        if (id !== generation) return;
        stop();
        status(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "Allow camera access in your browser’s site settings, then retry."
            : "Couldn’t open the camera. Close other camera apps or choose a QR photo.",
        );
      }
    }
    const visibility = () => (document.hidden ? stop() : void start());
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", stop);
    void start();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", stop);
    };
  }, [attempt]);
  return (
    <>
      <div className="viewfinder">
        <video
          ref={video}
          muted
          playsInline
          autoPlay
          aria-label="Live QR camera"
        />
        {state ? (
          <div role="status">
            <Camera size={32} />
            {state}
            {state !== "Starting camera…" && (
              <button
                onClick={() => {
                  tell("");
                  retry((n) => n + 1);
                }}
              >
                Retry camera
              </button>
            )}
          </div>
        ) : (
          <>
            <i aria-hidden="true" />
            <span>Center the QR code in the frame</span>
          </>
        )}
      </div>
      <form
        className="scanLink"
        onSubmit={(e) => {
          e.preventDefault();
          follow(value.trim());
        }}
      >
        <input
          aria-label="Payment link"
          placeholder="Paste a payment link"
          value={value}
          onChange={(e) => {
            edit(e.target.value);
            tell("");
          }}
        />
        <button disabled={!value.trim()}>Go</button>
      </form>
      {error && <small role="alert">{error}</small>}
      <div className="scanOptions">
        <button onClick={() => document.getElementById("treylPhoto")?.click()}>
          <ImagePlus size={18} />
          QR photo
        </button>
        <input
          id="treylPhoto"
          hidden
          type="file"
          accept="image/*"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              const bitmap = await createImageBitmap(file);
              try {
                const code = read(bitmap, document.createElement("canvas"));
                if (!code) throw Error();
                follow(code);
              } finally {
                bitmap.close();
              }
            } catch {
              tell(
                "Couldn’t read that QR photo. Try another or paste the link.",
              );
            }
          }}
        />
        <button onClick={receive}>
          <QrCode size={18} />
          Show my code
        </button>
      </div>
    </>
  );
}
