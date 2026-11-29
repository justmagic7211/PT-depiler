import { createApp } from "vue";
import "vuetify/styles";
import { vuetifyInstance } from "../src/entries/options/plugins/vuetify";
import App from "./App.vue";
import "./style.css";

createApp(App).use(vuetifyInstance).mount("#app");
