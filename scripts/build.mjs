import { build } from 'esbuild';
await build({
  entryPoints: ['src/native.js','src/live.js','src/wallet.js','src/solana.js','src/poly-broker.js'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  external: ['./poly-broker.js'],
  platform: 'browser',
  target: ['safari16.4'],
  minify: true,
  legalComments: 'eof'
});
console.log('Built web/iOS application and wallet modules');
