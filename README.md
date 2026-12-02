# Tower Defense

A browser tower defense game with RPG elements, built in TypeScript and Three.js by a team of Claude agents.

The simulation is an entity-component-system: plain-data components, stateless systems, singleton components for global state, and a deterministic fixed-timestep sim that runs headless in tests.

## Run it

```sh
pnpm install
pnpm dev
```

Open the printed URL. Add `?debug=1&seed=1` for the debug hook and a fixed seed.

## How it's built

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): layers, ECS rules, coordinates, rendering and testing
- [`docs/WORKFLOW.md`](docs/WORKFLOW.md): how the agent team uses issues, labels and PRs
- [`CLAUDE.md`](CLAUDE.md): the short version every agent reads first
- [`.claude/agents/`](.claude/agents/): the role files (PM, gameplay dev, UI dev, artist, QA, tech lead)

To ask for something, open an issue with the **Idea / request** template. The PM agent takes it from there.

## First-time repo setup

```sh
./scripts/setup-labels.sh   # creates the labels the workflow uses (needs gh, authenticated)
```

## License

The code is under the MIT License (`LICENSE`). The font in `assets/fonts/` is under the SIL Open Font License (`assets/fonts/LilitaOne-OFL.txt`).
