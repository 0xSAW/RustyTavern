# RustyTavern licenses and credits

RustyTavern is distributed under the GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later). See LICENSE for the full text. The source repository is https://github.com/0xSAW/RustyTavern. Each release archive identifies its source revision in README.txt.

## Original notification sounds

RustyTavern contributors created Drop, Wood, Crystal, Bubbles, Velvet and Feather for version 1.1.5. These WAV files and their synthesis code use the same AGPL-3.0-or-later license as the project. They use mathematical synthesis with no external samples or recordings. User-supplied audio keeps its own terms.

The source tree contains the generator at scripts/generate-sounds.mjs and the six WAV files in crates/st-desktop/ui/sounds. From the repository root, run `node scripts/generate-sounds.mjs` to compare the synthesized bytes with each WAV. Add `--write` to regenerate the files.

Versions through 1.1.4 used SillyTavern's Message Alert and adapted ST-Copilot notification code. The repository README retains the historical credits, source links and MIT notice. Those sounds and that implementation were removed before the original set shipped.

## Interface artwork

LobeHub's Lobe Icons 1.107.0 supplies provider glyphs under the MIT license. See ui/model-icons/CREDITS.md in the archive or crates/st-desktop/ui/model-icons/CREDITS.md in the source tree for individual mappings, modifications, original glyphs and the MIT notice. Trademarks belong to their respective owners.

## Rust dependencies

THIRD_PARTY_LICENSES.txt lists the external crates in Cargo.lock across all targets, including build and development dependencies. Bracketed numbers refer to the texts below the index. Some packages offer several licensing options. For crates without a bundled license file, the index includes applicable upstream notices or a standard text for an available option. The inventory describes the Rust packages and icons. It does not cover separately installed operating system components, model weights or user imports.

Download the exact source of a listed crate at https://crates.io/api/v1/crates/NAME/VERSION/download, replacing NAME and VERSION with the values in the index. This includes the source of MPL-2.0 components.

## Updating notices

After a dependency change, run `node scripts/licenses.mjs` from the repository root with Cargo available. Review changes to the index, upstream notices and bundled subcomponents before releasing. The script reads locked package metadata and license files. It does not upload files or execute dependency build scripts.

The supplementary files under scripts/license-sources come from these upstream sources.

- Lobe Icons — https://github.com/lobehub/lobe-icons/blob/master/LICENSE
- alloc-stdlib — https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE
- dlopen2 and its derive crate — https://github.com/OpenByteDev/dlopen2/blob/cc80e4a0a90d499b677fdf7743699b4b3a43a989/LICENSE
- objc2 family — https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md
- valuable — https://github.com/tokio-rs/valuable/blob/9efc29b6e58cef28f6566a47aa7e142a55fead77/LICENSE
- WebView2 bindings — https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE
