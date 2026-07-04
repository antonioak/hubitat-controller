import type { SonosDevice } from "@svrooij/sonos";
import { PlayMode } from "@svrooij/sonos/lib/models";

export async function sendSonosCommand(
  device: SonosDevice,
  command: string,
  arg?: string | number,
): Promise<void> {
  switch (command) {
    case "play":
      await device.Play();
      break;
    case "pause":
      await device.Pause();
      break;
    case "stop":
      await device.Stop();
      break;
    case "nextTrack":
      await device.Next();
      break;
    case "previousTrack":
      await device.Previous();
      break;
    case "setVolume":
      await device.SetVolume(Number(arg));
      break;
    case "mute":
      await device.RenderingControlService.SetMute({ InstanceID: 0, Channel: "Master", DesiredMute: true });
      break;
    case "unmute":
      await device.RenderingControlService.SetMute({ InstanceID: 0, Channel: "Master", DesiredMute: false });
      break;
    case "shuffleOn":
      await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: PlayMode.Shuffle });
      break;
    case "shuffleOff":
      await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: PlayMode.Normal });
      break;
    case "repeatAll":
      await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: PlayMode.RepeatAll });
      break;
    case "repeatOne":
      await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: PlayMode.RepeatOne });
      break;
    case "repeatNone":
      await device.AVTransportService.SetPlayMode({ InstanceID: 0, NewPlayMode: PlayMode.Normal });
      break;
    case "leaveGroup":
      await device.AVTransportService.BecomeCoordinatorOfStandaloneGroup({ InstanceID: 0 });
      break;
    default:
      throw new Error(`Unknown Sonos command: ${command}`);
  }
}
