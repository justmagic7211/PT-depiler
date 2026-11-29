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
          primary: "#7540d7",
          "on-primary": "#ffffff",
          background: "#f2f2f7",
          surface: "#ffffff",
          "on-surface": "#222536",
          "on-background": "#222536",
        },
      },
    },
  },
});
createApp(App).use(vuetify).mount("#app");
