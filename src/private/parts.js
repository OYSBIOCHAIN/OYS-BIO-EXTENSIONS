// Small parts that the page of the app takes from around it.
import { h, reactive } from 'vue';
import { VIEW } from './net.js';

export const PageHead = (props) => h('div', { class: 'wrap page-head' }, [h('h1', [`${props.title} `, h('em', props.quiet)]), h('p', props.sub)]);
PageHead.props = ['crumbs', 'title', 'quiet', 'sub', 'art'];
export const Loading = () => h('div', { class: 'card', style: { padding: '40px 30px' } }, VIEW === 'chat' ? 'Reading the messages…' : 'Reading the private service…');

// The other pages of the app are on its site.
export const RouterLink = (props, { slots }) => h('a', { href: `https://app.oys.bio${props.to}`, target: '_blank', rel: 'noreferrer' }, slots.default?.());
RouterLink.props = ['to'];
// One page: closing the tab is asked about by the page itself. Going from it inside the wallet (Back, Chat, another network) asks the same
// question first (mayLeave).
const leaving = [];
export const onBeforeRouteLeave = (fn) => { leaving.push(fn); };
export const mayLeave = () => leaving.every((fn) => fn() !== false);

// Version 2 is the only one that this page knows.
export const v2 = reactive({ open: true });
export const learnV2 = () => {};

// The chat reads the receiver of a link from the address of this page (?to=0x…), as the app reads it from its route.
export const useRoute = () => ({ query: Object.fromEntries(new URLSearchParams(location.search)), path: location.pathname });
