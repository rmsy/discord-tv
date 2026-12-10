# Findings: channel logos

What the free guide gives for channel logos, and what those logos look like on the player's black. Measured on December 9, 2026 from one real guide download on the Mac Isaac works on, on the home network. It backs D33 in `docs/requirements.md`.

No logo image is kept in the repo, and the fixtures in `shared/fixtures/` use made-up logo ids. The copies and the measurements were kept outside the repo.

## The short version

- **Almost every channel has a logo in the guide.** 86 of the 89 channels in the guide have one.
- **Every logo is the same shape of file**: a 360×270 PNG with a transparent background.
- **11 of the 81 files are dark**, under 3:1 contrast against black. Those are shown white. The rest keep their colours.
- **Turning every logo white does not work.** Logos with letters cut out of a solid shape lose their letters.
- **A logo does not always match the channel's guide name.**

## Answers

### Where the logo comes from

Each `<channel>` in Silicondust's free XMLTV guide carries an icon:

```xml
<icon src="https://img.hdhomerun.com/channels/<id>.png" width="360" height="270"/>
```

The `<id>` is Silicondust's, such as `US19616` in the fixture `server/testing/fixtures/device/guide.xml`. Programmes carry their own `<icon>` too, under `/titles/`. Those are programme pictures, not channel logos, and are out of scope.

### Which channels have one

- The guide listed 89 channels. 86 have an `<icon>`. The three without are 4.2, 21.3 and 58.2.
- A lineup channel with no entry in the guide, such as 55.12, has no logo either.
- The 86 icons point at 81 different files, and those files hold 70 different images. Several ids share one picture, for example CHARGE!, SHOP LC, HSN and ABC.

### What the files are

Every one is a PNG, 360 by 270 pixels, with a transparent background, so the box is the same 4:3 shape for every channel.

### How they look on black

Contrast is measured as the opacity-weighted mean relative luminance `L` of the visible pixels, against black: `(L + 0.05) / 0.05`.

- **11 of the 81 files are under 3:1.** For example COZI TV 1.61, CHARGE! 1.63, ROAR 1.97, Daystar 2.15 and Bounce 2.27.
- **The median is 10.7:1.**
- **Turning every logo white breaks some.** Logos with letters cut out of a solid shape become a plain shape: ABC becomes a disc, and the PBS head a blob. So only the dark ones turn white (D33).
- **Some logos lose a part on black even above 3:1**, such as ABC's black disc and the "HD" in Telemundo's. Accepted as is.

### Names and logos disagree

The icon does not always match the guide's name. 27.5 and 29.6 are called HSN or QVC2 in the guide, but their icon shows QVC 2. The page shows what the guide gives.

## What this changes in later tickets

- **#310** (the home server keeps, checks and serves logos): 86 icons point at 81 files, so channels share copies. The server decides `dark` with the contrast measure above, at 3:1, and it can count on transparent PNGs of one size. Channels with no `<icon>`, and lineup channels the guide does not list, get `logo: null`.
- **#311** (the screens draw logos): every logo is the same 4:3 shape on a transparent background, so one box per place fits them all. A `dark` logo is drawn white. Some logos lose a part on black, accepted as is.
- **#312** (the end to end check): the fake device's guide (`server/testing/fixtures/device/guide.xml`) points every `<icon>` at Silicondust today. #310 points them at the fake device, so the check never contacts Silicondust (D22).
