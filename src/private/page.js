import { createApp } from 'vue';
import './app/styles/app.css';
import './app/styles/oysbio.css';
import './app/styles/programs.css';
import './app/styles/apphost.css';
import './app/styles/dex.css';
import './app/styles/night.css';
import { MODE, VIEW } from './net.js';
import Page from './Page.vue';

// inside the wallet's window or the side panel: their own size and layout (Page.vue)
if (MODE !== 'tab') document.documentElement.classList.add('inwallet', `in-${MODE}`);
document.title = `${VIEW === 'chat' ? 'Chat' : 'Private transfers'} · OysBio Wallet`;
createApp(Page).mount('#app');
