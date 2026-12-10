// The channels and guides the scenes are built from.
import type {
  Channel,
  ChannelsResponse,
  GuideResponse,
  Programme,
  Timestamp,
} from "../index";
import { at, fill, inWindow, lineUp, MINUTE, NOW, nowNext } from "./schedule";

/** A channel and everything the guide holds for it. */
interface Listing extends Channel {
  programmes: Programme[];
}

function channelsResponse(listings: readonly Listing[]): ChannelsResponse {
  return {
    channels: listings.map(({ programmes, ...channel }) => ({
      ...channel,
      ...nowNext(programmes, NOW),
    })),
  };
}

function guideResponse(
  listings: readonly Listing[],
  from: Timestamp,
  to: Timestamp,
): GuideResponse {
  const ends = listings.flatMap(({ programmes }) =>
    programmes.map((programme) => programme.endsAt),
  );
  return {
    from,
    to,
    guideEndsAt: ends.length > 0 ? Math.max(...ends) : null,
    channels: listings.map(({ number, programmes }) => ({
      number,
      programmes: inWindow(programmes, from, to),
    })),
  };
}

/**
 * `GET /guide` for three days. The guide sheet has a tab for today and one
 * for tomorrow. The guide runs out during the day after, as the real one
 * does, so that window shows where the data ends.
 */
function threeDays(listings: readonly Listing[]) {
  return {
    today: guideResponse(listings, at(7, "20:30"), at(8, "00:00")),
    tomorrow: guideResponse(listings, at(8, "00:00"), at(9, "00:00")),
    dayAfter: guideResponse(listings, at(9, "00:00"), at(10, "00:00")),
  };
}

/** The guide as it is a day later, just before the next download. */
function endingBy(listings: readonly Listing[], end: Timestamp): Listing[] {
  return listings.map((listing) => ({
    ...listing,
    programmes: listing.programmes.filter(
      (programme) => programme.endsAt <= end,
    ),
  }));
}

// The free guide reaches 48 to 55 hours ahead (docs/findings/device.md), so
// each channel's programmes stop at a different point on Wednesday evening,
// from 9:00 PM to 11:30 PM.
const guideEnd = (seed: number): Timestamp =>
  at(9, "21:00") + (seed % 6) * 30 * MINUTE;

// ---------------------------------------------------------------------------
// The seven channels the screens in design/ draw, with the programmes they show.
// The logos are as the canvas's "Channel logos" section draws them: 11.1 has
// none, and one is dark (D33). Their ids are made up.
// ---------------------------------------------------------------------------

const drawn: readonly (Channel & { tonight: Programme[] })[] = [
  {
    number: "5.1",
    name: "WKLB",
    logo: { id: "wklb", dark: false },
    tonight: lineUp(at(7, "20:00"), [
      [60, "City Desk Tonight"],
      [60, "Market Street"],
      [60, "Evening News at Ten"],
    ]),
  },
  {
    number: "7.1",
    name: "WDTV",
    logo: { id: "wdtv", dark: false },
    tonight: lineUp(at(7, "19:00"), [
      [180, "Friday Night Football", "Harbor City at Lakeview"],
      [30, "Postgame Report"],
      [30, "Evening News"],
    ]),
  },
  {
    number: "9.1",
    name: "WCGO",
    logo: { id: "wcgo", dark: false },
    tonight: lineUp(at(7, "20:00"), [
      [90, "Trivia Night Live"],
      [60, "The Big Draw"],
      [30, "Late Edition"],
    ]),
  },
  {
    number: "11.1",
    name: "WPBT",
    logo: null,
    tonight: lineUp(at(7, "20:00"), [
      [90, "Lake Country"],
      [60, "Concert Hall"],
      [30, "World Report"],
    ]),
  },
  {
    number: "20.1",
    name: "WMOV",
    logo: { id: "wmov", dark: false },
    tonight: lineUp(at(7, "20:00"), [
      [120, "The Long Road"],
      [60, "Midnight Train"],
    ]),
  },
  {
    number: "26.3",
    name: "Retro",
    logo: { id: "retro", dark: true },
    tonight: lineUp(at(7, "20:00"), [
      [60, "The Late Bake"],
      [60, "Corner Shop"],
      [60, "Counter Culture"],
    ]),
  },
  {
    number: "32.1",
    name: "WNTH",
    logo: { id: "wnth", dark: false },
    tonight: lineUp(at(7, "20:00"), [
      [60, "Northbound"],
      [60, "Trail Stories"],
      [60, "Summit Fever"],
    ]),
  },
];

const designListings: Listing[] = drawn.map(
  ({ tonight, ...channel }, seed) => ({
    ...channel,
    programmes: [...tonight, ...fill(at(7, "23:00"), guideEnd(seed), seed)],
  }),
);

/** `GET /channels` for the channels in `design/`. */
export const designChannels = channelsResponse(designListings);

/** `GET /guide` for the channels in `design/`. */
export const designGuide = {
  ...threeDays(designListings),
  /** Tomorrow when the guide is a day old and stops partway through it. */
  tomorrowCutShort: guideResponse(
    endingBy(designListings, at(8, "21:00")),
    at(8, "00:00"),
    at(9, "00:00"),
  ),
};

// ---------------------------------------------------------------------------
// The full lineup: the 85 channels shown out of the 98 that ticket 1 captured
// from the real device (server/testing/fixtures/device/), in listed order.
// The programmes are invented.
// ---------------------------------------------------------------------------

const captured: readonly (readonly [number: string, name: string])[] = [
  ["2.1", "KDTN-DT"],
  ["2.2", "KDTN-ES"],
  ["4.1", "KDFW-DT"],
  ["4.2", "KDFW D2"],
  ["4.3", "Heroes"],
  ["4.4", "GREAT"],
  ["4.5", "Nosey"],
  ["5.1", "KXAS-HD"],
  ["5.2", "COZI-TV"],
  ["5.3", "CRIMES"],
  ["5.4", "Oxygen"],
  ["8.1", "WFAA"],
  ["8.2", "AccuWX"],
  ["8.3", "Crime"],
  ["8.4", "Quest"],
  ["8.5", "ShopLC"],
  ["8.8", "WFAA-HD"],
  ["8.9", "Crime"],
  ["11.1", "KTVT"],
  ["11.2", "StartTV"],
  ["11.3", "DABL"],
  ["11.4", "Outlaw"],
  ["11.5", "Charge!"],
  ["13.1", "KERA-HD"],
  ["13.2", "KIDS"],
  ["13.3", "Create"],
  ["13.4", "World"],
  ["21.1", "KTXA"],
  ["21.2", "QVC"],
  ["21.3", "KTXA.3"],
  ["21.4", "Dabl"],
  ["21.5", "HSN"],
  ["23.1", "KUVN-DT"],
  ["23.2", "Bounce"],
  ["23.3", "Mystery"],
  ["23.4", "MVSGLD"],
  ["23.5", "ShopLC"],
  ["23.6", "BT2"],
  ["27.1", "KDFI-DT"],
  ["27.2", "Movies!"],
  ["27.3", "BUZZR"],
  ["27.4", "KDFI-D4"],
  ["27.5", "HSN"],
  ["27.6", "FOX WX"],
  ["29.1", "KFAA-TV"],
  ["29.2", "Hot97"],
  ["29.4", "Shop LC"],
  ["29.5", "CONFESS"],
  ["29.6", "QVC2"],
  ["33.1", "KDAF-DT"],
  ["33.2", "Antenna"],
  ["33.3", "Grit"],
  ["33.4", "Charge"],
  ["33.5", "Rewind"],
  ["39.1", "KXTX-DT"],
  ["39.2", "Exitos"],
  ["47.1", "Estrela"],
  ["47.2", "COMET"],
  ["47.3", "CHARGE"],
  ["47.4", "NEST"],
  ["47.5", "ROAR"],
  ["47.6", "SBN"],
  ["49.1", "KSTR-DT"],
  ["49.3", "CourtTV"],
  ["51.1", "KPTD-LD"],
  ["55.1", "WEST"],
  ["55.2", "MeTV"],
  ["55.3", "TOONS"],
  ["55.4", "MeTV+"],
  ["55.5", "STORY"],
  ["55.6", "CATCHY"],
  ["55.12", "EMLW"],
  ["58.1", "TBN HD"],
  ["58.2", "TVDEALS"],
  ["58.3", "Inspire"],
  ["58.4", "ONTV4U"],
  ["58.5", "POSITIV"],
  ["68.1", "ION"],
  ["68.2", "IONPlus"],
  ["68.3", "Laff"],
  ["68.4", "DEFY"],
  ["68.5", "BUSTED"],
  ["68.6", "GameSho"],
  ["68.7", "QVC365"],
  ["68.8", "HSN"],
];

/** In the real guide this channel has no entry, so it has no programmes. */
const NOT_IN_GUIDE = "55.12";

/**
 * Which channels have a logo, and roughly how many are dark, follow the real
 * guide of 9 Dec 2026 (docs/findings/logos.md): it had none for the first
 * three, nor for 55.12, which it does not list.
 */
const NO_LOGO = new Set(["4.2", "21.3", "58.2", NOT_IN_GUIDE]);

/** Some of the networks whose logos were under 3:1 on black. */
const DARK_LOGOS = new Set([
  "great",
  "cozitv",
  "charge",
  "bounce",
  "roar",
  "west",
]);

/**
 * A made-up id from the name, so channels of one network share a logo as
 * they do in the real guide ("Charge!", "Charge" and "CHARGE").
 */
function logoOf(number: string, name: string): Channel["logo"] {
  if (NO_LOGO.has(number)) return null;
  const id = name
    .toLowerCase()
    .replaceAll("+", "plus")
    .replace(/[^a-z0-9]/g, "");
  return { id, dark: DARK_LOGOS.has(id) };
}

const fullListings: Listing[] = captured.map(([number, name], seed) => ({
  number,
  name,
  logo: logoOf(number, name),
  programmes:
    number === NOT_IN_GUIDE ? [] : fill(at(7, "18:00"), guideEnd(seed), seed),
}));

/** `GET /channels` for the full lineup. */
export const fullChannels = channelsResponse(fullListings);

/** `GET /guide` for the full lineup. */
export const fullGuide = threeDays(fullListings);
