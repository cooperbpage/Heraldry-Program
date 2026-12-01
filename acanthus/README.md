# Acanthus — procedural acanthus scroll ornament

Open **`Acanthus.html`** in Chrome (double-click it, or drag it into a browser
window). Everything is inside that one file; no server, no install, no command
prompt.

## Using it

- **New seed** – same settings, a new random growth.
- **Randomize all** – random settings and seed (keeps mode, shape and size).
- **Design code** – the box under the buttons holds a code such as
  `ACN1-WyJ...`. It contains *every* setting plus the seed. **Copy** it to save
  a design; paste a code back in and press **Load code** (or Enter) to
  regenerate exactly the same drawing. The current code is also kept in the
  page address after `#`, so a bookmark reopens the design.
- **Export SVG / Export PNG** – vector file for further work, or a 3x raster.

### Settings

| Group | Setting | Effect |
|---|---|---|
| Layout | Mode | *Fill an area* or *Follow a path (border)* |
| | Shape | Rectangle, oval, heraldic shield, straight band (frieze) |
| | Width / Height | Canvas size in px |
| Fill area | Stem springs from | Where the main stem starts (corner, side, bottom, centre S-scroll) |
| | Mirror symmetry | Grows the left half and mirrors it |
| | Main scroll size | How much of the panel the dominant volute takes |
| Border path | Band width, corner roundness | Geometry of the band |
| | Wave length / height | Period and amplitude of the running stem |
| | Mirror symmetry | Grows one quadrant (or half) and mirrors it; motifs at the seams |
| Scrolls | Spiral tightness | Growth rate of the logarithmic spirals |
| | Branching | How finely secondary scrolls subdivide the space |
| | Free leaves | How many leaf-branches fill the remaining gaps |
| | Stem thickness, Scroll ends in, Sheaths | Stem weight, volute terminal, calyx at branch points |
| Leaves | Lobe size / density | Size of leaves and lobes per leaf |
| | Fingers per lobe, Pointedness | Lobe division and tip sharpness |
| | Forward sweep, Curl | How far leaves lie along the stem, how strongly tips turn |
| | Outer-side bias | How strongly leaves favour the convex side of a curve |
| | Eye size | The teardrop eyes at the sinus bottoms |
| Drawing | Veins & pipes, fluted / beaded stems, line weight, irregularity | Detail and line work |

## Construction rules used

Distilled from classical practice (Roman rinceau, Renaissance & Rococo
engraved acanthus, 19th-c. carving manuals) and from rounds of critique.

**Structure**
1. One continuous growth: every stem springs from another stem or from the
   root; nothing floats.
2. Branches leave their parent tangentially and curl as logarithmic spirals —
   curvature rises steadily toward the eye, never a constant-radius arc.
3. A branch preferably curls against its parent's bend (S-curves rather than
   nested C's).
4. Hierarchy: one dominant volute, a few secondary scrolls, then leaves; each
   generation thinner (x0.8) and smaller.
5. Space is filled from the largest void downward (largest empty circle), so
   masses balance and gaps stay even; each stem reserves an envelope for its
   foliage, so stems never crowd or cross.
6. Volutes end in a rosette, a round eye or a curled leaf, and the last
   leaves before the eye turn inward to fill the curl.
7. Junctions are hidden under a sheathing calyx; the panel root sits in a calyx.
8. Borders: a running wave stem along the band with one scroll per bay;
   optionally mirror-symmetric (one quadrant grown and mirrored) with
   rosettes where the stems meet. The straight frieze is one wave module
   grown once and repeated exactly, like a classical running scroll.
9. Symmetric panels have an axial stalk crowned by a rosette and a basal
   calyx from which the two halves spring.
10. No ornament is cut by the frame: a leaf that would cross it is shrunk or
    left out.

**Leaves**
1. Leaves grow at nodes, one per node, with bare stem between them, on the
   side with more room (the convex side favoured).
2. A leaf is one silhouette on its own midrib, which leaves the stem at
   20–30° and curves with it.
3. The eyes (sinus bottoms) are set out along the midrib first; between them
   each lobe rises from a narrow, forward-slanted sinus.
4. Each lobe's edge is cut into 2–6 curved, tapering fingers bending toward
   the leaf tip; the leading finger is longest and overhangs the next sinus;
   sinus bottoms are rounded, only fingertips are sharp.
5. Lobes are graduated, shortening toward the tip; the tip is a three-finger
   lobe that turns over, shown by underside lines.
6. A filled teardrop eye sits at each sinus bottom on the outer side; a pipe
   line runs from each lobe's root into its leading finger. The stem-side
   edge stays calm: fewer, smaller lobes and no eyes.
7. Notches between fingers are about a third the depth of the sinuses
   between lobes, so a leaf reads first as 3–4 scallops, then as fingers.
8. Line hierarchy: contours heavier than inner lines (veins ~0.4x);
   no inner detail on small lobes.

## Rebuilding from source (optional)

Only needed if you change the TypeScript in `src/`. Requires Node.js.

```bash
npm install
npm run build
```

This rewrites `Acanthus.html`.

Source layout: `src/compose.ts` (stem growth), `src/foliage.ts` (leaves,
stems, rosettes, sheaths), `src/region.ts` (shapes and borders),
`src/field.ts` (distance field for space filling), `src/rib.ts` (spirals and
curves), `src/params.ts` (settings and design codes), `src/main.ts` (UI).
