// Builds the app into one self-contained HTML file (no server or module loader needed).
//   dist/index.html     full document, to host or open on a phone
//   dist/artifact.html  same page without the document wrapper, for the preview link
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const strip = (src) => src
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
  .replace(/^export\s+(?=(const|function|let|class|async))/gm, '');
const parts = ['src/time.js', 'src/engine.js', 'app/sample.js', 'app/app.js']
  .map((f) => `// ---- ${f} ----\n${strip(readFileSync(f, 'utf8'))}`);
const vendor = ['vendor/jspdf.umd.min.js', 'vendor/jspdf.plugin.autotable.min.js']
  .map((f) => `<script>/* ${f} (MIT, see vendor/LICENSES.txt) */\n${readFileSync(f, 'utf8').replace(/<\/script/gi, '<\\/script')}\n</script>`).join('\n');
const script = `${vendor}\n<script type="module">\n${parts.join('\n')}\n</script>`;
const shell = readFileSync('app/shell.html', 'utf8');
const body = shell.replace('<!--APP_SCRIPT-->', () => script);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/artifact.html', body);
const [head, rest] = [body.slice(0, body.indexOf('<header')), body.slice(body.indexOf('<header'))];
writeFileSync('dist/index.html', `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="apple-mobile-web-app-capable" content="yes">\n${head}</head>\n<body>\n${rest}</body>\n</html>\n`);
console.log('built dist/index.html and dist/artifact.html');
