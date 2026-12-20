// Keep canonical action/management routes on the official existing workspace.
const legacyPath=/^\/(?:login|instances|history|preferences|console|activity|health)(?:\/|$)/;
if (legacyPath.test(location.pathname)) void import("./legacy-entry");
else void import("./v6/main");
