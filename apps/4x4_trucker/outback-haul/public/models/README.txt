Optional 3D vehicle and scenery models
=======================================

Run `npm run assets:sync` from outback-haul/ to create the local source mirrors.
The sync script writes both this Vite public directory and the static Pages
mirror at outback-haul/models/.

Vehicle file names match the `model` field in src/vehicles/vehicleDefs.js,
for example seltos-style-suv.glb, road-truck.glb, street-sedan.glb, and
street-hatchback.glb. Optional vehicles retain their procedural fallback.

Kenney GLBs are stored below packs/ and Quaternius glTF models below nature/.
The script also mirrors any external .bin / texture resources referenced by
those glTF files. See ASSET_SOURCES.md for source and license information.

Run `npm run assets:compress` to create separate optimized copies under
public/models-optimized/. The originals in this folder remain unchanged.
