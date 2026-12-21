// Builds the pages inside the wallet (src/private/: Private and Chat, 0.10.0) with esbuild: the Vue files are compiled here, nothing is
// compiled in the browser.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript, compileStyle } from 'vue/compiler-sfc';

const HERE = path.dirname(fileURLToPath(import.meta.url)), PAGE = path.join(HERE, 'src', 'private');
// what the files of the app take from around them, named by the file they ask for: here from the extension
const APP = path.join(PAGE, 'app');
const OWN = { 'lib/wallet.js': 'wallet.js', 'lib/store.js': 'store.js', 'lib/net.js': 'net.js', 'lib/api.js': 'api.js', 'lib/private-v2.js': 'parts.js', 'lib/shielded-prover.js': 'prover.js', 'components/Ui.js': 'parts.js' };
const inApp = (file) => file.startsWith(APP + path.sep);
const FLAGS = { __VUE_OPTIONS_API__: 'false', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' };

const vue = {
  name: 'vue',
  setup(b) {
    b.onResolve({ filter: /^vue-router$/ }, (a) => (inApp(a.importer) ? { path: path.join(PAGE, 'parts.js') } : undefined));
    b.onResolve({ filter: /^\.\.?\/[^?]*$/ }, (a) => {
      if (!inApp(a.importer)) return undefined;
      const want = path.relative(APP, path.resolve(a.resolveDir, a.path)).replace(/\\/g, '/');
      return want in OWN ? { path: path.join(PAGE, OWN[want]) } : undefined;
    });
    b.onResolve({ filter: /\.vue\?style=\d+$/ }, (a) => ({ path: path.resolve(a.resolveDir, a.path), namespace: 'vue-style' }));
    b.onResolve({ filter: /^fonts\// }, (a) => ({ path: a.path, external: true })); // beside the page in the extension
    const read = (file) => { const { descriptor, errors } = parse(fs.readFileSync(file, 'utf8'), { filename: file }); if (errors.length) throw errors[0]; return descriptor; };
    const idOf = (file) => `data-v-${crypto.createHash('sha256').update(path.relative(PAGE, file).replace(/\\/g, '/')).digest('hex').slice(0, 8)}`;
    b.onLoad({ filter: /\.vue$/ }, ({ path: file }) => {
      const d = read(file), id = idOf(file), scoped = d.styles.some((s) => s.scoped);
      const script = compileScript(d, { id, inlineTemplate: true, isProd: true, genDefaultAs: '__page', templateOptions: { scoped, compilerOptions: { scopeId: scoped ? id : null } } });
      const styles = d.styles.map((s, i) => `import ${JSON.stringify(`./${path.basename(file)}?style=${i}`)};`).join('\n');
      return { contents: `${styles}\n${script.content}\n${scoped ? `__page.__scopeId = ${JSON.stringify(id)};\n` : ''}export default __page;`, loader: 'js', resolveDir: path.dirname(file) };
    });
    b.onLoad({ filter: /.*/, namespace: 'vue-style' }, ({ path: p }) => {
      const [file, n] = p.split('?style='), d = read(file), s = d.styles[Number(n)];
      const out = compileStyle({ source: s.content, filename: file, id: idOf(file), scoped: !!s.scoped, isProd: true });
      if (out.errors.length) throw out.errors[0];
      return { contents: out.code, loader: 'css', resolveDir: path.dirname(file) };
    });
  },
};

export async function buildPrivate(out, common) {
  const shared = { ...common, define: { ...common.define, ...FLAGS, 'process.env.NODE_ENV': '"production"' }, platform: 'browser' };
  await build({ ...shared, entryPoints: { private: path.join(PAGE, 'page.js') }, outdir: out, format: 'esm', plugins: [vue], loader: { '.svg': 'dataurl' } });
  await build({ ...shared, entryPoints: { 'private-worker': path.join(PAGE, 'app', 'lib', 'shielded-worker.js') }, outdir: out, format: 'iife' });
  // app.html: the page in the wallet's window (?in=popup), in the side panel (?in=panel) or, for links of 0.9, in a tab; private.html is the
  // name 0.9 opened
  for (const name of ['app.html', 'private.html']) fs.copyFileSync(path.join(PAGE, 'app.html'), path.join(out, name));
  // the two circuit programs travel in the extension, each with the SHA-256 that its name and circuits.json give
  fs.mkdirSync(path.join(out, 'circuits'), { recursive: true });
  for (const c of Object.values(JSON.parse(fs.readFileSync(path.join(PAGE, 'circuits.json'), 'utf8')).circuits)) {
    const bytes = fs.readFileSync(path.join(PAGE, 'circuits', c.wasm.file));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== c.wasm.sha256) throw new Error(`${c.wasm.file} is not the circuit program of circuits.json`);
    fs.writeFileSync(path.join(out, 'circuits', c.wasm.file), bytes);
  }
}
