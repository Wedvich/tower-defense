# Tower Defense

A browser tower defense game with RPG elements, built in TypeScript and Three.js by a team of Claude agents.

The simulation is an entity-component-system: plain-data components, stateless systems, singleton components for global state, and a deterministic fixed-timestep sim that runs headless in tests.

## Run it

```sh
pnpm install
pnpm dev
```

Open the printed URL. Add `?debug=1&seed=1` for the debug hook and a fixed seed.

## Editors and language servers

The project typechecks with TypeScript 7, the native compiler. Its package has no `tsserver`; the language server is `tsc --lsp --stdio`, speaking standard LSP. So:

- **VS Code:** install the TypeScript 7 extension from Microsoft (or use the built-in support once VS Code ships it). Picking "Use Workspace Version" for the built-in TypeScript extension doesn't work, because it looks for `tsserver`.
- **Other editors and agents' LSP tools:** point the TypeScript language server at `node_modules/.bin/tsc --lsp --stdio`, run from the repo root. Wrappers around `tsserver`, such as `typescript-language-server`, can't use the project's TypeScript and fall back to whatever other TypeScript they find, which then checks with different rules than `pnpm typecheck`.

`node_modules/.bin/tsserver` exists, but it's TS 6 from the `typescript6` devDependency, which is there only to write type-checker traces (`docs/TYPE-COST.md`). Don't point an editor at it.

## How it's built

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): the core of the architecture, which everyone reads: layers, ECS rules, the World API, commands, events and selectors, coordinates, UI and testing
- [`docs/architecture/`](docs/architecture/): one area doc per part of the code, as binding as the core, which lists them: [`sim.md`](docs/architecture/sim.md) (the tick, placing buildings, resources), [`map.md`](docs/architecture/map.md) (map, lanes, regions and the volcano), [`input.md`](docs/architecture/input.md) (input, selection, camera and minimap), [`rendering.md`](docs/architecture/rendering.md) and [`assets.md`](docs/architecture/assets.md)
- [`docs/WORKFLOW.md`](docs/WORKFLOW.md): how the agent team uses issues, labels and PRs
- [`docs/TYPE-COST.md`](docs/TYPE-COST.md): what the type check costs and how to make it cheaper
- [`CLAUDE.md`](CLAUDE.md): the short version every agent reads first
- [`.claude/agents/`](.claude/agents/): the role files (PM, gameplay dev, UI dev, artist, QA, tech lead, playtester)

To ask for something, open an issue with the **Idea / request** template. The PM agent takes it from there.

## First-time repo setup

```sh
./scripts/setup-labels.sh   # creates the labels the workflow uses (needs gh, authenticated)
```

## License

The code is under the MIT License (`LICENSE`). The font in `assets/fonts/` is under the SIL Open Font License (`assets/fonts/LilitaOne-OFL.txt`).
