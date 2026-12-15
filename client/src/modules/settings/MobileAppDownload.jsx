import { useEffect, useState } from 'react';
import { Smartphone, Terminal } from 'lucide-react';

// No APK ships with the source, and this panel links nowhere outside this
// install: an Android app can only be updated by the key that signed it, so each
// operator builds and signs their own. When this deployment *has* built one —
// the builder writes it into the directory this server serves — the panel offers
// it, and when it has not, the panel shows the commands. The two cannot disagree
// about which version is available: the URL is derived from the same VERSION the
// bundle was built with, and the file is only offered if it is actually there.
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
const APK_URL = `/apk/spore-music-v${APP_VERSION}.apk`;

const BUILD_COMMANDS = `# Nothing installed on the host: this image has the JDK and the Android SDK.
cd docker
docker compose --profile build run --rm builder --init-keystore   # once
STORE_PASSWORD=… docker compose --profile build run --rm builder build`;

export default function MobileAppDownload() {
  // null while the check is in flight, so the panel does not flash instructions
  // at somebody whose server already holds a build.
  const [available, setAvailable] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch(APK_URL, { method: 'HEAD' })
      .then((r) => { if (alive) setAvailable(r.ok); })
      .catch(() => { if (alive) setAvailable(false); });
    return () => { alive = false; };
  }, []);

  return (
    <div className="p-6 max-w-lg">
      <h3 className="text-dark font-bold text-lg mb-2 flex items-center gap-2">
        <Smartphone size={20} />
        Spore-Music Mobile
      </h3>
      <p className="text-accent1 text-sm mb-4">
        The Android app browses and streams this server's library, keeps tracks
        for offline playback, and works with Android Auto.
        Requires Android 8.0 (Oreo) or later.
      </p>

      <div className="bg-accent2/10 rounded-xl p-4 border border-accent2/30 mb-4">
        <div className="text-accent1/70 text-xs space-y-1 mb-3">
          <p>• Browse artists, albums, and tracks</p>
          <p>• Stream audio directly from your library</p>
          <p>• Download tracks for offline playback</p>
          <p>• Android Auto support</p>
        </div>

        {available === true && (
          <div className="mb-4">
            <a
              href={APK_URL}
              download
              className="inline-flex items-center gap-2 bg-accent2 text-dark font-semibold text-sm rounded-lg px-4 py-2.5 hover:opacity-90"
            >
              <Smartphone size={16} />
              Download for Android — v{__APP_VERSION__}
            </a>
            <p className="text-accent1/70 text-xs mt-2">
              Signed with this deployment's own key, so this file can update an
              app you installed from here and nobody else's build can.
            </p>
          </div>
        )}

        {available === false && (
          <>
            <p className="text-accent1 text-sm mb-3 flex items-start gap-2">
              <Terminal size={16} className="mt-0.5 shrink-0" />
              <span>
                This server has no Android build yet. Build and sign your own —
                the key you create is the only one that can ever update the app
                you install.
                <span className="font-mono"> docs/BUILD-APK.md</span> covers
                creating a key, building in the container, and the errors people
                hit.
              </span>
            </p>

            <pre className="bg-dark/20 rounded-lg p-3 text-[11px] leading-relaxed font-mono text-accent1 overflow-x-auto whitespace-pre">
{BUILD_COMMANDS}
            </pre>

            <p className="text-accent1/70 text-xs mt-3">
              The build lands in <span className="font-mono">client/public/apk/</span>{' '}
              and appears here as a download for v{__APP_VERSION__} straight
              away.
            </p>
          </>
        )}
      </div>

      <p className="text-accent1/50 text-xs">
        The app asks for this server's address on first launch (Settings → Server
        URL), so it works against a LAN address, a Tailscale IP, or a public
        hostname without rebuilding.
      </p>
    </div>
  );
}
