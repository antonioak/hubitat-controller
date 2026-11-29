import type { Device } from "../model/types";

// Sample devices that mirror the real Hubitat setup (Tapo switches/plugs, Eve motion,
// Sonos, Denon AVR, Ecobee). Used by the demo client so the UI is fully alive with no hub.
const dimmer = (id: string, label: string, on: boolean, level = 60): Device => ({
  id,
  label,
  type: "Generic Component Dimmer",
  capabilities: ["Switch", "SwitchLevel"],
  commands: ["on", "off", "setLevel"],
  attributes: { switch: on ? "on" : "off", level },
});

const plug = (id: string, label: string, on: boolean): Device => ({
  id,
  label,
  type: "Generic Component Switch",
  capabilities: ["Switch", "Outlet"],
  commands: ["on", "off"],
  attributes: { switch: on ? "on" : "off" },
});

const fan = (id: string, label: string, speed: string): Device => ({
  id,
  label,
  type: "Generic Component Fan Control",
  capabilities: ["FanControl", "Switch"],
  commands: ["on", "off", "setSpeed", "cycleSpeed"],
  attributes: { switch: speed === "off" ? "off" : "on", speed },
});

const sceneSwitch = (id: string, label: string): Device => ({
  id,
  label,
  type: "Virtual Switch",
  capabilities: ["Switch"],
  commands: ["on", "off"],
  attributes: { switch: "off" },
});

export const DEMO_DEVICES: Device[] = [
  dimmer("ceiling-lights", "Ceiling lights", true, 60),
  dimmer("floor-lamp", "Floor lamp", false),
  fan("ceiling-fan", "Ceiling fan", "medium"),
  {
    id: "sonos",
    label: "Sonos · Living room",
    type: "Sonos Advanced Player",
    capabilities: ["MusicPlayer", "AudioVolume", "SpeechSynthesis"],
    commands: ["play", "pause", "nextTrack", "previousTrack", "setVolume", "speak", "playText", "loadPlaylist"],
    attributes: {
      status: "playing",
      trackDescription: "Dreams — Fleetwood Mac",
      trackPosition: 72,
      trackDuration: 257,
      volume: 28,
      mute: "unmuted",
    },
  },
  {
    id: "denon",
    label: "Denon AVR",
    type: "Denon AVR",
    capabilities: ["Switch", "AudioVolume", "MediaInputSource"],
    commands: ["on", "off", "setVolume", "setInputSource"],
    attributes: { switch: "on", mediaInputSource: "Apple TV", volume: 42 },
  },
  {
    id: "thermostat",
    label: "Thermostat",
    type: "Ecobee Thermostat",
    capabilities: ["Thermostat", "TemperatureMeasurement"],
    commands: ["setHeatingSetpoint", "setCoolingSetpoint", "setThermostatMode"],
    attributes: {
      temperature: 72,
      thermostatMode: "heat",
      heatingSetpoint: 72,
      thermostatOperatingState: "heating",
    },
  },
  {
    id: "front-motion",
    label: "Front motion",
    type: "Eve Motion",
    capabilities: ["MotionSensor", "Battery"],
    commands: [],
    attributes: { motion: "inactive", battery: 96 },
  },
  plug("tv-plug", "TV plug", true),
  dimmer("bed-lamp", "Bed lamp", false),
  fan("bed-fan", "Bedroom fan", "off"),
  dimmer("kitchen-lights", "Kitchen lights", true, 100),
  plug("coffee-plug", "Coffee maker", false),
  dimmer("office-lights", "Office lights", false),
  dimmer("patio-lights", "Patio lights", false),
  sceneSwitch("scene-movie", "Movie night"),
  sceneSwitch("scene-away", "Away"),
  sceneSwitch("scene-morning", "Good morning"),
  sceneSwitch("scene-vacation", "Vacation"),
  // Latching switch driven by the Home screen Vacation card (hidden from room grids).
  sceneSwitch("vacation-mode", "Vacation Mode"),
];
