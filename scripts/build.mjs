import { build } from 'esbuild';
await build({
  entryPoints: ['src/native.js','src/live.js','src/wallet.js','src/solana.js'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['safari16.4'],
  minify: true,
  legalComments: 'eof'
});
console.log('Built iOS/web native bridge → dist/native.js');
