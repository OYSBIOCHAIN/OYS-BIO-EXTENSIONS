// private-worker.js, unchanged, in a worker whose reads of a proving key go to the app (rules/Net.swift: two OysBio hosts, kept on the iPhone
// with their SHA-256). The worker checks the whole SHA-256 again.
'use strict';
const web = self.fetch.bind(self), KEY = /^https:\/\/(explorer(?:-testnet)?\.oys\.bio)\/vendor\/shielded\/([A-Za-z]+\.[0-9a-f]{16}\.zkey)$/;
self.fetch = (what, options) => { const m = typeof what === 'string' && KEY.exec(what); return web(m ? `/keys/${m[1]}/${m[2]}` : what, options); };
importScripts('private-worker.js');
