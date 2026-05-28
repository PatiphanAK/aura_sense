import { createApp } from "vue";
import { createPinia } from "pinia";

import App from "./App.vue";
import router from "./router";
import "./assets/main.css";
import { registerSW } from "virtual:pwa-register";

// Auto-update the service worker when a new build is deployed.
registerSW({ immediate: true });

const app = createApp(App);

app.use(createPinia());
app.use(router);

app.mount("#app");
