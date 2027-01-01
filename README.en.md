# Model Viewer

[Türkçe](README.md) · **English**

**A fast viewer for browsing, measuring and converting an archive of 3D models.** It opens 56 formats, including FBX, OBJ, glTF, STEP and BLEND. It installs on Windows, and the same interface runs in the browser. The interface is in English and Turkish. Your files never leave your device, and they are never moved or modified.

**[Open in the browser](https://mihrimatrix.github.io/model-viewer/uygulama/?dil=en)** · **[Try it with a sample](https://mihrimatrix.github.io/model-viewer/uygulama/?ornek&dil=en)** · **[Download for Windows](https://github.com/MihrimatriX/model-viewer/releases)** · **[Website](https://mihrimatrix.github.io/model-viewer/en/)**

![The library: folders, collections and tags on the left, model thumbnails on the right](docs/img/en/kitaplik.webp)

## What it does

- **Library.** Point it at a folder and it scans the subfolders and renders a thumbnail for every model. The FBX, OBJ and GLB versions of one model share a card. Tags and collections live in the app, so your files stay where they are.
- **Measure and rescale.** Pick two points to get a distance that snaps to vertices. If you know the real length, type it in and the whole model scales to match. You can also switch units, for example from cm to m.
- **Section, compare, inspect.** Cut a model along X, Y or Z, view two models side by side from the same angle, or open the UV layout with its coverage and overlap percentages.
- **View modes.** Textured, clay, wireframe, UV checker, normals, face orientation and single texture channels.
- **Export to GLB.** Visible parts, materials, textures and animations go into one file. Choose standard glTF for compatibility, or meshopt and WebP for the smallest file. You can lower the texture size and triangle count.

![Two models compared side by side with their wireframes](docs/img/en/karsi-tel.webp)

## Install

Download `Model-Viewer-Kurulum-….exe` from [Releases](https://github.com/MihrimatriX/model-viewer/releases) and run it. It needs no administrator rights. The installer is not code-signed, so Windows may warn you: choose **More info → Run anyway**.

The app follows the Windows display language on first start. You can change the language and theme under **Settings**, at the bottom left.

When a new version is out, a download button appears next to the version number. Installing it keeps your settings and tags. To know about it, the app asks GitHub for the latest version number when it starts; it connects to the internet for nothing else, and you can turn this off in **Settings**.

## Browser version

- Files are read directly from your device. Nothing is uploaded.
- Chrome and Edge on a computer remember the folders you add and ask for permission again in a new session, unless you choose to allow it on every visit. Chrome does not let sites open the Desktop or Documents folder itself, so pick a folder inside it. In Firefox and Safari you add folders again each time.
- On phones, heavy models may run out of memory.

## Formats

- **Common:** fbx, glb, gltf, vrm, obj, stl, dae, 3ds, ply, blend, usdz, usd, usda, usdc
- **CAD and printing:** 3mf, amf, gcode, step, stp, iges, igs, brep, 3dm, ifc, dxf
- **Games and legacy:** x, lwo, ms3d, b3d, ase, ac, cob, md2, md3, md5mesh, mdl, smd, iqm, mdc, hmp, q3o, ogex, vox, bvh
- **Other:** wrl, xgl, zgl, off, nff, drc, kmz, vtk, vtp, pcd, xyz, pdb

`.blend` files saved by recent Blender versions may not open; export them as GLB or FBX. Closed formats such as max, ma, mb, c4d and skp cannot be read without their own software.

## Development

Requires Node.js 22.18 or newer.

```
npm install
npm start           # build and run the desktop app
npm run web         # build the browser version and open it
npm test
npm run dist        # build the Windows installer into release/
```

Interface texts are written in Turkish in the code and wrapped in `tr('…')`; the English lives in `src/en.ts`, and `npm test` catches missing translations.

Releases are automatic. Run **Actions → Sürüm → Run workflow** on GitHub, or raise the version in `package.json` and push to `main`. GitHub runs the tests, installs the result on a clean Windows machine, opens the sample model, and publishes only if all of that works.

Built with Electron, React, three.js, glTF-Transform, Assimp, Open CASCADE and web-ifc.

## License

The code is [MIT](LICENSE) licensed. Bundled libraries and sample models keep their own licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
