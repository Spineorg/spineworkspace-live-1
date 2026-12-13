# Local source verification evidence

These records are local non-CI evidence. They do not authorize a seed, cutover, activation, merge or deployment.

- [Root commands](root-checks.json): full root build/Platform types at `0d91387681e2ed72c74f9a3e5adde1511f5edd40`; final root regression/release check at `d53869163388fb427b466d01f2a8a7bf3798bbd5`.
- [Root counts](root-counts.json): 821 passed, zero failed, six default-gated MySQL skips. Separate native proof executed seven tests because Knowledge runs before and after restart. Root selectors are not all-repository coverage.
- [Seed/cutover review](seed-cutover-summary.json), [37 focused tests](seed-cutover-tests.txt), [three independent probes](seed-cutover-review.txt): exact `72d724778affd4ea1e529e1bd8799b28e0d0986c`. Production continuous mirroring is disabled. Destination, initial seed, CI and accepted primary cutover remain unverified.
- [Knowledge/database checks](package-summary.json): 170 tests and two typechecks at `d981f06`; [public/dependency invariants](public-contract-invariants.json) retain 29 tools and unchanged dependency files.
- [Compiled entry point](compiled-entrypoint.json): actual import/listener/frontend and expected missing-authority 503 at `0d91387`; cleanup observed.
- [Guide tests](guide-tests.txt) and [cutover Guide tests](guide-cutover-tests.txt): 15 offline tests after updating declaration-only custom-pipeline parsing; no model/provider evaluation.
- [SBOM/workflow invariants](final-invariants.json): 58 checksums match; `.github` files unchanged.

`mirror-summary.json` and `mirror-tests.log` retain the earlier 31-test staged continuous-mirror review at `ad6315f` as historical evidence only. The later seed/cutover result supersedes it. Full build, root, browser, initial failed-attempt and cleanup logs remain in the local evidence archive. Native SQL commands/manifests are in the adjacent platform-local-mysql directory. Focused counts overlap larger suites and must not be added to root totals.
