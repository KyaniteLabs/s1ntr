# Preserving an edit and calibrating preferences

Use `sinter editions help` for the command list. Run from a built checkout with the normal production provider configuration. The same path handles ASCII, Blender, custom, Datamosh, data visualization, GLSL (including the shader alias), HTML, Hydra, kinetic typography, NBE, p5, Strudel, SVG, text generation, Three.js and Tone. Existing host requirements still apply. Datamosh requires its release flag and the original footage.

## Make one controlled change

Keep the original Create run intact. Use the directory under `artifacts/` containing `source.txt`, the manifest, provenance and playable. Read the editable representation and its original source digest.

```sh
sinter editions inspect "$parent"
```

Save a plan like this in `plan.json`, substituting the digest. This example selects the second occurrence because the first is in a palette comment.

```json
{
  "sourceDigest": "<SHA-256 from inspect>",
  "request": "Change the sun disc to a deep crimson.",
  "slot": { "find": "#f2c38d", "kind": "color", "occurrence": 2 },
  "axis": "color",
  "direction": "change"
}
```

```sh
sinter editions edit "$parent" plan.json new-run
sinter editions undo "$parent" "$revision" recovered-source.txt
```

Edit and compose report the artifact path, admission decision, score and rejection reasons in JSON. Exit 0 indicates admission. Exit 3 indicates a saved render that failed admission. Unscored results have a null score. A failed edit, missing artifact or failed render exits with an error.

Set `revision` to the artifact directory printed by edit. Each edit creates a new run. Undo checks the pair and writes the original source to a new file. Both artifact directories must be available. No original is overwritten.

- The generator receives a bounded excerpt and returns one replacement string. The editor applies it literally. A digest mismatch, ambiguity, no-op, out-of-bounds value, invalid output or validation rewrite fails the command. A failed render can leave diagnostic files. Use a fresh destination after correcting the issue.
- Slots accept decimal numbers with optional numeric `min` and `max`, or same-width three- or six-digit hex colors. ASCII and text generation also support one word or short literal text. Use a string `exact` to require a specific replacement. The one-based occurrence counts literal matches including overlaps.
- Protected source remains byte-identical outside the slot. NBE edits canonical settings and rebuilds the derived page. It refuses pages it cannot reconstruct. Pixel equality outside a region, a change in only one perceived attribute and the artistic value of an edit are separate questions.
- Axes are color, tempo, density, contrast, scale, motion, timbre, wording, volume and texture. State the perceptual direction as increase, decrease or change. Use change for unordered alternatives. Direction is the plan author's annotation.

## Compare without training on the evaluation set

```sh
sinter editions compare study "$parent" "$revision"
sinter editions judge study model-answers.json
sinter editions profile model evaluator-v1 reliability.json study/key.json model-answers.json
```

Compare accepts more parent and revision pairs in the same command. Keep the original run directories and product projections available. Use only trusted local artifacts. The tool checks content hashes against the local records. Those checks cannot authenticate a replacement of the entire directory. Audio comparisons render fresh captures in Chromium. A video comparison includes the MP4 and a still. Visual comparisons use the recorded frames. Text preserves indentation.

Judge sends each comparison twice through the configured evaluator, reversing the order on the second call. It receives text, images or audio measurements. It evaluates a video still and does not listen to audio. Each call has a separate journal entry. Reusing the same study can replay a settled result. Conflicting picks are recorded under `excluded`. Both and neither are valid responses. No decisive vote is inferred from them. An entirely unrated study produces no profile.

For voluntary human review, share only the offline `review.html`. Keep `key.json` separate. The reviewer may skip, clear and revise answers before saving. Rebuild the profile from corrected answer files at a new destination. Leave out a submission to remove its influence. Free-text reasons stay in the answer file.

```sh
sinter editions profile human artist-1 personal.json study/key.json responses.json
sinter editions compose svg personal.json new-composition "A sparrow in winter"
```

A profile accepts additional key and answer file pairs. Use one reviewer and one source per profile. Keep human and model profiles separate. The source label records attribution without authenticating the reviewer. No profile is automatically activated. Compose requires sufficient evidence and uses only the matching domain's derived suggestions. It never loads free-form notes into the prompt.

## Reading the numbers

The baseline prediction compares the two Create scores. The scores may have different briefs. A tie or unavailable prediction earns no agreement credit. Reliability estimates how often the higher-scored work wins among decisive, non-tied pairs. Each independent root contributes one mean agreement. A uniform prior adds one win and one loss. The held-out Brier score measures squared probability error, averaged within families first. Missing evidence is shown as null.

Descendants inherit the source family. The first 32 bits of the root digest modulo five reserve roughly a fifth of families for testing. The split is deterministic and small studies can lack a holdout. Independently imported copies with different root bytes cannot be recognized as relatives. Fit choices produce advice only for directional changes with at least two supporting families and two-thirds support among non-tied family votes. Holdouts never determine the advice. A profile describes this reviewer's behavior on the supplied comparisons. It does not change global taste weights or establish human preference from model votes.
