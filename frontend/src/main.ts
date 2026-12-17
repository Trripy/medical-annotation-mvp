import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import { createPinia } from 'pinia'
import { createApp } from 'vue'

import App from './App.vue'
import { i18n } from './i18n'
import router from './router'
import { visualPrivacy } from './directives/visualPrivacy'
import './styles.css'

const app = createApp(App)

app.use(createPinia())
app.use(ElementPlus)
app.use(i18n)
app.use(router)
app.directive('visual-privacy', visualPrivacy)
app.mount('#app')
