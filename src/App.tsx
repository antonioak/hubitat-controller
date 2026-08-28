import { useEffect } from "react";
import { useStore } from "./state/store";
import { RoomRail } from "./components/RoomRail";
import { Topbar } from "./components/Topbar";
import { SceneChips } from "./components/SceneChips";
import { DeviceGrid } from "./components/DeviceGrid";
import { HomeScreen } from "./components/HomeScreen";
import { VoiceBar } from "./components/VoiceBar";
import { DeviceDetail } from "./components/DeviceDetail";
import { NowPlayingFullscreen } from "./components/NowPlayingFullscreen";

export function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const init = useStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  if (!ready) {
    return <div className="loading">Connecting to your home…</div>;
  }

  return (
    <div className="app">
      <RoomRail />
      <main className="main">
        <Topbar />
        {view === "home" ? (
          <HomeScreen />
        ) : (
          <>
            <SceneChips />
            <DeviceGrid />
          </>
        )}
        <VoiceBar />
      </main>
      <NowPlayingFullscreen />
      <DeviceDetail />
    </div>
  );
}
