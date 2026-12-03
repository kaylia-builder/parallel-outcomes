import { readFile, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
// Rasterize the existing project SVG; no downloaded or generated artwork.
const svg=(await readFile('dist/icon.svg','utf8')).replace('rx="14"','');
const png=new Resvg(svg,{fitTo:{mode:'width',value:1024},background:'#06525c'}).render().asPng();
await writeFile('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png',png);
console.log('Rendered existing logo as 1024px iOS icon');
