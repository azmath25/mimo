# Flow Studio

Open flows.html from the shared navigation. The original Studio still publishes individual worker workflows. Flow Studio composes those published versions into a grouped request. Substitute real workflow IDs, versions and export names for the demonstration workers before running. Save the grouped definition and its inputs with Export JSON. The file can contain private input text.

The Studio and worker services need the typed flows feature, the flow database migration, a configured dispatcher and the admin routes from mimo-backend. Validate checks a transaction that is rolled back before dispatch. The local estimate is advisory. Confirm the server estimate before running. A quality gate uses a published boolean output. Inspect each task and previous revisions in execution history. Revise reruns dependent groups within the same job limits.

For offline checks, serve this tree through the bundled test server with
`python tests/flow-studio.browser.py` after installing Playwright and Chromium. The test replaces the auth and API transport with fixtures.
