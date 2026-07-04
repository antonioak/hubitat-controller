import { useState } from "react";
import { useStore } from "../state/store";
import { Icon } from "../lib/icons";

const DEFAULT_QUICK_PHRASES = [
  "Dinner is ready",
  "I am ready to go",
  "It is time to wake up",
  "I am going to bed",
  "Can you come upstairs",
  "Can you come downstairs",
];

// Broadcasts a spoken announcement to all TTS-capable devices.
export function VoiceBar() {
  const devices = useStore((s) => s.devices);
  const sendCommand = useStore((s) => s.sendCommand);
  const prefix = useStore((s) => s.announcementPrefix);
  const repeat = useStore((s) => s.announcementRepeat);
  const repeatDelay = useStore((s) => s.announcementRepeatDelay);
  const configPhrases = useStore((s) => s.quickPhrases);
  const [text, setText] = useState("");

  // Prefer a Hubitat Hub Variable exposed as a "Variable Connector" device labeled
  // "Announcements": read its comma-separated `variable` attribute so editing the variable
  // in Hubitat updates these buttons live. Fall back to config quickPhrases, then defaults.
  const hubPhrases = (() => {
    const varDevice = Object.values(devices).find(
      (d) => d.attributes.variable != null && (d.label ?? "").toLowerCase().includes("announcement"),
    );
    if (!varDevice) return [];
    return String(varDevice.attributes.variable)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  })();
  const quickPhrases = hubPhrases.length ? hubPhrases : configPhrases.length ? configPhrases : DEFAULT_QUICK_PHRASES;

  const speakers = Object.values(devices).filter(
    (d) =>
      (d.commands.includes("speak") || d.commands.includes("playText")) &&
      !d.type?.toLowerCase().includes("group"),
  );

  const announce = async (message: string) => {
    const body = message.trim();
    if (!body) return;
    const full = prefix ? `${prefix} ${body}` : body;
    setText("");
    for (let i = 0; i < repeat; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, repeatDelay * 1000));
      for (const sp of speakers) {
        sendCommand(sp.id, sp.commands.includes("speak") ? "speak" : "playText", full);
      }
    }
  };

  return (
    <div className="voicebar">
      <div className="voicebar-row">
        <Icon name="speakerphone" size={22} color="#9fc3ff" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && announce(text)}
          placeholder={speakers.length ? "Announce to the whole house…" : "No Sonos speakers found yet"}
          aria-label="House announcement message"
        />
        <button
          className="voicebar-send"
          onClick={() => announce(text)}
          disabled={!text.trim() || !speakers.length}
          aria-label="Send announcement"
        >
          <Icon name="speakerphone" size={18} />
          <span className="voicebar-send-label">Announce</span>
        </button>
      </div>
      <div className="voicebar-phrases">
        {quickPhrases.map((p) => (
          <button key={p} className="phrase" onClick={() => announce(p)}>
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
