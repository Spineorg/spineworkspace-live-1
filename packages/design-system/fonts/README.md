# Shared local fonts

Web, Marketing and Platform load these files with `next/font/local`. Builds do not fetch Google Fonts CSS or font binaries. The existing Inter, Fraunces, Atkinson Hyperlegible, IBM Plex Sans and IBM Plex Mono families and CSS variables are retained.

- Inter: [official v4.1 source](https://github.com/rsms/inter/tree/e3a3d4c57d5ecc01453a575621882a384c1995a3), normal variable weights 100–900.
- Fraunces: [pinned Google Fonts source](https://github.com/google/fonts/tree/5bb28733cec313b63fbd415b574b5ae35c8aa8b8/ofl/fraunces), normal variable weights 100–900. Consumers declare the weight range explicitly.
- Atkinson Hyperlegible: [pinned source](https://github.com/google/fonts/tree/5bb28733cec313b63fbd415b574b5ae35c8aa8b8/ofl/atkinsonhyperlegible), normal weights 400 and 700.
- IBM Plex Sans: [pinned source](https://github.com/google/fonts/tree/5bb28733cec313b63fbd415b574b5ae35c8aa8b8/ofl/ibmplexsans), normal variable weights 100–700 (width axis retained). Interface and display face of the enterprise appearance.
- IBM Plex Mono: [pinned source](https://github.com/google/fonts/tree/5bb28733cec313b63fbd415b574b5ae35c8aa8b8/ofl/ibmplexmono), normal weights 400, 500 and 600.

Each family includes its original SIL Open Font License 1.1 notice. Original font bytes are unmodified; only filenames are normalized. `sources.json` records immutable source URLs, commits and SHA-256 hashes for every font and license file. Keep licenses and provenance with future updates.
