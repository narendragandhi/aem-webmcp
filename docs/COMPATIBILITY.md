# Compatibility and evidence

Reviewed 2026-11-07 against the [Community Group draft](https://webmachinelearning.github.io/webmcp/) and [Chrome documentation](https://developer.chrome.com/docs/ai/webmcp/imperative-api). This is experimental, not a W3C Recommendation.

| Surface | Project contract |
| --- | --- |
| Registration | Prefer `document.modelContext`, then legacy `navigator.modelContext`; tolerate synchronous or Promise results. |
| Teardown | Abort registration controller; distinct from execution cancellation. |
| Execution | Forward callback `options.signal` into application work. |
| Results | Native callbacks return plain serializable values; SLICC adds MCP envelopes at its boundary. |
| Schema metadata | Accommodate serialized schemas in older browsers and objects in newer builds. |
| Tool invocation | Verified Chrome 152 requires JSON-string input; current docs describe object input and deprecate strings from Chrome 155. Select the contract before executing; do not retry a mutation after a result-parsing failure. |
| Consent | Application consent and confirmation; no obsolete `requestUserInteraction()` dependency. |
| Forms | Native attributes expose declarative tools; `data-webmcp-*` are project metadata. |

Annotations are hints, not authorization. Caller annotations, including `consequentialHint` and the Chrome 156 `debugging` hint, are preserved; defaults are applied per tool (`readOnlyHint`, `untrustedContentHint`, `consequentialHint`), and `debugging` defaults to `false`.

## Evidence

| Layer | Evidence | Limit |
| --- | --- | --- |
| Jest/jsdom | Contract and regression checks (121 tests) | Not native conformance |
| Bundled Playwright Chromium | DOM/HTTP form journey | Native checks skip explicitly when unsupported |
| Live AEM SDK author, localhost:4502, admin auth (2026-11-18) | Clientlib serves the current build (incl. `debugging` annotation); health/tools/search/chat/form/cart endpoints verified over HTTP: form validation 400 → valid receipt 200 (demo-labeled) → rate-limit 429; anonymous writes 401; chat ignores caller-supplied `sessionId`; OSGi components active | Endpoint-level author verification only; page HTML render blocked by a pre-existing broken JSP script engine (present since 09:04 that day, also affects /content/wknd), publish/Dispatcher not running |
| Chrome 158.0.8127.37, macOS | 10/10 reference/native checks passed on 2026-11-27, including declarative and imperative discovery and execution. Chrome 158 needs `--enable-features=WebMCP` as well as `--enable-blink-features=WebMCP,WebMCPTesting`; without it `getTools()` omits declarative form tools and the native test times out | Not hosted-agent or complete draft certification |
| Chrome 156.0.8078.81, macOS | 10/10 reference/native checks passed on 2026-11-07 with testing flags, including native discovery, execution and stale-revision rejection | Not hosted-agent or complete draft certification |
| Chrome 152.0.7977.83, macOS (historical) | Native imperative/declarative discovery and execution passed on 2026-09-11 | Earlier string-input contract |
| Hosted agent | Manual acceptance pending | Browser API tests do not certify named AI clients |

Run `npm run test:reference --prefix playwright-tests` or `WEBMCP_BROWSER_CHANNEL=chrome npm run test:native --prefix playwright-tests`.

The native gate fails if required APIs are missing, never injects a mock/polyfill, and attaches browser version/capabilities to its report. The CI workflow now executes separate Chromium and Chrome jobs, retains reports/traces, and requires both before release. Remote CI has not been run for these local changes. Transport tests stub a token endpoint only to verify request encoding; they do not certify Granite filtering.

Use HTTPS or trustworthy localhost, origin isolation and the `tools` Permissions Policy. See [Chrome environment requirements](https://developer.chrome.com/docs/ai/webmcp/) and [deployment](DEPLOYMENT.md). JSON-LD and local registries do not prove native discovery. Historical July reports are superseded by this matrix.

## Local verification — 2026-11-18 (live author added)

- `mvn -B -pl core test`: 80 tests passed on 2026-11-07 (previous run), including chat identity isolation and a loopback HTTP persisted-query fixture.
- `npm test --prefix ui.apps -- --runInBand`: 121 tests passed (2026-11-18, after the `debugging` annotation work).
- `npm run lint --prefix ui.apps`: passed.
- Live author (2026-11-18): rebuilt `all` package installed; health, tools, search, chat, form and cart endpoints exercised over HTTP on the author (see evidence table). The cart servlet still uses a legacy session-token CSRF scheme (it responds correctly and fails closed without its token); Granite migration for the cart remains roadmap work.
- Page HTML render and author/publish/Dispatcher behavior remain unverified: the author's JSP script engine is broken instance-wide since 2026-11-18 09:04 (affects all sites, including /content/wknd); a restart is required and publish is not running.
- `WEBMCP_BROWSER_CHANNEL=chrome npm run test:native --prefix playwright-tests`: 10 passed on Chrome 156.0.8078.81 (2026-11-07), object-input invocation.
- `npm run test:reference --prefix playwright-tests`: 8 passed, 2 explicitly skipped native-only tests on bundled Chromium (2026-11-07).

Previous run (2026-11-07): `mvn -B -pl core test` 80 tests passed; `npm test` 119 tests; `npm run docs` passed; `mvn -B package -DskipTests` packaged all ten reactor modules. Live AEM was unavailable at that time; Granite rejection, real persisted-query model/content, author/publish/Dispatcher behavior and hosted-agent acceptance remain tracked on the roadmap. The simulation fixtures do not establish these claims.
