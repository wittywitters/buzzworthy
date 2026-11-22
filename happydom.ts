import { GlobalRegistrator } from "@happy-dom/global-registrator";

// A real URL (not about:blank) so location and history behave like the deployed site.
GlobalRegistrator.register({ url: "http://localhost/buzzworthy/" });
