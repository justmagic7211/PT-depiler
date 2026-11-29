import { createApp } from "vue";
import "vuetify/styles";
import { createVuetify } from "vuetify";
import { en, zhHans } from "vuetify/locale";
import App from "./App.vue";
import "./style.css";

const vuetify = createVuetify({
  locale: { locale: "zhHans", fallback: "en", messages: { zhHans, en } },
  theme: {
    defaultTheme: "workbench",
    themes: {
      workbench: {
        dark: false,
        colors: {
          primary: "#087e71",
          "on-primary": "#ffffff",
          background: "#f4f7f6",
          surface: "#ffffff",
          "on-surface": "#182d2a",
          "on-background": "#182d2a",
        },
      },
    },
  },
});
createApp(App).use(vuetify).mount("#app");
