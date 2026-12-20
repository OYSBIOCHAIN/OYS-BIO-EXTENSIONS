// Small parts that the page of the app takes from around it.
import { h, reactive } from 'vue';

export const PageHead = (props) => h('div', { class: 'wrap page-head' }, [h('h1', [`${props.title} `, h('em', props.quiet)]), h('p', props.sub)]);
PageHead.props = ['crumbs', 'title', 'quiet', 'sub'];
export const Loading = () => h('div', { class: 'card', style: { padding: '40px 30px' } }, 'Reading the private service…');

// The other pages of the app are on its site.
export const RouterLink = (props, { slots }) => h('a', { href: `https://app.oys.bio${props.to}`, target: '_blank', rel: 'noreferrer' }, slots.default?.());
RouterLink.props = ['to'];
export const onBeforeRouteLeave = () => {}; // one page: closing the tab is asked about by the page itself

// Version 2 is the only one that this page knows.
export const v2 = reactive({ open: true });
export const learnV2 = () => {};
