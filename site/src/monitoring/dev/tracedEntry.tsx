// Development only: the real page with Sentry started as in a production
// build, which no other development build does, so that a test can see what
// its requests carry (e2e/tracing.spec.ts). Open it as the page itself:
// /src/monitoring/dev/traced.html?passcode=…
import "./startTraced";
// The page itself. Its own start of monitoring then does nothing, with no
// DSN in a development build.
import "../../main";
