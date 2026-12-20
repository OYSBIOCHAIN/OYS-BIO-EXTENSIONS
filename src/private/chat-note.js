// The app's private page offers a locked note to the recipient after a single send (components/ChatNote.vue, app.oys.bio/chat).
// The wallet's copy of that page has no chat: the note is left out here, and the recipient can be written to on the app.
export default { name: 'ChatNote', props: ['to', 'amount', 'symbol'], setup: () => () => null };
