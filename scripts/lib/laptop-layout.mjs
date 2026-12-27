// Measurements shared by the laptop's outside and its internals, in millimetres.
//
// Internals are drawn in "bay" coordinates: the laptop lies on its lid with the bottom
// cover off. +X is the laptop's left side, +Z its front edge, and +Y points out of the
// open bay, with y = 0 on the underside of the keyboard deck.

/** Height of the bay's inner surface when the laptop stands on its feet. */
export const BAY_CEILING = 15;

/** Positions along the side walls (z), read from the side views. */
export const LEFT_PORTS = [
  { kind: "ethernet", z: -72 },
  { kind: "hdmi", z: -48 },
  { kind: "usbc", z: -27 },
  { kind: "usb", z: -8, blue: true },
  { kind: "usb", z: 12, blue: true },
];
export const RIGHT_PORTS = [
  { kind: "audio", z: 48 },
  { kind: "usb", z: 31 },
  { kind: "lock", z: -93 },
];
