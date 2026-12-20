# Keeping Pronto compatible with Zo

Check for Zo updates on demand with `bun run zo:check` or open [Zo compatibility in GitHub Actions](https://github.com/eabnelson/pronto/actions/workflows/zo-compatibility.yml) and select **Run workflow** on `main`. The [workflow](../.github/workflows/zo-compatibility.yml) runs only when you start it. If it finds differences, the job fails and its summary lists affected files, new capabilities and other changes.

The check uses Zo's [public OpenAPI document](https://api.zo.computer/zo-system-api/v1/openapi.json) and [changelog](https://www.zo.computer/docs/guide/changelog.md). It needs no Cloud credentials or private repository access. It never installs anything into Zo or updates running clients.

## Run locally

After `bun install`, run `bun run zo:check` to check the deployed API. Pull requests and pushes to main use `bun run zo:check --offline` to catch references missing from the reviewed snapshot without depending on network availability.

To preview changes from a local hostagent checkout, replace the path below with its location.

```sh
git -C ../zo/hostagent fetch origin main
bun run zo:check --hostagent ../zo/hostagent
```

This reads the generated OpenAPI file and changelog from the checkout's `origin/main`. It leaves the working tree untouched. A preview may be ahead of production. Only the deployed API can update the snapshot.

## Review a change

1. Start with **Pronto integrations**. Follow the reference links, inspect the listed callers and check required fields, nullability, pagination and authorization. Update the installer if policies change. Exercise the affected behavior with a local fixture.
2. Check **New Zo capabilities** for opportunities to reuse Zo features. Look for resources such as Projects, events that can replace polling, and actions that simplify the client. Check access and availability before adopting them. A new capability can be acknowledged without adopting it.
3. Read **Other Zo changes** and the changelog for behavior changes. Source availability and deployed schemas do not guarantee that a particular principal can call an action.
4. Run `bun run zo:check --accept` after review. This writes only [the snapshot](../scripts/zo-contract.json) and refuses to accept a missing referenced API. Inspect the diff and include the snapshot with any required fixes. Run `bun run zo:check`, `bun run check:adapter` and `bun run check:integration`. Follow the [rollout guide](maintaining-clients.md) for affected components.

A failed fetch or malformed document means the check was inconclusive. Retry it before updating the snapshot.

## Read the upgrade proposal

When the check finds differences, GitHub Actions puts a proposed checklist in the job summary and saves `zo-upgrade.md` as a workflow artifact. Locally, set `ZO_UPGRADE_REPORT=/tmp/zo-upgrade.md` when running the check to save the same report on drift. The report maps changed actions to callers, compares version candidates to active pins and highlights possible replacements for custom code, including Projects, presence, events, tags, threads and widgets. These matches are based on names. Verify behavior and grants before making a change.

The separate [client protocol](workspace-protocol.md) describes what an installed adapter supports. `bun run check:adapter` checks the generated Rust protocol against its TypeScript source. A Zo release does not itself require a client protocol bump.

## Adopt a new action version

The web host, Cloud Function and local agent call `zoInvocation` in [contracts/api/src/zo.ts](../contracts/api/src/zo.ts). The checker uses the same `zoActionVersion` lookup. Each action defaults to version 1 even if Zo changes its recommended default. The version in the HTTP path is independent.

When a newer version is deployed, review all callers and grants first. Add the exact action name and version number to the `versions` map, adapt inputs and outputs, and test a representative response. Keep the existing client wire format when possible. Review the live diff before accepting it. If the change only affects an upstream action, the Rust app may need no release. A change to a bundled caller still needs to reach existing installations.

## Coverage

The [checker](../adapter/web/scripts/zo-compat.ts) fingerprints every published action version, resource type, event, HTTP path and shared schema in the export. Each action stores separate fingerprints for input, output, query and remaining metadata including default version. This detects changes even when Zo keeps the same version number.

The caller list comes from quoted action names, versioned event identifiers and explicit Zo API paths in TypeScript under `adapter/*/src` and `contracts/*/src`. It includes grants and agent instructions. Extend the scanner for new languages, dynamically constructed names or new HTTP path prefixes. The check cannot catch an undocumented behavior change, validate request values or determine the grants of a live Cloud.
